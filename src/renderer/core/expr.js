// Formulas for sizes: `w * 2`, `wall + 1.5`, `40 / 3`, `2 in + 5 mm`, `floor(len / pitch)`.
// A small parser and evaluator (no eval). Every value carries a length dimension: plain numbers
// are pure numbers, numbers with a unit (`5 mm`, `2in`) and length variables are lengths. So
// `w / 2` halves w, and a plain number only becomes a length where it has to: added to a length
// (`w + 2`, in the unit the formula was typed in), or as the whole of a length (`40`).
//
// Values are returned as { v, d }: v in millimetres to the power d (d = 0 a number, 1 a length,
// 2 an area...).

export class ExprError extends Error {}

/** Millimetres per unit. `brick` is DabbleCAD's brick grid (8 mm). */
export const UNIT_MM = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8, brick: 8 };
const SUFFIX = new Set(['mm', 'cm', 'm', 'in', 'ft']);
const FUNCS = {
  sqrt: 1, abs: 1, round: 1, floor: 1, ceil: 1, sin: 1, cos: 1, tan: 1, asin: 1, acos: 1, atan: 1, min: 2, max: 2,
};
const CONSTS = { pi: Math.PI };
const RESERVED = new Set([...Object.keys(UNIT_MM), ...Object.keys(FUNCS), ...Object.keys(CONSTS)]);

/** Can `name` be a variable name? Returns an error message, or '' when it can. */
export function badName(name) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name || '')) return 'A name starts with a letter and has only letters, digits and _';
  if (RESERVED.has(name.toLowerCase())) return `"${name}" is a unit or a function, so it can't be a name`;
  return '';
}

// ---------------------------------------------------------------- tokens
function tokenize(text) {
  const src = String(text);
  const out = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    const num = /^(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?/.exec(src.slice(i));
    if (num) { out.push({ t: 'num', v: parseFloat(num[0]), at: i, end: i + num[0].length }); i += num[0].length; continue; }
    const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
    if (id) { out.push({ t: 'id', v: id[0], at: i, end: i + id[0].length }); i += id[0].length; continue; }
    if ('+-*/^(),'.includes(c)) { out.push({ t: c, at: i, end: i + 1 }); i++; continue; }
    if (c === '×') { out.push({ t: '*', at: i, end: i + 1 }); i++; continue; }
    if (c === '÷') { out.push({ t: '/', at: i, end: i + 1 }); i++; continue; }
    throw new ExprError(`"${c}" can't be used in a formula`);
  }
  return out;
}

// ---------------------------------------------------------------- parser
// expr := term (('+'|'-') term)* ; term := unary (('*'|'/') unary)* ; unary := '-' unary | power
// power := atom ('^' unary)? ; atom := number unit? | name | name '(' args ')' | '(' expr ')'
/** Parse a formula. Throws ExprError with a message for the person. */
export function parse(text) {
  if (!String(text).trim()) throw new ExprError('Type a number or a formula');
  const toks = tokenize(text);
  let p = 0;
  const peek = () => toks[p];
  const eat = (t) => { const k = toks[p]; if (!k || k.t !== t) throw new ExprError(k ? `Unexpected "${String(text).slice(k.at, k.end)}"` : `Missing "${t}" at the end`); p++; return k; };
  function expr() {
    let n = term();
    while (peek() && (peek().t === '+' || peek().t === '-')) { const op = toks[p++].t; n = { op, a: n, b: term() }; }
    return n;
  }
  function term() {
    let n = unary();
    while (peek() && (peek().t === '*' || peek().t === '/')) { const op = toks[p++].t; n = { op, a: n, b: unary() }; }
    return n;
  }
  function unary() {
    if (peek() && peek().t === '-') { p++; return { op: 'neg', a: unary() }; }
    if (peek() && peek().t === '+') { p++; return unary(); }
    return power();
  }
  function power() {
    const n = atom();
    if (peek() && peek().t === '^') { p++; return { op: '^', a: n, b: unary() }; }
    return n;
  }
  function atom() {
    const k = peek();
    if (!k) throw new ExprError('The formula ends too soon');
    if (k.t === 'num') {
      p++;
      const u = peek();
      if (u && u.t === 'id' && SUFFIX.has(u.v.toLowerCase())) { p++; return { op: 'len', v: k.v * UNIT_MM[u.v.toLowerCase()] }; }
      return { op: 'num', v: k.v };
    }
    if (k.t === 'id') {
      p++;
      const name = k.v, low = name.toLowerCase();
      if (peek() && peek().t === '(') {
        if (!FUNCS[low]) throw new ExprError(`There is no function "${name}"`);
        p++;
        const args = [expr()];
        while (peek() && peek().t === ',') { p++; args.push(expr()); }
        eat(')');
        if (FUNCS[low] === 1 && args.length !== 1) throw new ExprError(`${low}() takes one value`);
        if (FUNCS[low] === 2 && args.length < 2) throw new ExprError(`${low}() takes two or more values`);
        return { op: 'fn', name: low, args };
      }
      if (CONSTS[low] !== undefined) return { op: 'num', v: CONSTS[low] };
      if (SUFFIX.has(low) || low === 'brick') throw new ExprError(`"${name}" needs a number before it, e.g. 5 ${low}`);
      if (FUNCS[low]) throw new ExprError(`${low} needs brackets: ${low}(…)`);
      return { op: 'var', name, at: k.at, end: k.end };
    }
    if (k.t === '(') { p++; const n = expr(); eat(')'); return n; }
    throw new ExprError(`Unexpected "${String(text).slice(k.at, k.end)}"`);
  }
  const tree = expr();
  if (p < toks.length) { const k = toks[p]; throw new ExprError(`Unexpected "${String(text).slice(k.at, k.end)}"`); }
  return tree;
}

/** The variable names a formula uses (each once). */
export function namesIn(tree) {
  const out = new Set();
  const go = (n) => { if (!n) return; if (n.op === 'var') out.add(n.name); go(n.a); go(n.b); (n.args || []).forEach(go); };
  go(tree);
  return [...out];
}

// ---------------------------------------------------------------- evaluation
const fin = (x) => { if (!Number.isFinite(x)) throw new ExprError('The result is not a number (a division by zero?)'); return x; };

/**
 * Evaluate a parsed formula. `scope(name)` returns a variable's { v, d } (or throws);
 * `unit` is the unit the formula was typed in: a plain number added to a length is in it.
 */
export function evaluate(tree, scope, unit = 'mm') {
  const per = UNIT_MM[unit] || 1;
  // a plain number meeting a length becomes one, in the formula's unit
  const asLen = (x, d) => (x.d === 0 && d === 1 ? { v: x.v * per, d: 1 } : x);
  const same = (a, b, what) => {
    a = asLen(a, b.d); b = asLen(b, a.d);
    if (a.d !== b.d) throw new ExprError(`Can't ${what} a length and an area`);
    return [a, b];
  };
  const go = (n) => {
    switch (n.op) {
      case 'num': return { v: n.v, d: 0 };
      case 'len': return { v: n.v, d: 1 };
      case 'var': return scope(n.name);
      case 'neg': { const a = go(n.a); return { v: -a.v, d: a.d }; }
      case '+': case '-': {
        const [a, b] = same(go(n.a), go(n.b), n.op === '+' ? 'add' : 'subtract');
        return { v: n.op === '+' ? a.v + b.v : a.v - b.v, d: a.d };
      }
      case '*': { const a = go(n.a), b = go(n.b); return { v: a.v * b.v, d: a.d + b.d }; }
      case '/': { const a = go(n.a), b = go(n.b); if (b.v === 0) throw new ExprError('Division by zero'); return { v: a.v / b.v, d: a.d - b.d }; }
      case '^': {
        const a = go(n.a), b = go(n.b);
        if (b.d !== 0) throw new ExprError('A power must be a plain number');
        if (a.d !== 0 && !Number.isInteger(b.v)) throw new ExprError('A length can only be raised to a whole power');
        return { v: fin(a.v ** b.v), d: a.d * b.v };
      }
      case 'fn': {
        const args = n.args.map(go);
        const a = args[0];
        const deg = Math.PI / 180;
        switch (n.name) {
          case 'sqrt':
            if (a.v < 0) throw new ExprError("sqrt() of a negative number");
            if (a.d % 2) throw new ExprError('sqrt() of a length is not a length (an area is)');
            return { v: Math.sqrt(a.v), d: a.d / 2 };
          case 'abs': return { v: Math.abs(a.v), d: a.d };
          case 'round': case 'floor': case 'ceil': {
            // a length is rounded in the formula's unit (round(w) in inches: whole inches)
            const k = a.d === 1 ? per : 1;
            return { v: Math[n.name](a.v / k) * k, d: a.d };
          }
          case 'sin': case 'cos': case 'tan':
            if (a.d !== 0) throw new ExprError(`${n.name}() takes an angle in degrees, not a length`);
            return { v: Math[n.name](a.v * deg), d: 0 };
          case 'asin': case 'acos': case 'atan':
            if (a.d !== 0) throw new ExprError(`${n.name}() takes a plain number`);
            return { v: fin(Math[n.name](a.v) / deg), d: 0 };
          case 'min': case 'max': {
            const d = Math.max(...args.map((x) => x.d));
            const xs = args.map((x) => asLen(x, d));
            if (xs.some((x) => x.d !== d)) throw new ExprError(`${n.name}() needs values of one kind`);
            return { v: Math[n.name](...xs.map((x) => x.v)), d };
          }
        }
      }
    }
    throw new ExprError('Bad formula');
  };
  const r = go(tree);
  return { v: fin(r.v), d: r.d };
}

/**
 * A formula's value as what it fills: kind 'length' (mm) or 'number'. A plain-number result
 * filling a length is in the formula's unit (`40` typed in inches is 40 in).
 */
export function finish(r, kind, unit = 'mm') {
  // a shape's own number (Sides, a radius...): a plain number as it is, a length in mm
  if (kind === 'value') {
    if (r.d === 0 || r.d === 1) return r.v;
    throw new ExprError('This is an area, not a size');
  }
  if (kind === 'length') {
    if (r.d === 1) return r.v;
    if (r.d === 0) return r.v * (UNIT_MM[unit] || 1);
    throw new ExprError('This is an area, not a length');
  }
  if (r.d !== 0) throw new ExprError('This is a length, but a plain number is needed here');
  return r.v;
}

// ---------------------------------------------------------------- variables
/**
 * Work out every variable. `vars` is [{ name, expr, unit, kind }] (kind 'length' | 'number').
 * Returns { values: Map(name -> { v, d }), errors: Map(name -> message) }. A variable whose
 * formula fails (or loops back on itself) is an error; so is anything that uses it.
 */
export function solveVariables(vars) {
  const byName = new Map(vars.map((x) => [x.name, x]));
  const values = new Map(), errors = new Map(), state = new Map();
  const visit = (name, chain) => {
    if (values.has(name)) return values.get(name);
    if (errors.has(name)) throw new ExprError(errors.get(name));
    const x = byName.get(name);
    if (!x) throw new ExprError(`There is no variable "${name}"`);
    if (state.get(name) === 'busy') throw new ExprError(`${chain[0]} depends on itself (${[...chain, name].join(' → ')})`);
    state.set(name, 'busy');
    try {
      const r = evaluate(parse(x.expr), (n) => visit(n, [...chain, name]), x.unit);
      const v = finish(r, x.kind === 'number' ? 'number' : 'length', x.unit);
      const out = { v, d: x.kind === 'number' ? 0 : 1 };
      values.set(name, out);
      return out;
    } catch (e) {
      const msg = e instanceof ExprError ? e.message : String(e.message || e);
      errors.set(name, msg);
      throw new ExprError(msg);
    } finally { state.delete(name); }
  };
  for (const x of vars) { try { visit(x.name, []); } catch { /* recorded in errors */ } }
  return { values, errors };
}

/** Evaluate `text` against solved variables, as a 'length' (mm) or a 'number'. Throws ExprError. */
export function evalFormula(text, values, kind = 'length', unit = 'mm') {
  const tree = parse(normalize(text));
  const r = evaluate(tree, (n) => {
    if (!values.has(n)) throw new ExprError(`There is no variable "${n}"`);
    return values.get(n);
  }, unit);
  return finish(r, kind, unit);
}

/** Does the formula use any variable (so it should stay linked, not just be worked out once)? */
export function usesVariables(text) {
  try { return namesIn(parse(normalize(text))).length > 0; } catch { return false; }
}

/** The variables a formula uses ([] when it doesn't parse). */
export function variablesIn(text) {
  try { return namesIn(parse(normalize(text))); } catch { return []; }
}

/** Rewrite a formula for a renamed variable, keeping the rest of the text as typed. */
export function renameIn(text, from, to) {
  let toks;
  try { toks = tokenize(text); } catch { return text; }
  let out = '', last = 0;
  toks.forEach((k, i) => {
    const call = toks[i + 1] && toks[i + 1].t === '(';
    if (k.t === 'id' && k.v === from && !call) { out += text.slice(last, k.at) + to; last = k.end; }
  });
  return out + text.slice(last);
}

/** "12,5" (a decimal comma, as some keyboards type) is 12.5; commas between values are kept. */
export function normalize(text) {
  const s = String(text).trim();
  return /^-?\d+,\d+$/.test(s) ? s.replace(',', '.') : s;
}
