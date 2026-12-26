import type { EngineeringWarning } from '../schema/device.js';
import type {
  MagnetGradeId,
  MotorTermination,
  MotorTopology,
  MotorWindingScheme,
  ToothWindingAssignment,
} from '../schema/motor.js';
import type { WindingLayer, WindingPlan } from '../schema/winding.js';
import { getWireSpecByAwg, resistivityAtTemp } from './wire.js';

export interface MagnetGradeSpec {
  id: MagnetGradeId;
  name: string;
  remanenceBrTesla: number;
  muRec: number;
}

export const MAGNET_GRADES: Record<MagnetGradeId, MagnetGradeSpec> = {
  ferrite: { id: 'ferrite', name: 'Ceramic Ferrite (Y30)', remanenceBrTesla: 0.39, muRec: 1.1 },
  n35: { id: 'n35', name: 'Neodymium N35', remanenceBrTesla: 1.19, muRec: 1.05 },
  n42: { id: 'n42', name: 'Neodymium N42', remanenceBrTesla: 1.31, muRec: 1.05 },
  n52: { id: 'n52', name: 'Neodymium N52', remanenceBrTesla: 1.44, muRec: 1.05 },
};

export interface MotorGeometryInput {
  topology: MotorTopology;
  slots: number;
  poles: number;
  statorOdMm: number;
  statorIdMm: number;
  stackLengthMm: number;
  yokeThicknessMm: number;
  toothWidthMm: number;
  slotOpeningMm: number;
  toothTipThicknessMm: number;
  insulatorThicknessMm: number;
  airGapMm: number;
  magnetThicknessMm: number;
  rotorBackIronMm: number;
  magnetGrade: MagnetGradeId;
  wireAwg: number;
  windingMode: 'fill_slot' | 'target_turns';
  turnsPerTooth: number;
  slotFillLimit: number;
  termination: MotorTermination;
  supplyVoltageV: number;
  ambientTempC: number;
  needleOdMm: number;
  plungeClearanceMm: number;
  spindleRpm: number;
  pauseBetweenPhases: boolean;
}

export interface MotorAnalysisResult {
  scheme: MotorWindingScheme;
  winding: WindingPlan;
  turnsPerTooth: number;
  slotAreaMm2: number;
  usableSlotAreaMm2: number;
  slotFillFactor: number;
  meanTurnLengthMm: number;
  wireLengthPerPhaseM: number;
  totalWireLengthM: number;
  copperMassGrams: number;
  phaseResistance20COhm: number;
  phaseResistanceHotOhm: number;
  lineToLineResistanceOhm: number;
  airGapFluxTesla: number;
  kvRpmPerV: number;
  ktNmPerA: number;
  noLoadRpm: number;
  stallCurrentA: number;
  peakTorqueNm: number;
  continuousCurrentA: number;
  continuousTorqueNm: number;
  continuousPowerW: number;
  motorConstantKm: number;
  needleFitsSlot: boolean;
  plungeStrokeMm: number;
  warnings: EngineeringWarning[];
}

function gcd(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

function lcm(a: number, b: number): number {
  return Math.abs(a * b) / gcd(a, b);
}

/**
 * Automatic Star-of-Slots / Phasor Concentrated Winding Scheme Solver
 * for any 3-phase tooth-wound BLDC / PMSM stator (slots N, magnetic poles P).
 */
export function solveConcentratedWindingScheme(
  slots: number,
  poles: number,
  turnsPerTooth = 20
): MotorWindingScheme {
  const N = Math.max(3, Math.round(slots));
  const P = Math.max(2, Math.round(poles / 2) * 2);
  const polePairs = P / 2;
  const toothPitchDeg = 360 / N;

  // Exact 60-degree half-open Star-of-Slots phase belts:
  // sector 0: [-30, +30) -> +A | sector 1: [30, 90) -> -C (c)
  // sector 2: [90, 150)  -> +B | sector 3: [150, 210) -> -A (a)
  // sector 4: [210, 270) -> +C | sector 5: [270, 330) -> -B (b)
  // Using -1e-6 epsilon breaks ties deterministically on exact 30° boundaries (e.g. 12N14P / 12N10P).
  const sectorMap: Array<{ phase: 'A' | 'B' | 'C'; direction: 1 | -1 }> = [
    { phase: 'A', direction: 1 },
    { phase: 'C', direction: -1 },
    { phase: 'B', direction: 1 },
    { phase: 'A', direction: -1 },
    { phase: 'C', direction: 1 },
    { phase: 'B', direction: -1 },
  ];

  const teeth: ToothWindingAssignment[] = [];
  const phaseCounts: Record<'A' | 'B' | 'C', number> = { A: 0, B: 0, C: 0 };
  const phaseVec: Record<'A' | 'B' | 'C', { re: number; im: number }> = {
    A: { re: 0, im: 0 },
    B: { re: 0, im: 0 },
    C: { re: 0, im: 0 },
  };

  for (let k = 0; k < N; k++) {
    const mechDeg = k * toothPitchDeg;
    const elecDeg = ((k * polePairs * toothPitchDeg) % 360 + 360) % 360;
    const elecRad = (elecDeg * Math.PI) / 180;

    const shifted = (((elecDeg + 30 - 1e-6) % 360) + 360) % 360;
    const sector = Math.min(5, Math.floor(shifted / 60));
    const { phase: bestPhase, direction: bestSign } = sectorMap[sector];

    phaseCounts[bestPhase]++;
    phaseVec[bestPhase].re += bestSign * Math.cos(elecRad);
    phaseVec[bestPhase].im += bestSign * Math.sin(elecRad);

    teeth.push({
      toothIndex: k,
      phase: bestPhase,
      direction: bestSign,
      label: bestSign > 0 ? bestPhase : bestPhase.toLowerCase(),
      mechanicalAngleDeg: mechDeg,
      electricalAngleDeg: elecDeg,
      turns: turnsPerTooth,
    });
  }

  // Pitch factor for single-tooth concentrated coil spanning 1 mechanical slot pitch
  const pitchFactorKp = Math.abs(Math.sin((Math.PI * P) / (2 * N)));

  // Distribution factor from phase A phasor sum magnitude divided by teeth in phase A
  const countA = Math.max(1, phaseCounts.A);
  const magA = Math.hypot(phaseVec.A.re, phaseVec.A.im);
  const magB = Math.hypot(phaseVec.B.re, phaseVec.B.im);
  const magC = Math.hypot(phaseVec.C.re, phaseVec.C.im);
  const distributionFactorKd = Math.min(1, magA / countA);
  const windingFactorKw = pitchFactorKp * distributionFactorKd;

  const equalCounts =
    N % 3 === 0 && phaseCounts.A === phaseCounts.B && phaseCounts.B === phaseCounts.C;
  const equalMags =
    Math.abs(magA - magB) < 1e-3 && Math.abs(magB - magC) < 1e-3 && magA > 1e-3;
  const balanced = equalCounts && equalMags && N !== P;

  return {
    slots: N,
    poles: P,
    phases: 3,
    notation: teeth.map((t) => t.label).join(''),
    teeth,
    balanced,
    pitchFactorKp,
    distributionFactorKd,
    windingFactorKw,
    coggingLcm: lcm(N, P),
    gcdSlotsPoles: gcd(N, P),
    toothPitchDeg,
  };
}

/**
 * Solves stator slot area, wire packing, resistance, air-gap flux, Kv, Kt, torque,
 * and needle-winding feasibility for a BLDC / PMSM stator core.
 */
export function solveMotorStatorPhysics(input: MotorGeometryInput): MotorAnalysisResult {
  const wire = getWireSpecByAwg(input.wireAwg);
  const mag = MAGNET_GRADES[input.magnetGrade];

  const rOuter = input.statorOdMm / 2;
  const rInner = input.statorIdMm / 2;

  // Radial bounds of the winding slot cavity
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

  const slotDepthMm = Math.max(1.0, rSlotOuter - rSlotInner);
  const rSlotMid = (rSlotInner + rSlotOuter) / 2;
  const slotPitchRad = (2 * Math.PI) / input.slots;

  // Trapezoidal slot opening widths at bottom and top of winding space (subtracting tooth body width)
  const wBottom = Math.max(0.4, 2 * rSlotInner * Math.sin(slotPitchRad / 2) - input.toothWidthMm);
  const wTop = Math.max(0.4, 2 * rSlotOuter * Math.sin(slotPitchRad / 2) - input.toothWidthMm);
  const slotAreaMm2 = Math.max(1.0, 0.5 * (wBottom + wTop) * slotDepthMm);

  // Subtract slot liner / insulator perimeter margin (~0.35 mm around slot walls)
  const linerMargin = Math.max(0.2, input.insulatorThicknessMm * 0.65);
  const usableWBottom = Math.max(0.2, wBottom - 2 * linerMargin);
  const usableWTop = Math.max(0.2, wTop - 2 * linerMargin);
  const usableDepth = Math.max(0.5, slotDepthMm - 2 * linerMargin);
  const usableSlotAreaMm2 = Math.max(0.5, 0.5 * (usableWBottom + usableWTop) * usableDepth);

  // Each slot holds TWO coil sides (left side of tooth k + right side of tooth k+1)!
  // So turnsPerTooth = floor((usableSlotArea * fillLimit) / (2 * wireInsulatedArea))
  const wireInsAreaMm2 = Math.PI * (wire.insulatedDiameterMm / 2) ** 2;
  const maxTurnsByFill = Math.max(
    1,
    Math.floor((usableSlotAreaMm2 * input.slotFillLimit) / (2 * wireInsAreaMm2 * 1.15))
  );

  const turnsPerTooth =
    input.windingMode === 'fill_slot' ? maxTurnsByFill : Math.max(1, Math.round(input.turnsPerTooth));

  // Copper slot fill factor = bare copper area of both coil sides / gross slot area
  const copperAreaInSlotMm2 = 2 * turnsPerTooth * wire.areaMm2;
  const slotFillFactor = copperAreaInSlotMm2 / slotAreaMm2;

  const scheme = solveConcentratedWindingScheme(input.slots, input.poles, turnsPerTooth);

  // Mean turn length around a single tooth:
  // 2 * (stackLength + 2 * endCap) + 2 * (toothWidth + pi * coilBuild / 2)
  const avgSlotHalfW = Math.max(0.5, (usableWBottom + usableWTop) / 4);
  const coilBuildMm = Math.min(avgSlotHalfW, Math.max(wire.insulatedDiameterMm, avgSlotHalfW * Math.min(1, slotFillFactor / 0.55)));
  const meanTurnLengthMm =
    2 * (input.stackLengthMm + 2 * input.insulatorThicknessMm) +
    2 * input.toothWidthMm +
    Math.PI * coilBuildMm;

  const teethPerPhase = Math.max(1, Math.round(input.slots / 3));
  const totalTurnsAllTeeth = turnsPerTooth * input.slots;
  const turnsPerPhase = turnsPerTooth * teethPerPhase;

  const wireLengthPerToothMm = turnsPerTooth * meanTurnLengthMm;
  const wireLengthPerPhaseM = (wireLengthPerToothMm * teethPerPhase) / 1000;
  const totalWireLengthM = (wireLengthPerToothMm * input.slots) / 1000;
  const copperMassGrams = totalWireLengthM * wire.gramsPerMeter;

  // Phase resistance (20°C and assumed 65°C continuous operating copper temp)
  const phaseResistance20COhm = wireLengthPerPhaseM * wire.ohmPerMeter20C;
  const hotTempC = Math.max(input.ambientTempC + 35, 65);
  const phaseResistanceHotOhm =
    phaseResistance20COhm * (resistivityAtTemp(hotTempC) / resistivityAtTemp(20));

  // Line-to-line terminal resistance
  const lineToLineResistanceOhm =
    input.termination === 'star' ? 2 * phaseResistanceHotOhm : (2 / 3) * phaseResistanceHotOhm;

  // Air-gap magnetic flux density estimate (Carter-corrected 1D magnet permeance coefficient)
  const carterFactor = 1 + (input.slotOpeningMm * input.slotOpeningMm) / (5 * input.airGapMm + input.slotOpeningMm) / Math.max(2, (2 * Math.PI * rAirGap) / input.slots);
  const effAirGapMm = input.airGapMm * carterFactor;
  const permeanceRatio = input.magnetThicknessMm / Math.max(0.2, input.magnetThicknessMm + mag.muRec * effAirGapMm);
  // Pole arc fraction ~0.78 + leakage factor ~0.88
  const airGapFluxTesla = mag.remanenceBrTesla * permeanceRatio * 0.88;

  // Back-EMF & Torque constants:
  // Peak phase flux linkage: lambda_pk = N_phase * k_w * Phi_p
  // where Phi_p ≈ B_g * (2 / pi) * (2 * pi * r_gap / P) * L_stack (fundamental flux per pole)
  const rGapM = Math.max(0.004, rAirGap / 1000);
  const stackM = input.stackLengthMm / 1000;
  const polePitchM = (2 * Math.PI * rGapM) / input.poles;
  const poleFluxWb = airGapFluxTesla * (2 / Math.PI) * polePitchM * stackM * 0.85;

  // Phase RMS/peak back-EMF constant Ke_phase (V / (rad/s))
  const polePairs = input.poles / 2;
  const kePhasePeak = turnsPerPhase * scheme.windingFactorKw * polePairs * poleFluxWb;

  // Line-to-line peak back-EMF constant: Star = sqrt(3) * Ke_phase; Delta = Ke_phase
  const keLineToLine = input.termination === 'star' ? Math.sqrt(3) * kePhasePeak : kePhasePeak;

  // Kv (RPM/V) and Kt (N·m/A) — exact SI relationship Kt = 30 / (pi * Kv)
  const kvRpmPerV = keLineToLine > 1e-6 ? 30 / (Math.PI * keLineToLine) : 0;
  const ktNmPerA = kvRpmPerV > 1e-6 ? 30 / (Math.PI * kvRpmPerV) : 0;

  const noLoadRpm = kvRpmPerV * input.supplyVoltageV;
  const stallCurrentA = input.supplyVoltageV / Math.max(1e-4, lineToLineResistanceOhm);
  const peakTorqueNm = ktNmPerA * stallCurrentA;

  // Continuous current estimate based on 6 A/mm^2 thermal wire current density (unforced air cooling)
  const maxPhaseCurrentContA = 6.0 * wire.areaMm2;
  const continuousCurrentA =
    input.termination === 'star' ? maxPhaseCurrentContA : maxPhaseCurrentContA * Math.sqrt(3);
  const continuousTorqueNm = ktNmPerA * continuousCurrentA;
  const continuousPowerW = continuousCurrentA * continuousCurrentA * lineToLineResistanceOhm;
  const motorConstantKm = ktNmPerA / Math.sqrt(Math.max(1e-6, lineToLineResistanceOhm));

  // Needle clearance & plunge checks (critical for WNR1!)
  const needleFitsSlot = input.slotOpeningMm >= input.needleOdMm + 0.3;
  const plungeStrokeMm = input.stackLengthMm + 2 * input.plungeClearanceMm;

  // Build synthetic WindingPlan compatible with shared UI tables & summary
  const layers: WindingLayer[] = scheme.teeth.map((t) => ({
    layerIndex: t.toothIndex,
    direction: t.direction,
    turns: t.turns,
    startZMm: -input.stackLengthMm / 2,
    endZMm: input.stackLengthMm / 2,
    meanDiameterMm: rSlotMid * 2,
    innerDiameterMm: rSlotInner * 2,
    outerDiameterMm: rSlotOuter * 2,
    wireLengthMm: wireLengthPerToothMm,
    pitchMm: wire.insulatedDiameterMm,
  }));

  const winding: WindingPlan = {
    pattern: 'orthocyclic',
    wireGaugeAwg: wire.awg,
    bareDiameterMm: wire.bareDiameterMm,
    insulatedDiameterMm: wire.insulatedDiameterMm,
    totalTurns: totalTurnsAllTeeth,
    totalLayers: input.slots, // 1 entry per tooth for motor winding schedule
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
  if (!scheme.balanced) {
    warnings.push({
      level: 'error',
      code: 'UNBALANCED_SLOT_POLE',
      message: `${input.slots}N${input.poles}P is not a balanced 3-phase concentrated winding combination. Choose e.g. 9N12P, 12N14P, 12N10P, or 9N8P.`,
    });
  }
  if (!needleFitsSlot) {
    warnings.push({
      level: 'error',
      code: 'NEEDLE_SLOT_COLLISION',
      message: `Dispensing needle Ø${input.needleOdMm.toFixed(1)} mm won't clear slot opening (${input.slotOpeningMm.toFixed(1)} mm; need ≥ ${(input.needleOdMm + 0.3).toFixed(1)} mm). Widen slot opening or use a thinner needle.`,
    });
  }
  if (slotFillFactor > 0.58) {
    warnings.push({
      level: 'error',
      code: 'SLOT_OVERFILL',
      message: `Copper slot fill is ${(slotFillFactor * 100).toFixed(1)}% (practical needle-winding ceiling is ~42–52%). Reduce turns/tooth or use finer wire.`,
    });
  } else if (slotFillFactor > 0.48) {
    warnings.push({
      level: 'warning',
      code: 'TIGHT_SLOT_FILL',
      message: `Copper slot fill (${(slotFillFactor * 100).toFixed(1)}%) is tight for needle winding — ensure needle clearance on the last turns.`,
    });
  }
  if (input.topology === 'inrunner' && input.statorIdMm < 18) {
    warnings.push({
      level: 'warning',
      code: 'TIGHT_INRUNNER_BORE',
      message: `Inrunner inner bore (Ø${input.statorIdMm.toFixed(1)} mm) is tight for an angled internal dispensing needle arm.`,
    });
  }
  if (scheme.windingFactorKw < 0.75) {
    warnings.push({
      level: 'warning',
      code: 'LOW_WINDING_FACTOR',
      message: `Fundamental winding factor kw = ${scheme.windingFactorKw.toFixed(3)} is low for ${input.slots}N${input.poles}P. Try 12N14P (kw=0.933) or 9N12P (kw=0.866).`,
    });
  }
  if (slotDepthMm < 3) {
    warnings.push({
      level: 'error',
      code: 'SHALLOW_SLOT',
      message: `Available radial slot depth (${slotDepthMm.toFixed(1)} mm) is too small. Increase stator OD or reduce bore/yoke thickness.`,
    });
  }

  return {
    scheme,
    winding,
    turnsPerTooth,
    slotAreaMm2,
    usableSlotAreaMm2,
    slotFillFactor,
    meanTurnLengthMm,
    wireLengthPerPhaseM,
    totalWireLengthM,
    copperMassGrams,
    phaseResistance20COhm,
    phaseResistanceHotOhm,
    lineToLineResistanceOhm,
    airGapFluxTesla,
    kvRpmPerV,
    ktNmPerA,
    noLoadRpm,
    stallCurrentA,
    peakTorqueNm,
    continuousCurrentA,
    continuousTorqueNm,
    continuousPowerW,
    motorConstantKm,
    needleFitsSlot,
    plungeStrokeMm,
    warnings,
  };
}
