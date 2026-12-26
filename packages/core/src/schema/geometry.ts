export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type PartRole = 'bobbin' | 'core' | 'winding' | 'housing' | 'stator' | 'rotor' | 'hardware';

/**
 * Pure triangle mesh representation (positions in millimeters, Z-axis = device axis of symmetry).
 * Indexed or non-indexed triangle list, completely independent of Three.js so core stays headless.
 */
export interface MeshPart {
  id: string;
  name: string;
  role: PartRole;
  /** Flat array of [x0, y0, z0, x1, y1, z1, ...] in millimeters */
  positions: number[];
  /** Flat array of triangle vertex indices [i0, i1, i2, ...] */
  indices: number[];
  /** Optional flat array of vertex normals */
  normals?: number[];
  /** Display color hint (hex) */
  color: string;
  /** Material metallic/roughness hints for renderers */
  metalness?: number;
  roughness?: number;
  opacity?: number;
  printable?: boolean;
}

export interface WirePathSegment3D {
  layer: number;
  points: Vec3[];
}

export interface SceneAssembly {
  parts: MeshPart[];
  wirePath?: WirePathSegment3D[];
  boundsMm: {
    min: Vec3;
    max: Vec3;
  };
}
