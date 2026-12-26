import { computeAssemblyBounds } from '../cad/mesh.js';
import { generateMotorNeedleGCode } from '../cad/motor-gcode.js';
import {
  buildMotorNeedleWirePath,
  buildMotorPhaseCoilParts,
  buildMotorRotorParts,
  buildStatorCad2D,
  buildStatorCorePart,
  buildStatorEndInsulatorsPart,
  buildStatorLaminationContours,
} from '../cad/stator.js';
import { WNR1_MACHINE } from '../machines/registry.js';
import { MAGNET_GRADES, solveMotorStatorPhysics } from '../physics/motor.js';
import { COMMON_AWG_OPTIONS } from '../physics/wire.js';
import type {
  AnalysisMetric,
  DeviceGenerationResult,
  DeviceGenerator,
  DevicePreset,
  ParameterField,
} from '../schema/device.js';
import type { WinderMachineSpec } from '../schema/machine.js';
import type { MagnetGradeId, MotorTermination, MotorTopology } from '../schema/motor.js';

export interface BldcMotorParams extends Record<string, unknown> {
  // Core Topology & Slot/Pole
  topology: MotorTopology;
  slots: number;
  poles: number;
  // Stator Core Geometry (measured or custom)
  statorOdMm: number;
  statorIdMm: number;
  stackLengthMm: number;
  yokeThicknessMm: number;
  toothWidthMm: number;
  slotOpeningMm: number;
  toothTipThicknessMm: number;
  insulatorThicknessMm: number;
  // Rotor & Magnets
  airGapMm: number;
  magnetThicknessMm: number;
  rotorBackIronMm: number;
  magnetGrade: MagnetGradeId;
  // Winding
  wireAwg: number;
  windingMode: 'fill_slot' | 'target_turns';
  turnsPerTooth: number;
  slotFillLimit: number;
  termination: MotorTermination;
  // Electrical
  supplyVoltageV: number;
  ambientTempC: number;
  // Winder Needle Setup
  needleOdMm: number;
  plungeClearanceMm: number;
  spindleRpm: number;
  pauseBetweenPhases: boolean;
}

export const BLDC_MOTOR_DEFAULTS: BldcMotorParams = {
  topology: 'outrunner',
  slots: 12,
  poles: 14,
  statorOdMm: 42,
  statorIdMm: 14,
  stackLengthMm: 16,
  yokeThicknessMm: 3.5,
  toothWidthMm: 4.0,
  slotOpeningMm: 2.6,
  toothTipThicknessMm: 1.2,
  insulatorThicknessMm: 0.6,
  airGapMm: 0.6,
  magnetThicknessMm: 2.5,
  rotorBackIronMm: 2.0,
  magnetGrade: 'n42',
  wireAwg: 26,
  windingMode: 'fill_slot',
  turnsPerTooth: 24,
  slotFillLimit: 0.42,
  termination: 'star',
  supplyVoltageV: 12,
  ambientTempC: 25,
  needleOdMm: 1.6,
  plungeClearanceMm: 6,
  spindleRpm: 10,
  pauseBetweenPhases: true,
};

export const BLDC_MOTOR_PRESETS: DevicePreset<BldcMotorParams>[] = [
  {
    id: 'outrunner-12n14p-42mm',
    name: '42mm 12N14P Outrunner',
    description: 'High-efficiency 12N14P (AabBCcAabBCc, kw=0.933) robotics/gimbal outrunner sized for WNR1.',
    params: { ...BLDC_MOTOR_DEFAULTS },
  },
  {
    id: 'outrunner-9n12p-28mm',
    name: '28mm 9N12P Compact',
    description: 'Classic salvaged 2812-class 9N12P (ABCABCABC) hobby outrunner, Delta wired.',
    params: {
      ...BLDC_MOTOR_DEFAULTS,
      topology: 'outrunner',
      slots: 9,
      poles: 12,
      statorOdMm: 28,
      statorIdMm: 10,
      stackLengthMm: 12,
      yokeThicknessMm: 2.4,
      toothWidthMm: 3.0,
      slotOpeningMm: 2.2,
      toothTipThicknessMm: 1.0,
      wireAwg: 28,
      termination: 'delta',
      supplyVoltageV: 12,
    },
  },
  {
    id: 'outrunner-12n14p-56mm',
    name: '56mm 12N14P High-Torque',
    description: 'Near max-envelope WNR1 high-torque 24V outrunner actuator stator.',
    params: {
      ...BLDC_MOTOR_DEFAULTS,
      topology: 'outrunner',
      slots: 12,
      poles: 14,
      statorOdMm: 56,
      statorIdMm: 18,
      stackLengthMm: 22,
      yokeThicknessMm: 4.5,
      toothWidthMm: 5.2,
      slotOpeningMm: 3.2,
      toothTipThicknessMm: 1.5,
      magnetThicknessMm: 3.0,
      wireAwg: 24,
      termination: 'star',
      supplyVoltageV: 24,
    },
  },
  {
    id: 'inrunner-9n6p-44mm',
    name: '44mm 9N6P Inrunner',
    description: 'Internal-rotor 9N6P BLDC stator with wide bore for needle access.',
    params: {
      ...BLDC_MOTOR_DEFAULTS,
      topology: 'inrunner',
      slots: 9,
      poles: 6,
      statorOdMm: 48,
      statorIdMm: 24,
      stackLengthMm: 18,
      yokeThicknessMm: 3.8,
      toothWidthMm: 4.0,
      slotOpeningMm: 2.8,
      toothTipThicknessMm: 1.2,
      airGapMm: 0.7,
      magnetThicknessMm: 3.0,
      rotorBackIronMm: 3.5,
      wireAwg: 26,
      termination: 'star',
      supplyVoltageV: 12,
    },
  },
];

export const BLDC_MOTOR_PARAMETERS: ParameterField[] = [
  // Core Topology
  {
    key: 'topology',
    label: 'Stator Topology',
    group: 'Core Topology & Poles',
    type: 'select',
    description: 'Outrunner (outward teeth, external rotor bell) or Inrunner (inward teeth, internal rotor).',
    defaultValue: BLDC_MOTOR_DEFAULTS.topology,
    options: [
      { value: 'outrunner', label: 'Outrunner (Outward Teeth — Ideal for WNR1)' },
      { value: 'inrunner', label: 'Inrunner (Inward Teeth)' },
    ],
  },
  {
    key: 'slots',
    label: 'Stator Slots / Teeth (N)',
    group: 'Core Topology & Poles',
    type: 'select',
    description: 'Number of stator teeth (must be a multiple of 3 for 3-phase windings).',
    defaultValue: BLDC_MOTOR_DEFAULTS.slots,
    options: [
      { value: 6, label: '6 Slots (6N)' },
      { value: 9, label: '9 Slots (9N)' },
      { value: 12, label: '12 Slots (12N)' },
      { value: 15, label: '15 Slots (15N)' },
      { value: 18, label: '18 Slots (18N)' },
      { value: 24, label: '24 Slots (24N)' },
    ],
  },
  {
    key: 'poles',
    label: 'Rotor Magnetic Poles (P)',
    group: 'Core Topology & Poles',
    type: 'select',
    description: 'Number of alternating N/S permanent magnets on the rotor.',
    defaultValue: BLDC_MOTOR_DEFAULTS.poles,
    options: [
      { value: 4, label: '4 Poles (2 pairs)' },
      { value: 6, label: '6 Poles (3 pairs)' },
      { value: 8, label: '8 Poles (4 pairs)' },
      { value: 10, label: '10 Poles (5 pairs)' },
      { value: 12, label: '12 Poles (6 pairs)' },
      { value: 14, label: '14 Poles (7 pairs)' },
      { value: 16, label: '16 Poles (8 pairs)' },
      { value: 20, label: '20 Poles (10 pairs)' },
      { value: 22, label: '22 Poles (11 pairs)' },
    ],
  },

  // Stator Core Geometry (Salvaged / Custom)
  {
    key: 'statorOdMm',
    label: 'Stator Outer Diameter',
    group: 'Stator Core Geometry',
    type: 'number',
    unit: 'mm',
    description: 'Outer diameter of the stator lamination stack (enter measured OD for salvaged cores).',
    defaultValue: BLDC_MOTOR_DEFAULTS.statorOdMm,
    min: 18,
    max: 200,
    step: 0.5,
  },
  {
    key: 'statorIdMm',
    label: 'Stator Inner Bore',
    group: 'Stator Core Geometry',
    type: 'number',
    unit: 'mm',
    description: 'Center mounting/bearing bore (outrunner) or rotor air-gap bore (inrunner).',
    defaultValue: BLDC_MOTOR_DEFAULTS.statorIdMm,
    min: 5,
    max: 140,
    step: 0.5,
  },
  {
    key: 'stackLengthMm',
    label: 'Lamination Stack Height',
    group: 'Stator Core Geometry',
    type: 'number',
    unit: 'mm',
    description: 'Axial length of the stacked silicon steel laminations or 3D-printed core.',
    defaultValue: BLDC_MOTOR_DEFAULTS.stackLengthMm,
    min: 4,
    max: 120,
    step: 0.5,
  },
  {
    key: 'yokeThicknessMm',
    label: 'Back-Iron Yoke Thickness',
    group: 'Stator Core Geometry',
    type: 'number',
    unit: 'mm',
    description: 'Radial thickness of the magnetic return yoke ring.',
    defaultValue: BLDC_MOTOR_DEFAULTS.yokeThicknessMm,
    min: 1.2,
    max: 20,
    step: 0.2,
  },
  {
    key: 'toothWidthMm',
    label: 'Tooth Stem Width',
    group: 'Stator Core Geometry',
    type: 'number',
    unit: 'mm',
    description: 'Width of each radial tooth stem carrying the concentrated coil.',
    defaultValue: BLDC_MOTOR_DEFAULTS.toothWidthMm,
    min: 1.2,
    max: 25,
    step: 0.2,
  },
  {
    key: 'slotOpeningMm',
    label: 'Slot Opening Gap',
    group: 'Stator Core Geometry',
    type: 'number',
    unit: 'mm',
    description: 'Gap between adjacent tooth tips — must clear the dispensing needle OD!',
    defaultValue: BLDC_MOTOR_DEFAULTS.slotOpeningMm,
    min: 0.8,
    max: 12,
    step: 0.1,
  },
  {
    key: 'toothTipThicknessMm',
    label: 'Tooth Shoe Thickness',
    group: 'Stator Core Geometry',
    type: 'number',
    unit: 'mm',
    description: 'Radial thickness of the flared tooth shoe retaining the windings.',
    defaultValue: BLDC_MOTOR_DEFAULTS.toothTipThicknessMm,
    min: 0.5,
    max: 5,
    step: 0.1,
  },
  {
    key: 'insulatorThicknessMm',
    label: 'End-Cap Insulator',
    group: 'Stator Core Geometry',
    type: 'number',
    unit: 'mm',
    description: 'Thickness of 3D-printable insulating end-caps / slot liners.',
    defaultValue: BLDC_MOTOR_DEFAULTS.insulatorThicknessMm,
    min: 0.3,
    max: 2.5,
    step: 0.1,
  },

  // Rotor & Magnets
  {
    key: 'magnetGrade',
    label: 'Rotor Magnet Grade',
    group: 'Rotor & Magnets',
    type: 'select',
    description: 'Permanent magnet grade used to estimate air-gap flux, Kv, and torque.',
    defaultValue: BLDC_MOTOR_DEFAULTS.magnetGrade,
    options: Object.values(MAGNET_GRADES).map((m) => ({
      value: m.id,
      label: `${m.name} (Br=${m.remanenceBrTesla} T)`,
    })),
  },
  {
    key: 'airGapMm',
    label: 'Radial Air Gap',
    group: 'Rotor & Magnets',
    type: 'number',
    unit: 'mm',
    description: 'Mechanical radial clearance between stator tooth face and rotor magnets.',
    defaultValue: BLDC_MOTOR_DEFAULTS.airGapMm,
    min: 0.2,
    max: 4,
    step: 0.1,
  },
  {
    key: 'magnetThicknessMm',
    label: 'Magnet Thickness',
    group: 'Rotor & Magnets',
    type: 'number',
    unit: 'mm',
    description: 'Radial thickness of the rotor permanent magnets.',
    defaultValue: BLDC_MOTOR_DEFAULTS.magnetThicknessMm,
    min: 1,
    max: 10,
    step: 0.5,
  },

  // Winding
  {
    key: 'wireAwg',
    label: 'Magnet Wire Gauge',
    group: 'Winding',
    type: 'select',
    description: 'Enameled copper wire gauge wound around each stator tooth.',
    defaultValue: BLDC_MOTOR_DEFAULTS.wireAwg,
    options: COMMON_AWG_OPTIONS,
  },
  {
    key: 'windingMode',
    label: 'Winding Mode',
    group: 'Winding',
    type: 'select',
    description: 'Fill each slot to a target copper fill ratio, or specify exact turns per tooth.',
    defaultValue: BLDC_MOTOR_DEFAULTS.windingMode,
    options: [
      { value: 'fill_slot', label: 'Fill Slot to Target Ratio' },
      { value: 'target_turns', label: 'Exact Turns per Tooth' },
    ],
  },
  {
    key: 'turnsPerTooth',
    label: 'Turns per Tooth',
    group: 'Winding',
    type: 'number',
    unit: 'T',
    description: 'Number of turns wound onto each individual stator tooth.',
    defaultValue: BLDC_MOTOR_DEFAULTS.turnsPerTooth,
    min: 2,
    max: 400,
    step: 1,
  },
  {
    key: 'slotFillLimit',
    label: 'Target Slot Fill',
    group: 'Winding',
    type: 'number',
    unit: 'ratio',
    description: 'Target copper fill factor for needle winding (0.35–0.48 is typical).',
    defaultValue: BLDC_MOTOR_DEFAULTS.slotFillLimit,
    min: 0.15,
    max: 0.6,
    step: 0.02,
  },
  {
    key: 'termination',
    label: 'Phase Termination',
    group: 'Winding',
    type: 'select',
    description: 'Star (Y — lower Kv, higher Kt/Nm per amp) or Delta (Δ — √3× higher Kv).',
    defaultValue: BLDC_MOTOR_DEFAULTS.termination,
    options: [
      { value: 'star', label: 'Star / Wye (Y)' },
      { value: 'delta', label: 'Delta (Δ)' },
    ],
  },

  // Electrical
  {
    key: 'supplyVoltageV',
    label: 'Bus Voltage',
    group: 'Electrical',
    type: 'number',
    unit: 'V',
    description: 'DC bus voltage (e.g. 12V = 3S LiPo, 24V = 6S LiPo).',
    defaultValue: BLDC_MOTOR_DEFAULTS.supplyVoltageV,
    min: 3,
    max: 96,
    step: 1,
  },

  // Winder Needle Setup
  {
    key: 'needleOdMm',
    label: 'Dispensing Needle OD',
    group: 'Winder Needle G-Code',
    type: 'number',
    unit: 'mm',
    description: 'Outer diameter of hollow wire-dispensing needle (checked against slot opening!).',
    defaultValue: BLDC_MOTOR_DEFAULTS.needleOdMm,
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
    description: 'Extra X-axis travel past each stator face for clean end-turns.',
    defaultValue: BLDC_MOTOR_DEFAULTS.plungeClearanceMm,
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
    description: 'Stator rotation speed during end-turn oscillation and tooth indexing.',
    defaultValue: BLDC_MOTOR_DEFAULTS.spindleRpm,
    min: 1,
    max: 1500,
    step: 1,
  },
  {
    key: 'pauseBetweenPhases',
    label: 'Pause Between Phases',
    group: 'Winder Needle G-Code',
    type: 'boolean',
    description: 'Pause after Phase A and Phase B to anchor phase leads / star-point taps.',
    defaultValue: BLDC_MOTOR_DEFAULTS.pauseBetweenPhases,
  },
];

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export class BldcMotorGenerator implements DeviceGenerator<BldcMotorParams> {
  readonly id = 'bldc_motor';
  readonly name = 'BLDC / PMSM Motor Stator';
  readonly category = 'motor' as const;
  readonly description =
    'Parametric BLDC/PMSM outrunner & inrunner motor stator core generator with automatic N-slot/P-pole winding solver, DXF/SVG laminations, 3D STL core & end-insulators, Kv/torque physics, and WNR1 needle-winding G-code.';
  readonly status = 'ready' as const;
  readonly parameters = BLDC_MOTOR_PARAMETERS;
  readonly presets = BLDC_MOTOR_PRESETS;

  getDefaultParams(machine: WinderMachineSpec = WNR1_MACHINE): BldcMotorParams {
    return this.validateAndNormalize(
      {
        ...BLDC_MOTOR_DEFAULTS,
        spindleRpm: machine.defaultProfile.spindleRpm,
      },
      machine
    );
  }

  validateAndNormalize(
    input: Partial<BldcMotorParams> = {},
    machine: WinderMachineSpec = WNR1_MACHINE
  ): BldcMotorParams {
    const lim = machine.limits;
    const merged: BldcMotorParams = {
      ...BLDC_MOTOR_DEFAULTS,
      spindleRpm: machine.defaultProfile.spindleRpm,
      ...input,
    };

    const topology: MotorTopology = merged.topology === 'inrunner' ? 'inrunner' : 'outrunner';
    const slots = clamp(Math.round(Number(merged.slots) || 12), 6, 24);
    const poles = clamp(Math.round((Number(merged.poles) || 14) / 2) * 2, 4, 28);

    const statorOdMm = clamp(
      Number(merged.statorOdMm) || 42,
      18,
      Math.min(200, lim.maxWorkpieceOdMm)
    );
    const statorIdMm = clamp(
      Number(merged.statorIdMm) || 14,
      Math.max(4, lim.minCoreDiameterMm),
      Math.max(8, statorOdMm - 10)
    );

    const plungeClearanceMm = clamp(Number(merged.plungeClearanceMm) || 6, 2, 16);
    const maxStackForMachine = Math.max(6, lim.maxWindingLengthMm - 2 * plungeClearanceMm);
    const stackLengthMm = clamp(
      Number(merged.stackLengthMm) || 16,
      4,
      Math.min(120, maxStackForMachine)
    );

    const maxYoke = Math.max(1.5, (statorOdMm - statorIdMm) / 2 - 4.5);
    const yokeThicknessMm = clamp(Number(merged.yokeThicknessMm) || 3.5, 1.2, maxYoke);

    // Keep tooth width physically below chord pitch at slot root
    const rRef = topology === 'outrunner' ? statorIdMm / 2 + yokeThicknessMm : statorIdMm / 2 + 2;
    const maxToothW = Math.max(1.5, ((2 * Math.PI * rRef) / slots) * 0.72);
    const toothWidthMm = clamp(Number(merged.toothWidthMm) || 4.0, 1.2, maxToothW);

    const rGapFace = topology === 'outrunner' ? statorOdMm / 2 : statorIdMm / 2;
    const maxSlotOpen = Math.max(1.2, ((2 * Math.PI * rGapFace) / slots) * 0.65);
    const slotOpeningMm = clamp(Number(merged.slotOpeningMm) || 2.6, 0.8, maxSlotOpen);

    const toothTipThicknessMm = clamp(Number(merged.toothTipThicknessMm) || 1.2, 0.5, 5);
    const insulatorThicknessMm = clamp(Number(merged.insulatorThicknessMm) || 0.6, 0.3, 2.5);
    const airGapMm = clamp(Number(merged.airGapMm) || 0.6, 0.2, 4);
    const magnetThicknessMm = clamp(Number(merged.magnetThicknessMm) || 2.5, 1, 10);
    const rotorBackIronMm = clamp(Number(merged.rotorBackIronMm) || 2.0, 1, 10);
    const magnetGrade: MagnetGradeId =
      merged.magnetGrade in MAGNET_GRADES ? merged.magnetGrade : 'n42';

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
      topology,
      slots,
      poles,
      statorOdMm,
      statorIdMm,
      stackLengthMm,
      yokeThicknessMm,
      toothWidthMm,
      slotOpeningMm,
      toothTipThicknessMm,
      insulatorThicknessMm,
      airGapMm,
      magnetThicknessMm,
      rotorBackIronMm,
      magnetGrade,
      wireAwg,
      windingMode: merged.windingMode === 'target_turns' ? 'target_turns' : 'fill_slot',
      turnsPerTooth: clamp(Math.round(Number(merged.turnsPerTooth) || 24), 2, 400),
      slotFillLimit: clamp(Number(merged.slotFillLimit) || 0.42, 0.15, 0.6),
      termination: merged.termination === 'delta' ? 'delta' : 'star',
      supplyVoltageV: clamp(Number(merged.supplyVoltageV) || 12, 3, 96),
      ambientTempC: clamp(Number(merged.ambientTempC) || 25, -20, 80),
      needleOdMm: clamp(Number(merged.needleOdMm) || 1.6, 0.6, 4.0),
      plungeClearanceMm,
      spindleRpm,
      pauseBetweenPhases: Boolean(merged.pauseBetweenPhases),
    };
  }

  generate(
    input?: Partial<BldcMotorParams>,
    machine: WinderMachineSpec = WNR1_MACHINE
  ): DeviceGenerationResult<BldcMotorParams> {
    const params = this.validateAndNormalize(input, machine);
    const analysis = solveMotorStatorPhysics(params);
    const contours = buildStatorLaminationContours(params);
    const cad2D = buildStatorCad2D(params, contours);
    const gcode = generateMotorNeedleGCode(params, analysis, machine);

    const parts = [
      buildStatorCorePart(params),
      buildStatorEndInsulatorsPart(params),
      ...buildMotorPhaseCoilParts(params, analysis),
      ...buildMotorRotorParts(params),
    ];

    const wirePath = buildMotorNeedleWirePath(params, analysis);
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
        key: 'windingNotation',
        label: 'Winding Sequence',
        value: analysis.scheme.notation,
        category: 'winding',
      },
      {
        key: 'windingFactorKw',
        label: 'Winding Factor (kw)',
        value: Number(analysis.scheme.windingFactorKw.toFixed(3)),
        category: 'magnetic',
      },
      {
        key: 'coggingLcm',
        label: 'Cogging Index (LCM)',
        value: analysis.scheme.coggingLcm,
        category: 'mechanical',
      },
      {
        key: 'kv',
        label: 'Velocity Constant (Kv)',
        value: Math.round(analysis.kvRpmPerV),
        unit: 'RPM/V',
        category: 'electrical',
      },
      {
        key: 'kt',
        label: 'Torque Constant (Kt)',
        value: Number((analysis.ktNmPerA * 1000).toFixed(1)),
        unit: 'mN·m/A',
        category: 'magnetic',
      },
      {
        key: 'noLoadRpm',
        label: `No-Load Speed (${params.supplyVoltageV}V)`,
        value: Math.round(analysis.noLoadRpm),
        unit: 'RPM',
        category: 'mechanical',
      },
      {
        key: 'contTorque',
        label: 'Est. Cont. Torque',
        value: Number((analysis.continuousTorqueNm * 1000).toFixed(1)),
        unit: 'mN·m',
        category: 'magnetic',
      },
      {
        key: 'peakTorque',
        label: 'Est. Stall Torque',
        value: Number(analysis.peakTorqueNm.toFixed(2)),
        unit: 'N·m',
        category: 'magnetic',
      },
      {
        key: 'phaseR',
        label: 'Phase Resistance (hot)',
        value: Number(analysis.phaseResistanceHotOhm.toFixed(3)),
        unit: 'Ω',
        category: 'electrical',
      },
      {
        key: 'llR',
        label: `Line-Line Resistance (${params.termination === 'star' ? 'Y' : 'Δ'})`,
        value: Number(analysis.lineToLineResistanceOhm.toFixed(3)),
        unit: 'Ω',
        category: 'electrical',
      },
      {
        key: 'airGapB',
        label: 'Air-Gap Flux (Bg)',
        value: Number((analysis.airGapFluxTesla * 1000).toFixed(0)),
        unit: 'mT',
        category: 'magnetic',
      },
      {
        key: 'turnsPerTooth',
        label: 'Turns per Tooth',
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
        key: 'slotArea',
        label: 'Gross Slot Area',
        value: Number(analysis.slotAreaMm2.toFixed(1)),
        unit: 'mm²',
        category: 'mechanical',
      },
      {
        key: 'wireLength',
        label: 'Total Wire Length',
        value: `${analysis.totalWireLengthM.toFixed(2)} m (${analysis.wireLengthPerPhaseM.toFixed(2)} m/ph)`,
        category: 'winding',
      },
      {
        key: 'copperMass',
        label: 'Total Copper Weight',
        value: Number(analysis.copperMassGrams.toFixed(1)),
        unit: 'g',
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
      {
        key: 'plungeStroke',
        label: 'Needle X Stroke',
        value: Number(analysis.plungeStrokeMm.toFixed(1)),
        unit: 'mm',
        category: 'mechanical',
      },
    ];

    return {
      deviceType: this.id,
      displayName: `${params.topology === 'outrunner' ? 'Outrunner' : 'Inrunner'} ${params.slots}N${params.poles}P Ø${params.statorOdMm}×${params.stackLengthMm}mm (${analysis.turnsPerTooth}T/tooth AWG ${params.wireAwg})`,
      machineId: machine.id,
      machine,
      params,
      winding: analysis.winding,
      gcode,
      assembly,
      cad2D,
      motorDiagram: {
        topology: params.topology,
        termination: params.termination,
        statorOdMm: params.statorOdMm,
        statorIdMm: params.statorIdMm,
        airGapMm: params.airGapMm,
        magnetThicknessMm: params.magnetThicknessMm,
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
        laminationContoursMm: contours,
      },
      metrics,
      warnings,
      summary: {
        resistanceOhm: Number(analysis.lineToLineResistanceOhm.toFixed(3)),
        inductanceMh: 0,
        currentA: Number(analysis.continuousCurrentA.toFixed(2)),
        powerW: Number(analysis.continuousPowerW.toFixed(1)),
        currentDensityAMm2: 6.0,
        ampereTurns: Math.round(analysis.turnsPerTooth * analysis.continuousCurrentA),
        centerFieldMT: Number((analysis.airGapFluxTesla * 1000).toFixed(0)),
        poleFieldMT: Number((analysis.airGapFluxTesla * 1000).toFixed(0)),
        holdingForceN: 0,
        estimatedTempRiseC: 40,
        wireLengthM: Number(analysis.totalWireLengthM.toFixed(2)),
        copperMassG: Number(analysis.copperMassGrams.toFixed(1)),
        fillFactorPct: Number((analysis.slotFillFactor * 100).toFixed(1)),
        totalTurns: analysis.winding.totalTurns,
        totalLayers: params.slots,
        kvRpmPerV: Math.round(analysis.kvRpmPerV),
        ktNmPerA: Number(analysis.ktNmPerA.toFixed(4)),
        windingFactorKw: Number(analysis.scheme.windingFactorKw.toFixed(3)),
        peakTorqueNm: Number(analysis.peakTorqueNm.toFixed(3)),
        continuousTorqueNm: Number(analysis.continuousTorqueNm.toFixed(4)),
        noLoadRpm: Math.round(analysis.noLoadRpm),
        phaseResistanceOhm: Number(analysis.phaseResistanceHotOhm.toFixed(3)),
        lineToLineResistanceOhm: Number(analysis.lineToLineResistanceOhm.toFixed(3)),
        windingNotation: analysis.scheme.notation,
        coggingLcm: analysis.scheme.coggingLcm,
      },
    };
  }
}
