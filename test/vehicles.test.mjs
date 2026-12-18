import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Vehicles } from '../public/js/vehicles.js';
import { buildPath } from '../public/js/snap.js';

test('scheduled buses are drawn, can be picked, and obey the route filter', () => {
  globalThis.innerWidth = 1000; globalThis.innerHeight = 800;
  const layer = { appendChild() {} };
  globalThis.document = { createElement: () => ({ style: {} }) };
  const camera = new THREE.PerspectiveCamera(); camera.position.set(0, 500, 500); camera.updateMatrixWorld();
  const v = new Vehicles(new THREE.Scene(), camera, layer);
  v.drawRoutes = () => {};                                                  // route lines are fetched from the server
  v.shapes.set('s', { path: buildPath([[0, 0], [1000, 0]]), loaded: Promise.resolve() });
  v.ingestScheduled(['727', '35'].map((line, k) => ({ id: k, line, operator: 'SBLB', destination: 'x', route: 's', times: [0, 100, 600, 900] })));

  v.update(performance.now(), 1);
  assert.equal(v.ghostBody.count, 2);
  assert.deepEqual(v.ghostIds, ['scheduled:0', 'scheduled:1']);
  assert.equal(v.busBody.count, 0);

  v.setFilter('SBLB|727'); v.update(performance.now(), 1);
  assert.equal(v.ghostBody.count, 1);
});

// a view with one stop at Dyce, several kilometres from the city centre
async function stopScene(sheltered = []) {
  globalThis.innerWidth = 1000; globalThis.innerHeight = 800;
  const tags = [];
  globalThis.document = { createElement: () => { const el = { style: {} }; tags.push(el); return el; } };
  globalThis.fetch = async url => ({ json: async () => url.includes('shelters') ? sheltered : ({ features: [{ geometry: { coordinates: [-2.2, 57.2] }, properties: { code: '1', name: 'Dyce Station', bearing: 'N' } }] }) });
  const camera = new THREE.PerspectiveCamera(50, 1.25, 3, 90000);
  const v = new Vehicles(new THREE.Scene(), camera, { appendChild() {} });
  await v.loadStops((lon, lat) => [(lon + 2.0943) * 60385.08, (lat - 57.1497) * 111320]);
  const at = new THREE.Vector3().setFromMatrixPosition(new THREE.Matrix4().fromArray(v.stopSign.instanceMatrix.array));
  // stand `dist` metres from the stop, looking down at it
  const view = dist => {
    camera.position.set(at.x, dist * 0.6, at.z + dist * 0.8); camera.lookAt(at); camera.updateMatrixWorld();
    v.update(performance.now(), 0);
  };
  const size = (mesh = v.stopSign) => new THREE.Vector3().setFromMatrixScale(new THREE.Matrix4().fromArray(mesh.instanceMatrix.array)).x;
  const names = () => tags.filter(t => t.style.display === 'block').map(t => t.textContent);
  return { v, camera, view, size, names, at };
}

test('stops show wherever you are looking, not only near the city centre', async () => {
  const { v, view } = await stopScene();
  view(200);
  assert.equal(v.stopModel.visible, true);
  view(1100);
  assert.equal(v.stopSign.visible, true);
});

test('up close a stop is a real bus stop at true size; further off it is a marker', async () => {
  const { v, view, size } = await stopScene();
  view(60);
  assert.deepEqual([v.stopModel.visible, v.stopSign.visible, v.stopPole.visible], [true, false, false]);
  assert.equal(size(v.stopModel), 1);
  view(1100);
  assert.deepEqual([v.stopModel.visible, v.stopSign.visible, v.stopPole.visible], [false, true, true]);
  assert.ok(size() >= 4, `marker ${size()}`);
  view(5000);
  assert.deepEqual([v.stopModel.visible, v.stopSign.visible], [false, false]);
});

test('the bus stop stands about as tall as a person and a half, flag across the road', async () => {
  const { v } = await stopScene();
  v.stopModel.geometry.computeBoundingBox();
  const { min, max } = v.stopModel.geometry.boundingBox;
  assert.ok(min.y >= -0.01 && max.y > 2.8 && max.y < 3.5, `height ${max.y}`);
  assert.ok(max.x - min.x > 2 * (max.z - min.z), 'flag is broad to traffic and thin along the road');
});

test('stops are named up close only', async () => {
  const { view, names } = await stopScene();
  view(150);
  assert.deepEqual(names(), ['Dyce Station']);
  view(900);
  assert.deepEqual(names(), []);
});

test('a stop can be clicked as a model or a marker, not when hidden', async () => {
  const { v, camera, view, size, at } = await stopScene();
  const ray = new THREE.Raycaster();
  const click = height => { ray.set(camera.position, at.clone().setY(height).sub(camera.position).normalize()); return v.pick(ray); };
  view(60); assert.equal(click(2.7)?.stop.name, 'Dyce Station');
  view(1100); assert.equal(click(3.4 * size())?.stop.name, 'Dyce Station');
  view(5000); assert.equal(click(2.7), null);
});

test('only a stop with a shelter gets one, and only up close', async () => {
  const bare = await stopScene(); bare.view(60);
  assert.equal(bare.v.shelterFrame.count, 0);
  const { v, view } = await stopScene(['1']);
  view(60);
  assert.deepEqual([v.shelterFrame.count, v.shelterFrame.visible, v.shelterGlass.visible], [1, true, true]);
  view(1100);
  assert.deepEqual([v.shelterFrame.visible, v.shelterGlass.visible], [false, false]);
});

test('the shelter stands on the pavement, head height, and clicking it opens its stop', async () => {
  const { v, camera, view } = await stopScene(['1']);
  v.shelterFrame.geometry.computeBoundingBox();
  const { min, max } = v.shelterFrame.geometry.boundingBox;
  assert.ok(max.x < -0.2, `kerb side ${max.x}`);
  assert.ok(max.y > 2.2 && max.y < 2.8, `roof ${max.y}`);
  view(60);
  const m = new THREE.Matrix4(); v.shelterFrame.getMatrixAt(0, m);
  const roof = new THREE.Vector3((min.x + max.x) / 2, max.y - 0.05, (min.z + max.z) / 2).applyMatrix4(m);
  const ray = new THREE.Raycaster();
  const click = point => { ray.set(camera.position, point.sub(camera.position).normalize()); return v.pick(ray)?.stop.name; };
  assert.equal(click(roof), 'Dyce Station');
  // from inside the shelter, straight out through the back glass: nothing but glass that way
  ray.set(new THREE.Vector3(-1.8, 1.8, 3.4).applyMatrix4(m), new THREE.Vector3(-1, 0, 0).transformDirection(m));
  assert.equal(v.pick(ray)?.stop.name, 'Dyce Station');
});

test('the bus being ridden shows its inside instead of its outside, with stops visible at street level', async () => {
  const { v, camera } = await stopScene();
  v.drawRoutes = () => {};
  v.shapes.set('s', { path: buildPath([[0, 0], [1000, 0]]), loaded: Promise.resolve() });
  v.ingestScheduled(['727', '35'].map((line, k) => ({ id: k, line, operator: 'SBLB', destination: 'x', route: 's', times: [0, 100, 600, 900] })));
  camera.position.set(0, 2.4, 0); camera.lookAt(100, 2.4, 0); camera.updateMatrixWorld();   // level: never meets the ground
  v.rideId = 'scheduled:0';
  v.update(performance.now(), 0);
  assert.deepEqual(v.ghostIds, ['scheduled:1']);
  assert.equal(v.interior.visible, true);
  assert.equal(v.stopModel.visible, true);
  assert.ok(v.busPose('scheduled:0').x >= 0);
  v.rideId = null; v.update(performance.now(), 0);
  assert.equal(v.interior.visible, false);
  assert.equal(v.ghostIds.length, 2);
});

test('riding a double-decker shows the upstairs inside', async () => {
  const { v } = await stopScene();
  v.drawRoutes = () => {};
  v.shapes.set('s', { path: buildPath([[0, 0], [1000, 0]]), loaded: Promise.resolve() });
  v.ingestScheduled([['36655', '20A'], ['67866', '172']].map(([id, line]) => ({ id, line, operator: 'FABD', destination: 'x', route: 's', times: [0, 100, 600, 900] })));
  const top = () => { v.interior.geometry.computeBoundingBox(); return v.interior.geometry.boundingBox.max.y; };
  v.rideId = 'scheduled:36655'; v.update(performance.now(), 0);
  assert.equal(v.isDouble(v.rideId), true);
  assert.ok(top() > 4, `double ${top()}`);
  v.rideId = 'scheduled:67866'; v.update(performance.now(), 0);
  assert.equal(v.isDouble(v.rideId), false);
  assert.ok(top() < 3.3, `single ${top()}`);
});
