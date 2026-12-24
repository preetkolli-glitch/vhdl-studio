import React from 'react';
import { Pause, Play, RotateCcw, Zap } from 'lucide-react';
import { bitsToInteger } from '../compiler/libraries';
import { ElaboratedDesign } from '../compiler/elaborator';
import { VhdlSimulator } from '../compiler/simulator';

interface HardwareLabBarProps {
  design: ElaboratedDesign;
  simulator: VhdlSimulator | null;
  simTick: number;
  autoClockPort: string | null;
  onToggleAutoClock: (portName: string) => void;
  onSetInput: (portName: string, value: string) => void;
  onPulseClock: (portName: string) => void;
  onResetSim: () => void;
  onRunTestbench: (ns: number) => void;
}

export const HardwareLabBar: React.FC<HardwareLabBarProps> = ({
  design,
  simulator,
  simTick,
  autoClockPort,
  onToggleAutoClock,
  onSetInput,
  onPulseClock,
  onResetSim,
  onRunTestbench,
}) => {
  void simTick;
  if (!design.topEntity) return null;

  const isClockPort = (name: string) =>
    /(^|_)(clk|clock)($|_|[0-9])/i.test(name) && !/(en|enable|rst|reset)/i.test(name);

  if (design.isTestbench) {
    const passes = (simulator?.assertionCount ?? 0) - (simulator?.assertionFailures ?? 0);
    return (
      <div className="hardware-bar" style={{ justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <span className="mono" style={{ fontSize: 10.5, fontWeight: 700, color: 'var(--ink-0)', letterSpacing: '0.06em', textTransform: 'uppercase' }}>
            TB · {design.topEntity}
          </span>
          <button className="btn btn-xs" disabled={!simulator} onClick={() => onRunTestbench(100)}>
            <Play size={10} fill="currentColor" /> 100ns
          </button>
          <button className="btn btn-xs" disabled={!simulator} onClick={() => onRunTestbench(500)}>
            <Play size={10} /> 500ns
          </button>
          <button className="btn btn-xs" disabled={!simulator} onClick={onResetSim}>
            <RotateCcw size={10} /> RST
          </button>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {simulator && simulator.assertionCount > 0 && (
            simulator.assertionFailures === 0 ? (
              <span className="mono" style={{ fontSize: 10.5, fontWeight: 700, color: 'var(--ink-1)', letterSpacing: '0.05em' }}>
                {passes}/{simulator.assertionCount} PASS
              </span>
            ) : (
              <span className="pill pill-err">
                {passes}/{simulator.assertionCount} PASS
              </span>
            )
          )}
        </div>
      </div>
    );
  }

  const inPorts = design.ports.filter((p) => p.mode === 'in' || p.mode === 'inout');
  const outPorts = design.ports.filter((p) => p.mode === 'out' || p.mode === 'buffer' || p.mode === 'inout');

  return (
    <div className="hardware-bar">
      {inPorts.map((port) => {
        const val = simulator ? simulator.getSignalString(port.name) : '0';
        const isClock = isClockPort(port.name);
        const isPortAuto = autoClockPort?.toLowerCase() === port.name.toLowerCase();

        if (port.type.scalarKind === 'boolean') {
          const isTrue = val.toLowerCase() === 'true';
          return (
            <div key={port.name} className="io-chip">
              <span className="mono" style={{ color: 'var(--ink-1)', fontWeight: 700 }}>{port.name}</span>
              <button
                className={`dip-btn ${isTrue ? 'high' : ''}`}
                disabled={!simulator}
                onClick={() => onSetInput(port.name, isTrue ? 'false' : 'true')}
                title={`Toggle boolean input ${port.name}`}
              >
                <span className="dip-track"><span className="dip-thumb" /></span>
                <span>{isTrue ? 'T' : 'F'}</span>
              </button>
            </div>
          );
        }

        if (port.type.scalarKind === 'enum' && port.type.enumLiterals) {
          return (
            <div key={port.name} className="io-chip">
              <span className="mono" style={{ color: 'var(--ink-1)', fontWeight: 700 }}>{port.name}</span>
              <select
                className="select-compact"
                disabled={!simulator}
                value={val}
                onChange={(e) => onSetInput(port.name, e.target.value)}
              >
                {port.type.enumLiterals.map((lit) => (
                  <option key={lit} value={lit}>{lit}</option>
                ))}
              </select>
            </div>
          );
        }

        if (!port.isVector && port.type.scalarKind !== 'integer' && port.type.scalarKind !== 'real') {
          const isHigh = val === '1' || val === 'H';
          const isZ = val.toUpperCase() === 'Z';
          return (
            <div key={port.name} className="io-chip">
              <span className="mono" style={{ color: 'var(--ink-1)', fontWeight: 700 }}>{port.name}</span>
              <button
                className={`dip-btn ${isHigh ? 'high' : ''}`}
                disabled={!simulator}
                onClick={() => onSetInput(port.name, isHigh ? '0' : '1')}
                title={`Toggle ${port.mode === 'inout' ? 'inout' : 'input'} ${port.name}`}
              >
                <span className="dip-track"><span className="dip-thumb" /></span>
                <span>{val}</span>
              </button>
              {port.mode === 'inout' && (
                <button
                  className={`btn btn-xs ${isZ ? 'active-toggle' : ''}`}
                  disabled={!simulator}
                  onClick={() => onSetInput(port.name, 'Z')}
                  title={`Release inout port ${port.name} to high-Z`}
                >
                  Z
                </button>
              )}
              {isClock && (
                <>
                  <button
                    className="btn btn-xs"
                    disabled={!simulator}
                    onClick={() => onPulseClock(port.name)}
                    title="Send 1 rising clock pulse"
                  >
                    <Zap size={10} /> CLK
                  </button>
                  <button
                    className={`btn btn-xs ${isPortAuto ? 'active-toggle' : ''}`}
                    disabled={!simulator}
                    onClick={() => onToggleAutoClock(port.name)}
                    title="Toggle auto-clock"
                  >
                    {isPortAuto ? <Pause size={10} /> : <Play size={10} />}
                  </button>
                </>
              )}
            </div>
          );
        }

        if (port.type.scalarKind === 'integer') {
          const num = parseInt(val, 10) || 0;
          const lo = port.type.rangeLow ?? -2147483648;
          const hi = port.type.rangeHigh ?? 2147483647;
          return (
            <div key={port.name} className="io-chip">
              <span className="mono" style={{ color: 'var(--ink-1)', fontWeight: 700 }}>{port.name}</span>
              <button
                className="btn btn-xs"
                disabled={!simulator || num <= lo}
                onClick={() => onSetInput(port.name, String(Math.max(lo, num - 1)))}
              >
                -
              </button>
              <span className="mono" style={{ color: 'var(--ink-0)', fontWeight: 700 }}>{num}</span>
              <button
                className="btn btn-xs"
                disabled={!simulator || num >= hi}
                onClick={() => onSetInput(port.name, String(Math.min(hi, num + 1)))}
              >
                +
              </button>
            </div>
          );
        }

        if (port.type.scalarKind === 'real') {
          const num = Number(val) || 0;
          return (
            <div key={port.name} className="io-chip">
              <span className="mono" style={{ color: 'var(--ink-1)', fontWeight: 700 }}>{port.name}</span>
              <button className="btn btn-xs" disabled={!simulator} onClick={() => onSetInput(port.name, String(num - 0.5))}>-</button>
              <span className="mono" style={{ color: 'var(--ink-0)', fontWeight: 700 }}>{num}</span>
              <button className="btn btn-xs" disabled={!simulator} onClick={() => onSetInput(port.name, String(num + 0.5))}>+</button>
            </div>
          );
        }

        if (port.width > 8) {
          const hexWidth = Math.ceil(port.width / 4);
          const hexDisplay = /^[01]+$/.test(val)
            ? `0x${BigInt(`0b${val}`).toString(16).toUpperCase().padStart(hexWidth, '0')}`
            : val;
          return (
            <div key={port.name} className="io-chip">
              <span className="mono" style={{ color: 'var(--ink-1)', fontWeight: 700 }}>{port.name}</span>
              <input
                className="select-compact mono"
                style={{ width: 88 }}
                aria-label={`Value for ${port.name} (binary or 0x hex)`}
                defaultValue={hexDisplay}
                key={`${port.name}_${hexDisplay}`}
                disabled={!simulator}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  const raw = e.currentTarget.value.trim();
                  let bitsStr = '';
                  if (/^0x[0-9a-f]+$/i.test(raw)) {
                    bitsStr = BigInt(raw).toString(2).padStart(port.width, '0').slice(-port.width);
                  } else if (/^[01]+$/.test(raw)) {
                    bitsStr = raw.padStart(port.width, '0').slice(-port.width);
                  }
                  if (bitsStr) onSetInput(port.name, bitsStr);
                }}
                onBlur={(e) => {
                  const raw = e.currentTarget.value.trim();
                  if (/^0x[0-9a-f]+$/i.test(raw)) {
                    onSetInput(port.name, BigInt(raw).toString(2).padStart(port.width, '0').slice(-port.width));
                  } else if (/^[01]+$/.test(raw)) {
                    onSetInput(port.name, raw.padStart(port.width, '0').slice(-port.width));
                  }
                }}
                title="Enter 0x hex or binary value and press Enter"
              />
            </div>
          );
        }

        const bits = val.padStart(port.width, '0').slice(-port.width).split('');
        return (
          <div key={port.name} className="io-chip">
            <span className="mono" style={{ color: 'var(--ink-1)', fontWeight: 700 }}>{port.name}</span>
            {bits.map((b, idx) => {
              const toggleBit = () => {
                const next = [...bits];
                next[idx] = b === '1' ? '0' : '1';
                onSetInput(port.name, next.join(''));
              };
              return (
                <button
                  key={idx}
                  disabled={!simulator}
                  className={`switch-btn ${b === '1' ? 'high' : ''}`}
                  onClick={toggleBit}
                >
                  {b}
                </button>
              );
            })}
          </div>
        );
      })}

      {outPorts.map((port) => {
        const val = simulator ? simulator.getSignalString(port.name) : 'U';
        const up = val.toUpperCase();
        const hasErr = up.includes('X') || up.includes('W');
        const hasU = up.includes('U');
        const isZ = up.length > 0 && [...up].every((c) => c === 'Z');
        const isHigh =
          !hasErr &&
          !hasU &&
          !isZ &&
          (up === '1' || up === 'H' || up === 'TRUE' || (val.length > 1 && up.includes('1')));
        const dotCls = hasErr ? 'x' : hasU ? 'u' : isZ ? 'z' : isHigh ? 'high' : '';
        const isSignedVec = port.type.vectorKind === 'signed';
        const decVal =
          port.isVector && /^[01]+$/.test(val)
            ? ` (${bitsToInteger(val.split('') as import('../compiler/types').StdLogic[], isSignedVec)})`
            : '';
        return (
          <div key={port.name} className="led-pill">
            <span className={`led-dot ${dotCls}`} />
            <span style={{ color: 'var(--ink-2)' }}>{port.name}</span>
            <span
              style={{
                color: hasErr
                  ? 'var(--logic-x)'
                  : hasU
                  ? 'var(--logic-u)'
                  : isZ
                  ? 'var(--logic-z)'
                  : isHigh
                  ? 'var(--logic-1)'
                  : 'var(--ink-0)',
              }}
            >
              {val}
              {decVal}
            </span>
          </div>
        );
      })}

      <button
        className="btn btn-xs"
        style={{ marginLeft: 'auto' }}
        disabled={!simulator}
        onClick={onResetSim}
        title="Reset simulation state"
      >
        <RotateCcw size={10} /> RST
      </button>
    </div>
  );
};
