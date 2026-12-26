import React, { useEffect, useRef, useState } from 'react';
import type { DeviceGenerationResult, ElectromagnetParams } from '@emdgen/core';

interface FieldView2DProps {
  result: DeviceGenerationResult;
}

interface ProbeReading {
  zMm: number;
  rMm: number;
  bMagMt: number;
  bzMt: number;
  brMt: number;
}

/**
 * Perceptually smooth Inferno-inspired colormap for magnetic flux density |B|.
 */
function infernoColor(t: number): [number, number, number] {
  const x = Math.max(0, Math.min(1, t));
  const stops: Array<[number, number, number]> = [
    [10, 14, 28],
    [48, 18, 92],
    [125, 34, 128],
    [203, 66, 78],
    [245, 142, 36],
    [253, 238, 145],
  ];
  const scaled = x * (stops.length - 1);
  const idx = Math.min(stops.length - 2, Math.floor(scaled));
  const frac = scaled - idx;
  const a = stops[idx];
  const b = stops[idx + 1];
  return [
    Math.round(a[0] + (b[0] - a[0]) * frac),
    Math.round(a[1] + (b[1] - a[1]) * frac),
    Math.round(a[2] + (b[2] - a[2]) * frac),
  ];
}

export const FieldView2D: React.FC<FieldView2DProps> = ({ result }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [logScale, setLogScale] = useState(true);
  const [showVectors, setShowVectors] = useState(true);
  const [probe, setProbe] = useState<ProbeReading | null>(null);

  const params = result.params as ElectromagnetParams;
  const field = result.field2D;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !field) return;
    const parent = canvas.parentElement;
    if (!parent) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(320, parent.clientWidth);
    const height = Math.max(260, parent.clientHeight);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);

    ctx.fillStyle = '#0b1017';
    ctx.fillRect(0, 0, width, height);

    const padL = 46;
    const padR = 72;
    const padT = 24;
    const padB = 34;
    const plotW = Math.max(100, width - padL - padR);
    const plotH = Math.max(100, height - padT - padB);

    const zMin = field.zValuesMm[0];
    const zMax = field.zValuesMm[field.zValuesMm.length - 1];
    const rMax = field.rValuesMm[field.rValuesMm.length - 1];
    const nr = field.rValuesMm.length;
    const nz = field.zValuesMm.length;

    const zToX = (z: number) => padL + ((z - zMin) / (zMax - zMin)) * plotW;
    const rToY = (rSigned: number) => padT + ((rMax - rSigned) / (2 * rMax)) * plotH;

    // Render smooth pixel heatmap by bilinearly interpolating the axisymmetric field grid
    const imgW = Math.round(plotW);
    const imgH = Math.round(plotH);
    const offscreen = document.createElement('canvas');
    offscreen.width = imgW;
    offscreen.height = imgH;
    const offCtx = offscreen.getContext('2d');
    if (offCtx) {
      const imgData = offCtx.createImageData(imgW, imgH);
      const data = imgData.data;
      const maxB = Math.max(field.maxBTesla, 1e-6);

      for (let py = 0; py < imgH; py++) {
        const rSigned = rMax - (py / (imgH - 1)) * (2 * rMax);
        const rAbs = Math.abs(rSigned);
        const fr = (rAbs / rMax) * (nr - 1);
        const ir0 = Math.min(nr - 2, Math.max(0, Math.floor(fr)));
        const tr = fr - ir0;

        for (let px = 0; px < imgW; px++) {
          const fz = (px / (imgW - 1)) * (nz - 1);
          const iz0 = Math.min(nz - 2, Math.max(0, Math.floor(fz)));
          const tz = fz - iz0;

          const b00 = field.bMagTesla[iz0 * nr + ir0];
          const b10 = field.bMagTesla[(iz0 + 1) * nr + ir0];
          const b01 = field.bMagTesla[iz0 * nr + (ir0 + 1)];
          const b11 = field.bMagTesla[(iz0 + 1) * nr + (ir0 + 1)];
          const b =
            (1 - tz) * ((1 - tr) * b00 + tr * b01) +
            tz * ((1 - tr) * b10 + tr * b11);

          const norm = logScale
            ? Math.log10(1 + (b / maxB) * 60) / Math.log10(61)
            : b / maxB;

          const [cr, cg, cb] = infernoColor(norm);
          const idx = (py * imgW + px) * 4;
          data[idx] = cr;
          data[idx + 1] = cg;
          data[idx + 2] = cb;
          data[idx + 3] = 255;
        }
      }
      offCtx.putImageData(imgData, 0, 0);
      ctx.drawImage(offscreen, padL, padT, plotW, plotH);
    }

    // Draw B-field direction vectors
    if (showVectors) {
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.55)';
      ctx.fillStyle = 'rgba(226, 232, 240, 0.55)';
      ctx.lineWidth = 1;

      const stepZ = Math.max(2, Math.floor(nz / 18));
      const stepR = Math.max(2, Math.floor(nr / 7));

      for (let iz = 1; iz < nz - 1; iz += stepZ) {
        const z = field.zValuesMm[iz];
        for (let ir = 0; ir < nr - 1; ir += stepR) {
          const r = field.rValuesMm[ir];
          const idx = iz * nr + ir;
          const bz = field.bzTesla[idx];
          const br = field.brTesla[idx];
          const mag = field.bMagTesla[idx];
          if (mag < field.maxBTesla * 0.008) continue;

          const signs = ir === 0 ? [1] : [1, -1];
          for (const sign of signs) {
            const cx = zToX(z);
            const cy = rToY(r * sign);
            const dx = bz / mag;
            const dy = -(br * sign) / mag; // canvas Y goes downward
            const len = 10;
            const x2 = cx + dx * len;
            const y2 = cy + dy * len;

            ctx.beginPath();
            ctx.moveTo(cx - dx * 4, cy - dy * 4);
            ctx.lineTo(x2, y2);
            ctx.stroke();

            // Tiny arrowhead
            const ang = Math.atan2(dy, dx);
            ctx.beginPath();
            ctx.moveTo(x2, y2);
            ctx.lineTo(x2 - 4 * Math.cos(ang - 0.5), y2 - 4 * Math.sin(ang - 0.5));
            ctx.lineTo(x2 - 4 * Math.cos(ang + 0.5), y2 - 4 * Math.sin(ang + 0.5));
            ctx.closePath();
            ctx.fill();
          }
        }
      }
    }

    // Axis centerline (r = 0)
    ctx.save();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(padL, rToY(0));
    ctx.lineTo(padL + plotW, rToY(0));
    ctx.stroke();
    ctx.restore();

    // CAD Cross-section Overlay: Core + Bobbin + Winding
    const drawSymRect = (
      z1: number,
      z2: number,
      r1: number,
      r2: number,
      stroke: string,
      fill: string
    ) => {
      for (const s of [1, -1]) {
        const x = zToX(z1);
        const w = zToX(z2) - x;
        const yA = rToY(s * r2);
        const yB = rToY(s * r1);
        const y = Math.min(yA, yB);
        const h = Math.abs(yB - yA);
        ctx.fillStyle = fill;
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 1.4;
        ctx.fillRect(x, y, w, h);
        ctx.strokeRect(x, y, w, h);
      }
    };

    // Core outline
    if (params.coreMaterial !== 'air') {
      drawSymRect(
        -params.coreLengthMm / 2,
        params.coreLengthMm / 2,
        params.hollowCoreDiameterMm / 2,
        params.coreDiameterMm / 2,
        '#e2e8f0',
        'rgba(148, 163, 184, 0.22)'
      );
    }

    // Winding cross-section
    drawSymRect(
      -params.windingLengthMm / 2,
      params.windingLengthMm / 2,
      result.winding.innerWindingDiameterMm / 2,
      result.winding.outerWindingDiameterMm / 2,
      '#fb923c',
      'rgba(234, 88, 12, 0.22)'
    );

    // Bobbin flanges
    const halfW = params.windingLengthMm / 2;
    const rBore = params.coreDiameterMm / 2 + 0.15;
    const rFlange = params.flangeOuterDiameterMm / 2;
    drawSymRect(-halfW - params.flangeThicknessMm, -halfW, rBore, rFlange, '#60a5fa', 'rgba(59, 130, 246, 0.16)');
    drawSymRect(halfW, halfW + params.flangeThicknessMm, rBore, rFlange, '#60a5fa', 'rgba(59, 130, 246, 0.16)');

    // Plot border & axis labels
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1;
    ctx.strokeRect(padL, padT, plotW, plotH);

    ctx.fillStyle = '#94a3b8';
    ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`z (mm)  [${zMin.toFixed(0)} .. +${zMax.toFixed(0)} mm]`, padL + plotW / 2, height - 10);

    ctx.save();
    ctx.translate(14, padT + plotH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(`r (±${rMax.toFixed(0)} mm)`, 0, 0);
    ctx.restore();

    // Colorbar legend on right
    const barX = padL + plotW + 14;
    const barW = 12;
    for (let i = 0; i < plotH; i++) {
      const t = 1 - i / plotH;
      const [cr, cg, cb] = infernoColor(t);
      ctx.fillStyle = `rgb(${cr},${cg},${cb})`;
      ctx.fillRect(barX, padT + i, barW, 1.5);
    }
    ctx.strokeStyle = '#475569';
    ctx.strokeRect(barX, padT, barW, plotH);

    ctx.fillStyle = '#cbd5e1';
    ctx.textAlign = 'left';
    const maxMt = field.maxBTesla * 1000;
    ctx.fillText(`${maxMt.toFixed(0)} mT`, barX + 16, padT + 9);
    ctx.fillText(`${(maxMt * (logScale ? 0.15 : 0.5)).toFixed(0)}`, barX + 16, padT + plotH / 2 + 4);
    ctx.fillText('0 mT', barX + 16, padT + plotH);
  }, [field, params, result.winding, logScale, showVectors]);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas || !field) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const padL = 46;
    const padR = 72;
    const padT = 24;
    const padB = 34;
    const plotW = Math.max(100, rect.width - padL - padR);
    const plotH = Math.max(100, rect.height - padT - padB);

    if (x < padL || x > padL + plotW || y < padT || y > padT + plotH) {
      setProbe(null);
      return;
    }

    const zMin = field.zValuesMm[0];
    const zMax = field.zValuesMm[field.zValuesMm.length - 1];
    const rMax = field.rValuesMm[field.rValuesMm.length - 1];
    const zMm = zMin + ((x - padL) / plotW) * (zMax - zMin);
    const rSigned = rMax - ((y - padT) / plotH) * (2 * rMax);
    const rAbs = Math.abs(rSigned);

    const nr = field.rValuesMm.length;
    const nz = field.zValuesMm.length;
    const iz = Math.min(nz - 1, Math.max(0, Math.round(((zMm - zMin) / (zMax - zMin)) * (nz - 1))));
    const ir = Math.min(nr - 1, Math.max(0, Math.round((rAbs / rMax) * (nr - 1))));
    const idx = iz * nr + ir;

    setProbe({
      zMm,
      rMm: rSigned,
      bMagMt: field.bMagTesla[idx] * 1000,
      bzMt: field.bzTesla[idx] * 1000,
      brMt: field.brTesla[idx] * Math.sign(rSigned || 1) * 1000,
    });
  };

  if (!field) return null;

  return (
    <div className="viewport-shell">
      <div className="viewport-toolbar">
        <div className="toolbar-group">
          <button
            className={`tool-btn ${logScale ? 'active' : ''}`}
            onClick={() => setLogScale((v) => !v)}
          >
            {logScale ? 'Log Scale' : 'Linear Scale'}
          </button>
          <button
            className={`tool-btn ${showVectors ? 'active' : ''}`}
            onClick={() => setShowVectors((v) => !v)}
          >
            Field Vectors
          </button>
        </div>

        <div className="toolbar-group">
          <span className="mono-badge">
            Center: {(field.centerBTesla * 1000).toFixed(1)} mT · Pole: {(field.poleFaceBTesla * 1000).toFixed(1)} mT
          </span>
        </div>
      </div>

      <div className="field-canvas-host">
        <canvas
          ref={canvasRef}
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setProbe(null)}
        />
      </div>

      <div className="viewport-overlay-bottom">
        <div className="legend-row">
          {probe ? (
            <span className="mono-probe">
              z={probe.zMm.toFixed(1)} mm · r={probe.rMm.toFixed(1)} mm · |B|={probe.bMagMt.toFixed(2)} mT (Bz={probe.bzMt.toFixed(2)}, Br={probe.brMt.toFixed(2)})
            </span>
          ) : (
            <span className="legend-hint">
              Hover anywhere to probe B(r, z) · Fast axisymmetric Biot-Savart preview (export .fem for nonlinear FEMM FEA)
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
