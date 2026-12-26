import { exportPartsToBinaryStl, exportPartsToObj } from '../cad/mesh.js';
import { getDeviceGenerator, listDeviceCatalog } from '../devices/registry.js';
import {
  DEFAULT_MACHINE_ID,
  applyMachineConstraintsToParameters,
  getWinderMachine,
  listWinderMachines,
} from '../machines/registry.js';
import type { DeviceGenerationResult } from '../schema/device.js';
import type { WinderMachineSpec } from '../schema/machine.js';

export interface EmdgenStateSnapshot {
  deviceType: string;
  machineId: string;
  params: Record<string, unknown>;
  updatedAt: string;
  revision: number;
}

export interface AgentToolDescriptor {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

/**
 * Canonical tool catalog shared between the Node MCP Server (@emdgen/mcp)
 * and the Browser WebMCP integration (@emdgen/web).
 */
export const EMDGEN_AGENT_TOOLS: AgentToolDescriptor[] = [
  {
    name: 'list_winder_machines',
    description:
      'List all available physical winder machine profiles (e.g. "wnr1", "generic_cnc", "design_only"), including their build envelope limits, wire gauge range, max RPM, supported device types, and serial protocol.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'select_winder_machine',
    description:
      'Switch the active winder machine (e.g. "wnr1", "generic_cnc", "design_only"). Automatically enforces the selected machine physical limits and switches G-code dialect. Immediately syncs to any connected UI.',
    inputSchema: {
      type: 'object',
      properties: {
        machineId: {
          type: 'string',
          description: 'Winder machine ID ("wnr1", "generic_cnc", or "design_only").',
        },
      },
      required: ['machineId'],
    },
  },
  {
    name: 'list_device_types',
    description:
      'List all available and planned electromagnetic device generators in emdgen, annotated with compatibility for the currently selected winder machine.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'get_device_schema',
    description:
      'Get the parameter schema, machine-constrained valid ranges, units, and built-in presets for a specific electromagnetic device generator.',
    inputSchema: {
      type: 'object',
      properties: {
        deviceType: {
          type: 'string',
          description: 'Generator ID, e.g. "electromagnet".',
          default: 'electromagnet',
        },
      },
    },
  },
  {
    name: 'get_current_design',
    description:
      'Inspect the currently active electromagnetic device design, active winder machine limits, electrical/magnetic/thermal summary metrics, and engineering warnings.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'generate_device',
    description:
      'Create or replace the current electromagnetic device design using a device type, optional winder machineId, optional preset ID, and/or parameter overrides. Immediately syncs to any connected UI.',
    inputSchema: {
      type: 'object',
      properties: {
        deviceType: {
          type: 'string',
          description: 'Generator ID ("electromagnet", "bldc_motor", or "stepper_motor").',
          default: 'electromagnet',
        },
        machineId: {
          type: 'string',
          description: 'Optional winder machine ID to target (e.g. "wnr1", "generic_cnc", "design_only").',
        },
        presetId: {
          type: 'string',
          description: 'Optional preset ID (e.g. "holding-12v", "outrunner-12n14p-42mm", "vr-outrunner-8p6r-44mm", "hybrid-inrunner-nema17-42mm").',
        },
        params: {
          type: 'object',
          description: 'Parameter overrides (e.g. stepperType, statorPoles, rotorTeeth, slots, poles, statorOdMm, wireAwg, supplyVoltageV).',
        },
      },
    },
  },
  {
    name: 'update_parameters',
    description:
      'Patch one or more parameters on the currently active device design (clamped to the active winder machine limits) and recompute CAD, winding, magnetic field, and G-code. Immediately syncs to any connected UI.',
    inputSchema: {
      type: 'object',
      properties: {
        params: {
          type: 'object',
          description: 'Key-value map of parameters to update.',
        },
      },
      required: ['params'],
    },
  },
  {
    name: 'get_winding_gcode',
    description:
      'Retrieve the generated winder G-code program (in the active machine protocol dialect, e.g. WNR1 ESP32) and layer-by-layer winding table for the current design.',
    inputSchema: {
      type: 'object',
      properties: {
        includeFullCode: {
          type: 'boolean',
          description: 'Whether to include the complete G-code text (default true).',
          default: true,
        },
      },
    },
  },
  {
    name: 'export_artifact',
    description:
      'Export the current device as 3D CAD (bobbin_stl, core_stl, stator_stl, insulator_stl, rotor_stl, assembly_stl, obj), 2D laminations (dxf, svg), FEA simulation (femm), winder G-code (gcode), or JSON spec (json).',
    inputSchema: {
      type: 'object',
      properties: {
        format: {
          type: 'string',
          enum: [
            'bobbin_stl',
            'core_stl',
            'stator_stl',
            'insulator_stl',
            'rotor_stl',
            'assembly_stl',
            'obj',
            'dxf',
            'svg',
            'femm',
            'gcode',
            'json',
          ],
          description: 'Export artifact format.',
        },
      },
      required: ['format'],
    },
  },
];

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * Stateful design session that executes canonical agent tools and emits snapshots on change.
 * Shared across the MCP server and the browser WebMCP adapter.
 */
export class EmdgenSession {
  private deviceType: string;
  private machine: WinderMachineSpec;
  private params: Record<string, unknown>;
  private result: DeviceGenerationResult;
  private revision = 1;
  private listeners = new Set<(snapshot: EmdgenStateSnapshot, result: DeviceGenerationResult) => void>();

  constructor(
    initialDeviceType = 'electromagnet',
    initialParams?: Record<string, unknown>,
    initialMachineId = DEFAULT_MACHINE_ID
  ) {
    const gen = getDeviceGenerator(initialDeviceType);
    if (!gen) {
      throw new Error(`Unknown device generator "${initialDeviceType}"`);
    }
    const mach = getWinderMachine(initialMachineId) ?? getWinderMachine(DEFAULT_MACHINE_ID)!;
    this.deviceType = gen.id;
    this.machine = mach;
    this.params = gen.validateAndNormalize(initialParams ?? gen.getDefaultParams(mach), mach);
    this.result = gen.generate(this.params, mach);
  }

  subscribe(listener: (snapshot: EmdgenStateSnapshot, result: DeviceGenerationResult) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  getMachine(): WinderMachineSpec {
    return this.machine;
  }

  getSnapshot(): EmdgenStateSnapshot {
    return {
      deviceType: this.deviceType,
      machineId: this.machine.id,
      params: { ...this.params },
      updatedAt: new Date().toISOString(),
      revision: this.revision,
    };
  }

  getResult(): DeviceGenerationResult {
    return this.result;
  }

  applySnapshot(
    deviceType: string,
    params: Record<string, unknown>,
    revision?: number,
    machineId?: string
  ): DeviceGenerationResult {
    const gen = getDeviceGenerator(deviceType);
    if (!gen) {
      throw new Error(`Unknown device generator "${deviceType}"`);
    }
    const nextMachine = machineId ? getWinderMachine(machineId) ?? this.machine : this.machine;
    if (!nextMachine.supportedDeviceTypes.includes(gen.id)) {
      throw new Error(
        `Winder machine "${nextMachine.shortName}" does not support device type "${gen.id}".`
      );
    }

    const machineChanged = nextMachine.id !== this.machine.id;
    this.deviceType = gen.id;
    this.machine = nextMachine;

    const effectiveParams = { ...params };
    // When switching machines, adapt spindleRpm cleanly to the new machine's safe default if out of range or switching up/down
    if (machineChanged) {
      const currentRpm = Number(effectiveParams.spindleRpm);
      if (
        !Number.isFinite(currentRpm) ||
        currentRpm > nextMachine.limits.maxSpindleRpm ||
        currentRpm < nextMachine.limits.minSpindleRpm
      ) {
        effectiveParams.spindleRpm = nextMachine.defaultProfile.spindleRpm;
      }
    }

    this.params = gen.validateAndNormalize(effectiveParams, nextMachine);
    this.result = gen.generate(this.params, nextMachine);
    this.revision = revision !== undefined ? Math.max(this.revision + 1, revision) : this.revision + 1;
    const snap = this.getSnapshot();
    for (const l of this.listeners) {
      l(snap, this.result);
    }
    return this.result;
  }

  selectMachine(machineId: string): DeviceGenerationResult {
    const nextMachine = getWinderMachine(machineId);
    if (!nextMachine) {
      throw new Error(
        `Unknown winder machine "${machineId}". Available: ${listWinderMachines().map((m) => m.id).join(', ')}`
      );
    }
    const targetDevice = nextMachine.supportedDeviceTypes.includes(this.deviceType)
      ? this.deviceType
      : nextMachine.supportedDeviceTypes[0] ?? 'electromagnet';

    return this.applySnapshot(
      targetDevice,
      {
        ...this.params,
        spindleRpm: nextMachine.defaultProfile.spindleRpm,
      },
      undefined,
      nextMachine.id
    );
  }

  executeTool(name: string, args: Record<string, unknown> = {}): Record<string, unknown> {
    switch (name) {
      case 'list_winder_machines': {
        return {
          activeMachineId: this.machine.id,
          machines: listWinderMachines().map((m) => ({
            id: m.id,
            name: m.name,
            shortName: m.shortName,
            controller: m.controller,
            protocol: m.protocol,
            axesSummary: m.axesSummary,
            supportedDeviceTypes: m.supportedDeviceTypes,
            supportedWindingModes: m.supportedWindingModes,
            limits: m.limits,
          })),
        };
      }

      case 'select_winder_machine': {
        const machineId = String(args.machineId ?? '');
        const res = this.selectMachine(machineId);
        return {
          revision: this.revision,
          machineId: res.machineId,
          machineName: res.machine.name,
          limits: res.machine.limits,
          deviceType: res.deviceType,
          displayName: res.displayName,
          params: res.params,
          summary: res.summary,
          warnings: res.warnings,
        };
      }

      case 'list_device_types': {
        return {
          activeMachineId: this.machine.id,
          activeDeviceType: this.deviceType,
          devices: listDeviceCatalog().map((d) => ({
            ...d,
            supportedByActiveMachine: this.machine.supportedDeviceTypes.includes(d.id),
          })),
        };
      }

      case 'get_device_schema': {
        const typeId = typeof args.deviceType === 'string' ? args.deviceType : this.deviceType;
        const gen = getDeviceGenerator(typeId);
        if (!gen) {
          throw new Error(`Device generator "${typeId}" is not implemented yet.`);
        }
        return {
          id: gen.id,
          name: gen.name,
          category: gen.category,
          description: gen.description,
          activeMachine: {
            id: this.machine.id,
            name: this.machine.name,
            limits: this.machine.limits,
          },
          parameters: applyMachineConstraintsToParameters(gen.parameters, this.machine),
          presets: gen.presets.map((p) => ({
            id: p.id,
            name: p.name,
            description: p.description,
            params: p.params,
          })),
        };
      }

      case 'get_current_design': {
        return {
          revision: this.revision,
          machineId: this.machine.id,
          machineName: this.machine.name,
          machineProtocol: this.machine.protocol,
          machineLimits: this.machine.limits,
          deviceType: this.deviceType,
          displayName: this.result.displayName,
          params: this.result.params,
          summary: this.result.summary,
          warnings: this.result.warnings,
          parts: this.result.assembly.parts.map((p) => ({
            id: p.id,
            name: p.name,
            role: p.role,
            printable: Boolean(p.printable),
            triangles: Math.floor(p.indices.length / 3),
          })),
        };
      }

      case 'generate_device': {
        const typeId = typeof args.deviceType === 'string' ? args.deviceType : 'electromagnet';
        const gen = getDeviceGenerator(typeId);
        if (!gen) {
          throw new Error(`Device generator "${typeId}" is not implemented yet.`);
        }
        const targetMachineId = typeof args.machineId === 'string' ? args.machineId : this.machine.id;
        const targetMachine = getWinderMachine(targetMachineId);
        if (!targetMachine) {
          throw new Error(`Unknown winder machine "${targetMachineId}".`);
        }

        let baseParams: Record<string, unknown> = gen.getDefaultParams(targetMachine);
        if (typeof args.presetId === 'string') {
          const preset = gen.presets.find((p) => p.id === args.presetId);
          if (!preset) {
            throw new Error(
              `Unknown preset "${args.presetId}". Available: ${gen.presets.map((p) => p.id).join(', ')}`
            );
          }
          baseParams = {
            ...preset.params,
            spindleRpm: targetMachine.defaultProfile.spindleRpm,
          };
        }
        const overrides =
          args.params && typeof args.params === 'object' ? (args.params as Record<string, unknown>) : {};
        const res = this.applySnapshot(typeId, { ...baseParams, ...overrides }, undefined, targetMachine.id);
        return {
          revision: this.revision,
          machineId: res.machineId,
          deviceType: res.deviceType,
          displayName: res.displayName,
          params: res.params,
          summary: res.summary,
          warnings: res.warnings,
        };
      }

      case 'update_parameters': {
        const patch =
          args.params && typeof args.params === 'object' ? (args.params as Record<string, unknown>) : {};
        const res = this.applySnapshot(this.deviceType, { ...this.params, ...patch });
        return {
          revision: this.revision,
          machineId: res.machineId,
          deviceType: res.deviceType,
          displayName: res.displayName,
          params: res.params,
          summary: res.summary,
          warnings: res.warnings,
        };
      }

      case 'get_winding_gcode': {
        const includeFullCode = args.includeFullCode !== false;
        return {
          machineId: this.machine.id,
          protocol: this.machine.protocol,
          profile: this.result.gcode.profile,
          totalSpindleTurns: this.result.gcode.totalSpindleTurns,
          estimatedDurationSec: Number(this.result.gcode.estimatedDurationSec.toFixed(1)),
          layers: this.result.winding.layers,
          lineCount: this.result.gcode.lines.length,
          ...(includeFullCode ? { code: this.result.gcode.code } : {}),
        };
      }

      case 'export_artifact': {
        const format = String(args.format ?? 'json');
        switch (format) {
          case 'bobbin_stl': {
            const bobbin = this.result.assembly.parts.filter((p) => p.role === 'bobbin');
            const bytes = exportPartsToBinaryStl(bobbin, `emdgen bobbin ${this.result.displayName}`);
            return {
              format,
              filename: `${this.deviceType}_bobbin.stl`,
              mimeType: 'model/stl',
              encoding: 'base64',
              byteLength: bytes.byteLength,
              data: bytesToBase64(bytes),
            };
          }
          case 'core_stl': {
            const core = this.result.assembly.parts.filter((p) => p.role === 'core');
            if (core.length === 0) {
              throw new Error('Current design uses an air core (no solid core mesh to export).');
            }
            const bytes = exportPartsToBinaryStl(core, `emdgen core ${this.result.displayName}`);
            return {
              format,
              filename: `${this.deviceType}_core.stl`,
              mimeType: 'model/stl',
              encoding: 'base64',
              byteLength: bytes.byteLength,
              data: bytesToBase64(bytes),
            };
          }
          case 'assembly_stl': {
            const bytes = exportPartsToBinaryStl(
              this.result.assembly.parts,
              `emdgen assembly ${this.result.displayName}`
            );
            return {
              format,
              filename: `${this.deviceType}_assembly.stl`,
              mimeType: 'model/stl',
              encoding: 'base64',
              byteLength: bytes.byteLength,
              data: bytesToBase64(bytes),
            };
          }
          case 'obj': {
            const obj = exportPartsToObj(this.result.assembly.parts);
            return {
              format,
              filename: `${this.deviceType}_assembly.obj`,
              mimeType: 'text/plain',
              encoding: 'utf-8',
              data: obj,
            };
          }
          case 'stator_stl': {
            const stator = this.result.assembly.parts.filter((p) => p.role === 'stator');
            if (stator.length === 0) {
              throw new Error('Current design does not contain a motor stator core mesh.');
            }
            const bytes = exportPartsToBinaryStl(stator, `emdgen stator ${this.result.displayName}`);
            return {
              format,
              filename: `${this.deviceType}_stator.stl`,
              mimeType: 'model/stl',
              encoding: 'base64',
              byteLength: bytes.byteLength,
              data: bytesToBase64(bytes),
            };
          }
          case 'insulator_stl': {
            const ins = this.result.assembly.parts.filter((p) => p.role === 'bobbin');
            if (ins.length === 0) {
              throw new Error('Current design does not contain printable bobbin/insulator parts.');
            }
            const bytes = exportPartsToBinaryStl(ins, `emdgen insulators ${this.result.displayName}`);
            return {
              format,
              filename: `${this.deviceType}_insulators.stl`,
              mimeType: 'model/stl',
              encoding: 'base64',
              byteLength: bytes.byteLength,
              data: bytesToBase64(bytes),
            };
          }
          case 'rotor_stl': {
            const rotor = this.result.assembly.parts.filter((p) => p.role === 'rotor');
            if (rotor.length === 0) {
              throw new Error('Current design does not contain a rotor mesh.');
            }
            const bytes = exportPartsToBinaryStl(rotor, `emdgen rotor ${this.result.displayName}`);
            return {
              format,
              filename: `${this.deviceType}_rotor.stl`,
              mimeType: 'model/stl',
              encoding: 'base64',
              byteLength: bytes.byteLength,
              data: bytesToBase64(bytes),
            };
          }
          case 'dxf': {
            if (!this.result.cad2D) {
              throw new Error('Current device does not generate a 2D DXF lamination profile.');
            }
            return {
              format,
              filename: this.result.cad2D.dxfFilename,
              mimeType: 'application/dxf',
              encoding: 'utf-8',
              data: this.result.cad2D.dxfContent,
            };
          }
          case 'svg': {
            if (!this.result.cad2D) {
              throw new Error('Current device does not generate a 2D SVG lamination profile.');
            }
            return {
              format,
              filename: this.result.cad2D.svgFilename,
              mimeType: 'image/svg+xml',
              encoding: 'utf-8',
              data: this.result.cad2D.svgContent,
            };
          }
          case 'femm': {
            if (!this.result.feaExport) {
              throw new Error('FEMM export is not available for this device type yet.');
            }
            return {
              format,
              filename: this.result.feaExport.filename,
              mimeType: 'text/plain',
              encoding: 'utf-8',
              notes: this.result.feaExport.notes,
              data: this.result.feaExport.content,
            };
          }
          case 'gcode': {
            return {
              format,
              filename: `${this.deviceType}_${this.machine.id}_winding.gcode`,
              mimeType: 'text/plain',
              encoding: 'utf-8',
              data: this.result.gcode.code,
            };
          }
          case 'json': {
            const spec = {
              deviceType: this.result.deviceType,
              machineId: this.result.machineId,
              displayName: this.result.displayName,
              params: this.result.params,
              summary: this.result.summary,
              winding: this.result.winding,
              warnings: this.result.warnings,
            };
            return {
              format,
              filename: `${this.deviceType}_spec.json`,
              mimeType: 'application/json',
              encoding: 'utf-8',
              data: JSON.stringify(spec, null, 2),
            };
          }
          default:
            throw new Error(`Unsupported export format "${format}"`);
        }
      }

      default:
        throw new Error(`Unknown emdgen tool "${name}"`);
    }
  }
}
