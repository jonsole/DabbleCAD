// The formula engine behind variables (no app needed): node tools/test-expr.mjs
import assert from 'node:assert/strict';
import { parse, evaluate, finish, evalFormula, solveVariables, renameIn, variablesIn, usesVariables, badName, ExprError } from '../src/renderer/core/expr.js';

let n = 0;
const ok = (name) => { n++; console.log('ok  ', name); };
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
const none = new Map();
const L = (text, unit = 'mm', values = none) => evalFormula(text, values, 'length', unit);
const N = (text, values = none) => evalFormula(text, values, 'number');

// arithmetic and precedence
near(L('40'), 40); near(L('40/3 + 2'), 40 / 3 + 2); near(L('2 + 3 * 4'), 14); near(L('(2 + 3) * 4'), 20);
near(L('-5 + 10'), 5); near(L('2^3'), 8); near(L('12,5'), 12.5); near(L('3 × 4 ÷ 2'), 6);
ok('arithmetic, precedence, a decimal comma, × and ÷');

// units: a plain whole is in the typed unit; suffixes convert
near(L('40', 'in'), 1016); near(L('2 in + 5 mm'), 55.8); near(L('1cm'), 10); near(L('2in'), 50.8);
near(L('1 + 1in'), 26.4);                      // a plain number added to a length: typed in mm
near(L('1 + 1in', 'in'), 50.8);                // ... typed in inches
near(L('1', 'brick'), 8);
ok('units: typed unit, suffixes, mixing');

// variables: lengths and numbers keep their dimension
const vars = [
  { name: 'w', expr: '40', unit: 'mm', kind: 'length' },
  { name: 'wall', expr: '2', unit: 'mm', kind: 'length' },
  { name: 'gap', expr: 'w / 10', unit: 'mm', kind: 'length' },
  { name: 'n', expr: '6', unit: 'mm', kind: 'number' },
  { name: 'pitch', expr: '0.5 in', unit: 'mm', kind: 'length' },
  { name: 'fit', expr: 'floor(w / pitch)', unit: 'mm', kind: 'number' },
];
const { values, errors } = solveVariables(vars);
assert.equal(errors.size, 0, [...errors].join(';'));
near(values.get('gap').v, 4); near(values.get('pitch').v, 12.7); near(values.get('fit').v, 3);
near(L('w * 2', 'mm', values), 80); near(L('w / 2', 'in', values), 20);       // w/2 halves w, whatever the unit
near(L('w + 2', 'in', values), 40 + 50.8);                                      // + 2 in inches
near(L('wall * n', 'mm', values), 12); near(N('n * 2', values), 12); near(N('w / wall', values), 20);
ok('variables: lengths, numbers, w/2 is half of w in any unit');

// functions
near(L('sqrt(w * w)', 'mm', values), 40); near(L('max(w, 50)', 'mm', values), 50); near(L('min(1in, 30)', 'mm'), 25.4);
near(N('sin(30)'), 0.5); near(N('atan(1)'), 45); near(L('round(w / 3)', 'mm', values), 13); near(L('abs(-3)'), 3);
near(L('round(1.4in)', 'in'), 25.4); near(N('pi'), Math.PI);
ok('functions: sqrt, min/max, trig in degrees, round in the typed unit, pi');

// what may and may not be
const bad = (fn, re) => assert.throws(fn, (e) => e instanceof ExprError && re.test(e.message));
bad(() => L('w * w', 'mm', values), /area/);
bad(() => N('w', values), /length/);
bad(() => L('nope + 1'), /no variable "nope"/);
bad(() => L('1 / 0'), /zero/);
bad(() => L('sin(w)', 'mm', values), /degrees/);
bad(() => L('2 +'), /ends too soon/);
bad(() => L('(2 + 3'), /Missing/);
bad(() => L('2 $ 3'), /can't be used/);
bad(() => L('foo(2)'), /no function/);
bad(() => L(''), /Type a number/);
bad(() => L('in'), /needs a number before it/);
bad(() => L('sqrt(-1)'), /negative/);
ok('errors: areas, numbers vs lengths, unknown names, division by zero, syntax');

// loops and broken variables
const loop = solveVariables([
  { name: 'a', expr: 'b + 1', unit: 'mm', kind: 'length' },
  { name: 'b', expr: 'a * 2', unit: 'mm', kind: 'length' },
  { name: 'c', expr: '5', unit: 'mm', kind: 'length' },
  { name: 'd', expr: 'zz', unit: 'mm', kind: 'length' },
  { name: 'e', expr: 'd + 1', unit: 'mm', kind: 'length' },
]);
assert.match(loop.errors.get('a'), /depends on itself/);
assert.ok(loop.errors.has('b'));
near(loop.values.get('c').v, 5);
assert.match(loop.errors.get('d'), /no variable "zz"/);
assert.ok(loop.errors.has('e'));
ok('a loop and a broken variable are errors; the rest still work');

// names, renaming, which variables a formula uses
assert.equal(badName('wall_2'), ''); assert.match(badName('2w'), /starts with a letter/); assert.match(badName('in'), /unit or a function/);
assert.match(badName('max'), /unit or a function/); assert.match(badName('my var'), /letters/);
assert.equal(renameIn('w*2 + max(w, wall)', 'w', 'width'), 'width*2 + max(width, wall)');
assert.equal(renameIn('wall + w', 'wall', 'thick'), 'thick + w');
assert.deepEqual(variablesIn('w + gap*2 - w'), ['w', 'gap']);
assert.equal(usesVariables('40/3'), false); assert.equal(usesVariables('w + 1'), true); assert.equal(usesVariables('2 in'), false);
ok('names, renaming (whole names only), variables used');

// the pieces directly
assert.deepEqual(evaluate(parse('3 mm * 2 mm'), () => null), { v: 6, d: 2 });
near(finish({ v: 2, d: 0 }, 'length', 'cm'), 20);
ok('evaluate / finish');

console.log(`\n${n} passed`);
