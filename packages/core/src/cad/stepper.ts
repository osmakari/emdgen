import type { StepperAnalysisResult, StepperGeometryInput } from '../physics/stepper.js';
import type { MeshPart, Vec3, WirePathSegment3D } from '../schema/geometry.js';
import type { WinderMachineSpec } from '../schema/machine.js';
import type { Cad2DExport } from '../schema/motor.js';
import type { GCodeProgram, ToolpathSegment } from '../schema/winding.js';
import {
  type Point2D,
  buildStatorCorePart,
  buildStatorEndInsulatorsPart,
  buildStatorLaminationContours,
  exportContoursToDxf,
} from './stator.js';

function createMotorInputShim(input: StepperGeometryInput) {
  return {
    topology: input.topology,
    slots: input.statorPoles,
    poles: input.rotorTeeth * 2,
    statorOdMm: input.statorOdMm,
    statorIdMm: input.statorIdMm,
    stackLengthMm: input.stackLengthMm,
    yokeThicknessMm: input.yokeThicknessMm,
    toothWidthMm: input.toothWidthMm,
    slotOpeningMm: input.slotOpeningMm,
    toothTipThicknessMm: input.toothTipThicknessMm,
    insulatorThicknessMm: input.insulatorThicknessMm,
    airGapMm: input.airGapMm,
    magnetThicknessMm: input.rotorToothDepthMm,
    rotorBackIronMm: input.rotorBackIronMm,
    magnetGrade: input.magnetGrade,
    wireAwg: input.wireAwg,
    windingMode: input.windingMode,
    turnsPerTooth: input.turnsPerTooth,
    slotFillLimit: input.slotFillLimit,
    termination: 'bipolar_2phase' as const,
    supplyVoltageV: input.supplyVoltageV,
    ambientTempC: input.ambientTempC,
    needleOdMm: input.needleOdMm,
    plungeClearanceMm: input.plungeClearanceMm,
    spindleRpm: input.spindleRpm,
    pauseBetweenPhases: input.pauseBetweenPhases,
  };
}

/**
 * Builds the 2D closed toothed rotor lamination contours (mm) for a Hybrid or VR stepper:
 *  - Inrunner: geared outer perimeter (Zr teeth) + circular shaft bore
 *  - Outrunner: circular outer rotor cup + geared inner perimeter (Zr inward teeth)
 */
export function buildStepperRotorContours(input: StepperGeometryInput): Point2D[][] {
  const Zr = Math.max(4, Math.round(input.rotorTeeth));
  const pitch = (2 * Math.PI) / Zr;
  const halfToothArc = pitch * 0.24; // ~48% tooth duty ratio

  const circleRing = (r: number, segs = 64): Point2D[] => {
    const pts: Point2D[] = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      pts.push({ x: r * Math.cos(a), y: r * Math.sin(a) });
    }
    return pts;
  };

  if (input.topology === 'inrunner') {
    const rTip = Math.max(3.0, input.statorIdMm / 2 - input.airGapMm);
    const rRoot = Math.max(2.0, rTip - input.rotorToothDepthMm);
    const rShaft = Math.max(1.5, Math.min(rRoot - 1.2, 2.5));

    const toothed: Point2D[] = [];
    for (let k = 0; k < Zr; k++) {
      const c = k * pitch;
      const aRoot0 = c - pitch / 2;
      const aTip0 = c - halfToothArc;
      const aTip1 = c + halfToothArc;
      const aRoot1 = c + pitch / 2;

      toothed.push({ x: rRoot * Math.cos(aRoot0), y: rRoot * Math.sin(aRoot0) });
      toothed.push({ x: rRoot * Math.cos(aTip0 - pitch * 0.04), y: rRoot * Math.sin(aTip0 - pitch * 0.04) });
      toothed.push({ x: rTip * Math.cos(aTip0), y: rTip * Math.sin(aTip0) });
      toothed.push({ x: rTip * Math.cos(c), y: rTip * Math.sin(c) });
      toothed.push({ x: rTip * Math.cos(aTip1), y: rTip * Math.sin(aTip1) });
      toothed.push({ x: rRoot * Math.cos(aTip1 + pitch * 0.04), y: rRoot * Math.sin(aTip1 + pitch * 0.04) });
      toothed.push({ x: rRoot * Math.cos(aRoot1), y: rRoot * Math.sin(aRoot1) });
    }
    return [toothed, circleRing(rShaft, 48)];
  } else {
    // Outrunner: toothed outer rotor ring surrounding the stator
    const rTip = input.statorOdMm / 2 + input.airGapMm;
    const rRoot = rTip + input.rotorToothDepthMm;
    const rOuter = rRoot + input.rotorBackIronMm;

    const toothedInner: Point2D[] = [];
    for (let k = 0; k < Zr; k++) {
      const c = k * pitch;
      const aRoot0 = c - pitch / 2;
      const aTip0 = c - halfToothArc;
      const aTip1 = c + halfToothArc;
      const aRoot1 = c + pitch / 2;

      toothedInner.push({ x: rRoot * Math.cos(aRoot0), y: rRoot * Math.sin(aRoot0) });
      toothedInner.push({ x: rRoot * Math.cos(aTip0 - pitch * 0.04), y: rRoot * Math.sin(aTip0 - pitch * 0.04) });
      toothedInner.push({ x: rTip * Math.cos(aTip0), y: rTip * Math.sin(aTip0) });
      toothedInner.push({ x: rTip * Math.cos(c), y: rTip * Math.sin(c) });
      toothedInner.push({ x: rTip * Math.cos(aTip1), y: rTip * Math.sin(aTip1) });
      toothedInner.push({ x: rRoot * Math.cos(aTip1 + pitch * 0.04), y: rRoot * Math.sin(aTip1 + pitch * 0.04) });
      toothedInner.push({ x: rRoot * Math.cos(aRoot1), y: rRoot * Math.sin(aRoot1) });
    }
    return [circleRing(rOuter, 72), toothedInner];
  }
}

/**
 * Builds watertight 3D extruded toothed rotor mesh for STL export and Three.js rendering.
 */
export function buildStepperRotorPart(input: StepperGeometryInput): MeshPart {
  const Zr = Math.max(4, Math.round(input.rotorTeeth));
  const pitch = (2 * Math.PI) / Zr;
  const halfToothArc = pitch * 0.24;
  const halfZ = input.stackLengthMm / 2;

  const positions: number[] = [];
  const indices: number[] = [];

  const addV = (x: number, y: number, z: number) => {
    const id = positions.length / 3;
    positions.push(x, y, z);
    return id;
  };

  const appendArc = (rIn: number, rOut: number, a0: number, a1: number, segs: number) => {
    const isFull = Math.abs(a1 - a0 - Math.PI * 2) < 1e-5;
    const count = isFull ? segs : segs + 1;
    const bI: number[] = [], bO: number[] = [], tI: number[] = [], tO: number[] = [];
    for (let i = 0; i < count; i++) {
      const a = a0 + (a1 - a0) * (i / segs);
      const c = Math.cos(a), s = Math.sin(a);
      bI.push(addV(rIn * c, rIn * s, -halfZ));
      bO.push(addV(rOut * c, rOut * s, -halfZ));
      tI.push(addV(rIn * c, rIn * s, halfZ));
      tO.push(addV(rOut * c, rOut * s, halfZ));
    }
    for (let i = 0; i < segs; i++) {
      const nx = isFull ? (i + 1) % segs : i + 1;
      indices.push(tI[i], tO[i], tO[nx], tI[i], tO[nx], tI[nx]);
      indices.push(bI[i], bO[nx], bO[i], bI[i], bI[nx], bO[nx]);
      indices.push(bO[i], bO[nx], tO[nx], bO[i], tO[nx], tO[i]);
      indices.push(bI[i], tI[nx], bI[nx], bI[i], tI[i], tI[nx]);
    }
    if (!isFull) {
      const last = count - 1;
      indices.push(bI[0], bO[0], tO[0], bI[0], tO[0], tI[0]);
      indices.push(bI[last], tO[last], bO[last], bI[last], tI[last], tO[last]);
    }
  };

  if (input.topology === 'inrunner') {
    const rTip = Math.max(3.0, input.statorIdMm / 2 - input.airGapMm);
    const rRoot = Math.max(2.0, rTip - input.rotorToothDepthMm);
    const rShaft = Math.max(1.5, Math.min(rRoot - 1.2, 2.5));
    // Solid rotor hub ring
    appendArc(rShaft, rRoot + 0.1, 0, Math.PI * 2, 64);
    // Zr gear teeth protruding outward
    for (let k = 0; k < Zr; k++) {
      const c = k * pitch;
      appendArc(rRoot, rTip, c - halfToothArc, c + halfToothArc, 3);
    }
  } else {
    const rTip = input.statorOdMm / 2 + input.airGapMm;
    const rRoot = rTip + input.rotorToothDepthMm;
    const rOuter = rRoot + input.rotorBackIronMm;
    // Outer rotor cup ring
    appendArc(rRoot - 0.1, rOuter, 0, Math.PI * 2, 72);
    // Zr gear teeth protruding inward
    for (let k = 0; k < Zr; k++) {
      const c = k * pitch;
      appendArc(rTip, rRoot, c - halfToothArc, c + halfToothArc, 3);
    }
  }

  return {
    id: 'stepper_rotor',
    name: `Toothed Stepper Rotor (${Zr} teeth · ${input.stepperType === 'hybrid_pm' ? 'Hybrid PM' : 'VR Steel'})`,
    role: 'rotor',
    positions,
    indices,
    color: input.stepperType === 'hybrid_pm' ? '#6366f1' : '#94a3b8',
    metalness: 0.78,
    roughness: 0.34,
    opacity: 0.62,
    printable: true,
  };
}

/**
 * Builds 2 phase-colored coil MeshParts (Phase A orange, Phase B cyan) around the stepper stator poles.
 */
export function buildStepperCoilParts(
  input: StepperGeometryInput,
  analysis: StepperAnalysisResult
): MeshPart[] {
  const N = input.statorPoles;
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

  const pitch = (2 * Math.PI) / N;
  const halfTooth = input.toothWidthMm / 2;
  const rMid = (rSlotIn + rSlotOut) / 2;
  const maxHalfSlot = Math.max(0.6, rMid * Math.sin(pitch / 2) - halfTooth - 0.25);
  const coilThickness = Math.max(
    0.5,
    maxHalfSlot * Math.min(0.95, Math.max(0.35, analysis.slotFillFactor / 0.52))
  );

  const stackEnd = input.stackLengthMm / 2 + input.insulatorThicknessMm;
  const halfZ = stackEnd + coilThickness * 0.65;

  const rotPt = (x: number, y: number, ang: number) => ({
    x: x * Math.cos(ang) - y * Math.sin(ang),
    y: x * Math.sin(ang) + y * Math.cos(ang),
  });

  const phaseMeta: Record<'A' | 'B', { color: string; name: string }> = {
    A: { color: '#f97316', name: 'Phase A Windings (A+/A−)' },
    B: { color: '#38bdf8', name: 'Phase B Windings (B+/B−)' },
  };

  const parts: MeshPart[] = [];
  for (const phase of ['A', 'B'] as const) {
    const positions: number[] = [];
    const indices: number[] = [];
    const addV = (x: number, y: number, z: number) => {
      const id = positions.length / 3;
      positions.push(x, y, z);
      return id;
    };
    const appendBox = (poly: Point2D[], z0: number, z1: number) => {
      const n = poly.length;
      let cx = 0, cy = 0;
      for (const p of poly) { cx += p.x; cy += p.y; }
      cx /= n; cy /= n;
      const bc = addV(cx, cy, z0), tc = addV(cx, cy, z1);
      const br = poly.map((p) => addV(p.x, p.y, z0));
      const tr = poly.map((p) => addV(p.x, p.y, z1));
      for (let i = 0; i < n; i++) {
        const nx = (i + 1) % n;
        indices.push(tc, tr[i], tr[nx], bc, br[nx], br[i]);
        indices.push(br[i], br[nx], tr[nx], br[i], tr[nx], tr[i]);
      }
    };

    const teeth = analysis.scheme.teeth.filter((t) => t.phase === phase);
    for (const tooth of teeth) {
      const center = tooth.toothIndex * pitch;
      const wIn = halfTooth + 0.25;
      const wOut = wIn + coilThickness;
      appendBox(
        [rotPt(rSlotIn, wIn, center), rotPt(rSlotOut, wIn, center), rotPt(rSlotOut, wOut, center), rotPt(rSlotIn, wOut, center)],
        -stackEnd, stackEnd
      );
      appendBox(
        [rotPt(rSlotIn, -wOut, center), rotPt(rSlotOut, -wOut, center), rotPt(rSlotOut, -wIn, center), rotPt(rSlotIn, -wIn, center)],
        -stackEnd, stackEnd
      );
      const endSpan = [
        rotPt(rSlotIn, -wOut, center), rotPt(rSlotOut, -wOut, center),
        rotPt(rSlotOut, wOut, center), rotPt(rSlotIn, wOut, center),
      ];
      appendBox(endSpan, stackEnd, halfZ);
      appendBox(endSpan, -halfZ, -stackEnd);
    }

    parts.push({
      id: `stepper_phase_${phase.toLowerCase()}`,
      name: phaseMeta[phase].name,
      role: 'winding',
      positions,
      indices,
      color: phaseMeta[phase].color,
      metalness: 0.72,
      roughness: 0.34,
      opacity: 0.92,
      printable: false,
    });
  }
  return parts;
}

export function buildStepperStatorAndInsulators(input: StepperGeometryInput) {
  const shim = createMotorInputShim(input);
  const statorContours = buildStatorLaminationContours(shim);
  const rotorContours = buildStepperRotorContours(input);
  const statorCore = buildStatorCorePart(shim);
  const endCaps = buildStatorEndInsulatorsPart(shim);
  return { statorContours, rotorContours, statorCore, endCaps };
}

/**
 * Exports BOTH stator and toothed rotor laminations into a single laser-cuttable DXF + SVG pair.
 */
export function buildStepperCad2D(
  input: StepperGeometryInput,
  statorContours: Point2D[][],
  rotorContours: Point2D[][]
): Cad2DExport {
  const baseName = `stepper_${input.stepperType}_${input.statorPoles}P${input.rotorTeeth}R_${Math.round(input.statorOdMm)}mm`;
  const allContours = [...statorContours, ...rotorContours];
  const dxfContent = exportContoursToDxf(allContours);

  const maxR =
    input.topology === 'outrunner'
      ? input.statorOdMm / 2 + input.airGapMm + input.rotorToothDepthMm + input.rotorBackIronMm + 4
      : input.statorOdMm / 2 + 4;
  const size = maxR * 2;

  const toPath = (rings: Point2D[][]) =>
    rings
      .filter((r) => r.length >= 3)
      .map((ring) => ring.map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt.x.toFixed(3)},${(-pt.y).toFixed(3)}`).join(' ') + ' Z')
      .join(' ');

  const svgContent = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${size.toFixed(2)}mm" height="${size.toFixed(2)}mm" viewBox="${(-maxR).toFixed(2)} ${(-maxR).toFixed(2)} ${size.toFixed(2)} ${size.toFixed(2)}">
  <title>emdgen ${baseName}</title>
  <path d="${toPath(statorContours)}" fill="#cbd5e1" fill-rule="evenodd" stroke="#0f172a" stroke-width="0.15" />
  <path d="${toPath(rotorContours)}" fill="#94a3b8" fill-rule="evenodd" stroke="#1e293b" stroke-width="0.15" />
</svg>
`;
  return {
    dxfFilename: `${baseName}.dxf`,
    dxfContent,
    svgFilename: `${baseName}.svg`,
    svgContent,
  };
}

export function buildStepperNeedleWirePath(
  input: StepperGeometryInput,
  analysis: StepperAnalysisResult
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
  const pitch = (2 * Math.PI) / input.statorPoles;
  const halfZ = input.stackLengthMm / 2 + input.insulatorThicknessMm + 1.8;

  const segments: WirePathSegment3D[] = [];
  let segIdx = 0;

  for (const phase of ['A', 'B'] as const) {
    const teeth = analysis.scheme.teeth.filter((t) => t.phase === phase);
    for (const tooth of teeth) {
      const center = tooth.toothIndex * pitch;
      const entryAng = tooth.direction > 0 ? center - pitch * 0.42 : center + pitch * 0.42;
      const returnAng = tooth.direction > 0 ? center + pitch * 0.42 : center - pitch * 0.42;
      const visualLoops = Math.min(tooth.turns, 6);
      const pts: Vec3[] = [];
      for (let i = 0; i < visualLoops; i++) {
        const frac = visualLoops > 1 ? i / (visualLoops - 1) : 0.5;
        const r = rSlotIn + (rSlotOut - rSlotIn) * (0.15 + 0.7 * frac);
        const zExt = halfZ + frac * 1.2;
        pts.push({ x: r * Math.cos(entryAng), y: r * Math.sin(entryAng), z: -zExt });
        pts.push({ x: r * Math.cos(entryAng), y: r * Math.sin(entryAng), z: zExt });
        pts.push({ x: r * Math.cos(center), y: r * Math.sin(center), z: zExt + 0.8 });
        pts.push({ x: r * Math.cos(returnAng), y: r * Math.sin(returnAng), z: zExt });
        pts.push({ x: r * Math.cos(returnAng), y: r * Math.sin(returnAng), z: -zExt });
        pts.push({ x: r * Math.cos(center), y: r * Math.sin(center), z: -zExt - 0.8 });
        pts.push({ x: r * Math.cos(entryAng), y: r * Math.sin(entryAng), z: -zExt });
      }
      segments.push({ layer: segIdx++, points: pts });
    }
  }
  return segments;
}

/**
 * Generates WNR1 ESP32 2-phase needle-winding G-code (Phase A -> optional pause -> Phase B).
 */
export function generateStepperNeedleGCode(
  input: StepperGeometryInput,
  analysis: StepperAnalysisResult,
  machine: WinderMachineSpec
): GCodeProgram {
  const isWnr1 = machine.protocol === 'wnr1';
  const profile = {
    ...machine.defaultProfile,
    spindleRpm: Math.min(input.spindleRpm, machine.limits.maxSpindleRpm),
    traverseFeedMmMin: Math.min(
      machine.defaultProfile.traverseFeedMmMin ?? machine.limits.maxTraverseFeedMmMin,
      machine.limits.maxTraverseFeedMmMin
    ),
    pauseBetweenLayers: input.pauseBetweenPhases,
  };

  const rpm = Math.max(0.5, profile.spindleRpm);
  const feed = Math.max(1, profile.traverseFeedMmMin ?? 18);
  const dwellMs = profile.endTurnDwellMs ?? 100;
  const plungeMm = analysis.plungeStrokeMm;
  const pitchDeg = analysis.scheme.toothPitchDeg;

  const fmt = (n: number, d = 2) => Number(n.toFixed(d)).toString();

  const lines: string[] = [
    '; ==========================================================',
    `; emdgen 2-Phase Stepper Needle-Winding Program (${isWnr1 ? 'WNR1 ESP32 fw 1.0.0' : 'Generic G-Code'})`,
    `; Stepper Type    : ${input.stepperType === 'hybrid_pm' ? 'Hybrid PM' : 'Variable Reluctance'} (${input.topology.toUpperCase()})`,
    `; Geometry        : ${input.statorPoles} Stator Poles / ${input.rotorTeeth} Rotor Teeth (${analysis.stepAngleDeg.toFixed(2)} deg/step, ${analysis.stepsPerRev} steps/rev)`,
    `; Winding Scheme  : ${analysis.scheme.notation} (2-phase bipolar: A+/A-, B+/B-)`,
    `; Wire Gauge      : AWG ${input.wireAwg} (${analysis.turnsPerTooth} turns/pole, ${analysis.winding.totalTurns} total turns)`,
    `; Needle Plunge X : 0.0 -> ${fmt(plungeMm)} mm | Pole Pitch A: ${fmt(pitchDeg)} deg`,
    `; Wire Length     : ${analysis.totalWireLengthM.toFixed(2)} m total (${analysis.wireLengthPerPhaseM.toFixed(2)} m/phase)`,
    '; ==========================================================',
    '',
  ];

  if (isWnr1) {
    lines.push('M115 ; Query WNR1 firmware info');
    if (profile.leadscrewPitchMm) {
      lines.push(`M93 P${fmt(profile.leadscrewPitchMm, 2)} ; Calibrate X leadscrew pitch`);
    }
    lines.push('M17 ; Energize 28BYJ-48 steppers');
    lines.push('G90 ; Absolute positioning (A=deg, X=mm)');
    lines.push('G92 A0 X0 ; Park needle in front of Slot 0, A=0 aligned to Pole 1 entry');
  } else {
    lines.push('G21');
    lines.push('G90');
    lines.push('G92 A0 X0');
  }

  const segments: ToolpathSegment[] = [];
  let durationSec = 0;
  let totalTurnsCount = 0;
  let currentADeg = 0;
  const degPerSec = rpm * 6;
  const mmPerSec = feed / 60;

  const phases: Array<'A' | 'B'> = ['A', 'B'];
  for (let pIdx = 0; pIdx < phases.length; pIdx++) {
    const phase = phases[pIdx];
    const phaseTeeth = analysis.scheme.teeth.filter((t) => t.phase === phase);

    lines.push('');
    lines.push(`; ==========================================================`);
    lines.push(`; PHASE ${phase} (${phase}+ -> ${phase}- | ${phaseTeeth.map((t) => `P${t.toothIndex + 1}:${t.label}`).join(', ')})`);
    lines.push(`; ==========================================================`);

    for (const tooth of phaseTeeth) {
      const entryAngleDeg = tooth.direction > 0 ? tooth.toothIndex * pitchDeg : (tooth.toothIndex + 1) * pitchDeg;
      const returnAngleDeg = tooth.direction > 0 ? (tooth.toothIndex + 1) * pitchDeg : tooth.toothIndex * pitchDeg;

      lines.push('');
      lines.push(`; --- Pole ${tooth.toothIndex + 1} (${tooth.label}, ${tooth.direction > 0 ? 'CW' : 'CCW'}, ${tooth.turns} turns) ---`);
      if (Math.abs(entryAngleDeg - currentADeg) > 1e-3) {
        lines.push(
          isWnr1
            ? `G1 A${fmt(entryAngleDeg)} S${fmt(rpm, 1)} ; Index to Pole ${tooth.toothIndex + 1}`
            : `G1 A${fmt(entryAngleDeg)} F${fmt(rpm * 360, 1)}`
        );
        durationSec += Math.abs(entryAngleDeg - currentADeg) / Math.max(0.1, degPerSec);
        currentADeg = entryAngleDeg;
      }

      const startTurn = totalTurnsCount;
      for (let turn = 1; turn <= tooth.turns; turn++) {
        lines.push(`G1 X${fmt(plungeMm)} F${fmt(feed, 1)}`);
        durationSec += plungeMm / Math.max(0.05, mmPerSec);
        if (dwellMs > 0) {
          lines.push(`G4 P${Math.round(dwellMs)}`);
          durationSec += dwellMs / 1000;
        }
        lines.push(
          isWnr1
            ? `G1 A${fmt(returnAngleDeg)} S${fmt(rpm, 1)}`
            : `G1 A${fmt(returnAngleDeg)} F${fmt(rpm * 360, 1)}`
        );
        durationSec += Math.abs(returnAngleDeg - entryAngleDeg) / Math.max(0.1, degPerSec);
        lines.push(`G1 X0 F${fmt(feed, 1)}`);
        durationSec += plungeMm / Math.max(0.05, mmPerSec);
        if (dwellMs > 0) {
          lines.push(`G4 P${Math.round(dwellMs)}`);
          durationSec += dwellMs / 1000;
        }
        lines.push(
          isWnr1
            ? `G1 A${fmt(entryAngleDeg)} S${fmt(rpm, 1)}`
            : `G1 A${fmt(entryAngleDeg)} F${fmt(rpm * 360, 1)}`
        );
        durationSec += Math.abs(entryAngleDeg - returnAngleDeg) / Math.max(0.1, degPerSec);
        totalTurnsCount++;
      }

      segments.push({
        layerIndex: tooth.toothIndex,
        direction: tooth.direction,
        startTurn,
        endTurn: totalTurnsCount,
        startTraverseMm: 0,
        endTraverseMm: plungeMm,
        radiusMm: input.statorOdMm / 2,
        spindleRpm: rpm,
        kind: 'wind',
      });
    }

    if (pIdx === 0 && input.pauseBetweenPhases) {
      lines.push('');
      if (isWnr1) {
        lines.push('M400 ; Wait for Phase A to finish');
        lines.push('; @EMDGEN_PAUSE Phase A (A+/A-) complete — cut/tie lead & start Phase B (B+/B-), then click Resume');
      } else {
        lines.push('M0 ; Phase A complete — start Phase B');
      }
    }
  }

  lines.push('');
  lines.push('; Winding complete — connect A+/A- to EMDRV (U,V) and B+/B- to EMDRV (W,X)');
  lines.push(isWnr1 ? 'G1 X0 A0 S10 F18' : 'G0 X0 A0');
  if (isWnr1) {
    lines.push('M400');
    lines.push('M84');
  } else {
    lines.push('M5');
    lines.push('M2');
  }

  return {
    profile,
    lines,
    code: lines.join('\n') + '\n',
    segments,
    estimatedDurationSec: durationSec,
    totalSpindleTurns: totalTurnsCount,
  };
}
