// Real dimensions of the basic shapes, in mm: a cylinder's diameter, radius, circumference and
// height, a tube's wall thickness, a box's corner radius... Every shape is built at a fixed size
// (its template: a cylinder is 20 across and 20 high) and scaled by its matrix, so its settings
// such as Bevel or Wall Thickness are in template units, not mm. A dimension is worked out from
// the template settings and the shape's scale along its own axes, and setting one changes the
// scale, the settings, or both, so the shape keeps its look. Nothing new is stored: files stay
// as they were.
//
// Pure: no geometry, no THREE. `c` is [cx, cy, cz], mm per template unit along the shape's own
// X / Y / Z (the lengths of its world matrix's columns).

export class DimError extends Error {}

const PI = Math.PI;
const EPS = 1e-6;
/** The scale across a round shape (X and Y alike), or null when it is stretched into an oval. */
const across = (c) => (Math.abs(c[0] - c[1]) <= EPS * Math.max(c[0], c[1], 1e-9) ? c[0] : null);
const pos = (label, v) => { if (!(v > 0) || !Number.isFinite(v)) throw new DimError(`${label} must be more than 0`); return v; };
const nonNeg = (label, v) => { if (!(v >= 0) || !Number.isFinite(v)) throw new DimError(`${label} can't be below 0`); return v; };
/** A template setting kept inside its range, or a message saying what the range is in mm. */
function within(label, t, min, max, perMm) {
  const r = (x) => +(x * perMm).toFixed(2);
  if (t < min - 1e-9) throw new DimError(`${label} can't be below ${r(min)} mm${perMm === 1 ? '' : ' at this size'}`);
  if (t > max + 1e-9) throw new DimError(`${label} can't be above ${r(max)} mm${perMm === 1 ? '' : ' at this size'}`);
  return t;
}
const roundOnly = (label) => { throw new DimError(`This shape is stretched into an oval, so it has no single ${label.toLowerCase()}: type one to make it round again`); };

// ---------------------------------------------------------------- shape families

/** A round solid of template radius R and height H (cylinder, half sphere, paraboloid, capsule, sphere). */
function roundSolid({ R, H, height = true, ball = false, bevel = null }) {
  const dims = [
    { key: 'diameter', label: 'Diameter' }, { key: 'radius', label: 'Radius' }, { key: 'circumference', label: 'Circumference' },
    ...(height ? [{ key: 'height', label: 'Height' }] : []),
    ...(bevel ? [{ key: 'bevel', label: 'Bevel', zero: true }] : []),
  ];
  return {
    dims,
    replaces: bevel ? ['bevel'] : [],
    get(p, c) {
      const s = across(c);
      const o = { diameter: s && 2 * R * s, radius: s && R * s, circumference: s && 2 * PI * R * s };
      if (height) o.height = H * c[2];
      if (bevel) o.bevel = (p.bevel || 0) * Math.min(s || Math.min(c[0], c[1]), c[2]);
      return o;
    },
    set(p, c, key, v) {
      const xy = (s) => (ball ? [s, s, s] : [s, s, c[2]]);
      if (key === 'diameter') return { c: xy(pos('Diameter', v) / (2 * R)) };
      if (key === 'radius') return { c: xy(pos('Radius', v) / R) };
      if (key === 'circumference') return { c: xy(pos('Circumference', v) / (2 * PI * R)) };
      if (key === 'height') return { c: [c[0], c[1], pos('Height', v) / H] };
      if (key === 'bevel') {
        const k = Math.min(across(c) || Math.min(c[0], c[1]), c[2]);
        return { params: { bevel: within('Bevel', nonNeg('Bevel', v) / k, 0, bevel.max, k) } };
      }
      return null;
    },
  };
}

/** A regular n-sided solid: template corner radius Rt(n), height H (polygon, pyramid). */
function regular({ Rt, H = 20, bevel = null }) {
  const dims = [
    { key: 'corners', label: 'Across corners' }, { key: 'flats', label: 'Across flats' },
    { key: 'side', label: 'Side length' }, { key: 'perimeter', label: 'Perimeter' },
    { key: 'height', label: 'Height' },
    ...(bevel ? [{ key: 'bevel', label: 'Bevel', zero: true }] : []),
  ];
  const n = (p) => Math.max(3, Math.round(p.sides || 4));
  // how far across the corners is, per unit of each dimension
  const per = (p) => { const k = n(p); return { corners: 1, flats: Math.cos(PI / k), side: Math.sin(PI / k), perimeter: k * Math.sin(PI / k) }; };
  return {
    dims,
    replaces: bevel ? ['bevel'] : [],
    get(p, c) {
      const s = across(c), R = Rt(n(p)), f = per(p);
      const o = { height: H * c[2] };
      for (const k of ['corners', 'flats', 'side', 'perimeter']) o[k] = s && 2 * R * s * f[k];
      if (bevel) o.bevel = (p.bevel || 0) * Math.min(s || Math.min(c[0], c[1]), c[2]);
      return o;
    },
    set(p, c, key, v) {
      if (key === 'height') return { c: [c[0], c[1], pos('Height', v) / H] };
      if (key === 'bevel') {
        const k = Math.min(across(c) || Math.min(c[0], c[1]), c[2]);
        return { params: { bevel: within('Bevel', nonNeg('Bevel', v) / k, 0, bevel.max, k) } };
      }
      const f = per(p)[key];
      if (f === undefined) return null;
      const s = pos(dims.find((d) => d.key === key).label, v) / (2 * Rt(n(p)) * f);
      return { c: [s, s, c[2]] };
    },
  };
}

/** A round shape with a wall: template outer radius 10, wall in template units, height H (tube, ring, bowl). */
function walled({ H, wall, bevel = null, wallLabel = 'Wall thickness' }) {
  const dims = [
    { key: 'outer', label: 'Outer diameter' }, { key: 'inner', label: 'Inner diameter' },
    { key: 'wall', label: wallLabel }, { key: 'height', label: 'Height' },
    ...(bevel ? [{ key: 'bevel', label: 'Bevel', zero: true }] : []),
  ];
  return {
    dims,
    replaces: ['wall', ...(bevel ? ['bevel'] : [])],
    get(p, c) {
      const s = across(c);
      const o = { outer: s && 20 * s, inner: s && 2 * (10 - p.wall) * s, wall: s && p.wall * s, height: H * c[2] };
      if (bevel) o.bevel = (p.bevel || 0) * Math.min(s || Math.min(c[0], c[1]), c[2]);
      return o;
    },
    set(p, c, key, v) {
      if (key === 'height') return { c: [c[0], c[1], pos('Height', v) / H] };
      const s = across(c);
      if (key === 'bevel') {
        const k = Math.min(s || Math.min(c[0], c[1]), c[2]);
        return { params: { bevel: within('Bevel', nonNeg('Bevel', v) / k, 0, bevel.max, k) } };
      }
      if (key === 'outer') {
        // a new outside, the wall as thick as it was
        const s2 = pos('Outer diameter', v) / 20;
        const wallMm = p.wall * (s || c[0]);
        return { c: [s2, s2, c[2]], params: { wall: within(wallLabel, wallMm / s2, wall.min, wall.max, s2) } };
      }
      if (!s) roundOnly(key === 'inner' ? 'Inner diameter' : wallLabel);
      if (key === 'inner') {
        // a thicker wall is a smaller inside: the inner diameter's own range, in mm
        const lo = 2 * (10 - wall.max) * s, hi = 2 * (10 - wall.min) * s;
        nonNeg('Inner diameter', v);
        if (v < lo - 1e-9) throw new DimError(`Inner diameter can't be below ${+lo.toFixed(2)} mm at this size`);
        if (v > hi + 1e-9) throw new DimError(`Inner diameter can't be above ${+hi.toFixed(2)} mm at this size`);
        return { params: { wall: 10 - v / 2 / s } };
      }
      if (key === 'wall') return { params: { wall: within(wallLabel, pos(wallLabel, v) / s, wall.min, wall.max, s) } };
      return null;
    },
  };
}

// ---------------------------------------------------------------- every shape

const sq2 = Math.SQRT2;
export const DIMS = {
  box: {
    dims: [{ key: 'width', label: 'Width' }, { key: 'depth', label: 'Depth' }, { key: 'height', label: 'Height' }, { key: 'corner', label: 'Corner radius', zero: true }],
    replaces: ['radius'],
    get: (p, c) => ({ width: 20 * c[0], depth: 20 * c[1], height: 20 * c[2], corner: (p.radius || 0) * Math.min(...c) }),
    set(p, c, key, v) {
      const i = { width: 0, depth: 1, height: 2 }[key];
      if (i !== undefined) { const n = [...c]; n[i] = pos(key[0].toUpperCase() + key.slice(1), v) / 20; return { c: n }; }
      if (key === 'corner') { const k = Math.min(...c); return { params: { radius: within('Corner radius', nonNeg('Corner radius', v) / k, 0, 9.99, k) } }; }
      return null;
    },
  },
  roof: boxlike(),
  wedge: boxlike(),
  cylinder: roundSolid({ R: 10, H: 20, bevel: { max: 9 } }),
  sphere: roundSolid({ R: 10, H: 20, height: false, ball: true }),
  halfsphere: roundSolid({ R: 10, H: 10 }),
  paraboloid: roundSolid({ R: 10, H: 20 }),
  capsule: roundSolid({ R: 6, H: 24 }),
  cone: {
    dims: [{ key: 'base_d', label: 'Base diameter' }, { key: 'base_r', label: 'Base radius' }, { key: 'top_d', label: 'Top diameter', zero: true }, { key: 'top_r', label: 'Top radius', zero: true }, { key: 'height', label: 'Height' }],
    replaces: ['base', 'top'],
    get(p, c) {
      const s = across(c);
      return { base_d: s && 2 * p.base * s, base_r: s && p.base * s, top_d: s && 2 * p.top * s, top_r: s && p.top * s, height: 20 * c[2] };
    },
    set(p, c, key, v) {
      if (key === 'height') return { c: [c[0], c[1], pos('Height', v) / 20] };
      const s = across(c);
      if (!s) roundOnly('diameter');
      // the template keeps its wider end 10 across: the scale says how big it really is
      let b = p.base * s, t = p.top * s;
      if (key === 'base_d') b = pos('Base diameter', v) / 2; else if (key === 'base_r') b = pos('Base radius', v);
      else if (key === 'top_d') t = nonNeg('Top diameter', v) / 2; else if (key === 'top_r') t = nonNeg('Top radius', v);
      else return null;
      const s2 = Math.max(b, t) / 10;
      return { c: [s2, s2, c[2]], params: { base: Math.max(0.1, b / s2), top: t / s2 } };
    },
  },
  polygon: regular({ Rt: () => 10, bevel: { max: 9 } }),
  pyramid: regular({ Rt: (n) => (n === 4 ? 10 * sq2 : 10) }),
  tube: walled({ H: 20, wall: { min: 0.2, max: 9.8 }, bevel: { max: 2 } }),
  ring: walled({ H: 5, wall: { min: 0.3, max: 5 }, wallLabel: 'Thickness' }),
  bowl: walled({ H: 10, wall: { min: 0.4, max: 6 } }),
  torus: {
    dims: [{ key: 'outer', label: 'Outer diameter' }, { key: 'inner', label: 'Inner diameter', zero: true }, { key: 'tube', label: 'Tube diameter' }],
    replaces: ['radius', 'tube'],
    get(p, c) {
      const s = across(c);
      const t = Math.min(p.tube, p.radius - 0.01);
      return { outer: s && 2 * (p.radius + t) * s, inner: s && 2 * (p.radius - t) * s, tube: 2 * t * (s || c[0]) };
    },
    set(p, c, key, v) {
      const s = across(c) || c[0];
      const t0 = Math.min(p.tube, p.radius - 0.01);
      let outer = 2 * (p.radius + t0) * s, tube = 2 * t0 * s;
      if (key === 'outer') outer = pos('Outer diameter', v);
      else if (key === 'tube') tube = pos('Tube diameter', v);
      else if (key === 'inner') tube = (outer - nonNeg('Inner diameter', v)) / 2;
      else return null;
      if (!(tube > 0)) throw new DimError('The inner diameter must be smaller than the outer one');
      if (tube > outer / 2) throw new DimError('The tube is wider than the ring: make the outer diameter bigger');
      // the template ring keeps its outside 10 from the centre; the tube stays round
      const s2 = outer / 20, tt = tube / 2 / s2, R = 10 - tt;
      if (R < 2) throw new DimError(`The tube is too thick for that size: at most ${+(16 * s2).toFixed(2)} mm across`);
      if (tt < 0.5) throw new DimError(`The tube is too thin for that size: at least ${+(s2).toFixed(2)} mm across`);
      return { c: [s2, s2, s2], params: { radius: R, tube: tt } };
    },
  },
};

function boxlike() {
  return {
    dims: [{ key: 'width', label: 'Width' }, { key: 'depth', label: 'Depth' }, { key: 'height', label: 'Height' }],
    replaces: [],
    get: (p, c) => ({ width: 20 * c[0], depth: 20 * c[1], height: 20 * c[2] }),
    set(p, c, key, v) {
      const i = { width: 0, depth: 1, height: 2 }[key];
      if (i === undefined) return null;
      const n = [...c]; n[i] = pos(key[0].toUpperCase() + key.slice(1), v) / 20;
      return { c: n };
    },
  };
}

// ---------------------------------------------------------------- the interface

/** The dimensions a shape kind has ([{ key, label }]), or [] for none. */
export const dimsOf = (kind) => (DIMS[kind] ? DIMS[kind].dims : []);
/** The template settings a kind shows as dimensions instead (so they are not shown twice). */
export const replacedParams = (kind) => (DIMS[kind] ? DIMS[kind].replaces : []);
/** A dimension's label, or null when the kind has no such dimension. */
export const dimLabel = (kind, key) => { const d = dimsOf(kind).find((x) => x.key === key); return d ? d.label : null; };

/** Every dimension's value in mm ({ key: mm | null }; null: not one value, e.g. an oval's diameter). */
export function getDims(kind, params, c) {
  const spec = DIMS[kind];
  if (!spec) return {};
  const out = spec.get({ ...params }, c);
  for (const k of Object.keys(out)) if (!(Number.isFinite(out[k]))) out[k] = null;
  return out;
}

/**
 * Set one dimension to `mm`. Returns { c, params }: the new scales and changed settings (either
 * may be missing). Throws DimError with a message for the person.
 */
export function setDim(kind, params, c, key, mm) {
  const spec = DIMS[kind];
  const r = spec && spec.set({ ...params }, [...c], key, mm);
  if (!r) throw new DimError(`A ${kind} has no "${key}" dimension`);
  const c1 = r.c || [...c], set = r.params || {};
  // the walls, bevels and corners this didn't set itself keep their mm sizes as the shape changes
  const kept = keepMm(kind, params, c, c1, key);
  for (const k of Object.keys(set)) delete kept[k];
  return { c: c1, params: { ...set, ...kept } };
}

// ---------------------------------------------------------------- resizing keeps them in mm
// Walls, bevels and corner radii keep their size in mm when a shape is resized (by its handles,
// a Size box, or another dimension): only the shape around them grows. Each is a template setting
// times a scale, so on a resize the setting is worked out again from its mm.
const xyScale = (c) => Math.min(c[0], c[1]);
const bevelScale = (c) => Math.min(xyScale(c), c[2]);
const FIXED = {
  box: [{ key: 'corner', param: 'radius', k: (c) => Math.min(...c), min: 0, max: 9.99 }],
  cylinder: [{ key: 'bevel', param: 'bevel', k: bevelScale, min: 0, max: 9 }],
  polygon: [{ key: 'bevel', param: 'bevel', k: bevelScale, min: 0, max: 9 }],
  tube: [{ key: 'wall', param: 'wall', k: xyScale, min: 0.2, max: 9.8 }, { key: 'bevel', param: 'bevel', k: bevelScale, min: 0, max: 2 }],
  ring: [{ key: 'wall', param: 'wall', k: xyScale, min: 0.3, max: 5 }],
  bowl: [{ key: 'wall', param: 'wall', k: xyScale, min: 0.4, max: 6 }],
};

/** The dimensions a kind keeps in mm when it is resized (['wall', 'bevel'...]). */
export const fixedDims = (kind) => (FIXED[kind] || []).map((f) => f.key);

/**
 * The settings that keep a shape's walls, bevels and corners at their mm sizes when its scales
 * go from `c0` to `c1` (`params` as they were at `c0`). `except`: a dimension being set itself.
 * Returns the changed settings ({} when none). A wall that can't stay as thick (the shape got too
 * small for it) is made as thick as it can be.
 */
export function keepMm(kind, params, c0, c1, except = null) {
  const out = {};
  for (const f of FIXED[kind] || []) {
    if (f.key === except || typeof params[f.param] !== 'number') continue;
    const k0 = f.k(c0), k1 = f.k(c1);
    if (!(k0 > 0) || !(k1 > 0) || Math.abs(k0 - k1) <= 1e-12 * k0) continue;
    const t = Math.min(f.max, Math.max(f.min, (params[f.param] * k0) / k1));
    if (Math.abs(t - params[f.param]) > 1e-12) out[f.param] = t;
  }
  return out;
}
