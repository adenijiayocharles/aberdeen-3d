import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { loadWorld, toXY, bounds } from './world.js';
import { skyState, SkyDome } from './sky.js';
import { Vehicles } from './vehicles.js';
import { RoadGraph } from './snap.js';
import { lineOptions } from './filter.js';
import { Ride, EYE, EYE_UP } from './ride.js';
import { AreaLabels, StreetLabels, PlaceLabels, areasFromStops } from './places.js';

const $ = id => document.getElementById(id);
const esc = t => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const params = new URLSearchParams(location.search);

// ---- time (real by default; ?sim=ISO-time and ?speed=N let you preview other times of day) ----
const speed = parseFloat(params.get('speed')) || 1, simBase = params.get('sim') ? Date.parse(params.get('sim')) : Date.now(), simStart = Date.now();
const nowDate = () => new Date(simBase + (Date.now() - simStart) * speed);

// ---- renderer / scene / camera ----
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
const lowQ = params.get('q') === 'low';
renderer.setPixelRatio(Math.min(devicePixelRatio, lowQ ? 1 : 1.5));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
$('stage').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.Fog('#000000', 1500, 16000);
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 3, 90000);
camera.position.set(-350, 520, 950);

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 0, 0);
controls.enableDamping = true; controls.dampingFactor = 0.08;
controls.maxPolarAngle = 1.47; controls.minDistance = 30; controls.maxDistance = 24000;
controls.screenSpacePanning = false;
controls.zoomToCursor = true;

const hemi = new THREE.HemisphereLight('#ffffff', '#222222', 0.6); scene.add(hemi);
const sun = new THREE.DirectionalLight('#ffffff', 1); scene.add(sun);
const skyDome = new SkyDome(scene);

// render into a multisampled target: the composer bypasses the canvas's own anti-aliasing
const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(innerWidth * renderer.getPixelRatio(), innerHeight * renderer.getPixelRatio(),
  { type: THREE.HalfFloatType, samples: lowQ ? 0 : 4 }));
composer.setSize(innerWidth, innerHeight);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.5, 0.35, 1.0);
if (!lowQ) composer.addPass(bloom);
composer.addPass(new OutputPass());

addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
});

// ---- weather ----
const WMO = { 0: 'clear', 1: 'mostly clear', 2: 'partly cloudy', 3: 'overcast', 45: 'fog', 48: 'freezing fog', 51: 'light drizzle', 53: 'drizzle', 55: 'heavy drizzle',
  56: 'freezing drizzle', 57: 'freezing drizzle', 61: 'light rain', 63: 'rain', 65: 'heavy rain', 66: 'freezing rain', 67: 'freezing rain', 71: 'light snow', 73: 'snow',
  75: 'heavy snow', 77: 'snow grains', 80: 'light showers', 81: 'showers', 82: 'heavy showers', 85: 'snow showers', 86: 'heavy snow showers',
  95: 'thunderstorm', 96: 'thunderstorm with hail', 99: 'thunderstorm with hail' };
const RAIN = { 51: .2, 53: .3, 55: .4, 56: .3, 57: .4, 61: .35, 63: .6, 65: .9, 66: .5, 67: .8, 80: .4, 81: .65, 82: .9, 95: .8, 96: .9, 99: 1 };
const SNOW = { 71: .3, 73: .6, 75: .9, 77: .3, 85: .5, 86: .8 };
const weather = { rain: 0, snow: 0, fog: 0 };

function flake() {   // a soft round dot; without a map, points are drawn as squares
  const c = document.createElement('canvas'); c.width = c.height = 32;
  const g = c.getContext('2d'), r = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  r.addColorStop(0.4, '#fff'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, 32, 32);
  return new THREE.CanvasTexture(c);
}

class Precip {   // rain streaks and snow flakes in a box that follows the camera target
  constructor(snow) {
    this.snow = snow; this.N = snow ? 5000 : 7000; this.R = 260; this.H = 220;
    this.p = new Float32Array(this.N * 3); this.seed = new Float32Array(this.N);
    for (let i = 0; i < this.N; i++) { this.p[3 * i] = (Math.random() - 0.5) * this.R * 2; this.p[3 * i + 1] = Math.random() * this.H; this.p[3 * i + 2] = (Math.random() - 0.5) * this.R * 2; this.seed[i] = Math.random(); }
    if (snow) {
      this.geo = new THREE.BufferGeometry(); this.geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.N * 3), 3));
      this.obj = new THREE.Points(this.geo, new THREE.PointsMaterial({ color: '#ffffff', map: flake(), alphaTest: 0.05, size: 1.2, transparent: true, opacity: 0.85, depthWrite: false, sizeAttenuation: true }));
    } else {
      this.geo = new THREE.BufferGeometry(); this.geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.N * 6), 3));
      this.obj = new THREE.LineSegments(this.geo, new THREE.LineBasicMaterial({ color: '#aac4e8', transparent: true, opacity: 0.45, depthWrite: false }));
    }
    this.obj.frustumCulled = false; this.obj.renderOrder = 30; scene.add(this.obj);
  }
  update(dt, amount, center) {
    this.obj.visible = amount > 0.01; if (!this.obj.visible) return;
    const n = Math.floor(this.N * amount), out = this.geo.attributes.position.array, p = this.p, R = this.R, H = this.H;
    for (let i = 0; i < n; i++) {
      const fall = this.snow ? 5 + this.seed[i] * 3 : 70 + this.seed[i] * 20;
      p[3 * i + 1] -= fall * dt;
      if (this.snow) { p[3 * i] += Math.sin(performance.now() / 900 + this.seed[i] * 40) * 1.2 * dt; }
      else p[3 * i] += 6 * dt;
      if (p[3 * i + 1] < 0) p[3 * i + 1] += H;
      if (p[3 * i] > R) p[3 * i] -= 2 * R; if (p[3 * i] < -R) p[3 * i] += 2 * R;
      const x = center.x + p[3 * i], y = p[3 * i + 1], z = center.z + p[3 * i + 2];
      if (this.snow) { out[3 * i] = x; out[3 * i + 1] = y; out[3 * i + 2] = z; }
      else { out.set([x, y, z, x - 0.4, y + 3.2, z], 6 * i); }
    }
    this.geo.setDrawRange(0, this.snow ? n : n * 2); this.geo.attributes.position.needsUpdate = true;
  }
}
const rainFx = new Precip(false), snowFx = new Precip(true);

// ---- world + vehicles ----
const boot = $('boot');
const status = t => { boot.textContent = t ? 'LOADING ' + t.toUpperCase() : ''; boot.style.display = t ? 'block' : 'none'; };
// pitched roofs and granite colours everywhere; ?roofs=0 shows the plain flat-topped blocks instead
const detailRadius = params.get('roofs') === '0' ? 0 : Infinity;
const world = await loadWorld(scene, status, { detailRadius });
const vehicles = new Vehicles(scene, camera, $('labels'));
await vehicles.loadStops();
const areaLabels = new AreaLabels(areasFromStops((await (await fetch('/stops.json')).json()).features), toXY, $('labels'));
const streetLabels = new StreetLabels(await (await fetch('/map/streets.json')).json(), $('labels'));
const placeLabels = new PlaceLabels(await (await fetch('/map/places.json')).json(), $('labels'));
$('places').addEventListener('change', e => { placeLabels.enabled = e.target.checked; });
vehicles.graph = new RoadGraph(world.roadData);
$('snap').addEventListener('change', e => { vehicles.snapEnabled = e.target.checked; });

// ---- route filter ----
let lineList = '', liveBuses = [], scheduledBuses = [];
function updateRouteMenu() {
  const options = lineOptions([...liveBuses, ...scheduledBuses], vehicles.filter), key = JSON.stringify(options), menu = $('line');
  if (key !== lineList) {                                    // rebuilding would close an open menu, so only on change
    lineList = key;
    menu.replaceChildren(new Option('all routes', ''), ...options.map(o => new Option(o.label, o.value)));
    menu.value = vehicles.filter;
  }
  const shown = vehicles.filter ? [...vehicles.buses.values()].filter(b => vehicles.visible(b)).length : null;
  $('count').textContent = `buses: ${liveBuses.length} live` + (scheduledBuses.length ? ` · ${scheduledBuses.length} scheduled` : '') +
    (shown !== null ? ` · showing ${shown}` : vehicles.predictedCount ? ` (${vehicles.predictedCount} moving, estimated)` : '');
}
$('line').addEventListener('change', e => {
  vehicles.setFilter(e.target.value);
  $('card').style.display = 'none'; vehicles.showRoute(null);
  updateRouteMenu();
});

// ---- sky / lighting ----
let sky = null, lastSkyKey = '';
function applySky(force) {
  const s = skyState(nowDate());
  const key = s.elevation.toFixed(1) + weather.rain.toFixed(2) + weather.fog.toFixed(2);
  if (!force && key === lastSkyKey) return; lastSkyKey = key; sky = s;
  world.applyPalette(s);
  const near = 1500 * (1 - 0.7 * weather.fog), far = 16000 * (1 - 0.45 * weather.rain) * (1 - 0.85 * weather.fog);
  world.setFog(near, far); scene.fog.color.copy(s.pal.fog); scene.fog.near = near; scene.fog.far = far;
  sun.color.copy(s.pal.sun); sun.intensity = Math.PI * (0.9 + s.lightIntensity * 0.9); sun.position.copy(s.lightDir).multiplyScalar(1000);
  hemi.color.copy(s.pal.ambient); hemi.groundColor.copy(s.pal.ambient).multiplyScalar(0.55 + 0.1 * s.day).lerp(s.pal.ground2, s.day * 0.6); hemi.intensity = Math.PI * (1.1 + 0.9 * s.day);
  bloom.strength = s.bloom * (1 - 0.3 * weather.fog); renderer.toneMappingExposure = 0.85 + 0.35 * s.day;
  const phase = s.elevation >= 5 ? 'day' : s.elevation >= -3 ? (s.azimuth < 180 ? 'dawn' : 'dusk') : 'night';
  $('sky').textContent = `sky: ${phase} (sun ${s.elevation.toFixed(0)}°)  ${nowDate().toISOString().slice(11, 16)} UTC`;
}
applySky(true); setInterval(() => applySky(false), speed > 1 ? 250 : 20000);

// ---- data feeds ----
async function poll(url, every, fn) {
  const run = async () => { try { const r = await fetch(url), d = await r.json(); if (!r.ok) throw new Error(d.error); fn(d, null, Date.parse(r.headers.get('date')) || Date.now()); } catch (e) { fn(null, e); } };
  run(); setInterval(run, every);
}
poll('/api/buses', 10000, (d, e, serverNow) => {
  if (e) { $('count').textContent = 'buses: ' + e.message; return; }
  vehicles.ingestBuses(d, serverNow); liveBuses = d; updateRouteMenu();
});
poll('/api/scheduled', 30000, (d, e) => {
  if (e) return;                                            // the live count already reports server trouble
  vehicles.ingestScheduled(d); scheduledBuses = d; updateRouteMenu();
});
poll('/api/aircraft', 5000, (d, e) => {
  if (e) { $('count2').textContent = 'aircraft: ' + e.message; return; }
  vehicles.ingestAircraft(d); $('count2').textContent = `aircraft: ${d.length} live`;
});
poll('/api/weather', 10 * 60000, (w, e) => {
  if (e) { $('wx').textContent = 'weather: ' + e.message; return; }
  const code = params.get('wx') ? +params.get('wx') : w.code;
  weather.rain = RAIN[code] || 0; weather.snow = SNOW[code] || 0; weather.fog = (code === 45 || code === 48) ? 0.8 : 0;
  $('wx').textContent = `weather: ${Math.round(w.tempC)}°C, ${WMO[code] || 'unknown'}, wind ${Math.round(w.windKmh)} km/h`;
  applySky(true);
});

// ---- riding a bus ----
const ride = new Ride(camera, controls), rideBar = $('ride');
function board(id) {
  const bus = vehicles.buses.get(id);
  if (!bus || !vehicles.busPose(id)) return;
  const double = vehicles.isDouble(id);
  vehicles.rideId = id; ride.start(double ? EYE_UP : EYE);
  $('ride-text').textContent = `${bus.props.line} to ${bus.props.destination || 'unknown'}` + (double ? ' · upstairs' : '') + (bus.scheduled ? ' (scheduled, not live)' : '');
  rideBar.style.display = 'flex'; document.body.classList.add('riding');
  card.style.display = 'none';
}
function getOff() {
  if (!ride.active) return;
  ride.stop(); vehicles.rideId = null;
  rideBar.style.display = 'none'; document.body.classList.remove('riding');
  card.style.display = 'none'; vehicles.showRoute(null);
}
$('off').addEventListener('click', getOff);
addEventListener('keydown', e => { if (e.key === 'Escape') getOff(); });

// ---- click cards ----
const card = $('card'), raycaster = new THREE.Raycaster();
let down = null;
renderer.domElement.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
renderer.domElement.addEventListener('pointermove', e => { if (ride.active && e.buttons) ride.look(e.movementX, e.movementY); });
renderer.domElement.addEventListener('pointerup', e => {
  if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
  raycaster.setFromCamera(new THREE.Vector2(e.clientX / innerWidth * 2 - 1, -(e.clientY / innerHeight) * 2 + 1), camera);
  const place = ride.active ? null : placeLabels.pick(e.clientX, e.clientY);   // their names are hidden while riding
  const hit = place ? { type: 'place', place } : vehicles.pick(raycaster);
  vehicles.showRoute(hit?.type === 'bus' ? hit.bus.id : ride.active ? vehicles.rideId : null);
  if (!hit) { card.style.display = 'none'; return; }
  showCard(hit, e.clientX, e.clientY);
});
$('card').addEventListener('click', e => {
  if (e.target.id === 'close') { card.style.display = 'none'; vehicles.showRoute(null); }
  if (e.target.id === 'follow') board(e.target.dataset.id);
});
// how old the position is; the bus is drawn further on than this report when it is moving
function ageText(id) {
  if (vehicles.buses.get(id)?.scheduled) return 'scheduled, not live: where the timetable says it should be';
  const age = vehicles.reportAge(id);
  if (age === null) return 'no longer reporting';
  return `reported ${age < 90 ? Math.round(age) + ' s' : Math.round(age / 60) + ' min'} ago` + (vehicles.buses.get(id).motion.path ? ' · position estimated' : '');
}
setInterval(() => { const el = card.querySelector('.age'); if (el && card.style.display !== 'none') el.textContent = ageText(el.dataset.bus); }, 1000);
function showCard(hit, x, y) {
  card.style.display = 'block';
  // keep the whole card on screen; call again whenever its content grows
  const place = () => {
    card.style.left = Math.max(8, Math.min(x + 14, innerWidth - card.offsetWidth - 8)) + 'px';
    card.style.top = Math.max(8, Math.min(y + 14, innerHeight - card.offsetHeight - 8)) + 'px';
  };
  if (hit.type === 'bus') {
    const p = hit.bus.props;
    card.innerHTML = `<span id="close">×</span><b>${esc(p.line)}</b> to ${esc(p.destination || 'unknown')}<br>${esc(p.operator || '')}<br><small class="age" data-bus="${esc(hit.bus.id)}">${ageText(hit.bus.id)}</small>` +
      `<br><button id="follow" data-id="${esc(hit.bus.id)}">Follow this bus</button>`;
    place();
  } else if (hit.type === 'place') {
    const p = hit.place;
    card.innerHTML = `<span id="close">×</span><b>${esc(p.name)}</b><br>${esc(p.category)}${p.address ? '<br>' + esc(p.address) : ''}`;
    place();
  } else if (hit.type === 'plane') {
    const a = hit.plane;
    card.innerHTML = `<span id="close">×</span><b>${esc(a.callsign)}</b>${a.type ? ' · ' + esc(a.type) : ''}${a.reg ? ' · ' + esc(a.reg) : ''}<br>${a.altFt.toLocaleString()} ft · ${Math.round(a.gs)} kt`;
    place();
  } else {
    const p = hit.stop;
    card.innerHTML = `<span id="close">×</span><b>${esc(p.name)}</b>${p.indicator ? ' (' + esc(p.indicator) + ')' : ''}<br>${esc([p.street, p.locality].filter(Boolean).join(', '))}` +
      `<br><small style="color:#888">stop ${esc(p.naptan || p.code)}${p.bearing ? ' · facing ' + esc(p.bearing) : ''}</small><div class="dep">loading departures…</div>`;
    place();
    fetch('/api/departures?stop=' + encodeURIComponent(p.code)).then(async r => {
      const d = await r.json(); if (!r.ok) throw new Error(d.error);
      // one operator for the whole list: name it once underneath; otherwise name it on each row
      const operators = [...new Set(d.departures.map(x => x.operator))], mixed = operators.length > 1;
      const rows = d.departures.map(x => `<tr><td>${esc(x.time)}</td><td><b>${esc(x.line)}</b></td><td>${esc(x.dest)}${mixed ? `<div class="op">${esc(x.operator)}</div>` : ''}` +
        `${x.nearestBusM != null ? `<div class="live">● nearest ${esc(x.line)} bus ${x.nearestBusM >= 1000 ? (x.nearestBusM / 1000).toFixed(1) + ' km' : x.nearestBusM + ' m'} away</div>` : ''}</td>` +
        `<td class="when">${x.inMin === 0 ? 'now' : x.inMin + ' min'}</td></tr>`).join('');
      const box = card.querySelector('.dep'); if (box) box.innerHTML = rows ? `<table>${rows}</table><small style="color:#888">Scheduled times${mixed ? '' : ' · ' + esc(operators[0])}</small>` : '<span class="none">No departures in the next 3 hours</span>';
      if (box) place();
    }).catch(e => { const box = card.querySelector('.dep'); if (box) box.innerHTML = `<span class="none">${esc(e.message)}</span>`; });
  }
}

// ---- my location ----
let meMarker = null, watching = null;
$('loc').addEventListener('click', () => {
  if (!navigator.geolocation) { $('err').textContent = 'Location is not available in this browser.'; return; }
  if (watching !== null) return;
  watching = navigator.geolocation.watchPosition(pos => {
    const [x, n] = toXY(pos.coords.longitude, pos.coords.latitude);
    if (!meMarker) {
      meMarker = new THREE.Group();
      meMarker.add(new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 60, 8).translate(0, 30, 0), new THREE.MeshBasicMaterial({ color: new THREE.Color('#35a2ff').multiplyScalar(2.5) })));
      meMarker.add(new THREE.Mesh(new THREE.RingGeometry(5, 7, 32).rotateX(-Math.PI / 2).translate(0, 0.6, 0), new THREE.MeshBasicMaterial({ color: new THREE.Color('#35a2ff').multiplyScalar(2.5), side: THREE.DoubleSide })));
      scene.add(meMarker);
      const off = camera.position.clone().sub(controls.target); controls.target.set(x, 0, -n); camera.position.copy(controls.target).add(off.setLength(Math.min(off.length(), 500)));
    }
    meMarker.position.set(x, 0, -n); $('err').textContent = '';
  }, e => { $('err').textContent = e.code === 1 ? 'Location blocked: allow it for this page in your browser.' : 'Location error: ' + e.message; watching = null; }, { enableHighAccuracy: true });
});

// ---- main loop ----
const clock = new THREE.Clock(), B = bounds();
let frames = 0, fpsT = performance.now();
function frame() {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, clock.getDelta()), now = performance.now();
  if (ride.active) {
    const bus = vehicles.busPose(vehicles.rideId);
    if (bus) ride.update(bus, now); else getOff();              // it stopped reporting, or the filter hid it
  } else {
    controls.target.x = THREE.MathUtils.clamp(controls.target.x, B[0], B[2]); controls.target.z = THREE.MathUtils.clamp(controls.target.z, -B[3], -B[1]);
    controls.update();
  }
  vehicles.update(now, sky ? sky.day : 0);
  skyDome.update(sky, camera);
  // most important first, each avoiding what is already placed
  let taken = areaLabels.update(camera);
  taken = placeLabels.update(camera, taken, 1);
  taken = streetLabels.update(camera, taken);
  placeLabels.update(camera, taken, 2);
  rainFx.update(dt, weather.rain, controls.target); snowFx.update(dt, weather.snow, controls.target);
  composer.render();
  if (params.has('debug') && ++frames % 30 === 0) { $('fps').textContent = Math.round(30000 / (performance.now() - fpsT)) + ' fps'; fpsT = performance.now(); }
}
frame();
window.__app = { camera, controls, vehicles, world, scene, renderer };   // handy for debugging in the console
