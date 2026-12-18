const three = new URL('../public/vendor/three/three.module.js', import.meta.url).href;
const browser = new URL('../public/', import.meta.url).href;

export function resolve(specifier, context, next) {
  if (specifier === 'three') return { url: three, format: 'module', shortCircuit: true };
  if (specifier.startsWith('three/addons/')) return { url: new URL('../public/vendor/three/addons/' + specifier.slice(13), import.meta.url).href, format: 'module', shortCircuit: true };
  return next(specifier, context);
}
export function load(url, context, next) {
  return next(url, url.startsWith(browser) ? { ...context, format: 'module' } : context);
}
