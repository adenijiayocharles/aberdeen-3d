import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Ride, EYE, EYE_UP, busInterior, isDoubleDecker } from '../public/js/ride.js';

function scene() {
  const camera = new THREE.PerspectiveCamera(50, 1.5, 3, 90000);
  camera.position.set(-350, 520, 950);
  const controls = { enabled: true, target: new THREE.Vector3() };
  const ride = new Ride(camera, controls);
  const ahead = () => camera.getWorldDirection(new THREE.Vector3());
  return { camera, controls, ride, ahead };
}
const bus = { x: 100, n: 0, heading: 90 };                    // driving east
const close = (a, b, slack = 0.05) => assert.ok(Math.abs(a - b) < slack, `${a} is not ${b}`);

test('boarding flies the camera into the bus, looking the way it is going', () => {
  const { camera, controls, ride, ahead } = scene();
  ride.start();
  ride.update(bus, 16);
  assert.ok(camera.position.y > 100, 'still on the way in');
  ride.update(bus, 3000);
  close(camera.position.x, 100 - EYE.z); close(camera.position.y, EYE.y); close(camera.position.z, EYE.x);
  close(ahead().x, 1); close(ahead().z, 0);
  assert.equal(controls.enabled, false);
  assert.ok(camera.near < 0.5, 'the inside of the bus must not be cut away');
  close(controls.target.x, 100);                              // rain and snow are drawn around the target
});

test('the view turns with the bus, and dragging looks around inside it', () => {
  const { ride, ahead } = scene();
  ride.start(); ride.update(bus, 0); ride.update(bus, 3000);
  ride.look(-400, 0);                                         // drag left: look right
  ride.update(bus, 3016);
  assert.ok(ahead().z > 0.5, 'facing right of east is south');
  ride.look(400, 0);
  for (let t = 3032; t < 9000; t += 100) ride.update({ ...bus, heading: 0 }, t);
  close(ahead().z, -1); close(ahead().x, 0);
});

test('getting off gives back the map view, above where the bus now is', () => {
  const { camera, controls, ride } = scene();
  ride.start(); ride.update(bus, 0); ride.update(bus, 3000); ride.update({ ...bus, x: 800 }, 4000);
  ride.stop();
  assert.equal(ride.active, false);
  assert.equal(controls.enabled, true);
  assert.equal(camera.near, 3); assert.equal(camera.fov, 50);
  close(controls.target.x, 800, 0.5);
  const away = camera.position.distanceTo(controls.target);
  assert.ok(away > 60 && away < 400, `${away} m away`);
  assert.ok(camera.position.y > 40);
});

test('the seat has a clear view ahead through the windscreen', () => {
  const inside = new THREE.Mesh(busInterior(), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  const ray = new THREE.Raycaster(new THREE.Vector3(EYE.x, EYE.y, EYE.z), new THREE.Vector3(0, 0, -1));
  assert.equal(ray.intersectObject(inside).length, 0);
  for (const [dx, dy] of [[0, 1], [0, -1], [1, 0]]) {         // and is enclosed: roof, floor, side
    ray.set(ray.ray.origin, new THREE.Vector3(dx, dy, dx ? 0.6 : 0).normalize());
    assert.ok(ray.intersectObject(inside).length > 0, `open towards ${dx},${dy}`);
  }
});

test('First Aberdeen fleet numbers say which buses are double-deckers', () => {
  for (const id of ['36655', '37545', '39701', '71012']) assert.equal(isDoubleDecker('FABD', id), true, id);
  for (const id of ['65107', '67866', '69125']) assert.equal(isDoubleDecker('FABD', id), false, id);
  assert.equal(isDoubleDecker('SCNH', '36655'), false, 'other operators number differently');
  assert.equal(isDoubleDecker('SBLB', undefined), false);
});

test('in a double-decker you sit at the front upstairs, with a clear view out', () => {
  assert.ok(EYE_UP.y > EYE.y + 1 && EYE_UP.z < EYE.z);
  const inside = new THREE.Mesh(busInterior(true), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  const eye = new THREE.Vector3(EYE_UP.x, EYE_UP.y, EYE_UP.z), ray = new THREE.Raycaster(eye, new THREE.Vector3(0, 0, -1));
  assert.equal(ray.intersectObject(inside).length, 0);
  for (const [x, y, z] of [[0, 1, 0], [0, -1, 0], [1, 0, 0]]) {        // roof, floor, and a window pillar to the side
    ray.set(eye, new THREE.Vector3(x, y, z));
    if (x) ray.set(new THREE.Vector3(0, EYE_UP.y, -3.45), new THREE.Vector3(1, 0, 0));
    assert.ok(ray.intersectObject(inside).length > 0, `open towards ${x},${y}`);
  }
});

test('the camera boards at whichever seat it is given', () => {
  const { camera, ride } = scene();
  ride.start(EYE_UP); ride.update(bus, 0); ride.update(bus, 3000);
  close(camera.position.y, EYE_UP.y); close(camera.position.x, 100 - EYE_UP.z);
});
