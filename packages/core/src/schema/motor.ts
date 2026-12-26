export type MotorTopology = 'outrunner' | 'inrunner';
export type MotorTermination = 'star' | 'delta' | 'bipolar_2phase';
export type MagnetGradeId = 'ferrite' | 'n35' | 'n42' | 'n52';
export type StepperType = 'hybrid_pm' | 'variable_reluctance';

export interface ToothWindingAssignment {
  toothIndex: number; // 0-based
  phase: 'A' | 'B' | 'C';
  direction: 1 | -1; // +1 = CW (uppercase), -1 = CCW (lowercase)
  label: string; // 'A', 'a', 'B', 'b', 'C', 'c'
  mechanicalAngleDeg: number;
  electricalAngleDeg: number;
  turns: number;
}

export interface MotorWindingScheme {
  slots: number;
  poles: number;
  phases: 2 | 3;
  notation: string; // e.g. "AacCBbaACcbB" or "ABabABab"
  teeth: ToothWindingAssignment[];
  balanced: boolean;
  pitchFactorKp: number;
  distributionFactorKd: number;
  windingFactorKw: number;
  coggingLcm: number;
  gcdSlotsPoles: number;
  toothPitchDeg: number;
}

export interface Cad2DExport {
  dxfFilename: string;
  dxfContent: string;
  svgFilename: string;
  svgContent: string;
}

export interface MotorDiagramData {
  topology: MotorTopology;
  termination: MotorTermination;
  statorOdMm: number;
  statorIdMm: number;
  airGapMm: number;
  magnetThicknessMm: number;
  rotorBackIronMm: number;
  yokeThicknessMm: number;
  toothWidthMm: number;
  slotOpeningMm: number;
  toothTipThicknessMm: number;
  stackLengthMm: number;
  needleOdMm: number;
  needleFitsSlot: boolean;
  slotAreaMm2: number;
  slotFillFactor: number;
  turnsPerTooth: number;
  scheme: MotorWindingScheme;
  /** 2D closed stator lamination outer/inner contours (mm) */
  laminationContoursMm: Array<Array<{ x: number; y: number }>>;
  /** Optional 2D closed toothed rotor lamination contours (for Hybrid/VR Stepper motors) */
  rotorContoursMm?: Array<Array<{ x: number; y: number }>>;
  /** Optional stepper-specific metadata */
  stepperMeta?: {
    stepperType: StepperType;
    rotorTeeth: number;
    stepAngleDeg: number;
    stepsPerRev: number;
    holdingTorqueNm: number;
    phaseInductanceMh: number;
  };
}
