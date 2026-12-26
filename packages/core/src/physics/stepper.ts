import type { EngineeringWarning } from '../schema/device.js';
import type {
  MagnetGradeId,
  MotorTopology,
  MotorWindingScheme,
  StepperType,
  ToothWindingAssignment,
} from '../schema/motor.js';
import type { WindingLayer, WindingPlan } from '../schema/winding.js';
import { MAGNET_GRADES } from './motor.js';
import { MU_0, getWireSpecByAwg, resistivityAtTemp } from './wire.js';

export interface StepperGeometryInput {
  stepperType: StepperType;
  topology: MotorTopology;
  statorPoles: number; // 4 or 8 (multiples of 4 for 2-phase bipolar)
  rotorTeeth: number; // e.g. 6, 10, 18, 50
  statorOdMm: number;
  statorIdMm: number;
  stackLengthMm: number;
  yokeThicknessMm: number;
  toothWidthMm: number;
  slotOpeningMm: number;
  toothTipThicknessMm: number;
  insulatorThicknessMm: number;
  airGapMm: number;
  rotorToothDepthMm: number;
  rotorBackIronMm: number;
  magnetGrade: MagnetGradeId;
  wireAwg: number;
  windingMode: 'fill_slot' | 'target_turns';
  turnsPerTooth: number;
  slotFillLimit: number;
  ratedCurrentA: number;
  supplyVoltageV: number;
  ambientTempC: number;
  needleOdMm: number;
  plungeClearanceMm: number;
  spindleRpm: number;
  pauseBetweenPhases: boolean;
}

export interface StepperAnalysisResult {
  scheme: MotorWindingScheme;
  winding: WindingPlan;
  turnsPerTooth: number;
  stepAngleDeg: number;
  stepsPerRev: number;
  slotAreaMm2: number;
  slotFillFactor: number;
  meanTurnLengthMm: number;
  wireLengthPerPhaseM: number;
  totalWireLengthM: number;
  copperMassGrams: number;
  phaseResistance20COhm: number;
  phaseResistanceHotOhm: number;
  phaseInductanceMh: number;
  effectiveCurrentA: number;
  currentDensityAMm2: number;
  powerPerPhaseW: number;
  totalPowerW: number;
  holdingTorqueNm: number;
  detentTorqueNm: number;
  timeConstantMs: number;
  maxPullOutRpm: number;
  needleFitsSlot: boolean;
  plungeStrokeMm: number;
  warnings: EngineeringWarning[];
}

/**
 * Generates a balanced 2-phase bipolar stepper winding scheme:
 *  - 4 stator poles: A, B, a, b
 *  - 8 stator poles: A, B, a, b, A, B, a, b (N-S-N-S alternating around each phase)
 */
export function solveStepperWindingScheme(
  statorPoles: number,
  rotorTeeth: number,
  turnsPerTooth: number
): MotorWindingScheme {
  const N = Math.max(4, Math.round(statorPoles / 4) * 4);
  const toothPitchDeg = 360 / N;
  const pattern: Array<{ phase: 'A' | 'B'; direction: 1 | -1 }> = [
    { phase: 'A', direction: 1 },
    { phase: 'B', direction: 1 },
    { phase: 'A', direction: -1 },
    { phase: 'B', direction: -1 },
  ];

  const teeth: ToothWindingAssignment[] = [];
  for (let k = 0; k < N; k++) {
    const slot = pattern[k % 4];
    teeth.push({
      toothIndex: k,
      phase: slot.phase,
      direction: slot.direction,
      label: slot.direction > 0 ? slot.phase : slot.phase.toLowerCase(),
      mechanicalAngleDeg: k * toothPitchDeg,
      electricalAngleDeg: (k % 4) * 90,
      turns: turnsPerTooth,
    });
  }

  return {
    slots: N,
    poles: rotorTeeth * 2,
    phases: 2,
    notation: teeth.map((t) => t.label).join(''),
    teeth,
    balanced: N % 4 === 0,
    pitchFactorKp: 1.0,
    distributionFactorKd: 1.0,
    windingFactorKw: 1.0,
    coggingLcm: rotorTeeth * 4,
    gcdSlotsPoles: 2,
    toothPitchDeg,
  };
}

export function solveStepperPhysics(input: StepperGeometryInput): StepperAnalysisResult {
  const wire = getWireSpecByAwg(input.wireAwg);
  const mag = MAGNET_GRADES[input.magnetGrade];

  const N = Math.max(4, Math.round(input.statorPoles / 4) * 4);
  const Zr = Math.max(4, Math.round(input.rotorTeeth));

  // Step angle calculation
  let stepAngleDeg: number;
  let stepsPerRev: number;
  if (input.stepperType === 'hybrid_pm') {
    // 2-phase hybrid bipolar stepper: 4 full steps per rotor tooth pitch
    stepsPerRev = 4 * Zr;
    stepAngleDeg = 360 / stepsPerRev;
  } else {
    // Variable reluctance stepper: 2 phases (4 polarity/pole-pair steps) or Vernier differential
    const diff = Math.abs(N - Zr);
    if (diff > 0 && diff <= 4) {
      stepAngleDeg = (360 * diff) / (N * Zr);
      stepsPerRev = Math.round(360 / stepAngleDeg);
    } else {
      stepsPerRev = 2 * Zr;
      stepAngleDeg = 360 / stepsPerRev;
    }
  }

  const rOuter = input.statorOdMm / 2;
  const rInner = input.statorIdMm / 2;
  let rSlotInner: number;
  let rSlotOuter: number;
  let rAirGap: number;

  if (input.topology === 'outrunner') {
    rSlotInner = rInner + input.yokeThicknessMm;
    rSlotOuter = rOuter - input.toothTipThicknessMm;
    rAirGap = rOuter + input.airGapMm / 2;
  } else {
    rSlotInner = rInner + input.toothTipThicknessMm;
    rSlotOuter = rOuter - input.yokeThicknessMm;
    rAirGap = rInner - input.airGapMm / 2;
  }

  const slotDepthMm = Math.max(1.2, rSlotOuter - rSlotInner);
  const rSlotMid = (rSlotInner + rSlotOuter) / 2;
  const slotPitchRad = (2 * Math.PI) / N;

  const wBottom = Math.max(0.5, 2 * rSlotInner * Math.sin(slotPitchRad / 2) - input.toothWidthMm);
  const wTop = Math.max(0.5, 2 * rSlotOuter * Math.sin(slotPitchRad / 2) - input.toothWidthMm);
  const slotAreaMm2 = Math.max(1.0, 0.5 * (wBottom + wTop) * slotDepthMm);

  const linerMargin = Math.max(0.25, input.insulatorThicknessMm * 0.65);
  const usableWBottom = Math.max(0.3, wBottom - 2 * linerMargin);
  const usableWTop = Math.max(0.3, wTop - 2 * linerMargin);
  const usableDepth = Math.max(0.6, slotDepthMm - 2 * linerMargin);
  const usableSlotAreaMm2 = Math.max(0.5, 0.5 * (usableWBottom + usableWTop) * usableDepth);

  const wireInsAreaMm2 = Math.PI * (wire.insulatedDiameterMm / 2) ** 2;
  const maxTurnsByFill = Math.max(
    1,
    Math.floor((usableSlotAreaMm2 * input.slotFillLimit) / (2 * wireInsAreaMm2 * 1.15))
  );

  const turnsPerTooth =
    input.windingMode === 'fill_slot' ? maxTurnsByFill : Math.max(2, Math.round(input.turnsPerTooth));

  const copperAreaInSlotMm2 = 2 * turnsPerTooth * wire.areaMm2;
  const slotFillFactor = copperAreaInSlotMm2 / slotAreaMm2;

  const scheme = solveStepperWindingScheme(N, Zr, turnsPerTooth);

  const avgSlotHalfW = Math.max(0.5, (usableWBottom + usableWTop) / 4);
  const coilBuildMm = Math.min(
    avgSlotHalfW,
    Math.max(wire.insulatedDiameterMm, avgSlotHalfW * Math.min(1, slotFillFactor / 0.52))
  );
  const meanTurnLengthMm =
    2 * (input.stackLengthMm + 2 * input.insulatorThicknessMm) +
    2 * input.toothWidthMm +
    Math.PI * coilBuildMm;

  const polesPerPhase = N / 2;
  const totalTurnsAllPoles = turnsPerTooth * N;
  const wireLengthPerPoleMm = turnsPerTooth * meanTurnLengthMm;
  const wireLengthPerPhaseM = (wireLengthPerPoleMm * polesPerPhase) / 1000;
  const totalWireLengthM = wireLengthPerPhaseM * 2;
  const copperMassGrams = totalWireLengthM * wire.gramsPerMeter;

  const phaseResistance20COhm = wireLengthPerPhaseM * wire.ohmPerMeter20C;
  const hotTempC = Math.max(input.ambientTempC + 40, 70);
  const phaseResistanceHotOhm =
    phaseResistance20COhm * (resistivityAtTemp(hotTempC) / resistivityAtTemp(20));

  // Effective current: limited by either driver target ratedCurrentA or Ohm's law (V / R_phase)
  const maxOhmCurrentA = input.supplyVoltageV / Math.max(1e-4, phaseResistanceHotOhm);
  const effectiveCurrentA = Math.min(input.ratedCurrentA, maxOhmCurrentA);
  const currentDensityAMm2 = effectiveCurrentA / wire.areaMm2;
  const powerPerPhaseW = effectiveCurrentA * effectiveCurrentA * phaseResistanceHotOhm;
  // Bipolar full-step (2 phases energized) dissipates ~2x single-phase power (or 1x RMS in microstepping)
  const totalPowerW = powerPerPhaseW * 1.5;

  // Phase inductance L_phase:
  // Each pole sees air-gap permeance P_g = mu0 * A_pole / (2 * g_eff), summed across polesPerPhase in series
  const rGapM = Math.max(0.004, rAirGap / 1000);
  const stackM = input.stackLengthMm / 1000;
  const gapM = Math.max(0.00015, input.airGapMm / 1000);
  // Pole face active area (~45% tooth duty across pole arc)
  const poleArcM = ((2 * Math.PI * rGapM) / N) * 0.72;
  const poleFaceAreaM2 = poleArcM * stackM * 0.55;
  // Series poles: L_pole = N_t^2 * mu0 * A_pole / (2.4 * g)
  const lPoleH = (turnsPerTooth * turnsPerTooth * MU_0 * poleFaceAreaM2) / (2.4 * gapM);
  const phaseInductanceMh = lPoleH * polesPerPhase * 1000;

  // Holding Torque estimate (both phases energized at 1/sqrt(2) or full-step 2-phase):
  // - Hybrid PM stepper: T_hold ≈ sqrt(2) * Z_r * (N_t * polesPerPhase) * I * Phi_m_variation
  // - Variable Reluctance: T_hold ≈ 0.5 * Z_r * (dL / dtheta_e) * I^2 ≈ 0.35 * Z_r * L_phase * I^2
  let holdingTorqueNm: number;
  let detentTorqueNm: number;

  if (input.stepperType === 'hybrid_pm') {
    const bGap = Math.min(0.95, mag.remanenceBrTesla * 0.52 * (1 / (1 + input.airGapMm / 1.2)));
    const fluxPerPoleWb = bGap * poleFaceAreaM2 * 0.65;
    // Soft saturation cap on ampere-turns
    const mmf = turnsPerTooth * effectiveCurrentA;
    const satScale = 1 / (1 + mmf / 900);
    holdingTorqueNm =
      1.25 * Zr * polesPerPhase * turnsPerTooth * effectiveCurrentA * fluxPerPoleWb * satScale * 0.16;
    detentTorqueNm = holdingTorqueNm * 0.08;
  } else {
    // Variable Reluctance: pure co-energy reluctance torque (no PM detent when unpowered!)
    const lPhaseH = phaseInductanceMh / 1000;
    // Reluctance modulation depth ~0.42 between aligned and unaligned tooth positions
    holdingTorqueNm = 0.42 * Zr * lPhaseH * effectiveCurrentA * effectiveCurrentA;
    detentTorqueNm = 0;
  }

  // Electrical time constant & corner / pull-out speed at supplyVoltageV
  const timeConstantMs = (phaseInductanceMh / Math.max(1e-3, phaseResistanceHotOhm));
  // Max electrical frequency where V_bus can drive rated current through L: f_e_max ≈ V / (2 * pi * L * I)
  const lPhaseH = Math.max(1e-6, phaseInductanceMh / 1000);
  const fElecMaxHz = input.supplyVoltageV / (2 * Math.PI * lPhaseH * Math.max(0.05, effectiveCurrentA));
  // Mechanical RPM = 60 * f_e / Z_r (clamped to realistic mechanical limit)
  const maxPullOutRpm = Math.min(3500, (60 * fElecMaxHz) / Zr);

  const needleFitsSlot = input.slotOpeningMm >= input.needleOdMm + 0.3;
  const plungeStrokeMm = input.stackLengthMm + 2 * input.plungeClearanceMm;

  const layers: WindingLayer[] = scheme.teeth.map((t) => ({
    layerIndex: t.toothIndex,
    direction: t.direction,
    turns: t.turns,
    startZMm: -input.stackLengthMm / 2,
    endZMm: input.stackLengthMm / 2,
    meanDiameterMm: rSlotMid * 2,
    innerDiameterMm: rSlotInner * 2,
    outerDiameterMm: rSlotOuter * 2,
    wireLengthMm: wireLengthPerPoleMm,
    pitchMm: wire.insulatedDiameterMm,
  }));

  const winding: WindingPlan = {
    pattern: 'orthocyclic',
    wireGaugeAwg: wire.awg,
    bareDiameterMm: wire.bareDiameterMm,
    insulatedDiameterMm: wire.insulatedDiameterMm,
    totalTurns: totalTurnsAllPoles,
    totalLayers: N,
    turnsPerFullLayer: turnsPerTooth,
    windingLengthMm: input.stackLengthMm,
    innerWindingDiameterMm: rSlotInner * 2,
    outerWindingDiameterMm: rSlotOuter * 2,
    radialBuildMm: slotDepthMm,
    maxAllowedRadialBuildMm: slotDepthMm,
    wireLengthM: totalWireLengthM,
    copperMassGrams,
    copperFillFactor: Math.min(0.95, slotFillFactor),
    layers,
  };

  // Engineering warnings
  const warnings: EngineeringWarning[] = [];
  if (!needleFitsSlot) {
    warnings.push({
      level: 'error',
      code: 'NEEDLE_SLOT_COLLISION',
      message: `Dispensing needle Ø${input.needleOdMm.toFixed(1)} mm won't clear slot opening (${input.slotOpeningMm.toFixed(1)} mm; need ≥ ${(input.needleOdMm + 0.3).toFixed(1)} mm).`,
    });
  }
  if (slotFillFactor > 0.58) {
    warnings.push({
      level: 'error',
      code: 'SLOT_OVERFILL',
      message: `Copper slot fill (${(slotFillFactor * 100).toFixed(1)}%) exceeds needle-winding ceiling (~50%). Reduce turns/pole or use finer wire.`,
    });
  }
  if (currentDensityAMm2 > 7.5) {
    warnings.push({
      level: 'warning',
      code: 'HIGH_CURRENT_DENSITY',
      message: `Phase current density (${currentDensityAMm2.toFixed(1)} A/mm²) is high for continuous holding — lower rated current or use active current reduction when idle (e.g. via emdrv).`,
    });
  }
  if (effectiveCurrentA < input.ratedCurrentA * 0.7) {
    warnings.push({
      level: 'info',
      code: 'VOLTAGE_LIMITED',
      message: `At ${input.supplyVoltageV} V and R=${phaseResistanceHotOhm.toFixed(1)} Ω, coil current is Ohm-limited to ${effectiveCurrentA.toFixed(2)} A (below target ${input.ratedCurrentA.toFixed(2)} A). Use thicker wire, fewer turns, or higher bus voltage.`,
    });
  }
  if (input.stepperType === 'variable_reluctance' && Zr === N) {
    warnings.push({
      level: 'error',
      code: 'VR_EQUAL_TEETH',
      message: `Variable Reluctance stepper cannot have equal stator poles (${N}) and rotor teeth (${Zr}) — it would lock instead of stepping! Choose e.g. 8 poles / 6 or 10 rotor teeth.`,
    });
  }
  if (input.topology === 'inrunner' && input.statorIdMm < 18) {
    warnings.push({
      level: 'warning',
      code: 'TIGHT_INRUNNER_BORE',
      message: `Inrunner stator bore (Ø${input.statorIdMm.toFixed(1)} mm) is tight for needle winding — consider Outrunner topology or individual slip-on bobbins for WNR1.`,
    });
  }

  return {
    scheme,
    winding,
    turnsPerTooth,
    stepAngleDeg,
    stepsPerRev,
    slotAreaMm2,
    slotFillFactor,
    meanTurnLengthMm,
    wireLengthPerPhaseM,
    totalWireLengthM,
    copperMassGrams,
    phaseResistance20COhm,
    phaseResistanceHotOhm,
    phaseInductanceMh,
    effectiveCurrentA,
    currentDensityAMm2,
    powerPerPhaseW,
    totalPowerW,
    holdingTorqueNm,
    detentTorqueNm,
    timeConstantMs,
    maxPullOutRpm,
    needleFitsSlot,
    plungeStrokeMm,
    warnings,
  };
}
