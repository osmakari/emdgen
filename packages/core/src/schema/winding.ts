import type { WinderProtocolDialect } from './machine.js';

export type WindingPattern = 'linear' | 'orthocyclic';

export interface WinderMachineProfile {
  name: string;
  /** Firmware G-code dialect ('wnr1' for WNR1 ESP32, 'generic_gcode' for GRBL/Marlin) */
  protocol?: WinderProtocolDialect;
  /** G-code axis letter for rotating spindle (e.g. 'A' or 'E') */
  spindleAxis: 'A' | 'E' | 'X';
  /** G-code axis letter for linear wire guide traverse (e.g. 'X' or 'Y' or 'Z') */
  traverseAxis: 'X' | 'Y' | 'Z';
  /** Units for spindle axis: 'turns' (1.0 = 1 rev) or 'degrees' (360.0 = 1 rev) */
  spindleUnits: 'turns' | 'degrees';
  /** Nominal spindle speed in RPM */
  spindleRpm: number;
  /** Slow lead-in/lead-out speed in RPM */
  leadSpeedRpm: number;
  /** Target linear traverse feedrate in mm/min (used by WNR1 F<mm/min>) */
  traverseFeedMmMin?: number;
  /** Optional leadscrew pitch in mm/rev (emits M93 P<pitch> on WNR1) */
  leadscrewPitchMm?: number;
  /** Lead-in anchor turns before starting main winding */
  leadInTurns: number;
  /** Dwell at flange turnaround in milliseconds */
  endTurnDwellMs: number;
  /** Insert pause between layers for manual insulation tape */
  pauseBetweenLayers: boolean;
  /** Optional wire tension target in Newtons (emitted as comment / M-code) */
  tensionNewtons: number;
  /** Traverse origin offset in mm (distance from winder home to left inner flange face) */
  traverseOriginMm: number;
}

export interface WindingLayer {
  layerIndex: number; // 0-based
  direction: 1 | -1; // +1 = left->right, -1 = right->left
  turns: number;
  startZMm: number;
  endZMm: number;
  meanDiameterMm: number;
  innerDiameterMm: number;
  outerDiameterMm: number;
  wireLengthMm: number;
  pitchMm: number;
}

export interface ToolpathSegment {
  layerIndex: number;
  direction: 1 | -1;
  startTurn: number;
  endTurn: number;
  startTraverseMm: number;
  endTraverseMm: number;
  radiusMm: number;
  spindleRpm: number;
  kind: 'lead-in' | 'wind' | 'dwell' | 'pause' | 'lead-out';
}

export interface WindingPlan {
  pattern: WindingPattern;
  wireGaugeAwg: number;
  bareDiameterMm: number;
  insulatedDiameterMm: number;
  totalTurns: number;
  totalLayers: number;
  turnsPerFullLayer: number;
  windingLengthMm: number;
  innerWindingDiameterMm: number;
  outerWindingDiameterMm: number;
  radialBuildMm: number;
  maxAllowedRadialBuildMm: number;
  wireLengthM: number;
  copperMassGrams: number;
  copperFillFactor: number;
  layers: WindingLayer[];
}

export interface GCodeProgram {
  profile: WinderMachineProfile;
  lines: string[];
  code: string;
  segments: ToolpathSegment[];
  estimatedDurationSec: number;
  totalSpindleTurns: number;
}
