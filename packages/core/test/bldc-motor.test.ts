import { describe, expect, it } from 'vitest';
import {
  BldcMotorGenerator,
  EmdgenSession,
  WNR1_MACHINE,
  exportPartsToBinaryStl,
  solveConcentratedWindingScheme,
} from '../src/index.js';

describe('@emdgen/core BldcMotorGenerator & WNR1 Needle Winding', () => {
  it('solves classic 12N14P and 9N12P concentrated winding schemes with accurate winding factors', () => {
    const s12n14p = solveConcentratedWindingScheme(12, 14, 20);
    expect(s12n14p.balanced).toBe(true);
    expect(s12n14p.windingFactorKw).toBeCloseTo(0.933, 2);
    expect(s12n14p.coggingLcm).toBe(84);
    expect(s12n14p.teeth.length).toBe(12);

    const s9n12p = solveConcentratedWindingScheme(9, 12, 18);
    expect(s9n12p.balanced).toBe(true);
    expect(s9n12p.windingFactorKw).toBeCloseTo(0.866, 2);
    expect(s9n12p.coggingLcm).toBe(36);
    expect(s9n12p.notation.length).toBe(9);

    const s9n8p = solveConcentratedWindingScheme(9, 8, 18);
    expect(s9n8p.balanced).toBe(true);
    expect(s9n8p.windingFactorKw).toBeCloseTo(0.945, 2);
  });

  it('generates a complete 42mm 12N14P outrunner stator with STL, DXF, SVG, Kv/Kt, and WNR1 needle G-code', () => {
    const gen = new BldcMotorGenerator();
    const res = gen.generate(undefined, WNR1_MACHINE);

    expect(res.deviceType).toBe('bldc_motor');
    expect(res.machineId).toBe('wnr1');
    expect(res.motorDiagram?.topology).toBe('outrunner');
    expect(res.motorDiagram?.needleFitsSlot).toBe(true);

    // Physics sanity checks
    expect(res.summary.kvRpmPerV).toBeGreaterThan(20);
    expect(res.summary.ktNmPerA).toBeGreaterThan(0.001);
    expect(res.summary.windingFactorKw).toBeCloseTo(0.933, 2);
    expect(res.summary.lineToLineResistanceOhm).toBeGreaterThan(0.05);

    // 3D assembly parts: stator, insulators, 3 phase coils, rotor bell + N/S magnets
    expect(res.assembly.parts.some((p) => p.role === 'stator')).toBe(true);
    expect(res.assembly.parts.some((p) => p.role === 'bobbin')).toBe(true);
    expect(res.assembly.parts.filter((p) => p.role === 'winding').length).toBe(3);
    expect(res.assembly.parts.filter((p) => p.role === 'rotor').length).toBe(3);

    // Stator STL binary validity
    const statorParts = res.assembly.parts.filter((p) => p.role === 'stator');
    const stl = exportPartsToBinaryStl(statorParts);
    const triCount = new DataView(stl.buffer).getUint32(80, true);
    expect(triCount).toBeGreaterThan(200);
    expect(stl.byteLength).toBe(84 + triCount * 50);

    // 2D DXF & SVG lamination exports
    expect(res.cad2D?.dxfContent).toContain('$INSUNITS');
    expect(res.cad2D?.dxfContent).toContain('STATOR_OUTER');
    expect(res.cad2D?.dxfContent).toContain('STATOR_INNER');
    expect(res.cad2D?.svgContent).toContain('<svg');
    expect(res.cad2D?.svgContent).toContain('fill-rule="evenodd"');

    // WNR1 Needle-Winding G-Code protocol check
    expect(res.gcode.code).toContain('M115');
    expect(res.gcode.code).toContain('M17');
    expect(res.gcode.code).toContain('G92 A0 X0');
    expect(res.gcode.code).toContain('G1 X28 F15'); // 16mm stack + 2*6mm plunge clearance = 28mm
    expect(res.gcode.code).toContain('S10');
    expect(res.gcode.code).toContain('@EMDGEN_PAUSE');
    expect(res.gcode.code).toContain('M400');
    expect(res.gcode.code).toContain('M84');
  });

  it('detects dispensing needle collision when slot opening is narrower than needle OD + clearance', () => {
    const gen = new BldcMotorGenerator();
    const res = gen.generate(
      {
        slotOpeningMm: 1.4,
        needleOdMm: 1.8,
      },
      WNR1_MACHINE
    );

    expect(res.motorDiagram?.needleFitsSlot).toBe(false);
    expect(res.warnings.some((w) => w.code === 'NEEDLE_SLOT_COLLISION')).toBe(true);
  });

  it('supports inrunner topology and enforces WNR1 max OD while locking motor out on bobbin-only Generic CNC', () => {
    const session = new EmdgenSession('electromagnet');
    const motorRes = session.executeTool('generate_device', {
      deviceType: 'bldc_motor',
      presetId: 'inrunner-9n6p-44mm',
      params: { statorOdMm: 120 }, // exceeds WNR1 65mm max OD -> must clamp!
    }) as { deviceType: string; params: { statorOdMm: number; topology: string } };

    expect(motorRes.deviceType).toBe('bldc_motor');
    expect(motorRes.params.topology).toBe('inrunner');
    expect(motorRes.params.statorOdMm).toBeLessThanOrEqual(65);

    // Export DXF, SVG, Stator STL, Insulator STL via MCP tool
    const dxf = session.executeTool('export_artifact', { format: 'dxf' }) as { data: string };
    expect(dxf.data).toContain('POLYLINE');
    const svg = session.executeTool('export_artifact', { format: 'svg' }) as { data: string };
    expect(svg.data).toContain('<svg');
    const statorStl = session.executeTool('export_artifact', { format: 'stator_stl' }) as {
      byteLength: number;
    };
    expect(statorStl.byteLength).toBeGreaterThan(1000);

    // Switching to bobbin-only Generic CNC automatically falls back to electromagnet!
    const switched = session.executeTool('select_winder_machine', {
      machineId: 'generic_cnc',
    }) as { machineId: string; deviceType: string };
    expect(switched.machineId).toBe('generic_cnc');
    expect(switched.deviceType).toBe('electromagnet');
  });
});
