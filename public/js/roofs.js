// Pitched (gable) roofs generated from a building footprint. The data has no roof shapes, so this is an estimate:
// small, narrow, roughly rectangular buildings get two slopes with the ridge along their long side.

const PITCH = 0.75;                                        // rise per metre of half-width (about 37°)

// smallest rectangle around the ring, tried along each edge: unit vector across the short side, its range, and area
function boundingBox(ring) {
  let best = null;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length], L = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (L < 0.1) continue;
    const ux = (q[0] - p[0]) / L, uy = (q[1] - p[1]) / L;
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const [x, y] of ring) {
      const a = x * ux + y * uy, b = y * ux - x * uy;
      a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b);
    }
    const size = (a1 - a0) * (b1 - b0);
    if (!best || size < best.size) {
      best = a1 - a0 >= b1 - b0 ? { size, nx: -uy, ny: ux, lo: b0, hi: b1 } : { size, nx: ux, ny: uy, lo: a0, hi: a1 };
    }
  }
  return best;
}

const areaOf = ring => Math.abs(ring.reduce((s, p, i) => { const q = ring[(i + 1) % ring.length]; return s + (p[0] - ring[0][0]) * (q[1] - ring[0][1]) - (q[0] - ring[0][0]) * (p[1] - ring[0][1]); }, 0)) / 2;

// ring: [[x, y], ...] without a repeated closing point; height: ridge height in metres.
// Returns null (leave the roof flat) or { ring, top: height of each ring point, eave, faces: [indices, indices] }.
export function gableRoof(ring, height) {
  if (ring.length < 4 || ring.length > 16 || height > 13) return null;
  const area = areaOf(ring);
  if (area < 30 || area > 600) return null;
  const box = boundingBox(ring), half = (box.hi - box.lo) / 2, mid = (box.hi + box.lo) / 2;
  if (half < 2 || half > 8 || area / box.size < 0.75) return null;

  const side = ([x, y]) => { const s = x * box.nx + y * box.ny - mid; return Math.abs(s) < 0.05 ? 0 : s; };
  const out = [], sides = [];
  let onRidge = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length], a = side(p), b = side(q);
    out.push(p); sides.push(a); if (a === 0) onRidge++;
    if (a * b < 0) {                                       // this edge crosses the ridge line
      const t = a / (a - b);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); sides.push(0); onRidge++;
    }
  }
  if (onRidge !== 2) return null;                          // the ridge would break into pieces

  const eave = height - Math.min(half * PITCH, height * 0.4);
  const top = sides.map(s => eave + (height - eave) * (1 - Math.min(1, Math.abs(s) / half)));
  const faces = [1, -1].map(dir => sides.flatMap((s, i) => (s * dir >= 0 ? [i] : [])));
  return { ring: out, top, eave, faces };
}
