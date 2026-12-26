import type { MotorAnalysisResult, MotorGeometryInput } from '../physics/motor.js';
import type { WinderMachineSpec } from '../schema/machine.js';
import type { GCodeProgram, ToolpathSegment } from '../schema/winding.js';

function fmt(n: number, decimals = 2): string {
  return Number(n.toFixed(decimals)).toString();
}

/**
 * Generates WNR1 ESP32 Needle-Winding G-Code (or generic equivalent) for a motor stator,
 * matching wnr1/firmware/PROTOCOL.md Example B:
 *   1. Plunge needle through Slot A: G1 X<plungeStroke> F<feed>
 *   2. Dwell to settle wire:         G4 P<dwellMs>
 *   3. Rotate across rear end-turn:  G1 A<a + dir*pitch> S<rpm>
 *   4. Retract needle through Slot B: G1 X0 F<feed>
 *   5. Dwell to settle wire:         G4 P<dwellMs>
 *   6. Rotate across front end-turn: G1 A<a> S<rpm>
 * Winds all teeth grouped by Phase A -> Phase B -> Phase C so each phase can be wound
 * continuously without cutting wire, with optional M400 + host pause between phases.
 */
export function generateMotorNeedleGCode(
  input: MotorGeometryInput,
  analysis: MotorAnalysisResult,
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

  const lines: string[] = [
    '; ==========================================================',
    `; emdgen Motor Stator Needle-Winding Program (${isWnr1 ? 'WNR1 ESP32 fw 1.0.0' : 'Generic G-Code'})`,
    `; Topology        : ${input.topology.toUpperCase()} ${input.slots}N${input.poles}P (${input.termination.toUpperCase()})`,
    `; Winding Scheme  : ${analysis.scheme.notation} (kw=${analysis.scheme.windingFactorKw.toFixed(3)})`,
    `; Wire Gauge      : AWG ${input.wireAwg} (${analysis.turnsPerTooth} turns/tooth, ${analysis.winding.totalTurns} total turns)`,
    `; Needle Plunge X : 0.0 -> ${fmt(plungeMm)} mm (stack ${fmt(input.stackLengthMm)} mm + 2x${fmt(input.plungeClearanceMm)} mm clearance)`,
    `; Tooth Pitch A   : ${fmt(pitchDeg, 3)} deg/slot`,
    `; Wire Length     : ${analysis.totalWireLengthM.toFixed(2)} m total (${analysis.wireLengthPerPhaseM.toFixed(2)} m/phase)`,
    '; ==========================================================',
    '',
  ];

  if (isWnr1) {
    lines.push('M115 ; Query WNR1 firmware info');
    if (profile.leadscrewPitchMm) {
      lines.push(`M93 P${fmt(profile.leadscrewPitchMm, 2)} ; Calibrate X leadscrew pitch (mm/rev)`);
    }
    lines.push('M17 ; Hold stator firmly');
    lines.push('G90 ; Absolute positioning (A=deg, X=mm)');
    lines.push('G92 A0 X0 ; Park needle in front of Slot 0, A=0 aligned to Slot 0');
  } else {
    lines.push('G21 ; Millimeters');
    lines.push('G90 ; Absolute positioning');
    lines.push('G92 A0 X0 ; Zero stator indexer and needle carriage');
  }

  const segments: ToolpathSegment[] = [];
  let durationSec = 0;
  let totalTurnsCount = 0;
  let currentADeg = 0;

  // Group teeth by phase A -> B -> C so each phase is wound continuously
  const phases: Array<'A' | 'B' | 'C'> = ['A', 'B', 'C'];
  const degPerSec = rpm * 6; // 1 RPM = 6 deg/s
  const mmPerSec = feed / 60;

  const moveATime = (deltaDeg: number) => Math.abs(deltaDeg) / Math.max(0.1, degPerSec);
  const moveXTime = (deltaMm: number) => Math.abs(deltaMm) / Math.max(0.05, mmPerSec);

  for (let pIdx = 0; pIdx < phases.length; pIdx++) {
    const phase = phases[pIdx];
    const phaseTeeth = analysis.scheme.teeth.filter((t) => t.phase === phase);

    lines.push('');
    lines.push(`; ==========================================================`);
    lines.push(`; PHASE ${phase} (${phaseTeeth.map((t) => `T${t.toothIndex + 1}:${t.label}`).join(', ')})`);
    lines.push(`; ==========================================================`);

    for (const tooth of phaseTeeth) {
      // Entry slot angle sits half a pitch before tooth center (Slot k = toothIndex * pitchDeg)
      const entryAngleDeg = tooth.direction > 0
        ? tooth.toothIndex * pitchDeg
        : (tooth.toothIndex + 1) * pitchDeg;
      const returnAngleDeg = tooth.direction > 0
        ? (tooth.toothIndex + 1) * pitchDeg
        : tooth.toothIndex * pitchDeg;

      lines.push('');
      lines.push(
        `; --- Tooth ${tooth.toothIndex + 1} (${tooth.label}, ${tooth.direction > 0 ? 'CW' : 'CCW'}, ${tooth.turns} turns) ---`
      );

      // Index stator to this tooth's entry slot
      if (Math.abs(entryAngleDeg - currentADeg) > 1e-3) {
        lines.push(
          isWnr1
            ? `G1 A${fmt(entryAngleDeg, 2)} S${fmt(rpm, 1)} ; Index to Tooth ${tooth.toothIndex + 1} entry slot`
            : `G1 A${fmt(entryAngleDeg, 2)} F${fmt(rpm * 360, 1)}`
        );
        durationSec += moveATime(entryAngleDeg - currentADeg);
        currentADeg = entryAngleDeg;
      }

      const startTurn = totalTurnsCount;
      for (let turn = 1; turn <= tooth.turns; turn++) {
        // 1. Plunge through entry slot
        lines.push(`G1 X${fmt(plungeMm)} F${fmt(feed, 1)}${turn === 1 ? ' ; Plunge through entry slot' : ''}`);
        durationSec += moveXTime(plungeMm);
        if (dwellMs > 0) {
          lines.push(`G4 P${Math.round(dwellMs)}`);
          durationSec += dwellMs / 1000;
        }
        // 2. Rotate across rear end-turn
        lines.push(
          isWnr1
            ? `G1 A${fmt(returnAngleDeg, 2)} S${fmt(rpm, 1)}${turn === 1 ? ' ; Rear end-turn' : ''}`
            : `G1 A${fmt(returnAngleDeg, 2)} F${fmt(rpm * 360, 1)}`
        );
        durationSec += moveATime(returnAngleDeg - entryAngleDeg);
        // 3. Retract through return slot
        lines.push(`G1 X0 F${fmt(feed, 1)}${turn === 1 ? ' ; Retract through return slot' : ''}`);
        durationSec += moveXTime(plungeMm);
        if (dwellMs > 0) {
          lines.push(`G4 P${Math.round(dwellMs)}`);
          durationSec += dwellMs / 1000;
        }
        // 4. Rotate across front end-turn back to entry slot
        lines.push(
          isWnr1
            ? `G1 A${fmt(entryAngleDeg, 2)} S${fmt(rpm, 1)}${turn === 1 ? ' ; Front end-turn' : ''}`
            : `G1 A${fmt(entryAngleDeg, 2)} F${fmt(rpm * 360, 1)}`
        );
        durationSec += moveATime(entryAngleDeg - returnAngleDeg);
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

    // Pause between phases so operator can leave a phase lead / star-point loop
    if (pIdx < phases.length - 1 && input.pauseBetweenPhases) {
      lines.push('');
      if (isWnr1) {
        lines.push(`M400 ; Wait for Phase ${phase} to finish`);
        lines.push(
          `; @EMDGEN_PAUSE Phase ${phase} complete (${input.termination.toUpperCase()} tap) — anchor phase lead & click Resume for Phase ${phases[pIdx + 1]}`
        );
      } else {
        lines.push(`M0 ; Phase ${phase} complete — tie off lead before Phase ${phases[pIdx + 1]}`);
      }
    }
  }

  lines.push('');
  lines.push(`; Return needle to parked home and ${input.termination === 'star' ? 'connect Star (Y) neutral' : 'connect Delta (Δ) phase junctions'}`);
  lines.push(isWnr1 ? 'G1 X0 A0 S10 F18' : 'G0 X0 A0');
  if (isWnr1) {
    lines.push('M400 ; Wait until final move completes');
    lines.push('M84 ; Release 28BYJ-48 stepper coils');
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
