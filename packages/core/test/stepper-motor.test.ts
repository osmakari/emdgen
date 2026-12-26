import { describe, expect, it } from 'vitest';
import {
  EmdgenSession,
  StepperMotorGenerator,
  WNR1_MACHINE,
  exportPartsToBinaryStl,
} from '../src/index.js';

describe('@emdgen/core StepperMotorGenerator & WNR1 2-Phase Needle Winding', () => {
  it('generates a magnet-free 8P/6R VR outrunner stepper (15 deg/step) with toothed rotor STL, DXF, and WNR1 G-code', () => {
    const gen = new StepperMotorGenerator();
    const res = gen.generate(undefined, WNR1_MACHINE);

    expect(res.deviceType).toBe('stepper_motor');
    expect(res.machineId).toBe('wnr1');
    expect(res.summary.stepAngleDeg).toBeCloseTo(15, 2);
    expect(res.summary.stepsPerRev).toBe(24);
    expect(res.summary.windingNotation).toBe('ABabABab');
    expect(res.summary.holdingTorqueNm).toBeGreaterThan(0);
    expect(res.summary.phaseInductanceMh).toBeGreaterThan(0);

    // 3D assembly contains stator, end-caps, 2 phase coils (A, B), and toothed rotor
    expect(res.assembly.parts.some((p) => p.role === 'stator')).toBe(true);
    expect(res.assembly.parts.some((p) => p.role === 'bobbin')).toBe(true);
    expect(res.assembly.parts.filter((p) => p.role === 'winding').length).toBe(2);
    expect(res.assembly.parts.filter((p) => p.role === 'rotor').length).toBe(1);

    // Rotor binary STL validity
    const rotorParts = res.assembly.parts.filter((p) => p.role === 'rotor');
    const stl = exportPartsToBinaryStl(rotorParts);
    const triCount = new DataView(stl.buffer).getUint32(80, true);
    expect(triCount).toBeGreaterThan(100);
    expect(stl.byteLength).toBe(84 + triCount * 50);

    // Combined Stator + Rotor 2D DXF & SVG
    expect(res.cad2D?.dxfContent).toContain('POLYLINE');
    expect(res.cad2D?.svgContent).toContain('<svg');
    expect(res.motorDiagram?.rotorContoursMm?.length).toBe(2);

    // WNR1 2-phase needle G-code (Phase A -> pause -> Phase B)
    expect(res.gcode.code).toContain('PHASE A');
    expect(res.gcode.code).toContain('PHASE B');
    expect(res.gcode.code).toContain('@EMDGEN_PAUSE');
    expect(res.gcode.code).toContain('M115');
    expect(res.gcode.code).toContain('M84');
  });

  it('generates a classic NEMA-17 1.8 deg (200 steps/rev) Hybrid PM bipolar stepper', () => {
    const gen = new StepperMotorGenerator();
    const preset = gen.presets.find((p) => p.id === 'hybrid-inrunner-nema17-42mm')!;
    const res = gen.generate(preset.params, WNR1_MACHINE);

    expect(res.summary.stepAngleDeg).toBeCloseTo(1.8, 2);
    expect(res.summary.stepsPerRev).toBe(200);
    expect(res.summary.holdingTorqueNm).toBeGreaterThan(0.05);
    expect(res.summary.maxPullOutRpm).toBeGreaterThan(100);
  });

  it('supports MCP generate_device, rotor_stl export, and enforces WNR1 limits & Generic CNC lockout', () => {
    const session = new EmdgenSession('electromagnet');
    const created = session.executeTool('generate_device', {
      deviceType: 'stepper_motor',
      presetId: 'hybrid-outrunner-8p18r-52mm',
      params: { statorOdMm: 120 }, // exceeds WNR1 65mm -> clamps!
    }) as { deviceType: string; params: { statorOdMm: number }; summary: { stepAngleDeg: number } };

    expect(created.deviceType).toBe('stepper_motor');
    expect(created.params.statorOdMm).toBeLessThanOrEqual(65);
    expect(created.summary.stepAngleDeg).toBeCloseTo(5.0, 2);

    const rotorStl = session.executeTool('export_artifact', { format: 'rotor_stl' }) as {
      byteLength: number;
    };
    expect(rotorStl.byteLength).toBeGreaterThan(1000);

    // Bobbin-only Generic CNC automatically switches away from stepper_motor
    const fallback = session.executeTool('select_winder_machine', {
      machineId: 'generic_cnc',
    }) as { machineId: string; deviceType: string };
    expect(fallback.machineId).toBe('generic_cnc');
    expect(fallback.deviceType).toBe('electromagnet');
  });
});
