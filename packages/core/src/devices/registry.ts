import type { DeviceCategory, DeviceGenerator } from '../schema/device.js';
import { BldcMotorGenerator } from './bldc-motor.js';
import { ElectromagnetGenerator } from './electromagnet.js';

export interface DeviceCatalogEntry {
  id: string;
  name: string;
  category: DeviceCategory;
  description: string;
  status: 'ready' | 'planned';
}

const generators = new Map<string, DeviceGenerator>();

export function registerDeviceGenerator(generator: DeviceGenerator): void {
  generators.set(generator.id, generator);
}

export function getDeviceGenerator(id: string): DeviceGenerator | undefined {
  return generators.get(id);
}

export function listDeviceGenerators(): DeviceGenerator[] {
  return Array.from(generators.values());
}

/**
 * Planned device types exposed in catalog metadata so UI & agents know the supported roadmap.
 */
export const PLANNED_DEVICE_CATALOG: DeviceCatalogEntry[] = [
  {
    id: 'stepper_motor',
    name: 'Hybrid / Variable Reluctance Stepper',
    category: 'stepper',
    description: 'Bipolar/unipolar phase coils, tooth geometry, detent & holding torque estimates.',
    status: 'planned',
  },
  {
    id: 'transformer',
    name: 'Bobbin / E-Core Transformer',
    category: 'transformer',
    description: 'Primary & secondary layer winding, turns ratio, core loss & saturation checks.',
    status: 'planned',
  },
];

export function listDeviceCatalog(): DeviceCatalogEntry[] {
  const active: DeviceCatalogEntry[] = listDeviceGenerators().map((g) => ({
    id: g.id,
    name: g.name,
    category: g.category,
    description: g.description,
    status: g.status,
  }));
  return [...active, ...PLANNED_DEVICE_CATALOG];
}

// Register built-in generators
registerDeviceGenerator(new ElectromagnetGenerator());
registerDeviceGenerator(new BldcMotorGenerator());
