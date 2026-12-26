import type { ParameterField } from '../schema/device.js';
import type { WinderMachineSpec } from '../schema/machine.js';

/**
 * WNR1 — First-generation 3D-printed 2-axis (+ manual Y slide) coil & stator winder.
 * Specifications derived directly from wnr1/docs/mechanics.md, wnr1/firmware/include/config.h,
 * and wnr1/firmware/PROTOCOL.md.
 */
export const WNR1_MACHINE: WinderMachineSpec = {
  id: 'wnr1',
  name: 'WNR1 — 2-Axis 28BYJ-48 Winder (ESP32)',
  shortName: 'WNR1 (V1)',
  description:
    '2-stepper 28BYJ-48 + NodeMCU-32S (ESP32) winder with Ø16 pipe rails, DIN 933 M10×1.5 leadscrew, and manual Y needle slide. Supports bobbin winding & motor stator needle winding.',
  controller: 'NodeMCU-32S (ESP32 · WNR1 fw 1.0.0)',
  baudRate: 115200,
  protocol: 'wnr1',
  axesSummary: 'A (deg, 28BYJ-48) · X (mm, M10×1.5) · Y (manual)',
  supportedDeviceTypes: ['electromagnet', 'bldc_motor', 'stepper_motor', 'transformer'],
  supportedCategories: ['electromagnet', 'motor', 'stepper', 'transformer', 'inductor'],
  supportedWindingModes: ['bobbin', 'needle_stator'],
  leadscrewPitchMm: 1.5,
  limits: {
    maxWorkpieceOdMm: 65,
    maxWindingLengthMm: 64,
    minCoreDiameterMm: 4,
    maxCoreDiameterMm: 48,
    maxCoreLengthMm: 80,
    minWireAwg: 20,
    maxWireAwg: 40,
    minSpindleRpm: 1,
    maxSpindleRpm: 12,
    maxTraverseFeedMmMin: 18,
    supportsFirmwareM0Pause: false,
    motorizedYAxis: false,
  },
  defaultProfile: {
    name: 'WNR1 ESP32 (A=deg, X=mm, S=RPM, F=mm/min)',
    protocol: 'wnr1',
    spindleAxis: 'A',
    traverseAxis: 'X',
    spindleUnits: 'degrees',
    spindleRpm: 10,
    leadSpeedRpm: 5,
    traverseFeedMmMin: 15,
    leadscrewPitchMm: 1.5,
    leadInTurns: 2,
    endTurnDwellMs: 120,
    pauseBetweenLayers: false,
    tensionNewtons: 1.0,
    traverseOriginMm: 0,
  },
  notes: [
    'Max workpiece OD 65 mm (spindle at Y=85, Z=70 clears backbone pipe by 7.5 mm).',
    'Max axial travel ~64 mm on provisional 130 mm DIN 933 M10×1.5 leadscrew.',
    '5V 28BYJ-48 safe max speed: 12 RPM spindle / 18 mm/min X traverse.',
    'Wire range AWG 20–40 (heavier gauge exceeds 28BYJ-48 torque and needle bore).',
    'Y-axis radial standoff is set manually via M4 thumbscrew on XCarriage.',
  ],
};

/**
 * Generic NEMA-17/23 2-axis CNC coil winder running GRBL/Marlin-style G-code.
 */
export const GENERIC_CNC_WINDER: WinderMachineSpec = {
  id: 'generic_cnc',
  name: 'Generic 2-Axis CNC Winder (GRBL / Marlin)',
  shortName: 'Generic CNC',
  description:
    'Larger NEMA-17/23 stepper coil winder using standard G-code (A=turns, X=mm traverse, M0 layer pause).',
  controller: 'GRBL / Marlin / Klipper (115200 baud)',
  baudRate: 115200,
  protocol: 'generic_gcode',
  axesSummary: 'A (turns) · X (mm)',
  supportedDeviceTypes: ['electromagnet', 'transformer'],
  supportedCategories: ['electromagnet', 'transformer', 'inductor'],
  supportedWindingModes: ['bobbin'],
  limits: {
    maxWorkpieceOdMm: 180,
    maxWindingLengthMm: 180,
    minCoreDiameterMm: 3,
    maxCoreDiameterMm: 110,
    maxCoreLengthMm: 220,
    minWireAwg: 12,
    maxWireAwg: 42,
    minSpindleRpm: 10,
    maxSpindleRpm: 1200,
    maxTraverseFeedMmMin: 600,
    supportsFirmwareM0Pause: true,
    motorizedYAxis: false,
  },
  defaultProfile: {
    name: 'Generic 2-Axis CNC Winder (X=Traverse mm, A=Spindle turns)',
    protocol: 'generic_gcode',
    spindleAxis: 'A',
    traverseAxis: 'X',
    spindleUnits: 'turns',
    spindleRpm: 180,
    leadSpeedRpm: 30,
    traverseFeedMmMin: 120,
    leadInTurns: 2,
    endTurnDwellMs: 150,
    pauseBetweenLayers: false,
    tensionNewtons: 1.5,
    traverseOriginMm: 0,
  },
  notes: [
    'Bobbin-only rotary winder (does not support stator needle winding).',
    'Supports standard G21/G90/G1/M0/M5/M2 G-code.',
  ],
};

/**
 * Unconstrained design exploration mode (no physical winder envelope clamping).
 */
export const DESIGN_ONLY_MACHINE: WinderMachineSpec = {
  id: 'design_only',
  name: 'Design Only (No Machine Limits)',
  shortName: 'No Limits',
  description:
    'Unconstrained electromagnetic CAD & physics workspace for arbitrary device sizes without winder envelope limits.',
  controller: 'None (CAD / FEA Export Only)',
  baudRate: 115200,
  protocol: 'generic_gcode',
  axesSummary: 'Unconstrained',
  supportedDeviceTypes: ['electromagnet', 'bldc_motor', 'stepper_motor', 'transformer'],
  supportedCategories: ['electromagnet', 'motor', 'stepper', 'transformer', 'inductor'],
  supportedWindingModes: ['bobbin', 'needle_stator'],
  limits: {
    maxWorkpieceOdMm: 250,
    maxWindingLengthMm: 220,
    minCoreDiameterMm: 3,
    maxCoreDiameterMm: 120,
    maxCoreLengthMm: 250,
    minWireAwg: 10,
    maxWireAwg: 44,
    minSpindleRpm: 1,
    maxSpindleRpm: 1500,
    maxTraverseFeedMmMin: 1000,
    supportsFirmwareM0Pause: true,
    motorizedYAxis: true,
  },
  defaultProfile: {
    name: 'Generic Reference G-Code (Unconstrained)',
    protocol: 'generic_gcode',
    spindleAxis: 'A',
    traverseAxis: 'X',
    spindleUnits: 'turns',
    spindleRpm: 180,
    leadSpeedRpm: 30,
    traverseFeedMmMin: 120,
    leadInTurns: 2,
    endTurnDwellMs: 150,
    pauseBetweenLayers: false,
    tensionNewtons: 1.2,
    traverseOriginMm: 0,
  },
  notes: [
    'All geometric and wire gauge limits are relaxed for general simulation and CAD.',
  ],
};

export const DEFAULT_MACHINE_ID = WNR1_MACHINE.id;

const machines = new Map<string, WinderMachineSpec>();

export function registerWinderMachine(spec: WinderMachineSpec): void {
  machines.set(spec.id, spec);
}

export function getWinderMachine(id: string): WinderMachineSpec | undefined {
  return machines.get(id);
}

export function listWinderMachines(): WinderMachineSpec[] {
  return Array.from(machines.values());
}

/**
 * Applies a WinderMachineSpec's physical envelope limits to a device generator's
 * parameter schema so the UI and MCP schema reflect the exact allowed bounds.
 */
export function applyMachineConstraintsToParameters(
  fields: ParameterField[],
  machine: WinderMachineSpec
): ParameterField[] {
  const lim = machine.limits;
  return fields.map((field) => {
    switch (field.key) {
      case 'flangeOuterDiameterMm':
        return {
          ...field,
          max: Math.min(field.max ?? lim.maxWorkpieceOdMm, lim.maxWorkpieceOdMm),
          machineLimitNote: `${machine.shortName} max OD: ${lim.maxWorkpieceOdMm} mm`,
        };
      case 'statorOdMm':
        return {
          ...field,
          max: Math.min(field.max ?? lim.maxWorkpieceOdMm, lim.maxWorkpieceOdMm),
          machineLimitNote: `${machine.shortName} max stator OD: ${lim.maxWorkpieceOdMm} mm`,
        };
      case 'windingLengthMm':
        return {
          ...field,
          max: Math.min(field.max ?? lim.maxWindingLengthMm, lim.maxWindingLengthMm),
          machineLimitNote: `${machine.shortName} max X travel: ${lim.maxWindingLengthMm} mm`,
        };
      case 'stackLengthMm': {
        const maxStack = Math.max(8, lim.maxWindingLengthMm - 12);
        return {
          ...field,
          max: Math.min(field.max ?? maxStack, maxStack),
          machineLimitNote: `${machine.shortName} max stack (w/ plunge): ${maxStack} mm`,
        };
      }
      case 'pauseBetweenPhases':
        return {
          ...field,
          machineLimitNote: lim.supportsFirmwareM0Pause ? undefined : 'Host-managed pause (M400)',
        };
      case 'coreDiameterMm':
        return {
          ...field,
          min: Math.max(field.min ?? lim.minCoreDiameterMm, lim.minCoreDiameterMm),
          max: Math.min(field.max ?? lim.maxCoreDiameterMm, lim.maxCoreDiameterMm),
          machineLimitNote: `${machine.shortName}: ${lim.minCoreDiameterMm}–${lim.maxCoreDiameterMm} mm`,
        };
      case 'coreLengthMm':
        return {
          ...field,
          max: Math.min(field.max ?? lim.maxCoreLengthMm, lim.maxCoreLengthMm),
          machineLimitNote: `${machine.shortName} max length: ${lim.maxCoreLengthMm} mm`,
        };
      case 'wireAwg':
        return {
          ...field,
          machineLimitNote: `${machine.shortName}: AWG ${lim.minWireAwg}–${lim.maxWireAwg}`,
          options: field.options?.map((opt) => {
            const awg = Number(opt.value);
            const supported = awg >= lim.minWireAwg && awg <= lim.maxWireAwg;
            return {
              ...opt,
              disabled: !supported,
              label: supported ? opt.label : `${opt.label} — exceeds ${machine.shortName}`,
            };
          }),
        };
      case 'spindleRpm':
        return {
          ...field,
          min: Math.max(field.min ?? lim.minSpindleRpm, lim.minSpindleRpm),
          max: Math.min(field.max ?? lim.maxSpindleRpm, lim.maxSpindleRpm),
          step: lim.maxSpindleRpm <= 30 ? 1 : field.step ?? 10,
          defaultValue: machine.defaultProfile.spindleRpm,
          machineLimitNote: `${machine.shortName} max: ${lim.maxSpindleRpm} RPM`,
        };
      case 'pauseBetweenLayers':
        return {
          ...field,
          label: lim.supportsFirmwareM0Pause
            ? 'Pause Between Layers (M0)'
            : 'Host Pause Between Layers (M400)',
          description: lim.supportsFirmwareM0Pause
            ? 'Insert M0 pause after each layer to apply insulation tape.'
            : `${machine.shortName} firmware does not use M0; inserts M400 + host pause marker so emdgen pauses streaming between layers.`,
          machineLimitNote: lim.supportsFirmwareM0Pause ? undefined : 'Host-managed pause',
        };
      default:
        return field;
    }
  });
}

// Register built-in winder machines
registerWinderMachine(WNR1_MACHINE);
registerWinderMachine(GENERIC_CNC_WINDER);
registerWinderMachine(DESIGN_ONLY_MACHINE);
