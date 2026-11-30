// Variables for the MCP server: named sizes (`wall = 3`, `w = 40`) and the values linked to them
// (an object's size or position, a shape parameter such as sides, the radius for all edges). The
// same commands as the Variables card and the inspector, so loops, ranges and locked objects are
// refused the same way. Values are in mm, like every MCP tool; a variable's own formula has plain
// numbers in its unit (shown), and formulas given here have plain numbers in mm.
import { ToolError } from './errors.js';
import { linksOf } from '../core/variables.js';
import { kindName } from '../core/shapes.js';
import { dimLabel } from '../core/dimensions.js';

const r4 = (v) => Math.round(v * 1e4) / 1e4;
const obj = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const FIELD = 'size.x, size.y, size.z (the object\'s own size, whichever way it is turned), pos.x, pos.y, pos.z (the corner of its box nearest the origin), param.<name> (a shape parameter, e.g. param.sides; see list_shape_kinds), dim.<name> (a shape\'s real dimension in mm, e.g. dim.diameter, dim.radius, dim.circumference, dim.height, dim.wall; see its dimensions), or round (the radius for all edges)';
const isField = (f) => /^(size|pos)\.[xyz]$/.test(f) || f === 'round' || /^param\.[A-Za-z0-9_]+$/.test(f) || /^dim\.[a-z_]+$/.test(f);

/** An object's links: { 'size.x': 'w * 2', 'param.sides': 'n', 'edge radius': 'r' } (undefined when none). */
export function linksOut(n) {
  const list = linksOf(n);
  if (!list.length) return undefined;
  const out = {};
  for (const { key, link } of list) out[key.startsWith('edge.') ? 'edge radius' : key] = link.f;
  return out;
}

/** The design's variables, as list_variables and get_design give them. */
export function variablesOut(ed) {
  const { values, errors } = ed.solveVariables();
  return ed.variables.map((v) => {
    const val = values.get(v.name);
    const o = { name: v.name, formula: v.expr, kind: v.kind === 'number' ? 'number' : 'length', ...(v.kind === 'number' ? {} : { formula_unit: v.unit }) };
    if (val) o[v.kind === 'number' ? 'value' : 'value_mm'] = r4(val.v);
    if (errors.has(v.name)) o.error = errors.get(v.name);
    const users = ed.variableUsers(v.name);
    const used = [...users.links.map((u) => ({ id: u.node.id, name: u.node.name || kindName(u.node), field: u.key.startsWith('edge.') ? 'edge radius' : u.key })), ...users.variables.map((x) => ({ variable: x }))];
    if (used.length) o.used_by = used.slice(0, 40);
    return o;
  });
}

function objectOf(ed, id, { edit = true } = {}) {
  const n = typeof id === 'string' && ed.node(id);
  if (!n) throw new ToolError('not_found', `No object with id ${JSON.stringify(id)}. Call get_design for the ids.`);
  if (edit && n.locked) throw new ToolError('locked', `"${n.name || kindName(n)}" (${n.id}) is locked. Ask the person to unlock it.`);
  return n;
}

/** Run fn with only `node` selected (the editor's commands act on the selection), then put the person's selection back. */
async function withSelected(ed, node, fn) {
  const before = [...ed.selection];
  ed.select([node.id]);
  try { return await fn(); } finally {
    const live = before.filter((id) => ed.node(id));
    ed.select(live);
  }
}

export function variableTools() {
  return [
    {
      name: 'list_variables', title: 'List variables', readOnly: true,
      description: 'The design\'s variables (named sizes that objects can follow): each one\'s formula, its value (mm for a length, or a plain number), any error, and the objects and variables that use it.',
      inputSchema: obj({}),
      run: (_a, { editor }) => ({ data: { variables: variablesOut(editor) } }),
    },
    {
      name: 'set_variable', title: 'Set a variable',
      description: 'Create a variable, or change an existing one\'s formula, kind, unit or name. Everything linked to it follows at once. A formula may use other variables (gap = w / 10) but must not loop back to itself. kind "length" (the default) for sizes, "number" for counts and ratios.',
      inputSchema: obj({
        name: { type: 'string', description: 'The variable: letters, digits and _, starting with a letter (e.g. w, wall, hole_d). Not a unit or function name.' },
        formula: { type: 'string', description: 'Its formula, e.g. "40", "w / 10", "2 in". Plain numbers are in its unit.' },
        kind: { type: 'string', enum: ['length', 'number'] },
        unit: { type: 'string', enum: ['mm', 'in'], description: 'For a length: the unit of its plain numbers. Default mm for a new variable.' },
        new_name: { type: 'string', description: 'Rename it: every formula using it is rewritten.' },
      }, ['name']),
      run: (a, { editor: ed }) => {
        const existing = ed.variables.find((v) => v.name === a.name);
        let msg;
        if (existing) {
          const patch = {};
          if (a.formula != null) patch.expr = a.formula;
          if (a.kind) patch.kind = a.kind;
          if (a.unit) patch.unit = a.unit;
          if (a.new_name) patch.name = a.new_name;
          if (!Object.keys(patch).length) throw new ToolError('invalid_args', 'Give a formula, kind, unit or new_name to change.');
          msg = ed.updateVariable(existing.id, patch);
        } else {
          if (a.formula == null) throw new ToolError('not_found', `There's no variable "${a.name}" yet: give a formula to create it.`);
          if (a.new_name) throw new ToolError('not_found', `There's no variable "${a.name}" to rename.`);
          msg = ed.addVariable({ name: a.name, expr: a.formula, kind: a.kind || 'length', unit: a.unit || 'mm' });
        }
        if (msg && !/could not follow/.test(msg)) throw new ToolError('invalid_args', msg);
        const v = variablesOut(ed).find((x) => x.name === (a.new_name || a.name));
        return { text: `${v.name} = ${v.formula}${msg ? ` (${msg})` : ''}`, data: v };
      },
    },
    {
      name: 'delete_variable', title: 'Delete a variable', destructive: true,
      description: 'Delete a variable. Values linked to it keep their current value (they stop following it); variables worked out from it become plain values.',
      inputSchema: obj({ name: { type: 'string' } }, ['name']),
      run: (a, { editor: ed }) => {
        const v = ed.variables.find((x) => x.name === a.name);
        if (!v) throw new ToolError('not_found', `There's no variable "${a.name}". Call list_variables.`);
        const users = ed.variableUsers(v.name);
        ed.removeVariable(v.id);
        return { text: `Deleted ${a.name}.`, data: { deleted: a.name, unlinked: users.links.length, frozen_variables: users.variables } };
      },
    },
    {
      name: 'link_value', title: 'Set a value by a formula',
      description: `Set one value of one object by a formula. A formula naming a variable links it: the value follows the variable from then on. A plain number just sets it and ends any link. Fields: ${FIELD}.`,
      inputSchema: obj({
        id: { type: 'string', description: 'Object id, from get_design' },
        field: { type: 'string', description: FIELD },
        formula: { type: 'string', description: 'e.g. "w * 2", "wall + 1", "n". Plain numbers are mm.' },
      }, ['id', 'field', 'formula']),
      run: async (a, { editor: ed }) => {
        if (!isField(a.field)) throw new ToolError('invalid_args', `"${a.field}" isn't a field that can be linked. Fields: ${FIELD}.`);
        const n = objectOf(ed, a.id);
        if (a.field.startsWith('param.')) {
          if (n.type !== 'shape') throw new ToolError('invalid_args', 'A group has no shape parameters: link the shapes inside, or a size.');
          if (!ed.paramDef(n, a.field.slice(6))) throw new ToolError('invalid_args', `A ${kindName(n)} has no number parameter "${a.field.slice(6)}". Call get_object to see its parameters.`);
        }
        if (a.field.startsWith('dim.') && (n.type !== 'shape' || !dimLabel(n.kind, a.field.slice(4)))) throw new ToolError('invalid_args', `A ${kindName(n)} has no dimension "${a.field.slice(4)}". Call get_object to see its dimensions.`);
        const msg = await withSelected(ed, n, () => ed.setField(a.field, a.formula, { unit: 'mm' }));
        if (msg) throw new ToolError(/below|above|more than/.test(msg) ? 'out_of_range' : 'invalid_args', msg);
        return { text: `${a.field} = ${a.formula}`, data: { id: n.id, links: linksOut(n) || {} } };
      },
    },
    {
      name: 'unlink_value', title: 'Stop a value following its formula',
      description: 'Stop one of an object\'s values following its formula. The value stays as it is now.',
      inputSchema: obj({ id: { type: 'string' }, field: { type: 'string', description: FIELD } }, ['id', 'field']),
      run: (a, { editor: ed }) => {
        const n = objectOf(ed, a.id);
        if (!n.links || !n.links[a.field]) throw new ToolError('not_found', `${a.field} of that object isn't linked.${n.links ? ` Its links: ${Object.keys(n.links).join(', ')}.` : ''}`);
        const links = { ...n.links }; delete links[a.field];
        if (Object.keys(links).length) n.links = links; else delete n.links;
        ed.commit(); ed.emit('selection');
        return { text: `Unlinked ${a.field}.`, data: { id: n.id, links: linksOut(n) || {} } };
      },
    },
  ];
}
