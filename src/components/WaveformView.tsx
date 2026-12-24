import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Download, ZoomIn, ZoomOut } from 'lucide-react';
import { ElaboratedDesign } from '../compiler/elaborator';
import { WaveformSample } from '../compiler/simulator';
import { SignalInfo } from '../compiler/types';

type Radix = 'bin' | 'hex' | 'dec';

interface WaveformViewProps {
  design: ElaboratedDesign;
  samples: WaveformSample[];
  truncated?: boolean;
  resetKey?: string;
}

function formatBusValue(raw: string, radix: Radix, isSigned: boolean): string {
  if (radix === 'bin' || !/^[01]+$/.test(raw) || raw.length <= 1) return raw;
  try {
    let val = BigInt(`0b${raw}`);
    if (radix === 'hex') {
      const hexDigits = Math.ceil(raw.length / 4);
      return `0x${val.toString(16).toUpperCase().padStart(hexDigits, '0')}`;
    }
    if (isSigned && raw[0] === '1') {
      val -= 1n << BigInt(raw.length);
    }
    return val.toString(10);
  } catch {
    return raw;
  }
}

function vcdValue(raw: string, width: number, isVector: boolean): string {
  const up = raw.trim().toUpperCase();
  if (!isVector) {
    if (up === 'TRUE') return '1';
    if (up === 'FALSE') return '0';
    if (up === 'H') return '1';
    if (up === 'L') return '0';
    if (up === 'U' || up === 'W' || up === '-') return 'x';
    if (up === 'Z') return 'z';
    return up === '1' || up === '0' ? up : 'x';
  }
  const bits = up
    .split('')
    .map((c) => (c === '1' || c === 'H' ? '1' : c === '0' || c === 'L' ? '0' : c === 'Z' ? 'z' : 'x'))
    .join('');
  return `b${bits.padStart(width, '0')}`;
}

export const WaveformView: React.FC<WaveformViewProps> = ({
  design,
  samples,
  truncated = false,
  resetKey,
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [scrollLeft, setScrollLeft] = useState(0);
  const [viewportW, setViewportW] = useState(640);
  const [zoomScale, setZoomScale] = useState(1);
  const [radix, setRadix] = useState<Radix>('bin');
  const [showInternal, setShowInternal] = useState(false);

  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const labelRailRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);

  // Reset cursor and real DOM scroll offsets when switching designs or tabs
  useEffect(() => {
    setHoverIdx(null);
    setScrollLeft(0);
    if (scrollerRef.current) {
      scrollerRef.current.scrollLeft = 0;
      scrollerRef.current.scrollTop = 0;
    }
    if (labelRailRef.current) {
      labelRailRef.current.scrollTop = 0;
    }
  }, [design.topEntity, resetKey]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setViewportW(el.clientWidth || 640));
    ro.observe(el);
    setViewportW(el.clientWidth || 640);
    return () => ro.disconnect();
  }, []);

  const hasInternalSignals = useMemo(
    () => design.signalOrder.some((id) => id.includes('.')),
    [design.signalOrder]
  );

  const signalRows = useMemo(() => {
    const ids = showInternal
      ? design.signalOrder
      : design.signalOrder.filter((id) => !id.includes('.'));
    const out: { id: string; info: SignalInfo }[] = [];
    for (const id of ids) {
      const info = design.signals.get(id);
      if (info) out.push({ id, info });
    }
    return out;
  }, [design, showInternal]);

  if (samples.length === 0 || signalRows.length === 0) {
    return (
      <div style={{ padding: 20, color: '#9d9d9d', fontSize: 12.5 }}>
        No waveform samples yet. Toggle inputs, pulse a clock, or run the testbench to trace transitions.
      </div>
    );
  }

  const baseColW = Math.max(46, Math.min(78, Math.floor(420 / Math.max(1, samples.length))));
  const colW = Math.max(24, Math.min(180, Math.round(baseColW * zoomScale)));
  const rowH = 36;
  const labelW = 148;
  const totalTraceW = samples.length * colW + 20;
  const chartH = 30 + signalRows.length * rowH + 10;

  // Virtualize visible sample columns so even 2500 samples render instantaneously
  const startIdx = Math.max(0, Math.floor(scrollLeft / colW) - 2);
  const endIdx = Math.min(samples.length, Math.ceil((scrollLeft + viewportW) / colW) + 3);
  const visibleIndices: number[] = [];
  for (let i = startIdx; i < endIdx; i++) visibleIndices.push(i);

  const activeSampleIdx =
    hoverIdx !== null && hoverIdx < samples.length ? hoverIdx : samples.length - 1;
  const activeSample = samples[activeSampleIdx];

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const nextLeft = e.currentTarget.scrollLeft;
    const nextTop = e.currentTarget.scrollTop;
    // Sync vertical scroll immediately so pinned labels stay aligned with traces
    if (labelRailRef.current) {
      labelRailRef.current.scrollTop = nextTop;
    }
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      setScrollLeft(nextLeft);
    });
  };

  const handleExportVcd = () => {
    const lines: string[] = [
      '$version VHDL Studio 2.0.0 $end',
      '$timescale 1fs $end',
      `$scope module ${design.topEntity || 'top'} $end`,
    ];
    const idCodes = new Map<string, string>();
    signalRows.forEach(({ id, info }, idx) => {
      const code = `!${idx}`;
      idCodes.set(id, code);
      const kind = info.isVector ? 'reg' : 'wire';
      const safeName = info.fullName.replace(/\s+/g, '_');
      lines.push(`$var ${kind} ${Math.max(1, info.width)} ${code} ${safeName} $end`);
    });
    lines.push('$upscope $end', '$enddefinitions $end');
    for (const samp of samples) {
      lines.push(`#${samp.timeFs.toString()}`);
      for (const { id, info } of signalRows) {
        const raw = samp.values[id] ?? 'U';
        const v = vcdValue(raw, Math.max(1, info.width), info.isVector);
        const code = idCodes.get(id)!;
        lines.push(info.isVector ? `${v} ${code}` : `${v}${code}`);
      }
    }
    const content = lines.join('\n');
    const filename = `${design.topEntity || 'circuit'}.vcd`;
    if (window.vhdlAndroid?.saveFile) {
      window.vhdlAndroid.saveFile(filename, 'text/plain', content);
      return;
    }
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const valueColor = (v: string): string => {
    const up = v.toUpperCase();
    if (up === '1' || up === 'H' || up === 'TRUE') return 'var(--logic-1)';
    if (up.length > 0 && [...up].every((c) => c === 'Z')) return 'var(--logic-z)';
    if (up.includes('X') || up.includes('W')) return 'var(--logic-x)';
    if (up.includes('U')) return 'var(--logic-u)';
    return 'var(--logic-bus)';
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', background: 'var(--oled-bg)' }}>
      <div
        style={{
          padding: '4px 10px',
          background: 'var(--chassis-1)',
          borderBottom: '1px solid var(--seam)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          fontSize: 10.5,
          fontFamily: 'var(--font-mono)',
          color: 'var(--ink-2)',
          flexWrap: 'wrap',
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span>{signalRows.length} CH · {samples.length} SAMP</span>
          {truncated && (
            <span
              className="pill pill-warn"
              title="Waveform recording reached the 2,500-sample cap; later transitions are not shown."
            >
              <AlertTriangle size={10} /> CAP 2500
            </span>
          )}
          <span className="mono" style={{ color: 'var(--logic-1)', fontWeight: 700 }}>
            T {activeSample.timeLabel}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <select
            className="select-compact"
            aria-label="Bus display radix"
            value={radix}
            onChange={(e) => setRadix(e.target.value as Radix)}
            style={{ fontSize: 10.5, padding: '1px 4px' }}
          >
            <option value="bin">BIN</option>
            <option value="hex">HEX</option>
            <option value="dec">DEC</option>
          </select>
          {hasInternalSignals && (
            <button
              className={`btn btn-xs ${showInternal ? 'active-toggle' : ''}`}
              onClick={() => setShowInternal((v) => !v)}
              title="Show or hide internal hierarchy signals"
            >
              Internal
            </button>
          )}
          <button
            className="btn btn-xs"
            onClick={() => setZoomScale((z) => Math.max(0.4, +(z - 0.25).toFixed(2)))}
            title="Zoom out time axis"
            aria-label="Zoom out waveform"
          >
            <ZoomOut size={11} />
          </button>
          <button
            className="btn btn-xs"
            onClick={() => setZoomScale((z) => Math.min(3, +(z + 0.25).toFixed(2)))}
            title="Zoom in time axis"
            aria-label="Zoom in waveform"
          >
            <ZoomIn size={11} />
          </button>
          <button
            className="btn btn-xs"
            onClick={handleExportVcd}
            title="Export waveform as VCD (GTKWave compatible)"
          >
            <Download size={10} /> VCD
          </button>
        </div>
      </div>

      <div style={{ flex: 1, display: 'flex', overflow: 'hidden', minHeight: 0 }}>
        {/* Pinned left signal label rail (vertically scroll-synced with trace canvas) */}
        <div
          ref={labelRailRef}
          style={{
            width: labelW,
            minWidth: labelW,
            background: 'var(--chassis-0)',
            borderRight: '1px solid var(--seam-hi)',
            overflow: 'hidden',
          }}
        >
          <svg width={labelW} height={chartH} style={{ display: 'block' }}>
            <rect x={0} y={0} width={labelW} height={26} fill="var(--chassis-1)" />
            <line x1={0} y1={26} x2={labelW} y2={26} stroke="var(--seam)" />
            <text x={10} y={17} fill="var(--ink-2)" fontSize="9.5" fontWeight="700" fontFamily="var(--font-mono)" letterSpacing="0.08em">
              CHANNEL
            </text>
            {signalRows.map(({ id, info }, rIdx) => {
              const topY = 28 + rIdx * rowH;
              const rawVal = activeSample.values[id] ?? 'U';
              const dispVal = info.isVector
                ? formatBusValue(rawVal, radix, info.type.vectorKind === 'signed')
                : rawVal;
              const modeTag = info.kind === 'port' ? info.mode?.toUpperCase() : 'SIG';
              const shortVal = dispVal.length > 10 ? `${dispVal.slice(0, 9)}…` : dispVal;
              const dispName = showInternal ? info.fullName : info.name;
              return (
                <g key={id}>
                  <line x1={0} y1={topY + rowH} x2={labelW} y2={topY + rowH} stroke="var(--seam)" />
                  <text x={10} y={topY + 15} fill="var(--ink-0)" fontSize="11" fontWeight="700" fontFamily="var(--font-mono)">
                    {dispName.length > 17 ? `${dispName.slice(0, 16)}…` : dispName}
                  </text>
                  <text x={10} y={topY + 28} fill="var(--ink-2)" fontSize="9" fontFamily="var(--font-mono)">
                    {modeTag} · <tspan fill={valueColor(rawVal)} fontWeight="700">{shortVal}</tspan>
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        {/* Scrollable virtualized OLED scope trace canvas */}
        <div
          ref={scrollerRef}
          onScroll={handleScroll}
          style={{ flex: 1, overflow: 'auto', minHeight: 0, background: 'var(--oled-bg)' }}
        >
          <svg width={totalTraceW} height={chartH} style={{ display: 'block' }}>
            <rect x={0} y={0} width={totalTraceW} height={26} fill="var(--chassis-1)" />
            <line x1={0} y1={26} x2={totalTraceW} y2={26} stroke="var(--seam)" />

            {visibleIndices.map((i) => {
              const samp = samples[i];
              const x = i * colW;
              const isHovered = i === activeSampleIdx;
              return (
                <g key={i} onMouseEnter={() => setHoverIdx(i)} style={{ cursor: 'crosshair' }}>
                  <rect
                    x={x}
                    y={0}
                    width={colW}
                    height={chartH}
                    fill={isHovered ? 'rgba(138, 134, 126, 0.12)' : 'transparent'}
                  />
                  <line
                    x1={x}
                    y1={0}
                    x2={x}
                    y2={chartH}
                    stroke={isHovered ? 'var(--trigger-ink)' : 'var(--graticule-color)'}
                    strokeDasharray={isHovered ? undefined : '2 4'}
                  />
                  <text
                    x={x + colW / 2}
                    y={17}
                    textAnchor="middle"
                    fill={isHovered ? 'var(--trigger-ink)' : 'var(--ink-2)'}
                    fontSize="9.5"
                    fontWeight={isHovered ? '700' : '500'}
                    fontFamily="var(--font-mono)"
                  >
                    {samp.timeLabel}
                  </text>
                </g>
              );
            })}

            {signalRows.map(({ id, info }, rIdx) => {
              const topY = 28 + rIdx * rowH;
              const hiY = topY + 7;
              const midY = topY + 18;
              const loY = topY + 29;
              const isSingleBit =
                !info.isVector &&
                (info.type.scalarKind === 'std_logic' ||
                  info.type.scalarKind === 'std_ulogic' ||
                  info.type.scalarKind === 'bit' ||
                  info.type.scalarKind === 'boolean');

              if (isSingleBit) {
                return (
                  <g key={id} pointerEvents="none">
                    <line x1={0} y1={topY + rowH} x2={totalTraceW} y2={topY + rowH} stroke="var(--graticule-color)" />
                    {visibleIndices.map((i) => {
                      const x = i * colW;
                      const v = (samples[i].values[id] ?? 'U').toUpperCase();
                      const prevV = i > 0 ? (samples[i - 1].values[id] ?? 'U').toUpperCase() : v;
                      const toY = (s: string) =>
                        s === '1' || s === 'H' || s === 'TRUE'
                          ? hiY
                          : s === '0' || s === 'L' || s === 'FALSE'
                          ? loY
                          : midY;
                      const y = toY(v);
                      const prevY = toY(prevV);
                      const color =
                        v === '1' || v === 'H' || v === 'TRUE'
                          ? 'var(--logic-1)'
                          : v === '0' || v === 'L' || v === 'FALSE'
                          ? 'var(--logic-0)'
                          : v === 'Z'
                          ? 'var(--logic-z)'
                          : v === 'X' || v === 'W'
                          ? 'var(--logic-x)'
                          : 'var(--logic-u)';

                      return (
                        <g key={i}>
                          {i > 0 && prevY !== y && (
                            <line x1={x} y1={prevY} x2={x} y2={y} stroke={color} strokeWidth={1.8} />
                          )}
                          <line x1={x} y1={y} x2={x + colW} y2={y} stroke={color} strokeWidth={2} />
                        </g>
                      );
                    })}
                  </g>
                );
              }

              // Group consecutive identical vector/bus values within the visible window into continuous spans
              const runs: { start: number; end: number; val: string; hasPrevSame: boolean; hasNextSame: boolean }[] = [];
              for (const i of visibleIndices) {
                const v = samples[i].values[id] ?? 'U';
                const last = runs[runs.length - 1];
                if (last && last.val === v && last.end === i - 1) {
                  last.end = i;
                  last.hasNextSame = i + 1 < samples.length && samples[i + 1].values[id] === v;
                } else {
                  runs.push({
                    start: i,
                    end: i,
                    val: v,
                    hasPrevSame: i > 0 && samples[i - 1].values[id] === v,
                    hasNextSame: i + 1 < samples.length && samples[i + 1].values[id] === v,
                  });
                }
              }

              return (
                <g key={id} pointerEvents="none">
                  <line x1={0} y1={topY + rowH} x2={totalTraceW} y2={topY + rowH} stroke="#262626" />
                  {runs.map((run) => {
                    const x0 = run.start * colW;
                    const x1 = (run.end + 1) * colW;
                    const v = run.val;
                    const up = v.toUpperCase();
                    const hasErr = up.includes('X') || up.includes('W');
                    const hasU = up.includes('U');
                    const allZ = up.length > 0 && [...up].every((c) => c === 'Z');
                    const stroke = hasErr ? 'var(--logic-x)' : hasU ? 'var(--logic-u)' : allZ ? 'var(--logic-z)' : 'var(--logic-bus)';
                    const fill = hasErr
                      ? 'var(--logic-x-dim)'
                      : hasU
                      ? 'var(--logic-u-dim)'
                      : allZ
                      ? 'var(--logic-z-dim)'
                      : 'var(--logic-bus-dim)';
                    const lx = run.hasPrevSame ? x0 : x0 + 6;
                    const rx = run.hasNextSame ? x1 : x1 - 6;
                    const pts = `${run.hasPrevSame ? x0 : x0 + 2},${midY} ${lx},${hiY} ${rx},${hiY} ${run.hasNextSame ? x1 : x1 - 2},${midY} ${rx},${loY} ${lx},${loY}`;
                    const disp = info.isVector
                      ? formatBusValue(v, radix, info.type.vectorKind === 'signed')
                      : v;
                    const maxChars = Math.max(2, Math.floor((x1 - x0 - 12) / 6));
                    const text = disp.length > maxChars ? `${disp.slice(0, maxChars - 1)}…` : disp;
                    return (
                      <g key={run.start}>
                        <polygon points={pts} fill={fill} stroke={stroke} strokeWidth={1.3} />
                        <text
                          x={(x0 + x1) / 2}
                          y={midY + 3.5}
                          textAnchor="middle"
                          fill="var(--ink-0)"
                          fontSize="9.5"
                          fontWeight="600"
                          fontFamily="var(--font-mono)"
                        >
                          {text}
                        </text>
                      </g>
                    );
                  })}
                </g>
              );
            })}
          </svg>
        </div>
      </div>
    </div>
  );
};
