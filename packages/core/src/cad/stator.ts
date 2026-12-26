import type { MotorAnalysisResult, MotorGeometryInput } from '../physics/motor.js';
import type { MeshPart, Vec3, WirePathSegment3D } from '../schema/geometry.js';
import type { Cad2DExport } from '../schema/motor.js';

export interface Point2D {
  x: number;
  y: number;
}

interface MeshAcc {
  positions: number[];
  indices: number[];
}

function createAcc(): MeshAcc {
  return { positions: [], indices: [] };
}

function addVertex(acc: MeshAcc, x: number, y: number, z: number): number {
  const idx = acc.positions.length / 3;
  acc.positions.push(x, y, z);
  return idx;
}

/**
 * Extrudes a closed convex or star-shaped 2D polygon (CCW) along Z from z0 to z1,
 * appending watertight top cap, bottom cap, and side walls into acc.
 */
function appendExtrudedConvexPoly(acc: MeshAcc, poly: Point2D[], z0: number, z1: number): void {
  const n = poly.length;
  if (n < 3) return;

  // Ensure CCW winding in XY
  let area2 = 0;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    area2 += a.x * b.y - b.x * a.y;
  }
  const pts = area2 >= 0 ? poly : [...poly].reverse();

  // Centroid for clean fan caps
  let cx = 0;
  let cy = 0;
  for (const p of pts) {
    cx += p.x;
    cy += p.y;
  }
  cx /= n;
  cy /= n;

  const botCenter = addVertex(acc, cx, cy, z0);
  const topCenter = addVertex(acc, cx, cy, z1);

  const botRing: number[] = [];
  const topRing: number[] = [];
  for (const p of pts) {
    botRing.push(addVertex(acc, p.x, p.y, z0));
    topRing.push(addVertex(acc, p.x, p.y, z1));
  }

  for (let i = 0; i < n; i++) {
    const next = (i + 1) % n;
    // Top cap (+Z normal)
    acc.indices.push(topCenter, topRing[i], topRing[next]);
    // Bottom cap (-Z normal)
    acc.indices.push(botCenter, botRing[next], botRing[i]);
    // Side quad (outward normal)
    acc.indices.push(botRing[i], botRing[next], topRing[next]);
    acc.indices.push(botRing[i], topRing[next], topRing[i]);
  }
}

/**
 * Appends a watertight extruded polar arc ring (from rIn to rOut, angle a0 to a1, z0 to z1).
 */
function appendExtrudedArcSector(
  acc: MeshAcc,
  rIn: number,
  rOut: number,
  a0: number,
  a1: number,
  z0: number,
  z1: number,
  arcSegments: number
): void {
  const segs = Math.max(2, arcSegments);
  const isFullCircle = Math.abs(a1 - a0 - Math.PI * 2) < 1e-5;
  const count = isFullCircle ? segs : segs + 1;

  const bIn: number[] = [];
  const bOut: number[] = [];
  const tIn: number[] = [];
  const tOut: number[] = [];

  for (let i = 0; i < count; i++) {
    const t = isFullCircle ? i / segs : i / segs;
    const ang = a0 + (a1 - a0) * t;
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    bIn.push(addVertex(acc, rIn * c, rIn * s, z0));
    bOut.push(addVertex(acc, rOut * c, rOut * s, z0));
    tIn.push(addVertex(acc, rIn * c, rIn * s, z1));
    tOut.push(addVertex(acc, rOut * c, rOut * s, z1));
  }

  const limit = isFullCircle ? segs : segs;
  for (let i = 0; i < limit; i++) {
    const next = isFullCircle ? (i + 1) % segs : i + 1;
    // Top face (+Z)
    acc.indices.push(tIn[i], tOut[i], tOut[next]);
    acc.indices.push(tIn[i], tOut[next], tIn[next]);
    // Bottom face (-Z)
    acc.indices.push(bIn[i], bOut[next], bOut[i]);
    acc.indices.push(bIn[i], bIn[next], bOut[next]);
    // Outer wall
    acc.indices.push(bOut[i], bOut[next], tOut[next]);
    acc.indices.push(bOut[i], tOut[next], tOut[i]);
    // Inner wall
    acc.indices.push(bIn[i], tIn[next], bIn[next]);
    acc.indices.push(bIn[i], tIn[i], tIn[next]);
  }

  // End caps if not a full 360° ring
  if (!isFullCircle) {
    const last = count - 1;
    // Start cap at a0
    acc.indices.push(bIn[0], bOut[0], tOut[0]);
    acc.indices.push(bIn[0], tOut[0], tIn[0]);
    // End cap at a1
    acc.indices.push(bIn[last], tOut[last], bOut[last]);
    acc.indices.push(bIn[last], tIn[last], tOut[last]);
  }
}

function rotPt(x: number, y: number, angRad: number): Point2D {
  const c = Math.cos(angRad);
  const s = Math.sin(angRad);
  return { x: x * c - y * s, y: x * s + y * c };
}

/**
 * Builds the exact 2D closed lamination contours (mm) for DXF/SVG export and 2D diagram rendering.
 * Returns [outerPerimeter, innerHolePerimeter].
 */
export function buildStatorLaminationContours(input: MotorGeometryInput): Point2D[][] {
  const N = input.slots;
  const rOuter = input.statorOdMm / 2;
  const rInner = input.statorIdMm / 2;
  const pitch = (2 * Math.PI) / N;
  const halfTooth = input.toothWidthMm / 2;

  const circleRing = (r: number, segs = 72): Point2D[] => {
    const pts: Point2D[] = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      pts.push({ x: r * Math.cos(a), y: r * Math.sin(a) });
    }
    return pts;
  };

  if (input.topology === 'outrunner') {
    const rRoot = Math.min(rOuter - input.toothTipThicknessMm - 1, rInner + input.yokeThicknessMm);
    const rShoeBase = Math.max(rRoot + 0.8, rOuter - input.toothTipThicknessMm);
    const halfOpenAng = Math.min(pitch * 0.42, Math.asin(Math.min(0.95, input.slotOpeningMm / (2 * rOuter))));
    const halfShoeAng = Math.max(Math.asin(Math.min(0.95, halfTooth / rOuter)), pitch / 2 - halfOpenAng);
    const halfStemRootAng = Math.min(pitch * 0.42, Math.asin(Math.min(0.95, halfTooth / Math.max(1, rRoot))));

    const toothedOuter: Point2D[] = [];
    for (let k = 0; k < N; k++) {
      const center = k * pitch;
      // Right side of previous slot root arc up to tooth stem
      const rootStart = center - pitch / 2;
      const rootEnd = center - halfStemRootAng;
      if (rootEnd > rootStart + 0.005) {
        for (let s = 0; s <= 3; s++) {
          const a = rootStart + (rootEnd - rootStart) * (s / 3);
          toothedOuter.push({ x: rRoot * Math.cos(a), y: rRoot * Math.sin(a) });
        }
      }
      // Tooth stem (-y wall in local frame -> rotated by center)
      const xStemRoot = Math.sqrt(Math.max(0.1, rRoot * rRoot - halfTooth * halfTooth));
      const xShoeBase = Math.sqrt(Math.max(0.1, rShoeBase * rShoeBase - halfTooth * halfTooth));
      toothedOuter.push(rotPt(xStemRoot, -halfTooth, center));
      toothedOuter.push(rotPt(xShoeBase, -halfTooth, center));

      // Shoe underside flare + outer air-gap arc
      const shoeStart = center - halfShoeAng;
      const shoeEnd = center + halfShoeAng;
      toothedOuter.push({ x: rShoeBase * Math.cos(shoeStart), y: rShoeBase * Math.sin(shoeStart) });
      for (let s = 0; s <= 5; s++) {
        const a = shoeStart + (shoeEnd - shoeStart) * (s / 5);
        toothedOuter.push({ x: rOuter * Math.cos(a), y: rOuter * Math.sin(a) });
      }
      toothedOuter.push({ x: rShoeBase * Math.cos(shoeEnd), y: rShoeBase * Math.sin(shoeEnd) });

      // Tooth stem (+y wall)
      toothedOuter.push(rotPt(xShoeBase, halfTooth, center));
      toothedOuter.push(rotPt(xStemRoot, halfTooth, center));

      // Slot root arc to midpoint of next slot
      const nextRootStart = center + halfStemRootAng;
      const nextRootEnd = center + pitch / 2;
      if (nextRootEnd > nextRootStart + 0.005) {
        for (let s = 1; s <= 3; s++) {
          const a = nextRootStart + (nextRootEnd - nextRootStart) * (s / 3);
          toothedOuter.push({ x: rRoot * Math.cos(a), y: rRoot * Math.sin(a) });
        }
      }
    }

    return [toothedOuter, circleRing(rInner, 64)];
  } else {
    // Inrunner: smooth outer yoke circle, toothed inner bore
    const rRoot = Math.max(rInner + input.toothTipThicknessMm + 1, rOuter - input.yokeThicknessMm);
    const rShoeBase = Math.min(rRoot - 0.8, rInner + input.toothTipThicknessMm);
    const halfOpenAng = Math.min(pitch * 0.42, Math.asin(Math.min(0.95, input.slotOpeningMm / (2 * Math.max(1, rInner)))));
    const halfShoeAng = Math.max(Math.asin(Math.min(0.95, halfTooth / Math.max(1, rInner))), pitch / 2 - halfOpenAng);
    const halfStemRootAng = Math.min(pitch * 0.42, Math.asin(Math.min(0.95, halfTooth / Math.max(1, rRoot))));

    const toothedInner: Point2D[] = [];
    for (let k = 0; k < N; k++) {
      const center = k * pitch;
      const rootStart = center - pitch / 2;
      const rootEnd = center - halfStemRootAng;
      if (rootEnd > rootStart + 0.005) {
        for (let s = 0; s <= 3; s++) {
          const a = rootStart + (rootEnd - rootStart) * (s / 3);
          toothedInner.push({ x: rRoot * Math.cos(a), y: rRoot * Math.sin(a) });
        }
      }
      const xStemRoot = Math.sqrt(Math.max(0.1, rRoot * rRoot - halfTooth * halfTooth));
      const xShoeBase = Math.sqrt(Math.max(0.1, rShoeBase * rShoeBase - halfTooth * halfTooth));
      toothedInner.push(rotPt(xStemRoot, -halfTooth, center));
      toothedInner.push(rotPt(xShoeBase, -halfTooth, center));

      const shoeStart = center - halfShoeAng;
      const shoeEnd = center + halfShoeAng;
      toothedInner.push({ x: rShoeBase * Math.cos(shoeStart), y: rShoeBase * Math.sin(shoeStart) });
      for (let s = 0; s <= 5; s++) {
        const a = shoeStart + (shoeEnd - shoeStart) * (s / 5);
        toothedInner.push({ x: rInner * Math.cos(a), y: rInner * Math.sin(a) });
      }
      toothedInner.push({ x: rShoeBase * Math.cos(shoeEnd), y: rShoeBase * Math.sin(shoeEnd) });

      toothedInner.push(rotPt(xShoeBase, halfTooth, center));
      toothedInner.push(rotPt(xStemRoot, halfTooth, center));

      const nextRootStart = center + halfStemRootAng;
      const nextRootEnd = center + pitch / 2;
      if (nextRootEnd > nextRootStart + 0.005) {
        for (let s = 1; s <= 3; s++) {
          const a = nextRootStart + (nextRootEnd - nextRootStart) * (s / 3);
          toothedInner.push({ x: rRoot * Math.cos(a), y: rRoot * Math.sin(a) });
        }
      }
    }

    return [circleRing(rOuter, 72), toothedInner];
  }
}

/**
 * Exports closed 2D lamination contours into a standard AutoCAD R12 DXF file (millimeters)
 * compatible with LightBurn, LaserWeb, Fusion 360, FreeCAD, and SolidWorks.
 */
export function exportContoursToDxf(contours: Point2D[][]): string {
  const lines: string[] = [
    '0',
    'SECTION',
    '2',
    'HEADER',
    '9',
    '$INSUNITS',
    '70',
    '4', // millimeters
    '0',
    'ENDSEC',
    '0',
    'SECTION',
    '2',
    'ENTITIES',
  ];

  for (let cIdx = 0; cIdx < contours.length; cIdx++) {
    const ring = contours[cIdx];
    const layerName = cIdx === 0 ? 'STATOR_OUTER' : 'STATOR_INNER';
    if (ring.length < 2) continue;

    lines.push('0', 'POLYLINE', '8', layerName, '66', '1', '70', '1');
    for (const pt of ring) {
      lines.push(
        '0',
        'VERTEX',
        '8',
        layerName,
        '10',
        pt.x.toFixed(4),
        '20',
        pt.y.toFixed(4),
        '30',
        '0.0'
      );
    }
    lines.push('0', 'SEQEND', '8', layerName);
  }

  lines.push('0', 'ENDSEC', '0', 'EOF', '');
  return lines.join('\n');
}

/**
 * Exports the stator lamination contours into a true-scale (1 unit = 1 mm) SVG file.
 */
export function exportContoursToSvg(contours: Point2D[][], outerDiamMm: number, title: string): string {
  const half = outerDiamMm / 2 + 4;
  const size = half * 2;
  const pathD = contours
    .filter((r) => r.length >= 3)
    .map((ring) => {
      const cmds = ring.map(
        (pt, i) => `${i === 0 ? 'M' : 'L'}${pt.x.toFixed(3)},${(-pt.y).toFixed(3)}`
      );
      return cmds.join(' ') + ' Z';
    })
    .join(' ');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${size.toFixed(2)}mm" height="${size.toFixed(2)}mm" viewBox="${(-half).toFixed(2)} ${(-half).toFixed(2)} ${size.toFixed(2)} ${size.toFixed(2)}">
  <title>${title}</title>
  <path d="${pathD}" fill="#cbd5e1" fill-rule="evenodd" stroke="#0f172a" stroke-width="0.15" />
</svg>
`;
}

export function buildStatorCad2D(input: MotorGeometryInput, contours: Point2D[][]): Cad2DExport {
  const baseName = `stator_${input.topology}_${input.slots}N${input.poles}P_${Math.round(input.statorOdMm)}mm`;
  return {
    dxfFilename: `${baseName}.dxf`,
    dxfContent: exportContoursToDxf(contours),
    svgFilename: `${baseName}.svg`,
    svgContent: exportContoursToSvg(
      contours,
      input.statorOdMm,
      `emdgen ${input.topology} ${input.slots}N${input.poles}P lamination`
    ),
  };
}

/**
 * Builds the 3D stator core mesh (yoke ring + N tooth stems + N flared tooth tips)
 * extruded along Z from -stackLength/2 to +stackLength/2.
 */
function buildStatorExtrusion(
  input: MotorGeometryInput,
  z0: number,
  z1: number,
  radialExpandMm = 0
): { positions: number[]; indices: number[] } {
  const acc = createAcc();
  const N = input.slots;
  const pitch = (2 * Math.PI) / N;
  const rOuter = input.statorOdMm / 2;
  const rInner = input.statorIdMm / 2;
  const halfTooth = input.toothWidthMm / 2 + radialExpandMm;

  if (input.topology === 'outrunner') {
    const rRoot = Math.min(rOuter - input.toothTipThicknessMm - 0.8, rInner + input.yokeThicknessMm);
    const rShoeBase = Math.max(rRoot + 0.6, rOuter - input.toothTipThicknessMm);
    const halfOpenAng = Math.min(pitch * 0.42, Math.asin(Math.min(0.95, input.slotOpeningMm / (2 * rOuter))));
    const halfShoeAng = Math.max(Math.asin(Math.min(0.95, halfTooth / rOuter)), pitch / 2 - halfOpenAng);

    // 1. Central yoke ring
    appendExtrudedArcSector(acc, Math.max(0.5, rInner), rRoot + 0.15, 0, Math.PI * 2, z0, z1, 72);

    // 2. N radial tooth stems + N outer tooth shoes
    for (let k = 0; k < N; k++) {
      const center = k * pitch;
      const stemPoly: Point2D[] = [
        rotPt(rRoot - 0.2, -halfTooth, center),
        rotPt(rShoeBase + 0.2, -halfTooth, center),
        rotPt(rShoeBase + 0.2, halfTooth, center),
        rotPt(rRoot - 0.2, halfTooth, center),
      ];
      appendExtrudedConvexPoly(acc, stemPoly, z0, z1);

      appendExtrudedArcSector(
        acc,
        rShoeBase,
        rOuter,
        center - halfShoeAng,
        center + halfShoeAng,
        z0,
        z1,
        8
      );
    }
  } else {
    // Inrunner: outer yoke ring + inward stems + inner shoes
    const rRoot = Math.max(rInner + input.toothTipThicknessMm + 0.8, rOuter - input.yokeThicknessMm);
    const rShoeBase = Math.min(rRoot - 0.6, rInner + input.toothTipThicknessMm);
    const halfOpenAng = Math.min(
      pitch * 0.42,
      Math.asin(Math.min(0.95, input.slotOpeningMm / (2 * Math.max(1, rInner))))
    );
    const halfShoeAng = Math.max(
      Math.asin(Math.min(0.95, halfTooth / Math.max(1, rInner))),
      pitch / 2 - halfOpenAng
    );

    appendExtrudedArcSector(acc, rRoot - 0.15, rOuter, 0, Math.PI * 2, z0, z1, 72);

    for (let k = 0; k < N; k++) {
      const center = k * pitch;
      const stemPoly: Point2D[] = [
        rotPt(rShoeBase - 0.2, -halfTooth, center),
        rotPt(rRoot + 0.2, -halfTooth, center),
        rotPt(rRoot + 0.2, halfTooth, center),
        rotPt(rShoeBase - 0.2, halfTooth, center),
      ];
      appendExtrudedConvexPoly(acc, stemPoly, z0, z1);

      appendExtrudedArcSector(
        acc,
        Math.max(0.5, rInner),
        rShoeBase,
        center - halfShoeAng,
        center + halfShoeAng,
        z0,
        z1,
        8
      );
    }
  }

  return acc;
}

export function buildStatorCorePart(input: MotorGeometryInput): MeshPart {
  const halfStack = input.stackLengthMm / 2;
  const { positions, indices } = buildStatorExtrusion(input, -halfStack, halfStack, 0);
  return {
    id: 'stator_core',
    name: `Stator Core (${input.topology} ${input.slots}N · ${input.stackLengthMm} mm stack)`,
    role: 'stator',
    positions,
    indices,
    color: '#8899ad',
    metalness: 0.8,
    roughness: 0.34,
    opacity: 1,
    printable: true,
  };
}

/**
 * Builds 3D-printable insulating end-caps for both faces of the stator stack (for bare salvaged or laser-cut cores).
 */
export function buildStatorEndInsulatorsPart(input: MotorGeometryInput): MeshPart {
  const halfStack = input.stackLengthMm / 2;
  const capT = Math.max(0.4, input.insulatorThicknessMm);
  const top = buildStatorExtrusion(input, halfStack, halfStack + capT, 0.15);
  const bot = buildStatorExtrusion(input, -halfStack - capT, -halfStack, 0.15);

  const positions = [...top.positions, ...bot.positions];
  const vertOffset = top.positions.length / 3;
  const indices = [...top.indices, ...bot.indices.map((i) => i + vertOffset)];

  return {
    id: 'stator_insulators',
    name: 'Stator End-Insulator Caps (3D Printable)',
    role: 'bobbin',
    positions,
    indices,
    color: '#3b82f6',
    metalness: 0.05,
    roughness: 0.55,
    opacity: 1,
    printable: true,
  };
}

/**
 * Builds 3 phase-colored coil MeshParts (Phase A, B, C) wrapping each tooth.
 */
export function buildMotorPhaseCoilParts(
  input: MotorGeometryInput,
  analysis: MotorAnalysisResult
): MeshPart[] {
  const rOuter = input.statorOdMm / 2;
  const rInner = input.statorIdMm / 2;
  const rSlotIn =
    input.topology === 'outrunner'
      ? rInner + input.yokeThicknessMm + 0.35
      : rInner + input.toothTipThicknessMm + 0.35;
  const rSlotOut =
    input.topology === 'outrunner'
      ? rOuter - input.toothTipThicknessMm - 0.35
      : rOuter - input.yokeThicknessMm - 0.35;

  const pitch = (2 * Math.PI) / input.slots;
  const halfTooth = input.toothWidthMm / 2;
  const rMid = (rSlotIn + rSlotOut) / 2;
  const maxHalfSlot = Math.max(0.6, rMid * Math.sin(pitch / 2) - halfTooth - 0.25);
  const coilThickness = Math.max(
    0.5,
    maxHalfSlot * Math.min(0.95, Math.max(0.35, analysis.slotFillFactor / 0.52))
  );

  const halfZ = input.stackLengthMm / 2 + input.insulatorThicknessMm + coilThickness * 0.65;

  const phaseMeta: Record<'A' | 'B' | 'C', { color: string; name: string }> = {
    A: { color: '#e06c38', name: 'Phase A Windings (Copper/Orange)' },
    B: { color: '#22c55e', name: 'Phase B Windings (Green)' },
    C: { color: '#38bdf8', name: 'Phase C Windings (Cyan)' },
  };

  const parts: MeshPart[] = [];

  for (const phase of ['A', 'B', 'C'] as const) {
    const acc = createAcc();
    const teeth = analysis.scheme.teeth.filter((t) => t.phase === phase);

    for (const tooth of teeth) {
      const center = tooth.toothIndex * pitch;
      const wInner = halfTooth + 0.25;
      const wOuter = halfTooth + 0.25 + coilThickness;

      // Left coil side, right coil side, front end-turn, rear end-turn (hollow wrap around tooth!)
      const sideRight: Point2D[] = [
        rotPt(rSlotIn, wInner, center),
        rotPt(rSlotOut, wInner, center),
        rotPt(rSlotOut, wOuter, center),
        rotPt(rSlotIn, wOuter, center),
      ];
      const sideLeft: Point2D[] = [
        rotPt(rSlotIn, -wOuter, center),
        rotPt(rSlotOut, -wOuter, center),
        rotPt(rSlotOut, -wInner, center),
        rotPt(rSlotIn, -wInner, center),
      ];
      const endTurnSpan: Point2D[] = [
        rotPt(rSlotIn, -wOuter, center),
        rotPt(rSlotOut, -wOuter, center),
        rotPt(rSlotOut, wOuter, center),
        rotPt(rSlotIn, wOuter, center),
      ];

      const stackEnd = input.stackLengthMm / 2 + input.insulatorThicknessMm;
      appendExtrudedConvexPoly(acc, sideRight, -stackEnd, stackEnd);
      appendExtrudedConvexPoly(acc, sideLeft, -stackEnd, stackEnd);
      appendExtrudedConvexPoly(acc, endTurnSpan, stackEnd, halfZ);
      appendExtrudedConvexPoly(acc, endTurnSpan, -halfZ, -stackEnd);
    }

    parts.push({
      id: `winding_phase_${phase.toLowerCase()}`,
      name: phaseMeta[phase].name,
      role: 'winding',
      positions: acc.positions,
      indices: acc.indices,
      color: phaseMeta[phase].color,
      metalness: 0.72,
      roughness: 0.34,
      opacity: 0.92,
      printable: false,
    });
  }

  return parts;
}

/**
 * Builds translucent rotor back-iron ring + alternating N (red) / S (blue) permanent magnet arcs.
 */
export function buildMotorRotorParts(input: MotorGeometryInput): MeshPart[] {
  const halfZ = input.stackLengthMm / 2;
  const rOuter = input.statorOdMm / 2;
  const rInner = input.statorIdMm / 2;

  let rMagIn: number;
  let rMagOut: number;
  let rIronIn: number;
  let rIronOut: number;

  if (input.topology === 'outrunner') {
    rMagIn = rOuter + input.airGapMm;
    rMagOut = rMagIn + input.magnetThicknessMm;
    rIronIn = rMagOut;
    rIronOut = rIronIn + input.rotorBackIronMm;
  } else {
    rMagOut = Math.max(2, rInner - input.airGapMm);
    rMagIn = Math.max(1.2, rMagOut - input.magnetThicknessMm);
    rIronOut = rMagIn;
    rIronIn = Math.max(0.8, rIronOut - input.rotorBackIronMm);
  }

  const backIronAcc = createAcc();
  appendExtrudedArcSector(backIronAcc, rIronIn, rIronOut, 0, Math.PI * 2, -halfZ, halfZ, 72);

  const northAcc = createAcc();
  const southAcc = createAcc();
  const polePitch = (2 * Math.PI) / input.poles;
  const poleArc = polePitch * 0.8; // 80% pole embrace

  for (let p = 0; p < input.poles; p++) {
    const center = p * polePitch;
    const acc = p % 2 === 0 ? northAcc : southAcc;
    appendExtrudedArcSector(
      acc,
      rMagIn,
      rMagOut,
      center - poleArc / 2,
      center + poleArc / 2,
      -halfZ,
      halfZ,
      8
    );
  }

  return [
    {
      id: 'rotor_back_iron',
      name: `Rotor Bell / Hub (${input.poles}P)`,
      role: 'rotor',
      positions: backIronAcc.positions,
      indices: backIronAcc.indices,
      color: '#475569',
      metalness: 0.75,
      roughness: 0.4,
      opacity: 0.38,
      printable: false,
    },
    {
      id: 'rotor_magnets_north',
      name: 'Rotor Magnets (North Poles)',
      role: 'rotor',
      positions: northAcc.positions,
      indices: northAcc.indices,
      color: '#dc2626',
      metalness: 0.45,
      roughness: 0.35,
      opacity: 0.52,
      printable: false,
    },
    {
      id: 'rotor_magnets_south',
      name: 'Rotor Magnets (South Poles)',
      role: 'rotor',
      positions: southAcc.positions,
      indices: southAcc.indices,
      color: '#2563eb',
      metalness: 0.45,
      roughness: 0.35,
      opacity: 0.52,
      printable: false,
    },
  ];
}

/**
 * Builds the 3D needle-winding plunge/retract path polyline around every tooth
 * (ordered Phase A -> Phase B -> Phase C) so Viewport3D's "Simulate Wind" slider
 * visually demonstrates WNR1's exact needle winding cycle!
 */
export function buildMotorNeedleWirePath(
  input: MotorGeometryInput,
  analysis: MotorAnalysisResult
): WirePathSegment3D[] {
  const rOuter = input.statorOdMm / 2;
  const rInner = input.statorIdMm / 2;
  const rSlotIn =
    input.topology === 'outrunner'
      ? rInner + input.yokeThicknessMm + 0.6
      : rInner + input.toothTipThicknessMm + 0.6;
  const rSlotOut =
    input.topology === 'outrunner'
      ? rOuter - input.toothTipThicknessMm - 0.6
      : rOuter - input.yokeThicknessMm - 0.6;

  const pitch = (2 * Math.PI) / input.slots;
  const halfZ = input.stackLengthMm / 2 + input.insulatorThicknessMm + 1.8;
  const segments: WirePathSegment3D[] = [];

  const phases: Array<'A' | 'B' | 'C'> = ['A', 'B', 'C'];
  let segIdx = 0;

  for (const phase of phases) {
    const teeth = analysis.scheme.teeth.filter((t) => t.phase === phase);
    for (const tooth of teeth) {
      const center = tooth.toothIndex * pitch;
      const entryAng = tooth.direction > 0 ? center - pitch * 0.44 : center + pitch * 0.44;
      const returnAng = tooth.direction > 0 ? center + pitch * 0.44 : center - pitch * 0.44;
      const visualLoops = Math.min(tooth.turns, 6);

      const pts: Vec3[] = [];
      for (let i = 0; i < visualLoops; i++) {
        const frac = visualLoops > 1 ? i / (visualLoops - 1) : 0.5;
        const r = rSlotIn + (rSlotOut - rSlotIn) * (0.15 + 0.7 * frac);
        const zExt = halfZ + frac * 1.2;

        // 1. Front entry slot
        pts.push({ x: r * Math.cos(entryAng), y: r * Math.sin(entryAng), z: -zExt });
        // 2. Plunge through entry slot to rear
        pts.push({ x: r * Math.cos(entryAng), y: r * Math.sin(entryAng), z: zExt });
        // 3. Rear end-turn across tooth center
        pts.push({ x: r * Math.cos(center), y: r * Math.sin(center), z: zExt + 0.8 });
        pts.push({ x: r * Math.cos(returnAng), y: r * Math.sin(returnAng), z: zExt });
        // 4. Retract through return slot to front
        pts.push({ x: r * Math.cos(returnAng), y: r * Math.sin(returnAng), z: -zExt });
        // 5. Front end-turn back across tooth center
        pts.push({ x: r * Math.cos(center), y: r * Math.sin(center), z: -zExt - 0.8 });
        pts.push({ x: r * Math.cos(entryAng), y: r * Math.sin(entryAng), z: -zExt });
      }

      segments.push({ layer: segIdx++, points: pts });
    }
  }

  return segments;
}
