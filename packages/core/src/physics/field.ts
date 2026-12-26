import type { FeaExport, FieldGrid2D } from '../schema/simulation.js';
import type { CoilAnalysisResult, CoilGeometryInput } from './coil.js';
import { CORE_MATERIALS, MU_0 } from './wire.js';

/**
 * Complete elliptic integrals K(m) and E(m) via arithmetic-geometric mean (AGM),
 * where m = k^2 in [0, 1). Very fast and accurate to ~1e-12.
 */
function ellipticKE(m: number): { K: number; E: number } {
  if (m <= 0) return { K: Math.PI / 2, E: Math.PI / 2 };
  const clampedM = Math.min(0.9999999, m);
  let a = 1;
  let b = Math.sqrt(1 - clampedM);
  let sum = clampedM / 2;
  let pow2 = 1;

  for (let i = 0; i < 12; i++) {
    const an = (a + b) / 2;
    const bn = Math.sqrt(a * b);
    const c = (a - b) / 2;
    pow2 *= 2;
    sum += pow2 * c * c;
    a = an;
    b = bn;
    if (c < 1e-10) break;
  }

  const K = Math.PI / (2 * a);
  const E = K * (1 - sum);
  return { K, E };
}

/**
 * Exact off-axis magnetic field (Br, Bz) in Tesla from a single circular filamentary loop
 * of radius a (m) located at z = z0 (m) carrying current I (A), evaluated at (r, z).
 */
function singleLoopField(
  a: number,
  z0: number,
  currentA: number,
  r: number,
  z: number
): { br: number; bz: number } {
  const dz = z - z0;
  // On-axis limit r -> 0
  if (r < 1e-6) {
    const denom = Math.pow(a * a + dz * dz, 1.5);
    return {
      br: 0,
      bz: (MU_0 * currentA * a * a) / (2 * denom),
    };
  }

  const alpha2 = a * a + r * r + dz * dz - 2 * a * r;
  const beta2 = a * a + r * r + dz * dz + 2 * a * r;
  const beta = Math.sqrt(beta2);
  const k2 = Math.min(0.999999, (4 * a * r) / beta2);

  // Guard singularity right on the filament
  if (alpha2 < 1e-10) {
    return { br: 0, bz: 0 };
  }

  const { K, E } = ellipticKE(k2);
  const c = (MU_0 * currentA) / (2 * Math.PI * beta);
  const bz = c * (K + ((a * a - r * r - dz * dz) / alpha2) * E);
  const br = (c * dz) / r * (-K + ((a * a + r * r + dz * dz) / alpha2) * E);
  return { br, bz };
}

/**
 * Computes a fast 2D axisymmetric magnetic flux density map B(r, z) using exact
 * filamentary current loops distributed across the coil cross-section, scaled smoothly
 * inside the ferromagnetic core region using the solved effective permeability & saturation.
 */
export function computeAxisymmetricField2D(
  input: CoilGeometryInput,
  analysis: CoilAnalysisResult,
  nr = 28,
  nz = 45
): FieldGrid2D {
  const rInnerM = analysis.winding.innerWindingDiameterMm / 2000;
  const rOuterM = analysis.winding.outerWindingDiameterMm / 2000;
  const halfLenM = input.windingLengthMm / 2000;
  const coreRadiusM = input.coreDiameterMm / 2000;
  const coreHalfLenM = input.coreLengthMm / 2000;

  // Discretize coil cross-section into an equivalent grid of circular current filaments
  const nLoopR = 5;
  const nLoopZ = 10;
  const totalFilaments = nLoopR * nLoopZ;
  const filamentCurrent = analysis.ampereTurns / totalFilaments;

  const loops: Array<{ a: number; z0: number }> = [];
  for (let ir = 0; ir < nLoopR; ir++) {
    const a = rInnerM + ((ir + 0.5) / nLoopR) * Math.max(1e-5, rOuterM - rInnerM);
    for (let iz = 0; iz < nLoopZ; iz++) {
      const z0 = -halfLenM + ((iz + 0.5) / nLoopZ) * (2 * halfLenM);
      loops.push({ a, z0 });
    }
  }

  const maxRMm = Math.max(input.flangeOuterDiameterMm * 1.1, input.windingLengthMm * 0.75);
  const maxZMm = Math.max(input.coreLengthMm, input.windingLengthMm + 2 * input.flangeThicknessMm) * 1.1;

  const rValuesMm: number[] = [];
  const zValuesMm: number[] = [];
  for (let ir = 0; ir < nr; ir++) {
    rValuesMm.push((ir / (nr - 1)) * maxRMm);
  }
  for (let iz = 0; iz < nz; iz++) {
    zValuesMm.push(-maxZMm + (2 * maxZMm * iz) / (nz - 1));
  }

  const brTesla = new Array<number>(nr * nz);
  const bzTesla = new Array<number>(nr * nz);
  const bMagTesla = new Array<number>(nr * nz);

  // Core amplification ratio calibrated to the solved core field
  const coreGain =
    analysis.centerFieldAirTesla > 1e-9
      ? analysis.centerFieldCoreTesla / analysis.centerFieldAirTesla
      : 1;

  let maxBTesla = 0;

  for (let iz = 0; iz < nz; iz++) {
    const zM = zValuesMm[iz] / 1000;
    for (let ir = 0; ir < nr; ir++) {
      const rM = rValuesMm[ir] / 1000;
      let br = 0;
      let bz = 0;
      for (let k = 0; k < loops.length; k++) {
        const f = singleLoopField(loops[k].a, loops[k].z0, filamentCurrent, rM, zM);
        br += f.br;
        bz += f.bz;
      }

      // Smoothly amplify field inside & near the ferromagnetic core
      if (input.coreMaterial !== 'air' && coreGain > 1) {
        const drCore = Math.max(0, rM - coreRadiusM);
        const dzCore = Math.max(0, Math.abs(zM) - coreHalfLenM);
        const distFromCore = Math.hypot(drCore, dzCore);
        const decayLen = Math.max(coreRadiusM * 0.8, 0.004);
        const coreWeight = Math.exp(-Math.pow(distFromCore / decayLen, 1.4));
        const localScale = 1 + (coreGain - 1) * coreWeight;
        br *= localScale;
        bz *= localScale;
      }

      const idx = iz * nr + ir;
      const mag = Math.hypot(br, bz);
      brTesla[idx] = br;
      bzTesla[idx] = bz;
      bMagTesla[idx] = mag;
      if (mag > maxBTesla) maxBTesla = mag;
    }
  }

  return {
    rValuesMm,
    zValuesMm,
    brTesla,
    bzTesla,
    bMagTesla,
    maxBTesla,
    centerBTesla: analysis.centerFieldCoreTesla,
    poleFaceBTesla: analysis.poleFaceFieldTesla,
  };
}

/**
 * Generates a valid FEMM 4.2 Axisymmetric Magnetics (.fem) problem file so the user
 * can run full nonlinear finite-element analysis in FEMM / xfemm.
 */
export function exportFemmAxisymmetric(
  input: CoilGeometryInput,
  analysis: CoilAnalysisResult
): FeaExport {
  const mat = CORE_MATERIALS[input.coreMaterial];
  const rCoreIn = Math.max(0, input.hollowCoreDiameterMm / 2);
  const rCoreOut = input.coreDiameterMm / 2;
  const zCoreHalf = input.coreLengthMm / 2;

  const rCoilIn = analysis.winding.innerWindingDiameterMm / 2;
  const rCoilOut = analysis.winding.outerWindingDiameterMm / 2;
  const zCoilHalf = input.windingLengthMm / 2;

  const boundaryR = Math.max(rCoilOut * 6, zCoreHalf * 4, 80);

  // Build nodes & segments for:
  // 0..3: Coil rectangle
  // 4..7: Core rectangle (if coreMaterial !== 'air')
  // 8..9: Open boundary semicircle on r=0 axis
  const nodes: Array<[number, number]> = [
    [rCoilIn, -zCoilHalf],
    [rCoilOut, -zCoilHalf],
    [rCoilOut, zCoilHalf],
    [rCoilIn, zCoilHalf],
  ];

  const segments: Array<[number, number]> = [
    [0, 1],
    [1, 2],
    [2, 3],
    [3, 0],
  ];

  const hasCore = input.coreMaterial !== 'air' && rCoreOut > rCoreIn + 0.1;
  if (hasCore) {
    const base = nodes.length;
    nodes.push(
      [rCoreIn, -zCoreHalf],
      [rCoreOut, -zCoreHalf],
      [rCoreOut, zCoreHalf],
      [rCoreIn, zCoreHalf]
    );
    segments.push(
      [base, base + 1],
      [base + 1, base + 2],
      [base + 2, base + 3],
      [base + 3, base]
    );
  }

  const bndStart = nodes.length;
  nodes.push([0, -boundaryR], [0, boundaryR]);
  segments.push([bndStart, bndStart + 1]);

  const blockLabels: string[] = [
    // Coil block label
    `${((rCoilIn + rCoilOut) / 2).toFixed(3)}\t0\t2\t-1\t1\t0\t0\t1\t${analysis.winding.totalTurns}`,
    // Air domain label
    `${(boundaryR * 0.65).toFixed(3)}\t0\t1\t-1\t0\t0\t0\t0\t0`,
  ];

  if (hasCore) {
    blockLabels.push(
      `${((rCoreIn + rCoreOut) / 2).toFixed(3)}\t0\t3\t-1\t0\t0\t0\t0\t0`
    );
  }

  const blockProps: string[] = [
    `  <BeginBlock>
    <BlockName> = "Air"
    <Mu_x> = 1
    <Mu_y> = 1
    <H_c> = 0
    <H_cAngle> = 0
    <J_re> = 0
    <J_im> = 0
    <Sigma> = 0
    <d_lam> = 0
    <Phi_h> = 0
    <Phi_hx> = 0
    <Phi_hy> = 0
    <LamType> = 0
    <LamFill> = 1
    <NStrands> = 0
    <WireD> = 0
    <BHPoints> = 0
  <EndBlock>`,
    `  <BeginBlock>
    <BlockName> = "Copper AWG ${input.wireAwg}"
    <Mu_x> = 1
    <Mu_y> = 1
    <H_c> = 0
    <H_cAngle> = 0
    <J_re> = 0
    <J_im> = 0
    <Sigma> = 58
    <d_lam> = 0
    <Phi_h> = 0
    <Phi_hx> = 0
    <Phi_hy> = 0
    <LamType> = 3
    <LamFill> = ${analysis.winding.copperFillFactor.toFixed(4)}
    <NStrands> = 1
    <WireD> = ${analysis.winding.bareDiameterMm.toFixed(4)}
    <BHPoints> = 0
  <EndBlock>`,
  ];

  if (hasCore) {
    blockProps.push(`  <BeginBlock>
    <BlockName> = "${mat.femmName}"
    <Mu_x> = ${mat.relativePermeability}
    <Mu_y> = ${mat.relativePermeability}
    <H_c> = 0
    <H_cAngle> = 0
    <J_re> = 0
    <J_im> = 0
    <Sigma> = 0
    <d_lam> = 0
    <Phi_h> = 0
    <Phi_hx> = 0
    <Phi_hy> = 0
    <LamType> = 0
    <LamFill> = 1
    <NStrands> = 0
    <WireD> = 0
    <BHPoints> = 0
  <EndBlock>`);
  }

  const content = `[Format]      =  4.0
[Frequency]   =  0
[Precision]   =  1e-008
[MinAngle]    =  30
[Depth]       =  1
[LengthUnits] =  millimeters
[ProblemType] =  axisymmetric
[Coordinates] =  cartesian
[ACSolver]    =  0
[PrevType]    =  0
[PrevSoln]    =  ""
[Comment]     =  "Generated by emdgen — Electromagnet / Solenoid (${analysis.winding.totalTurns} turns, AWG ${input.wireAwg}, ${analysis.currentA.toFixed(2)} A)"
[PointProps]  = 0
[BdryProps]   = 1
  <BeginBdry>
    <BdryName> = "OpenBoundary"
    <BdryType> = 2
    <A_0> = 0
    <A_1> = 0
    <A_2> = 0
    <Phi> = 0
    <c0> = ${(1 / (MU_0 * (boundaryR / 1000))).toFixed(6)}
    <c0i> = 0
    <c1> = 0
    <c1i> = 0
    <Mu_ssd> = 0
    <Sigma_ssd> = 0
  <EndBdry>
[BlockProps]  = ${blockProps.length}
${blockProps.join('\n')}
[CircuitProps]  = 1
  <BeginCircuit>
    <CircuitName> = "MainCoil"
    <TotalAmps_re> = ${analysis.currentA.toFixed(4)}
    <TotalAmps_im> = 0
    <CircuitType> = 1
  <EndCircuit>
[NumPoints] = ${nodes.length}
${nodes.map(([r, z]) => `${r.toFixed(4)}\t${z.toFixed(4)}\t0\t0`).join('\n')}
[NumSegments] = ${segments.length}
${segments.map(([a, b]) => `${a}\t${b}\t-1\t0\t0\t0`).join('\n')}
[NumArcSegments] = 1
${bndStart}\t${bndStart + 1}\t180\t5\t1\t0\t0
[NumHoles] = 0
[NumBlockLabels] = ${blockLabels.length}
${blockLabels.join('\n')}
`;

  return {
    format: 'femm-4.2',
    filename: `electromagnet_awg${input.wireAwg}_${analysis.winding.totalTurns}t.fem`,
    content,
    notes: [
      'Axisymmetric magnetostatic problem (millimeters).',
      `Circuit "MainCoil" excited with ${analysis.currentA.toFixed(3)} A DC across ${analysis.winding.totalTurns} turns.`,
      hasCore
        ? `Core modeled with linear mu_r = ${mat.relativePermeability} (${mat.femmName}); replace with nonlinear B-H curve from FEMM library for saturation analysis.`
        : 'Air-core geometry (no ferromagnetic core).',
    ],
  };
}
