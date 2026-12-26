import type { SceneAssembly } from './geometry.js';
import type { WinderMachineSpec } from './machine.js';
import type { Cad2DExport, MotorDiagramData } from './motor.js';
import type { GCodeProgram, WindingPlan } from './winding.js';
import type { FeaExport, FieldGrid2D } from './simulation.js';

export type DeviceCategory = 'electromagnet' | 'motor' | 'stepper' | 'transformer' | 'inductor';

export interface ParameterOption {
  value: string | number;
  label: string;
  description?: string;
  disabled?: boolean;
}

export interface ParameterField {
  key: string;
  label: string;
  group: string;
  type: 'number' | 'select' | 'boolean';
  unit?: string;
  description: string;
  defaultValue: number | string | boolean;
  min?: number;
  max?: number;
  step?: number;
  options?: ParameterOption[];
  machineLimitNote?: string;
}

export interface DevicePreset<TParams = Record<string, unknown>> {
  id: string;
  name: string;
  description: string;
  params: TParams;
}

export interface EngineeringWarning {
  level: 'info' | 'warning' | 'error';
  code: string;
  message: string;
}

export interface AnalysisMetric {
  key: string;
  label: string;
  value: number | string;
  unit?: string;
  category: 'electrical' | 'magnetic' | 'mechanical' | 'thermal' | 'winding';
  precision?: number;
}

export interface DeviceGenerationResult<TParams = Record<string, unknown>> {
  deviceType: string;
  displayName: string;
  machineId: string;
  machine: WinderMachineSpec;
  params: TParams;
  winding: WindingPlan;
  gcode: GCodeProgram;
  assembly: SceneAssembly;
  field2D?: FieldGrid2D;
  feaExport?: FeaExport;
  cad2D?: Cad2DExport;
  motorDiagram?: MotorDiagramData;
  metrics: AnalysisMetric[];
  warnings: EngineeringWarning[];
  summary: {
    resistanceOhm: number;
    inductanceMh: number;
    currentA: number;
    powerW: number;
    currentDensityAMm2: number;
    ampereTurns: number;
    centerFieldMT: number;
    poleFieldMT: number;
    holdingForceN: number;
    estimatedTempRiseC: number;
    wireLengthM: number;
    copperMassG: number;
    fillFactorPct: number;
    totalTurns: number;
    totalLayers: number;
    // Optional motor-specific headline metrics
    kvRpmPerV?: number;
    ktNmPerA?: number;
    windingFactorKw?: number;
    peakTorqueNm?: number;
    continuousTorqueNm?: number;
    noLoadRpm?: number;
    phaseResistanceOhm?: number;
    lineToLineResistanceOhm?: number;
    windingNotation?: string;
    coggingLcm?: number;
    // Optional stepper-specific headline metrics
    stepAngleDeg?: number;
    stepsPerRev?: number;
    holdingTorqueNm?: number;
    phaseInductanceMh?: number;
    maxPullOutRpm?: number;
  };
}

export interface DeviceGenerator<TParams extends Record<string, unknown> = Record<string, unknown>> {
  readonly id: string;
  readonly name: string;
  readonly category: DeviceCategory;
  readonly description: string;
  readonly status: 'ready' | 'planned';
  readonly parameters: ParameterField[];
  readonly presets: DevicePreset<TParams>[];
  getDefaultParams(machine?: WinderMachineSpec): TParams;
  validateAndNormalize(input: Partial<TParams>, machine?: WinderMachineSpec): TParams;
  generate(input?: Partial<TParams>, machine?: WinderMachineSpec): DeviceGenerationResult<TParams>;
}
