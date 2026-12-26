import React, { useRef, useState } from 'react';
import {
  GCodeStreamer,
  MockWinderTransport,
  type DeviceGenerationResult,
  type WinderStatus,
  type WinderTransport,
} from '@emdgen/core';
import {
  AlertOctagon,
  Copy,
  Download,
  HelpCircle,
  Pause,
  Play,
  Plug,
  PowerOff,
  Square,
  Usb,
} from 'lucide-react';
import {
  WebSerialWinderTransport,
  isWebSerialSupported,
  saveArtifactFile,
} from '../platform/bridge';

interface GCodeViewProps {
  result: DeviceGenerationResult;
}

export const GCodeView: React.FC<GCodeViewProps> = ({ result }) => {
  const [copied, setCopied] = useState(false);
  const [transportMode, setTransportMode] = useState<'mock' | 'serial'>('mock');
  const [status, setStatus] = useState<WinderStatus>({
    state: 'disconnected',
    currentLine: 0,
    totalLines: result.gcode.lines.length,
  });

  const transportRef = useRef<WinderTransport | null>(null);
  const streamerRef = useRef<GCodeStreamer>(new GCodeStreamer());

  const machine = result.machine;
  const isWnr1 = machine.protocol === 'wnr1';
  const isDesignOnly = machine.id === 'design_only';

  const handleCopy = async () => {
    await navigator.clipboard.writeText(result.gcode.code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  const handleDownload = async () => {
    await saveArtifactFile(
      `${result.deviceType}_${machine.id}_winding.gcode`,
      result.gcode.code,
      'text/plain'
    );
  };

  const handleConnect = async () => {
    try {
      if (transportRef.current?.isConnected()) {
        streamerRef.current.abort();
        await transportRef.current.disconnect();
        transportRef.current = null;
        setStatus({ state: 'disconnected', currentLine: 0, totalLines: result.gcode.lines.length });
        return;
      }

      setStatus({ state: 'connecting', currentLine: 0, totalLines: result.gcode.lines.length });
      const transport =
        transportMode === 'serial'
          ? new WebSerialWinderTransport()
          : new MockWinderTransport(60);

      await transport.connect({ baudRate: machine.baudRate });
      transportRef.current = transport;
      setStatus({
        state: 'connected',
        portLabel: transport.name,
        currentLine: 0,
        totalLines: result.gcode.lines.length,
        lastResponse: `Connected to ${transport.name} (${machine.baudRate} baud)`,
      });
    } catch (err) {
      setStatus({
        state: 'error',
        currentLine: 0,
        totalLines: result.gcode.lines.length,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleStartStream = async () => {
    const transport = transportRef.current;
    if (!transport?.isConnected()) return;
    try {
      await streamerRef.current.stream(transport, result.gcode.lines, (s) => {
        setStatus({ ...s, portLabel: transport.name });
      });
    } catch (err) {
      setStatus((prev) => ({
        ...prev,
        state: 'error',
        errorMessage: err instanceof Error ? err.message : String(err),
      }));
    }
  };

  const sendWnr1QuickCommand = async (cmd: string, realtime = false) => {
    const transport = transportRef.current;
    if (!transport?.isConnected()) return;
    try {
      const resp =
        realtime && transport.sendRealtime
          ? await transport.sendRealtime(cmd)
          : await transport.sendLine(cmd);
      setStatus((prev) => ({ ...prev, lastResponse: resp }));
    } catch (err) {
      setStatus((prev) => ({
        ...prev,
        state: 'error',
        errorMessage: err instanceof Error ? err.message : String(err),
      }));
    }
  };

  const isConnected =
    status.state === 'connected' || status.state === 'streaming' || status.state === 'paused';
  const progressPct =
    status.totalLines > 0 ? Math.round((status.currentLine / status.totalLines) * 100) : 0;

  return (
    <div className="gcode-shell">
      <div className="winder-control-bar">
        <div className="winder-control-left">
          <span className="section-mini-title">{machine.shortName}</span>

          {isDesignOnly ? (
            <span className="mono-badge">
              Select WNR1 or Generic CNC in top bar to stream to a physical winder
            </span>
          ) : (
            <>
              <select
                className="compact-select"
                value={transportMode}
                onChange={(e) => setTransportMode(e.target.value as 'mock' | 'serial')}
                disabled={isConnected}
              >
                <option value="mock">
                  {isWnr1 ? 'Virtual WNR1 Simulator' : 'Virtual Winder Simulator'}
                </option>
                <option value="serial" disabled={!isWebSerialSupported()}>
                  USB Web Serial {!isWebSerialSupported() ? '(Chrome/Edge/Electron)' : `(${machine.baudRate} baud)`}
                </option>
              </select>

              <button className={`tool-btn ${isConnected ? 'active' : ''}`} onClick={handleConnect}>
                {transportMode === 'serial' ? <Usb size={14} /> : <Plug size={14} />}
                {isConnected ? 'Disconnect' : 'Connect'}
              </button>

              {isConnected && status.state !== 'streaming' && status.state !== 'paused' && (
                <button className="tool-btn primary-subtle" onClick={handleStartStream}>
                  <Play size={14} /> Send Program
                </button>
              )}
              {status.state === 'streaming' && (
                <button
                  className="tool-btn"
                  onClick={() => {
                    streamerRef.current.pause();
                    if (isWnr1) void sendWnr1QuickCommand('!', true);
                  }}
                >
                  <Pause size={14} /> Pause
                </button>
              )}
              {status.state === 'paused' && (
                <button
                  className="tool-btn primary-subtle"
                  onClick={() => {
                    if (isWnr1) void sendWnr1QuickCommand('~', true);
                    streamerRef.current.resume();
                  }}
                >
                  <Play size={14} /> Resume
                </button>
              )}
              {(status.state === 'streaming' || status.state === 'paused') && (
                <button
                  className="tool-btn danger"
                  onClick={() => {
                    streamerRef.current.abort();
                    if (isWnr1) void sendWnr1QuickCommand('\x18', true);
                  }}
                >
                  <Square size={14} /> Abort
                </button>
              )}

              {isWnr1 && isConnected && (
                <>
                  <button
                    className="tool-btn"
                    onClick={() => void sendWnr1QuickCommand('?', true)}
                    title="Query live WNR1 status & position (?)"
                  >
                    <HelpCircle size={13} /> ?
                  </button>
                  <button
                    className="tool-btn"
                    onClick={() => void sendWnr1QuickCommand('M84', false)}
                    title="De-energize 28BYJ-48 coils (M84)"
                  >
                    <PowerOff size={13} /> M84
                  </button>
                  <button
                    className="tool-btn danger"
                    onClick={() => {
                      streamerRef.current.abort();
                      void sendWnr1QuickCommand('\x18', true);
                    }}
                    title="WNR1 Immediate Emergency Stop (Ctrl-X / 0x18)"
                  >
                    <AlertOctagon size={13} /> E-STOP
                  </button>
                </>
              )}
            </>
          )}
        </div>

        <div className="winder-control-right">
          <button className="tool-btn" onClick={handleCopy}>
            <Copy size={14} /> {copied ? 'Copied!' : 'Copy'}
          </button>
          <button className="tool-btn primary-subtle" onClick={handleDownload}>
            <Download size={14} /> .gcode
          </button>
        </div>
      </div>

      {(status.lastResponse || status.errorMessage || status.state === 'streaming' || status.state === 'paused') && (
        <div className={`winder-status-strip ${status.state === 'error' ? 'error' : ''}`}>
          <span>
            Status: <strong>{status.state.toUpperCase()}</strong>
            {status.portLabel ? ` (${status.portLabel})` : ''}
            {status.errorMessage ? ` — ${status.errorMessage}` : ''}
            {status.lastResponse ? ` · ${status.lastResponse}` : ''}
          </span>
          {status.totalLines > 0 && (
            <span className="mono-badge">
              {status.currentLine}/{status.totalLines} ({progressPct}%)
            </span>
          )}
        </div>
      )}

      <div className="gcode-split">
        <div className="layer-table-pane">
          <div className="pane-header">
            <span>
              {result.motorDiagram
                ? `Tooth Schedule (${result.motorDiagram.scheme.slots} Teeth · ${result.motorDiagram.scheme.notation})`
                : `Winding Schedule (${result.winding.totalLayers} Layers)`}
            </span>
            <span className="mono-badge">
              Est. {Math.floor(result.gcode.estimatedDurationSec / 60)}m{' '}
              {Math.round(result.gcode.estimatedDurationSec % 60)}s
            </span>
          </div>
          <div className="table-scroll">
            {result.motorDiagram ? (
              <table className="layer-table">
                <thead>
                  <tr>
                    <th>Tooth</th>
                    <th>Phase</th>
                    <th>Dir</th>
                    <th>Turns</th>
                    <th>Angle</th>
                  </tr>
                </thead>
                <tbody>
                  {result.motorDiagram.scheme.teeth.map((tooth) => (
                    <tr key={tooth.toothIndex}>
                      <td>T{tooth.toothIndex + 1}</td>
                      <td>
                        <strong>{tooth.label}</strong> (Ph {tooth.phase})
                      </td>
                      <td>{tooth.direction > 0 ? 'CW' : 'CCW'}</td>
                      <td>{tooth.turns}</td>
                      <td>{tooth.mechanicalAngleDeg.toFixed(0)}°</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <table className="layer-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Dir</th>
                    <th>Turns</th>
                    <th>Mean Ø</th>
                    <th>Wire</th>
                  </tr>
                </thead>
                <tbody>
                  {result.winding.layers.map((layer) => (
                    <tr key={layer.layerIndex}>
                      <td>{layer.layerIndex + 1}</td>
                      <td>{layer.direction > 0 ? 'L → R' : 'R → L'}</td>
                      <td>{layer.turns}</td>
                      <td>{layer.meanDiameterMm.toFixed(2)} mm</td>
                      <td>{(layer.wireLengthMm / 1000).toFixed(2)} m</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        <div className="gcode-code-pane">
          <div className="pane-header">
            <span>
              {isWnr1 ? 'WNR1 Protocol Program' : 'G-Code Program'} ({result.gcode.lines.length} lines)
            </span>
            <span className="mono-badge">
              {isWnr1
                ? 'A=deg · X=mm · S=RPM · F=mm/min'
                : `${result.gcode.profile.spindleAxis}=Spindle · ${result.gcode.profile.traverseAxis}=Traverse`}
            </span>
          </div>
          <pre className="gcode-pre">{result.gcode.code}</pre>
        </div>
      </div>
    </div>
  );
};
