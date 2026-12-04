// Fills in what older phones lack so the whole app does not fail to start there.
// structuredClone is missing before iOS / Safari 15.4 and Chrome / Android WebView 98, and the data layer depends on it.
// The records this app copies are plain data (text, numbers, lists, objects, dates and the odd byte array), which is all
// this copy handles; on every current browser the built-in version is used instead.
export function cloneValue(value, seen = new Map()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return seen.get(value);
  let out;
  if (value instanceof Date) return new Date(value.getTime());
  if (value instanceof ArrayBuffer) return value.slice(0);
  if (ArrayBuffer.isView(value)) return new value.constructor(value);
  if (value instanceof Map) {
    out = new Map(); seen.set(value, out);
    for (const [k, v] of value) out.set(cloneValue(k, seen), cloneValue(v, seen));
    return out;
  }
  if (value instanceof Set) {
    out = new Set(); seen.set(value, out);
    for (const v of value) out.add(cloneValue(v, seen));
    return out;
  }
  if (Array.isArray(value)) {
    out = new Array(value.length); seen.set(value, out);
    for (let i = 0; i < value.length; i++) out[i] = cloneValue(value[i], seen);
    return out;
  }
  out = {}; seen.set(value, out);
  for (const k of Object.keys(value)) out[k] = cloneValue(value[k], seen);
  return out;
}

if (typeof globalThis.structuredClone !== 'function') globalThis.structuredClone = v => cloneValue(v);
