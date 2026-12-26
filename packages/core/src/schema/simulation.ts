export interface FieldGrid2D {
  /** Radial sample coordinates in mm (r >= 0) */
  rValuesMm: number[];
  /** Axial sample coordinates in mm (z centered at 0) */
  zValuesMm: number[];
  /** Row-major [iz * nr + ir] radial flux density Br in Tesla */
  brTesla: number[];
  /** Row-major [iz * nr + ir] axial flux density Bz in Tesla */
  bzTesla: number[];
  /** Row-major [iz * nr + ir] magnitude |B| in Tesla */
  bMagTesla: number[];
  maxBTesla: number;
  centerBTesla: number;
  poleFaceBTesla: number;
}

export interface FeaExport {
  format: 'femm-4.2';
  filename: string;
  content: string;
  notes: string[];
}
