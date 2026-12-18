// Live buses, bus stops and aircraft as instanced 3D models.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { toXY } from './world.js';
import { BusMotion, ScheduledMotion } from './motion.js';
import { buildPath } from './snap.js';
import { lineKey } from './filter.js';
import { part } from './geometry.js';
import { busInterior, isDoubleDecker } from './ride.js';

const rad = d => d * Math.PI / 180;

const OPERATOR_COLORS = { FABD: '#e4572e', SCAB: '#f4a300', SCNH: '#f4a300' };
const PALETTE = ['#2e86de', '#10ac84', '#8e44ad', '#e84393', '#f39c12', '#16a085'];
const operatorColor = op => {
  if (OPERATOR_COLORS[op]) return OPERATOR_COLORS[op];
  let h = 0; for (const ch of String(op || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
};

// A bus: body (tinted per operator) + glowing details (windows, lights, wheels). Forward is -Z.
function busGeometries() {
  const body = new THREE.BoxGeometry(2.55, 2.75, 11); body.translate(0, 1.78, 0);
  const detail = mergeGeometries([
    part(2.6, 0.95, 8.4, 0, 2.15, -0.3, '#ffe0a0', 1.5),            // side windows
    part(2.2, 1.15, 0.06, 0, 2.2, -5.52, '#ffe9bd', 1.2),           // windscreen
    part(1.9, 0.8, 0.06, 0, 2.2, 5.52, '#ffd9a0', 1.0),             // rear window
    part(1.5, 0.28, 0.06, 0, 3.0, -5.53, '#ff9a1f', 3.0),           // destination display
    part(0.45, 0.25, 0.07, -0.85, 0.85, -5.53, '#ffffff', 3.0), part(0.45, 0.25, 0.07, 0.85, 0.85, -5.53, '#ffffff', 3.0),   // headlights
    part(0.5, 0.22, 0.07, -0.85, 0.85, 5.53, '#ff2020', 2.5), part(0.5, 0.22, 0.07, 0.85, 0.85, 5.53, '#ff2020', 2.5),       // tail lights
    ...[-3.4, 3.4].flatMap(z => [-1.2, 1.2].map(x => part(0.3, 0.9, 0.95, x, 0.45, z, '#0a0a0a', 1))),                        // wheels
  ]);
  return { body, detail };
}

// A UK roadside bus stop at true size: post, flag with a bus on both faces, timetable case. Traffic runs towards -Z and
// the kerb is on its left, so the flag reaches out to +X and faces up and down the road.
function busStopGeometry() {
  const bus = face => [                                           // the bus pictogram on one face of the flag
    part(0.46, 0.3, 0.012, 0.45, 2.66, face * 0.038, '#111111'),
    part(0.17, 0.11, 0.012, 0.34, 2.71, face * 0.046, '#f2f2f2'), part(0.17, 0.11, 0.012, 0.56, 2.71, face * 0.046, '#f2f2f2'),
    part(0.09, 0.09, 0.012, 0.32, 2.49, face * 0.038, '#111111'), part(0.09, 0.09, 0.012, 0.58, 2.49, face * 0.038, '#111111'),
  ];
  return mergeGeometries([
    part(0.09, 3.1, 0.09, 0, 1.55, 0, '#9aa3ad'),                 // post
    part(0.14, 0.06, 0.14, 0, 3.12, 0, '#c9d0d8'),                // cap
    part(0.7, 0.68, 0.06, 0.4, 2.62, 0, '#f2f2f2'),               // flag
    part(0.7, 0.18, 0.064, 0.4, 3.05, 0, '#1f6fe0'),              // blue top band
    ...bus(1), ...bus(-1),
    part(0.4, 0.62, 0.12, 0, 1.45, 0, '#2b323b'),                 // timetable case
    part(0.33, 0.52, 0.012, 0, 1.45, 0.064, '#e8e4d6'), part(0.33, 0.52, 0.012, 0, 1.45, -0.064, '#e8e4d6'),
    part(0.33, 0.08, 0.014, 0, 1.67, 0.066, '#1f6fe0'), part(0.33, 0.08, 0.014, 0, 1.67, -0.066, '#1f6fe0'),
  ]);
}

// A shelter on the pavement just short of the flag: open to the road (+X), glazed at the back and ends, bench inside.
function shelterGeometries() {
  const steel = '#59636e';
  const frame = mergeGeometries([
    ...[-2.55, -1.05].flatMap(x => [1.0, 4.2].map(z => part(0.08, 2.35, 0.08, x, 1.18, z, steel))),   // corner posts
    part(1.75, 0.12, 3.45, -1.8, 2.42, 2.6, '#2b323b'),                                              // roof
    part(0.08, 0.04, 2.6, -1.8, 2.34, 2.6, '#fff1c8', 1.4),                                          // light
    part(0.34, 0.08, 2.2, -2.3, 0.55, 2.6, '#c9772f'),                                               // bench
    ...[1.7, 3.5].map(z => part(0.08, 0.55, 0.08, -2.3, 0.27, z, steel)),
    part(0.05, 0.07, 3.2, -2.55, 1.15, 2.6, steel),                                                  // rail across the back
  ]);
  const glass = mergeGeometries([
    part(0.03, 1.8, 3.12, -2.55, 1.35, 2.6, '#9fd4ff'),                                              // back
    part(1.42, 1.8, 0.03, -1.8, 1.35, 1.0, '#9fd4ff'), part(1.42, 1.8, 0.03, -1.8, 1.35, 4.2, '#9fd4ff'),
  ]);
  return { frame, glass };
}

function planeGeometry() {
  return mergeGeometries([
    part(3, 3, 32, 0, 0, 0, '#9fe9ff', 2.2), part(32, 0.7, 6, 0, 0, 1, '#9fe9ff', 2.2), part(11, 0.6, 4, 0, 1.2, 13, '#9fe9ff', 2.2), part(0.6, 5, 3.5, 0, 2.2, 13, '#9fe9ff', 2.2),
  ]);
}

const WHITE = new THREE.Color('#ffffff');
// stop signs: distances are from the camera to the ground it is looking at, or to the stop itself for names
const STOP_RANGE = 3000, STOP_CLOSE = 450, STOP_NAMES = 320, STOP_NAME_MAX = 15;
// up close the model at true size (a little over, further back); beyond STOP_CLOSE a marker big enough to see
const stopSize = d => Math.round((d < STOP_CLOSE ? Math.min(2, Math.max(1, d / 180)) : Math.min(7, d / 180)) * 4) / 4;

// a ribbon along a route path; its half-width is a uniform so it can stay visible when the camera is far away
function routeMesh(path, color, width) {
  const pos = [], side = [];
  for (let i = 1; i < path.pts.length; i++) {
    const [ax, ay] = path.pts[i - 1], [bx, by] = path.pts[i], len = Math.hypot(bx - ax, by - ay) || 1;
    const ux = (bx - ax) / len, uy = (by - ay) / len;
    // [point, offset in half-widths]: each piece runs half a width past its ends, so bends have no notches
    const corners = [[ax, ay, -ux - uy, -uy + ux], [ax, ay, -ux + uy, -uy - ux], [bx, by, ux + uy, uy - ux], [bx, by, ux - uy, uy + ux]];
    for (const k of [0, 1, 2, 0, 2, 3]) { const [x, y, dx, dy] = corners[k]; pos.push(x, 0.6, -y); side.push(dx, 0, -dy); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aSide', new THREE.Float32BufferAttribute(side, 3));
  const material = new THREE.MeshBasicMaterial({ color, fog: false, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  material.onBeforeCompile = shader => {
    shader.uniforms.uHalf = width;
    shader.vertexShader = 'attribute vec3 aSide; uniform float uHalf;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed += aSide * uHalf;');
  };
  const mesh = new THREE.Mesh(g, material); mesh.renderOrder = 8; mesh.frustumCulled = false;
  return mesh;
}

export class Vehicles {
  constructor(scene, camera, domLayer) {
    this.scene = scene; this.camera = camera; this.layer = domLayer;
    this.buses = new Map(); this.aircraft = new Map(); this.busIds = []; this.planeIds = [];
    this.rideId = null; this.labelPool = [];
    this.interiors = [busInterior(false), busInterior(true)];
    this.interior = new THREE.Mesh(this.interiors[0], new THREE.MeshBasicMaterial({ vertexColors: true }));
    this.interior.visible = false; this.interior.frustumCulled = false; this.interior.renderOrder = 23; scene.add(this.interior);
    this.graph = null; this.snapEnabled = true; this.predictedCount = 0;
    this.shapes = new Map(); this.routeLines = new Map(); this.routeWanted = new Map();
    this.filter = ''; this.routeBus = null; this.routeWidth = { value: 3.5 };
    this.tmp = new THREE.Object3D(); this.col = new THREE.Color(); this.v = new THREE.Vector3();

    // buses
    const { body, detail } = busGeometries();
    this.busBody = new THREE.InstancedMesh(body, new THREE.MeshLambertMaterial({ color: '#ffffff' }), 700);
    this.busDetail = new THREE.InstancedMesh(detail, new THREE.MeshBasicMaterial({ vertexColors: true }), 700);
    for (const m of [this.busBody, this.busDetail]) {
      m.count = 0; m.frustumCulled = false; m.renderOrder = 20; m.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(m);
    }
    this.busBody.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(700 * 3), 3);

    // scheduled buses (no live position): the same shapes, see-through
    const faint = material => { const m = material.clone(); m.transparent = true; m.opacity = 0.8; m.depthWrite = false; return m; };
    this.ghostBody = new THREE.InstancedMesh(body, faint(this.busBody.material), 300);
    this.ghostDetail = new THREE.InstancedMesh(detail, faint(this.busDetail.material), 300);
    for (const m of [this.ghostBody, this.ghostDetail]) {
      m.count = 0; m.frustumCulled = false; m.renderOrder = 21; m.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(m);
    }
    this.ghostBody.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(300 * 3), 3);
    this.ghostIds = [];

    // aircraft
    this.planes = new THREE.InstancedMesh(planeGeometry(), new THREE.MeshBasicMaterial({ vertexColors: true }), 200);
    this.planes.count = 0; this.planes.frustumCulled = false; this.planes.renderOrder = 22; this.planes.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
    scene.add(this.planes);
    this.planeLines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#2fd8ff', transparent: true, opacity: 0.35 }));
    this.planeLines.frustumCulled = false; scene.add(this.planeLines);

    this.stops = []; this.stopAt = []; this.stopScale = 1;
  }

  // ---- bus stops (static) ----
  async loadStops(project = toXY) {
    const [fc, sheltered] = await Promise.all([
      fetch('/stops.json').then(r => r.json()),
      fetch('/map/shelters.json').then(r => r.json()).then(codes => new Set(codes)).catch(() => new Set()),
    ]);
    const COMPASS = { N: 0, NE: 45, E: 90, SE: 135, S: 180, SW: 225, W: 270, NW: 315 };
    const n = fc.features.length;
    const pole = new THREE.InstancedMesh(new THREE.BoxGeometry(0.22, 3.2, 0.22).translate(0, 1.6, 0), new THREE.MeshLambertMaterial({ color: '#6b7785' }), n);
    const sign = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.65, 0.65, 0.5, 14).translate(0, 3.4, 0), new THREE.MeshBasicMaterial({ color: new THREE.Color('#2dff9a').multiplyScalar(1.3) }), n);
    const model = new THREE.InstancedMesh(busStopGeometry(), new THREE.MeshBasicMaterial({ vertexColors: true }), n);
    this.shelterStops = fc.features.flatMap((f, i) => sheltered.has(f.properties.code) ? [i] : []);
    const shapes = shelterGeometries(), m = this.shelterStops.length;
    const frame = new THREE.InstancedMesh(shapes.frame, new THREE.MeshBasicMaterial({ vertexColors: true }), m);
    const glass = new THREE.InstancedMesh(shapes.glass, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.25, depthWrite: false }), m);
    const o = new THREE.Object3D();
    fc.features.forEach((f, i) => {
      const [x, north] = project(...f.geometry.coordinates);
      o.position.set(x, 0, -north); o.rotation.set(0, -rad(COMPASS[f.properties.bearing] ?? 0), 0); o.updateMatrix();
      pole.setMatrixAt(i, o.matrix); sign.setMatrixAt(i, o.matrix); model.setMatrixAt(i, o.matrix);
      this.stops.push(f.properties);
      this.stopAt.push([x, -north, o.rotation.y]);
    });
    this.shelterStops.forEach((i, k) => {
      model.getMatrixAt(i, o.matrix); frame.setMatrixAt(k, o.matrix); glass.setMatrixAt(k, o.matrix);
    });
    for (const m of [pole, sign, model, frame, glass]) { m.frustumCulled = false; m.renderOrder = 15; m.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7); this.scene.add(m); }
    this.stopSign = sign; this.stopPole = pole; this.stopModel = model; this.shelterFrame = frame; this.shelterGlass = glass;
  }

  // ---- data in ----
  // serverNow: the server's clock in ms, so report ages are right even if the visitor's clock is not
  ingestBuses(list, serverNow = Date.now()) {
    const seen = new Set(), now = performance.now(), graph = this.snapEnabled ? this.graph : null;
    for (const a of list) {
      const id = `${a.operator}:${a.id}`; seen.add(id);
      let b = this.buses.get(id);
      if (!b) { b = { id, motion: new BusMotion(), color: operatorColor(a.operator) }; this.buses.set(id, b); }
      const recorded = Date.parse(a.recorded) / 1000 || serverNow / 1000;
      b.motion.report({ xy: toXY(a.lon, a.lat), recorded, bearing: a.bearing, route: this.shape(a.route) }, graph, serverNow / 1000 - recorded, now);
      b.props = a; b.age = serverNow / 1000 - recorded; b.ageAt = now;
      if (!b.cur) { const p = b.motion.pose(now); b.cur = [p.x, p.n]; }
    }
    for (const [id, b] of this.buses) if (!b.scheduled && !seen.has(id)) this.buses.delete(id);
    this.predictedCount = [...this.buses.values()].filter(b => !b.scheduled && b.motion.path).length;
    this.drawRoutes();
  }

  // buses placed by the timetable: [{ id, line, operator, destination, route, times }]
  ingestScheduled(list) {
    const seen = new Set(), now = performance.now();
    for (const a of list) {
      const id = `scheduled:${a.id}`; seen.add(id);
      let b = this.buses.get(id);
      if (!b) { b = { id, scheduled: true, color: operatorColor(a.operator) }; this.buses.set(id, b); }
      b.props = a; b.motion = new ScheduledMotion(a.times, this.shape(a.route), now);
    }
    for (const [id, b] of this.buses) if (b.scheduled && !seen.has(id)) this.buses.delete(id);
    this.drawRoutes();
  }

  // the path of a timetabled route shape; fetched once, null until it has arrived
  shape(id) {
    if (!id) return null;
    if (!this.shapes.has(id)) {
      const entry = { path: null };
      entry.loaded = fetch('/api/shape?id=' + encodeURIComponent(id)).then(r => (r.ok ? r.json() : Promise.reject(r.status))).then(flat => {
        const pts = [];
        for (let i = 0; i < flat.length; i += 2) pts.push(toXY(flat[i], flat[i + 1]));
        entry.path = buildPath(pts);
      }).catch(() => this.shapes.delete(id));               // try again with the next report
      this.shapes.set(id, entry);
    }
    return this.shapes.get(id).path;
  }

  // show only one line's buses ('' for all of them)
  setFilter(key) {
    this.filter = key;
    this.drawRoutes();
  }
  visible(b) { return !this.filter || lineKey(b.props) === this.filter; }

  // one bus whose route is drawn when no line is being filtered (null for none)
  showRoute(busId) { this.routeBus = busId; this.drawRoutes(); }

  // draw the routes wanted now: those of the filtered line's buses, or of the clicked bus
  async drawRoutes() {
    const buses = this.filter ? [...this.buses.values()].filter(b => this.visible(b)) : [this.buses.get(this.routeBus)].filter(Boolean);
    const wanted = new Map(buses.filter(b => b.props.route).map(b => [b.props.route, b.color]));
    for (const [id, line] of this.routeLines) if (!wanted.has(id)) { this.scene.remove(line); line.geometry.dispose(); line.material.dispose(); this.routeLines.delete(id); }
    this.routeWanted = wanted;
    await Promise.all([...wanted.keys()].map(async id => {
      this.shape(id);
      await this.shapes.get(id)?.loaded;
      const path = this.shapes.get(id)?.path;
      if (!path || !this.routeWanted.has(id) || this.routeLines.has(id)) return;
      const line = routeMesh(path, this.routeWanted.get(id), this.routeWidth);
      this.routeLines.set(id, line); this.scene.add(line);
    }));
  }

  // seconds since the bus reported the position we are working from
  reportAge(id) { const b = this.buses.get(id); return b ? Math.max(0, b.age + (performance.now() - b.ageAt) / 1000) : null; }

  ingestAircraft(list) {
    const seen = new Set(), now = performance.now();
    for (const a of list) { seen.add(a.hex); this.aircraft.set(a.hex, { ...a, t0: now, xy: toXY(a.lon, a.lat) }); }
    for (const k of this.aircraft.keys()) if (!seen.has(k)) this.aircraft.delete(k);
  }

  isDouble(id) { const p = this.buses.get(id)?.props; return !!p && isDoubleDecker(p.operator, p.id); }

  // where a bus is drawn, or null if it has gone or the route filter hides it
  busPose(id) { const b = this.buses.get(id); return b?.cur && this.visible(b) ? { x: b.cur[0], n: b.cur[1], heading: b.heading ?? 0 } : null; }

  update(now, daylight) {
    const o = this.tmp;
    this.interior.visible = false;
    let i = 0, g = 0; this.busIds.length = 0; this.ghostIds.length = 0;
    for (const b of this.buses.values()) {
      if (b.scheduled && !b.motion.path) b.motion.path = this.shape(b.props.route);      // its route was still loading
      const p = b.motion.pose(now);
      if (!p) continue;
      b.cur = [p.x, p.n]; b.heading = p.heading;             // hidden buses keep moving too
      if (!this.visible(b)) continue;
      if (b.id === this.rideId) {                            // you are in it: draw the inside, not the outside
        this.interior.position.set(p.x, 0, -p.n); this.interior.rotation.y = -rad(p.heading); this.interior.geometry = this.interiors[this.isDouble(b.id) ? 1 : 0]; this.interior.visible = true; continue;
      }
      if (b.scheduled) {
        if (g >= 300) continue;
        o.position.set(p.x, 0, -p.n); o.rotation.set(0, -rad(p.heading), 0); o.updateMatrix();
        this.ghostBody.setMatrixAt(g, o.matrix); this.ghostDetail.setMatrixAt(g, o.matrix);
        // pale, to stand out from live buses and from its own route line
        this.ghostBody.setColorAt(g, this.col.set(b.color).lerp(WHITE, 0.65));
        this.ghostIds[g] = b.id; g++;
        continue;
      }
      if (i >= 700) continue;
      o.position.set(p.x, 0, -p.n); o.rotation.set(0, -rad(p.heading), 0); o.updateMatrix();
      this.busBody.setMatrixAt(i, o.matrix); this.busDetail.setMatrixAt(i, o.matrix);
      this.busBody.setColorAt(i, this.col.set(b.color)); this.busIds[i] = b.id; i++;
    }
    this.busBody.count = this.busDetail.count = i;
    this.ghostBody.count = this.ghostDetail.count = g;
    this.ghostBody.instanceMatrix.needsUpdate = this.ghostDetail.instanceMatrix.needsUpdate = this.ghostBody.instanceColor.needsUpdate = true;
    this.busBody.instanceMatrix.needsUpdate = this.busDetail.instanceMatrix.needsUpdate = true;
    if (this.busBody.instanceColor) this.busBody.instanceColor.needsUpdate = true;
    this.busDetail.material.color.setScalar(0.45 + 0.55 * (1 - daylight * 0.55));   // windows/lights dimmer in daylight
    this.ghostDetail.material.color.copy(this.busDetail.material.color);

    // aircraft: dead-reckon between 5 s updates; scale up with distance so they stay visible
    let k = 0; this.planeIds.length = 0; const lines = [];
    for (const a of this.aircraft.values()) {
      if (k >= 200) break;
      const dt = Math.min(15, (now - a.t0) / 1000), dist = a.gs * 0.514444 * dt, tr = rad(a.track);
      const x = a.xy[0] + Math.sin(tr) * dist, n = a.xy[1] + Math.cos(tr) * dist, alt = a.altFt * 0.3048;
      a.cur = [x, n]; a.alt = alt;
      const camDist = this.camera.position.distanceTo(this.v.set(x, alt, -n));
      const s = Math.min(60, Math.max(1, camDist / 450));
      o.position.set(x, alt, -n); o.rotation.set(0, -tr, 0); o.scale.setScalar(s); o.updateMatrix(); o.scale.setScalar(1);
      this.planes.setMatrixAt(k, o.matrix); this.planeIds[k] = a.hex; k++;
      if (alt > 5) lines.push(x, 0, -n, x, alt, -n);
    }
    this.planes.count = k; this.planes.instanceMatrix.needsUpdate = true;
    this.routeWidth.value = Math.max(3.5, this.camera.position.y * 0.0022);   // wider the higher the camera is
    this.planeLines.geometry.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
    this.planeLines.geometry.computeBoundingSphere();

    this.updateStops();
    this.updateLabels(daylight);
  }

  updateStops() {
    if (!this.stopSign) return;
    const down = -this.camera.getWorldDirection(this.v).y, height = this.camera.position.y;
    const dist = this.rideId ? 0 : down > 0.05 ? height / down : Infinity;   // riding: the street is all around
    this.stopModel.visible = this.shelterFrame.visible = this.shelterGlass.visible = dist < STOP_CLOSE;
    this.stopSign.visible = this.stopPole.visible = dist >= STOP_CLOSE && dist < STOP_RANGE;
    const s = stopSize(dist);
    if (dist >= STOP_RANGE || s === this.stopScale) return;
    this.stopScale = s;
    const o = this.tmp;
    this.stopAt.forEach(([x, z, turn], i) => {
      o.position.set(x, 0, z); o.rotation.set(0, turn, 0); o.scale.setScalar(s); o.updateMatrix();
      for (const m of [this.stopSign, this.stopPole, this.stopModel]) m.setMatrixAt(i, o.matrix);
    });
    this.shelterStops.forEach((i, k) => {
      this.stopModel.getMatrixAt(i, o.matrix); this.shelterFrame.setMatrixAt(k, o.matrix); this.shelterGlass.setMatrixAt(k, o.matrix);
    });
    o.scale.setScalar(1);
    for (const m of [this.stopSign, this.stopPole, this.stopModel, this.shelterFrame, this.shelterGlass]) m.instanceMatrix.needsUpdate = true;
  }

  // ---- floating text labels ----
  label(i) {
    if (!this.labelPool[i]) { const d = document.createElement('div'); d.className = 'tag'; this.layer.appendChild(d); this.labelPool[i] = d; }
    return this.labelPool[i];
  }
  updateLabels(daylight) {
    let n = 0; const cam = this.camera, w = innerWidth, h = innerHeight, v = this.v;
    const show = (text, x, y, z, cls, dist) => {
      v.set(x, y, z).project(cam);
      if (v.z > 1 || Math.abs(v.x) > 1.05 || Math.abs(v.y) > 1.05) return;
      const el = this.label(n++); el.className = 'tag ' + cls; el.textContent = text; el.style.display = 'block';
      el.style.transform = `translate(-50%,-120%) translate(${(v.x * 0.5 + 0.5) * w}px,${(-v.y * 0.5 + 0.5) * h}px)`;
    };
    for (const b of this.buses.values()) {
      if (!b.cur || !this.visible(b) || b.id === this.rideId) continue;
      const d = cam.position.distanceTo(v.set(b.cur[0], 0, -b.cur[1]));
      if ((d < 900 || this.filter) && n < 70) show(b.props.line, b.cur[0], 3.6, -b.cur[1], b.scheduled ? 'bus sched' : 'bus', d);
    }
    for (const a of this.aircraft.values()) if (a.cur) show(`${a.callsign}  ${a.onGround ? 'GND' : a.altFt.toLocaleString() + ' ft'}`, a.cur[0], a.alt + 25, -a.cur[1], 'air', 0);
    if (this.stopModel?.visible || this.stopSign?.visible) {
      const near = [];
      this.stopAt.forEach(([x, z], i) => {
        const d = Math.hypot(cam.position.x - x, cam.position.y, cam.position.z - z);
        if (d < STOP_NAMES) near.push([d, i, x, z]);
      });
      near.sort((a, b) => a[0] - b[0]);
      for (const [d, i, x, z] of near.slice(0, STOP_NAME_MAX)) show(this.stops[i].name, x, 3.6 * this.stopScale, z, 'stop', d);
    }
    for (let i = n; i < this.labelPool.length; i++) this.labelPool[i].style.display = 'none';
  }

  // ---- picking ----
  pick(raycaster) {
    const hits = raycaster.intersectObjects([this.busBody, this.ghostBody, this.planes, ...[this.stopModel, this.stopSign, this.shelterFrame, this.shelterGlass].filter(m => m?.visible)], false);
    if (!hits.length) return null;
    const h = hits[0];
    if (h.object === this.busBody) { const b = this.buses.get(this.busIds[h.instanceId]); return b && { type: 'bus', bus: b }; }
    if (h.object === this.ghostBody) { const b = this.buses.get(this.ghostIds[h.instanceId]); return b && { type: 'bus', bus: b }; }
    if (h.object === this.planes) { const a = this.aircraft.get(this.planeIds[h.instanceId]); return a && { type: 'plane', plane: a }; }
    const i = h.object === this.shelterFrame || h.object === this.shelterGlass ? this.shelterStops[h.instanceId] : h.instanceId;
    return { type: 'stop', stop: this.stops[i], point: h.point };
  }
}
