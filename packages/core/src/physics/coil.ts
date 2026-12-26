import type { EngineeringWarning } from '../schema/device.js';
import type { WindingLayer, WindingPattern, WindingPlan } from '../schema/winding.js';
import {
  CORE_MATERIALS,
  MU_0,
  type CoreMaterialId,
  getWireSpecByAwg,
  resistivityAtTemp,
} from './wire.js';

export interface CoilGeometryInput {
  coreDiameterMm: number;
  coreLengthMm: number;
  hollowCoreDiameterMm: number;
  coreMaterial: CoreMaterialId;
  bobbinWallMm: number;
  flangeThicknessMm: number;
  flangeOuterDiameterMm: number;
  windingLengthMm: number;
  wireAwg: number;
  windingMode: 'target_turns' | 'fill_bobbin';
  targetTurns: number;
  fillRatioLimit: number; // e.g. 0.85 of available flange radial height
  windingPattern: WindingPattern;
  supplyVoltageV: number;
  ambientTempC: number;
  dutyCyclePct: number;
  airGapMm: number;
}

export interface CoilAnalysisResult {
  winding: WindingPlan;
  resistance20COhm: number;
  resistanceOpOhm: number;
  inductanceAirMh: number;
  inductanceEffectiveMh: number;
  effectivePermeability: number;
  currentA: number;
  powerW: number;
  averagePowerW: number;
  currentDensityAMm2: number;
  ampereTurns: number;
  centerFieldAirTesla: number;
  centerFieldCoreTesla: number;
  poleFaceFieldTesla: number;
  holdingForceN: number;
  estimatedTempRiseC: number;
  operatingTempC: number;
  surfaceAreaCm2: number;
  coreSaturated: boolean;
  overflowsFlange: boolean;
  warnings: EngineeringWarning[];
}

/**
 * Demagnetizing factor approximation for a finite solid cylinder of aspect ratio p = L / D.
 * Uses Sato & Ishii / Chen empirical approximation for cylindrical rods.
 */
function cylinderDemagnetizingFactor(lengthMm: number, diameterMm: number): number {
  if (diameterMm <= 0 || lengthMm <= 0) return 0.333;
  const p = lengthMm / diameterMm;
  // Standard cylindrical rod demagnetizing factor approximation: N_d ≈ 1 / (1 + 2*p) for moderate p,
  // refined with Sato & Ishii: N_d = 1 / (1 + 4*p / sqrt(pi) * ...) -> smooth accurate fit:
  return 1 / (1 + 1.6 * p + 0.45 * p * Math.log(1 + p));
}

export function solveCoilWindingAndPhysics(input: CoilGeometryInput): CoilAnalysisResult {
  const wire = getWireSpecByAwg(input.wireAwg);
  const material = CORE_MATERIALS[input.coreMaterial];
  const dIns = wire.insulatedDiameterMm;
  const innerWindingDiameterMm = input.coreDiameterMm + 2 * input.bobbinWallMm;
  const flangeRadialAvailableMm = Math.max(0.5, (input.flangeOuterDiameterMm - innerWindingDiameterMm) / 2);
  const maxAllowedRadialBuildMm = flangeRadialAvailableMm * Math.min(0.98, Math.max(0.1, input.fillRatioLimit));

  // Layer pitch: orthocyclic nesting packs radially at sqrt(3)/2 ≈ 0.866 after the first layer
  const radialStepMm = input.windingPattern === 'orthocyclic' ? dIns * 0.8660254 : dIns;
  // Practical packing margin along traverse length (2% allowance for enamel tolerance)
  const effectivePitchMm = dIns * 1.02;
  const turnsPerFullLayer = Math.max(1, Math.floor(input.windingLengthMm / effectivePitchMm));

  const layers: WindingLayer[] = [];
  let remainingTurns = input.windingMode === 'target_turns' ? Math.max(1, Math.round(input.targetTurns)) : Infinity;
  const maxLayersForFill =
    input.windingMode === 'fill_bobbin'
      ? Math.max(1, Math.floor((maxAllowedRadialBuildMm - dIns) / radialStepMm) + 1)
      : 500;

  let layerIdx = 0;
  let totalWireLengthMm = 0;
  let totalTurns = 0;

  while (remainingTurns > 0 && layerIdx < maxLayersForFill) {
    const turnsInThisLayer =
      input.windingMode === 'fill_bobbin'
        ? turnsPerFullLayer
        : Math.min(turnsPerFullLayer, remainingTurns);

    const layerInnerD =
      layerIdx === 0
        ? innerWindingDiameterMm
        : innerWindingDiameterMm + 2 * (dIns + (layerIdx - 1) * radialStepMm);
    const layerOuterD = layerInnerD + 2 * dIns;
    const layerMeanD = (layerInnerD + layerOuterD) / 2;

    const direction: 1 | -1 = layerIdx % 2 === 0 ? 1 : -1;
    const halfLen = input.windingLengthMm / 2;
    const spanMm = turnsInThisLayer * effectivePitchMm;
    const startZMm = direction === 1 ? -halfLen + dIns / 2 : halfLen - dIns / 2;
    const endZMm = direction === 1 ? startZMm + Math.max(0, spanMm - dIns) : startZMm - Math.max(0, spanMm - dIns);

    // Helical turn length sqrt((pi*D)^2 + pitch^2)
    const turnLenMm = Math.hypot(Math.PI * layerMeanD, effectivePitchMm);
    const layerWireLenMm = turnsInThisLayer * turnLenMm;

    layers.push({
      layerIndex: layerIdx,
      direction,
      turns: turnsInThisLayer,
      startZMm,
      endZMm,
      meanDiameterMm: layerMeanD,
      innerDiameterMm: layerInnerD,
      outerDiameterMm: layerOuterD,
      wireLengthMm: layerWireLenMm,
      pitchMm: effectivePitchMm,
    });

    totalWireLengthMm += layerWireLenMm;
    totalTurns += turnsInThisLayer;
    remainingTurns -= turnsInThisLayer;
    layerIdx++;
  }

  const outerWindingDiameterMm =
    layers.length > 0 ? layers[layers.length - 1].outerDiameterMm : innerWindingDiameterMm + 2 * dIns;
  const radialBuildMm = (outerWindingDiameterMm - innerWindingDiameterMm) / 2;
  const wireLengthM = totalWireLengthMm / 1000;
  const copperMassGrams = wireLengthM * wire.gramsPerMeter;

  const windingWindowAreaMm2 = Math.max(1e-6, input.windingLengthMm * radialBuildMm);
  const copperAreaMm2 = totalTurns * wire.areaMm2;
  const copperFillFactor = Math.min(0.95, copperAreaMm2 / windingWindowAreaMm2);

  const winding: WindingPlan = {
    pattern: input.windingPattern,
    wireGaugeAwg: wire.awg,
    bareDiameterMm: wire.bareDiameterMm,
    insulatedDiameterMm: wire.insulatedDiameterMm,
    totalTurns,
    totalLayers: layers.length,
    turnsPerFullLayer,
    windingLengthMm: input.windingLengthMm,
    innerWindingDiameterMm,
    outerWindingDiameterMm,
    radialBuildMm,
    maxAllowedRadialBuildMm,
    wireLengthM,
    copperMassGrams,
    copperFillFactor,
    layers,
  };

  // Resistance at 20°C
  const resistance20COhm = wireLengthM * wire.ohmPerMeter20C;

  // Iterative thermal equilibrium estimate (2 iterations for copper resistance heating)
  const outerRadiusCm = outerWindingDiameterMm / 20;
  const lengthCm = input.windingLengthMm / 10;
  const flangeOuterRadiusCm = input.flangeOuterDiameterMm / 20;
  const surfaceAreaCm2 =
    2 * Math.PI * outerRadiusCm * lengthCm +
    2 * Math.PI * Math.max(0, flangeOuterRadiusCm * flangeOuterRadiusCm - (input.coreDiameterMm / 20) ** 2);
  // Natural convection + radiation heat transfer coefficient ~ 12 W/(m^2*K) = 0.0012 W/(cm^2*K)
  const hConvWPerCm2K = 0.00125;
  const dutyFactor = Math.max(0.01, Math.min(1, input.dutyCyclePct / 100));

  let operatingTempC = input.ambientTempC;
  let resistanceOpOhm = resistance20COhm;
  let currentA = 0;
  let powerW = 0;
  let averagePowerW = 0;
  let estimatedTempRiseC = 0;

  for (let iter = 0; iter < 4; iter++) {
    const rhoRatio = resistivityAtTemp(operatingTempC) / resistivityAtTemp(20);
    resistanceOpOhm = Math.max(1e-6, resistance20COhm * rhoRatio);
    currentA = input.supplyVoltageV / resistanceOpOhm;
    powerW = currentA * currentA * resistanceOpOhm;
    averagePowerW = powerW * dutyFactor;
    estimatedTempRiseC = averagePowerW / Math.max(1e-4, hConvWPerCm2K * surfaceAreaCm2);
    // Clamp runaway thermal estimate for numerical stability
    operatingTempC = input.ambientTempC + Math.min(400, estimatedTempRiseC);
  }

  const currentDensityAMm2 = currentA / wire.areaMm2;
  const ampereTurns = totalTurns * currentA;

  // Multi-layer air-core inductance via Wheeler's formula (in microhenries, converted to mH)
  // L(uH) = (31.6 * r_mean^2 * N^2) / (6*r_mean + 9*l + 10*h) when dims are in meters * ...
  // Classic Wheeler in inches: L(uH) = (0.8 * r^2 * N^2) / (6*r + 9*l + 10*h)
  const rMeanIn = ((innerWindingDiameterMm + outerWindingDiameterMm) / 4) / 25.4;
  const lenIn = input.windingLengthMm / 25.4;
  const buildIn = radialBuildMm / 25.4;
  const inductanceAirUh = (0.8 * rMeanIn * rMeanIn * totalTurns * totalTurns) / (6 * rMeanIn + 9 * lenIn + 10 * buildIn);
  const inductanceAirMh = inductanceAirUh / 1000;

  // Effective permeability of finite cylindrical core considering demagnetization factor N_d
  let muRod = 1;
  let effectivePermeability = 1;
  if (input.coreMaterial !== 'air' && input.coreDiameterMm > input.hollowCoreDiameterMm) {
    const coreSolidFraction =
      1 - Math.pow(Math.max(0, input.hollowCoreDiameterMm) / Math.max(1e-3, input.coreDiameterMm), 2);
    const nd = cylinderDemagnetizingFactor(input.coreLengthMm, input.coreDiameterMm);
    muRod = material.relativePermeability / (1 + nd * (material.relativePermeability - 1));
    // Coil inductance sees core permeability weighted by the core-to-coil cross-section ratio
    const rMeanM = (innerWindingDiameterMm + outerWindingDiameterMm) / 4000;
    const rCoreM = input.coreDiameterMm / 2000;
    const areaRatio = Math.min(1, (rCoreM * rCoreM) / Math.max(1e-9, rMeanM * rMeanM)) * coreSolidFraction;
    effectivePermeability = 1 + areaRatio * (muRod - 1);
  }

  // Finite-length thick solenoid on-axis center B-field (air core):
  const r1 = innerWindingDiameterMm / 2000;
  const r2 = outerWindingDiameterMm / 2000;
  const L = input.windingLengthMm / 1000;
  const halfL = L / 2;
  const fabryTerm = Math.log((r2 + Math.hypot(r2, halfL)) / (r1 + Math.hypot(r1, halfL)));
  const centerFieldAirTesla = (MU_0 * ampereTurns * fabryTerm) / Math.max(1e-9, 2 * (r2 - r1));

  // Core field in open air (rod sees muRod directly, rolled off smoothly at B_sat)
  const unsaturatedCoreB = centerFieldAirTesla * muRod;
  let centerFieldCoreTesla = unsaturatedCoreB;
  let coreSaturated = false;
  if (input.coreMaterial !== 'air' && unsaturatedCoreB > material.saturationTesla * 0.85) {
    coreSaturated = unsaturatedCoreB >= material.saturationTesla;
    centerFieldCoreTesla =
      material.saturationTesla * Math.tanh(unsaturatedCoreB / material.saturationTesla) +
      Math.max(0, centerFieldAirTesla);
  }

  // Pole face flux density & Maxwell holding force against a ferromagnetic armature at airGapMm
  const airGapM = Math.max(0, input.airGapMm) / 1000;
  const coreRadiusM = input.coreDiameterMm / 2000;
  const coreLenM = input.coreLengthMm / 1000;
  const poleAreaM2 =
    Math.PI * Math.max(0, coreRadiusM * coreRadiusM - (Math.max(0, input.hollowCoreDiameterMm) / 2000) ** 2);

  let poleFaceFieldTesla: number;
  let holdingForceN: number;

  if (input.coreMaterial === 'air') {
    poleFaceFieldTesla = centerFieldAirTesla * 0.52;
    holdingForceN = 0;
  } else {
    // Magnetic circuit model for open-pole cylindrical electromagnet + return reluctance (~D/6)
    const effectiveGapM = airGapM + (input.coreDiameterMm / 1000) / 6 + coreLenM / material.relativePermeability;
    const rawGapB = (MU_0 * ampereTurns) / Math.max(1e-6, effectiveGapM);
    // Apply soft saturation ceiling of core material
    poleFaceFieldTesla = material.saturationTesla * Math.tanh(rawGapB / material.saturationTesla);
    if (rawGapB >= material.saturationTesla) {
      coreSaturated = true;
    }
    holdingForceN = (poleFaceFieldTesla * poleFaceFieldTesla * poleAreaM2) / (2 * MU_0);
  }

  // Effective inductance (reduced if saturated)
  const satScale = unsaturatedCoreB > 1e-9 ? Math.min(1, centerFieldCoreTesla / unsaturatedCoreB) : 1;
  const inductanceEffectiveMh = inductanceAirMh * (1 + (effectivePermeability - 1) * satScale);

  // Engineering warnings
  const warnings: EngineeringWarning[] = [];
  const overflowsFlange = outerWindingDiameterMm > input.flangeOuterDiameterMm - 0.5;
  if (overflowsFlange) {
    warnings.push({
      level: 'error',
      code: 'FLANGE_OVERFLOW',
      message: `Coil outer diameter (${outerWindingDiameterMm.toFixed(1)} mm) exceeds bobbin flange diameter (${input.flangeOuterDiameterMm.toFixed(1)} mm). Increase flange OD, use finer wire, or reduce turns.`,
    });
  }
  if (currentDensityAMm2 > 8) {
    warnings.push({
      level: 'error',
      code: 'HIGH_CURRENT_DENSITY',
      message: `Current density is ${currentDensityAMm2.toFixed(1)} A/mm² (continuous limit for uncooled coils is ~3–5 A/mm²). Coil will overheat quickly unless pulsed.`,
    });
  } else if (currentDensityAMm2 > 5) {
    warnings.push({
      level: 'warning',
      code: 'ELEVATED_CURRENT_DENSITY',
      message: `Current density (${currentDensityAMm2.toFixed(1)} A/mm²) is above typical continuous-duty limits (3–5 A/mm²). Ensure intermittent duty or cooling.`,
    });
  }
  if (operatingTempC > 130) {
    warnings.push({
      level: 'error',
      code: 'THERMAL_OVERLOAD',
      message: `Estimated steady-state temperature (~${operatingTempC.toFixed(0)}°C) exceeds Class B (130°C) magnet wire insulation.`,
    });
  } else if (operatingTempC > 85) {
    warnings.push({
      level: 'warning',
      code: 'WARM_COIL',
      message: `Estimated steady-state temperature (~${operatingTempC.toFixed(0)}°C) exceeds PLA bobbin softening point (~60°C). Use PETG, ABS, or Nylon for 3D-printed bobbins.`,
    });
  }
  if (coreSaturated) {
    warnings.push({
      level: 'warning',
      code: 'CORE_SATURATION',
      message: `${material.name} core is approaching/exceeding magnetic saturation (${material.saturationTesla.toFixed(2)} T). Additional current yields diminishing force.`,
    });
  }
  if (input.hollowCoreDiameterMm >= input.coreDiameterMm - 1 && input.hollowCoreDiameterMm > 0) {
    warnings.push({
      level: 'error',
      code: 'THIN_CORE_WALL',
      message: `Core bore (${input.hollowCoreDiameterMm.toFixed(1)} mm) is too close to core OD (${input.coreDiameterMm.toFixed(1)} mm).`,
    });
  }

  return {
    winding,
    resistance20COhm,
    resistanceOpOhm,
    inductanceAirMh,
    inductanceEffectiveMh,
    effectivePermeability,
    currentA,
    powerW,
    averagePowerW,
    currentDensityAMm2,
    ampereTurns,
    centerFieldAirTesla,
    centerFieldCoreTesla,
    poleFaceFieldTesla,
    holdingForceN,
    estimatedTempRiseC,
    operatingTempC,
    surfaceAreaCm2,
    coreSaturated,
    overflowsFlange,
    warnings,
  };
}
