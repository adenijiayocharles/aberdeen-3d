// Riding a bus: the camera flies to a seat inside it, travels with it, and can look around until you get off.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { part } from './geometry.js';

// the seat, in the bus's own metres (forward is -Z, driver on +X); upstairs in a double-decker it is at the front
export const EYE = { x: 0, y: 2.45, z: -1.2 }, EYE_UP = { x: 0, y: 3.75, z: -3.9 };
const BOARD_MS = 1400, TURN_MS = 400, DRAG = 0.004, FOV = 70, NEAR = 0.2;

// Which buses are double-deckers. First numbers its fleet by type (3xxxx double-deck, 6xxxx single-deck) and Aberdeen's
// 710xx electrics are double-deck too. Other operators number differently, and timetabled buses have no number.
export const isDoubleDecker = (operator, id) => operator === 'FABD' && /^(3\d{4}|710\d\d)$/.test(id);

const WALL = '#3a4250', TRIM = '#1c2129', SEAT = '#2f5f9e', RAIL = '#f2b21a';
// the floor, ceiling, side walls with window pillars, lights and back shared by both kinds of bus
const shell = ({ floor, sill, head, ceiling, pillars }) => [
  part(2.56, 0.06, 11, 0, floor, 0, '#23272e'),
  part(2.56, 0.06, 11, 0, ceiling, 0, '#555d6b'),
  ...[-0.7, 0.7].map(x => part(0.12, 0.03, 9.5, x, ceiling - 0.04, 0.3, '#fff1c8', 1.1)),
  ...[-1.24, 1.24].flatMap(x => [
    part(0.08, sill - floor, 11, x, (sill + floor) / 2, 0, WALL),
    part(0.08, ceiling - head, 11, x, (ceiling + head) / 2, 0, WALL),
    ...pillars.map(z => part(0.09, head - sill, 0.14, x, (head + sill) / 2, z, TRIM)),
  ]),
  part(2.56, ceiling - floor, 0.1, 0, (ceiling + floor) / 2, 5.5, WALL),
];
const seats = (floor, rows) => rows.flatMap(z => [-0.75, 0.75].flatMap(x => [
  part(0.8, 0.75, 0.1, x, floor + 0.63, z, SEAT), part(0.8, 0.1, 0.5, x, floor + 0.28, z - 0.25, SEAT), part(0.8, 0.06, 0.12, x, floor + 1.03, z, RAIL),
]));

// the inside of a bus, open at the windows; a double-decker is its upper deck
export function busInterior(double = false) {
  if (double) return mergeGeometries([
    ...shell({ floor: 2.5, sill: 3.15, head: 4.15, ceiling: 4.4, pillars: [-5.45, -3.45, -1.45, 0.55, 2.55, 4.55, 5.45] }),
    ...seats(2.5, [-3.6, -2.5, -1.4, -0.3, 0.8, 1.9, 3.0, 4.1]),
    part(2.56, 0.55, 0.1, 0, 2.78, -5.48, TRIM),                             // below the front window
    part(2.56, 0.25, 0.1, 0, 4.28, -5.48, TRIM),                             // above it
    part(2.4, 0.05, 0.05, 0, 3.3, -5.3, RAIL),                               // front grab rail
    ...[[-0.38, -2.5], [0.38, 0.8], [-0.38, 3.0]].map(([x, z]) => part(0.05, 1.9, 0.05, x, 3.45, z, RAIL)),
  ]);
  return mergeGeometries([
    ...shell({ floor: 0.97, sill: 1.8, head: 2.85, ceiling: 3.13, pillars: [-5.45, -4.45, -2.45, -0.45, 1.55, 3.55, 5.45] }),
    ...seats(0.97, [-3.3, -2.3, 0.4, 1.4, 2.4, 3.4, 4.4]),
    part(2.56, 0.65, 0.3, 0, 1.33, -5.35, TRIM),                             // dashboard
    part(2.56, 0.28, 0.1, 0, 2.99, -5.48, TRIM),                             // above the windscreen
    part(0.9, 0.12, 0.05, 0, 2.98, -5.42, '#ff9a1f', 1.6),                   // destination glow
    part(0.34, 0.06, 0.34, 0.68, 1.72, -4.95, '#0c0d10'),                    // steering wheel
    ...[[-0.38, -3.8], [0.38, -0.9], [-0.38, 1.9]].map(([x, z]) => part(0.05, 2.1, 0.05, x, 2.05, z, RAIL)),   // poles
  ]);
}

const ease = k => k * k * (3 - 2 * k);

export class Ride {
  constructor(camera, controls) { this.camera = camera; this.controls = controls; this.active = false; }

  start(eye = EYE) {
    this.eye = eye;
    const { camera, controls } = this;
    if (!this.active) {
      this.saved = { offset: camera.position.clone().sub(controls.target), fov: camera.fov, near: camera.near };
      this.from = { position: camera.position.clone(), quaternion: camera.quaternion.clone() };
    }
    this.active = true; this.yaw = 0; this.pitch = 0; this.heading = null; this.t0 = null; this.last = null;
    controls.enabled = false;
    camera.fov = FOV; camera.near = NEAR; camera.updateProjectionMatrix();
  }

  look(dx, dy) {
    this.yaw -= dx * DRAG;
    this.pitch = Math.max(-1.1, Math.min(1.1, this.pitch + dy * DRAG));
  }

  // bus: { x, n, heading }, heading in degrees clockwise from north
  update(bus, now) {
    if (!this.active) return;
    const dt = this.seen === undefined ? 0 : Math.max(0, now - this.seen); this.seen = now;
    if (this.t0 === null) this.t0 = now;
    const target = bus.heading * Math.PI / 180;
    if (this.heading === null) this.heading = target;
    const turn = Math.atan2(Math.sin(target - this.heading), Math.cos(target - this.heading));
    this.heading += turn * (1 - Math.exp(-dt / TURN_MS));
    const s = Math.sin(this.heading), c = Math.cos(this.heading);
    const position = new THREE.Vector3(bus.x + this.eye.x * c - this.eye.z * s, this.eye.y, -bus.n + this.eye.x * s + this.eye.z * c);
    const facing = new THREE.Quaternion().setFromEuler(new THREE.Euler(this.pitch, -(this.heading + this.yaw), 0, 'YXZ'));
    const k = ease(Math.min(1, (now - this.t0) / BOARD_MS));
    this.camera.position.lerpVectors(this.from.position, position, k);
    this.camera.quaternion.slerpQuaternions(this.from.quaternion, facing, k);
    this.camera.updateMatrixWorld();
    this.controls.target.set(bus.x, 0, -bus.n);
    this.last = bus;
  }

  // back to the map, above where the bus has got to, from the same angle as before
  stop() {
    if (!this.active) return;
    const { camera, controls, saved } = this;
    this.active = false; this.seen = undefined; controls.enabled = true;
    camera.fov = saved.fov; camera.near = saved.near; camera.updateProjectionMatrix();
    if (this.last) controls.target.set(this.last.x, 0, -this.last.n);
    const offset = saved.offset.clone();
    offset.setLength(Math.max(80, Math.min(220, offset.length())));
    camera.position.copy(controls.target).add(offset); camera.lookAt(controls.target); camera.updateMatrixWorld();
  }
}
