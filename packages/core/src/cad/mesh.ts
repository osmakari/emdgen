import type { MeshPart, SceneAssembly, Vec3, WirePathSegment3D } from '../schema/geometry.js';
import type { WindingPlan } from '../schema/winding.js';

export interface ProfilePoint2D {
  /** Radius r >= 0 in mm */
  r: number;
  /** Axial coordinate z in mm */
  z: number;
}

/**
 * Revolves a closed 2D cross-section polygon (r, z) around the Z-axis into a watertight
 * triangle mesh with outward-facing winding order.
 * Points should be listed in counter-clockwise order in the (r, z) half-plane (r >= 0).
 */
export function buildRevolvedMesh(
  profile: ProfilePoint2D[],
  radialSegments = 64
): { positions: number[]; indices: number[] } {
  const n = profile.length;
  if (n < 3) {
    return { positions: [], indices: [] };
  }

  // Ensure positive signed area in (r, z) so outward normals point away from the solid
  let signedArea2 = 0;
  for (let i = 0; i < n; i++) {
    const a = profile[i];
    const b = profile[(i + 1) % n];
    signedArea2 += a.r * b.z - b.r * a.z;
  }
  const ordered = signedArea2 >= 0 ? profile : [...profile].reverse();

  const positions: number[] = [];
  const indices: number[] = [];

  for (let seg = 0; seg < radialSegments; seg++) {
    const theta = (seg / radialSegments) * Math.PI * 2;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    for (let i = 0; i < n; i++) {
      const r = Math.max(0, ordered[i].r);
      positions.push(r * cosT, r * sinT, ordered[i].z);
    }
  }

  for (let seg = 0; seg < radialSegments; seg++) {
    const nextSeg = (seg + 1) % radialSegments;
    const baseA = seg * n;
    const baseB = nextSeg * n;

    for (let i = 0; i < n; i++) {
      const nextI = (i + 1) % n;
      const r0 = ordered[i].r;
      const r1 = ordered[nextI].r;
      // Skip degenerate zero-area faces lying directly on the Z axis
      if (r0 <= 1e-6 && r1 <= 1e-6) continue;

      const a0 = baseA + i;
      const a1 = baseA + nextI;
      const b0 = baseB + i;
      const b1 = baseB + nextI;

      if (r0 > 1e-6) {
        indices.push(a0, b0, b1);
      }
      if (r1 > 1e-6) {
        indices.push(a0, b1, a1);
      }
    }
  }

  return { positions, indices };
}

/**
 * Builds a watertight 3D-printable flanged bobbin (barrel + two flanges with chamfered inner edges).
 */
export function buildBobbinPart(params: {
  coreDiameterMm: number;
  bobbinWallMm: number;
  flangeThicknessMm: number;
  flangeOuterDiameterMm: number;
  windingLengthMm: number;
  radialSegments?: number;
}): MeshPart {
  // Slight 0.15 mm clearance bore over the core for easy assembly
  const rBore = Math.max(0.5, params.coreDiameterMm / 2 + 0.15);
  const rBarrel = params.coreDiameterMm / 2 + params.bobbinWallMm;
  const rFlange = Math.max(rBarrel + 1, params.flangeOuterDiameterMm / 2);
  const halfW = params.windingLengthMm / 2;
  const totalHalf = halfW + params.flangeThicknessMm;
  const chamfer = Math.min(0.4, params.flangeThicknessMm * 0.25);

  const profile: ProfilePoint2D[] = [
    { r: rBore, z: -totalHalf },
    { r: rFlange - chamfer, z: -totalHalf },
    { r: rFlange, z: -totalHalf + chamfer },
    { r: rFlange, z: -halfW },
    { r: rBarrel, z: -halfW },
    { r: rBarrel, z: halfW },
    { r: rFlange, z: halfW },
    { r: rFlange, z: totalHalf - chamfer },
    { r: rFlange - chamfer, z: totalHalf },
    { r: rBore, z: totalHalf },
  ];

  const { positions, indices } = buildRevolvedMesh(profile, params.radialSegments ?? 72);

  return {
    id: 'bobbin',
    name: 'Coil Bobbin (3D Printable)',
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
 * Builds a solid or hollow cylindrical ferromagnetic core with chamfered pole ends.
 */
export function buildCorePart(params: {
  coreDiameterMm: number;
  coreLengthMm: number;
  hollowCoreDiameterMm: number;
  color: string;
  materialName: string;
  radialSegments?: number;
}): MeshPart {
  const rOut = Math.max(0.5, params.coreDiameterMm / 2);
  const rIn = Math.max(0, Math.min(rOut - 0.3, params.hollowCoreDiameterMm / 2));
  const halfL = params.coreLengthMm / 2;
  const chamfer = Math.min(0.5, rOut * 0.1);

  const profile: ProfilePoint2D[] =
    rIn > 0.1
      ? [
          { r: rIn, z: -halfL },
          { r: rOut - chamfer, z: -halfL },
          { r: rOut, z: -halfL + chamfer },
          { r: rOut, z: halfL - chamfer },
          { r: rOut - chamfer, z: halfL },
          { r: rIn, z: halfL },
        ]
      : [
          { r: 0, z: -halfL },
          { r: rOut - chamfer, z: -halfL },
          { r: rOut, z: -halfL + chamfer },
          { r: rOut, z: halfL - chamfer },
          { r: rOut - chamfer, z: halfL },
          { r: 0, z: halfL },
        ];

  const { positions, indices } = buildRevolvedMesh(profile, params.radialSegments ?? 64);

  return {
    id: 'core',
    name: `Magnetic Core (${params.materialName})`,
    role: 'core',
    positions,
    indices,
    color: params.color,
    metalness: 0.78,
    roughness: 0.32,
    opacity: 1,
    printable: false,
  };
}

/**
 * Builds the copper winding envelope solid (hollow cylinder representing the wound coil mass).
 */
export function buildWindingEnvelopePart(winding: WindingPlan, radialSegments = 72): MeshPart {
  const rIn = winding.innerWindingDiameterMm / 2;
  const rOut = winding.outerWindingDiameterMm / 2;
  const halfL = winding.windingLengthMm / 2;

  const profile: ProfilePoint2D[] = [
    { r: rIn, z: -halfL },
    { r: rOut, z: -halfL },
    { r: rOut, z: halfL },
    { r: rIn, z: halfL },
  ];

  const { positions, indices } = buildRevolvedMesh(profile, radialSegments);

  return {
    id: 'winding',
    name: `Copper Winding (${winding.totalTurns}T AWG ${winding.wireGaugeAwg})`,
    role: 'winding',
    positions,
    indices,
    color: '#d97736',
    metalness: 0.85,
    roughness: 0.28,
    opacity: 0.92,
    printable: false,
  };
}

/**
 * Builds a decimated 3D helical wire path polyline so the viewport can display
 * the actual winding trajectory & animate winding progress smoothly even for 5000+ turn coils.
 */
export function buildWirePathPreview(winding: WindingPlan, maxTotalPoints = 2400): WirePathSegment3D[] {
  const segments: WirePathSegment3D[] = [];
  const layerCount = winding.layers.length;
  if (layerCount === 0) return segments;

  const pointsPerLayer = Math.max(24, Math.floor(maxTotalPoints / layerCount));

  for (const layer of winding.layers) {
    const r = layer.meanDiameterMm / 2;
    // Cap visual revolutions per layer so fine wire coils stay crisp instead of aliasing
    const visualTurns = Math.min(layer.turns, 18);
    const steps = Math.max(24, Math.min(pointsPerLayer, Math.round(visualTurns * 16)));
    const pts: Vec3[] = [];
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const angle = t * visualTurns * Math.PI * 2;
      const z = layer.startZMm + (layer.endZMm - layer.startZMm) * t;
      pts.push({
        x: r * Math.cos(angle),
        y: r * Math.sin(angle),
        z,
      });
    }
    segments.push({ layer: layer.layerIndex, points: pts });
  }

  return segments;
}

export function computeAssemblyBounds(parts: MeshPart[]): SceneAssembly['boundsMm'] {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (const p of parts) {
    for (let i = 0; i < p.positions.length; i += 3) {
      const x = p.positions[i];
      const y = p.positions[i + 1];
      const z = p.positions[i + 2];
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
  }

  if (!Number.isFinite(minX)) {
    return { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 } };
  }

  return {
    min: { x: minX, y: minY, z: minZ },
    max: { x: maxX, y: maxY, z: maxZ },
  };
}

/**
 * Serializes one or more MeshParts into a standard Binary STL Uint8Array (millimeters).
 */
export function exportPartsToBinaryStl(parts: MeshPart[], headerText = 'Generated by emdgen'): Uint8Array {
  let totalTriangles = 0;
  for (const part of parts) {
    totalTriangles += Math.floor(part.indices.length / 3);
  }

  const buffer = new ArrayBuffer(84 + totalTriangles * 50);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  // 80-byte ASCII header
  const encoder = new TextEncoder();
  const headerBytes = encoder.encode(headerText.slice(0, 79));
  bytes.set(headerBytes, 0);
  view.setUint32(80, totalTriangles, true);

  let offset = 84;
  for (const part of parts) {
    const pos = part.positions;
    const idx = part.indices;
    for (let i = 0; i < idx.length; i += 3) {
      const i0 = idx[i] * 3;
      const i1 = idx[i + 1] * 3;
      const i2 = idx[i + 2] * 3;

      const ax = pos[i0], ay = pos[i0 + 1], az = pos[i0 + 2];
      const bx = pos[i1], by = pos[i1 + 1], bz = pos[i1 + 2];
      const cx = pos[i2], cy = pos[i2 + 1], cz = pos[i2 + 2];

      // Face normal (B - A) x (C - A)
      const ux = bx - ax, uy = by - ay, uz = bz - az;
      const vx = cx - ax, vy = cy - ay, vz = cz - az;
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz);
      if (len > 1e-12) {
        nx /= len;
        ny /= len;
        nz /= len;
      }

      view.setFloat32(offset, nx, true);
      view.setFloat32(offset + 4, ny, true);
      view.setFloat32(offset + 8, nz, true);

      view.setFloat32(offset + 12, ax, true);
      view.setFloat32(offset + 16, ay, true);
      view.setFloat32(offset + 20, az, true);

      view.setFloat32(offset + 24, bx, true);
      view.setFloat32(offset + 28, by, true);
      view.setFloat32(offset + 32, bz, true);

      view.setFloat32(offset + 36, cx, true);
      view.setFloat32(offset + 40, cy, true);
      view.setFloat32(offset + 44, cz, true);

      view.setUint16(offset + 48, 0, true);
      offset += 50;
    }
  }

  return bytes;
}

/**
 * Serializes MeshParts into Wavefront OBJ text format (millimeters).
 */
export function exportPartsToObj(parts: MeshPart[]): string {
  const lines: string[] = [
    '# Generated by emdgen (units: millimeters)',
    '',
  ];
  let vertexOffset = 1;

  for (const part of parts) {
    lines.push(`o ${part.id}`);
    const pos = part.positions;
    const vertCount = Math.floor(pos.length / 3);
    for (let i = 0; i < vertCount; i++) {
      lines.push(
        `v ${pos[i * 3].toFixed(4)} ${pos[i * 3 + 1].toFixed(4)} ${pos[i * 3 + 2].toFixed(4)}`
      );
    }
    const idx = part.indices;
    for (let i = 0; i < idx.length; i += 3) {
      lines.push(
        `f ${idx[i] + vertexOffset} ${idx[i + 1] + vertexOffset} ${idx[i + 2] + vertexOffset}`
      );
    }
    lines.push('');
    vertexOffset += vertCount;
  }

  return lines.join('\n');
}
