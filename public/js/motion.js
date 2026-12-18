// Where to draw a bus. Reports arrive late (typically 25 s) and irregularly, so once a bus's speed is known it is
// moved forward along the road to where it should be by now. This is an estimate; each new report corrects it.
// Coordinates are local metres, `now` is the browser's clock in ms.
import { buildPath, pathPose } from './snap.js';

const MAX_AHEAD = 40;          // s: never guess further than this past a report
const CAUTION = 0.55;          // share of its recent speed a bus is assumed to keep: stops and lights (tuned on live data)
const MAX_SPEED = 18;          // m/s (40 mph)
const STILL = 10;              // m: less movement than this between reports means stopped
const EASE = 2000;             // ms: time constant for blending in a correction
const JUMP = 400;              // m: corrections bigger than this are not animated
const HOLD = 150;              // m: drawn ahead by less than this, a bus waits to be caught up; by more, it eases back

const headingOf = (dx, dy) => (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360;

const ON_ROUTE = 40;           // m: further than this from its route, a bus is not following it

// How far along `path` the point is, or null if it is not on it. A route can use a street twice, so only stretches
// running the bus's way count, and ones near where it last was (`near`, metres along) are preferred.
function locate(path, [x, y], heading, near) {
  const { pts, cum } = path, r = heading === null ? null : heading * Math.PI / 180;
  let best = null, bestScore = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], dx = pts[i][0] - ax, dy = pts[i][1] - ay, len = cum[i] - cum[i - 1];
    if (!len || (r !== null && (dx * Math.sin(r) + dy * Math.cos(r)) / len < 0)) continue;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (len * len)));
    const d = Math.hypot(ax + t * dx - x, ay + t * dy - y);
    if (d > ON_ROUTE) continue;
    const s = cum[i - 1] + t * len, score = d + (near === null || (s > near - 100 && s < near + 1500) ? 0 : ON_ROUTE);
    if (score < bestScore) { bestScore = score; best = s; }
  }
  return best;
}

// the stretch of a path from `from` metres along, at most `length` long
function slice(path, from, length) {
  const to = Math.min(path.L, from + length);
  if (to - from < 1) return null;
  const at = s => { const p = pathPose(path, s / path.L); return [p.x, p.n]; };
  return buildPath([at(from), ...path.pts.filter((_, i) => path.cum[i] > from && path.cum[i] < to), at(to)]);
}

export class BusMotion {
  constructor() { this.speed = 0; this.fix = null; this.path = null; this.route = null; this.along = null; this.shown = null; this.heading = 0; }

  // fix: { xy, recorded (s), bearing, route (the trip's path, if known) }; age: how old the report is now (s); graph: RoadGraph, or null to not predict
  report(fix, graph, age, now) {
    const last = this.fix;
    if (last && fix.recorded <= last.recorded) return;      // the same report again
    const before = last ? this.pose(now) : null;      // where it is drawn right now
    let heading = fix.bearing || this.heading;
    const moved = last ? Math.hypot(fix.xy[0] - last.xy[0], fix.xy[1] - last.xy[1]) : 0, dt = last ? fix.recorded - last.recorded : 0;
    // where it is on its timetabled route, if that is known and it is on it
    const route = graph ? fix.route : null;
    let along = null, previous = null;
    if (route) {
      const way = fix.bearing || (moved >= STILL ? headingOf(fix.xy[0] - last.xy[0], fix.xy[1] - last.xy[1]) : null);
      along = locate(route, fix.xy, way, route === this.route ? this.along : null);
      if (along !== null && last) previous = route === this.route && this.along !== null ? this.along : locate(route, last.xy, way, along);
    }
    if (last) {
      if (moved < STILL || moved > 1500 || dt > 90) this.speed = 0;
      else {
        let travelled;
        if (previous !== null && along > previous && along - previous < 1500) travelled = along - previous;
        else {
          const found = graph && graph.route(last.xy, fix.xy, 2.2 * moved + 120), path = found && buildPath(found);
          travelled = path ? path.L : moved;
          const [a, b] = path && path.pts.length > 1 ? path.pts.slice(-2) : [last.xy, fix.xy];
          heading = headingOf(b[0] - a[0], b[1] - a[1]);    // the way it was actually going
        }
        const speed = Math.min(MAX_SPEED, travelled / dt);
        this.speed = this.speed ? (this.speed + speed) / 2 : speed;
      }
    }
    this.fix = fix; this.route = route; this.along = along;
    this.received = now; this.age = Math.max(0, age);
    this.path = null;
    if (graph && this.speed > 0) {
      const reach = CAUTION * this.speed * MAX_AHEAD;
      if (along !== null) {
        this.path = slice(route, along, reach);
        if (this.path) heading = pathPose(this.path, 0).heading ?? heading;
      } else {
        const ahead = graph.ahead(fix.xy, heading, reach);
        this.path = ahead && ahead.length > 1 ? buildPath(ahead) : null;
      }
    }
    this.base = heading;

    const target = this.target(now);
    this.offset = before ? [before.x - target.x, before.n - target.n] : [0, 0];
    if (Math.hypot(...this.offset) > JUMP) { this.offset = [0, 0]; this.shown = null; }
    this.heading = before ? this.heading : target.heading;
    // drawn a little ahead of the new estimate: decided once, here, so that a wait can never end in a jump
    const r = this.heading * Math.PI / 180, lead = this.offset[0] * Math.sin(r) + this.offset[1] * Math.cos(r);
    this.wait = !!this.path && lead > 0 && Math.hypot(...this.offset) < HOLD;   // a stopped bus would never catch up
  }

  // the estimate for this moment, before any blending
  target(now) {
    if (!this.path || !this.path.L) return { x: this.fix.xy[0], n: this.fix.xy[1], heading: this.base };
    const seconds = Math.min(MAX_AHEAD, this.age + (now - this.received) / 1000);
    const p = pathPose(this.path, Math.min(1, CAUTION * this.speed * seconds / this.path.L));
    return { x: p.x, n: p.n, heading: p.heading ?? this.base };
  }

  pose(now) {
    const t = this.target(now), k = Math.exp(-(now - this.received) / EASE);
    let x = t.x + this.offset[0] * k, n = t.n + this.offset[1] * k;
    if (this.shown) {
      const dx = x - this.shown[0], dy = n - this.shown[1], r = this.heading * Math.PI / 180;
      const d = Math.hypot(dx, dy);
      if (this.wait && dx * Math.sin(r) + dy * Math.cos(r) < 0) [x, n] = this.shown;
      else if (d > 0.5) this.heading = t.heading;
    }
    this.shown = [x, n];
    return { x, n, heading: this.heading };
  }
}

// A bus with no live position, placed by its timetable. times: [seconds from `at`, metres along the route, ...]
export class ScheduledMotion {
  constructor(times, path, at) { this.times = times; this.path = path; this.at = at; this.speed = 0; }

  pose(now) {
    if (!this.path) return null;
    const t = this.times, seconds = (now - this.at) / 1000;
    let i = 2; while (i < t.length - 2 && t[i] < seconds) i += 2;
    const u = Math.max(0, Math.min(1, (seconds - t[i - 2]) / (t[i] - t[i - 2] || 1)));
    const p = pathPose(this.path, Math.min(1, (t[i - 1] + (t[i + 1] - t[i - 1]) * u) / this.path.L));
    this.heading = p.heading ?? this.heading ?? 0;
    return { x: p.x, n: p.n, heading: this.heading };
  }
}
