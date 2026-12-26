import React, { useMemo } from 'react';
import type { DeviceGenerator, ParameterField, WinderMachineSpec } from '@emdgen/core';
import { Lock, RotateCcw, ShieldCheck } from 'lucide-react';

interface ParameterPanelProps {
  generator: DeviceGenerator;
  machine: WinderMachineSpec;
  parameters: ParameterField[];
  params: Record<string, unknown>;
  onChange: (key: string, value: unknown) => void;
  onApplyPreset: (presetId: string) => void;
  onReset: () => void;
}

export const ParameterPanel: React.FC<ParameterPanelProps> = ({
  generator,
  machine,
  parameters,
  params,
  onChange,
  onApplyPreset,
  onReset,
}) => {
  const groups = useMemo(() => {
    const map = new Map<string, ParameterField[]>();
    for (const field of parameters) {
      const list = map.get(field.group) ?? [];
      list.push(field);
      map.set(field.group, list);
    }
    return Array.from(map.entries());
  }, [parameters]);

  const windingMode = String(params.windingMode ?? 'fill_bobbin');
  const lim = machine.limits;
  const isConstrained = machine.id !== 'design_only';

  return (
    <aside className="panel panel-left">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">Parameters</h2>
          <p className="panel-subtitle">{generator.name}</p>
        </div>
        <button className="icon-btn" onClick={onReset} title="Reset to default parameters">
          <RotateCcw size={14} />
        </button>
      </div>

      <div className="panel-scroll">
        {/* Active Winder Machine Envelope Card */}
        <div className={`machine-limit-card ${isConstrained ? 'constrained' : ''}`}>
          <div className="machine-card-head">
            <span className="machine-card-title">
              {isConstrained ? <Lock size={12} /> : <ShieldCheck size={12} />}
              {machine.shortName} Limits
            </span>
            <span className="machine-proto-badge">{machine.protocol === 'wnr1' ? 'WNR1 ESP32' : 'G-Code'}</span>
          </div>
          <div className="machine-specs-grid">
            <span>Max OD: <strong>Ø{lim.maxWorkpieceOdMm} mm</strong></span>
            <span>Max Width: <strong>{lim.maxWindingLengthMm} mm</strong></span>
            <span>Wire: <strong>AWG {lim.minWireAwg}–{lim.maxWireAwg}</strong></span>
            <span>Spindle: <strong>≤{lim.maxSpindleRpm} RPM</strong></span>
          </div>
          <div className="machine-axes-line">{machine.axesSummary}</div>
        </div>

        <div className="preset-block">
          <span className="group-label">Quick Presets</span>
          <div className="preset-grid">
            {generator.presets.map((preset) => (
              <button
                key={preset.id}
                className="preset-chip"
                onClick={() => onApplyPreset(preset.id)}
                title={preset.description}
              >
                {preset.name}
              </button>
            ))}
          </div>
        </div>

        {groups.map(([groupName, fields]) => (
          <section key={groupName} className="param-group">
            <h3 className="group-label">{groupName}</h3>
            <div className="param-list">
              {fields.map((field) => {
                // Hide non-applicable winding/architecture fields to keep inspector uncluttered
                if (field.key === 'targetTurns' && windingMode !== 'target_turns') return null;
                if (field.key === 'fillRatioLimit' && windingMode !== 'fill_bobbin') return null;
                if (field.key === 'turnsPerTooth' && windingMode !== 'target_turns') return null;
                if (field.key === 'slotFillLimit' && windingMode !== 'fill_slot') return null;
                if (field.key === 'magnetGrade' && params.stepperType === 'variable_reluctance') return null;

                const val = params[field.key] ?? field.defaultValue;

                if (field.type === 'select') {
                  return (
                    <label key={field.key} className="param-field" title={field.description}>
                      <div className="param-label-row">
                        <span className="param-label">{field.label}</span>
                        {isConstrained && field.machineLimitNote && (
                          <span className="limit-pill">{field.machineLimitNote}</span>
                        )}
                      </div>
                      <select
                        className="param-select"
                        value={String(val)}
                        onChange={(e) => {
                          const raw = e.target.value;
                          const isNumOption = typeof field.defaultValue === 'number';
                          onChange(field.key, isNumOption ? Number(raw) : raw);
                        }}
                      >
                        {field.options?.map((opt) => (
                          <option
                            key={String(opt.value)}
                            value={String(opt.value)}
                            disabled={Boolean(opt.disabled)}
                          >
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  );
                }

                if (field.type === 'boolean') {
                  return (
                    <label key={field.key} className="param-toggle" title={field.description}>
                      <div>
                        <span className="param-label">{field.label}</span>
                        {isConstrained && field.machineLimitNote && (
                          <div className="param-subnote">{field.machineLimitNote}</div>
                        )}
                      </div>
                      <input
                        type="checkbox"
                        checked={Boolean(val)}
                        onChange={(e) => onChange(field.key, e.target.checked)}
                      />
                    </label>
                  );
                }

                // Numeric field with synchronized range + number input clamped to machine limits
                const numVal = Number(val);
                const atLimit =
                  isConstrained &&
                  field.machineLimitNote &&
                  ((field.max !== undefined && numVal >= field.max) ||
                    (field.min !== undefined && numVal <= field.min));

                return (
                  <div key={field.key} className="param-field" title={field.description}>
                    <div className="param-label-row">
                      <span className="param-label">{field.label}</span>
                      <div className="param-num-wrap">
                        <input
                          type="number"
                          className={`param-number ${atLimit ? 'at-limit' : ''}`}
                          value={Number.isFinite(numVal) ? numVal : 0}
                          min={field.min}
                          max={field.max}
                          step={field.step ?? 1}
                          onChange={(e) => {
                            const parsed = parseFloat(e.target.value);
                            if (!Number.isNaN(parsed)) onChange(field.key, parsed);
                          }}
                        />
                        {field.unit && <span className="param-unit">{field.unit}</span>}
                      </div>
                    </div>
                    {field.min !== undefined && field.max !== undefined && (
                      <input
                        type="range"
                        className="param-slider"
                        min={field.min}
                        max={field.max}
                        step={field.step ?? 1}
                        value={Number.isFinite(numVal) ? numVal : field.min}
                        onChange={(e) => onChange(field.key, parseFloat(e.target.value))}
                      />
                    )}
                    {isConstrained && field.machineLimitNote && (
                      <span className={`limit-caption ${atLimit ? 'warn' : ''}`}>
                        {field.machineLimitNote}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </aside>
  );
};
