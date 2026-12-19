import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ElaboratedDesign } from '../compiler/elaborator';
import { WaveformSample } from '../compiler/simulator';

interface WaveformViewProps {
  design: ElaboratedDesign;
  samples: WaveformSample[];
}

export const WaveformView: React.FC<WaveformViewProps> = ({ design, samples }) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [scrollLeft, setScrollLeft] = useState(0);
  const [viewportW, setViewportW] = useState(640);
  const scrollerRef = useRef<HTMLDivElement | null>(null);

  // Reset cursor when switching designs
  useEffect(() => {
    setHoverIdx(null);
    setScrollLeft(0);
  }, [design.topEntity]);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setViewportW(el.clientWidth || 640));
    ro.observe(el);
    setViewportW(el.clientWidth || 640);
    return () => ro.disconnect();
  }, []);

  const signalRows = useMemo(() => {
    const topIds = design.signalOrder.filter((id) => !id.includes('.'));
    return topIds.map((id) => ({
      id,
      info: design.signals.get(id)!,
    }));
  }, [design]);

  if (samples.length === 0 || signalRows.length === 0) {
    return (
      <div style={{ padding: 20, color: '#9d9d9d', fontSize: 12.5 }}>
        No waveform samples yet. Toggle inputs, pulse a clock, or run the testbench to trace transitions.
      </div>
    );
  }

  const colW = Math.max(46, Math.min(78, Math.floor(420 / Math.max(1, samples.length))));
  const rowH = 36;
  const labelW = 134;
  const totalTraceW = samples.length * colW + 20;
  const chartH = 30 + signalRows.length * rowH + 10;

  // Virtualize visible sample columns so even 2500 samples render instantaneously
  const startIdx = Math.max(0, Math.floor(scrollLeft / colW) - 2);
  const endIdx = Math.min(samples.length, Math.ceil((scrollLeft + viewportW) / colW) + 3);
  const visibleIndices: number[] = [];
  for (let i = startIdx; i < endIdx; i++) visibleIndices.push(i);

  const activeSampleIdx = hoverIdx !== null && hoverIdx < samples.length ? hoverIdx : samples.length - 1;
  const activeSample = samples[activeSampleIdx];

  const valueColor = (v: string): string => {
    const up = v.toUpperCase();
    if (up === '1' || up === 'H' || up === 'TRUE') return '#89d185';
    if (up === 'Z') return '#c586c0';
    if (up.includes('X') || up.includes('W')) return '#f48771';
    if (up.includes('U')) return '#dcdcaa';
    return '#9cdcfe';
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', background: '#1e1e1e' }}>
      <div
        style={{
          padding: '6px 12px',
          background: '#252526',
          borderBottom: '1px solid #333333',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          fontSize: 11,
          color: '#9d9d9d',
        }}
      >
        <span>{samples.length} samples</span>
        <span className="mono" style={{ color: '#9cdcfe' }}>
          Cursor @ {activeSample.timeLabel}
        </span>
      </div>

      <div style={{ flex: 1, display: 'flex', overflow: 'hidden' }}>
        {/* Pinned left signal label rail (stays visible while scrolling horizontally) */}
        <div
          style={{
            width: labelW,
            minWidth: labelW,
            background: '#1e1e1e',
            borderRight: '1px solid #333333',
            overflow: 'hidden',
          }}
        >
          <svg width={labelW} height={chartH} style={{ display: 'block' }}>
            <rect x={0} y={0} width={labelW} height={26} fill="#252526" />
            <line x1={0} y1={26} x2={labelW} y2={26} stroke="#333333" />
            <text x={10} y={17} fill="#9d9d9d" fontSize="10.5" fontWeight="700">
              SIGNAL
            </text>
            {signalRows.map(({ id, info }, rIdx) => {
              const topY = 28 + rIdx * rowH;
              const curVal = activeSample.values[id] ?? 'U';
              const modeTag = info.kind === 'port' ? info.mode?.toUpperCase() : 'SIG';
              const shortVal = curVal.length > 9 ? `${curVal.slice(0, 8)}…` : curVal;
              return (
                <g key={id}>
                  <line x1={0} y1={topY + rowH} x2={labelW} y2={topY + rowH} stroke="#262626" />
                  <text x={10} y={topY + 15} fill="#d4d4d4" fontSize="11" fontWeight="600">
                    {info.name.length > 14 ? `${info.name.slice(0, 13)}…` : info.name}
                  </text>
                  <text x={10} y={topY + 28} fill="#858585" fontSize="9.5" fontFamily="var(--font-mono)">
                    {modeTag} = <tspan fill={valueColor(curVal)}>{shortVal}</tspan>
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        {/* Scrollable virtualized trace canvas */}
        <div
          ref={scrollerRef}
          onScroll={(e) => setScrollLeft(e.currentTarget.scrollLeft)}
          style={{ flex: 1, overflow: 'auto' }}
        >
          <svg width={totalTraceW} height={chartH} style={{ display: 'block' }}>
            <rect x={0} y={0} width={totalTraceW} height={26} fill="#252526" />
            <line x1={0} y1={26} x2={totalTraceW} y2={26} stroke="#333333" />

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
                    fill={isHovered ? 'rgba(255, 255, 255, 0.05)' : 'transparent'}
                  />
                  <line x1={x} y1={0} x2={x} y2={chartH} stroke="#2b2b2b" strokeDasharray="3 3" />
                  <text
                    x={x + colW / 2}
                    y={17}
                    textAnchor="middle"
                    fill={isHovered ? '#ffffff' : '#858585'}
                    fontSize="9.5"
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

              return (
                <g key={id} pointerEvents="none">
                  <line x1={0} y1={topY + rowH} x2={totalTraceW} y2={topY + rowH} stroke="#262626" />
                  {isSingleBit
                    ? visibleIndices.map((i) => {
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
                            ? '#4caf50'
                            : v === '0' || v === 'L' || v === 'FALSE'
                            ? '#6e7681'
                            : v === 'Z'
                            ? '#c586c0'
                            : v === 'X' || v === 'W'
                            ? '#f44747'
                            : '#cca700';

                        return (
                          <g key={i}>
                            {i > 0 && prevY !== y && (
                              <line x1={x} y1={prevY} x2={x} y2={y} stroke={color} strokeWidth={1.8} />
                            )}
                            <line x1={x} y1={y} x2={x + colW} y2={y} stroke={color} strokeWidth={2} />
                          </g>
                        );
                      })
                    : visibleIndices.map((i) => {
                        const x = i * colW;
                        const v = samples[i].values[id] ?? 'U';
                        const prevV = i > 0 ? samples[i - 1].values[id] : undefined;
                        const nextV = i + 1 < samples.length ? samples[i + 1].values[id] : undefined;
                        const up = v.toUpperCase();
                        const hasErr = up.includes('X') || up.includes('W');
                        const hasU = up.includes('U');
                        const allZ = up.length > 0 && [...up].every((c) => c === 'Z');
                        const stroke = hasErr ? '#f44747' : hasU ? '#cca700' : allZ ? '#c586c0' : '#569cd6';
                        const fill = hasErr
                          ? 'rgba(244, 71, 71, 0.1)'
                          : hasU
                          ? 'rgba(204, 167, 0, 0.1)'
                          : allZ
                          ? 'rgba(197, 134, 192, 0.1)'
                          : 'rgba(86, 156, 214, 0.1)';
                        const samePrev = prevV === v;
                        const sameNext = nextV === v;
                        const lx = samePrev ? x : x + 6;
                        const rx = sameNext ? x + colW : x + colW - 6;
                        const pts = samePrev && sameNext
                          ? `${x},${hiY} ${x + colW},${hiY} ${x + colW},${loY} ${x},${loY}`
                          : `${samePrev ? x : x + 2},${midY} ${lx},${hiY} ${rx},${hiY} ${sameNext ? x + colW : x + colW - 2},${midY} ${rx},${loY} ${lx},${loY}`;
                        return (
                          <g key={i}>
                            <polygon points={pts} fill={fill} stroke={stroke} strokeWidth={1.3} />
                            {!samePrev && (
                              <text
                                x={x + colW / 2}
                                y={midY + 3.5}
                                textAnchor="middle"
                                fill="#d4d4d4"
                                fontSize="9.5"
                                fontFamily="var(--font-mono)"
                              >
                                {v.length > 6 ? `${v.slice(0, 5)}…` : v}
                              </text>
                            )}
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
