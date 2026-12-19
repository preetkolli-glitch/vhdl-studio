import { SchematicEdge, SchematicNode, SchematicPin } from './schematic';

export interface Point {
  x: number;
  y: number;
}

export interface RoutedWire {
  edge: SchematicEdge;
  points: Point[];
  fromPinPos: Point;
  toPinPos: Point;
  tapPoint?: Point; // highlighted branch point where signal splits / pulls down
}

export interface PinPosFn {
  (node: SchematicNode, pin: SchematicPin): Point;
}

const GRID = 10;

function snap(v: number): number {
  return Math.round(v / GRID) * GRID;
}

function segmentIntersectsRect(
  a: Point,
  b: Point,
  rx: number,
  ry: number,
  rw: number,
  rh: number
): boolean {
  const minX = Math.min(a.x, b.x);
  const maxX = Math.max(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  const maxY = Math.max(a.y, b.y);
  return maxX > rx && minX < rx + rw && maxY > ry && minY < ry + rh;
}

function pathHitsObstacles(
  pts: Point[],
  obstacles: { id: string; x: number; y: number; w: number; h: number }[],
  ignoreIds: Set<string>
): boolean {
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    for (const ob of obstacles) {
      if (ignoreIds.has(ob.id)) continue;
      if (segmentIntersectsRect(a, b, ob.x, ob.y, ob.w, ob.h)) {
        return true;
      }
    }
  }
  return false;
}

function simplifyOrthogonal(pts: Point[]): Point[] {
  if (pts.length <= 2) return pts;
  const dedup: Point[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const prev = dedup[dedup.length - 1];
    if (Math.abs(prev.x - pts[i].x) > 0.25 || Math.abs(prev.y - pts[i].y) > 0.25) {
      dedup.push(pts[i]);
    }
  }
  if (dedup.length <= 2) return dedup;
  const out: Point[] = [dedup[0]];
  for (let i = 1; i < dedup.length - 1; i++) {
    const prev = out[out.length - 1];
    const cur = dedup[i];
    const next = dedup[i + 1];
    const sameX = Math.abs(prev.x - cur.x) < 0.5 && Math.abs(cur.x - next.x) < 0.5;
    const sameY = Math.abs(prev.y - cur.y) < 0.5 && Math.abs(cur.y - next.y) < 0.5;
    if (!sameX && !sameY) {
      out.push(cur);
    }
  }
  out.push(dedup[dedup.length - 1]);
  return out;
}

interface AStarState {
  x: number;
  y: number;
  dir: number; // 0=R, 1=D, 2=L, 3=U, -1=start
  g: number;
  f: number;
  parent?: AStarState;
}

class AStarMinHeap {
  private data: AStarState[] = [];

  public get length(): number {
    return this.data.length;
  }

  public push(item: AStarState): void {
    this.data.push(item);
    let i = this.data.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.data[i].f < this.data[p].f) {
        const tmp = this.data[i];
        this.data[i] = this.data[p];
        this.data[p] = tmp;
        i = p;
      } else {
        break;
      }
    }
  }

  public pop(): AStarState | undefined {
    if (this.data.length === 0) return undefined;
    const top = this.data[0];
    const last = this.data.pop()!;
    if (this.data.length > 0) {
      this.data[0] = last;
      let i = 0;
      const n = this.data.length;
      while (true) {
        let s = i;
        const l = 2 * i + 1;
        const r = 2 * i + 2;
        if (l < n && this.data[l].f < this.data[s].f) s = l;
        if (r < n && this.data[r].f < this.data[s].f) s = r;
        if (s !== i) {
          const tmp = this.data[i];
          this.data[i] = this.data[s];
          this.data[s] = tmp;
          i = s;
        } else {
          break;
        }
      }
    }
    return top;
  }
}

/**
 * Obstacle-aware orthogonal wire router:
 * - Coordinates fan-out trunks & highlighted branch tap dots per source pin
 * - Assigns distinct vertical tracks across the ENTIRE source layer gap (no collisions across skip-layers!)
 * - Uses strictly orthogonal elbows on A* lead-ins/lead-outs (zero diagonal stubs!)
 * - Penalizes collinear overlap heavily so separate wires never appear shorted together
 * - Uses a binary min-heap A* router plus dedicated top/bottom channels for feedback loops
 */
export function routeSchematicWires(
  nodes: SchematicNode[],
  edges: SchematicEdge[],
  graphWidth: number,
  graphHeight: number,
  getPinPos: PinPosFn
): RoutedWire[] {
  const nodeMap = new Map<string, SchematicNode>();
  for (const n of nodes) nodeMap.set(n.id, n);

  const obstacles = nodes.map((n) => ({
    id: n.id,
    x: n.x - 6,
    y: n.y - 6,
    w: n.width + 12,
    h: n.height + 12,
  }));

  // Group edges by source (fromNode:fromPin) to coordinate fan-out trunks & tap points
  const fanGroups = new Map<string, SchematicEdge[]>();
  for (const e of edges) {
    const k = `${e.fromNode}:${e.fromPin}`;
    const list = fanGroups.get(k) ?? [];
    list.push(e);
    fanGroups.set(k, list);
  }

  // Group tracks by SOURCE layer only (so 0->1 and 0->2 nets never collide at frac=0.5!)
  const layerGapGroups = new Map<number, string[]>();
  for (const [netKey, groupEdges] of fanGroups.entries()) {
    const first = groupEdges[0];
    const fn = nodeMap.get(first.fromNode);
    if (!fn) continue;
    const arr = layerGapGroups.get(fn.layer) ?? [];
    arr.push(netKey);
    layerGapGroups.set(fn.layer, arr);
  }

  // Sort nets in each layer gap by actual source pin Y so adjacent wires avoid crossing
  for (const [, netKeys] of layerGapGroups.entries()) {
    netKeys.sort((a, b) => {
      const ea = fanGroups.get(a)![0];
      const eb = fanGroups.get(b)![0];
      const na = nodeMap.get(ea.fromNode);
      const nb = nodeMap.get(eb.fromNode);
      const pa = na?.outputs.find((p) => p.id === ea.fromPin) ?? na?.outputs[0];
      const pb = nb?.outputs.find((p) => p.id === eb.fromPin) ?? nb?.outputs[0];
      const ya = na && pa ? getPinPos(na, pa).y : na?.y ?? 0;
      const yb = nb && pb ? getPinPos(nb, pb).y : nb?.y ?? 0;
      return ya - yb;
    });
  }

  // Compute safe gap bounds between layer `l` and `l + 1`
  const maxXByLayer = new Map<number, number>();
  const minXByLayer = new Map<number, number>();
  for (const n of nodes) {
    maxXByLayer.set(n.layer, Math.max(maxXByLayer.get(n.layer) ?? -Infinity, n.x + n.width));
    minXByLayer.set(n.layer, Math.min(minXByLayer.get(n.layer) ?? Infinity, n.x));
  }

  // Compute shared tapX per net strictly inside the clear column gap
  const netTapX = new Map<string, number>();
  for (const [fromL, netKeys] of layerGapGroups.entries()) {
    const layerMaxX = maxXByLayer.get(fromL) ?? 120;
    const nextMinX = minXByLayer.get(fromL + 1) ?? layerMaxX + 86;
    const gapStart = layerMaxX + 14;
    const gapEnd = Math.max(gapStart + 10, nextMinX - 14);
    const count = netKeys.length;
    netKeys.forEach((nk, idx) => {
      const frac = count <= 1 ? 0.5 : (idx + 1) / (count + 1);
      const rawX = gapStart + (gapEnd - gapStart) * frac;
      netTapX.set(nk, snap(rawX));
    });
  }

  const cols = Math.max(50, Math.ceil((graphWidth + 160) / GRID));
  const rows = Math.max(40, Math.ceil((graphHeight + 160) / GRID));

  const occupiedH = new Set<string>();
  const occupiedV = new Set<string>();
  const routed: RoutedWire[] = [];
  let feedbackTrack = 0;

  for (const edge of edges) {
    const fromN = nodeMap.get(edge.fromNode);
    const toN = nodeMap.get(edge.toNode);
    if (!fromN || !toN) continue;
    const fromPin = fromN.outputs.find((p) => p.id === edge.fromPin) ?? fromN.outputs[0];
    const toPin = toN.inputs.find((p) => p.id === edge.toPin) ?? toN.inputs[0];
    if (!fromPin || !toPin) continue;

    const p1 = getPinPos(fromN, fromPin);
    const p2 = getPinPos(toN, toPin);
    const netKey = `${edge.fromNode}:${edge.fromPin}`;
    const group = fanGroups.get(netKey) ?? [edge];
    const isFanOut = group.length > 1;
    const tapX = netTapX.get(netKey) ?? snap((p1.x + p2.x) / 2);
    const ignoreIds = new Set([fromN.id, toN.id]);

    let points: Point[] | null = null;
    let usedTapPoint: Point | undefined;

    if (toN.layer <= fromN.layer) {
      // Feedback loop: route cleanly underneath the circuit along a dedicated horizontal rail
      const railY = snap(Math.max(graphHeight - 16, Math.max(p1.y, p2.y) + 44) + feedbackTrack * 12);
      feedbackTrack++;
      const outStubX = Math.max(p1.x + 14, fromN.x + fromN.width + 14);
      const inStubX = Math.min(p2.x - 14, toN.x - 14);
      const candidate: Point[] = [
        p1,
        { x: outStubX, y: p1.y },
        { x: outStubX, y: railY },
        { x: inStubX, y: railY },
        { x: inStubX, y: p2.y },
        p2,
      ];
      if (!pathHitsObstacles(candidate, obstacles, ignoreIds)) {
        points = simplifyOrthogonal(candidate);
      }
    } else if (toPin.side === 'bottom') {
      const dropY = p2.y + 18;
      const safeTapX = Math.max(p1.x + 12, Math.min(tapX, p2.x - 12));
      const candidate: Point[] = [
        p1,
        { x: safeTapX, y: p1.y },
        { x: safeTapX, y: dropY },
        { x: p2.x, y: dropY },
        p2,
      ];
      if (!pathHitsObstacles(candidate, obstacles, ignoreIds)) {
        points = simplifyOrthogonal(candidate);
        if (isFanOut) usedTapPoint = { x: safeTapX, y: p1.y };
      }
    } else if (Math.abs(p1.y - p2.y) <= 1.5 && p2.x > p1.x + 8) {
      const candidate: Point[] = [p1, p2];
      if (!pathHitsObstacles(candidate, obstacles, ignoreIds)) {
        points = candidate;
      }
    }

    if (!points && toPin.side !== 'bottom' && p2.x >= p1.x + 20) {
      const turnX = isFanOut
        ? Math.max(p1.x + 12, Math.min(tapX, p2.x - 12))
        : Math.max(p1.x + 12, Math.min(tapX, p2.x - 14));
      const candidate: Point[] = [
        p1,
        { x: turnX, y: p1.y },
        { x: turnX, y: p2.y },
        p2,
      ];
      if (!pathHitsObstacles(candidate, obstacles, ignoreIds)) {
        points = simplifyOrthogonal(candidate);
        if (isFanOut) usedTapPoint = { x: turnX, y: p1.y };
      }
    }

    if (!points) {
      points = runAStarRoute(p1, p2, toPin.side, tapX, obstacles, ignoreIds, occupiedH, occupiedV, cols, rows);
    }

    // Only show a branch tap dot if this wire actually leaves p1 horizontally past the tap point
    const tapPoint =
      isFanOut && usedTapPoint && Math.abs(usedTapPoint.y - p1.y) < 1 && usedTapPoint.x > p1.x + 4
        ? usedTapPoint
        : undefined;

    for (let i = 0; i < points.length - 1; i++) {
      markSegmentOccupied(points[i], points[i + 1], occupiedH, occupiedV);
    }

    routed.push({
      edge,
      points,
      fromPinPos: p1,
      toPinPos: p2,
      tapPoint,
    });
  }

  return routed;
}

function markSegmentOccupied(a: Point, b: Point, occH: Set<string>, occV: Set<string>): void {
  const gx1 = snap(a.x) / GRID;
  const gy1 = snap(a.y) / GRID;
  const gx2 = snap(b.x) / GRID;
  const gy2 = snap(b.y) / GRID;
  const dx = Math.sign(gx2 - gx1);
  const dy = Math.sign(gy2 - gy1);
  const isHoriz = Math.abs(a.y - b.y) <= Math.abs(a.x - b.x);
  const target = isHoriz ? occH : occV;
  let cx = gx1;
  let cy = gy1;
  let guard = 0;
  while (guard < 600) {
    target.add(`${cx},${cy}`);
    if (cx === gx2 && cy === gy2) break;
    if (cx !== gx2) cx += dx;
    else if (cy !== gy2) cy += dy;
    guard++;
  }
}

function runAStarRoute(
  p1: Point,
  p2: Point,
  toSide: SchematicPin['side'],
  preferredTapX: number,
  obstacles: { id: string; x: number; y: number; w: number; h: number }[],
  ignoreIds: Set<string>,
  occH: Set<string>,
  occV: Set<string>,
  cols: number,
  rows: number
): Point[] {
  const safeTap = Math.max(p1.x + 12, Math.min(preferredTapX, p2.x > p1.x + 24 ? p2.x - 12 : p1.x + 20));
  const startLead: Point = { x: snap(safeTap), y: snap(p1.y) };
  const endLead: Point =
    toSide === 'bottom'
      ? { x: snap(p2.x), y: snap(p2.y + 20) }
      : { x: snap(p2.x - 14), y: snap(p2.y) };

  const sx = Math.max(0, Math.min(cols - 1, Math.round(startLead.x / GRID)));
  const sy = Math.max(0, Math.min(rows - 1, Math.round(startLead.y / GRID)));
  const tx = Math.max(0, Math.min(cols - 1, Math.round(endLead.x / GRID)));
  const ty = Math.max(0, Math.min(rows - 1, Math.round(endLead.y / GRID)));

  const isBlocked = (gx: number, gy: number): boolean => {
    if (gx < 0 || gy < 0 || gx >= cols || gy >= rows) return true;
    if ((gx === sx && gy === sy) || (gx === tx && gy === ty)) return false;
    const px = gx * GRID;
    const py = gy * GRID;
    for (const ob of obstacles) {
      if (ignoreIds.has(ob.id)) continue;
      if (px >= ob.x && px <= ob.x + ob.w && py >= ob.y && py <= ob.y + ob.h) {
        return true;
      }
    }
    return false;
  };

  const dirs = [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
  ];
  const open = new AStarMinHeap();
  open.push({ x: sx, y: sy, dir: -1, g: 0, f: Math.abs(tx - sx) + Math.abs(ty - sy) });
  const bestG = new Map<string, number>();
  bestG.set(`${sx},${sy},-1`, 0);

  let found: AStarState | null = null;
  let steps = 0;

  while (open.length > 0 && steps < 6000) {
    steps++;
    const cur = open.pop()!;
    if (cur.x === tx && cur.y === ty) {
      found = cur;
      break;
    }

    for (let d = 0; d < 4; d++) {
      const nx = cur.x + dirs[d][0];
      const ny = cur.y + dirs[d][1];
      if (isBlocked(nx, ny)) continue;

      const isHoriz = d === 0 || d === 2;
      const turnPenalty = cur.dir !== -1 && cur.dir !== d ? 4.5 : 0;
      const collinear = isHoriz ? occH.has(`${nx},${ny}`) : occV.has(`${nx},${ny}`);
      const crossing = isHoriz ? occV.has(`${nx},${ny}`) : occH.has(`${nx},${ny}`);
      // Strongly discourage collinear overlap (which looks shorted) while allowing clean crossings
      const overlapPenalty = collinear ? 12.0 : crossing ? 0.6 : 0;
      const ng = cur.g + 1 + turnPenalty + overlapPenalty;
      const key = `${nx},${ny},${d}`;
      const prev = bestG.get(key);
      if (prev === undefined || ng < prev) {
        bestG.set(key, ng);
        const h = Math.abs(tx - nx) + Math.abs(ty - ny);
        open.push({ x: nx, y: ny, dir: d, g: ng, f: ng + h, parent: cur });
      }
    }
  }

  if (!found) {
    const midY = Math.max(12, Math.max(p1.y, p2.y) + 40);
    return simplifyOrthogonal([
      p1,
      { x: p1.x + 14, y: p1.y },
      { x: p1.x + 14, y: midY },
      { x: p2.x - 14, y: midY },
      { x: p2.x - 14, y: p2.y },
      p2,
    ]);
  }

  const gridPts: Point[] = [];
  let ptr: AStarState | undefined = found;
  while (ptr) {
    gridPts.push({ x: ptr.x * GRID, y: ptr.y * GRID });
    ptr = ptr.parent;
  }
  gridPts.reverse();

  // Strictly orthogonal lead-in and lead-out elbows (never emit diagonal stubs!)
  const firstG = gridPts[0];
  const lastG = gridPts[gridPts.length - 1];
  const withElbows: Point[] = [
    p1,
    { x: firstG.x, y: p1.y },
    ...gridPts,
    { x: lastG.x, y: p2.y },
    p2,
  ];
  return simplifyOrthogonal(withElbows);
}
