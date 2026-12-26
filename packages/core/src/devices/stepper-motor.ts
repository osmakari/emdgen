import { computeAssemblyBounds } from '../cad/mesh.js';
import {
  buildStepperCad2D,
  buildStepperCoilParts,
  buildStepperNeedleWirePath,
  buildStepperRotorPart,
  buildStepperStatorAndInsulators,
  generateStepperNeedleGCode,
} from '../cad/stepper.js';
import { WNR1_MACHINE } from '../machines/registry.js';
import { MAGNET_GRADES } from '../physics/motor.js';
import { solveStepperPhysics } from '../physics/stepper.js';
import { COMMON_AWG_OPTIONS } from '../physics/wire.js';
import type {
  AnalysisMetric,
  DeviceGenerationResult,
  DeviceGenerator,
  DevicePreset,
  ParameterField,
} from '../schema/device.js';
import type { WinderMachineSpec } from '../schema/machine.js';
import type { MagnetGradeId, MotorTopology, StepperType } from '../schema/motor.js';

export interface StepperMotorParams extends Record<string, unknown> {
  stepperType: StepperType;
  topology: MotorTopology;
  statorPoles: number;
  rotorTeeth: number;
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

export const STEPPER_MOTOR_DEFAULTS: StepperMotorParams = {
  stepperType: 'variable_reluctance',
  topology: 'outrunner',
  statorPoles: 8,
  rotorTeeth: 6,
  statorOdMm: 44,
  statorIdMm: 14,
  stackLengthMm: 18,
  yokeThicknessMm: 3.8,
  toothWidthMm: 4.8,
  slotOpeningMm: 3.2,
  toothTipThicknessMm: 1.2,
  insulatorThicknessMm: 0.6,
  airGapMm: 0.4,
  rotorToothDepthMm: 3.2,
  rotorBackIronMm: 3.0,
  magnetGrade: 'n42',
  wireAwg: 26,
  windingMode: 'fill_slot',
  turnsPerTooth: 36,
  slotFillLimit: 0.42,
  ratedCurrentA: 1.2,
  supplyVoltageV: 12,
  ambientTempC: 25,
  needleOdMm: 1.6,
  plungeClearanceMm: 6,
  spindleRpm: 10,
  pauseBetweenPhases: true,
};

export const STEPPER_MOTOR_PRESETS: DevicePreset<StepperMotorParams>[] = [
  {
    id: 'vr-outrunner-8p6r-44mm',
    name: '44mm 15° VR Outrunner',
    description: 'Magnet-free 8-pole / 6-tooth Variable Reluctance outrunner — easiest DIY stepper to wind on WNR1.',
    params: { ...STEPPER_MOTOR_DEFAULTS },
  },
  {
    id: 'hybrid-outrunner-8p18r-52mm',
    name: '52mm 5° Hybrid Outrunner',
    description: 'DIY laser-cuttable 18-tooth Hybrid PM outrunner (5°/step, 72 steps/rev) with open outward slots for WNR1.',
    params: {
      ...STEPPER_MOTOR_DEFAULTS,
      stepperType: 'hybrid_pm',
      topology: 'outrunner',
      statorPoles: 8,
      rotorTeeth: 18,
      statorOdMm: 52,
      statorIdMm: 16,
      stackLengthMm: 20,
      yokeThicknessMm: 4.2,
      toothWidthMm: 5.5,
      slotOpeningMm: 3.5,
      rotorToothDepthMm: 2.2,
      wireAwg: 26,
      ratedCurrentA: 1.5,
      supplyVoltageV: 24,
    },
  },
  {
    id: 'hybrid-inrunner-nema17-42mm',
    name: '42mm NEMA-17 (1.8° Hybrid)',
    description: 'Classic 200-step/rev (1.8°) 8-pole / 50-tooth bipolar Hybrid PM stepper driven by EMDRV.',
    params: {
      ...STEPPER_MOTOR_DEFAULTS,
      stepperType: 'hybrid_pm',
      topology: 'inrunner',
      statorPoles: 8,
      rotorTeeth: 50,
      statorOdMm: 42,
      statorIdMm: 22,
      stackLengthMm: 24,
      yokeThicknessMm: 3.2,
      toothWidthMm: 4.0,
      slotOpeningMm: 2.4,
      toothTipThicknessMm: 1.0,
      airGapMm: 0.25,
      rotorToothDepthMm: 1.2,
      wireAwg: 26,
      ratedCurrentA: 1.5,
      supplyVoltageV: 24,
    },
  },
  {
    id: 'vr-inrunner-8p10r-48mm',
    name: '48mm 9° VR Inrunner',
    description: 'Magnet-free 8-pole / 10-tooth Variable Reluctance inrunner (9°/step, 40 steps/rev).',
    params: {
      ...STEPPER_MOTOR_DEFAULTS,
      stepperType: 'variable_reluctance',
      topology: 'inrunner',
      statorPoles: 8,
      rotorTeeth: 10,
      statorOdMm: 48,
      statorIdMm: 24,
      stackLengthMm: 20,
      yokeThicknessMm: 3.6,
      toothWidthMm: 4.2,
      slotOpeningMm: 2.8,
      rotorToothDepthMm: 2.8,
      wireAwg: 26,
      ratedCurrentA: 1.4,
      supplyVoltageV: 12,
    },
  },
];

export const STEPPER_MOTOR_PARAMETERS: ParameterField[] = [
  {
    key: 'stepperType',
    label: 'Stepper Architecture',
    group: 'Stepper Architecture',
    type: 'select',
    description: 'Variable Reluctance needs NO magnets (pure toothed steel rotor); Hybrid PM adds an axial magnet for higher holding torque.',
    defaultValue: STEPPER_MOTOR_DEFAULTS.stepperType,
    options: [
      { value: 'variable_reluctance', label: 'Variable Reluctance (Magnet-Free Steel Rotor)' },
      { value: 'hybrid_pm', label: 'Hybrid Permanent Magnet (NEMA-style Vernier)' },
    ],
  },
  {
    key: 'topology',
    label: 'Core Topology',
    group: 'Stepper Architecture',
    type: 'select',
    description: 'Outrunner (outward poles — easiest to wind on WNR1) or Inrunner (classic NEMA-style).',
    defaultValue: STEPPER_MOTOR_DEFAULTS.topology,
    options: [
      { value: 'outrunner', label: 'Outrunner (Outward Poles — Ideal for WNR1)' },
      { value: 'inrunner', label: 'Inrunner (Inward Poles — NEMA Style)' },
    ],
  },
  {
    key: 'statorPoles',
    label: 'Main Stator Poles',
    group: 'Stepper Architecture',
    type: 'select',
    description: 'Number of salient wound stator poles (4 or 8 for 2-phase bipolar A/B).',
    defaultValue: STEPPER_MOTOR_DEFAULTS.statorPoles,
    options: [
      { value: 4, label: '4 Poles (A B a b)' },
      { value: 8, label: '8 Poles (A B a b A B a b)' },
    ],
  },
  {
    key: 'rotorTeeth',
    label: 'Rotor Teeth (Zr)',
    group: 'Stepper Architecture',
    type: 'select',
    description: 'Number of gear-like teeth on the stepper rotor (controls step angle!).',
    defaultValue: STEPPER_MOTOR_DEFAULTS.rotorTeeth,
    options: [
      { value: 6, label: '6 Teeth (15° VR / 15° Hybrid)' },
      { value: 10, label: '10 Teeth (9° VR / 9° Hybrid)' },
      { value: 12, label: '12 Teeth (7.5° Hybrid)' },
      { value: 18, label: '18 Teeth (5.0° DIY Hybrid)' },
      { value: 25, label: '25 Teeth (3.6° Hybrid)' },
      { value: 50, label: '50 Teeth (1.8° NEMA-17 Hybrid)' },
    ],
  },
  // Core Geometry
  {
    key: 'statorOdMm',
    label: 'Stator Outer Diameter',
    group: 'Stator & Rotor Geometry',
    type: 'number',
    unit: 'mm',
    description: 'Outer diameter of the stator lamination stack.',
    defaultValue: STEPPER_MOTOR_DEFAULTS.statorOdMm,
    min: 20,
    max: 180,
    step: 0.5,
  },
  {
    key: 'statorIdMm',
    label: 'Stator Inner Bore',
    group: 'Stator & Rotor Geometry',
    type: 'number',
    unit: 'mm',
    description: 'Center mounting bore (outrunner) or rotor air-gap bore (inrunner).',
    defaultValue: STEPPER_MOTOR_DEFAULTS.statorIdMm,
    min: 5,
    max: 120,
    step: 0.5,
  },
  {
    key: 'stackLengthMm',
    label: 'Lamination Stack Height',
    group: 'Stator & Rotor Geometry',
    type: 'number',
    unit: 'mm',
    description: 'Axial thickness of the stacked steel core.',
    defaultValue: STEPPER_MOTOR_DEFAULTS.stackLengthMm,
    min: 5,
    max: 120,
    step: 1,
  },
  {
    key: 'yokeThicknessMm',
    label: 'Back-Iron Yoke',
    group: 'Stator & Rotor Geometry',
    type: 'number',
    unit: 'mm',
    description: 'Radial thickness of stator magnetic return yoke.',
    defaultValue: STEPPER_MOTOR_DEFAULTS.yokeThicknessMm,
    min: 1.5,
    max: 18,
    step: 0.2,
  },
  {
    key: 'toothWidthMm',
    label: 'Pole Stem Width',
    group: 'Stator & Rotor Geometry',
    type: 'number',
    unit: 'mm',
    description: 'Width of each salient wound stator pole.',
    defaultValue: STEPPER_MOTOR_DEFAULTS.toothWidthMm,
    min: 1.5,
    max: 24,
    step: 0.2,
  },
  {
    key: 'slotOpeningMm',
    label: 'Slot Opening Gap',
    group: 'Stator & Rotor Geometry',
    type: 'number',
    unit: 'mm',
    description: 'Gap between adjacent pole tips (must clear WNR1 dispensing needle!).',
    defaultValue: STEPPER_MOTOR_DEFAULTS.slotOpeningMm,
    min: 0.8,
    max: 14,
    step: 0.1,
  },
  {
    key: 'airGapMm',
    label: 'Radial Air Gap',
    group: 'Stator & Rotor Geometry',
    type: 'number',
    unit: 'mm',
    description: 'Keep as small as mechanically possible (0.2–0.5 mm) for strong stepper torque!',
    defaultValue: STEPPER_MOTOR_DEFAULTS.airGapMm,
    min: 0.15,
    max: 2.0,
    step: 0.05,
  },
  {
    key: 'rotorToothDepthMm',
    label: 'Rotor Tooth Depth',
    group: 'Stator & Rotor Geometry',
    type: 'number',
    unit: 'mm',
    description: 'Radial height of the rotor gear teeth.',
    defaultValue: STEPPER_MOTOR_DEFAULTS.rotorToothDepthMm,
    min: 0.6,
    max: 8,
    step: 0.2,
  },
  // Winding
  {
    key: 'wireAwg',
    label: 'Magnet Wire Gauge',
    group: '2-Phase Bipolar Winding',
    type: 'select',
    description: 'Enameled copper wire gauge for Phase A (A+/A−) and Phase B (B+/B−).',
    defaultValue: STEPPER_MOTOR_DEFAULTS.wireAwg,
    options: COMMON_AWG_OPTIONS,
  },
  {
    key: 'windingMode',
    label: 'Winding Mode',
    group: '2-Phase Bipolar Winding',
    type: 'select',
    description: 'Fill slots to target ratio or specify exact turns per stator pole.',
    defaultValue: STEPPER_MOTOR_DEFAULTS.windingMode,
    options: [
      { value: 'fill_slot', label: 'Fill Slot to Target Ratio' },
      { value: 'target_turns', label: 'Exact Turns per Pole' },
    ],
  },
  {
    key: 'turnsPerTooth',
    label: 'Turns per Pole',
    group: '2-Phase Bipolar Winding',
    type: 'number',
    unit: 'T',
    description: 'Turns wound around each salient stator pole.',
    defaultValue: STEPPER_MOTOR_DEFAULTS.turnsPerTooth,
    min: 4,
    max: 500,
    step: 2,
  },
  {
    key: 'slotFillLimit',
    label: 'Target Slot Fill',
    group: '2-Phase Bipolar Winding',
    type: 'number',
    unit: 'ratio',
    description: 'Target copper fill factor for needle winding (0.35–0.48 typical).',
    defaultValue: STEPPER_MOTOR_DEFAULTS.slotFillLimit,
    min: 0.15,
    max: 0.58,
    step: 0.02,
  },
  // Electrical
  {
    key: 'ratedCurrentA',
    label: 'Target Phase Current',
    group: 'Driver & Electrical (EMDRV)',
    type: 'number',
    unit: 'A',
    description: 'Chopper/FOC phase current limit set on driver (e.g. EMDRV or TMC2209).',
    defaultValue: STEPPER_MOTOR_DEFAULTS.ratedCurrentA,
    min: 0.2,
    max: 10,
    step: 0.1,
  },
  {
    key: 'supplyVoltageV',
    label: 'Driver Bus Voltage',
    group: 'Driver & Electrical (EMDRV)',
    type: 'number',
    unit: 'V',
    description: 'Higher bus voltage overcomes coil inductance for faster pull-out RPM.',
    defaultValue: STEPPER_MOTOR_DEFAULTS.supplyVoltageV,
    min: 5,
    max: 48,
    step: 1,
  },
  {
    key: 'magnetGrade',
    label: 'Hybrid Rotor Magnet',
    group: 'Driver & Electrical (EMDRV)',
    type: 'select',
    description: 'Axial rotor magnet grade (used in Hybrid PM stepper mode).',
    defaultValue: STEPPER_MOTOR_DEFAULTS.magnetGrade,
    options: Object.values(MAGNET_GRADES).map((m) => ({
      value: m.id,
      label: `${m.name} (Br=${m.remanenceBrTesla} T)`,
    })),
  },
  // Winder Needle Setup
  {
    key: 'needleOdMm',
    label: 'Dispensing Needle OD',
    group: 'Winder Needle G-Code',
    type: 'number',
    unit: 'mm',
    description: 'Outer diameter of wire dispensing needle checked against slot opening.',
    defaultValue: STEPPER_MOTOR_DEFAULTS.needleOdMm,
    min: 0.6,
    max: 4.0,
    step: 0.1,
  },
  {
    key: 'plungeClearanceMm',
    label: 'End-Turn Plunge Margin',
    group: 'Winder Needle G-Code',
    type: 'number',
    unit: 'mm',
    description: 'Extra axial stroke past each stator face for end-turns.',
    defaultValue: STEPPER_MOTOR_DEFAULTS.plungeClearanceMm,
    min: 2,
    max: 16,
    step: 0.5,
  },
  {
    key: 'spindleRpm',
    label: 'Indexer Speed (A-axis)',
    group: 'Winder Needle G-Code',
    type: 'number',
    unit: 'RPM',
    description: 'Stator rotation speed during end-turn oscillation.',
    defaultValue: STEPPER_MOTOR_DEFAULTS.spindleRpm,
    min: 1,
    max: 1500,
    step: 1,
  },
  {
    key: 'pauseBetweenPhases',
    label: 'Pause Between Phases',
    group: 'Winder Needle G-Code',
    type: 'boolean',
    description: 'Pause after Phase A (A+/A−) before starting Phase B (B+/B−).',
    defaultValue: STEPPER_MOTOR_DEFAULTS.pauseBetweenPhases,
  },
];

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export class StepperMotorGenerator implements DeviceGenerator<StepperMotorParams> {
  readonly id = 'stepper_motor';
  readonly name = 'Hybrid / VR Stepper Motor';
  readonly category = 'stepper' as const;
  readonly description =
    'Parametric 2-phase bipolar Variable Reluctance (magnet-free) and Hybrid PM stepper motor generator with toothed rotor CAD, DXF/SVG laminations, STL exports, holding torque & inductance physics, and WNR1 needle G-code.';
  readonly status = 'ready' as const;
  readonly parameters = STEPPER_MOTOR_PARAMETERS;
  readonly presets = STEPPER_MOTOR_PRESETS;

  getDefaultParams(machine: WinderMachineSpec = WNR1_MACHINE): StepperMotorParams {
    return this.validateAndNormalize(
      {
        ...STEPPER_MOTOR_DEFAULTS,
        spindleRpm: machine.defaultProfile.spindleRpm,
      },
      machine
    );
  }

  validateAndNormalize(
    input: Partial<StepperMotorParams> = {},
    machine: WinderMachineSpec = WNR1_MACHINE
  ): StepperMotorParams {
    const lim = machine.limits;
    const merged: StepperMotorParams = {
      ...STEPPER_MOTOR_DEFAULTS,
      spindleRpm: machine.defaultProfile.spindleRpm,
      ...input,
    };

    const stepperType: StepperType =
      merged.stepperType === 'hybrid_pm' ? 'hybrid_pm' : 'variable_reluctance';
    const topology: MotorTopology = merged.topology === 'inrunner' ? 'inrunner' : 'outrunner';
    const statorPoles = Number(merged.statorPoles) === 4 ? 4 : 8;
    const rotorTeeth = clamp(Math.round(Number(merged.rotorTeeth) || 6), 4, 50);

    const statorOdMm = clamp(
      Number(merged.statorOdMm) || 44,
      20,
      Math.min(180, lim.maxWorkpieceOdMm)
    );
    const statorIdMm = clamp(
      Number(merged.statorIdMm) || 14,
      Math.max(4, lim.minCoreDiameterMm),
      Math.max(8, statorOdMm - 10)
    );

    const plungeClearanceMm = clamp(Number(merged.plungeClearanceMm) || 6, 2, 16);
    const maxStackForMachine = Math.max(6, lim.maxWindingLengthMm - 2 * plungeClearanceMm);
    const stackLengthMm = clamp(
      Number(merged.stackLengthMm) || 18,
      5,
      Math.min(120, maxStackForMachine)
    );

    const maxYoke = Math.max(1.5, (statorOdMm - statorIdMm) / 2 - 4.5);
    const yokeThicknessMm = clamp(Number(merged.yokeThicknessMm) || 3.8, 1.5, maxYoke);

    const rRef = topology === 'outrunner' ? statorIdMm / 2 + yokeThicknessMm : statorIdMm / 2 + 2;
    const maxToothW = Math.max(1.8, ((2 * Math.PI * rRef) / statorPoles) * 0.72);
    const toothWidthMm = clamp(Number(merged.toothWidthMm) || 4.8, 1.5, maxToothW);

    const rGapFace = topology === 'outrunner' ? statorOdMm / 2 : statorIdMm / 2;
    const maxSlotOpen = Math.max(1.2, ((2 * Math.PI * rGapFace) / statorPoles) * 0.68);
    const slotOpeningMm = clamp(Number(merged.slotOpeningMm) || 3.2, 0.8, maxSlotOpen);

    const wireAwg = clamp(
      Math.round(Number(merged.wireAwg) || 26),
      Math.max(10, lim.minWireAwg),
      Math.min(44, lim.maxWireAwg)
    );
    const spindleRpm = clamp(
      Number(merged.spindleRpm) || machine.defaultProfile.spindleRpm,
      lim.minSpindleRpm,
      lim.maxSpindleRpm
    );

    return {
      stepperType,
      topology,
      statorPoles,
      rotorTeeth,
      statorOdMm,
      statorIdMm,
      stackLengthMm,
      yokeThicknessMm,
      toothWidthMm,
      slotOpeningMm,
      toothTipThicknessMm: clamp(Number(merged.toothTipThicknessMm) || 1.2, 0.5, 4),
      insulatorThicknessMm: clamp(Number(merged.insulatorThicknessMm) || 0.6, 0.3, 2.5),
      airGapMm: clamp(Number(merged.airGapMm) || 0.4, 0.15, 2.0),
      rotorToothDepthMm: clamp(Number(merged.rotorToothDepthMm) || 3.2, 0.6, 8),
      rotorBackIronMm: clamp(Number(merged.rotorBackIronMm) || 3.0, 1.2, 10),
      magnetGrade: merged.magnetGrade in MAGNET_GRADES ? merged.magnetGrade : 'n42',
      wireAwg,
      windingMode: merged.windingMode === 'target_turns' ? 'target_turns' : 'fill_slot',
      turnsPerTooth: clamp(Math.round(Number(merged.turnsPerTooth) || 36), 4, 500),
      slotFillLimit: clamp(Number(merged.slotFillLimit) || 0.42, 0.15, 0.58),
      ratedCurrentA: clamp(Number(merged.ratedCurrentA) || 1.2, 0.2, 10),
      supplyVoltageV: clamp(Number(merged.supplyVoltageV) || 12, 5, 48),
      ambientTempC: clamp(Number(merged.ambientTempC) || 25, -20, 80),
      needleOdMm: clamp(Number(merged.needleOdMm) || 1.6, 0.6, 4.0),
      plungeClearanceMm,
      spindleRpm,
      pauseBetweenPhases: Boolean(merged.pauseBetweenPhases),
    };
  }

  generate(
    input?: Partial<StepperMotorParams>,
    machine: WinderMachineSpec = WNR1_MACHINE
  ): DeviceGenerationResult<StepperMotorParams> {
    const params = this.validateAndNormalize(input, machine);
    const analysis = solveStepperPhysics(params);
    const { statorContours, rotorContours, statorCore, endCaps } =
      buildStepperStatorAndInsulators(params);
    const cad2D = buildStepperCad2D(params, statorContours, rotorContours);
    const gcode = generateStepperNeedleGCode(params, analysis, machine);

    const parts = [
      statorCore,
      endCaps,
      ...buildStepperCoilParts(params, analysis),
      buildStepperRotorPart(params),
    ];

    const wirePath = buildStepperNeedleWirePath(params, analysis);
    const assembly = {
      parts,
      wirePath,
      boundsMm: computeAssemblyBounds(parts),
    };

    const warnings = [...analysis.warnings];
    if (analysis.plungeStrokeMm > machine.limits.maxWindingLengthMm) {
      warnings.push({
        level: 'error',
        code: 'MACHINE_PLUNGE_EXCEEDED',
        message: `Needle plunge stroke (${analysis.plungeStrokeMm.toFixed(1)} mm) exceeds ${machine.shortName} X travel (${machine.limits.maxWindingLengthMm} mm).`,
      });
    }

    const metrics: AnalysisMetric[] = [
      {
        key: 'stepAngle',
        label: 'Full-Step Angle',
        value: Number(analysis.stepAngleDeg.toFixed(2)),
        unit: '°/step',
        category: 'mechanical',
      },
      {
        key: 'stepsPerRev',
        label: 'Resolution (Full / 16×)',
        value: `${analysis.stepsPerRev} / ${analysis.stepsPerRev * 16}`,
        unit: 'steps/rev',
        category: 'mechanical',
      },
      {
        key: 'windingSeq',
        label: '2-Phase Sequence',
        value: analysis.scheme.notation,
        category: 'winding',
      },
      {
        key: 'holdingTorque',
        label: 'Est. Holding Torque',
        value: Number((analysis.holdingTorqueNm * 1000).toFixed(1)),
        unit: 'mN·m',
        category: 'magnetic',
      },
      {
        key: 'detentTorque',
        label: 'Unpowered Detent',
        value: Number((analysis.detentTorqueNm * 1000).toFixed(1)),
        unit: 'mN·m',
        category: 'magnetic',
      },
      {
        key: 'phaseR',
        label: 'Phase Resistance (hot)',
        value: Number(analysis.phaseResistanceHotOhm.toFixed(2)),
        unit: 'Ω',
        category: 'electrical',
      },
      {
        key: 'phaseL',
        label: 'Phase Inductance (Est.)',
        value: Number(analysis.phaseInductanceMh.toFixed(2)),
        unit: 'mH',
        category: 'electrical',
      },
      {
        key: 'phaseCurrent',
        label: 'Effective Phase Current',
        value: Number(analysis.effectiveCurrentA.toFixed(2)),
        unit: 'A',
        category: 'electrical',
      },
      {
        key: 'maxRpm',
        label: `Pull-Out Speed (${params.supplyVoltageV}V)`,
        value: Math.round(analysis.maxPullOutRpm),
        unit: 'RPM',
        category: 'mechanical',
      },
      {
        key: 'timeConst',
        label: 'Electrical L/R Time',
        value: Number(analysis.timeConstantMs.toFixed(2)),
        unit: 'ms',
        category: 'electrical',
      },
      {
        key: 'powerW',
        label: 'Total Holding Power',
        value: Number(analysis.totalPowerW.toFixed(1)),
        unit: 'W',
        category: 'thermal',
      },
      {
        key: 'currentDensity',
        label: 'Current Density',
        value: Number(analysis.currentDensityAMm2.toFixed(2)),
        unit: 'A/mm²',
        category: 'thermal',
      },
      {
        key: 'turnsPerPole',
        label: 'Turns per Pole',
        value: `${analysis.turnsPerTooth} T (${analysis.winding.totalTurns} total)`,
        category: 'winding',
      },
      {
        key: 'slotFill',
        label: 'Copper Slot Fill',
        value: Number((analysis.slotFillFactor * 100).toFixed(1)),
        unit: '%',
        category: 'winding',
      },
      {
        key: 'wireLength',
        label: 'Total Wire Length',
        value: `${analysis.totalWireLengthM.toFixed(2)} m (${analysis.wireLengthPerPhaseM.toFixed(2)} m/ph)`,
        category: 'winding',
      },
      {
        key: 'needleCheck',
        label: 'Needle Clearance',
        value: analysis.needleFitsSlot
          ? `OK (+${(params.slotOpeningMm - params.needleOdMm).toFixed(1)} mm)`
          : `COLLISION (${(params.slotOpeningMm - params.needleOdMm).toFixed(1)} mm)`,
        category: 'mechanical',
      },
    ];

    return {
      deviceType: this.id,
      displayName: `${params.stepperType === 'hybrid_pm' ? 'Hybrid' : 'VR'} Stepper ${params.statorPoles}P/${params.rotorTeeth}R (${analysis.stepAngleDeg.toFixed(1)}° · AWG ${params.wireAwg})`,
      machineId: machine.id,
      machine,
      params,
      winding: analysis.winding,
      gcode,
      assembly,
      cad2D,
      motorDiagram: {
        topology: params.topology,
        termination: 'bipolar_2phase',
        statorOdMm: params.statorOdMm,
        statorIdMm: params.statorIdMm,
        airGapMm: params.airGapMm,
        magnetThicknessMm: params.rotorToothDepthMm,
        rotorBackIronMm: params.rotorBackIronMm,
        yokeThicknessMm: params.yokeThicknessMm,
        toothWidthMm: params.toothWidthMm,
        slotOpeningMm: params.slotOpeningMm,
        toothTipThicknessMm: params.toothTipThicknessMm,
        stackLengthMm: params.stackLengthMm,
        needleOdMm: params.needleOdMm,
        needleFitsSlot: analysis.needleFitsSlot,
        slotAreaMm2: analysis.slotAreaMm2,
        slotFillFactor: analysis.slotFillFactor,
        turnsPerTooth: analysis.turnsPerTooth,
        scheme: analysis.scheme,
        laminationContoursMm: statorContours,
        rotorContoursMm: rotorContours,
        stepperMeta: {
          stepperType: params.stepperType,
          rotorTeeth: params.rotorTeeth,
          stepAngleDeg: analysis.stepAngleDeg,
          stepsPerRev: analysis.stepsPerRev,
          holdingTorqueNm: analysis.holdingTorqueNm,
          phaseInductanceMh: analysis.phaseInductanceMh,
        },
      },
      metrics,
      warnings,
      summary: {
        resistanceOhm: Number(analysis.phaseResistanceHotOhm.toFixed(3)),
        inductanceMh: Number(analysis.phaseInductanceMh.toFixed(3)),
        currentA: Number(analysis.effectiveCurrentA.toFixed(2)),
        powerW: Number(analysis.totalPowerW.toFixed(1)),
        currentDensityAMm2: Number(analysis.currentDensityAMm2.toFixed(2)),
        ampereTurns: Math.round(analysis.turnsPerTooth * analysis.effectiveCurrentA),
        centerFieldMT: 0,
        poleFieldMT: 0,
        holdingForceN: 0,
        estimatedTempRiseC: 45,
        wireLengthM: Number(analysis.totalWireLengthM.toFixed(2)),
        copperMassG: Number(analysis.copperMassGrams.toFixed(1)),
        fillFactorPct: Number((analysis.slotFillFactor * 100).toFixed(1)),
        totalTurns: analysis.winding.totalTurns,
        totalLayers: params.statorPoles,
        phaseResistanceOhm: Number(analysis.phaseResistanceHotOhm.toFixed(3)),
        windingNotation: analysis.scheme.notation,
        stepAngleDeg: Number(analysis.stepAngleDeg.toFixed(2)),
        stepsPerRev: analysis.stepsPerRev,
        holdingTorqueNm: Number(analysis.holdingTorqueNm.toFixed(4)),
        phaseInductanceMh: Number(analysis.phaseInductanceMh.toFixed(2)),
        maxPullOutRpm: Math.round(analysis.maxPullOutRpm),
      },
    };
  }
}
