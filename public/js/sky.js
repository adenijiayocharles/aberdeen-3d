// Real-time sky: sun position over Aberdeen -> colours, lighting, fog and bloom strength.
import * as THREE from 'three';

export const LAT = 57.15, LON = -2.09;

// Standard solar-position formulae. azimuth is compass degrees clockwise from north.
export function sunPosition(date, lat = LAT, lon = LON) {
  const r = Math.PI / 180, d = date.getTime() / 86400000 - 0.5 + 2440588 - 2451545;
  const M = r * (357.5291 + 0.98560028 * d);
  const L = M + r * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M)) + r * 102.9372 + Math.PI;
  const e = r * 23.4397, dec = Math.asin(Math.sin(e) * Math.sin(L)), ra = Math.atan2(Math.sin(L) * Math.cos(e), Math.cos(L));
  const H = r * (280.16 + 360.9856235 * d) + r * lon - ra, phi = r * lat;
  const elevation = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H)) / r;
  const azimuth = (Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi)) / r + 180 + 360) % 360;
  return { elevation, azimuth };
}

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const C = h => new THREE.Color(h);

// Night and day palettes. Everything is blended between these by how high the sun is.
const NIGHT = {
  skyTop: C('#02040a'), skyHorizon: C('#0b1322'), fog: C('#080d17'),
  ground: C('#0c0f13'), grass: C('#0b1a12'), farm: C('#0e1610'), golf: C('#0c1f14'), water: C('#071d33'),
  roadMajor: C('#ff9d3c').multiplyScalar(1.7), roadMid: C('#8fb4ff').multiplyScalar(0.9), roadMinor: C('#39465a'),
  path: C('#1f2733'), rail: C('#c3c9d6').multiplyScalar(0.8), river: C('#0d3a66'),
  resid: C('#1a2029'), comm: C('#27303d'), indus: C('#1c2026'), civic: C('#2a2f3a'), glass: C('#0a1018'),
  sun: C('#7f9bd0'), ambient: C('#33415c'), ground2: C('#0a0c10'),
};
const DAY = {
  skyTop: C('#5b8fd8'), skyHorizon: C('#cfe1f3'), fog: C('#c3d5e8'),
  ground: C('#bdc3b8'), grass: C('#a9c98f'), farm: C('#cdd69c'), golf: C('#93c27e'), water: C('#7fb4dc'),
  roadMajor: C('#fffdf6'), roadMid: C('#f6f3ea'), roadMinor: C('#ebe7dc'),
  path: C('#d8d2c2'), rail: C('#7a7f88'), river: C('#79afd9'),
  resid: C('#d9cdbd'), comm: C('#cfd3d8'), indus: C('#b9bcc0'), civic: C('#d7c4a8'), glass: C('#6f8aa6'),
  sun: C('#fff2d6'), ambient: C('#a9bdd6'), ground2: C('#aeb4a8'),
};
const DUSK_HORIZON = C('#ff8a4c'), DUSK_TOP = C('#3b4a7a');

export function skyState(date) {
  const { elevation, azimuth } = sunPosition(date);
  const day = smooth(-7, 7, elevation);             // 0 = night, 1 = full daylight
  const night = 1 - day;
  const dusk = Math.exp(-Math.pow((elevation - 1) / 5.5, 2)); // golden hour tint, peaks as the sun meets the horizon
  const pal = {};
  for (const k of Object.keys(NIGHT)) pal[k] = NIGHT[k].clone().lerp(DAY[k], day);
  pal.skyHorizon.lerp(DUSK_HORIZON, dusk * 0.75);
  pal.skyTop.lerp(DUSK_TOP, dusk * 0.5);
  pal.fog.lerp(DUSK_HORIZON, dusk * 0.35);
  const az = azimuth * Math.PI / 180, el = Math.max(elevation, 3) * Math.PI / 180;
  // world axes: x = east, z = -north
  const sunDir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).normalize();
  const moonDir = new THREE.Vector3(-0.4, 0.75, -0.5).normalize();
  const lightDir = sunDir.clone().lerp(moonDir, night > 0.5 ? 1 : 0).normalize();
  return { elevation, azimuth, day, night, dusk, pal, sunDir, lightDir,
           lightIntensity: 0.25 + 1.9 * day, bloom: 0.12 + 0.5 * night };
}

// Sky dome (gradient + stars) that follows the camera.
export class SkyDome {
  constructor(scene) {
    this.uniforms = { uTop: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uStars: { value: 1 } };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms, side: THREE.BackSide, depthWrite: false, fog: false,
      vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
      fragmentShader: `uniform vec3 uTop, uHorizon; uniform float uStars; varying vec3 vDir;
        float hash(vec3 p){ p = fract(p*0.3183099+.1); p *= 17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
        void main(){
          float h = clamp(vDir.y, 0., 1.);
          vec3 c = mix(uHorizon, uTop, pow(h, 0.55));
          vec3 g = floor(vDir*160.);
          float s = step(0.9965, hash(g)) * smoothstep(0.08, 0.45, h) * uStars;
          gl_FragColor = vec4(c + vec3(s), 1.);
        }`,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(40000, 32, 16), mat);
    this.mesh.renderOrder = -10; this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }
  update(state, camera) {
    this.uniforms.uTop.value.copy(state.pal.skyTop);
    this.uniforms.uHorizon.value.copy(state.pal.skyHorizon);
    this.uniforms.uStars.value = state.night * 1.1;
    this.mesh.position.copy(camera.position);
  }
}
