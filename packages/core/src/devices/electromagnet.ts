import { generateWindingGCode } from '../cad/gcode.js';
import {
  buildBobbinPart,
  buildCorePart,
  buildWindingEnvelopePart,
  buildWirePathPreview,
  computeAssemblyBounds,
} from '../cad/mesh.js';
import { WNR1_MACHINE } from '../machines/registry.js';
import { solveCoilWindingAndPhysics } from '../physics/coil.js';
import { computeAxisymmetricField2D, exportFemmAxisymmetric } from '../physics/field.js';
import {
  COMMON_AWG_OPTIONS,
  CORE_MATERIALS,
  type CoreMaterialId,
} from '../physics/wire.js';
import type {
  AnalysisMetric,
  DeviceGenerationResult,
  DeviceGenerator,
  DevicePreset,
  ParameterField,
} from '../schema/device.js';
import type { WinderMachineSpec } from '../schema/machine.js';
import type { WindingPattern } from '../schema/winding.js';

export interface ElectromagnetParams extends Record<string, unknown> {
  // Core & Mechanical
  coreMaterial: CoreMaterialId;
  coreDiameterMm: number;
  coreLengthMm: number;
  hollowCoreDiameterMm: number;
  // Bobbin
  bobbinWallMm: number;
  flangeThicknessMm: number;
  flangeOuterDiameterMm: number;
  windingLengthMm: number;
  // Winding
  wireAwg: number;
  windingMode: 'target_turns' | 'fill_bobbin';
  targetTurns: number;
  fillRatioLimit: number;
  windingPattern: WindingPattern;
  // Electrical & Operating
  supplyVoltageV: number;
  dutyCyclePct: number;
  ambientTempC: number;
  airGapMm: number;
  // Winder G-code
  spindleRpm: number;
  pauseBetweenLayers: boolean;
}

export const ELECTROMAGNET_DEFAULTS: ElectromagnetParams = {
  coreMaterial: 'steel_1018',
  coreDiameterMm: 14,
  coreLengthMm: 44,
  hollowCoreDiameterMm: 0,
  bobbinWallMm: 1.6,
  flangeThicknessMm: 2.5,
  flangeOuterDiameterMm: 38,
  windingLengthMm: 34,
  wireAwg: 26,
  windingMode: 'fill_bobbin',
  targetTurns: 900,
  fillRatioLimit: 0.88,
  windingPattern: 'orthocyclic',
  supplyVoltageV: 12,
  dutyCyclePct: 100,
  ambientTempC: 25,
  airGapMm: 0.2,
  spindleRpm: 10,
  pauseBetweenLayers: false,
};

export const ELECTROMAGNET_PRESETS: DevicePreset<ElectromagnetParams>[] = [
  {
    id: 'holding-12v',
    name: '12V Holding Electromagnet',
    description: 'Continuous-duty 12V holding magnet with 1018 mild steel core and AWG 26 winding.',
    params: { ...ELECTROMAGNET_DEFAULTS },
  },
  {
    id: 'high-force-24v',
    name: '24V High-Force Solenoid',
    description: 'High ampere-turn 24V solenoid with silicon steel core for intermittent actuation.',
    params: {
      ...ELECTROMAGNET_DEFAULTS,
      coreMaterial: 'silicon_steel_m19',
      coreDiameterMm: 18,
      coreLengthMm: 56,
      flangeOuterDiameterMm: 48,
      windingLengthMm: 44,
      wireAwg: 24,
      windingMode: 'fill_bobbin',
      fillRatioLimit: 0.9,
      supplyVoltageV: 24,
      dutyCyclePct: 40,
      airGapMm: 0.3,
    },
  },
  {
    id: 'compact-5v',
    name: '5V Compact Actuator Coil',
    description: 'Small hollow-bore 5V plunger solenoid coil suitable for micro-actuators.',
    params: {
      ...ELECTROMAGNET_DEFAULTS,
      coreMaterial: 'steel_1018',
      coreDiameterMm: 10,
      coreLengthMm: 28,
      hollowCoreDiameterMm: 6,
      bobbinWallMm: 1.2,
      flangeThicknessMm: 2.0,
      flangeOuterDiameterMm: 26,
      windingLengthMm: 20,
      wireAwg: 30,
      windingMode: 'target_turns',
      targetTurns: 650,
      supplyVoltageV: 5,
      dutyCyclePct: 50,
      airGapMm: 0.5,
    },
  },
  {
    id: 'air-core-sensor',
    name: 'Air-Core Precision Solenoid',
    description: 'Linear air-core coil for uniform axial field experiments or inductive sensing.',
    params: {
      ...ELECTROMAGNET_DEFAULTS,
      coreMaterial: 'air',
      coreDiameterMm: 16,
      coreLengthMm: 50,
      hollowCoreDiameterMm: 14,
      bobbinWallMm: 1.5,
      flangeThicknessMm: 2.5,
      flangeOuterDiameterMm: 34,
      windingLengthMm: 42,
      wireAwg: 28,
      windingMode: 'target_turns',
      targetTurns: 800,
      supplyVoltageV: 12,
      dutyCyclePct: 100,
      airGapMm: 0,
    },
  },
];

export const ELECTROMAGNET_PARAMETERS: ParameterField[] = [
  // Core
  {
    key: 'coreMaterial',
    label: 'Core Material',
    group: 'Core & Magnetic Circuit',
    type: 'select',
    description: 'Ferromagnetic core material or air core.',
    defaultValue: ELECTROMAGNET_DEFAULTS.coreMaterial,
    options: Object.values(CORE_MATERIALS).map((m) => ({
      value: m.id,
      label: `${m.name} (μr≈${m.relativePermeability}, Bsat=${m.saturationTesla}T)`,
    })),
  },
  {
    key: 'coreDiameterMm',
    label: 'Core Outer Diameter',
    group: 'Core & Magnetic Circuit',
    type: 'number',
    unit: 'mm',
    description: 'Outer diameter of the central pole/core cylinder.',
    defaultValue: ELECTROMAGNET_DEFAULTS.coreDiameterMm,
    min: 3,
    max: 120,
    step: 0.5,
  },
  {
    key: 'coreLengthMm',
    label: 'Core Length',
    group: 'Core & Magnetic Circuit',
    type: 'number',
    unit: 'mm',
    description: 'Total axial length of the magnetic core.',
    defaultValue: ELECTROMAGNET_DEFAULTS.coreLengthMm,
    min: 6,
    max: 250,
    step: 1,
  },
  {
    key: 'hollowCoreDiameterMm',
    label: 'Core Center Bore',
    group: 'Core & Magnetic Circuit',
    type: 'number',
    unit: 'mm',
    description: 'Inner bore diameter (0 for solid core, >0 for plunger/tube bore).',
    defaultValue: ELECTROMAGNET_DEFAULTS.hollowCoreDiameterMm,
    min: 0,
    max: 100,
    step: 0.5,
  },
  {
    key: 'airGapMm',
    label: 'Target Air Gap',
    group: 'Core & Magnetic Circuit',
    type: 'number',
    unit: 'mm',
    description: 'Air gap between pole face and target armature for holding force estimate.',
    defaultValue: ELECTROMAGNET_DEFAULTS.airGapMm,
    min: 0,
    max: 25,
    step: 0.1,
  },

  // Bobbin
  {
    key: 'windingLengthMm',
    label: 'Bobbin Winding Window',
    group: 'Bobbin Geometry',
    type: 'number',
    unit: 'mm',
    description: 'Axial distance between inner faces of the bobbin flanges.',
    defaultValue: ELECTROMAGNET_DEFAULTS.windingLengthMm,
    min: 4,
    max: 220,
    step: 1,
  },
  {
    key: 'flangeOuterDiameterMm',
    label: 'Flange Outer Diameter',
    group: 'Bobbin Geometry',
    type: 'number',
    unit: 'mm',
    description: 'Outer diameter of the bobbin end flanges.',
    defaultValue: ELECTROMAGNET_DEFAULTS.flangeOuterDiameterMm,
    min: 10,
    max: 200,
    step: 1,
  },
  {
    key: 'bobbinWallMm',
    label: 'Bobbin Barrel Wall',
    group: 'Bobbin Geometry',
    type: 'number',
    unit: 'mm',
    description: 'Radial thickness of the 3D-printed bobbin barrel wall.',
    defaultValue: ELECTROMAGNET_DEFAULTS.bobbinWallMm,
    min: 0.6,
    max: 6,
    step: 0.2,
  },
  {
    key: 'flangeThicknessMm',
    label: 'Flange Thickness',
    group: 'Bobbin Geometry',
    type: 'number',
    unit: 'mm',
    description: 'Axial thickness of each bobbin end flange.',
    defaultValue: ELECTROMAGNET_DEFAULTS.flangeThicknessMm,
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
    description: 'Enameled copper wire gauge (NEMA MW 1000 heavy build).',
    defaultValue: ELECTROMAGNET_DEFAULTS.wireAwg,
    options: COMMON_AWG_OPTIONS,
  },
  {
    key: 'windingMode',
    label: 'Winding Mode',
    group: 'Winding',
    type: 'select',
    description: 'Fill the bobbin up to radial fill ratio, or wind a specific number of turns.',
    defaultValue: ELECTROMAGNET_DEFAULTS.windingMode,
    options: [
      { value: 'fill_bobbin', label: 'Fill Bobbin Window' },
      { value: 'target_turns', label: 'Target Turn Count' },
    ],
  },
  {
    key: 'targetTurns',
    label: 'Target Turns',
    group: 'Winding',
    type: 'number',
    unit: 'turns',
    description: 'Desired total turns (used in Target Turn Count mode).',
    defaultValue: ELECTROMAGNET_DEFAULTS.targetTurns,
    min: 10,
    max: 25000,
    step: 10,
  },
  {
    key: 'fillRatioLimit',
    label: 'Radial Window Fill Limit',
    group: 'Winding',
    type: 'number',
    unit: 'ratio',
    description: 'Fraction of flange radial height to fill (used in Fill Bobbin mode).',
    defaultValue: ELECTROMAGNET_DEFAULTS.fillRatioLimit,
    min: 0.2,
    max: 0.96,
    step: 0.02,
  },
  {
    key: 'windingPattern',
    label: 'Layer Packing Pattern',
    group: 'Winding',
    type: 'select',
    description: 'Orthocyclic (nested hexagonal) or linear square layer stacking.',
    defaultValue: ELECTROMAGNET_DEFAULTS.windingPattern,
    options: [
      { value: 'orthocyclic', label: 'Orthocyclic (Hexagonal Nested)' },
      { value: 'linear', label: 'Linear Helical' },
    ],
  },

  // Electrical
  {
    key: 'supplyVoltageV',
    label: 'Supply Voltage',
    group: 'Electrical & Thermal',
    type: 'number',
    unit: 'V',
    description: 'DC excitation voltage applied across coil terminals.',
    defaultValue: ELECTROMAGNET_DEFAULTS.supplyVoltageV,
    min: 0.5,
    max: 240,
    step: 0.5,
  },
  {
    key: 'dutyCyclePct',
    label: 'Duty Cycle',
    group: 'Electrical & Thermal',
    type: 'number',
    unit: '%',
    description: 'Percentage of time energized (used for steady-state temperature rise).',
    defaultValue: ELECTROMAGNET_DEFAULTS.dutyCyclePct,
    min: 5,
    max: 100,
    step: 5,
  },
  {
    key: 'ambientTempC',
    label: 'Ambient Temperature',
    group: 'Electrical & Thermal',
    type: 'number',
    unit: '°C',
    description: 'Surrounding ambient temperature.',
    defaultValue: ELECTROMAGNET_DEFAULTS.ambientTempC,
    min: -20,
    max: 80,
    step: 1,
  },

  // Winder G-code
  {
    key: 'spindleRpm',
    label: 'Winder Spindle Speed',
    group: 'Winder G-Code',
    type: 'number',
    unit: 'RPM',
    description: 'Target winding spindle speed for G-code generation.',
    defaultValue: ELECTROMAGNET_DEFAULTS.spindleRpm,
    min: 10,
    max: 1500,
    step: 10,
  },
  {
    key: 'pauseBetweenLayers',
    label: 'Pause Between Layers (M0)',
    group: 'Winder G-Code',
    type: 'boolean',
    description: 'Insert M0 pause after each layer to apply insulation tape.',
    defaultValue: ELECTROMAGNET_DEFAULTS.pauseBetweenLayers,
  },
];

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export class ElectromagnetGenerator implements DeviceGenerator<ElectromagnetParams> {
  readonly id = 'electromagnet';
  readonly name = 'Electromagnet / Solenoid';
  readonly category = 'electromagnet' as const;
  readonly description =
    'Parametric cylindrical electromagnet and solenoid coil generator with 3D-printable bobbin, core CAD, winding calculator, 2D B-field solver, FEMM export, and winder G-code.';
  readonly status = 'ready' as const;
  readonly parameters = ELECTROMAGNET_PARAMETERS;
  readonly presets = ELECTROMAGNET_PRESETS;

  getDefaultParams(machine: WinderMachineSpec = WNR1_MACHINE): ElectromagnetParams {
    return this.validateAndNormalize(
      {
        ...ELECTROMAGNET_DEFAULTS,
        spindleRpm: machine.defaultProfile.spindleRpm,
      },
      machine
    );
  }

  validateAndNormalize(
    input: Partial<ElectromagnetParams> = {},
    machine: WinderMachineSpec = WNR1_MACHINE
  ): ElectromagnetParams {
    const lim = machine.limits;
    const merged: ElectromagnetParams = {
      ...ELECTROMAGNET_DEFAULTS,
      spindleRpm: machine.defaultProfile.spindleRpm,
      ...input,
    };

    const coreMaterial: CoreMaterialId =
      merged.coreMaterial in CORE_MATERIALS ? merged.coreMaterial : 'steel_1018';
    const coreDiameterMm = clamp(
      Number(merged.coreDiameterMm) || 14,
      Math.max(3, lim.minCoreDiameterMm),
      Math.min(120, lim.maxCoreDiameterMm)
    );
    const bobbinWallMm = clamp(Number(merged.bobbinWallMm) || 1.6, 0.6, 6);
    const minFlangeOd = coreDiameterMm + 2 * bobbinWallMm + 4;
    const maxFlangeOd = Math.max(minFlangeOd, Math.min(250, lim.maxWorkpieceOdMm));
    const flangeOuterDiameterMm = clamp(
      Number(merged.flangeOuterDiameterMm) || 38,
      minFlangeOd,
      maxFlangeOd
    );
    const windingLengthMm = clamp(
      Number(merged.windingLengthMm) || 34,
      4,
      Math.min(220, lim.maxWindingLengthMm)
    );
    const flangeThicknessMm = clamp(Number(merged.flangeThicknessMm) || 2.5, 1, 10);
    const coreLengthMm = clamp(
      Number(merged.coreLengthMm) || 44,
      6,
      Math.min(250, lim.maxCoreLengthMm)
    );
    const hollowCoreDiameterMm = clamp(
      Number(merged.hollowCoreDiameterMm) || 0,
      0,
      Math.max(0, coreDiameterMm - 0.5)
    );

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
      coreMaterial,
      coreDiameterMm,
      coreLengthMm,
      hollowCoreDiameterMm,
      bobbinWallMm,
      flangeThicknessMm,
      flangeOuterDiameterMm,
      windingLengthMm,
      wireAwg,
      windingMode: merged.windingMode === 'target_turns' ? 'target_turns' : 'fill_bobbin',
      targetTurns: clamp(Math.round(Number(merged.targetTurns) || 900), 10, 25000),
      fillRatioLimit: clamp(Number(merged.fillRatioLimit) || 0.88, 0.2, 0.96),
      windingPattern: merged.windingPattern === 'linear' ? 'linear' : 'orthocyclic',
      supplyVoltageV: clamp(Number(merged.supplyVoltageV) || 12, 0.5, 240),
      dutyCyclePct: clamp(Number(merged.dutyCyclePct) || 100, 5, 100),
      ambientTempC: clamp(Number(merged.ambientTempC) || 25, -20, 80),
      airGapMm: clamp(Number(merged.airGapMm) || 0.2, 0, 25),
      spindleRpm,
      pauseBetweenLayers: Boolean(merged.pauseBetweenLayers),
    };
  }

  generate(
    input?: Partial<ElectromagnetParams>,
    machine: WinderMachineSpec = WNR1_MACHINE
  ): DeviceGenerationResult<ElectromagnetParams> {
    const params = this.validateAndNormalize(input, machine);
    const analysis = solveCoilWindingAndPhysics(params);
    const field2D = computeAxisymmetricField2D(params, analysis);
    const feaExport = exportFemmAxisymmetric(params, analysis);

    const leadSpeedRpm = Math.min(machine.defaultProfile.leadSpeedRpm, params.spindleRpm);
    const gcode = generateWindingGCode(analysis.winding, {
      ...machine.defaultProfile,
      spindleRpm: params.spindleRpm,
      leadSpeedRpm,
      traverseFeedMmMin: Math.min(
        machine.defaultProfile.traverseFeedMmMin ?? machine.limits.maxTraverseFeedMmMin,
        machine.limits.maxTraverseFeedMmMin
      ),
      pauseBetweenLayers: params.pauseBetweenLayers,
    });

    const coreMat = CORE_MATERIALS[params.coreMaterial];
    const parts = [
      buildBobbinPart({
        coreDiameterMm: params.coreDiameterMm,
        bobbinWallMm: params.bobbinWallMm,
        flangeThicknessMm: params.flangeThicknessMm,
        flangeOuterDiameterMm: params.flangeOuterDiameterMm,
        windingLengthMm: params.windingLengthMm,
      }),
      buildWindingEnvelopePart(analysis.winding),
    ];

    if (params.coreMaterial !== 'air') {
      parts.unshift(
        buildCorePart({
          coreDiameterMm: params.coreDiameterMm,
          coreLengthMm: params.coreLengthMm,
          hollowCoreDiameterMm: params.hollowCoreDiameterMm,
          color: coreMat.color,
          materialName: coreMat.name,
        })
      );
    }

    const wirePath = buildWirePathPreview(analysis.winding);
    const assembly = {
      parts,
      wirePath,
      boundsMm: computeAssemblyBounds(parts),
    };

    const warnings = [...analysis.warnings];
    // Warn if bobbin total length (winding + 2 flanges) approaches machine X travel
    const totalBobbinLen = params.windingLengthMm + 2 * params.flangeThicknessMm;
    if (totalBobbinLen > machine.limits.maxCoreLengthMm) {
      warnings.push({
        level: 'warning',
        code: 'MACHINE_AXIAL_FIT',
        message: `Total bobbin length (${totalBobbinLen.toFixed(1)} mm) exceeds ${machine.shortName} axial clearance (${machine.limits.maxCoreLengthMm} mm).`,
      });
    }

    const metrics: AnalysisMetric[] = [
      // Electrical
      {
        key: 'resistance20C',
        label: 'DC Resistance (20°C)',
        value: Number(analysis.resistance20COhm.toFixed(2)),
        unit: 'Ω',
        category: 'electrical',
      },
      {
        key: 'resistanceOp',
        label: 'Hot Resistance',
        value: Number(analysis.resistanceOpOhm.toFixed(2)),
        unit: 'Ω',
        category: 'electrical',
      },
      {
        key: 'current',
        label: 'Coil Current',
        value: Number(analysis.currentA.toFixed(3)),
        unit: 'A',
        category: 'electrical',
      },
      {
        key: 'power',
        label: 'Power Dissipation',
        value: Number(analysis.powerW.toFixed(2)),
        unit: 'W',
        category: 'electrical',
      },
      {
        key: 'inductance',
        label: 'Inductance (Est.)',
        value: Number(analysis.inductanceEffectiveMh.toFixed(2)),
        unit: 'mH',
        category: 'electrical',
      },
      {
        key: 'currentDensity',
        label: 'Current Density',
        value: Number(analysis.currentDensityAMm2.toFixed(2)),
        unit: 'A/mm²',
        category: 'thermal',
      },
      {
        key: 'tempRise',
        label: 'Est. Temp Rise',
        value: Number(analysis.estimatedTempRiseC.toFixed(1)),
        unit: '°C',
        category: 'thermal',
      },
      {
        key: 'operatingTemp',
        label: 'Est. Coil Temp',
        value: Number(analysis.operatingTempC.toFixed(1)),
        unit: '°C',
        category: 'thermal',
      },
      // Magnetic
      {
        key: 'ampereTurns',
        label: 'Magnetomotive Force',
        value: Math.round(analysis.ampereTurns),
        unit: 'A·turns',
        category: 'magnetic',
      },
      {
        key: 'centerB',
        label: 'Core Center Flux (B)',
        value: Number((analysis.centerFieldCoreTesla * 1000).toFixed(1)),
        unit: 'mT',
        category: 'magnetic',
      },
      {
        key: 'poleB',
        label: 'Pole Face Flux (B)',
        value: Number((analysis.poleFaceFieldTesla * 1000).toFixed(1)),
        unit: 'mT',
        category: 'magnetic',
      },
      {
        key: 'holdingForce',
        label: 'Est. Holding Force',
        value: Number(analysis.holdingForceN.toFixed(2)),
        unit: 'N',
        category: 'magnetic',
      },
      // Winding
      {
        key: 'totalTurns',
        label: 'Total Turns',
        value: analysis.winding.totalTurns,
        unit: 'turns',
        category: 'winding',
      },
      {
        key: 'layers',
        label: 'Winding Layers',
        value: `${analysis.winding.totalLayers} (${analysis.winding.turnsPerFullLayer} T/layer)`,
        category: 'winding',
      },
      {
        key: 'wireLength',
        label: 'Total Wire Length',
        value: Number(analysis.winding.wireLengthM.toFixed(2)),
        unit: 'm',
        category: 'winding',
      },
      {
        key: 'copperMass',
        label: 'Copper Weight',
        value: Number(analysis.winding.copperMassGrams.toFixed(1)),
        unit: 'g',
        category: 'winding',
      },
      {
        key: 'fillFactor',
        label: 'Copper Fill Factor',
        value: Number((analysis.winding.copperFillFactor * 100).toFixed(1)),
        unit: '%',
        category: 'winding',
      },
      {
        key: 'coilOd',
        label: 'Wound Coil OD',
        value: Number(analysis.winding.outerWindingDiameterMm.toFixed(2)),
        unit: 'mm',
        category: 'mechanical',
      },
    ];

    return {
      deviceType: this.id,
      displayName: `${this.name} (${analysis.winding.totalTurns}T AWG ${params.wireAwg})`,
      machineId: machine.id,
      machine,
      params,
      winding: analysis.winding,
      gcode,
      assembly,
      field2D,
      feaExport,
      metrics,
      warnings,
      summary: {
        resistanceOhm: Number(analysis.resistanceOpOhm.toFixed(3)),
        inductanceMh: Number(analysis.inductanceEffectiveMh.toFixed(3)),
        currentA: Number(analysis.currentA.toFixed(3)),
        powerW: Number(analysis.powerW.toFixed(2)),
        currentDensityAMm2: Number(analysis.currentDensityAMm2.toFixed(2)),
        ampereTurns: Math.round(analysis.ampereTurns),
        centerFieldMT: Number((analysis.centerFieldCoreTesla * 1000).toFixed(1)),
        poleFieldMT: Number((analysis.poleFaceFieldTesla * 1000).toFixed(1)),
        holdingForceN: Number(analysis.holdingForceN.toFixed(2)),
        estimatedTempRiseC: Number(analysis.estimatedTempRiseC.toFixed(1)),
        wireLengthM: Number(analysis.winding.wireLengthM.toFixed(2)),
        copperMassG: Number(analysis.winding.copperMassGrams.toFixed(1)),
        fillFactorPct: Number((analysis.winding.copperFillFactor * 100).toFixed(1)),
        totalTurns: analysis.winding.totalTurns,
        totalLayers: analysis.winding.totalLayers,
      },
    };
  }
}
