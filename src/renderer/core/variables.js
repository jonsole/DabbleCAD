// Variables in a design (`doc.variables`) and the sizes linked to them (`node.links`).
//
//   doc.variables = [{ id, name, expr, unit, kind }]      kind 'length' (in `unit`) | 'number'
//   node.links    = { 'size.x': { f: 'w * 2', unit: 'mm' }, 'pos.z': { f: 'base', unit: 'mm' },
//                     'param.sides': { f: 'n' }, 'round': { f: 'r' } }
//   node.edgeRounds[i].link = { f: 'r / 2', unit: 'mm' }   (an edge rounded with the Edges tool)
//
// A linked size is the shape's own size along its own X / Y / Z (so it means the same thing after
// the shape is turned, grouped or ungrouped). A linked position is the low corner of the shape's
// box on the workplane (world X / Y / Z). The worked-out values are always kept in the shape's
// matrix as well, so everything that reads a design (export, the slicer, older versions of the
// app) sees ordinary numbers; the links only say how to work them out again.
import * as THREE from 'three';
import { getGeometry, expandBox } from './geometry.js';
import { solveVariables, evalFormula, variablesIn, ExprError } from './expr.js';
import { getDims, setDim, DimError, keepMm, fixedDims } from './dimensions.js';

export const LINK_KEYS = ['size.x', 'size.y', 'size.z', 'pos.x', 'pos.y', 'pos.z'];
const isLinkKey = (k) => LINK_KEYS.includes(k) || k === 'round' || /^param\.[A-Za-z0-9_]+$/.test(k) || /^dim\.[a-z_]+$/.test(k);
const AXES = { x: 0, y: 1, z: 2 };
const TOL = 1e-4;  // mm: closer than this, a value still matches its formula

/** What a link key is, for messages: 'size.x' -> 'Size X', 'param.sides' -> 'Sides', 'edge.2' -> 'Edge radius'. */
export function linkLabel(key, paramLabel = null) {
  if (key.startsWith('size') || key.startsWith('pos')) return `${key.startsWith('size') ? 'Size' : 'Pos'} ${key.slice(-1).toUpperCase()}`;
  if (key === 'round') return 'Edge radius (all edges)';
  if (key.startsWith('edge')) return 'Edge radius';
  if (key.startsWith('dim.')) return paramLabel || key.slice(4).replace(/_/g, ' ').replace(/^./, (x) => x.toUpperCase());
  const k = key.slice(6);
  return paramLabel || k.charAt(0).toUpperCase() + k.slice(1);
}

/** Every link on a node, the Edges tool's edges included: [{ key, link }] (edges as 'edge.<index>'). */
export function linksOf(node) {
  const out = Object.entries(node.links || {}).map(([key, link]) => ({ key, link }));
  (node.edgeRounds || []).forEach((e, i) => { if (e.link) out.push({ key: 'edge.' + i, link: e.link }); });
  return out;
}

/**
 * Rewrite or drop links across the design: fn(link, key, node) returns the link to keep (the same
 * object, or a new one) or null to drop it (the value stays). Returns how many were changed.
 */
export function mapLinks(doc, fn) {
  let n = 0;
  eachNode(doc.nodes, (node) => {
    if (node.links) {
      let links = null;
      for (const [k, l] of Object.entries(node.links)) {
        const r = fn(l, k, node);
        if (r !== l) { links = links || { ...node.links }; n++; if (r) links[k] = r; else delete links[k]; }
      }
      if (links) { if (Object.keys(links).length) node.links = links; else delete node.links; }
    }
    if (node.edgeRounds && node.edgeRounds.some((e) => e.link)) {
      let changed = false;
      const next = node.edgeRounds.map((e, i) => {
        if (!e.link) return e;
        const r = fn(e.link, 'edge.' + i, node);
        if (r === e.link) return e;
        changed = true; n++;
        const { link, ...rest } = e;
        return r ? { ...rest, link: r } : rest;
      });
      if (changed) node.edgeRounds = next;
    }
  });
  return n;
}

/** Each node with the world matrix of the group it is in (identity at the top level). */
export function eachNode(nodes, fn, parent = new THREE.Matrix4()) {
  for (const n of nodes) {
    fn(n, parent);
    if (n.children) eachNode(n.children, fn, parent.clone().multiply(new THREE.Matrix4().fromArray(n.matrix)));
  }
}

const localBox = (node) => {
  const g = getGeometry(node);
  if (!g || !g.attributes.position.count) return null;
  g.computeBoundingBox();
  return g.boundingBox;
};

/** The node's own size along its own axes, in mm (null for an empty shape). */
export function ownSize(node, parent) {
  const b = localBox(node);
  if (!b) return null;
  const w = parent.clone().multiply(new THREE.Matrix4().fromArray(node.matrix)).elements;
  const col = (i) => Math.hypot(w[i * 4], w[i * 4 + 1], w[i * 4 + 2]);
  return [(b.max.x - b.min.x) * col(0), (b.max.y - b.min.y) * col(1), (b.max.z - b.min.z) * col(2)];
}

/** The low corner of the node's box on the workplane (world), in mm. */
export function worldMin(node, parent) {
  const g = getGeometry(node);
  if (!g || !g.attributes.position.count) return null;
  const box = expandBox(new THREE.Box3(), g, parent.clone().multiply(new THREE.Matrix4().fromArray(node.matrix)));
  return [box.min.x, box.min.y, box.min.z];
}

/** Scale the node along its own axis `i` (keeping its low corner on that axis where it is) to `size` mm. */
function setOwnSize(node, parent, i, size) {
  const cur = ownSize(node, parent);
  const b = localBox(node);
  if (!cur || !b || !(cur[i] > 1e-9) || !(size > 0)) return false;
  const f = size / cur[i];
  if (Math.abs(f - 1) < 1e-12) return false;
  const min = [b.min.x, b.min.y, b.min.z];
  const s = [1, 1, 1]; s[i] = f;
  const pivot = new THREE.Matrix4().makeTranslation(min[0], min[1], min[2]);
  const m = new THREE.Matrix4().fromArray(node.matrix)
    .multiply(pivot).multiply(new THREE.Matrix4().makeScale(s[0], s[1], s[2])).multiply(pivot.clone().invert());
  m.toArray(node.matrix);
  return true;
}

/** mm per template unit along the node's own X / Y / Z (the lengths of its world matrix's columns). */
export function worldScales(node, parent) {
  const w = parent.clone().multiply(new THREE.Matrix4().fromArray(node.matrix)).elements;
  return [0, 1, 2].map((i) => Math.hypot(w[i * 4], w[i * 4 + 1], w[i * 4 + 2]));
}

const mat = (a) => new THREE.Matrix4().fromArray(a);

/**
 * Before a resize: each shape's settings and scales (for the shapes in `nodes`, and inside them,
 * that have walls, bevels or corners), so keepWalls can put those back to their mm sizes after.
 */
export function wallsBefore(nodes, parent = new THREE.Matrix4()) {
  const snap = new Map();
  const walk = (n, p) => {
    if (n.type === 'shape') { if (fixedDims(n.kind).length) snap.set(n, { params: { ...(n.params || {}) }, c: worldScales(n, p) }); }
    else if (n.children) { const w = p.clone().multiply(mat(n.matrix)); for (const ch of n.children) walk(ch, w); }
  };
  for (const n of nodes) walk(n, parent);
  return snap;
}

/**
 * After a resize (from the state `snap` saved by wallsBefore): walls, bevels and corners back to
 * their mm sizes, the shape having grown around them. Returns the nodes of `nodes` that changed.
 */
export function keepWalls(nodes, snap, parent = new THREE.Matrix4()) {
  const changed = new Set();
  if (!snap || !snap.size) return changed;
  const walk = (n, p, top) => {
    if (n.type === 'shape') {
      const s = snap.get(n);
      if (!s) return;
      const want = { ...s.params, ...keepMm(n.kind, s.params, s.c, worldScales(n, p)) };
      const cur = n.params || {};
      if (Object.keys(want).some((k) => cur[k] !== want[k])) { n.params = want; changed.add(top); }
    } else if (n.children) { const w = p.clone().multiply(mat(n.matrix)); for (const ch of n.children) walk(ch, w, top); }
  };
  for (const n of nodes) walk(n, parent, n);
  return changed;
}

/** A shape's real dimensions in mm (see dimensions.js): { diameter: 20, ... }. */
export function dimsNow(node, parent = new THREE.Matrix4()) {
  return node.type === 'shape' ? getDims(node.kind, node.params || {}, worldScales(node, parent)) : {};
}

/**
 * Set one of a shape's real dimensions to `mm`: its scales (about the low corner of its box, like
 * a typed size) and its template settings change as dimensions.js says. Throws DimError.
 */
export function applyDim(node, parent, key, mm) {
  if (node.type !== 'shape') throw new DimError('Groups have no dimensions: set the shapes inside, or a size');
  const c = worldScales(node, parent);
  const r = setDim(node.kind, node.params || {}, c, key, mm);
  const b = localBox(node);
  let did = false;
  const f = r.c.map((x, i) => (c[i] > 1e-12 ? x / c[i] : 1));
  if (b && f.some((x) => Math.abs(x - 1) > 1e-12)) {
    const pivot = new THREE.Matrix4().makeTranslation(b.min.x, b.min.y, b.min.z);
    new THREE.Matrix4().fromArray(node.matrix).multiply(pivot).multiply(new THREE.Matrix4().makeScale(f[0], f[1], f[2])).multiply(pivot.clone().invert()).toArray(node.matrix);
    did = true;
  }
  const changes = Object.entries(r.params).filter(([k, v]) => Math.abs((node.params[k] ?? NaN) - v) > 1e-12 || node.params[k] === undefined);
  if (changes.length) { node.params = { ...node.params, ...Object.fromEntries(changes) }; did = true; }
  return did;
}

/** Move the node so the low corner of its box on world axis `i` is at `value` mm. */
function setWorldMin(node, parent, i, value) {
  const cur = worldMin(node, parent);
  if (!cur || !Number.isFinite(value)) return false;
  const d = value - cur[i];
  if (Math.abs(d) < 1e-12) return false;
  const t = [0, 0, 0]; t[i] = d;
  // a move in the world, as seen from inside the node's group
  const local = parent.clone().invert().multiply(new THREE.Matrix4().makeTranslation(t[0], t[1], t[2])).multiply(parent);
  local.multiply(new THREE.Matrix4().fromArray(node.matrix)).toArray(node.matrix);
  return true;
}

/** Solve the design's variables: { values, errors } (see expr.solveVariables). */
export function solve(doc) {
  return solveVariables((doc.variables || []).map((v) => ({ name: v.name, expr: v.expr, unit: v.unit || 'mm', kind: v.kind || 'length' })));
}

/** What a link key holds: a length (sizes, positions) or a shape's own number (options, radii). */
const kindOf = (key) => (key.startsWith('size') || key.startsWith('pos') || key.startsWith('dim.') ? 'length' : 'value');

/** The value a link should have, or throws ExprError. */
export function linkValue(link, values, key = 'size.x') {
  return evalFormula(link.f, values, kindOf(key), link.unit || 'mm');
}

/** Check a value for an option (its range, whole steps). Returns the value to use, or throws ExprError. */
export function fitParam(def, v) {
  if (!def) return v;
  if (def.step >= 1 && Number.isInteger(def.step)) v = Math.round(v);
  if (def.min !== undefined && v < def.min - 1e-9) throw new ExprError(`${def.label} can't be below ${def.min}`);
  if (def.max !== undefined && v > def.max + 1e-9) throw new ExprError(`${def.label} can't be above ${def.max}`);
  return v;
}

/** The variables a link names that the design does not have (any more). */
const missing = (link, doc) => {
  const names = new Set((doc.variables || []).map((v) => v.name));
  return variablesIn(link.f).filter((n) => !names.has(n));
};

/** The value a link's target has now (mm, or the option's own number), or null when unknown. */
function current(node, parent, key) {
  if (key.startsWith('size')) { const s = ownSize(node, parent); return s && s[AXES[key.slice(-1)]]; }
  if (key.startsWith('pos')) { const p = worldMin(node, parent); return p && p[AXES[key.slice(-1)]]; }
  if (key === 'round') return node.round || 0;
  if (key.startsWith('param.')) { const v = node.params && node.params[key.slice(6)]; return typeof v === 'number' ? v : null; }
  if (key.startsWith('edge.')) { const e = (node.edgeRounds || [])[+key.slice(5)]; return e ? e.r : null; }
  if (key.startsWith('dim.')) { const d = dimsNow(node, parent)[key.slice(4)]; return d ?? null; }
  return null;
}

const PASS = (key) => (key.startsWith('size') ? 1 : key.startsWith('pos') ? 2 : 0);

/**
 * Work every link out again and put the values into the shapes: options and edge radii first
 * (they change the shape), then sizes (which keep the low corner), then positions.
 * `paramDef(node, key)` gives an option's range. Returns { changed: ids, problems:
 * [{ id, key, message }], dropped: [{ id, key, names }] }: a link naming a variable the design
 * does not have is dropped (the value stays); one that fails for another reason stays, as it was.
 */
export function applyLinks(doc, solved = solve(doc), { paramDef = () => null } = {}) {
  const changed = new Set(), problems = [], dropped = [];
  // links to variables that are gone end first
  mapLinks(doc, (link, key, node) => {
    const gone = missing(link, doc);
    if (!gone.length) return link;
    dropped.push({ id: node.id, key, names: gone });
    return null;
  });
  const work = [];
  eachNode(doc.nodes, (n, parent) => { if (linksOf(n).length) work.push([n, parent]); });
  for (const pass of [0, 1, 2]) {
    for (const [n, parent] of work) {
      for (const { key, link } of linksOf(n)) {
        if (PASS(key) !== pass) continue;
        let v;
        try {
          v = linkValue(link, solved.values, key);
          if (key.startsWith('param.')) v = fitParam(paramDef(n, key.slice(6)), v);
          if (key.startsWith('size') && !(v > 0)) throw new ExprError('A size must be more than 0');
          if ((key === 'round' || key.startsWith('edge.')) && v < 0) throw new ExprError("A radius can't be below 0");
        } catch (e) { problems.push({ id: n.id, key, message: e instanceof ExprError ? e.message : String(e.message || e) }); continue; }
        let did = false;
        if (pass === 1) {
          // a linked size keeps the walls, bevels and corners in mm, like any other resize
          const snap = wallsBefore([n], parent);
          did = setOwnSize(n, parent, AXES[key.slice(-1)], v);
          if (did) keepWalls([n], snap, parent);
        }
        else if (pass === 2) did = setWorldMin(n, parent, AXES[key.slice(-1)], v);
        else if (Math.abs((current(n, parent, key) ?? NaN) - v) > 1e-12 || current(n, parent, key) == null) {
          // values are replaced, never changed in place (copies share them)
          if (key.startsWith('dim.')) {
            try { applyDim(n, parent, key.slice(4), v); } catch (e) { problems.push({ id: n.id, key, message: e.message }); continue; }
          } else if (key === 'round') n.round = v;
          else if (key.startsWith('param.')) n.params = { ...n.params, [key.slice(6)]: v };
          else { const i = +key.slice(5); n.edgeRounds = n.edgeRounds.map((e, k) => (k === i ? { ...e, r: v } : e)); }
          did = true;
        }
        if (did) changed.add(n.id);
      }
    }
  }
  return { changed: [...changed], problems, dropped };
}

/**
 * Links whose shape no longer has the formula's value: it was moved, resized, turned or set
 * directly. Those links are removed (the shape keeps its new value). Returns [{ id, name, key, f }].
 */
export function dropOverridden(doc, solved = solve(doc), { paramDef = () => null } = {}) {
  const out = [];
  const parents = new Map();
  eachNode(doc.nodes, (n, parent) => parents.set(n, parent));
  mapLinks(doc, (link, key, node) => {
    let want;
    try {
      want = linkValue(link, solved.values, key);
      if (key.startsWith('param.')) want = fitParam(paramDef(node, key.slice(6)), want);
    } catch { return link; }          // a failing link is kept as it is
    const have = current(node, parents.get(node), key);
    // a dimension with no single value (an oval's diameter) was stretched away from its formula
    if (have == null) { if (!key.startsWith('dim.')) return link; out.push({ id: node.id, name: node.name, key, f: link.f }); return null; }
    if (Math.abs(have - want) <= TOL * Math.max(1, Math.abs(want))) return link;
    out.push({ id: node.id, name: node.name, key, f: link.f });
    return null;
  });
  return out;
}

/** Every link that uses the variable `name`: [{ node, key, link }]. */
export function usersOf(doc, name) {
  const out = [];
  eachNode(doc.nodes, (n) => {
    for (const { key, link } of linksOf(n)) if (variablesIn(link.f).includes(name)) out.push({ node: n, key, link });
  });
  return out;
}

/** Variables whose formulas use `name`. */
export function variablesUsing(doc, name) {
  return (doc.variables || []).filter((v) => variablesIn(v.expr).includes(name));
}

/** Keep only well-formed variables and links (for files and pasted shapes). */
export function cleanVariables(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  return list.filter((v) => v && typeof v.name === 'string' && typeof v.expr === 'string' && !seen.has(v.name) && seen.add(v.name))
    .map((v) => ({ id: String(v.id || v.name), name: v.name, expr: v.expr, unit: ['mm', 'in', 'brick', 'cm'].includes(v.unit) ? v.unit : 'mm', kind: v.kind === 'number' ? 'number' : 'length' }));
}
export function cleanLinks(links) {
  if (!links || typeof links !== 'object') return undefined;
  const out = {};
  for (const [key, l] of Object.entries(links)) {
    const ok = cleanLink(l);
    if (isLinkKey(key) && ok) out[key] = ok;
  }
  return Object.keys(out).length ? out : undefined;
}
/** One link { f, unit }, or undefined when it isn't one. */
export function cleanLink(l) {
  return l && typeof l.f === 'string' && l.f.trim() ? { f: l.f, unit: ['mm', 'in', 'brick', 'cm'].includes(l.unit) ? l.unit : 'mm' } : undefined;
}
