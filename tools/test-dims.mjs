// Real dimensions of the basic shapes (no app needed): node tools/test-dims.mjs
import assert from 'node:assert/strict';
import { DIMS, getDims, setDim, dimsOf, replacedParams, DimError, keepMm, fixedDims } from '../src/renderer/core/dimensions.js';

let n = 0;
const ok = (name) => { n++; console.log('ok  ', name); };
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} != ${b}`);
const apply = (kind, p, c, key, v) => { const r = setDim(kind, p, c, key, v); return [{ ...p, ...r.params }, r.c]; };
const refused = (fn, re) => assert.throws(fn, (e) => e instanceof DimError && re.test(e.message));

// a cylinder 20 across and 20 high at scale 1
{
  const p = { sides: 48, bevel: 0, segments: 4 };
  let d = getDims('cylinder', p, [1, 1, 1]);
  near(d.diameter, 20); near(d.radius, 10); near(d.circumference, 2 * Math.PI * 10); near(d.height, 20); near(d.bevel, 0);
  let [p2, c] = apply('cylinder', p, [1, 1, 1], 'radius', 25);
  d = getDims('cylinder', p2, c);
  near(d.diameter, 50); near(d.circumference, 50 * Math.PI); near(d.height, 20);
  [p2, c] = apply('cylinder', p2, c, 'circumference', 100);
  near(getDims('cylinder', p2, c).diameter, 100 / Math.PI);
  [p2, c] = apply('cylinder', p2, c, 'height', 7);
  near(getDims('cylinder', p2, c).height, 7);
  ok('cylinder: diameter, radius, circumference and height go together');
}
// bevel in true mm on a scaled cylinder (template bevel x scale)
{
  const p = { sides: 48, bevel: 1, segments: 4 };
  near(getDims('cylinder', p, [2, 2, 2]).bevel, 2);
  const [p2] = apply('cylinder', p, [2, 2, 2], 'bevel', 3);
  near(p2.bevel, 1.5);
  refused(() => setDim('cylinder', p, [2, 2, 2], 'bevel', 30), /Bevel can't be above 18 mm/);
  ok('cylinder: the bevel is in mm, its range too');
}
// an oval has no single diameter; typing one makes it round
{
  const p = { sides: 48, bevel: 0, segments: 4 };
  const d = getDims('cylinder', p, [1, 2, 1]);
  assert.equal(d.diameter, null); assert.equal(d.circumference, null); near(d.height, 20);
  const [, c] = apply('cylinder', p, [1, 2, 1], 'diameter', 30);
  near(c[0], 1.5); near(c[1], 1.5); near(c[2], 1);
  ok('an oval: no diameter until one is typed, then round');
}
// a sphere stays a ball
{
  const [, c] = apply('sphere', { steps: 40 }, [1, 1, 1], 'diameter', 40);
  assert.deepEqual(c, [2, 2, 2]);
  assert.ok(!('height' in getDims('sphere', { steps: 40 }, [1, 1, 1])));
  ok('sphere: diameter scales all three ways');
}
// half sphere, paraboloid, capsule: their own templates
near(getDims('halfsphere', { steps: 40 }, [1, 1, 1]).height, 10);
near(getDims('capsule', { steps: 40 }, [1, 1, 1]).diameter, 12);
near(getDims('capsule', { steps: 40 }, [1, 1, 1]).height, 24);
near(getDims('paraboloid', { steps: 40 }, [2, 2, 1]).diameter, 40);
ok('half sphere, capsule, paraboloid templates');

// box: width/depth/height, corner radius in mm
{
  const p = { radius: 2, steps: 10 };
  const d = getDims('box', p, [1.5, 1, 2]);
  near(d.width, 30); near(d.depth, 20); near(d.height, 40); near(d.corner, 2);
  const [p2, c] = apply('box', p, [1.5, 1, 2], 'corner', 3);
  near(p2.radius, 3); assert.deepEqual(c, [1.5, 1, 2]);
  const [, c2] = apply('box', p, [1, 1, 1], 'width', 50);
  assert.deepEqual(c2, [2.5, 1, 1]);
  refused(() => setDim('box', p, [1, 1, 1], 'corner', 11), /Corner radius can't be above 9.99 mm/);
  ok('box: width, depth, height and the corner radius in mm');
}

// cone: base and top in mm; the template keeps its wider end 10 across
{
  const p = { top: 0, base: 10, sides: 48 };
  let d = getDims('cone', p, [1, 1, 1]);
  near(d.base_d, 20); near(d.top_d, 0); near(d.height, 20);
  let [p2, c] = apply('cone', p, [1, 1, 1], 'top_r', 15);
  d = getDims('cone', p2, c);
  near(d.top_r, 15); near(d.base_r, 10); near(p2.top, 10); assert.ok(p2.base <= 10);
  [p2, c] = apply('cone', p2, c, 'base_d', 60);
  d = getDims('cone', p2, c);
  near(d.base_d, 60); near(d.top_r, 15);
  ok('cone: base and top diameters and radii, independent of each other');
}

// polygon and pyramid
{
  const p = { sides: 6, bevel: 0, segments: 3 };
  let d = getDims('polygon', p, [1, 1, 1]);
  near(d.corners, 20); near(d.flats, 20 * Math.cos(Math.PI / 6)); near(d.side, 10); near(d.perimeter, 60);
  const [, c] = apply('polygon', p, [1, 1, 1], 'flats', 30);
  near(getDims('polygon', p, c).flats, 30);
  d = getDims('pyramid', { sides: 4 }, [1, 1, 1]);
  near(d.side, 20); near(d.flats, 20); near(d.perimeter, 80);
  ok('polygon and pyramid: across corners and flats, side, perimeter');
}

// tube, ring, bowl: outer, inner, wall in mm
{
  const p = { wall: 2.5, sides: 48, bevel: 0 };
  let d = getDims('tube', p, [2, 2, 1]);
  near(d.outer, 40); near(d.inner, 30); near(d.wall, 5); near(d.height, 20);
  let [p2, c] = apply('tube', p, [2, 2, 1], 'outer', 60);   // the wall stays 5 mm
  d = getDims('tube', p2, c);
  near(d.outer, 60); near(d.wall, 5); near(d.inner, 50);
  [p2, c] = apply('tube', p2, c, 'inner', 40);              // the outside stays
  d = getDims('tube', p2, c);
  near(d.outer, 60); near(d.inner, 40); near(d.wall, 10);
  [p2, c] = apply('tube', p2, c, 'wall', 3);
  near(getDims('tube', p2, c).inner, 54);
  refused(() => setDim('tube', p2, c, 'inner', 0), /Inner diameter can't be below/);
  refused(() => setDim('tube', p2, c, 'wall', 40), /Wall thickness can't be above/);
  near(getDims('ring', { wall: 1.2, sides: 64 }, [1, 1, 1]).height, 5);
  near(getDims('bowl', { wall: 1.5, steps: 48 }, [1, 1, 1]).inner, 17);
  ok('tube, ring, bowl: the wall keeps its thickness when the outside changes');
}

// torus: outer, inner, tube diameters
{
  const p = { radius: 7.5, tube: 2.5, sides: 48, steps: 24 };
  let d = getDims('torus', p, [1, 1, 1]);
  near(d.outer, 20); near(d.inner, 10); near(d.tube, 5);
  let [p2, c] = apply('torus', p, [1, 1, 1], 'outer', 40);   // the tube stays 5 mm
  d = getDims('torus', p2, c);
  near(d.outer, 40); near(d.tube, 5); near(d.inner, 30);
  [p2, c] = apply('torus', p2, c, 'inner', 20);
  d = getDims('torus', p2, c);
  near(d.outer, 40); near(d.inner, 20); near(d.tube, 10);
  refused(() => setDim('torus', p2, c, 'tube', 50), /wider than the ring/);
  ok('torus: outer, inner and tube diameters');
}

// a resize keeps walls, bevels and corners in mm; the rest scales
{
  const keep = (kind, p, c0, c1) => getDims(kind, { ...p, ...keepMm(kind, p, c0, c1) }, c1);
  let d = keep('tube', { wall: 2.5, sides: 48, bevel: 1 }, [1, 1, 1], [2, 2, 3]);
  near(d.outer, 40); near(d.wall, 2.5); near(d.inner, 35); near(d.bevel, 1); near(d.height, 60);
  d = keep('tube', { wall: 2.5, sides: 48, bevel: 0 }, [1, 1, 1], [0.1, 0.1, 1]);   // too small to keep it: as thick as it can be
  near(d.wall, 0.98);
  d = keep('box', { radius: 2, steps: 10 }, [1, 1, 1], [3, 1, 2]);
  near(d.corner, 2); near(d.width, 60);
  d = keep('cylinder', { sides: 48, bevel: 2, segments: 4 }, [1, 1, 1], [0.5, 0.5, 0.5]);
  near(d.bevel, 2); near(d.diameter, 10);
  near(keep('ring', { wall: 1.2, sides: 64 }, [1, 1, 1], [4, 4, 1]).wall, 1.2);
  near(keep('bowl', { wall: 1.5, steps: 48 }, [2, 2, 2], [1, 1, 1]).wall, 3);
  assert.deepEqual(keepMm('tube', { wall: 2.5, bevel: 0 }, [1, 1, 1], [1, 1, 1]), {});   // a move or turn: nothing
  assert.deepEqual(keepMm('torus', { radius: 7.5, tube: 2.5 }, [1, 1, 1], [2, 2, 2]), {}); // the torus tube scales
  assert.deepEqual(fixedDims('tube'), ['wall', 'bevel']);
  // setting one dimension keeps the others: a taller tube keeps its bevel
  const [p2, c] = apply('tube', { wall: 2.5, sides: 48, bevel: 1 }, [1, 1, 1], 'height', 60);
  near(getDims('tube', p2, c).bevel, 1);
  // a box's width keeps its corner radius
  const [p3, c3] = apply('box', { radius: 2, steps: 10 }, [1, 1, 1], 'width', 100);
  near(getDims('box', p3, c3).corner, 2);
  ok('resizing keeps walls, bevels and corners at their mm sizes');
}

// what each kind offers and replaces
assert.deepEqual(dimsOf('cylinder').map((x) => x.key), ['diameter', 'radius', 'circumference', 'height', 'bevel']);
assert.deepEqual(replacedParams('tube'), ['wall', 'bevel']);
assert.deepEqual(dimsOf('heart'), []);
for (const [kind, spec] of Object.entries(DIMS)) assert.ok(spec.dims.length >= 3, kind);
ok('the table: every kind has its dimensions');

console.log(`\n${n} passed`);
