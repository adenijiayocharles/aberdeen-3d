// Road snapping without any external service: a road graph built from the baked Overture roads.
// Given a bus's previous and new GPS position it finds the shortest drivable route between them,
// so the bus follows the real streets round bends and junctions instead of cutting across buildings.
// All coordinates are local metres (x = east, y = north).

const DRIVABLE = c => c >= 1 && c <= 10;          // motorway .. track (no footpaths, rail or water)

export class RoadGraph {
  constructor(roads) {
    const nodeIndex = new Map(), nx = [], ny = [];
    const nodeOf = (x, y) => {
      const key = (Math.round(x * 2) + 60000) * 200000 + (Math.round(y * 2) + 60000);   // 0.5 m grid merges shared junction nodes
      let i = nodeIndex.get(key);
      if (i === undefined) { i = nx.length; nodeIndex.set(key, i); nx.push(x); ny.push(y); }
      return i;
    };
    const ea = [], eb = [];
    let vo = 0;
    for (let s = 0; s < roads.cls.length; s++) {
      const n = roads.npts[s];
      if (DRIVABLE(roads.cls[s])) {
        let prev = nodeOf(roads.xy[vo], roads.xy[vo + 1]);
        for (let j = 1; j < n; j++) {
          const cur = nodeOf(roads.xy[vo + 2 * j], roads.xy[vo + 2 * j + 1]);
          if (cur !== prev) { ea.push(prev); eb.push(cur); }
          prev = cur;
        }
      }
      vo += 2 * n;
    }
    this._index(nx, ny, ea, eb);
    this._stitchJunctions();
  }

  // (re)build adjacency lists, edge lengths and the spatial grid from node/edge arrays
  _index(nxArr, nyArr, eaArr, ebArr) {
    this.nx = Float64Array.from(nxArr); this.ny = Float64Array.from(nyArr);
    this.ea = Int32Array.from(eaArr); this.eb = Int32Array.from(ebArr);
    const nN = this.nx.length, nE = this.ea.length;
    // adjacency as linked lists of directed edges (2i = a->b, 2i+1 = b->a)
    this.head = new Int32Array(nN).fill(-1); this.next = new Int32Array(2 * nE);
    for (let i = 0; i < nE; i++) {
      this.next[2 * i] = this.head[this.ea[i]]; this.head[this.ea[i]] = 2 * i;
      this.next[2 * i + 1] = this.head[this.eb[i]]; this.head[this.eb[i]] = 2 * i + 1;
    }
    this.len = new Float64Array(nE);
    for (let i = 0; i < nE; i++) this.len[i] = Math.hypot(this.nx[this.ea[i]] - this.nx[this.eb[i]], this.ny[this.ea[i]] - this.ny[this.eb[i]]);
    // spatial grid of edges for nearest-road lookups
    this.CELL = 40; this.grid = new Map();
    for (let i = 0; i < nE; i++) {
      const x1 = this.nx[this.ea[i]], y1 = this.ny[this.ea[i]], x2 = this.nx[this.eb[i]], y2 = this.ny[this.eb[i]];
      const steps = Math.max(1, Math.ceil(this.len[i] / 20)); let last = -1;
      for (let k = 0; k <= steps; k++) {
        const c = this.cellKey(x1 + (x2 - x1) * k / steps, y1 + (y2 - y1) * k / steps);
        if (c !== last) { let a = this.grid.get(c); if (!a) this.grid.set(c, a = []); if (a[a.length - 1] !== i) a.push(i); last = c; }
      }
    }
    this.dist = new Float64Array(nN).fill(Infinity); this.prev = new Int32Array(nN).fill(-1);
    this.nodes = nN; this.edges = nE;
  }

  // Many side streets end right next to another road without sharing a point with it (so a router could not turn
  // onto them). Find those dead ends, split the road they touch at that spot and join them.
  _stitchJunctions(maxGap = 4) {
    const nN = this.nodes, nE = this.edges, deg = new Int32Array(nN);
    for (let i = 0; i < nE; i++) { deg[this.ea[i]]++; deg[this.eb[i]]++; }
    const splits = new Map(), extra = [];          // edge -> [{t, x, y, node}], extra connector edges
    const nxA = Array.from(this.nx), nyA = Array.from(this.ny);
    for (let n = 0; n < nN; n++) {
      if (deg[n] !== 1) continue;
      const x = this.nx[n], y = this.ny[n], cx = Math.floor(x / this.CELL), cy = Math.floor(y / this.CELL);
      let best = null, bd = maxGap * maxGap;
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
        const list = this.grid.get((cx + i + 5000) * 10000 + (cy + j + 5000)); if (!list) continue;
        for (const e of list) {
          if (this.ea[e] === n || this.eb[e] === n) continue;
          const x1 = this.nx[this.ea[e]], y1 = this.ny[this.ea[e]], dx = this.nx[this.eb[e]] - x1, dy = this.ny[this.eb[e]] - y1;
          const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy || 1)));
          const d = (x1 + dx * t - x) ** 2 + (y1 + dy * t - y) ** 2;
          if (d < bd) { bd = d; best = { e, t, px: x1 + dx * t, py: y1 + dy * t }; }
        }
      }
      if (!best) continue;
      const along = best.t * this.len[best.e];                 // metres from the edge's first node
      if (along < 1 || this.len[best.e] - along < 1) extra.push([n, along < 1 ? this.ea[best.e] : this.eb[best.e]]);   // lands on an existing node
      else {
        const id = nxA.length; nxA.push(best.px); nyA.push(best.py);
        if (!splits.has(best.e)) splits.set(best.e, []);
        splits.get(best.e).push({ t: best.t, node: id }); extra.push([n, id]);
      }
    }
    const ea = [], eb = [];
    for (let e = 0; e < nE; e++) {
      const sp = splits.get(e);
      if (!sp) { ea.push(this.ea[e]); eb.push(this.eb[e]); continue; }
      sp.sort((p, q) => p.t - q.t);
      let from = this.ea[e];
      for (const s of sp) { if (s.node !== from) { ea.push(from); eb.push(s.node); from = s.node; } }
      ea.push(from); eb.push(this.eb[e]);
    }
    for (const [a, b] of extra) if (a !== b) { ea.push(a); eb.push(b); }
    this._index(nxA, nyA, ea, eb);
  }

  cellKey(x, y) { return (Math.floor(x / this.CELL) + 5000) * 10000 + (Math.floor(y / this.CELL) + 5000); }

  // nearest road edge within r metres: { e, px, py } (px,py = closest point on that edge)
  nearest(x, y, r = 35) {
    let best = null, bd = r * r;
    const cx = Math.floor(x / this.CELL), cy = Math.floor(y / this.CELL);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const list = this.grid.get((cx + i + 5000) * 10000 + (cy + j + 5000)); if (!list) continue;
      for (const e of list) {
        const x1 = this.nx[this.ea[e]], y1 = this.ny[this.ea[e]], dx = this.nx[this.eb[e]] - x1, dy = this.ny[this.eb[e]] - y1;
        const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy || 1)));
        const px = x1 + dx * t, py = y1 + dy * t, d = (px - x) ** 2 + (py - y) ** 2;
        if (d < bd) { bd = d; best = { e, px, py }; }
      }
    }
    return best;
  }

  // Where a vehicle at `point` heading `heading` (compass degrees) would drive over the next `distance` metres,
  // going straight on at junctions. Returns [[x, y], ...], or null if no road is close by.
  ahead(point, heading, distance) {
    const start = this.nearest(point[0], point[1]);
    if (!start) return null;
    const { nx, ny, ea, eb, head, next, len } = this;
    let dx = Math.sin(heading * Math.PI / 180), dy = Math.cos(heading * Math.PI / 180);
    let e = start.e, x = start.px, y = start.py, left = distance;
    let to = (nx[eb[e]] - nx[ea[e]]) * dx + (ny[eb[e]] - ny[ea[e]]) * dy >= 0 ? eb[e] : ea[e];
    const out = [[x, y]];
    for (let hops = 0; hops < 500 && left > 0; hops++) {
      const d = Math.hypot(nx[to] - x, ny[to] - y);
      if (d >= left) { out.push([x + (nx[to] - x) * left / d, y + (ny[to] - y) * left / d]); break; }
      if (d > 0) { dx = (nx[to] - x) / d; dy = (ny[to] - y) / d; out.push([nx[to], ny[to]]); left -= d; }
      x = nx[to]; y = ny[to];
      let best = -1, bestCos = -Infinity, options = 0;
      for (let k = head[to]; k !== -1; k = next[k]) {
        const f = k >> 1;
        if (f === e || !len[f]) continue;
        const v = (k & 1) ? ea[f] : eb[f], cos = ((nx[v] - x) * dx + (ny[v] - y) * dy) / len[f];
        options++;
        if (cos > bestCos) { bestCos = cos; best = k; }
      }
      // a lone continuation is a bend in the road; at a junction, do not guess a sharp turn
      if (best < 0 || (options > 1 && bestCos < 0.3)) break;
      e = best >> 1; to = (best & 1) ? ea[e] : eb[e];
    }
    return out;
  }

  // Shortest road route from point a to point b (both [x, y]); returns [[x, y], ...] or null.
  route(a, b, maxLen) {
    const pa = this.nearest(a[0], a[1]), pb = this.nearest(b[0], b[1]);
    if (!pa || !pb) return null;
    if (pa.e === pb.e) return [[pa.px, pa.py], [pb.px, pb.py]];
    const { nx, ny, ea, eb, head, next, len, dist, prev } = this, touched = [];
    const heap = [];                                   // binary min-heap of [cost, node]
    const push = (c, n) => { heap.push([c, n]); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { let l = 2 * i + 1, r = l + 1, m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    const seed = (n, c) => { if (c < dist[n]) { if (dist[n] === Infinity) touched.push(n); dist[n] = c; prev[n] = -1; push(c, n); } };
    seed(ea[pa.e], Math.hypot(pa.px - nx[ea[pa.e]], pa.py - ny[ea[pa.e]]));
    seed(eb[pa.e], Math.hypot(pa.px - nx[eb[pa.e]], pa.py - ny[eb[pa.e]]));
    const goals = [ea[pb.e], eb[pb.e]], extra = goals.map(g => Math.hypot(pb.px - nx[g], pb.py - ny[g]));
    let best = Infinity, bestGoal = -1;
    while (heap.length) {
      const [c, u] = pop();
      if (c > dist[u]) continue;
      if (c >= best || c > maxLen) break;
      const gi = goals.indexOf(u);
      if (gi >= 0 && c + extra[gi] < best) { best = c + extra[gi]; bestGoal = u; }
      for (let d = head[u]; d !== -1; d = next[d]) {
        const e = d >> 1, v = (d & 1) ? ea[e] : eb[e], nc = c + len[e];
        if (nc < dist[v]) { if (dist[v] === Infinity) touched.push(v); dist[v] = nc; prev[v] = u; push(nc, v); }
      }
    }
    let result = null;
    if (bestGoal >= 0 && best <= maxLen) {
      const nodes = []; for (let n = bestGoal; n !== -1; n = prev[n]) nodes.push(n);
      nodes.reverse();
      result = [[pa.px, pa.py], ...nodes.map(n => [nx[n], ny[n]]), [pb.px, pb.py]];
    }
    for (const n of touched) { dist[n] = Infinity; prev[n] = -1; }
    return result;
  }
}

// Turn a route into something we can drive along by distance.
export function buildPath(points) {
  const pts = [points[0]], cum = [0];
  for (let i = 1; i < points.length; i++) {
    const d = Math.hypot(points[i][0] - pts[pts.length - 1][0], points[i][1] - pts[pts.length - 1][1]);
    if (d < 0.05) continue;
    pts.push(points[i]); cum.push(cum[cum.length - 1] + d);
  }
  return { pts, cum, L: cum[cum.length - 1] };
}

export function pathPose(P, t) {
  const at = s => {
    s = Math.max(0, Math.min(P.L, s));
    let i = 1; while (i < P.cum.length - 1 && P.cum[i] < s) i++;
    const seg = (P.cum[i] - P.cum[i - 1]) || 1, u = (s - P.cum[i - 1]) / seg, a = P.pts[i - 1], b = P.pts[i];
    return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
  };
  const s = t * P.L, p = at(s), q0 = at(s - 5), q1 = at(s + 5), dx = q1[0] - q0[0], dy = q1[1] - q0[1];
  return { x: p[0], n: p[1], heading: Math.hypot(dx, dy) > 0.5 ? ((Math.atan2(dx, dy) * 180 / Math.PI) + 360) % 360 : null };
}
