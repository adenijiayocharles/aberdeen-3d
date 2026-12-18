// Builds the static 3D map (ground, parks, water, roads, rail, buildings) from the baked Overture data.
// Coordinates: pack files store local metres (x = east, y = north). In the scene: x = east, z = -north, y = up.
import * as THREE from 'three';
import { gableRoof } from './roofs.js';

const TYPES = { uint8: Uint8Array, uint16: Uint16Array, float32: Float32Array };
async function loadPack(name) {
  const [idx, buf] = await Promise.all([
    fetch(`/map/${name}.json`).then(r => r.json()),
    fetch(`/map/${name}.bin.gz`).then(r => r.arrayBuffer()),
  ]);
  const out = {};
  for (const [k, v] of Object.entries(idx)) out[k] = new TYPES[v.dtype](buf, v.offset, v.length);
  return out;
}
const nextFrame = () => new Promise(r => requestAnimationFrame(r));

// lon/lat -> [x east, north] metres from the scene origin (set once meta.json is loaded)
let META = null;
export const toXY = (lon, lat) => [(lon - META.origin[0]) * META.kx, (lat - META.origin[1]) * META.ky];
export const bounds = () => META.bounds;

const ROAD_WIDTH = { 1: 16, 2: 14, 3: 11, 4: 9, 5: 7, 6: 6, 7: 6, 8: 4.5, 9: 3.5, 10: 2.6, 11: 3, 12: 1.4, 13: 1.4, 20: 2.4, 30: 14, 31: 8, 32: 2.2 };
const ROAD_GROUP = c => c <= 4 ? 'major' : c <= 8 ? 'mid' : c <= 11 ? 'minor' : c <= 13 ? 'path' : c === 20 ? 'rail' : 'river';
const ROAD_Y = { major: 0.34, mid: 0.3, minor: 0.26, path: 0.22, rail: 0.38, river: 0.16 };

// detailRadius (metres from the centre): buildings inside it get the preview style of pitched roofs and granite (0 = off)
export async function loadWorld(scene, onStatus = () => {}, { detailRadius = 0 } = {}) {
  META = await fetch('/map/meta.json').then(r => r.json());
  const world = { group: new THREE.Group(), materials: {}, roadGraph: null, buildingTiles: [] };
  scene.add(world.group);
  const flat = (color, order, extra = {}) => new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, depthWrite: false, ...extra });
  const M = world.materials;
  M.ground = flat('#0c0f13', 0);
  M.grass = flat('#0b1a12', 1); M.farm = flat('#0e1610', 1); M.golf = flat('#0c1f14', 1); M.water = flat('#071d33', 2);
  const fogU = { uFogColor: { value: new THREE.Color('#000') }, uFogNear: { value: 2000 }, uFogFar: { value: 14000 } };
  const CORE = { major: 0.3, mid: 0.5, minor: 0.8, path: 1, rail: 1, river: 1 };   // how dark the middle gets at night
  const roadMat = group => new THREE.ShaderMaterial({
    side: THREE.DoubleSide, depthWrite: false,
    uniforms: { uColor: { value: new THREE.Color('#ffffff') }, uCore: { value: 1 }, ...fogU },
    vertexShader: `attribute float aSide; varying float vSide; varying float vDepth;
      void main(){ vSide = aSide; vec4 mv = modelViewMatrix*vec4(position,1.); vDepth = -mv.z; gl_Position = projectionMatrix*mv; }`,
    fragmentShader: `uniform vec3 uColor, uFogColor; uniform float uCore, uFogNear, uFogFar; varying float vSide; varying float vDepth;
      void main(){
        float e = smoothstep(0.5, 0.95, abs(vSide));
        vec3 col = uColor * mix(uCore, 1.0, e);
        gl_FragColor = vec4(mix(col, uFogColor, smoothstep(uFogNear, uFogFar, vDepth)), 1.0);
      }`,
  });
  for (const g of ['major', 'mid', 'minor', 'path', 'rail', 'river']) { M['road_' + g] = roadMat(g); M['road_' + g].userData.core = CORE[g]; }

  // ground plane
  const [x0, y0, x1, y1] = META.bounds, pad = 30000;
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0 + pad, y1 - y0 + pad), M.ground);
  ground.rotation.x = -Math.PI / 2; ground.position.set((x0 + x1) / 2, 0, -(y0 + y1) / 2); ground.renderOrder = 0;
  world.group.add(ground);

  // ---- parks / farmland / golf / water polygons ----
  onStatus('map areas…');
  const areas = await loadPack('areas');
  {
    const kinds = { 1: ['water', 0.1, 2], 2: ['grass', 0.04, 1], 3: ['farm', 0.02, 1], 4: ['golf', 0.06, 1] };
    const buf = { 1: [], 2: [], 3: [], 4: [] }, idx = { 1: [], 2: [], 3: [], 4: [] };
    let ring = 0, vo = 0;
    for (let i = 0; i < areas.kind.length; i++) {
      const k = areas.kind[i], rings = [];
      for (let r = 0; r < areas.ringCount[i]; r++) {
        const n = areas.ringLen[ring++], pts = [];
        for (let j = 0; j < n; j++) pts.push(new THREE.Vector2(areas.xy[vo + 2 * j], -areas.xy[vo + 2 * j + 1]));
        vo += 2 * n; rings.push(pts);
      }
      const all = rings.flat(), base = buf[k].length / 3, y = kinds[k][1];
      for (const p of all) buf[k].push(p.x, y, p.y);
      for (const t of THREE.ShapeUtils.triangulateShape(rings[0], rings.slice(1))) idx[k].push(base + t[0], base + t[1], base + t[2]);
    }
    for (const k of [4, 3, 2, 1]) {
      if (!buf[k].length) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(buf[k], 3)); g.setIndex(idx[k]);
      const m = new THREE.Mesh(g, M[kinds[k][0]]); m.renderOrder = kinds[k][2]; m.frustumCulled = false;
      world.group.add(m);
    }
  }

  // ---- roads, rail, rivers as ribbons ----
  onStatus('roads…');
  const roads = await loadPack('roads');
  world.roadData = roads;
  {
    const groups = {};
    for (const g of ['major', 'mid', 'minor', 'path', 'rail', 'river']) groups[g] = { pos: [], idx: [], side: [] };
    let vo = 0;
    for (let s = 0; s < roads.cls.length; s++) {
      const n = roads.npts[s], cls = roads.cls[s], grp = ROAD_GROUP(cls), G = groups[grp], hw = ROAD_WIDTH[cls] / 2, y = ROAD_Y[grp];
      const base = G.pos.length / 3;
      for (let j = 0; j < n; j++) {
        const px = roads.xy[vo + 2 * j], py = roads.xy[vo + 2 * j + 1];
        const a = j > 0 ? j - 1 : j, b = j < n - 1 ? j + 1 : j;
        let dx1 = roads.xy[vo + 2 * j] - roads.xy[vo + 2 * a], dy1 = roads.xy[vo + 2 * j + 1] - roads.xy[vo + 2 * a + 1];
        let dx2 = roads.xy[vo + 2 * b] - roads.xy[vo + 2 * j], dy2 = roads.xy[vo + 2 * b + 1] - roads.xy[vo + 2 * j + 1];
        const l1 = Math.hypot(dx1, dy1) || 1, l2 = Math.hypot(dx2, dy2) || 1;
        dx1 /= l1; dy1 /= l1; dx2 /= l2; dy2 /= l2;
        let nx = -(dy1 + dy2), ny = dx1 + dx2; const nl = Math.hypot(nx, ny) || 1; nx /= nl; ny /= nl;
        const miter = Math.min(2, hw / Math.max(0.5, nx * -dy2 + ny * dx2) / hw);
        const w = hw * miter;
        G.pos.push(px + nx * w, y, -(py + ny * w), px - nx * w, y, -(py - ny * w)); G.side.push(1, -1);
        if (j > 0) { const i = base + 2 * (j - 1); G.idx.push(i, i + 1, i + 2, i + 1, i + 3, i + 2); }
      }
      vo += 2 * n;
    }
    for (const [name, G] of Object.entries(groups)) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(G.pos, 3)); g.setAttribute('aSide', new THREE.Float32BufferAttribute(G.side, 1));
      g.setIndex(new THREE.BufferAttribute(new Uint32Array(G.idx), 1));
      const m = new THREE.Mesh(g, M['road_' + name]); m.renderOrder = name === 'river' ? 2 : name === 'rail' ? 4 : 3 + ['path', 'minor', 'mid', 'major'].indexOf(name) * 0.1;
      m.frustumCulled = false; world.group.add(m);
    }
  }

  // ---- buildings, in 1 km tiles built a few at a time so the page stays responsive ----
  onStatus('buildings…');
  const bd = await loadPack('buildings');
  const uniforms = {
    uLight: { value: new THREE.Vector3(0.3, 0.8, 0.2) }, uLightColor: { value: new THREE.Color('#ffffff') }, uAmbient: { value: new THREE.Color('#444') },
    uFogColor: { value: new THREE.Color('#000') }, uFogNear: { value: 2000 }, uFogFar: { value: 14000 }, uNight: { value: 1 },
    uResid: { value: new THREE.Color() }, uComm: { value: new THREE.Color() }, uIndus: { value: new THREE.Color() }, uCivic: { value: new THREE.Color() },
    uGlass: { value: new THREE.Color() },
  };
  world.buildingUniforms = uniforms;
  const bmat = new THREE.ShaderMaterial({
    uniforms, side: THREE.DoubleSide, extensions: { derivatives: true },
    vertexShader: `attribute float aInfo, aU; attribute vec2 aStyle; varying vec2 vStyle; varying float vU; varying vec3 vWorld; varying float vInfo; varying float vDepth;
      void main(){ vec4 w = modelMatrix*vec4(position,1.); vWorld = w.xyz; vInfo = aInfo; vU = aU; vStyle = aStyle; vec4 mv = viewMatrix*w; vDepth = -mv.z; gl_Position = projectionMatrix*mv; }`,
    fragmentShader: `uniform vec3 uLight, uLightColor, uAmbient, uFogColor, uResid, uComm, uIndus, uCivic, uGlass; uniform float uFogNear, uFogFar, uNight;
      varying vec2 vStyle; varying float vU; varying vec3 vWorld; varying float vInfo; varying float vDepth;
      float hash(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
      void main(){
        vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
        float kind = floor(vInfo), seed = fract(vInfo);
        vec3 base = kind < 0.5 ? uResid : kind < 1.5 ? uComm : kind < 2.5 ? uIndus : uCivic;
        float roof = smoothstep(0.55, 0.85, abs(n.y));
        float wall = 1.0 - roof;
        // style (preview area only): 0 as before, 1 granite wall, 2 granite wall without windows, 3 slate roof, 4 flat roof
        float style = floor(vStyle.x + 0.5);
        if (style > 0.5) {
          float lum = dot(base, vec3(0.333)), shade = hash(vec2(seed * 57.3, 1.7)), warm = step(0.82, hash(vec2(seed * 13.1, 4.2)));
          vec3 granite = lum * mix(0.62, 1.0, shade) * mix(vec3(0.93, 0.96, 1.0), vec3(1.08, 0.97, 0.90), warm);
          vec3 slate = lum * mix(0.34, 0.50, shade) * vec3(0.86, 0.93, 1.08);
          base = style > 2.5 ? (style > 3.5 ? granite * 0.72 : slate) : granite;
          roof = step(2.5, style); wall = 1.0 - roof;
        }
        base *= mix(1.0, 1.12, roof) * mix(0.62, 1.0, smoothstep(0.0, 7.0, vWorld.y));   // darker near the ground
        // windows are laid out by distance along the wall: deriving it from the per-pixel normal made ragged, speckled edges
        float storey = style > 0.5 ? 2.8 : 3.1;     // preview houses are low, so their rows are closer
        vec2 uv = vec2(vU / 3.3, vWorld.y / storey);
        vec2 cell = floor(uv), f = fract(uv);
        float win = step(0.2, f.x) * step(f.x, 0.8) * step(0.22, f.y) * step(f.y, 0.78) * step(style > 0.5 ? 0.0 : 2.2, vWorld.y) * wall;
        if (style > 0.5) win *= style < 1.5 ? step((cell.y + 0.78) * storey, vStyle.y) : 0.0;   // whole windows below the eaves only, none on sheds
        float lit = step(1.0 - 0.38 * uNight, hash(cell + seed * 91.7));
        vec3 col = base * (uAmbient + uLightColor * max(dot(n, uLight), 0.0));
        col = mix(col, uGlass * (0.7 + 0.8 * uLightColor), win * 0.9);
        col += vec3(1.0, 0.72, 0.38) * 1.25 * lit * win * uNight;
        float fog = smoothstep(uFogNear, uFogFar, vDepth);
        gl_FragColor = vec4(mix(col, uFogColor, fog), 1.0);
      }`,
  });
  M.buildings = bmat;

  // group buildings by tile, nearest tiles first
  const nB = bd.h2.length, TILE = 1000, tiles = new Map();
  const ringStart = new Uint32Array(nB), vertStart = new Uint32Array(nB);
  { let r = 0, v = 0;
    for (let i = 0; i < nB; i++) {
      ringStart[i] = r; vertStart[i] = v;
      let first = true;
      for (let k = 0; k < bd.ringCount[i]; k++) { const n = bd.ringLen[r + k]; v += n; }
      r += bd.ringCount[i];
      const x = bd.xy[2 * vertStart[i]], y = bd.xy[2 * vertStart[i] + 1];
      const key = Math.floor(x / TILE) + ',' + Math.floor(y / TILE);
      if (!tiles.has(key)) tiles.set(key, []);
      tiles.get(key).push(i);
    } }
  const order = [...tiles.entries()].map(([k, list]) => { const [a, b] = k.split(',').map(Number); return { list, d: Math.hypot((a + 0.5) * TILE, (b + 0.5) * TILE) }; }).sort((p, q) => p.d - q.d);

  function buildTile(list) {
    let V = 0;
    for (const i of list) { const s = vertStart[i]; for (let k = 0; k < bd.ringCount[i]; k++) V += bd.ringLen[ringStart[i] + k]; }
    const cap = 5 * V + 16 * list.length;     // pitched roofs add a few points per building
    const pos = new Float32Array(cap * 3), info = new Float32Array(cap), along = new Float32Array(cap), style = new Float32Array(cap * 2), idx = new Uint32Array(9 * V + 24 * list.length);
    let pv = 0, pi = 0;
    for (const i of list) {
      const h = bd.h2[i] / 2, seed = ((i * 0.6180339) % 1) * 0.99, a = bd.kind[i] + seed;
      let off = 2 * vertStart[i]; const rings = [];
      for (let k = 0; k < bd.ringCount[i]; k++) {
        const n = bd.ringLen[ringStart[i] + k], pts = [];
        for (let j = 0; j < n; j++) pts.push(new THREE.Vector2(bd.xy[off + 2 * j], -bd.xy[off + 2 * j + 1]));
        off += 2 * n; rings.push(pts);
      }
      const detail = Math.hypot(rings[0][0].x, rings[0][0].y) < detailRadius;
      const gable = detail && rings.length === 1 ? gableRoof(rings[0].map(p => [p.x, p.y]), h) : null;
      let tops = null, eave = h, wallStyle = 0, roofStyle = 0;
      if (detail) {
        const small = Math.abs(THREE.ShapeUtils.area(rings[0])) < 45;          // garages, sheds, outbuildings
        wallStyle = small ? 2 : 1; roofStyle = gable ? 3 : 4;
      }
      if (gable) { rings[0] = gable.ring.map(p => new THREE.Vector2(p[0], p[1])); tops = gable.top; eave = gable.eave; }
      const vertex = (p, y, styleId, u) => {
        pos[3 * pv] = p.x; pos[3 * pv + 1] = y; pos[3 * pv + 2] = p.y;
        info[pv] = a; along[pv] = u; style[2 * pv] = styleId; style[2 * pv + 1] = eave; pv++;
      };
      // roof: one flat face, or the two slopes of a gable
      const all = rings.flat();
      const faces = gable ? gable.faces.map(f => [f.map(n => rings[0][n]), [], f.map(n => tops[n])]) : [[rings[0], rings.slice(1), null]];
      for (const [outline, holes, ys] of faces) {
        const base = pv, pts = gable ? outline : all;
        pts.forEach((p, n) => vertex(p, ys ? ys[n] : h, roofStyle, 0));
        for (const t of THREE.ShapeUtils.triangulateShape(outline, holes)) { idx[pi++] = base + t[0]; idx[pi++] = base + t[1]; idx[pi++] = base + t[2]; }
      }
      // walls
      for (const ring of rings) {
        let u = 0;
        for (let j = 0; j < ring.length; j++) {
          const next = (j + 1) % ring.length, p = ring[j], q = ring[next], b = pv, end = u + p.distanceTo(q);
          vertex(p, 0, wallStyle, u); vertex(q, 0, wallStyle, end);
          vertex(q, tops ? tops[next] : h, wallStyle, end); vertex(p, tops ? tops[j] : h, wallStyle, u);
          u = end;
          idx[pi++] = b; idx[pi++] = b + 1; idx[pi++] = b + 2; idx[pi++] = b; idx[pi++] = b + 2; idx[pi++] = b + 3;
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos.subarray(0, 3 * pv), 3));
    g.setAttribute('aInfo', new THREE.BufferAttribute(info.subarray(0, pv), 1));
    g.setAttribute('aStyle', new THREE.BufferAttribute(style.subarray(0, 2 * pv), 2));
    g.setAttribute('aU', new THREE.BufferAttribute(along.subarray(0, pv), 1));
    g.setIndex(new THREE.BufferAttribute(idx.slice(0, pi), 1));
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, bmat); m.renderOrder = 10;
    world.group.add(m); world.buildingTiles.push(m);
  }

  world.buildingsLoaded = 0; world.buildingsTotal = nB;
  world.loadBuildings = (async () => {
    let t0 = performance.now();
    for (const { list } of order) {
      buildTile(list); world.buildingsLoaded += list.length;
      if (performance.now() - t0 > 12) { await nextFrame(); t0 = performance.now(); onStatus(`buildings ${Math.round(100 * world.buildingsLoaded / nB)}%`); }
    }
    onStatus('');
  })();

  // ---- palette hook, called whenever the sky changes ----
  world.applyPalette = (s) => {
    const p = s.pal;
    M.ground.color.copy(p.ground); M.grass.color.copy(p.grass); M.farm.color.copy(p.farm); M.golf.color.copy(p.golf); M.water.color.copy(p.water);
    const road = (m, c) => { m.uniforms.uColor.value.copy(c); m.uniforms.uCore.value = 1 - (1 - m.userData.core) * s.night; };
    road(M.road_major, p.roadMajor); road(M.road_mid, p.roadMid); road(M.road_minor, p.roadMinor);
    road(M.road_path, p.path); road(M.road_rail, p.rail); road(M.road_river, p.river);
    const u = uniforms;
    u.uResid.value.copy(p.resid); u.uComm.value.copy(p.comm); u.uIndus.value.copy(p.indus); u.uCivic.value.copy(p.civic); u.uGlass.value.copy(p.glass);
    u.uLight.value.copy(s.lightDir); u.uLightColor.value.copy(p.sun).multiplyScalar(s.lightIntensity * 0.7);
    u.uAmbient.value.copy(p.ambient).multiplyScalar(0.35 + 0.45 * s.day);
    u.uFogColor.value.copy(p.fog); u.uNight.value = s.night; fogU.uFogColor.value.copy(p.fog);
  };
  world.setFog = (near, far) => { uniforms.uFogNear.value = near; uniforms.uFogFar.value = far; fogU.uFogNear.value = near; fogU.uFogFar.value = far; };
  return world;
}
