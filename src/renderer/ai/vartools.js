// AI tools for variables: named sizes (`wall = 3`, `w = 40`) and the values linked to them
// (a Size / Pos box, a shape option, the radius for all edges). Same rules as tools.js: design
// units, each edit one undo step, locked shapes refused. A formula naming a variable links the
// field, so changing the variable later changes every linked shape.
import { ToolError, helpers } from './tools.js';
import { kindName } from '../core/shapes.js';
import { dimLabel } from '../core/dimensions.js';

const { nodesFor, focus, out, str, obj, nodeInfo, linksView } = helpers;

/** A variable as the AI sees it: its formula, its value in design units (or a plain number) and who uses it. */
function variableView(ed, v, solved) {
  const val = solved.values.get(v.name);
  const users = ed.variableUsers(v.name);
  const o = { name: v.name, formula: v.expr, kind: v.kind === 'number' ? 'number' : `length (${v.unit})` };
  if (val) o.value = v.kind === 'number' ? Math.round(val.v * 1e6) / 1e6 : out(ed, val.v);
  if (solved.errors.has(v.name)) o.error = solved.errors.get(v.name);
  const used = [...users.links.map((u) => ({ id: u.node.id, name: u.node.name || kindName(u.node), field: u.key.startsWith('edge.') ? 'edge radius' : u.key })), ...users.variables.map((n) => ({ variable: n }))];
  if (used.length) o.used_by = used.slice(0, 40);
  if (used.length > 40) o.more_users = used.length - 40;
  return o;
}

const FIELD = 'What to link: size.x, size.y, size.z (the shape\'s own size), pos.x, pos.y, pos.z (the low corner of its box on the workplane), param.<key> (a shape setting such as param.sides; see list_shape_catalog), dim.<name> (a shape\'s real dimension in mm, e.g. dim.diameter, dim.radius, dim.circumference, dim.height, dim.wall; see its dimensions), or round (the radius for all edges).';
const FORMULA = 'A formula in design units, e.g. "w * 2", "wall + 1", "n", "2 in + 5 mm". A plain number just sets the value and ends any link.';

function checkField(field) {
  if (/^(size|pos)\.[xyz]$/.test(field) || field === 'round' || /^param\.[A-Za-z0-9_]+$/.test(field) || /^dim\.[a-z_]+$/.test(field)) return;
  throw new ToolError(`"${field}" isn't a field that can be linked. ${FIELD}`);
}

export const VARIABLE_TOOLS = [
  {
    name: 'list_variables', kind: 'read',
    description: 'List the design\'s variables (named sizes the user and you can link values to): each one\'s formula, its value in design units (or as a plain number), and the shapes and variables that use it.',
    inputSchema: obj({}),
    run: ({ editor: ed }) => {
      const solved = ed.solveVariables();
      return { units: ed.units, variables: ed.variables.map((v) => variableView(ed, v, solved)) };
    },
  },
  {
    name: 'set_variable', kind: 'edit',
    description: 'Create a variable, or change an existing one\'s formula, kind or name. Everything linked to it follows at once. A formula may use other variables (gap = w / 10) but not loop back to itself. Use kind "number" for counts and ratios (sides, copies), "length" (default) for sizes.',
    inputSchema: obj({
      name: str('The variable\'s name: letters, digits and _, starting with a letter (e.g. w, wall, hole_d). Not a unit or function name.'),
      formula: str('Its formula, e.g. "40", "w / 10", "2 in". Plain numbers are in the design\'s units (or the unit given).'),
      kind: { type: 'string', enum: ['length', 'number'], description: 'length (a size) or number (a count or ratio). Defaults to length for a new variable, unchanged for an existing one.' },
      unit: { type: 'string', enum: ['mm', 'in'], description: 'For a length: the unit its plain numbers are in. Defaults to the design\'s units.' },
      new_name: str('Rename it (every formula using it is rewritten).'),
    }, ['name']),
    summary: (i) => (i.formula ? `${i.name} = ${i.formula}` : i.new_name ? `rename ${i.name} to ${i.new_name}` : `variable ${i.name}`),
    run: ({ editor: ed }, i) => {
      const existing = ed.variables.find((v) => v.name === i.name);
      const patch = {};
      if (i.formula != null) patch.expr = String(i.formula);
      if (i.kind) patch.kind = i.kind;
      if (i.unit) patch.unit = i.unit;
      if (i.new_name) patch.name = i.new_name;
      let msg;
      if (existing) {
        if (!Object.keys(patch).length) throw new ToolError('Give a formula, kind, unit or new_name to change.');
        msg = ed.updateVariable(existing.id, patch);
      } else {
        if (i.formula == null) throw new ToolError(`There's no variable "${i.name}" yet: give a formula to create it.`);
        if (i.new_name) throw new ToolError(`There's no variable "${i.name}" to rename.`);
        msg = ed.addVariable({ name: i.name, expr: patch.expr, kind: i.kind || 'length', unit: i.unit || (ed.units === 'in' ? 'in' : ed.units === 'brick' ? 'brick' : 'mm') });
      }
      if (msg && !/could not follow/.test(msg)) throw new ToolError(msg);
      const solved = ed.solveVariables();
      const v = ed.variables.find((x) => x.name === (i.new_name || i.name));
      const res = variableView(ed, v, solved);
      if (msg) res.warning = msg;
      return res;
    },
  },
  {
    name: 'delete_variable', kind: 'edit',
    description: 'Delete a variable. Values linked to it keep their current value (they just stop following it); variables worked out from it become plain values.',
    inputSchema: obj({ name: str('The variable to delete.') }, ['name']),
    summary: (i) => `delete variable ${i.name}`,
    run: ({ editor: ed }, i) => {
      const v = ed.variables.find((x) => x.name === i.name);
      if (!v) throw new ToolError(`There's no variable "${i.name}". Use list_variables.`);
      const users = ed.variableUsers(v.name);
      ed.removeVariable(v.id);
      return { deleted: i.name, unlinked: users.links.length, frozen_variables: users.variables };
    },
  },
  {
    name: 'link_field', kind: 'edit',
    description: 'Set one value of one shape by a formula. A formula naming a variable links it: the value follows the variable from then on. ' + FIELD,
    inputSchema: obj({ id: str('Shape id.'), field: str(FIELD), formula: str(FORMULA) }, ['id', 'field', 'formula']),
    summary: (i) => `${i.field} = ${i.formula}`,
    run: async ({ editor: ed }, i) => {
      checkField(i.field);
      const [n] = nodesFor(ed, i.id);
      if (i.field.startsWith('param.')) {
        if (n.type !== 'shape') throw new ToolError('Groups have no settings: link the shapes inside, or a size.');
        if (!ed.paramDef(n, i.field.slice(6))) throw new ToolError(`A ${kindName(n)} has no number setting "${i.field.slice(6)}". Use get_node to see its settings.`);
      }
      if (i.field === 'round' && n.type !== 'shape' && n.type !== 'group') throw new ToolError('That has no edges to round.');
      if (i.field.startsWith('dim.') && (n.type !== 'shape' || !dimLabel(n.kind, i.field.slice(4)))) throw new ToolError(`A ${kindName(n)} has no dimension "${i.field.slice(4)}". Use get_node to see its dimensions.`);
      focus(ed, [n]);
      const msg = await ed.setField(i.field, i.formula);
      if (msg) throw new ToolError(msg);
      const info = nodeInfo(ed, n, { detail: true });
      return info;
    },
  },
  {
    name: 'unlink_field', kind: 'edit',
    description: 'Stop a shape\'s value following its formula. The value stays as it is now.',
    inputSchema: obj({ id: str('Shape id.'), field: str(FIELD) }, ['id', 'field']),
    summary: (i) => `unlink ${i.field}`,
    run: ({ editor: ed }, i) => {
      checkField(i.field);
      const [n] = nodesFor(ed, i.id);
      if (!n.links || !n.links[i.field]) throw new ToolError(`${i.field} of that shape isn't linked.${n.links ? ` Its links: ${Object.keys(n.links).join(', ')}.` : ''}`);
      const links = { ...n.links }; delete links[i.field];
      if (Object.keys(links).length) n.links = links; else delete n.links;
      ed.commit();
      ed.emit('selection');
      return { id: n.id, links: linksView(n) || {} };
    },
  },
];

