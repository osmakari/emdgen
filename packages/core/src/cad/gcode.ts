import type {
  GCodeProgram,
  ToolpathSegment,
  WinderMachineProfile,
  WindingPlan,
} from '../schema/winding.js';

export const DEFAULT_WINDER_PROFILE: WinderMachineProfile = {
  name: 'Generic 2-Axis Coil Winder (X=Traverse mm, A=Spindle turns)',
  protocol: 'generic_gcode',
  spindleAxis: 'A',
  traverseAxis: 'X',
  spindleUnits: 'turns',
  spindleRpm: 180,
  leadSpeedRpm: 30,
  traverseFeedMmMin: 120,
  leadInTurns: 2,
  endTurnDwellMs: 150,
  pauseBetweenLayers: false,
  tensionNewtons: 1.2,
  traverseOriginMm: 0,
};

function fmt(n: number, decimals = 3): string {
  return Number(n.toFixed(decimals)).toString();
}

/**
 * Generates synchronized 2-axis winder G-code from a solved WindingPlan and WinderMachineProfile.
 * Supports both:
 *  - 'wnr1' dialect: Native WNR1 ESP32 protocol (A in deg, X in mm, S<rpm>, F<mm/min>, M17, G90, G92 A0 X0, M400, M84)
 *  - 'generic_gcode' dialect: Standard GRBL/Marlin coil winder G-code (G21, G90, G1 A/X F, M0, M5, M2)
 */
export function generateWindingGCode(
  winding: WindingPlan,
  profileOverrides: Partial<WinderMachineProfile> = {}
): GCodeProgram {
  const profile: WinderMachineProfile = {
    ...DEFAULT_WINDER_PROFILE,
    ...profileOverrides,
  };

  const isWnr1 = profile.protocol === 'wnr1';
  const sAxis = profile.spindleAxis;
  const tAxis = profile.traverseAxis;
  const turnsToAxis = (turns: number) =>
    profile.spindleUnits === 'degrees' ? turns * 360 : turns;

  const leadFeedGeneric = turnsToAxis(profile.leadSpeedRpm);
  const windFeedGeneric = turnsToAxis(profile.spindleRpm);
  const traverseFeedMmMin = profile.traverseFeedMmMin ?? 18;

  const lines: string[] = [
    '; ==========================================================',
    `; emdgen Winding Program (${isWnr1 ? 'WNR1 ESP32 Protocol fw 1.0.0' : 'Generic 2-Axis G-Code'})`,
    `; Machine Profile : ${profile.name}`,
    `; Wire Gauge      : AWG ${winding.wireGaugeAwg} (bare ${winding.bareDiameterMm.toFixed(3)} mm / OD ${winding.insulatedDiameterMm.toFixed(3)} mm)`,
    `; Winding Pattern : ${winding.pattern}`,
    `; Total Turns     : ${winding.totalTurns} across ${winding.totalLayers} layers (${winding.turnsPerFullLayer} T/layer)`,
    `; Bobbin Window   : ${winding.windingLengthMm.toFixed(2)} mm`,
    `; Wire Length     : ${winding.wireLengthM.toFixed(2)} m (${winding.copperMassGrams.toFixed(1)} g Cu)`,
    `; Target Tension  : ${profile.tensionNewtons.toFixed(2)} N`,
    '; ==========================================================',
    '',
  ];

  const halfLen = winding.windingLengthMm / 2;
  const toTraversePos = (zMm: number) => profile.traverseOriginMm + (zMm + halfLen);
  const firstStartTraverse =
    winding.layers.length > 0 ? toTraversePos(winding.layers[0].startZMm) : profile.traverseOriginMm;

  if (isWnr1) {
    lines.push('M115 ; Query WNR1 firmware info');
    if (profile.leadscrewPitchMm) {
      lines.push(`M93 P${fmt(profile.leadscrewPitchMm, 2)} ; Calibrate leadscrew pitch (mm/rev)`);
    }
    lines.push('M17 ; Energize 28BYJ-48 steppers to hold tension');
    lines.push('G90 ; Absolute positioning (A=deg, X=mm)');
    lines.push(`G92 ${sAxis}0 ${tAxis}${fmt(firstStartTraverse)} ; Zero spindle & align wire guide at left flange`);
  } else {
    lines.push('G21 ; Millimeters');
    lines.push('G90 ; Absolute positioning');
    lines.push(`G92 ${sAxis}0 ; Zero spindle counter`);
    lines.push(`G0 ${tAxis}${fmt(firstStartTraverse)} ; Position wire guide at left flange start`);
  }

  const segments: ToolpathSegment[] = [];
  let cumulativeTurns = 0;
  let durationSec = 0;
  let prevTraverseMm = firstStartTraverse;

  // Optional slow anchor lead-in turns
  if (profile.leadInTurns > 0) {
    const startTurn = cumulativeTurns;
    cumulativeTurns += profile.leadInTurns;
    const segDuration = (profile.leadInTurns / Math.max(0.5, profile.leadSpeedRpm)) * 60;
    durationSec += segDuration;

    lines.push('');
    lines.push(`; Lead-in anchor (${profile.leadInTurns} slow turns at ${fmt(profile.leadSpeedRpm, 1)} RPM)`);
    if (isWnr1) {
      lines.push(
        `G1 ${sAxis}${fmt(turnsToAxis(cumulativeTurns), 1)} ${tAxis}${fmt(firstStartTraverse)} S${fmt(profile.leadSpeedRpm, 1)} F${fmt(traverseFeedMmMin, 1)}`
      );
    } else {
      lines.push(
        `G1 ${sAxis}${fmt(turnsToAxis(cumulativeTurns))} ${tAxis}${fmt(firstStartTraverse)} F${fmt(leadFeedGeneric, 1)}`
      );
    }

    segments.push({
      layerIndex: 0,
      direction: 1,
      startTurn,
      endTurn: cumulativeTurns,
      startTraverseMm: firstStartTraverse,
      endTraverseMm: firstStartTraverse,
      radiusMm: winding.innerWindingDiameterMm / 2,
      spindleRpm: profile.leadSpeedRpm,
      kind: 'lead-in',
    });
  }

  // Main layer-by-layer winding
  for (const layer of winding.layers) {
    const startTrav = toTraversePos(layer.startZMm);
    const endTrav = toTraversePos(layer.endZMm);
    const startTurn = cumulativeTurns;
    cumulativeTurns += layer.turns;

    const deltaX = Math.abs(endTrav - prevTraverseMm);
    const rotDurationSec = (layer.turns / Math.max(0.5, profile.spindleRpm)) * 60;
    const linDurationSec = (deltaX / Math.max(0.5, traverseFeedMmMin)) * 60;
    // WNR1 clamps duration to max(linear_time, rotary_time)
    const layerDurationSec = isWnr1 ? Math.max(rotDurationSec, linDurationSec) : rotDurationSec;
    durationSec += layerDurationSec;
    prevTraverseMm = endTrav;

    lines.push('');
    lines.push(
      `; Layer ${layer.layerIndex + 1}/${winding.totalLayers} | ${layer.turns} turns | ` +
        `${layer.direction > 0 ? 'L->R' : 'R->L'} | mean Ø${layer.meanDiameterMm.toFixed(2)} mm | pitch ${layer.pitchMm.toFixed(3)} mm`
    );

    if (isWnr1) {
      lines.push(
        `G1 ${sAxis}${fmt(turnsToAxis(cumulativeTurns), 1)} ${tAxis}${fmt(endTrav)} S${fmt(profile.spindleRpm, 1)} F${fmt(traverseFeedMmMin, 1)}`
      );
    } else {
      lines.push(
        `G1 ${sAxis}${fmt(turnsToAxis(cumulativeTurns))} ${tAxis}${fmt(endTrav)} F${fmt(windFeedGeneric, 1)}`
      );
    }

    segments.push({
      layerIndex: layer.layerIndex,
      direction: layer.direction,
      startTurn,
      endTurn: cumulativeTurns,
      startTraverseMm: startTrav,
      endTraverseMm: endTrav,
      radiusMm: layer.meanDiameterMm / 2,
      spindleRpm: profile.spindleRpm,
      kind: 'wind',
    });

    const isLastLayer = layer.layerIndex === winding.layers.length - 1;
    if (!isLastLayer) {
      if (profile.endTurnDwellMs > 0) {
        lines.push(`G4 P${Math.round(profile.endTurnDwellMs)} ; Flange turnaround dwell`);
        durationSec += profile.endTurnDwellMs / 1000;
        segments.push({
          layerIndex: layer.layerIndex,
          direction: layer.direction,
          startTurn: cumulativeTurns,
          endTurn: cumulativeTurns,
          startTraverseMm: endTrav,
          endTraverseMm: endTrav,
          radiusMm: layer.meanDiameterMm / 2,
          spindleRpm: 0,
          kind: 'dwell',
        });
      }
      if (profile.pauseBetweenLayers) {
        if (isWnr1) {
          lines.push(`M400 ; Wait for layer ${layer.layerIndex + 1} to physically finish`);
          lines.push(`; @EMDGEN_PAUSE Apply Kapton/insulation tape after layer ${layer.layerIndex + 1}, then click Resume`);
        } else {
          lines.push(`M0 ; Pause — apply Kapton/insulation tape after layer ${layer.layerIndex + 1}`);
        }
        segments.push({
          layerIndex: layer.layerIndex,
          direction: layer.direction,
          startTurn: cumulativeTurns,
          endTurn: cumulativeTurns,
          startTraverseMm: endTrav,
          endTraverseMm: endTrav,
          radiusMm: layer.meanDiameterMm / 2,
          spindleRpm: 0,
          kind: 'pause',
        });
      }
    }
  }

  // Program footer
  lines.push('');
  if (isWnr1) {
    lines.push('; Winding complete — drain motion queue and release 28BYJ-48 coils');
    lines.push('M400 ; Wait until final step completes');
    lines.push('M84 ; De-energize stepper coils');
  } else {
    lines.push('; Winding complete — slow stop & release');
    lines.push('M5 ; Spindle stop / disarm tensioner');
    lines.push('M2 ; Program end');
  }

  return {
    profile,
    lines,
    code: lines.join('\n') + '\n',
    segments,
    estimatedDurationSec: durationSec,
    totalSpindleTurns: cumulativeTurns,
  };
}
