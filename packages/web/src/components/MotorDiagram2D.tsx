import React, { useEffect, useRef, useState } from 'react';
import type { DeviceGenerationResult } from '@emdgen/core';

interface MotorDiagram2DProps {
  result: DeviceGenerationResult;
}

const PHASE_COLORS: Record<'A' | 'B' | 'C', { stroke: string; fill: string }> = {
  A: { stroke: '#f97316', fill: 'rgba(249, 115, 22, 0.28)' },
  B: { stroke: '#22c55e', fill: 'rgba(34, 197, 94, 0.26)' },
  C: { stroke: '#38bdf8', fill: 'rgba(56, 189, 248, 0.28)' },
};

export const MotorDiagram2D: React.FC<MotorDiagram2DProps> = ({ result }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [showRotor, setShowRotor] = useState(true);
  const [showNeedle, setShowNeedle] = useState(true);

  const diagram = result.motorDiagram;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !diagram) return;
    const parent = canvas.parentElement;
    if (!parent) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(320, parent.clientWidth);
    const height = Math.max(280, parent.clientHeight);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);

    ctx.fillStyle = '#0b1017';
    ctx.fillRect(0, 0, width, height);

    // Compute world extent (mm) including outrunner rotor bell if shown
    const statorR = diagram.statorOdMm / 2;
    const maxWorldR =
      diagram.topology === 'outrunner' && showRotor
        ? statorR + diagram.airGapMm + diagram.magnetThicknessMm + diagram.rotorBackIronMm + 4
        : statorR + 6;

    const cx = width / 2;
    const cy = height / 2;
    const scale = (Math.min(width, height) * 0.44) / Math.max(10, maxWorldR);

    const toPx = (xMm: number, yMm: number): [number, number] => [
      cx + xMm * scale,
      cy - yMm * scale,
    ];

    // Subtle concentric polar grid
    ctx.save();
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.35)';
    ctx.lineWidth = 1;
    for (const frac of [0.33, 0.66, 1.0]) {
      ctx.beginPath();
      ctx.arc(cx, cy, maxWorldR * frac * scale, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();

    const isStepper = Boolean(diagram.stepperMeta);
    const phaseColors: Record<'A' | 'B' | 'C', { stroke: string; fill: string }> = isStepper
      ? {
          A: { stroke: '#f97316', fill: 'rgba(249, 115, 22, 0.28)' },
          B: { stroke: '#38bdf8', fill: 'rgba(56, 189, 248, 0.28)' },
          C: { stroke: '#22c55e', fill: 'rgba(34, 197, 94, 0.26)' },
        }
      : PHASE_COLORS;

    // 1. Draw Rotor (Toothed Stepper Rotor Contours OR BLDC Permanent Magnets)
    if (showRotor && diagram.rotorContoursMm && diagram.rotorContoursMm.length > 0) {
      ctx.save();
      ctx.beginPath();
      for (const ring of diagram.rotorContoursMm) {
        if (ring.length < 3) continue;
        ring.forEach((pt, i) => {
          const [px, py] = toPx(pt.x, pt.y);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.closePath();
      }
      ctx.fillStyle =
        diagram.stepperMeta?.stepperType === 'hybrid_pm'
          ? 'rgba(99, 102, 241, 0.34)'
          : 'rgba(148, 163, 184, 0.36)';
      ctx.strokeStyle =
        diagram.stepperMeta?.stepperType === 'hybrid_pm' ? '#818cf8' : '#94a3b8';
      ctx.lineWidth = 1.4;
      ctx.fill('evenodd');
      ctx.stroke();
      ctx.restore();
    } else if (showRotor) {
      const rInner = diagram.statorIdMm / 2;
      const rMagIn =
        diagram.topology === 'outrunner'
          ? statorR + diagram.airGapMm
          : Math.max(1.5, rInner - diagram.airGapMm - diagram.magnetThicknessMm);
      const rMagOut =
        diagram.topology === 'outrunner'
          ? rMagIn + diagram.magnetThicknessMm
          : Math.max(2, rInner - diagram.airGapMm);
      const rIronIn =
        diagram.topology === 'outrunner'
          ? rMagOut
          : Math.max(0.8, rMagIn - diagram.rotorBackIronMm);
      const rIronOut =
        diagram.topology === 'outrunner' ? rMagOut + diagram.rotorBackIronMm : rMagIn;

      // Rotor back iron ring
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, rIronOut * scale, 0, Math.PI * 2);
      ctx.arc(cx, cy, rIronIn * scale, 0, Math.PI * 2, true);
      ctx.fillStyle = 'rgba(71, 85, 105, 0.35)';
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = 1.2;
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      // Alternating N / S magnets
      const polePitch = (2 * Math.PI) / diagram.scheme.poles;
      const poleArc = polePitch * 0.8;
      for (let p = 0; p < diagram.scheme.poles; p++) {
        const center = p * polePitch;
        const a0 = -(center + poleArc / 2);
        const a1 = -(center - poleArc / 2);
        const isNorth = p % 2 === 0;

        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, rMagOut * scale, a0, a1);
        ctx.arc(cx, cy, rMagIn * scale, a1, a0, true);
        ctx.closePath();
        ctx.fillStyle = isNorth ? 'rgba(220, 38, 38, 0.42)' : 'rgba(37, 99, 235, 0.42)';
        ctx.strokeStyle = isNorth ? '#f87171' : '#60a5fa';
        ctx.lineWidth = 1;
        ctx.fill();
        ctx.stroke();

        // N / S label
        const rMid = ((rMagIn + rMagOut) / 2) * scale;
        const lx = cx + rMid * Math.cos(center);
        const ly = cy - rMid * Math.sin(center);
        ctx.fillStyle = '#f8fafc';
        ctx.font = 'bold 9px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(isNorth ? 'N' : 'S', lx, ly);
        ctx.restore();
      }
    }

    // 2. Draw Stator Steel Lamination (exact 2D contours with even-odd bore cutout)
    if (diagram.laminationContoursMm.length > 0) {
      ctx.save();
      ctx.beginPath();
      for (const ring of diagram.laminationContoursMm) {
        if (ring.length < 3) continue;
        ring.forEach((pt, i) => {
          const [px, py] = toPx(pt.x, pt.y);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.closePath();
      }
      ctx.fillStyle = 'rgba(148, 163, 184, 0.30)';
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1.4;
      ctx.fill('evenodd');
      ctx.stroke();
      ctx.restore();
    }

    // 3. Draw Phase-Colored Tooth Coils & Labels
    const N = diagram.scheme.slots;
    const pitch = (2 * Math.PI) / N;
    const rIn = diagram.statorIdMm / 2;
    const rSlotIn =
      diagram.topology === 'outrunner'
        ? rIn + diagram.yokeThicknessMm + 0.5
        : rIn + diagram.toothTipThicknessMm + 0.5;
    const rSlotOut =
      diagram.topology === 'outrunner'
        ? statorR - diagram.toothTipThicknessMm - 0.5
        : statorR - diagram.yokeThicknessMm - 0.5;
    const rMid = (rSlotIn + rSlotOut) / 2;
    const halfTooth = diagram.toothWidthMm / 2;
    const coilHalfW = Math.max(0.8, (rMid * Math.sin(pitch / 2) - halfTooth) * 0.72);

    for (const tooth of diagram.scheme.teeth) {
      const center = tooth.toothIndex * pitch;
      const style = phaseColors[tooth.phase];
      const cosC = Math.cos(center);
      const sinC = Math.sin(center);

      // Draw left & right coil cross-section rectangles in slot
      for (const side of [-1, 1] as const) {
        const yOff = side * (halfTooth + 0.25 + coilHalfW / 2);
        const rx = rMid * cosC - yOff * sinC;
        const ry = rMid * sinC + yOff * cosC;
        const [px, py] = toPx(rx, ry);

        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(-center);
        const rectW = Math.max(4, (rSlotOut - rSlotIn) * 0.85 * scale);
        const rectH = Math.max(3, coilHalfW * 0.88 * scale);
        ctx.fillStyle = style.fill;
        ctx.strokeStyle = style.stroke;
        ctx.lineWidth = 1.3;
        ctx.fillRect(-rectW / 2, -rectH / 2, rectW, rectH);
        ctx.strokeRect(-rectW / 2, -rectH / 2, rectW, rectH);

        // Current direction symbol: dot (•) vs cross (×)
        const isOutOfPage = tooth.direction * side > 0;
        ctx.fillStyle = '#f8fafc';
        ctx.strokeStyle = '#f8fafc';
        ctx.lineWidth = 1.1;
        if (isOutOfPage) {
          ctx.beginPath();
          ctx.arc(0, 0, 1.8, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.moveTo(-2.2, -2.2);
          ctx.lineTo(2.2, 2.2);
          ctx.moveTo(2.2, -2.2);
          ctx.lineTo(-2.2, 2.2);
          ctx.stroke();
        }
        ctx.restore();
      }

      // Tooth phase label right on tooth center
      const [tx, ty] = toPx(rMid * cosC, rMid * sinC);
      ctx.save();
      ctx.fillStyle = style.stroke;
      ctx.font = 'bold 11px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(tooth.label, tx, ty);
      ctx.restore();
    }

    // 4. Draw Dispensing Needle Clearance Gauge in Slot 0 opening (between tooth 0 and tooth 1)
    if (showNeedle) {
      const slot0Ang = pitch / 2;
      const rGap = diagram.topology === 'outrunner' ? statorR : rIn;
      const [nx, ny] = toPx(rGap * Math.cos(slot0Ang), rGap * Math.sin(slot0Ang));
      const needleRadPx = Math.max(2.5, (diagram.needleOdMm / 2) * scale);

      ctx.save();
      ctx.beginPath();
      ctx.arc(nx, ny, needleRadPx, 0, Math.PI * 2);
      ctx.fillStyle = diagram.needleFitsSlot
        ? 'rgba(34, 197, 94, 0.45)'
        : 'rgba(239, 68, 68, 0.65)';
      ctx.strokeStyle = diagram.needleFitsSlot ? '#4ade80' : '#f87171';
      ctx.lineWidth = 1.6;
      ctx.fill();
      ctx.stroke();

      // Callout label
      const [lx, ly] = toPx((rGap + 6) * Math.cos(slot0Ang), (rGap + 6) * Math.sin(slot0Ang));
      ctx.fillStyle = diagram.needleFitsSlot ? '#4ade80' : '#fca5a5';
      ctx.font = '10px ui-monospace, monospace';
      ctx.textAlign = 'left';
      ctx.fillText(
        `Needle Ø${diagram.needleOdMm.toFixed(1)}mm ${diagram.needleFitsSlot ? 'OK' : 'COLLIDES!'}`,
        lx + 4,
        ly
      );
      ctx.restore();
    }
  }, [diagram, showRotor, showNeedle]);

  if (!diagram) return null;
  const sm = diagram.stepperMeta;

  return (
    <div className="viewport-shell">
      <div className="viewport-toolbar">
        <div className="toolbar-group">
          <button
            className={`tool-btn ${showRotor ? 'active' : ''}`}
            onClick={() => setShowRotor((v) => !v)}
          >
            {sm ? `Toothed Rotor (${sm.rotorTeeth}T)` : `Rotor Magnets (${diagram.scheme.poles}P)`}
          </button>
          <button
            className={`tool-btn ${showNeedle ? 'active' : ''}`}
            onClick={() => setShowNeedle((v) => !v)}
          >
            Needle Clearance (Ø{diagram.needleOdMm.toFixed(1)} mm)
          </button>
        </div>

        <div className="toolbar-group">
          <span className="mono-badge">
            {sm
              ? `${diagram.scheme.slots}P/${sm.rotorTeeth}R · ${sm.stepAngleDeg.toFixed(2)}°/step (${sm.stepsPerRev} steps/rev) · ${diagram.scheme.notation}`
              : `${diagram.scheme.slots}N${diagram.scheme.poles}P · ${diagram.scheme.notation} · kw=${diagram.scheme.windingFactorKw.toFixed(3)} · LCM=${diagram.scheme.coggingLcm}`}
          </span>
        </div>
      </div>

      <div className="field-canvas-host">
        <canvas ref={canvasRef} />
      </div>

      <div className="viewport-overlay-bottom">
        <div className="legend-row">
          <span className="legend-item">
            <span className="swatch" style={{ background: '#f97316' }} /> Phase A (A=CW / a=CCW)
          </span>
          {sm ? (
            <span className="legend-item">
              <span className="swatch" style={{ background: '#38bdf8' }} /> Phase B (B=CW / b=CCW)
            </span>
          ) : (
            <>
              <span className="legend-item">
                <span className="swatch" style={{ background: '#22c55e' }} /> Phase B
              </span>
              <span className="legend-item">
                <span className="swatch" style={{ background: '#38bdf8' }} /> Phase C
              </span>
            </>
          )}
          <span className="legend-hint">
            {sm
              ? `2-Phase Bipolar (EMDRV U/V + W/X) · Slot Fill ${(diagram.slotFillFactor * 100).toFixed(1)}% · DXF includes Stator + Rotor`
              : `${diagram.termination === 'star' ? 'Star (Y)' : 'Delta (Δ)'} · Slot Fill ${(diagram.slotFillFactor * 100).toFixed(1)}% · Export DXF/SVG for laser-cut laminations`}
          </span>
        </div>
      </div>
    </div>
  );
};
