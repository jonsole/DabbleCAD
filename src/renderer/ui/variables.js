// The Variables card: named sizes (`wall = 3`, `w = 40`, `gap = w / 10`) that Size and Pos boxes
// can be linked to (type `w * 2` in one). A floating card over the 3D view, opened from the
// toolbar's ƒx button (lit while open), moved by its header like the inspector.
import { h, clear, button, icon, toast, confirmDialog } from './dom.js';
import { makeDraggable } from './draggable.js';
import { formatLength } from '../view/gizmo.js';
import { kindName as kindNameOf } from '../core/shapes.js';

const UNIT_NAMES = { mm: 'mm', in: 'in', brick: 'bricks', cm: 'cm' };

export class VariablesCard {
  constructor(app, host) {
    this.app = app;
    this.ed = app.editor;
    this.errors = new Map();      // variable id -> { field, text, message } of the last refused edit
    this.el = h('div', { class: 'inspector var-card', role: 'dialog', 'aria-label': 'Variables', hidden: true });
    host.append(this.el);
    makeDraggable(this.el, { key: '3d-variables' });
    for (const evt of ['variables', 'history', 'doc']) this.ed.on(evt, () => this.refresh());
  }

  get open() { return !this.el.hidden; }

  toggle(on = !this.open) {
    this.el.hidden = !on;
    try { localStorage.setItem('dabblecad.variables.open', on ? '1' : ''); } catch { /* private mode */ }
    if (on) this.render(); else this.ed.highlightVariable(null);
    this.app._updateButtons();
  }

  /** Redraw, unless something in the card is being typed in. */
  refresh() {
    if (!this.open) return;
    if (this.el.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
    this.render();
  }

  render() {
    const ed = this.ed;
    const vars = ed.variables;
    const { values, errors } = ed.solveVariables();
    clear(this.el);
    this.el.append(h('div', { class: 'insp-head' },
      h('span', { class: 'var-icon' }, icon('fx', 16)),
      h('div', { class: 'insp-title' }, 'Variables', vars.length ? h('span', { class: 'var-count' }, ` · ${vars.length}`) : null),
      button({ icon: 'close', title: 'Close', cls: 'btn-ghost var-close', onClick: () => this.toggle(false) })));
    const body = h('div', { class: 'var-body' });
    if (!vars.length) {
      body.append(h('div', { class: 'insp-note' }, 'A variable is a named size, like wall = 3. Link a Size or Pos box to it by typing a formula there, like wall * 2: change the variable and every linked shape follows.'));
    } else {
      body.append(h('div', { class: 'var-row var-headrow' }, h('span', {}, 'Name'), h('span', {}, ''), h('span', {}, 'Formula'), h('span', {}, 'Unit'), h('span', { class: 'var-val' }, 'Value'), h('span', {}, '')));
      for (const v of vars) body.append(...this._row(v, values.get(v.name), errors.get(v.name)));
    }
    const problems = (ed.linkProblems || []);
    if (problems.length) body.append(h('div', { class: 'var-error' }, `${problems.length === 1 ? 'A linked box' : `${problems.length} linked boxes`} can't follow: ${problems[0].message}`));
    this.el.append(body, h('div', { class: 'var-foot' },
      button({ icon: 'plus', label: 'New variable', cls: 'btn-outline', onClick: () => this._add() }),
      h('span', { class: 'insp-note' }, 'Type a name into a Size or Pos box, e.g. w * 2')));
  }

  _row(v, val, error) {
    const ed = this.ed;
    const refused = this.errors.get(v.id);
    const field = (cls, value, label, commit) => {
      const input = h('input', { class: 'input ' + cls, type: 'text', value, spellcheck: false, 'aria-label': `${label} of ${v.name}` });
      input.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') input.blur();
        if (e.key === 'Escape') { input.value = value; this.errors.delete(v.id); input.blur(); }
      });
      input.addEventListener('change', () => commit(input.value.trim()));
      input.addEventListener('blur', () => setTimeout(() => this.refresh(), 0));
      return input;
    };
    const apply = (which, patch, text) => {
      const msg = ed.updateVariable(v.id, patch);
      if (msg && /could not follow/.test(msg)) { this.errors.delete(v.id); toast(msg, 'warn', 6000); }
      else if (msg) this.errors.set(v.id, { field: which, text, message: msg });
      else this.errors.delete(v.id);
      this.render();
    };
    const name = field('var-name', refused && refused.field === 'name' ? refused.text : v.name, 'Name', (t) => { if (t && t !== v.name) apply('name', { name: t }, t); });
    const expr = field('var-expr', refused && refused.field === 'expr' ? refused.text : v.expr, 'Formula', (t) => { if (t && t !== v.expr) apply('expr', { expr: t }, t); });
    if (refused) (refused.field === 'name' ? name : expr).classList.add('bad');
    // the unit: a length in mm / in (/ bricks), or a plain number (a count, a ratio)
    const unitSel = h('select', { class: 'select var-unit', 'aria-label': `Unit of ${v.name}`, title: 'A length in this unit, or a plain number (a count, a ratio)' },
      ...[...new Set([v.unit, 'mm', 'in', ed.units])].filter((u) => UNIT_NAMES[u]).map((u) => h('option', { value: u }, UNIT_NAMES[u])),
      h('option', { value: 'number' }, 'number'));
    unitSel.value = v.kind === 'number' ? 'number' : v.unit;
    unitSel.addEventListener('change', () => {
      const n = unitSel.value === 'number';
      apply('unit', n ? { kind: 'number' } : { kind: 'length', unit: unitSel.value }, '');
    });
    const users = ed.variableUsers(v.name);
    const count = users.links.length + users.variables.length;
    const shown = error ? '!' : !val ? '' : v.kind === 'number' ? String(+val.v.toPrecision(8)) : `${formatLength(val.v, ed.units)} ${ed.units === 'brick' ? 'br' : ed.units}`;
    const value = h('span', { class: 'var-val' + (error ? ' bad' : ''), title: error || (v.kind === 'number' ? 'A plain number' : `In ${UNIT_NAMES[ed.units] || ed.units}, the design's unit`) }, shown);
    // "Box: Edge radius ×12" rather than twelve of them
    const tally = new Map();
    for (const u of users.links) { const k = `${u.node.name || kindNameOf(u.node)}: ${ed.linkName(u.key, u.node)}`; tally.set(k, (tally.get(k) || 0) + 1); }
    const usedBy = [...[...tally].map(([k, c]) => (c > 1 ? `${k} ×${c}` : k)), ...users.variables.map((n) => `variable ${n}`)];
    const del = button({ icon: 'trash', title: count ? `Delete ${v.name} (used by ${count}: their values are kept)` : `Delete ${v.name}`, cls: 'btn-ghost var-del', onClick: () => this._remove(v, usedBy) });
    const row = h('div', { class: 'var-row', title: usedBy.length ? `Used by ${usedBy.join(', ')}` : 'Not used yet' },
      name, h('span', { class: 'var-eq' }, '='), expr, unitSel, value, del);
    row.addEventListener('pointerenter', () => ed.highlightVariable(v.name));
    row.addEventListener('pointerleave', () => ed.highlightVariable(null));
    const out = [row];
    const msg = (refused && refused.message) || (error && `${v.name}: ${error}`);
    if (msg) out.push(h('div', { class: 'var-error' }, msg));
    return out;
  }

  _add() {
    const ed = this.ed;
    const taken = new Set(ed.variables.map((v) => v.name));
    const name = ['w', 'h', 'd', 'wall', 'gap', 'r'].find((n) => !taken.has(n)) || (() => { let i = 1; while (taken.has('v' + i)) i++; return 'v' + i; })();
    const msg = ed.addVariable({ name, expr: '10', unit: ed.units, kind: 'length' });
    if (msg) { toast(msg, 'warn'); return; }
    this.render();
    // straight into its name, to give it a better one
    const inputs = this.el.querySelectorAll('.var-name');
    const last = inputs[inputs.length - 1];
    if (last) { last.focus(); last.select(); }
  }

  async _remove(v, usedBy) {
    if (usedBy.length) {
      const ok = await confirmDialog(`Delete ${v.name}?`, `${v.name} is used by ${usedBy.join(', ')}. Deleting it keeps their current values; they just stop following it.`, 'Delete', true);
      if (!ok) return;
    }
    this.errors.delete(v.id);
    this.ed.removeVariable(v.id);
    this.ed.highlightVariable(null);
    this.render();
  }
}
