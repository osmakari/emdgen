import React, { useState } from 'react';
import { listDeviceCatalog } from '@emdgen/core';
import {
  Activity,
  Box,
  Cpu,
  FileCode2,
  Laptop,
  Magnet,
  Radio,
  Wifi,
  WifiOff,
  Wrench,
} from 'lucide-react';
import { AnalysisPanel } from './components/AnalysisPanel';
import { FieldView2D } from './components/FieldView2D';
import { GCodeView } from './components/GCodeView';
import { MotorDiagram2D } from './components/MotorDiagram2D';
import { ParameterPanel } from './components/ParameterPanel';
import { Viewport3D } from './components/Viewport3D';
import { isElectronRuntime } from './platform/bridge';
import { useEmdgenStore } from './state/useEmdgenStore';

type ActiveTab = '3d' | 'field' | 'gcode';

export const App: React.FC = () => {
  const {
    generator,
    machine,
    machines,
    constrainedParameters,
    result,
    selectMachine,
    selectDeviceType,
    updateParam,
    applyPreset,
    resetDefaults,
    mcpSyncState,
    reconnectSync,
    webMcpStatus,
  } = useEmdgenStore();

  const [activeTab, setActiveTab] = useState<ActiveTab>('3d');
  const catalog = listDeviceCatalog();
  const isElectron = isElectronRuntime();
  const isMotor = Boolean(result.motorDiagram);

  return (
    <div className="app-root">
      <header className="top-bar">
        <div className="brand-group">
          <div className="brand-logo">
            <Magnet size={18} />
          </div>
          <div>
            <div className="brand-title">
              emdgen <span className="version-tag">v0.1</span>
            </div>
            <div className="brand-sub">Electromagnetic Device &amp; Winder Studio</div>
          </div>

          <div className="divider-v" />

          <div className="selector-wrap" title={`Active winder machine: ${machine.description}`}>
            <Wrench size={13} className="selector-icon" />
            <select
              className="machine-switcher"
              value={machine.id}
              onChange={(e) => selectMachine(e.target.value)}
              aria-label="Target winder machine"
            >
              {machines.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.shortName} · {m.limits.maxWorkpieceOdMm}×{m.limits.maxWindingLengthMm} mm · ≤{m.limits.maxSpindleRpm} RPM
                </option>
              ))}
            </select>
          </div>

          <select
            className="device-switcher"
            value={result.deviceType}
            onChange={(e) => selectDeviceType(e.target.value)}
            aria-label="Electromagnetic device type"
          >
            {catalog.map((item) => {
              const machineSupports = machine.supportedDeviceTypes.includes(item.id);
              const disabled = item.status !== 'ready' || !machineSupports;
              const suffix = !machineSupports
                ? ` (Not supported on ${machine.shortName})`
                : item.status === 'planned'
                  ? ' (Planned)'
                  : '';
              return (
                <option key={item.id} value={item.id} disabled={disabled}>
                  {item.name}
                  {suffix}
                </option>
              );
            })}
          </select>
        </div>

        <nav className="view-tabs" aria-label="Workspace views">
          <button
            className={`tab-btn ${activeTab === '3d' ? 'active' : ''}`}
            onClick={() => setActiveTab('3d')}
          >
            <Box size={15} /> 3D CAD &amp; Wind
          </button>
          <button
            className={`tab-btn ${activeTab === 'field' ? 'active' : ''}`}
            onClick={() => setActiveTab('field')}
          >
            <Activity size={15} /> {isMotor ? '2D Winding Map' : '2D B-Field'}
          </button>
          <button
            className={`tab-btn ${activeTab === 'gcode' ? 'active' : ''}`}
            onClick={() => setActiveTab('gcode')}
          >
            <FileCode2 size={15} /> Winder G-Code
          </button>
        </nav>

        <div className="status-group">
          {webMcpStatus.nativeWebMcpSupported && (
            <span
              className="status-pill connected"
              title={`Browser WebMCP active (${webMcpStatus.registeredToolCount} tools registered via navigator.modelContext)`}
            >
              <Radio size={13} /> WebMCP ({webMcpStatus.registeredToolCount})
            </span>
          )}

          <button
            className={`status-pill ${mcpSyncState}`}
            onClick={reconnectSync}
            title={
              mcpSyncState === 'connected'
                ? 'Live synced with @emdgen/mcp server (ws://127.0.0.1:3457)'
                : 'MCP Live Sync disconnected — run `pnpm dev:mcp` or click to retry'
            }
          >
            {mcpSyncState === 'connected' ? <Wifi size={13} /> : <WifiOff size={13} />}
            {mcpSyncState === 'connected'
              ? 'MCP Live'
              : mcpSyncState === 'connecting'
                ? 'MCP Sync...'
                : 'MCP Offline'}
          </button>

          <span className="status-pill neutral" title="Runtime target">
            {isElectron ? <Laptop size={13} /> : <Cpu size={13} />}
            {isElectron ? 'Electron' : 'Web'}
          </span>
        </div>
      </header>

      <main className="workspace-grid">
        <ParameterPanel
          generator={generator}
          machine={machine}
          parameters={constrainedParameters}
          params={result.params}
          onChange={updateParam}
          onApplyPreset={applyPreset}
          onReset={resetDefaults}
        />

        <section className="center-stage">
          {activeTab === '3d' && <Viewport3D result={result} />}
          {activeTab === 'field' && (isMotor ? <MotorDiagram2D result={result} /> : <FieldView2D result={result} />)}
          {activeTab === 'gcode' && <GCodeView result={result} />}
        </section>

        <AnalysisPanel result={result} />
      </main>
    </div>
  );
};
