/**
 * Standard copper magnet wire (enameled magnet wire, NEMA MW 1000 heavy-build approximation)
 * and ferromagnetic core material database.
 */

export const COPPER_RESISTIVITY_20C = 1.68e-8; // Ohm * m
export const COPPER_TEMP_COEFF = 0.00393; // 1 / degC
export const COPPER_DENSITY_KG_M3 = 8960; // kg / m^3
export const MU_0 = 4 * Math.PI * 1e-7; // H / m

export interface WireSpec {
  awg: number;
  bareDiameterMm: number;
  insulatedDiameterMm: number;
  areaMm2: number;
  ohmPerMeter20C: number;
  gramsPerMeter: number;
}

export type CoreMaterialId = 'air' | 'steel_1018' | 'silicon_steel_m19' | 'pure_iron' | 'ferrite_mnzn';

export interface CoreMaterialSpec {
  id: CoreMaterialId;
  name: string;
  relativePermeability: number;
  saturationTesla: number;
  densityKgM3: number;
  femmName: string;
  color: string;
}

export const CORE_MATERIALS: Record<CoreMaterialId, CoreMaterialSpec> = {
  air: {
    id: 'air',
    name: 'Air Core (Non-magnetic)',
    relativePermeability: 1,
    saturationTesla: 100,
    densityKgM3: 1.2,
    femmName: 'Air',
    color: '#64748b',
  },
  steel_1018: {
    id: 'steel_1018',
    name: '1018 Mild Steel',
    relativePermeability: 750,
    saturationTesla: 1.8,
    densityKgM3: 7870,
    femmName: '1018 Steel',
    color: '#94a3b8',
  },
  silicon_steel_m19: {
    id: 'silicon_steel_m19',
    name: 'M19 Silicon Steel',
    relativePermeability: 2500,
    saturationTesla: 1.95,
    densityKgM3: 7650,
    femmName: 'M-19 Steel',
    color: '#7c8ea6',
  },
  pure_iron: {
    id: 'pure_iron',
    name: 'Pure Annealed Iron',
    relativePermeability: 4000,
    saturationTesla: 2.15,
    densityKgM3: 7874,
    femmName: 'Pure Iron',
    color: '#a3b1c2',
  },
  ferrite_mnzn: {
    id: 'ferrite_mnzn',
    name: 'MnZn Ferrite',
    relativePermeability: 2000,
    saturationTesla: 0.45,
    densityKgM3: 4800,
    femmName: 'MnZn Ferrite',
    color: '#3f4756',
  },
};

/**
 * Compute NEMA-style magnet wire spec for any AWG from 10 to 44.
 * Exact ASTM B258 formula: d_mm = 0.127 * 92^((36 - awg) / 39).
 * Heavy-build enamel insulation adds ~2 * film thickness (empirical fit to NEMA MW 1000).
 */
export function getWireSpecByAwg(awg: number): WireSpec {
  const clampedAwg = Math.max(10, Math.min(44, Math.round(awg)));
  const bareDiameterMm = 0.127 * Math.pow(92, (36 - clampedAwg) / 39);
  // Heavy-build enamel total radial addition (mm on diameter)
  const enamelBuildMm = Math.max(0.012, 0.045 * Math.pow(bareDiameterMm, 0.48));
  const insulatedDiameterMm = bareDiameterMm + enamelBuildMm;
  const radiusM = (bareDiameterMm * 1e-3) / 2;
  const areaM2 = Math.PI * radiusM * radiusM;
  const areaMm2 = areaM2 * 1e6;
  const ohmPerMeter20C = COPPER_RESISTIVITY_20C / areaM2;
  const gramsPerMeter = areaM2 * COPPER_DENSITY_KG_M3 * 1000;

  return {
    awg: clampedAwg,
    bareDiameterMm,
    insulatedDiameterMm,
    areaMm2,
    ohmPerMeter20C,
    gramsPerMeter,
  };
}

export const COMMON_AWG_OPTIONS = [
  14, 16, 18, 20, 22, 24, 26, 28, 30, 32, 34, 36, 38, 40,
].map((awg) => {
  const spec = getWireSpecByAwg(awg);
  return {
    value: awg,
    label: `AWG ${awg} (${spec.bareDiameterMm.toFixed(3)} mm bare / ${spec.insulatedDiameterMm.toFixed(3)} mm OD)`,
  };
});

export function resistivityAtTemp(tempC: number): number {
  return COPPER_RESISTIVITY_20C * (1 + COPPER_TEMP_COEFF * (tempC - 20));
}
