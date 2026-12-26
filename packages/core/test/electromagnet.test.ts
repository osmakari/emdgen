import { describe, expect, it } from 'vitest';
import {
  ElectromagnetGenerator,
  EmdgenSession,
  GENERIC_CNC_WINDER,
  GCodeStreamer,
  MockWinderTransport,
  WNR1_MACHINE,
  applyMachineConstraintsToParameters,
  exportPartsToBinaryStl,
  exportPartsToObj,
  getWireSpecByAwg,
} from '../src/index.js';

describe('@emdgen/core ElectromagnetGenerator & WNR1 Machine Constraints', () => {
  it('computes accurate AWG 26 copper wire specifications', () => {
    const awg26 = getWireSpecByAwg(26);
    expect(awg26.bareDiameterMm).toBeCloseTo(0.4049, 3);
    expect(awg26.insulatedDiameterMm).toBeGreaterThan(awg26.bareDiameterMm);
    expect(awg26.ohmPerMeter20C).toBeGreaterThan(0.12);
    expect(awg26.ohmPerMeter20C).toBeLessThan(0.15);
  });

  it('generates a complete 12V holding electromagnet targeted at WNR1 with valid WNR1 ESP32 protocol', () => {
    const gen = new ElectromagnetGenerator();
    const res = gen.generate(undefined, WNR1_MACHINE);

    expect(res.deviceType).toBe('electromagnet');
    expect(res.machineId).toBe('wnr1');
    expect(res.winding.totalTurns).toBeGreaterThan(200);
    expect(res.winding.totalLayers).toBeGreaterThan(4);
    expect(res.winding.copperFillFactor).toBeGreaterThan(0.45);
    expect(res.winding.copperFillFactor).toBeLessThan(0.92);

    // Electrical & magnetic sanity checks
    expect(res.summary.resistanceOhm).toBeGreaterThan(1);
    expect(res.summary.currentA).toBeGreaterThan(0.1);
    expect(res.summary.holdingForceN).toBeGreaterThan(1);
    expect(res.summary.centerFieldMT).toBeGreaterThan(50);

    // 3D assembly contains core, bobbin, winding
    expect(res.assembly.parts.map((p) => p.role)).toEqual(['core', 'bobbin', 'winding']);
    for (const part of res.assembly.parts) {
      expect(part.positions.length).toBeGreaterThan(100);
      expect(part.indices.length % 3).toBe(0);
    }

    // Binary STL export header + exact byte length check
    const bobbin = res.assembly.parts.filter((p) => p.role === 'bobbin');
    const stl = exportPartsToBinaryStl(bobbin);
    const triCount = new DataView(stl.buffer).getUint32(80, true);
    expect(triCount).toBe(bobbin[0].indices.length / 3);
    expect(stl.byteLength).toBe(84 + triCount * 50);

    // OBJ export check
    const obj = exportPartsToObj(bobbin);
    expect(obj).toContain('o bobbin');
    expect(obj).toContain('v ');
    expect(obj).toContain('f ');

    // 2D axisymmetric B-field grid
    expect(res.field2D.rValuesMm.length).toBe(28);
    expect(res.field2D.zValuesMm.length).toBe(45);
    expect(res.field2D.maxBTesla).toBeGreaterThan(0);

    // FEMM 4.2 export
    expect(res.feaExport.content).toContain('[Format]      =  4.0');
    expect(res.feaExport.content).toContain('[ProblemType] =  axisymmetric');
    expect(res.feaExport.content).toContain('MainCoil');

    // WNR1 native ESP32 protocol check (A in degrees, S=RPM, F=mm/min, M17/M400/M84, no G21/M2)
    expect(res.gcode.code).toContain('M115');
    expect(res.gcode.code).toContain('M93 P1.5');
    expect(res.gcode.code).toContain('M17');
    expect(res.gcode.code).toContain('G90');
    expect(res.gcode.code).toContain('G1 A');
    expect(res.gcode.code).toContain('S10 F15');
    expect(res.gcode.code).toContain('M400');
    expect(res.gcode.code).toContain('M84');
    expect(res.gcode.code).not.toContain('G21');
    expect(res.gcode.totalSpindleTurns).toBeGreaterThan(res.winding.totalTurns);
  });

  it('enforces WNR1 physical limits (OD<=65mm, width<=64mm, AWG 20-40, RPM<=12)', () => {
    const gen = new ElectromagnetGenerator();
    const res = gen.generate(
      {
        flangeOuterDiameterMm: 140,
        windingLengthMm: 120,
        coreDiameterMm: 60,
        coreLengthMm: 150,
        wireAwg: 14,
        spindleRpm: 500,
        pauseBetweenLayers: true,
      },
      WNR1_MACHINE
    );

    expect(res.params.flangeOuterDiameterMm).toBeLessThanOrEqual(65);
    expect(res.params.windingLengthMm).toBeLessThanOrEqual(64);
    expect(res.params.coreDiameterMm).toBeLessThanOrEqual(48);
    expect(res.params.coreLengthMm).toBeLessThanOrEqual(80);
    expect(res.params.wireAwg).toBe(20);
    expect(res.params.spindleRpm).toBe(12);
    // WNR1 uses M400 + host pause marker instead of unsupported M0
    expect(res.gcode.code).toContain('@EMDGEN_PAUSE');
    expect(res.gcode.code).not.toMatch(/^M0\b/m);

    // Parameter schema constraints mark AWG 14 as disabled on WNR1
    const constrained = applyMachineConstraintsToParameters(gen.parameters, WNR1_MACHINE);
    const awgField = constrained.find((f) => f.key === 'wireAwg')!;
    const awg14 = awgField.options?.find((o) => o.value === 14);
    const awg26 = awgField.options?.find((o) => o.value === 26);
    expect(awg14?.disabled).toBe(true);
    expect(awg26?.disabled).toBe(false);
  });

  it('switches to generic CNC G-code dialect when GENERIC_CNC_WINDER is selected', () => {
    const gen = new ElectromagnetGenerator();
    const res = gen.generate(
      {
        flangeOuterDiameterMm: 110,
        windingLengthMm: 90,
        wireAwg: 16,
        spindleRpm: 300,
        pauseBetweenLayers: true,
      },
      GENERIC_CNC_WINDER
    );

    expect(res.machineId).toBe('generic_cnc');
    expect(res.params.flangeOuterDiameterMm).toBe(110);
    expect(res.params.wireAwg).toBe(16);
    expect(res.params.spindleRpm).toBe(300);
    expect(res.gcode.code).toContain('G21');
    expect(res.gcode.code).toContain('M0 ; Pause');
    expect(res.gcode.code).toContain('M2 ; Program end');
  });

  it('flags flange overflow when target turns exceed bobbin capacity', () => {
    const gen = new ElectromagnetGenerator();
    const res = gen.generate({
      windingMode: 'target_turns',
      targetTurns: 8000,
      wireAwg: 22,
      flangeOuterDiameterMm: 30,
      windingLengthMm: 20,
    });

    expect(res.warnings.some((w) => w.code === 'FLANGE_OVERFLOW')).toBe(true);
  });

  it('executes canonical MCP/WebMCP tools including machine selection via EmdgenSession', () => {
    const session = new EmdgenSession();

    const machinesRes = session.executeTool('list_winder_machines') as {
      activeMachineId: string;
      machines: Array<{ id: string }>;
    };
    expect(machinesRes.activeMachineId).toBe('wnr1');
    expect(machinesRes.machines.some((m) => m.id === 'wnr1')).toBe(true);

    // Switch to generic_cnc via MCP tool
    const switched = session.executeTool('select_winder_machine', {
      machineId: 'generic_cnc',
    }) as { machineId: string; params: { spindleRpm: number } };
    expect(switched.machineId).toBe('generic_cnc');
    expect(switched.params.spindleRpm).toBe(180);

    // Switch back to WNR1 and verify RPM clamps back to <=12
    const backToWnr1 = session.executeTool('select_winder_machine', {
      machineId: 'wnr1',
    }) as { machineId: string; params: { spindleRpm: number } };
    expect(backToWnr1.machineId).toBe('wnr1');
    expect(backToWnr1.params.spindleRpm).toBeLessThanOrEqual(12);

    const gcodeRes = session.executeTool('get_winding_gcode') as { protocol: string; code: string };
    expect(gcodeRes.protocol).toBe('wnr1');
    expect(gcodeRes.code).toContain('M400');

    const femmRes = session.executeTool('export_artifact', { format: 'femm' }) as { data: string };
    expect(femmRes.data).toContain('[ProblemType] =  axisymmetric');
  });

  it('streams WNR1 G-code through MockWinderTransport with real-time commands', async () => {
    const transport = new MockWinderTransport(1);
    await transport.connect();
    expect(await transport.sendRealtime('?')).toContain('status state=IDLE');

    const streamer = new GCodeStreamer();
    const progressEvents: number[] = [];

    await streamer.stream(
      transport,
      ['M115', 'M17', 'G90', '; comment only', 'G1 A3600 X10 S10 F15', 'M400', 'M84'],
      (s) => {
        progressEvents.push(s.currentLine);
      }
    );

    expect(progressEvents[progressEvents.length - 1]).toBe(6);
    await transport.disconnect();
  });
});
