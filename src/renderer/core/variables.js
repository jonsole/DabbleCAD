// Variables in a design (`doc.variables`) and the sizes linked to them (`node.links`).
//
//   doc.variables = [{ id, name, expr, unit, kind }]      kind 'length' (in `unit`) | 'number'
//   node.links    = { 'size.x': { f: 'w * 2', unit: 'mm' }, 'pos.z': { f: 'base', unit: 'mm' } }
//
// A linked size is the shape's own size along its own X / Y / Z (so it means the same thing after
// the shape is turned, grouped or ungrouped). A linked position is the low corner of the shape's
// box on the workplane (world X / Y / Z). The worked-out values are always kept in the shape's
// matrix as well, so everything that reads a design (export, the slicer, older versions of the
// app) sees ordinary numbers; the links only say how to work them out again.
import * as THREE from 'three';
import { getGeometry, expandBox } from './geometry.js';
import { solveVariables, evalFormula, variablesIn, ExprError } from './expr.js';

export const LINK_KEYS = ['size.x', 'size.y', 'size.z', 'pos.x', 'pos.y', 'pos.z'];
const AXES = { x: 0, y: 1, z: 2 };
const TOL = 1e-4;  // mm: closer than this, a value still matches its formula

/** What a link key is, for messages: 'size.x' -> 'Size X'. */
export const linkLabel = (key) => `${key.startsWith('size') ? 'Size' : 'Pos'} ${key.slice(-1).toUpperCase()}`;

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

/** The value a link should have, or throws ExprError. */
export function linkValue(link, values) {
  return evalFormula(link.f, values, 'length', link.unit || 'mm');
}

/** Does this link name a variable the design does not have (any more)? */
const missing = (link, doc) => {
  const names = new Set((doc.variables || []).map((v) => v.name));
  return variablesIn(link.f).filter((n) => !names.has(n));
};

/**
 * Work every link out again and put the values into the shapes. Sizes go first (they keep the
 * low corner), then positions. Returns { changed: ids, problems: [{ id, key, message }],
 * dropped: [{ id, key, names }] } - a link naming a variable that is not in the design is
 * dropped (its value is kept); one that fails for another reason stays, with its last value.
 */
export function applyLinks(doc, solved = solve(doc)) {
  const changed = new Set(), problems = [], dropped = [];
  const work = [];
  eachNode(doc.nodes, (n, parent) => { if (n.links && Object.keys(n.links).length) work.push([n, parent]); });
  for (const pass of ['size', 'pos']) {
    for (const [n, parent] of work) {
      for (const key of LINK_KEYS) {
        const link = n.links && n.links[key];
        if (!link || !key.startsWith(pass)) continue;
        const gone = missing(link, doc);
        if (gone.length) {
          const links = { ...n.links }; delete links[key];
          n.links = Object.keys(links).length ? links : undefined;
          if (!n.links) delete n.links;
          dropped.push({ id: n.id, key, names: gone });
          continue;
        }
        let v;
        try { v = linkValue(link, solved.values); } catch (e) { problems.push({ id: n.id, key, message: e instanceof ExprError ? e.message : String(e.message || e) }); continue; }
        if (pass === 'size' && !(v > 0)) { problems.push({ id: n.id, key, message: 'A size must be more than 0' }); continue; }
        const i = AXES[key.slice(-1)];
        const did = pass === 'size' ? setOwnSize(n, parent, i, v) : setWorldMin(n, parent, i, v);
        if (did) changed.add(n.id);
      }
    }
  }
  return { changed: [...changed], problems, dropped };
}

/**
 * Links whose shape no longer has the formula's value: it was moved, resized or turned directly.
 * Those links are removed (the shape keeps its new value). Returns [{ id, name, key, f }].
 */
export function dropOverridden(doc, solved = solve(doc)) {
  const out = [];
  eachNode(doc.nodes, (n, parent) => {
    if (!n.links) return;
    for (const key of Object.keys(n.links)) {
      const link = n.links[key];
      let want;
      try { want = linkValue(link, solved.values); } catch { continue; }   // a failing link is kept as it is
      const i = AXES[key.slice(-1)];
      const have = key.startsWith('size') ? ownSize(n, parent) : worldMin(n, parent);
      if (!have) continue;
      if (Math.abs(have[i] - want) > TOL * Math.max(1, Math.abs(want))) {
        out.push({ id: n.id, name: n.name, key, f: link.f });
        const links = { ...n.links }; delete links[key];
        if (Object.keys(links).length) n.links = links; else delete n.links;
      }
    }
  });
  return out;
}

/** Every link that uses the variable `name`: [{ node, key, link }]. */
export function usersOf(doc, name) {
  const out = [];
  eachNode(doc.nodes, (n) => {
    for (const [key, link] of Object.entries(n.links || {})) if (variablesIn(link.f).includes(name)) out.push({ node: n, key, link });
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
  for (const key of LINK_KEYS) {
    const l = links[key];
    if (l && typeof l.f === 'string' && l.f.trim()) out[key] = { f: l.f, unit: ['mm', 'in', 'brick', 'cm'].includes(l.unit) ? l.unit : 'mm' };
  }
  return Object.keys(out).length ? out : undefined;
}
