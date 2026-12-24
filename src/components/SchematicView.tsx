import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, Move, ZoomIn, ZoomOut } from 'lucide-react';
import { routeSchematicWires } from '../compiler/router';
import { evaluateSchematicProbe, SchematicGraph, SchematicNode, SchematicPin } from '../compiler/schematic';
import { VhdlSimulator } from '../compiler/simulator';

interface SchematicViewProps {
  graph: SchematicGraph;
  simulator: VhdlSimulator | null;
  simTick: number;
  gateLevel: boolean;
  onToggleGateLevel: () => void;
  onToggleInput: (portName: string) => void;
  touchPanDefault?: boolean;
  highlightQuery?: string;
  showMinimap?: boolean;
  svgRef?: React.MutableRefObject<SVGSVGElement | null>;
  hideToolbar?: boolean;
  fitTrigger?: string | number;
}

function getPinPos(node: SchematicNode, pin: SchematicPin): { x: number; y: number } {
  if (pin.side === 'bottom') {
    const yOffset = node.kind === 'mux' ? node.height - 7 : node.height;
    return { x: node.x + node.width / 2, y: node.y + yOffset };
  }
  if (pin.side === 'top') {
    return { x: node.x + node.width / 2, y: node.y };
  }
  const sameSide = (pin.side === 'left' ? node.inputs : node.outputs).filter(
    (p) => p.side === pin.side
  );
  const idx = Math.max(0, sameSide.findIndex((p) => p.id === pin.id));
  const count = Math.max(1, sameSide.length);
  const step = node.height / (count + 1);
  return {
    x: pin.side === 'left' ? node.x : node.x + node.width,
    y: node.y + step * (idx + 1),
  };
}

function wireColor(val: string): { stroke: string; glowFill: string; dash?: string; text: string } {
  const up = val.trim().toUpperCase();
  if (up === '1' || up === 'H') {
    return { stroke: 'var(--logic-1)', glowFill: 'var(--logic-1-dim)', text: 'var(--logic-1)' };
  }
  if (up === '0' || up === 'L') {
    return { stroke: 'var(--logic-0)', glowFill: 'rgba(100, 106, 112, 0.2)', text: 'var(--ink-2)' };
  }
  if (up === 'Z') {
    return { stroke: 'var(--logic-z)', glowFill: 'var(--logic-z-dim)', dash: '5 4', text: 'var(--logic-z)' };
  }
  if (up.includes('X') || up.includes('W')) {
    return { stroke: 'var(--logic-x)', glowFill: 'var(--logic-x-dim)', text: 'var(--logic-x)' };
  }
  if (up.includes('U')) {
    return { stroke: 'var(--logic-u)', glowFill: 'var(--logic-u-dim)', text: 'var(--logic-u)' };
  }
  if (/^[01]+$/.test(up)) {
    const hasOne = up.includes('1');
    return {
      stroke: hasOne ? 'var(--logic-bus)' : 'var(--logic-0)',
      glowFill: hasOne ? 'var(--logic-bus-dim)' : 'rgba(100, 106, 112, 0.2)',
      text: hasOne ? 'var(--logic-bus)' : 'var(--ink-2)',
    };
  }
  return { stroke: 'var(--logic-bus)', glowFill: 'var(--logic-bus-dim)', text: 'var(--logic-bus)' };
}

function renderGateShape(node: SchematicNode, active: boolean) {
  const { x, y, width: w, height: h, kind } = node;
  const fill = active ? 'var(--gate-fill-hi)' : 'var(--gate-fill)';
  const stroke = active ? 'var(--gate-stroke-hi)' : 'var(--gate-stroke)';
  const cy = y + h / 2;

  switch (kind) {
    case 'gate_and':
    case 'gate_nand': {
      const bubble = kind === 'gate_nand';
      const leadL = 10;
      const bodyX = x + leadL;
      const outEdge = x + w - (bubble ? 12 : 4);
      const bodyW = outEdge - bodyX;
      const arcStart = bodyX + bodyW * 0.48;
      const rx = outEdge - arcStart;
      const ry = h / 2;
      const d = `M ${bodyX},${y} H ${arcStart} A ${rx},${ry} 0 0,1 ${arcStart},${y + h} H ${bodyX} Z`;
      return (
        <g>
          {/* Input lead stubs */}
          {node.inputs.map((pin) => {
            const pt = getPinPos(node, pin);
            return <line key={pin.id} x1={x} y1={pt.y} x2={bodyX} y2={pt.y} stroke={stroke} strokeWidth={1.7} />;
          })}
          {/* Output lead stub */}
          <line x1={bubble ? outEdge + 8 : outEdge} y1={cy} x2={x + w} y2={cy} stroke={stroke} strokeWidth={1.7} />
          <path d={d} fill={fill} stroke={stroke} strokeWidth={1.9} strokeLinejoin="round" />
          {bubble && (
            <circle cx={outEdge + 4.5} cy={cy} r={4.5} fill="var(--oled-bg)" stroke={stroke} strokeWidth={1.9} />
          )}
          <text x={bodyX + bodyW * 0.44} y={cy + 3.5} textAnchor="middle" fill="var(--ink-0)" fontSize="10" fontWeight="700" fontFamily="var(--font-mono)" letterSpacing="0.04em">
            {node.label}
          </text>
        </g>
      );
    }

    case 'gate_or':
    case 'gate_nor':
    case 'gate_xor':
    case 'gate_xnor': {
      const bubble = kind === 'gate_nor' || kind === 'gate_xnor';
      const isXor = kind === 'gate_xor' || kind === 'gate_xnor';
      const leadL = isXor ? 15 : 10;
      const bodyX = x + leadL;
      const outTip = x + w - (bubble ? 12 : 4);
      const bodyW = outTip - bodyX;
      const ctrlBackX = bodyX + Math.min(18, bodyW * 0.28);
      const ctrlTopX = bodyX + bodyW * 0.56;
      const d = `M ${bodyX},${y} Q ${ctrlTopX},${y} ${outTip},${cy} Q ${ctrlTopX},${y + h} ${bodyX},${y + h} Q ${ctrlBackX},${cy} ${bodyX},${y} Z`;

      // Exact x(t) along quadratic back curve P0=(bodyX, y), P1=(ctrlBackX, cy), P2=(bodyX, y+h)
      const backCurveX = (py: number): number => {
        const t = Math.max(0, Math.min(1, (py - y) / h));
        const base = isXor ? bodyX - 7 : bodyX;
        const ctrl = isXor ? ctrlBackX - 7 : ctrlBackX;
        return (1 - t) * (1 - t) * base + 2 * (1 - t) * t * ctrl + t * t * base;
      };

      return (
        <g>
          {/* Pin leads terminating flush onto the curved input arc */}
          {node.inputs.map((pin) => {
            const pt = getPinPos(node, pin);
            return (
              <line
                key={pin.id}
                x1={x}
                y1={pt.y}
                x2={backCurveX(pt.y)}
                y2={pt.y}
                stroke={stroke}
                strokeWidth={1.7}
              />
            );
          })}
          {/* Output lead */}
          <line x1={bubble ? outTip + 8 : outTip} y1={cy} x2={x + w} y2={cy} stroke={stroke} strokeWidth={1.7} />
          {isXor && (
            <path
              d={`M ${bodyX - 7},${y} Q ${ctrlBackX - 7},${cy} ${bodyX - 7},${y + h}`}
              fill="none"
              stroke={stroke}
              strokeWidth={1.9}
              strokeLinecap="round"
            />
          )}
          <path d={d} fill={fill} stroke={stroke} strokeWidth={1.9} strokeLinejoin="round" />
          {bubble && (
            <circle cx={outTip + 4.5} cy={cy} r={4.5} fill="var(--oled-bg)" stroke={stroke} strokeWidth={1.9} />
          )}
          <text x={bodyX + bodyW * 0.46} y={cy + 3.5} textAnchor="middle" fill="var(--ink-0)" fontSize="10" fontWeight="700" fontFamily="var(--font-mono)" letterSpacing="0.04em">
            {node.label}
          </text>
        </g>
      );
    }

    case 'gate_not': {
      const triLeft = x + 10;
      const triTip = x + w - 15;
      const triTop = y + 6;
      const triBot = y + h - 6;
      const d = `M ${triLeft},${triTop} L ${triTip},${cy} L ${triLeft},${triBot} Z`;
      return (
        <g>
          <line x1={x} y1={cy} x2={triLeft} y2={cy} stroke={stroke} strokeWidth={1.7} />
          <line x1={triTip + 9} y1={cy} x2={x + w} y2={cy} stroke={stroke} strokeWidth={1.7} />
          <path d={d} fill={fill} stroke={stroke} strokeWidth={1.9} strokeLinejoin="round" />
          <circle cx={triTip + 4.5} cy={cy} r={4.5} fill="var(--oled-bg)" stroke={stroke} strokeWidth={1.9} />
          <text x={triLeft + (triTip - triLeft) * 0.36} y={cy + 3.5} textAnchor="middle" fill="var(--ink-0)" fontSize="9.5" fontWeight="700" fontFamily="var(--font-mono)">
            NOT
          </text>
        </g>
      );
    }

    case 'mux': {
      const d = `M ${x} ${y} L ${x + w} ${y + 14} L ${x + w} ${y + h - 14} L ${x} ${y + h} Z`;
      return (
        <g>
          <path d={d} fill="var(--node-fill)" stroke="var(--logic-z)" strokeWidth={1.8} />
          <text x={x + w / 2} y={cy - 2} textAnchor="middle" fill="var(--ink-0)" fontSize="10.5" fontWeight="700" fontFamily="var(--font-mono)">
            {node.label}
          </text>
          {node.sublabel && (
            <text x={x + w / 2} y={cy + 12} textAnchor="middle" fill="var(--ink-2)" fontSize="9" fontFamily="var(--font-mono)">
              {node.sublabel}
            </text>
          )}
        </g>
      );
    }

    default: {
      const accent =
        kind === 'dff'
          ? 'var(--logic-u)'
          : kind === 'component'
          ? 'var(--syntax-kw)'
          : kind === 'decoder'
          ? 'var(--logic-z)'
          : kind === 'alu'
          ? 'var(--logic-bus)'
          : 'var(--seam-hi)';
      return (
        <g>
          <rect x={x} y={y} width={w} height={h} rx={3} fill="var(--node-fill)" stroke={accent} strokeWidth={1.8} />
          {kind === 'dff' && (() => {
            const clkPin = node.inputs.find((p) => /clk|clock/i.test(p.label));
            const clkY = clkPin ? getPinPos(node, clkPin).y : y + h * 0.5;
            return (
              <polygon
                points={`${x},${clkY - 5} ${x + 10},${clkY} ${x},${clkY + 5}`}
                fill="none"
                stroke="var(--logic-u)"
                strokeWidth={1.5}
              />
            );
          })()}
          <text x={x + w / 2} y={cy - (node.sublabel ? 3 : -4)} textAnchor="middle" fill="var(--ink-0)" fontSize="10.5" fontWeight="700" fontFamily="var(--font-mono)">
            {node.label}
          </text>
          {node.sublabel && (
            <text x={x + w / 2} y={cy + 12} textAnchor="middle" fill="var(--ink-2)" fontSize="9" fontFamily="var(--font-mono)">
              {node.sublabel}
            </text>
          )}
        </g>
      );
    }
  }
}

export const SchematicView: React.FC<SchematicViewProps> = ({
  graph,
  simulator,
  simTick,
  gateLevel,
  onToggleGateLevel,
  onToggleInput,
  touchPanDefault = false,
  highlightQuery = '',
  showMinimap = false,
  svgRef,
  hideToolbar = false,
  fitTrigger,
}) => {
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const [canvasSize, setCanvasSize] = useState<{ w: number; h: number }>({ w: 360, h: 360 });
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [moveMode, setMoveMode] = useState<boolean>(touchPanDefault);
  const [isDraggingCanvas, setIsDraggingCanvas] = useState<boolean>(false);

  const lastTapRef = useRef<{ time: number; x: number; y: number }>({ time: 0, x: 0, y: 0 });
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartRef = useRef<{ dist: number; zoom: number; midX: number; midY: number } | null>(null);
  const dragOriginRef = useRef<{
    pointerId: number;
    ptrX: number;
    ptrY: number;
    panX: number;
    panY: number;
    moved: boolean;
  } | null>(null);
  const rafPanRef = useRef<number | null>(null);
  const pendingPanRef = useRef<{ x: number; y: number } | null>(null);
  const suppressNextDblClickRef = useRef<boolean>(false);

  const clampPan = (px: number, py: number, z: number) => {
    const el = canvasRef.current;
    const maxW = el ? el.clientWidth - 60 : 800;
    const maxH = el ? el.clientHeight - 60 : 600;
    const minX = -graph.width * z + 80;
    const minY = -graph.height * z + 80;
    return {
      x: Math.round(Math.max(minX, Math.min(maxW, px))),
      y: Math.round(Math.max(minY, Math.min(maxH, py))),
    };
  };

  const fitToContainer = () => {
    const el = canvasRef.current;
    if (!el || graph.width <= 0 || graph.height <= 0) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
      return;
    }
    const availW = Math.max(240, el.clientWidth - 24);
    const availH = Math.max(200, el.clientHeight - 24);
    const scaleX = availW / graph.width;
    const scaleY = availH / graph.height;
    const fit = Math.max(0.2, Math.min(1, Number(Math.min(scaleX, scaleY).toFixed(2))));
    const centeredX = Math.max(0, Math.round((el.clientWidth - graph.width * fit) / 2));
    const centeredY = Math.max(0, Math.round((el.clientHeight - graph.height * fit) / 2));
    setZoom(fit);
    setPan({ x: centeredX, y: centeredY });
  };

  useEffect(() => {
    const t = window.setTimeout(() => fitToContainer(), 40);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph.entityName, gateLevel, fitTrigger]);

  // Keep pan inside bounds when container resizes (splitters, sidebar collapse, window resize)
  useEffect(() => {
    const el = canvasRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      setCanvasSize({ w: el.clientWidth || 360, h: el.clientHeight || 360 });
      setPan((cur) => clampPan(cur.x, cur.y, zoom));
    });
    setCanvasSize({ w: el.clientWidth || 360, h: el.clientHeight || 360 });
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph.width, graph.height, zoom]);

  useEffect(() => {
    return () => {
      if (rafPanRef.current !== null) cancelAnimationFrame(rafPanRef.current);
    };
  }, []);

  const zoomAt = (nextZoomRaw: number, anchorX?: number, anchorY?: number) => {
    const el = canvasRef.current;
    const nextZoom = Math.max(0.2, Math.min(2.4, Number(nextZoomRaw.toFixed(2))));
    const ax = anchorX ?? (el ? el.clientWidth / 2 : 200);
    const ay = anchorY ?? (el ? el.clientHeight / 2 : 160);
    setPan((prevPan) => {
      const worldX = (ax - prevPan.x) / zoom;
      const worldY = (ay - prevPan.y) / zoom;
      return clampPan(ax - worldX * nextZoom, ay - worldY * nextZoom, nextZoom);
    });
    setZoom(nextZoom);
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!canvasRef.current) return;
    if (moveMode || e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const rect = canvasRef.current.getBoundingClientRect();
      const delta = e.deltaY < 0 ? 0.12 : -0.12;
      zoomAt(zoom + delta, e.clientX - rect.left, e.clientY - rect.top);
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (activePointersRef.current.size === 2) {
      const pts = [...activePointersRef.current.values()];
      const rect = e.currentTarget.getBoundingClientRect();
      pinchStartRef.current = {
        dist: Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)),
        zoom,
        midX: (pts[0].x + pts[1].x) / 2 - rect.left,
        midY: (pts[0].y + pts[1].y) / 2 - rect.top,
      };
      dragOriginRef.current = null;
      return;
    }

    const now = performance.now();
    const prev = lastTapRef.current;
    const dist = Math.hypot(e.clientX - prev.x, e.clientY - prev.y);
    const isDoubleTapStart = now - prev.time < 340 && dist < 18;
    lastTapRef.current = { time: now, x: e.clientX, y: e.clientY };

    let effectiveMove = moveMode;
    if (isDoubleTapStart) {
      // On mobile (touchPanDefault), double-tap re-fits neatly; on desktop it toggles Move Mode
      if (touchPanDefault) {
        fitToContainer();
        suppressNextDblClickRef.current = true;
        lastTapRef.current = { time: 0, x: 0, y: 0 };
        return;
      }
      effectiveMove = !moveMode;
      setMoveMode(effectiveMove);
      suppressNextDblClickRef.current = true;
      lastTapRef.current = { time: 0, x: 0, y: 0 };
    }

    if (effectiveMove) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setIsDraggingCanvas(true);
      dragOriginRef.current = {
        pointerId: e.pointerId,
        ptrX: e.clientX,
        ptrY: e.clientY,
        panX: pan.x,
        panY: pan.y,
        moved: false,
      };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
    if (activePointersRef.current.size === 2 && pinchStartRef.current) {
      const pts = [...activePointersRef.current.values()];
      const curDist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const scale = curDist / pinchStartRef.current.dist;
      zoomAt(pinchStartRef.current.zoom * scale, pinchStartRef.current.midX, pinchStartRef.current.midY);
      return;
    }

    const drag = dragOriginRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.ptrX;
    const dy = e.clientY - drag.ptrY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
      drag.moved = true;
    }
    pendingPanRef.current = clampPan(drag.panX + dx, drag.panY + dy, zoom);
    if (rafPanRef.current === null) {
      rafPanRef.current = requestAnimationFrame(() => {
        rafPanRef.current = null;
        if (pendingPanRef.current) {
          setPan(pendingPanRef.current);
          pendingPanRef.current = null;
        }
      });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size < 2) {
      pinchStartRef.current = null;
    }
    const drag = dragOriginRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragOriginRef.current = null;
    setIsDraggingCanvas(false);
  };

  const handleDoubleClick = () => {
    if (suppressNextDblClickRef.current) {
      suppressNextDblClickRef.current = false;
      return;
    }
    setMoveMode((m) => !m);
  };

  const routedWires = useMemo(
    () => routeSchematicWires(graph.nodes, graph.edges, graph.width, graph.height, getPinPos),
    [graph]
  );

  // Memoize live VHDL probe evaluation separately from pan/zoom so dragging stays 60fps
  const liveProbes = useMemo(() => {
    const edgeVals = new Map<string, string>();
    const nodeVals = new Map<string, string>();
    const sigVals = new Map<string, string>();
    if (!simulator || simTick < 0) {
      return { edgeVals, nodeVals, sigVals };
    }
    for (const e of graph.edges) {
      edgeVals.set(
        e.id,
        evaluateSchematicProbe(simulator, e.signalId, e.evalExprNode, e.evalSignalMap)
      );
    }
    for (const n of graph.nodes) {
      if (n.kind === 'input_port' || n.kind === 'output_port' || n.kind === 'signal_node') {
        if (n.signalId) sigVals.set(n.id, simulator.getSignalString(n.signalId));
      } else if (n.kind !== 'const') {
        nodeVals.set(
          n.id,
          evaluateSchematicProbe(simulator, n.signalId, n.evalExprNode, n.evalSignalMap)
        );
      }
    }
    return { edgeVals, nodeVals, sigVals };
  }, [graph, simulator, simTick]);

  if (graph.isEmpty) {
    return (
      <div style={{ padding: 24, color: 'var(--ink-2)', fontSize: 13, background: 'var(--oled-bg)', height: '100%' }}>
        <div style={{ fontWeight: 700, color: 'var(--ink-0)', marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
          No Gate Diagram Available
        </div>
        {graph.entityName
          ? `'${graph.entityName}' is a testbench or empty entity. Select a circuit entity (such as AND Gate, Half Adder, or Multiplexer) or open Waveform / Console from the top menu.`
          : 'Write or load a VHDL entity + architecture to generate gate symbols.'}
      </div>
    );
  }

  // Deduplicate tap highlight circles per unique tap coordinate
  const renderedTapKeys = new Set<string>();

  // Signal / module search highlighting (pin-to-pin trace aid on small screens)
  const queryNorm = highlightQuery.trim().toLowerCase();
  const hasHighlight = queryNorm.length > 0;
  const matchedNodeIds = new Set<string>();
  const matchedEdgeIds = new Set<string>();
  if (hasHighlight) {
    for (const n of graph.nodes) {
      const hay = `${n.label} ${n.sublabel ?? ''} ${n.kind} ${n.signalId ?? ''} ${n.inputs.map((p) => p.label).join(' ')} ${n.outputs.map((p) => p.label).join(' ')}`.toLowerCase();
      if (hay.includes(queryNorm)) matchedNodeIds.add(n.id);
    }
    for (const e of graph.edges) {
      const ehay = `${e.label ?? ''} ${e.signalId ?? ''}`.toLowerCase();
      if (ehay.includes(queryNorm) || matchedNodeIds.has(e.fromNode) || matchedNodeIds.has(e.toNode)) {
        matchedEdgeIds.add(e.id);
        matchedNodeIds.add(e.fromNode);
        matchedNodeIds.add(e.toNode);
      }
    }
  }

  const handleMinimapClick = (e: React.PointerEvent<SVGSVGElement>) => {
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const gw = Math.max(1, graph.width);
    const gh = Math.max(1, graph.height);
    const worldX = ((e.clientX - rect.left) / rect.width) * gw;
    const worldY = ((e.clientY - rect.top) / rect.height) * gh;
    setPan(clampPan(canvasSize.w / 2 - worldX * zoom, canvasSize.h / 2 - worldY * zoom, zoom));
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', background: 'var(--oled-bg)' }}>
      {!hideToolbar && (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '5px 10px',
          borderBottom: '1px solid var(--seam)',
          background: 'var(--chassis-0)',
          fontSize: 10.5,
          fontFamily: 'var(--font-mono)',
          gap: 8,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: 'var(--ink-2)', flexWrap: 'wrap' }}>
          <span style={{ color: 'var(--ink-0)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em' }}>{graph.entityName}</span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--logic-1)', display: 'inline-block' }} />
            H
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--logic-0)', display: 'inline-block' }} />
            L
          </span>
          <span style={{ fontSize: 10, color: moveMode ? 'var(--ink-0)' : 'var(--ink-2)', whiteSpace: 'nowrap', letterSpacing: '0.04em' }}>
            {touchPanDefault
              ? 'DRAG · PINCH'
              : moveMode
              ? 'PAN ACTIVE — 2×TAP LOCK'
              : '2×TAP TO PAN'}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          {!touchPanDefault && (
            <button
              className={`btn btn-xs ${moveMode ? 'active-toggle' : ''}`}
              onClick={() => setMoveMode((m) => !m)}
              title="Toggle diagram free-move mode (or double-tap diagram)"
            >
              <Move size={11} /> {moveMode ? 'Moving' : 'Move'}
            </button>
          )}
          <button
            className="btn btn-xs"
            onClick={onToggleGateLevel}
            title="Switch between decomposed Gate Symbols (AND/OR/NOT) and high-level RTL Blocks (MUX/Decoder)"
          >
            {gateLevel ? 'View: Gate Symbols' : 'View: RTL Blocks'}
          </button>
          <button className="btn btn-xs" onClick={() => zoomAt(zoom - 0.15)} title="Zoom Out">
            <ZoomOut size={12} />
          </button>
          <span className="mono" style={{ fontSize: 10.5, color: 'var(--ink-2)', minWidth: 36, textAlign: 'center' }}>
            {Math.round(zoom * 100)}%
          </span>
          <button className="btn btn-xs" onClick={() => zoomAt(zoom + 0.15)} title="Zoom In">
            <ZoomIn size={12} />
          </button>
          <button className="btn btn-xs" onClick={fitToContainer} title="Center & Fit Diagram">
            <Maximize2 size={12} />
          </button>
        </div>
      </div>
      )}

      <div
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onDoubleClick={handleDoubleClick}
        onWheel={handleWheel}
        style={{
          flex: 1,
          overflow: 'hidden',
          position: 'relative',
          touchAction: 'none',
          userSelect: 'none',
          cursor: isDraggingCanvas ? 'grabbing' : moveMode ? 'grab' : 'default',
        }}
      >
        <svg
          ref={(el) => {
            if (svgRef) svgRef.current = el;
          }}
          width="100%"
          height="100%"
          style={{
            display: 'block',
            background: 'var(--oled-bg)',
          }}
        >
          <defs>
            <pattern
              id="vhd-graticule"
              width="36"
              height="36"
              patternUnits="userSpaceOnUse"
              patternTransform={`translate(${pan.x % 36}, ${pan.y % 36})`}
            >
              <path d="M 18 15 V 21 M 15 18 H 21" stroke="var(--graticule-major)" strokeWidth="0.9" fill="none" />
              <circle cx="0" cy="0" r="0.65" fill="var(--graticule-color)" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#vhd-graticule)" pointerEvents="none" />
          <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
            {/* Routed Orthogonal Wires + Tap Area Highlights */}
            {routedWires.map((rw) => {
              const { edge, points, fromPinPos, toPinPos, tapPoint } = rw;
              const val = liveProbes.edgeVals.get(edge.id) ?? 'U';
              const up = val.trim().toUpperCase();
              const isFlowing = up === '1' || up === 'H' || up === 'TRUE';
              const style = wireColor(val);
              const d = points.map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x} ${pt.y}`).join(' ');

              let showTap = false;
              let tapKey = '';
              if (tapPoint) {
                tapKey = `${Math.round(tapPoint.x)},${Math.round(tapPoint.y)}`;
                if (!renderedTapKeys.has(tapKey)) {
                  renderedTapKeys.add(tapKey);
                  showTap = true;
                }
              }

              const toNodeObj = graph.nodes.find((n) => n.id === edge.toNode);
              const toPinObj = toNodeObj?.inputs.find((p) => p.id === edge.toPin);
              const isBottomPin = toPinObj?.side === 'bottom';
              const labelX = isBottomPin ? toPinPos.x + 14 : toPinPos.x - 18;
              const labelY = isBottomPin ? toPinPos.y + 13 : toPinPos.y - 6;

              return (
                <g key={edge.id} opacity={hasHighlight && !matchedEdgeIds.has(edge.id) ? 0.16 : 1}>
                  <path
                    d={d}
                    fill="none"
                    stroke={hasHighlight && matchedEdgeIds.has(edge.id) ? 'var(--trigger-ink)' : style.stroke}
                    strokeWidth={
                      hasHighlight && matchedEdgeIds.has(edge.id)
                        ? 2.8
                        : edge.widthBits && edge.widthBits > 1
                        ? 2.8
                        : 1.9
                    }
                    strokeDasharray={style.dash}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                  {isFlowing && (
                    <path
                      d={d}
                      fill="none"
                      stroke="var(--ink-0)"
                      strokeWidth={edge.widthBits && edge.widthBits > 1 ? 2.2 : 1.4}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="wire-flow-pulse"
                    />
                  )}
                  <circle cx={fromPinPos.x} cy={fromPinPos.y} r={2.4} fill={style.stroke} />
                  <circle cx={toPinPos.x} cy={toPinPos.y} r={2.4} fill={style.stroke} />
                  {showTap && tapPoint && (
                    <g>
                      {/* Highlighted input tap region where signal branches & pulls down */}
                      <circle
                        cx={tapPoint.x}
                        cy={tapPoint.y}
                        r={9}
                        fill={style.glowFill}
                        stroke={style.stroke}
                        strokeWidth={1}
                        strokeOpacity={0.7}
                      />
                      <circle cx={tapPoint.x} cy={tapPoint.y} r={3.6} fill={style.stroke} />
                    </g>
                  )}
                  <text
                    x={labelX}
                    y={labelY}
                    textAnchor="middle"
                    fill={style.text}
                    fontSize="9"
                    fontFamily="var(--font-mono)"
                    fontWeight="600"
                  >
                    {val.length > 5 ? `${val.slice(0, 4)}…` : val}
                  </text>
                </g>
              );
            })}

            {/* Gate, Port & Component Nodes */}
            {graph.nodes.map((node) => {
              const nodeOpacity = hasHighlight && !matchedNodeIds.has(node.id) ? 0.18 : 1;
              return (
                <g key={`wrap_${node.id}`} opacity={nodeOpacity}>
                  {(() => {
              if (node.kind === 'input_port') {
                const val = liveProbes.sigVals.get(node.id) ?? '0';
                const up = val.toUpperCase();
                const hasErr = up.includes('X') || up.includes('W');
                const hasU = up.includes('U');
                const isHigh = !hasErr && !hasU && (up === '1' || up === 'H' || up === 'TRUE' || (val.length > 1 && up.includes('1')));
                const style = wireColor(val);
                const badgeText =
                  /^[01]+$/.test(val) && val.length > 4
                    ? `x${parseInt(val, 2).toString(16).toUpperCase()}`
                    : val.length > 4
                    ? `${val.slice(0, 3)}…`
                    : val;
                const badgeW = Math.max(26, badgeText.length * 7 + 8);
                return (
                  <g
                    key={node.id}
                    onPointerDown={(ev) => {
                      if (!moveMode) ev.stopPropagation();
                    }}
                    onDoubleClick={(ev) => {
                      if (!moveMode) ev.stopPropagation();
                    }}
                    onClick={(ev) => {
                      if (moveMode) return;
                      ev.stopPropagation();
                      onToggleInput(node.label);
                    }}
                    style={{ cursor: moveMode ? 'grab' : 'pointer' }}
                  >
                    <rect
                      x={node.x}
                      y={node.y}
                      width={node.width}
                      height={node.height}
                      rx={2}
                      fill={isHigh ? 'var(--gate-fill-hi)' : 'var(--node-fill)'}
                      stroke={style.stroke}
                      strokeWidth={1.6}
                    />
                    <text x={node.x + 10} y={node.y + 18} fill="var(--ink-0)" fontSize="11" fontWeight="700" fontFamily="var(--font-mono)">
                      {node.label}
                    </text>
                    <text x={node.x + 10} y={node.y + 33} fill="var(--ink-2)" fontSize="9" fontFamily="var(--font-mono)">
                      {node.sublabel}
                    </text>
                    <rect
                      x={node.x + node.width - badgeW - 6}
                      y={node.y + 9}
                      width={badgeW}
                      height={23}
                      rx={2}
                      fill="var(--oled-bg)"
                      stroke={style.stroke}
                    />
                    <text
                      x={node.x + node.width - badgeW / 2 - 6}
                      y={node.y + 24}
                      textAnchor="middle"
                      fill={style.text}
                      fontSize="10.5"
                      fontFamily="var(--font-mono)"
                      fontWeight="700"
                    >
                      {badgeText}
                    </text>
                  </g>
                );
              }

              if (node.kind === 'output_port') {
                const val = liveProbes.sigVals.get(node.id) ?? 'U';
                const up = val.toUpperCase();
                const hasErr = up.includes('X') || up.includes('W');
                const hasU = up.includes('U');
                const isZ = up.length > 0 && [...up].every((c) => c === 'Z');
                const isHigh = !hasErr && !hasU && !isZ && (up === '1' || up === 'H' || up === 'TRUE' || (val.length > 1 && up.includes('1')));
                const style = wireColor(val);
                const ledFill = hasErr ? 'var(--logic-x)' : hasU ? 'var(--logic-u)' : isZ ? 'var(--logic-z)' : isHigh ? 'var(--logic-1)' : 'var(--chassis-3)';
                const dispVal = val.length > 9 ? `${val.slice(0, 8)}…` : val;
                return (
                  <g key={node.id}>
                    <rect
                      x={node.x}
                      y={node.y}
                      width={node.width}
                      height={node.height}
                      rx={2}
                      fill={isHigh ? 'var(--gate-fill-hi)' : 'var(--node-fill)'}
                      stroke={style.stroke}
                      strokeWidth={1.6}
                    />
                    <circle
                      cx={node.x + 16}
                      cy={node.y + node.height / 2}
                      r={5.5}
                      fill={ledFill}
                    />
                    <text x={node.x + 28} y={node.y + 18} fill="var(--ink-0)" fontSize="11" fontWeight="700" fontFamily="var(--font-mono)">
                      {node.label}
                    </text>
                    <text
                      x={node.x + 28}
                      y={node.y + 33}
                      fill={style.text}
                      fontSize="10"
                      fontFamily="var(--font-mono)"
                      fontWeight="700"
                    >
                      = {dispVal}
                    </text>
                  </g>
                );
              }

              if (node.kind === 'const') {
                return (
                  <g key={node.id}>
                    <rect
                      x={node.x}
                      y={node.y}
                      width={node.width}
                      height={node.height}
                      rx={2}
                      fill="var(--node-fill)"
                      stroke="var(--seam-hi)"
                      strokeWidth={1.4}
                    />
                    <text
                      x={node.x + node.width / 2}
                      y={node.y + node.height / 2 + 4}
                      textAnchor="middle"
                      fill="var(--syntax-str)"
                      fontSize="10.5"
                      fontFamily="var(--font-mono)"
                      fontWeight="700"
                    >
                      {node.label}
                    </text>
                  </g>
                );
              }

              if (node.kind === 'signal_node') {
                const val = liveProbes.sigVals.get(node.id) ?? 'U';
                const style = wireColor(val);
                return (
                  <g key={node.id}>
                    <rect
                      x={node.x}
                      y={node.y}
                      width={node.width}
                      height={node.height}
                      rx={2}
                      fill="var(--node-fill)"
                      stroke={style.stroke}
                      strokeWidth={1.4}
                    />
                    <text x={node.x + node.width / 2} y={node.y + 16} textAnchor="middle" fill="var(--ink-0)" fontSize="10" fontWeight="700" fontFamily="var(--font-mono)">
                      {node.label}
                    </text>
                    <text x={node.x + node.width / 2} y={node.y + 30} textAnchor="middle" fill={style.text} fontSize="9.5" fontFamily="var(--font-mono)">
                      {val}
                    </text>
                  </g>
                );
              }

              const probeVal = liveProbes.nodeVals.get(node.id) ?? '0';
              const probeUp = probeVal.toUpperCase();
              const isActive =
                probeUp === '1' ||
                probeUp === 'H' ||
                probeUp === 'TRUE' ||
                (/^[01]+$/.test(probeUp) && probeUp.includes('1'));

              return (
                <g key={node.id}>
                  {renderGateShape(node, isActive)}
                  {node.inputs.map((pin) => {
                    if (!pin.label) return null;
                    const pt = getPinPos(node, pin);
                    return (
                      <text
                        key={pin.id}
                        x={pin.side === 'bottom' ? pt.x : pt.x + 7}
                        y={pin.side === 'bottom' ? pt.y - 7 : pt.y + 3.5}
                        textAnchor={pin.side === 'bottom' ? 'middle' : 'start'}
                        fill="var(--ink-2)"
                        fontSize="9"
                        fontFamily="var(--font-mono)"
                      >
                        {pin.label}
                      </text>
                    );
                  })}
                  {node.outputs.map((pin) => {
                    if (!pin.label) return null;
                    const pt = getPinPos(node, pin);
                    return (
                      <text
                        key={pin.id}
                        x={pt.x - 7}
                        y={pt.y + 3.5}
                        textAnchor="end"
                        fill="var(--ink-2)"
                        fontSize="9"
                        fontFamily="var(--font-mono)"
                      >
                        {pin.label}
                      </text>
                    );
                  })}
                </g>
              );
                  })()}
                </g>
              );
            })}
          </g>
        </svg>
        {showMinimap && graph.nodes.length > 0 && graph.width > 0 && graph.height > 0 && (
          <svg
            onPointerDown={handleMinimapClick}
            viewBox={`0 0 ${graph.width} ${graph.height}`}
            style={{
              position: 'absolute',
              right: 8,
              bottom: 8,
              width: 96,
              height: 62,
              background: 'var(--chassis-0)',
              opacity: 0.92,
              border: '1px solid var(--seam-hi)',
              borderRadius: 2,
              cursor: 'pointer',
              touchAction: 'none',
            }}
            aria-label="Schematic minimap"
          >
            {graph.nodes.map((n) => (
              <rect
                key={`mm_${n.id}`}
                x={n.x}
                y={n.y}
                width={Math.max(12, n.width)}
                height={Math.max(8, n.height)}
                fill={hasHighlight && matchedNodeIds.has(n.id) ? 'var(--trigger-ink)' : 'var(--ink-2)'}
                fillOpacity={hasHighlight && !matchedNodeIds.has(n.id) ? 0.3 : 0.85}
                rx={1}
              />
            ))}
            <rect
              x={-pan.x / zoom}
              y={-pan.y / zoom}
              width={canvasSize.w / zoom}
              height={canvasSize.h / zoom}
              fill="rgba(138, 134, 126, 0.16)"
              stroke="var(--trigger-ink)"
              strokeWidth={Math.max(4, graph.width / 80)}
              rx={1}
            />
          </svg>
        )}
      </div>
    </div>
  );
};
