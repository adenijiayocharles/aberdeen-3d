// Small geometry helpers shared by the models.
import * as THREE from 'three';

// a box with its colour baked into the vertices, so many can be merged into one mesh
export function part(w, h, d, x, y, z, color, glow = 1) {
  const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z);
  const c = new THREE.Color(color).multiplyScalar(glow), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}
