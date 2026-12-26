import type { DeviceCategory } from './device.js';
import type { WinderMachineProfile } from './winding.js';

export type WinderProtocolDialect = 'wnr1' | 'generic_gcode';

export interface WinderMachineLimits {
  /** Maximum outer diameter of bobbin flange or stator workpiece (mm) */
  maxWorkpieceOdMm: number;
  /** Maximum axial winding window / linear X traverse stroke (mm) */
  maxWindingLengthMm: number;
  /** Minimum core/arbor outer diameter (mm) */
  minCoreDiameterMm: number;
  /** Maximum core outer diameter (mm) */
  maxCoreDiameterMm: number;
  /** Maximum total axial core/workpiece length between headstock & tailstock/endblock (mm) */
  maxCoreLengthMm: number;
  /** Heaviest (lowest AWG number) wire supported */
  minWireAwg: number;
  /** Finest (highest AWG number) wire supported */
  maxWireAwg: number;
  /** Minimum spindle speed (RPM) */
  minSpindleRpm: number;
  /** Maximum safe spindle speed (RPM) */
  maxSpindleRpm: number;
  /** Maximum safe linear traverse feedrate (mm/min) */
  maxTraverseFeedMmMin: number;
  /** Whether firmware natively handles M0 pause (otherwise host pauses after M400) */
  supportsFirmwareM0Pause: boolean;
  /** Whether Y radial feed axis is motorized */
  motorizedYAxis: boolean;
}

export interface WinderMachineSpec {
  readonly id: string;
  readonly name: string;
  readonly shortName: string;
  readonly description: string;
  readonly controller: string;
  readonly baudRate: number;
  readonly protocol: WinderProtocolDialect;
  readonly axesSummary: string;
  readonly supportedDeviceTypes: string[];
  readonly supportedCategories: DeviceCategory[];
  readonly supportedWindingModes: Array<'bobbin' | 'needle_stator'>;
  readonly limits: WinderMachineLimits;
  readonly defaultProfile: WinderMachineProfile;
  readonly leadscrewPitchMm?: number;
  readonly notes: string[];
}
