import React from 'react';
import {
  exportPartsToBinaryStl,
  exportPartsToObj,
  type DeviceGenerationResult,
} from '@emdgen/core';
import {
  AlertTriangle,
  Box,
  Cpu,
  Download,
  FileCode2,
  FileJson,
  Layers,
  Magnet,
} from 'lucide-react';
import { saveArtifactFile } from '../platform/bridge';

interface AnalysisPanelProps {
  result: DeviceGenerationResult;
}

export const AnalysisPanel: React.FC<AnalysisPanelProps> = ({ result }) => {
  const s = result.summary;
  const isStepper = Boolean(result.motorDiagram?.stepperMeta);
  const isMotor = Boolean(result.motorDiagram);

  const handleExportBobbinStl = async () => {
    const bobbin = result.assembly.parts.filter((p) => p.role === 'bobbin');
    if (bobbin.length === 0) return;
    const bytes = exportPartsToBinaryStl(bobbin, `emdgen printable ${result.displayName}`);
    await saveArtifactFile(
      isMotor ? `${result.deviceType}_end_insulators.stl` : `${result.deviceType}_bobbin.stl`,
      bytes,
      'model/stl'
    );
  };

  const handleExportCoreOrStatorStl = async () => {
    const target = result.assembly.parts.filter((p) => p.role === (isMotor ? 'stator' : 'core'));
    if (target.length === 0) return;
    const bytes = exportPartsToBinaryStl(target, `emdgen core ${result.displayName}`);
    await saveArtifactFile(
      isMotor ? `${result.deviceType}_stator_core.stl` : `${result.deviceType}_core.stl`,
      bytes,
      'model/stl'
    );
  };

  const handleExportRotorStl = async () => {
    const rotor = result.assembly.parts.filter((p) => p.role === 'rotor');
    if (rotor.length === 0) return;
    const bytes = exportPartsToBinaryStl(rotor, `emdgen rotor ${result.displayName}`);
    await saveArtifactFile(`${result.deviceType}_rotor.stl`, bytes, 'model/stl');
  };

  const handleExportDxf = async () => {
    if (!result.cad2D) return;
    await saveArtifactFile(result.cad2D.dxfFilename, result.cad2D.dxfContent, 'application/dxf');
  };

  const handleExportSvg = async () => {
    if (!result.cad2D) return;
    await saveArtifactFile(result.cad2D.svgFilename, result.cad2D.svgContent, 'image/svg+xml');
  };

  const handleExportAssemblyObj = async () => {
    const obj = exportPartsToObj(result.assembly.parts);
    await saveArtifactFile(`${result.deviceType}_assembly.obj`, obj, 'text/plain');
  };

  const handleExportFemm = async () => {
    if (!result.feaExport) return;
    await saveArtifactFile(result.feaExport.filename, result.feaExport.content, 'text/plain');
  };

  const handleExportGcode = async () => {
    await saveArtifactFile(
      `${result.deviceType}_${result.machineId}_winding.gcode`,
      result.gcode.code,
      'text/plain'
    );
  };

  const handleExportJson = async () => {
    const spec = {
      deviceType: result.deviceType,
      machineId: result.machineId,
      displayName: result.displayName,
      params: result.params,
      summary: result.summary,
      winding: result.winding,
      warnings: result.warnings,
    };
    await saveArtifactFile(
      `${result.deviceType}_spec.json`,
      JSON.stringify(spec, null, 2),
      'application/json'
    );
  };

  const hasCorePart = result.assembly.parts.some((p) => p.role === (isMotor ? 'stator' : 'core'));

  return (
    <aside className="panel panel-right">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">Analysis &amp; Export</h2>
          <p className="panel-subtitle">
            {isStepper
              ? '2-Phase Stepper Solver'
              : isMotor
                ? '3-Phase Motor Stator Solver'
                : 'Real-time Electromagnetic Solver'}
          </p>
        </div>
      </div>

      <div className="panel-scroll">
        {/* KPI Highlight Grid */}
        {isStepper ? (
          <div className="kpi-grid">
            <div className="kpi-card accent-copper">
              <span className="kpi-label">Step Angle</span>
              <span className="kpi-value">{(s.stepAngleDeg ?? 0).toFixed(1)}°</span>
              <span className="kpi-sub">{s.stepsPerRev ?? 0} full · {(s.stepsPerRev ?? 0) * 16} (1/16)</span>
            </div>
            <div className="kpi-card accent-cyan">
              <span className="kpi-label">Holding Torque</span>
              <span className="kpi-value">{((s.holdingTorqueNm ?? 0) * 1000).toFixed(0)}</span>
              <span className="kpi-sub">mN·m @ {s.currentA.toFixed(2)} A</span>
            </div>
            <div className="kpi-card">
              <span className="kpi-label">Phase R / L</span>
              <span className="kpi-value">{(s.phaseResistanceOhm ?? 0).toFixed(1)} Ω</span>
              <span className="kpi-sub">{(s.phaseInductanceMh ?? 0).toFixed(1)} mH · {s.fillFactorPct}% fill</span>
            </div>
            <div className="kpi-card">
              <span className="kpi-label">Pull-Out Speed</span>
              <span className="kpi-value">{s.maxPullOutRpm ?? 0}</span>
              <span className="kpi-sub">RPM · {s.totalTurns} T · {s.wireLengthM} m</span>
            </div>
          </div>
        ) : isMotor ? (
          <div className="kpi-grid">
            <div className="kpi-card accent-copper">
              <span className="kpi-label">Velocity (Kv)</span>
              <span className="kpi-value">{s.kvRpmPerV ?? 0}</span>
              <span className="kpi-sub">RPM/V · {s.noLoadRpm ?? 0} RPM</span>
            </div>
            <div className="kpi-card accent-cyan">
              <span className="kpi-label">Torque (Kt)</span>
              <span className="kpi-value">{((s.ktNmPerA ?? 0) * 1000).toFixed(1)}</span>
              <span className="kpi-sub">mN·m/A · Cont {((s.continuousTorqueNm ?? 0) * 1000).toFixed(0)} mN·m</span>
            </div>
            <div className="kpi-card">
              <span className="kpi-label">Winding Factor</span>
              <span className="kpi-value">{(s.windingFactorKw ?? 0).toFixed(3)}</span>
              <span className="kpi-sub">LCM {s.coggingLcm ?? 0} · {s.fillFactorPct}% fill</span>
            </div>
            <div className="kpi-card">
              <span className="kpi-label">Line-Line R</span>
              <span className="kpi-value">{(s.lineToLineResistanceOhm ?? 0).toFixed(2)} Ω</span>
              <span className="kpi-sub">{s.totalTurns} T · {s.wireLengthM} m</span>
            </div>
          </div>
        ) : (
          <div className="kpi-grid">
            <div className="kpi-card accent-copper">
              <span className="kpi-label">Holding Force</span>
              <span className="kpi-value">{s.holdingForceN.toFixed(1)} N</span>
              <span className="kpi-sub">{(s.holdingForceN / 9.81).toFixed(2)} kgf</span>
            </div>
            <div className="kpi-card accent-cyan">
              <span className="kpi-label">Core Flux (B)</span>
              <span className="kpi-value">{s.centerFieldMT.toFixed(0)} mT</span>
              <span className="kpi-sub">Pole: {s.poleFieldMT.toFixed(0)} mT</span>
            </div>
            <div className="kpi-card">
              <span className="kpi-label">Current / Power</span>
              <span className="kpi-value">{s.currentA.toFixed(2)} A</span>
              <span className="kpi-sub">{s.powerW.toFixed(1)} W · {s.resistanceOhm.toFixed(1)} Ω</span>
            </div>
            <div className="kpi-card">
              <span className="kpi-label">Winding</span>
              <span className="kpi-value">{s.totalTurns} T</span>
              <span className="kpi-sub">{s.totalLayers} layers · {s.fillFactorPct}% fill</span>
            </div>
          </div>
        )}

        {/* Warnings */}
        {result.warnings.length > 0 && (
          <div className="warnings-box">
            {result.warnings.map((w) => (
              <div key={w.code} className={`warning-item level-${w.level}`}>
                <AlertTriangle size={14} className="warning-icon" />
                <span>{w.message}</span>
              </div>
            ))}
          </div>
        )}

        {/* Exports */}
        <section className="export-section">
          <h3 className="group-label">Export Artifacts</h3>
          {isMotor ? (
            <div className="export-grid">
              <button className="export-btn primary" onClick={handleExportCoreOrStatorStl}>
                <Box size={14} /> Stator STL
              </button>
              <button className="export-btn" onClick={handleExportBobbinStl}>
                <Layers size={14} /> End-Caps STL
              </button>
              {isStepper && (
                <button className="export-btn" onClick={handleExportRotorStl}>
                  <Box size={14} /> Rotor STL
                </button>
              )}
              <button className="export-btn" onClick={handleExportDxf} disabled={!result.cad2D}>
                <Download size={14} /> Lamination DXF
              </button>
              <button className="export-btn" onClick={handleExportSvg} disabled={!result.cad2D}>
                <Download size={14} /> Lamination SVG
              </button>
              <button className="export-btn" onClick={handleExportGcode}>
                <FileCode2 size={14} /> Needle G-Code
              </button>
              <button className="export-btn" onClick={handleExportAssemblyObj}>
                <Download size={14} /> Assembly OBJ
              </button>
              <button className="export-btn" onClick={handleExportJson}>
                <FileJson size={14} /> Spec JSON
              </button>
            </div>
          ) : (
            <div className="export-grid">
              <button className="export-btn primary" onClick={handleExportBobbinStl}>
                <Box size={14} /> Bobbin STL
              </button>
              <button
                className="export-btn"
                onClick={handleExportCoreOrStatorStl}
                disabled={!hasCorePart}
                title={hasCorePart ? 'Export cylindrical core mesh' : 'Air core selected'}
              >
                <Magnet size={14} /> Core STL
              </button>
              <button className="export-btn" onClick={handleExportGcode}>
                <FileCode2 size={14} /> Winder G-Code
              </button>
              <button className="export-btn" onClick={handleExportFemm} disabled={!result.feaExport}>
                <Cpu size={14} /> FEMM 4.2 (.fem)
              </button>
              <button className="export-btn" onClick={handleExportAssemblyObj}>
                <Download size={14} /> Assembly OBJ
              </button>
              <button className="export-btn" onClick={handleExportJson}>
                <FileJson size={14} /> Spec JSON
              </button>
            </div>
          )}
        </section>

        {/* Detailed Metrics */}
        <section className="metrics-section">
          <h3 className="group-label">Detailed Specifications</h3>
          <div className="metrics-table">
            {result.metrics.map((m) => (
              <div key={m.key} className="metric-row">
                <span className="metric-label">{m.label}</span>
                <span className="metric-val">
                  {m.value}
                  {m.unit ? ` ${m.unit}` : ''}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </aside>
  );
};
