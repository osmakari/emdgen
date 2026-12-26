export type MotorTopology = 'outrunner' | 'inrunner';
export type MotorTermination = 'star' | 'delta';
export type MagnetGradeId = 'ferrite' | 'n35' | 'n42' | 'n52';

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
  phases: 3;
  notation: string; // e.g. "AabBCcAabBCc" or "ABCABCABC"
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
  /** 2D closed lamination outer/inner contours (mm) for accurate UI cross-section rendering */
  laminationContoursMm: Array<Array<{ x: number; y: number }>>;
}
