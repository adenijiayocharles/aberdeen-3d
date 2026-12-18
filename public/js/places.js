// Area and street names over the map. Areas come from the locality each bus stop belongs to (NaPTAN), street names
// from public/map/streets.json (tools/bake_street_names.py).
import * as THREE from 'three';

const median = a => { const s = [...a].sort((p, q) => p - q); return s[Math.floor(s.length / 2)]; };

// [{ name, lon, lat, stops }], most stops first
export function areasFromStops(features, minStops = 4) {
  const groups = new Map();
  for (const f of features) {
    const name = f.properties.locality;
    if (!name) continue;
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(f.geometry.coordinates);
  }
  return [...groups].filter(([, pts]) => pts.length >= minStops)
    .map(([name, pts]) => ({ name: name === 'Aberdeen' ? 'City Centre' : name, lon: median(pts.map(p => p[0])), lat: median(pts.map(p => p[1])), stops: pts.length }))
    .sort((a, b) => b.stops - a.stops);
}

// labels: boxes { x, y, w, h } around their centres, most important first; keeps those not overlapping a kept one
export function declutter(labels) {
  const kept = [];
  for (const l of labels) if (kept.every(k => Math.abs(k.x - l.x) * 2 >= k.w + l.w || Math.abs(k.y - l.y) * 2 >= k.h + l.h)) kept.push(l);
  return kept;
}

// screen direction (pixels, y down) -> text rotation in degrees, flipped where needed so it reads left to right
export function readableAngle(dx, dy) {
  const a = Math.atan2(dy, dx) * 180 / Math.PI;
  return a > 90 ? a - 180 : a <= -90 ? a + 180 : a;
}

const panelBox = () => {                                   // the info panel counts as a placed label: nothing shows through it
  const r = document.getElementById('hud').getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height };
};

export class AreaLabels {
  constructor(areas, toXY, domLayer) {
    this.v = new THREE.Vector3();
    this.items = areas.map(a => {
      const [x, north] = toXY(a.lon, a.lat), el = document.createElement('div');
      el.className = 'tag area'; el.textContent = a.name; domLayer.appendChild(el);
      return { el, pos: new THREE.Vector3(x, 30, -north) };
    });
  }

  // returns the screen boxes now taken, for other labels to avoid
  update(camera) {
    const w = innerWidth, h = innerHeight, v = this.v, seen = [];
    for (const item of this.items) {
      const d = camera.position.distanceTo(item.pos);
      v.copy(item.pos).project(camera);
      // hidden when off screen, right on top of it, or too far away to tell which area it means
      if (v.z > 1 || Math.abs(v.x) > 1 || Math.abs(v.y) > 1 || d < 350 || d > 20000) continue;
      seen.push({ item, x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h, w: item.el.textContent.length * 10 + 24, h: 26 });
    }
    const kept = declutter([panelBox(), ...seen]), shown = new Map(kept.map(l => [l.item, l]));
    for (const item of this.items) {
      const l = shown.get(item);
      item.el.style.display = l ? 'block' : 'none';
      if (l) item.el.style.transform = `translate(-50%,-50%) translate(${l.x}px,${l.y}px)`;
    }
    return kept;
  }
}

// how close (metres) the camera must be for a street of each rank to be named: main roads first
const RANGE = { 1: 4500, 2: 2200, 3: 1100, 4: 450 };
const MAX_STREETS = 60;

export class StreetLabels {
  // list: [[name, x east, y north, direction x, direction y, rank], ...]
  constructor(list, domLayer) {
    this.items = list.map(([name, x, north, dx, dy, rank]) => ({ name, rank, pos: new THREE.Vector3(x, 1, -north), dir: new THREE.Vector3(dx, 0, -dy) }));
    this.layer = domLayer; this.pool = []; this.a = new THREE.Vector3(); this.b = new THREE.Vector3();
  }

  update(camera, taken) {
    const w = innerWidth, h = innerHeight, a = this.a, b = this.b, near = [];
    for (const item of this.items) {
      const d2 = camera.position.distanceToSquared(item.pos);
      if (d2 < RANGE[item.rank] ** 2) near.push({ item, order: item.rank * 1e9 + d2 });
    }
    near.sort((p, q) => p.order - q.order);
    const boxes = [];
    for (const { item } of near) {
      a.copy(item.pos).project(camera);
      if (a.z > 1 || Math.abs(a.x) > 1 || Math.abs(a.y) > 1) continue;
      b.copy(item.pos).addScaledVector(item.dir, 20).project(camera);
      const x = (a.x * 0.5 + 0.5) * w, y = (-a.y * 0.5 + 0.5) * h;
      if (boxes.some(o => o.item.name === item.name && Math.hypot(o.x - x, o.y - y) < 350)) continue;
      const angle = readableAngle((b.x - a.x) * w, -(b.y - a.y) * h), r = angle * Math.PI / 180, len = item.name.length * 6.6 + 8;
      boxes.push({ item, x, y, angle, w: Math.abs(len * Math.cos(r)) + Math.abs(14 * Math.sin(r)), h: Math.abs(len * Math.sin(r)) + Math.abs(14 * Math.cos(r)) });
    }
    const blocked = new Set(taken), shown = declutter([...taken, ...boxes]).filter(l => !blocked.has(l)).slice(0, MAX_STREETS);
    shown.forEach((l, i) => {
      let el = this.pool[i];
      if (!el) { el = this.pool[i] = document.createElement('div'); el.className = 'tag street'; this.layer.appendChild(el); }
      if (el.textContent !== l.item.name) el.textContent = l.item.name;
      el.style.display = 'block';
      el.style.transform = `translate(-50%,-50%) translate(${l.x}px,${l.y}px) rotate(${l.angle}deg)`;
    });
    for (let i = shown.length; i < this.pool.length; i++) this.pool[i].style.display = 'none';
    return [...taken, ...shown];
  }
}

// Shops, food, hotels and landmarks (public/map/places.json, tools/bake_places.py). Two passes per frame, so that
// landmarks are placed before street names and everything else after them.
const PLACE_RANGE = { 1: 7000, 2: 550 };                   // camera distance (metres) by tier
const MAX_PLACES = 40;                                     // small places shown at once

export class PlaceLabels {
  // list: [[name, x east, y north, group, tier, category, address], ...]
  constructor(list, domLayer) {
    this.items = list.map(([name, x, north, group, tier, category, address]) => ({ name, group, tier, category, address, pos: new THREE.Vector3(x, 14, -north) }));
    this.layer = domLayer; this.enabled = true; this.v = new THREE.Vector3();
    this.pools = { 1: [], 2: [] }; this.shown = { 1: [], 2: [] };
  }

  // draws one tier around the boxes already taken and returns all boxes now taken
  update(camera, taken, tier) {
    const w = innerWidth, h = innerHeight, v = this.v, near = [];
    if (this.enabled) for (const item of this.items) {
      if (item.tier !== tier) continue;
      const d2 = camera.position.distanceToSquared(item.pos);
      if (d2 < PLACE_RANGE[tier] ** 2) near.push({ item, d2 });
    }
    near.sort((p, q) => p.d2 - q.d2);
    const boxes = [];
    for (const { item } of near) {
      v.copy(item.pos).project(camera);
      if (v.z > 1 || Math.abs(v.x) > 1 || Math.abs(v.y) > 1) continue;
      boxes.push({ item, x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h, w: item.name.length * 6.8 + 14, h: 19 });
    }
    const blocked = new Set(taken), shown = declutter([...taken, ...boxes]).filter(l => !blocked.has(l)).slice(0, MAX_PLACES);
    const pool = this.pools[tier];
    shown.forEach((l, i) => {
      let el = pool[i];
      if (!el) { el = pool[i] = document.createElement('div'); this.layer.appendChild(el); }
      el.className = 'tag place ' + l.item.group;
      if (el.textContent !== l.item.name) el.textContent = l.item.name;
      el.style.display = 'block';
      el.style.transform = `translate(-50%,-50%) translate(${l.x}px,${l.y}px)`;
    });
    for (let i = shown.length; i < pool.length; i++) pool[i].style.display = 'none';
    this.shown[tier] = shown;
    return [...taken, ...shown];
  }

  // the place whose label is under a screen point (labels let the mouse through, so dragging and zooming still work)
  pick(x, y) {
    const hit = [...this.shown[1], ...this.shown[2]].find(l => Math.abs(l.x - x) * 2 <= l.w && Math.abs(l.y - y) * 2 <= l.h);
    return hit ? hit.item : null;
  }
}
