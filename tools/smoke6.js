// Tools + dialogs review: node tools/run.js --smoke=tools/smoke6.js --shots=<folder>
const app = window.dabble, ed = app.editor, vp = app.viewport;
const lib = window.dabbleLib;
const { CATALOG, nodeFromCatalog } = lib.shapes;
const dir = window.__shotDir;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = async (name) => { vp.renderNow(); await wait(250); await window.dabbleNative.smokeShot(dir + '/' + name + '.png'); };
const add = (id, x, y) => { const n = nodeFromCatalog(CATALOG.find((c) => c.id === id)); ed.placeAt(n, x, y); ed.addNode(n); return n; };
const out = {}; const fails = [];
const check = (name, cond, info) => { if (!cond) fails.push(name + (info !== undefined ? ' -> ' + JSON.stringify(info) : '')); };
const V3 = vp.target.constructor;
const rect = () => vp.canvas.getBoundingClientRect();
const scr = (x, y, z) => { const p = vp.project(new V3(x, y, z), {}); const r = rect(); return { clientX: r.left + p.x, clientY: r.top + p.y }; };
const fire = (el, type, pt, extra = {}) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 9, button: 0, buttons: 1, ...pt, ...extra }));
const key = (k, mods = {}) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...mods }));

// workplane tool on the slanted face of a wedge, then place a cylinder on it
const wedge = add('wedge', 0, 0);
ed.select([wedge.id]); ed.setSize('x', 60); ed.setSize('y', 40); ed.setSize('z', 30);
ed.clearSelection(); vp.renderNow();
key('w'); check('tool-workplane', ed.tool === 'workplane', ed.tool);
const b = ed.bounds([wedge]);
const mid = scr((b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, 15);
fire(vp.canvas, 'pointerdown', mid); fire(vp.canvas, 'pointerup', mid);
check('frame-set', ed.hasFrame, ed.hasFrame);
const up = new V3(0, 0, 1).transformDirection(ed.frame); out.frameUp = up.toArray().map((v) => +v.toFixed(2));
check('frame-tilted', up.x > 0.3 && up.z > 0.5, out.frameUp);
const cyl = add('cylinder', 0, 0);
ed.select([cyl.id]); ed.setSize('x', 8); ed.setSize('y', 8);
await shot('k-workplane');
key('Escape'); key('Escape');
ed.setFrame(null); app._updateBanner();

// cruise: drag a sphere onto the top of a box
const base = add('box', -70, 40); const ball = add('sphere', -70, -40);
ed.select([ball.id]); ed.setSize('x', 12, true);
ed.clearSelection(); key('c'); check('cruise-on', ed.cruise);
vp.renderNow();
const s0 = scr(-70, -40, 6), s1 = scr(-70, 40, 20);
fire(vp.canvas, 'pointerdown', s0); fire(vp.canvas, 'pointermove', scr(-70, 0, 6)); fire(vp.canvas, 'pointermove', s1); fire(vp.canvas, 'pointerup', s1);
const bbBall = ed.bounds([ball]); out.cruiseZ = +bbBall.min.z.toFixed(2); check('cruise', Math.abs(bbBall.min.z - 20) < 0.5, out.cruiseZ);
key('c');

// click-to-place through the shape panel + keyboard commands. Nothing selected first, so no
// inspector covers the spot clicked (a small window, e.g. Windows CI at 1008 x 681, has little room)
ed.select([]); await wait(30);
const tile = [...document.querySelectorAll('.shape-tile')].find((t) => t.textContent === 'Pyramid');
fire(tile, 'pointerdown', { clientX: 10, clientY: 10 }); window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: 10, clientY: 10 }));
check('placing', !!ed.placing && ed.tool === 'place', ed.tool);
const target = scr(60, -60, 0);
// what is under the click (reported if placing goes wrong: something over the view takes the click)
const under = () => { const el = document.elementFromPoint(target.clientX, target.clientY); const ir = app.inspectorEl.getBoundingClientRect(); return { at: [Math.round(target.clientX), Math.round(target.clientY)], hit: el ? `${el.tagName}.${el.className}` : null, path: el ? [...(function* p(e) { while (e && e !== document.body) { yield e.className || e.tagName; e = e.parentElement; } })(el)].slice(0, 4) : null, inspector: [Math.round(ir.left), Math.round(ir.top), Math.round(ir.right), Math.round(ir.bottom)], win: [innerWidth, innerHeight], dpr: devicePixelRatio }; };
const underBefore = under();
window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, ...target }));
vp.canvas.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, ...target }));
const pyr = ed.selectedNodes()[0]; const pb = pyr ? ed.bounds([pyr]) : null;
check('click-place', pyr && pyr.kind === 'pyramid' && Math.abs((pb.min.x + pb.max.x) / 2 - 60) <= 1 && Math.abs((pb.min.y + pb.max.y) / 2 + 60) <= 1, { min: pb && [pb.min.x, pb.min.y], under: underBefore });
key('ArrowRight'); key('ArrowUp', { shiftKey: true }); key('ArrowUp', { ctrlKey: true });
const pb2 = ed.bounds([pyr]); check('arrow-keys', Math.abs(pb2.min.x - pb.min.x - 1) < 1e-6 && Math.abs(pb2.min.y - pb.min.y - 10) < 1e-6 && Math.abs(pb2.min.z - 1) < 1e-6, [pb2.min.x - pb.min.x, pb2.min.y - pb.min.y, pb2.min.z]);
// arrows follow the view: turned 180 degrees, Right moves -X and Up moves -Y (away from the viewer)
{
  const turn = (theta, phi = 60 * Math.PI / 180) => { vp._anim = null; vp.theta = theta; vp.phi = phi; vp._updateCamera(); };
  const home = [vp.theta, vp.phi];
  const at = () => { const b = ed.bounds([pyr]); return [b.min.x, b.min.y]; };
  const moved = (keyName) => { const a = at(); key(keyName); const b = at(); return [+(b[0] - a[0]).toFixed(6), +(b[1] - a[1]).toFixed(6)]; };
  check('arrows-home', JSON.stringify([moved('ArrowRight'), moved('ArrowUp')]) === '[[1,0],[0,1]]', [moved('ArrowLeft'), moved('ArrowDown')]);
  turn(home[0] + Math.PI);
  const r180 = [moved('ArrowRight'), moved('ArrowUp'), moved('ArrowLeft'), moved('ArrowDown')];
  check('arrows-turned-180', JSON.stringify(r180) === '[[-1,0],[0,-1],[1,0],[0,1]]', r180);
  turn(0);   // looking from the +X side towards -X: right on screen is +Y, away is -X
  const r90 = [moved('ArrowRight'), moved('ArrowUp')];
  check('arrows-from-the-side', JSON.stringify(r90) === '[[0,1],[-1,0]]', r90);
  turn(-Math.PI / 2, 0.0006);   // straight down, the usual top view: as at home
  const top = [moved('ArrowRight'), moved('ArrowUp')];
  check('arrows-top-view', JSON.stringify(top) === '[[1,0],[0,1]]', top);
  turn(home[0], home[1]);
}
// sizes, Tinkercad style: none until a resize handle is hovered, then only the ones it changes, with arrows
{
  const g = app.gizmo;
  const vis = () => ['x', 'y', 'z'].filter((k) => g.labels[k].el.style.display !== 'none').join('');
  const enter = (el) => { el.dispatchEvent(new PointerEvent('pointerenter')); g.layout(); };
  const leave = (el) => { el.dispatchEvent(new PointerEvent('pointerleave')); };
  app.patchSettings({ showDims: 'hover' }); g.refresh();
  check('dims-hidden', vis() === '' && !g.dimLines.visible, vis());
  const corner = document.querySelector('.gz-corner:not(.gz-top)'), topH = document.querySelector('.gz-top');
  const edges = [...document.querySelectorAll('.gz-edge')];
  enter(corner);
  const segs = g.dimLines.geometry.getAttribute('position').count / 2;
  check('dims-corner', vis() === 'xy' && g.dimLines.visible && segs === 14, [vis(), segs]);   // 2 sizes x (2 extension lines + the line + 2 arrowheads of 2 strokes)
  leave(corner); enter(topH); check('dims-top', vis() === 'z', vis());
  leave(topH); enter(edges[0]); check('dims-edge', vis() === 'x', vis());
  // moving onto the size keeps it, so it can be clicked; then it goes after a moment
  leave(edges[0]); enter(g.labels.x.el); await wait(800); check('dims-label-stays', vis() === 'x', vis());
  leave(g.labels.x.el); await wait(800); g.layout(); check('dims-gone', vis() === '' && !g.dimLines.visible, vis());
  // typing a size shows that one; Tab moves to the next
  g._editLabel('x'); g.layout(); check('dims-editing', vis() === 'x', vis());
  document.querySelector('.gz-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await wait(20); g.layout();
  app.patchSettings({ showDims: 'always' }); g.layout(); check('dims-always', vis() === 'xyz' && g.dimLines.visible, vis());
  app.patchSettings({ showDims: 'off' }); enter(corner); check('dims-off', vis() === '' && !g.dimLines.visible, vis()); leave(corner);
  app.patchSettings({ showDims: true }); g.hoverAxes = null; g.layout(); check('dims-old-setting', vis() === '', vis());   // an old "on" means On hover
  app.patchSettings({ showDims: 'hover' }); g.hoverAxes = null; g.layout();
}
key('d'); check('key-drop', Math.abs(ed.bounds([pyr]).min.z) < 1e-9);
key('h'); check('key-hole', pyr.hole === true); key('s'); check('key-solid', pyr.hole === false);
key('t'); check('key-transparent', pyr.transparent === true); key('t');
key('l', { ctrlKey: true }); check('key-lock', pyr.locked === true); key('Delete'); check('locked-not-deleted', !!ed.node(pyr.id)); key('l', { ctrlKey: true });
key('c', { ctrlKey: true }); key('v', { ctrlKey: true }); check('copy-paste', ed.doc.nodes.filter((n) => n.kind === 'pyramid').length === 2);
key('z', { ctrlKey: true }); check('key-undo', ed.doc.nodes.filter((n) => n.kind === 'pyramid').length === 1);
key('a', { ctrlKey: true }); check('select-all', ed.selection.size === ed.doc.nodes.length);
key('h', { ctrlKey: true }); check('hide', ed.doc.nodes.every((n) => n.hidden)); key('h', { ctrlKey: true, shiftKey: true }); check('show-all', ed.doc.nodes.every((n) => !n.hidden));

// notes + ruler
ed.addNote(new V3(-70, 40, 20), 'Ball sits on the box');
ed.select([base.id]); key('r'); const rp = scr(-95, 20, 0); fire(vp.canvas, 'pointerdown', rp); fire(vp.canvas, 'pointerup', rp);
check('ruler', !!ed.ruler, ed.ruler);
await shot('l-notes-ruler');

// dialogs
document.querySelector('.btn[title="Settings"]').click(); await wait(500); await shot('m-settings');
out.gpuBox = (document.querySelector('.gpu-box') || {}).textContent; key('Escape');
await wait(100);
document.querySelector('.btn[title^="Download"]').click(); await wait(200); await shot('n-export'); document.querySelector('.modal-head .btn').click();
document.querySelector('.btn[title^="Workplane size"]').click(); await wait(200); await shot('o-grid'); document.querySelector('.modal-head .btn').click();
document.querySelector('.btn[title^="Help: shortcuts"]').click(); await wait(200); await shot('p-shortcuts'); document.querySelector('.modal-head .btn').click();
ed.select([base.id, ball.id]); document.querySelector('.btn[title^="Size, volume"]').click(); await wait(200); await shot('q-stats'); document.querySelector('.modal-head .btn').click();

// scribble: draw two strokes, finish, expect a new extrusion
const before = ed.doc.nodes.length;
const p = app.openScribble(null); await wait(200);
const cv = document.querySelector('.scribble-canvas'); const cr = cv.getBoundingClientRect();
const at = (x, y) => ({ clientX: cr.left + x, clientY: cr.top + y });
fire(cv, 'pointerdown', at(120, 120)); for (let i = 0; i <= 40; i++) fire(cv, 'pointermove', at(120 + i * 10, 120 + 60 * Math.sin(i / 4))); fire(cv, 'pointerup', at(520, 120));
fire(cv, 'pointerdown', at(200, 300)); for (let i = 0; i <= 40; i++) fire(cv, 'pointermove', at(320 + 110 * Math.cos(i / 40 * 6.283), 310 + 70 * Math.sin(i / 40 * 6.283))); fire(cv, 'pointerup', at(430, 310));
await shot('r-scribble');
[...document.querySelectorAll('.modal .btn')].find((x) => x.textContent === 'Done').click(); await p; await wait(100);
check('scribble', ed.doc.nodes.length === before + 1 && ed.selectedNodes()[0].kind === 'extrusion', ed.doc.nodes.length - before);
const sb = ed.bounds(ed.selectedNodes()); out.scribbleSize = [sb.max.x - sb.min.x, sb.max.y - sb.min.y, sb.max.z - sb.min.z].map((v) => +v.toFixed(1));
ed.clearSelection(); vp.home(); await wait(500);
await shot('s-final');
// update dialog: reachable from Settings, and it fails politely when no check is possible
{
  document.querySelector('.btn[title="Settings"]').click(); await wait(250);
  const ub = [...document.querySelectorAll('.modal button')].find((b) => b.textContent === 'Check for updates');
  check('update-button', !!ub);
  ub.click(); await wait(400);
  const um = document.querySelector('.modal');
  out.updateText = um.querySelector('.update-status').textContent;
  check('update-dialog', um.getAttribute('aria-label') === 'Updates' && out.updateText === 'Could not check for updates' && [...um.querySelectorAll('button')].some((b) => b.textContent === 'Try again'), out.updateText);
  um.querySelector('.modal-head .btn').click(); await wait(60);
}
// the context strip (ElectroCAD's convention): selection actions float over the view, not on the toolbar
{
  const strip = () => app.viewEl.querySelector('.context-strip');
  const stripBtn = (title) => [...strip().querySelectorAll('button')].find((b) => (b.title || '').startsWith(title));
  ed.selection.clear(); ed.emit('selection'); await wait(30);
  check('strip-hidden-empty', strip().hidden === true);
  check('toolbar-no-selection-actions', !document.querySelector('.toolbar .btn[title^="Delete"]') && !document.querySelector('.toolbar .btn[title^="Group"]'));
  const a = add('box', -40, 40), b = add('box', -10, 40);
  ed.selection.clear(); ed.selection.add(a.id); ed.selection.add(b.id); ed.emit('selection'); await wait(30);
  check('strip-shown', strip().hidden === false && strip().textContent.includes('2 shapes'), strip().textContent);
  const count = ed.doc.nodes.length;
  stripBtn('Group:').click(); await wait(400);
  check('strip-group', ed.doc.nodes.length === count - 1 && ed.selectedNodes()[0]?.type === 'group', ed.doc.nodes.length);
  check('strip-ungroup-offered', !!stripBtn('Ungroup'));
  const props = strip().querySelector('.strip-props');
  props.click(); await wait(30);
  check('strip-props-hide', app.inspectorEl.style.display === 'none' && !strip().querySelector('.strip-props').classList.contains('active'));
  strip().querySelector('.strip-props').click(); await wait(30);
  check('strip-props-show', app.inspectorEl.style.display === '' && strip().querySelector('.strip-props').classList.contains('active'));
  stripBtn('Delete').click(); await wait(300);
  check('strip-delete', ed.doc.nodes.length === count - 2 && strip().hidden === true, ed.doc.nodes.length);
}
// variables: named sizes, Size / Pos boxes linked to formulas (typed in the real boxes and the card)
{
  ed.selection.clear(); ed.emit('selection');
  const box = add('box', 60, -60);
  ed.select([box.id]); await wait(60);
  const vsize = () => { const b = ed.bounds([ed.node(box.id)]); return [b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z].map((v) => +v.toFixed(3)); };
  const insp = () => app.inspectorEl;
  // open Position & size, then find the Size and Pos rows
  const sec = [...insp().querySelectorAll('details.insp-section')].find((d) => d.querySelector('summary').textContent === 'Position & size');
  if (sec && !sec.open) { sec.open = true; await wait(30); }
  const row = (label) => [...insp().querySelectorAll('.xyz')].find((r) => r.firstChild && r.firstChild.textContent === label);
  const typeIn = async (input, text) => { input.focus(); input.value = text; input.dispatchEvent(new Event('change')); input.blur(); await wait(80); };
  // the card: toolbar button, add a variable, rename it, give it a formula
  app.btn.variables.click(); await wait(60);
  check('var-card-open', !app.varCard.el.hidden && app.btn.variables.classList.contains('active'));
  [...app.varCard.el.querySelectorAll('button')].find((b) => b.textContent.includes('New variable')).click(); await wait(60);
  let names = [...app.varCard.el.querySelectorAll('.var-name')];
  await typeIn(names[names.length - 1], 'len');
  let exprs = [...app.varCard.el.querySelectorAll('.var-expr')];
  await typeIn(exprs[exprs.length - 1], '35');
  check('var-made', ed.variables.some((v) => v.name === 'len' && v.expr === '35'), ed.variables);
  // link the box's Size X by typing a formula in the box
  ed.select([box.id]); await wait(60);
  await typeIn(row('Size').querySelector('.ax-x'), 'len + 5');
  check('var-linked', ed.node(box.id).links && ed.node(box.id).links['size.x'].f === 'len + 5' && vsize()[0] === 40, [ed.node(box.id).links, vsize()]);
  check('var-box-marked', row('Size').querySelector('.ax-x').classList.contains('linked'));
  // change the variable in the card: the box follows, as one undo step
  exprs = [...app.varCard.el.querySelectorAll('.var-expr')];
  const lenIn = exprs.find((i) => i.value === '35');
  await typeIn(lenIn, '55');
  check('var-follows', vsize()[0] === 60, vsize());
  ed.undo(); await wait(30);
  check('var-undo', vsize()[0] === 40 && ed.variables.find((v) => v.name === 'len').expr === '35', [vsize(), ed.variables]);
  ed.redo(); await wait(30);
  // a refused formula: the card says why and nothing changes
  exprs = [...app.varCard.el.querySelectorAll('.var-expr')];
  await typeIn(exprs.find((i) => i.value === '55'), 'len * 2');
  check('var-refused', !!app.varCard.el.querySelector('.var-error') && ed.variables.find((v) => v.name === 'len').expr === '55', app.varCard.el.textContent);
  // a plain number typed in the box ends the link
  ed.select([box.id]); await wait(60);
  await typeIn(row('Size').querySelector('.ax-x'), '25');
  check('var-unlinked', !(ed.node(box.id).links && ed.node(box.id).links['size.x']) && vsize()[0] === 25, [ed.node(box.id).links, vsize()]);
  // dragging (here: a nudge) a linked position ends that link, with a toast
  await typeIn(row('Pos').querySelector('.ax-z'), 'len / 11');
  check('var-pos', Math.abs(ed.bounds([ed.node(box.id)]).min.z - 5) < 1e-6, ed.bounds([ed.node(box.id)]).min.z);
  ed.nudge(0, 0, 2); await wait(30);
  check('var-pos-broken', !(ed.node(box.id).links && ed.node(box.id).links['pos.z']) && [...document.querySelectorAll('.toast')].some((t) => /no longer linked to len \/ 11/.test(t.textContent)));
  await shot('v-variables');
  // save and open again: variables and links come back
  await typeIn(row('Size').querySelector('.ax-y'), 'len / 2');
  const saved = lib.doc.serializeDoc(ed.doc);
  ed.load(lib.doc.deserializeDoc(saved)); await wait(60);
  const re = ed.doc.nodes.find((n) => n.links && n.links['size.y']);
  check('var-reload', ed.variables.some((v) => v.name === 'len' && v.expr === '55') && re && re.links['size.y'].f === 'len / 2', ed.variables);
  // a file whose variables were lost (an older version saved it): the link ends, the size stays
  const raw = JSON.parse(saved); delete raw.variables;
  ed.load(lib.doc.deserializeDoc(JSON.stringify(raw))); await wait(60);
  const lost = ed.doc.nodes.find((n) => n.id === re.id);
  const lb = ed.bounds([lost]);
  check('var-lost', !lost.links && Math.abs((lb.max.y - lb.min.y) - 27.5) < 1e-6 && [...document.querySelectorAll('.toast')].some((t) => /no variable len/.test(t.textContent)), [lost.links, lb.max.y - lb.min.y]);
  ed.load(lib.doc.newDoc());
  app.varCard.toggle(false);
}
// variables, part 2: shape options, edge radii, the size boxes on the handles, Pattern
{
  ed.load(lib.doc.newDoc()); await wait(60);
  const cyl = add('cylinder', 0, 0), box = add('box', 60, 0);
  ed.addVariable({ name: 'n', expr: '6', kind: 'number' }); ed.addVariable({ name: 'r', expr: '2' }); ed.addVariable({ name: 'w', expr: '33' });
  const nId = () => ed.variables.find((v) => v.name === 'n').id, rId = () => ed.variables.find((v) => v.name === 'r').id;
  const typeIn = async (input, text) => { input.focus(); input.value = text; input.dispatchEvent(new Event('change')); input.blur(); await wait(150); };
  // Sides: the number by the slider takes a formula
  ed.select([cyl.id]); await wait(80);
  const sidesBox = [...app.inspectorEl.querySelectorAll('.param')].find((p) => p.querySelector('label').textContent === 'Sides').querySelector('.formula-box');
  await typeIn(sidesBox, 'n * 2');
  check('v2-param-link', ed.node(cyl.id).params.sides === 12 && ed.node(cyl.id).links['param.sides'].f === 'n * 2', ed.node(cyl.id).params);
  ed.updateVariable(nId(), { expr: '8' });
  check('v2-param-follows', ed.node(cyl.id).params.sides === 16, ed.node(cyl.id).params.sides);
  ed.updateVariable(nId(), { expr: '100' });   // 200 sides is past the slider's end: refused, kept at 16
  check('v2-param-range', ed.node(cyl.id).params.sides === 16 && (ed.linkProblems || []).some((p) => /above 96/.test(p.message)), ed.linkProblems);
  ed.updateVariable(nId(), { expr: '5' });
  ed.setParam('sides', 30, true);          // the slider
  check('v2-param-slider-unlinks', !(ed.node(cyl.id).links || {})['param.sides'] && [...document.querySelectorAll('.toast')].some((t) => /Sides is no longer linked/.test(t.textContent)));
  // the radius for all edges
  ed.select([box.id]); await wait(80);
  check('v2-round', (await ed.setField('round', 'r / 2')) === '' && ed.node(box.id).round === 1);
  ed.updateVariable(rId(), { expr: '3' });
  check('v2-round-follows', ed.node(box.id).round === 1.5, ed.node(box.id).round);
  // edges rounded with the Edges tool: each keeps its link
  ed.enterEdgeMode(); await wait(100);
  ed.edgeMode.picked.clear(); ed.edgeMode.picked.add(0); ed.edgeMode.picked.add(1);
  await ed.setEdgeField('r');
  const er = () => (ed.node(box.id).edgeRounds || []);
  check('v2-edge-link', er().length === 2 && er().every((e) => e.r === 3 && e.link && e.link.f === 'r') && ed.pickedEdgeLink(), er());
  ed.updateVariable(rId(), { expr: '1.5' });
  check('v2-edge-follows', er().every((e) => e.r === 1.5), er().map((e) => e.r));
  ed.updateVariable(rId(), { name: 'rad' });
  check('v2-edge-rename', er().every((e) => e.link.f === 'rad') && ed.node(box.id).links.round.f === 'rad / 2');
  const back = lib.doc.deserializeDoc(lib.doc.serializeDoc(ed.doc));
  check('v2-edge-saved', back.nodes.find((x) => x.id === box.id).edgeRounds.every((e) => e.link && e.link.f === 'rad'));
  ed.exitEdgeMode(); await wait(50);
  // the size box on a handle: a formula links it, and the box is marked
  ed.select([box.id]); await wait(120);
  app.gizmo._editLabel('y'); await wait(50);
  const gi = document.querySelector('.gz-input'); gi.value = 'w + 2'; gi.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await wait(300);
  const bb = ed.bounds([ed.node(box.id)]);
  check('v2-handle-box', ed.node(box.id).links['size.y'] && Math.abs((bb.max.y - bb.min.y) - 35) < 1e-6 && document.querySelector('.gz-label-y').classList.contains('linked'), [ed.node(box.id).links, bb.max.y - bb.min.y]);
  // Pattern: formulas worked out once
  ed.select([cyl.id]); const before = ed.doc.nodes.length;
  lib.dialogs.patternDialog(app); await wait(100);
  const pm = document.querySelector('.modal'), pins = pm.querySelectorAll('input.input');
  pins[0].value = 'n - 2'; pins[1].value = 'w + 2';
  [...pm.querySelectorAll('button')].find((x) => x.textContent === 'Create pattern').click(); await wait(300);
  check('v2-pattern', ed.doc.nodes.length - before === 2, ed.doc.nodes.length - before);
  await shot('v2-variables');
  ed.load(lib.doc.newDoc());
}
// density (Settings → Appearance): less space around things, text the same size
{
  const tb = () => document.querySelector('#app > .toolbar').getBoundingClientRect().height;
  const font = () => getComputedStyle(app.btn.cruise.querySelector('.btn-label') || app.btn.cruise).fontSize;
  const h0 = tb(), f0 = font();
  check('density-default', !document.documentElement.dataset.density && getComputedStyle(document.documentElement).getPropertyValue('--d').trim() === '1');
  document.querySelector('.btn[title="Settings"]').click(); await wait(400);
  const seg = document.querySelector('.modal .segmented[aria-label="Density"]');
  check('density-control', !!seg && seg.children.length === 3 && seg.querySelector('.active').dataset.density === 'comfortable');
  seg.querySelector('[data-density="dense"]').click(); await wait(80);
  const h1 = tb();
  check('density-dense', document.documentElement.dataset.density === 'dense' && app.settings.density === 'dense' && h1 < h0 - 4 && font() === f0, [h0, h1, f0, font()]);
  seg.querySelector('[data-density="compact"]').click(); await wait(80);
  const h2 = tb();
  check('density-compact', document.documentElement.dataset.density === 'compact' && h2 < h0 && h2 > h1, [h0, h2, h1]);
  seg.querySelector('[data-density="comfortable"]').click(); await wait(80);
  check('density-back', !document.documentElement.dataset.density && app.settings.density === 'comfortable' && Math.abs(tb() - h0) < 0.5);
  document.querySelector('.modal-head .btn').click(); await wait(60);
}
// the Properties card stays inside the view: put at the far right, then the view narrows
{
  ed.load(lib.doc.newDoc()); await wait(60);
  const s = add('sphere', 0, 0); ed.select([s.id]); await wait(120);
  const card = app.inspectorEl, head = card.querySelector('.insp-head');
  const r0 = card.getBoundingClientRect(), hr = head.getBoundingClientRect();
  const drag = (toX, toY) => {
    const at = { clientX: hr.left + 30, clientY: hr.top + 10 };
    head.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 9, button: 0, buttons: 1, ...at }));
    card.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 9, buttons: 1, clientX: toX, clientY: toY }));
    card.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 9, clientX: toX, clientY: toY }));
  };
  drag(hr.left + 30 + 5000, hr.top + 10);   // as far right as it goes
  await wait(60);
  const inView = () => { const c = card.getBoundingClientRect(), v = card.parentElement.getBoundingClientRect(); return c.right <= v.right + 1 && c.left >= v.left - 1 && c.width > 100; };
  const right1 = card.getBoundingClientRect().right;
  check('card-far-right', inView(), [card.getBoundingClientRect().right, card.parentElement.getBoundingClientRect().right]);
  // the test window is hidden, so it draws no frames and size watchers don't run: a window
  // resize event stands in for them (both place the card again)
  const relayout = async () => { window.dispatchEvent(new Event('resize')); await wait(100); };
  app.toggleOutliner(); await wait(150); await relayout();   // the view gets narrower
  check('card-kept-in-view', inView(), [card.getBoundingClientRect().right, card.parentElement.getBoundingClientRect().right, card.parentElement.className, card.parentElement.clientWidth, card.offsetParent && card.offsetParent.className, card.getAttribute('style'), card.offsetWidth]);
  app.toggleOutliner(); await wait(150); await relayout();   // and wider again: back where it was put
  check('card-back-in-place', Math.abs(card.getBoundingClientRect().right - right1) < 2, [card.getBoundingClientRect().right, right1]);
  // put it back where it started for the checks that follow
  const r1 = card.getBoundingClientRect(), h1 = head.getBoundingClientRect();
  head.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 9, button: 0, buttons: 1, clientX: h1.left + 30, clientY: h1.top + 10 }));
  card.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 9, buttons: 1, clientX: h1.left + 30 + (r0.left - r1.left), clientY: h1.top + 10 + (r0.top - r1.top) }));
  card.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 9 }));
  await wait(60);
  check('card-moved-back', Math.abs(card.getBoundingClientRect().left - r0.left) < 2, [card.getBoundingClientRect().left, r0.left]);
}
// real dimensions of the basic shapes, in mm (Dimensions section): typed, linked, refused
{
  ed.load(lib.doc.newDoc()); await wait(60);
  const typeIn = async (input, text) => { input.focus(); input.value = text; input.dispatchEvent(new Event('change')); input.blur(); await wait(150); };
  const dimBox = (label) => { const row = [...app.inspectorEl.querySelectorAll('.param')].find((p) => p.querySelector('label') && p.querySelector('label').textContent === label); return row && row.querySelector('.dim-box'); };
  const own = (n) => { const b = ed.bounds([ed.node(n.id)], true); return [b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z].map((v) => +v.toFixed(3)); };
  const cyl = add('cylinder', 0, 0);
  ed.select([cyl.id]); await wait(100);
  { // open at first whatever the window's height: a tube's wall and bevel are only there
    const sec = [...app.inspectorEl.querySelectorAll('details.insp-section')].find((d) => d.querySelector('summary').textContent === 'Dimensions');
    check('dims-open', sec && sec.open, [window.innerHeight, sec && sec.open]);
    out.dimsOpen = [window.innerHeight, sec && sec.open];
  }
  check('dims-section', !!dimBox('Diameter') && !!dimBox('Radius') && !!dimBox('Circumference') && !!dimBox('Height') && dimBox('Diameter').value === '20' && dimBox('Circumference').value === '62.83', dimBox('Circumference') && dimBox('Circumference').value);
  await typeIn(dimBox('Diameter'), '30');
  check('dims-diameter', JSON.stringify(own(cyl)) === '[30,30,20]' && dimBox('Radius').value === '15', own(cyl));
  await typeIn(dimBox('Circumference'), '100');
  check('dims-circumference', Math.abs(own(cyl)[0] - 100 / Math.PI) < 1e-3, own(cyl));
  // linked to a variable
  ed.addVariable({ name: 'r', expr: '12' });
  await typeIn(dimBox('Radius'), 'r');
  check('dims-linked', JSON.stringify(own(cyl)) === '[24,24,20]' && dimBox('Radius').classList.contains('linked') && ed.node(cyl.id).links['dim.radius'].f === 'r', [own(cyl), ed.node(cyl.id).links]);
  ed.updateVariable(ed.variables.find((v) => v.name === 'r').id, { expr: '8' });
  check('dims-follows', JSON.stringify(own(cyl)) === '[16,16,20]', own(cyl));
  // stretched into an oval: no single diameter, and the link ends
  ed.select([cyl.id]); ed.setSize('x', 40); await wait(100);
  check('dims-oval', dimBox('Diameter').value === '—' && !(ed.node(cyl.id).links || {})['dim.radius'] && [...document.querySelectorAll('.toast')].some((t) => /Radius is no longer linked/.test(t.textContent)), dimBox('Diameter').value);
  // a tube: the wall in mm, kept when the outside changes; template settings not shown twice
  const tube = add('tube', 60, 0);
  ed.select([tube.id]); await wait(100);
  // it starts 20 across with a 2.5 mm wall; a new outside keeps the wall 2.5 mm thick
  await typeIn(dimBox('Outer diameter'), '40');
  check('dims-tube-wall-kept', dimBox('Wall thickness').value === '2.5' && dimBox('Inner diameter').value === '35', [dimBox('Wall thickness').value, dimBox('Inner diameter').value]);
  await typeIn(dimBox('Wall thickness'), '5');
  check('dims-tube-wall-mm', dimBox('Wall thickness').value === '5' && dimBox('Inner diameter').value === '30' && Math.abs(own(tube)[0] - 40) < 1e-6, [dimBox('Wall thickness').value, dimBox('Inner diameter').value]);
  await typeIn(dimBox('Outer diameter'), '60');
  check('dims-tube-outer', dimBox('Wall thickness').value === '5' && dimBox('Inner diameter').value === '50', [dimBox('Wall thickness').value, dimBox('Inner diameter').value]);
  const labels = [...app.inspectorEl.querySelectorAll('.param label')].map((l) => l.textContent);
  check('dims-no-template-settings', !labels.includes('Wall Thickness') && labels.includes('Sides'), labels);
  const before = dimBox('Wall thickness').value;
  await typeIn(dimBox('Wall thickness'), '40');
  check('dims-refused', dimBox('Wall thickness').value === before && [...document.querySelectorAll('.toast')].some((t) => /Wall thickness can't be above/.test(t.textContent)), [before, dimBox('Wall thickness').value, [...document.querySelectorAll('.toast')].map((t) => t.textContent)]);
  // resizing keeps the wall in mm: by a Size box, by the handles (the same path), in a group; undo puts it back
  ed.select([tube.id]); ed.setSize('x', 120, true); await wait(100);
  check('dims-resize-keeps-wall', dimBox('Outer diameter').value === '120' && dimBox('Wall thickness').value === '5' && dimBox('Inner diameter').value === '110', [dimBox('Outer diameter').value, dimBox('Wall thickness').value]);
  {
    const M = ed.frame.constructor, nodes = [ed.node(tube.id)], start = ed.startMatrices(nodes), b = ed.bounds(nodes);
    const half = new M().makeTranslation(b.min.x, b.min.y, b.min.z).multiply(new M().makeScale(0.5, 0.5, 0.5)).multiply(new M().makeTranslation(-b.min.x, -b.min.y, -b.min.z));
    ed.applyLocal(nodes, start, half); await wait(20);
    ed.applyLocal(nodes, start, half);   // applied twice in a drag: from the start each time
    ed.sync(); ed.commit(); ed.emit('selection'); await wait(100);
  }
  check('dims-drag-keeps-wall', dimBox('Outer diameter').value === '60' && dimBox('Wall thickness').value === '5', [dimBox('Outer diameter').value, dimBox('Wall thickness').value]);
  ed.undo(); ed.select([tube.id]); await wait(100);
  check('dims-resize-undo', dimBox('Outer diameter').value === '120' && dimBox('Wall thickness').value === '5', [dimBox('Outer diameter').value, dimBox('Wall thickness').value]);
  ed.undo(); ed.select([tube.id]); await wait(100);
  check('dims-resize-undo2', dimBox('Outer diameter').value === '60' && dimBox('Wall thickness').value === '5');
  // a box's corner radius stays put when the box grows
  {
    const bx = add('box', 0, 60);
    ed.select([bx.id]); await wait(80);
    await typeIn(dimBox('Corner radius'), '2');
    ed.setSize('z', 80); ed.setSize('x', 70); await wait(100);
    check('dims-corner-kept', dimBox('Corner radius').value === '2' && dimBox('Height').value === '80', [dimBox('Corner radius').value, dimBox('Height').value]);
    ed.deleteSelection(); await wait(60);
  }
  // a cone: base and top on their own
  const cone = add('cone', -60, 0);
  ed.select([cone.id]); await wait(100);
  await typeIn(dimBox('Top diameter'), '10');
  check('dims-cone', dimBox('Top diameter').value === '10' && dimBox('Base diameter').value === '20', [dimBox('Top diameter').value, dimBox('Base diameter').value]);
  // saved and opened again, a dimension link comes back
  ed.select([tube.id]); await wait(60);
  ed.addVariable({ name: 'od', expr: '44' });
  await typeIn(dimBox('Outer diameter'), 'od');
  const back = lib.doc.deserializeDoc(lib.doc.serializeDoc(ed.doc));
  ed.load(back); await wait(80);
  const t2 = ed.doc.nodes.find((n) => n.id === tube.id);
  check('dims-saved', t2.links && t2.links['dim.outer'].f === 'od' && Math.abs(own(t2)[0] - 44) < 1e-6, t2.links);
  await shot('w-dimensions');
  ed.load(lib.doc.newDoc());
}
// accessibility basics and the getting-started guide
{
  const unnamed = [...document.querySelectorAll('button.btn')].filter((b) => !b.textContent.trim() && !b.getAttribute('aria-label'));
  check('icon-buttons-named', unnamed.length === 0, unnamed.length);
  check('toolbar-roles', document.querySelectorAll('[role="toolbar"]').length >= 2 && !!document.querySelector('.shape-tile[role="button"][tabindex="0"]'));
  const wm = lib.dialogs.welcomeDialog(app); await wait(120);
  check('welcome-dialog', wm.el.getAttribute('role') === 'dialog' && wm.el.getAttribute('aria-modal') === 'true' && wm.el.contains(document.activeElement), document.activeElement && document.activeElement.tagName);
  const nextBtn = [...wm.el.querySelectorAll('button')].find((b) => b.textContent === 'Next');
  for (let i = 0; i < 5; i++) nextBtn.click();
  check('welcome-last-step', nextBtn.textContent === 'Start designing' && wm.el.querySelector('h3').textContent.startsWith('5.'), nextBtn.textContent);
  check('welcome-no-null', !wm.el.textContent.includes('null'));
  await shot('u-welcome');
  nextBtn.click(); await wait(60);
  check('welcome-closed', !document.querySelector('.modal') && app.settings.welcomeSeen === true);
  const tile = document.querySelector('.shape-tile'); const n0 = ed.doc.nodes.length;
  tile.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  check('tile-keyboard', ed.doc.nodes.length === n0 + 1);
  ed.deleteSelection();
}
// sketch: an L-shaped plate with a round cut-out becomes one extrusion with a hole
{
  const before = ed.doc.nodes.length;
  const pending = app.openSketch(null); await wait(250);
  const sk = document.querySelector('.modal').__sketch;
  sk.add({ type: 'rect', x: 0, y: 0, w: 40, h: 10, cut: false });
  sk.add({ type: 'rect', x: 0, y: 0, w: 10, h: 30, cut: false });
  sk.add({ type: 'circle', cx: 30, cy: 5, r: 3, cut: true });
  await shot('t-sketch');
  sk.done(); await pending;
  const sn = ed.selectedNodes()[0]; const sbb = ed.bounds([sn]);
  out.sketch = [sn && sn.params.polys.length, sn && sn.params.polys[0].holes.length, +(sbb.max.x - sbb.min.x).toFixed(1), +(sbb.max.y - sbb.min.y).toFixed(1), +(sbb.max.z - sbb.min.z).toFixed(1)];
  check('sketch-shape', ed.doc.nodes.length === before + 1 && sn.params.polys.length === 1 && sn.params.polys[0].holes.length === 1 && out.sketch[2] === 40 && out.sketch[3] === 30 && out.sketch[4] === 10 && !!sn.params.sketch, out.sketch);
  check('sketch-solid', lib.solid.inspectSolid(lib.geometry.getGeometry(sn)).closed === true);
}
// Align: the object clicked stays still, the others line up with it
{
  const was = [...ed.selection], count = ed.doc.nodes.length;
  const mk = (x, y) => { const n = lib.shapes.nodeFromCatalog(lib.shapes.CATALOG.find((c) => c.id === 'box')); ed.placeAt(n, x, y); ed.addNode(n); return n; };
  const a = mk(-60, 30), b = mk(-20, 50), c = mk(-60, 80);
  const minX = (n) => +ed.bounds([ed.node(n.id)]).min.x.toFixed(4);
  const click = (n) => {
    const real = ed.pickNode; ed.pickNode = () => ({ node: ed.node(n.id) });   // other cards may cover the shape in a small window
    try { ed._leftDown({ button: 0, shiftKey: false }); } finally { ed.pickNode = real; }
  };
  const tag = () => app.gizmo.anchorTag.style.display !== 'none';
  const colour = (n) => ed.meshes.get(n.id).userData.line.material.color.getHex();
  ed.select([a.id, b.id]); ed.setTool('align');
  check('align-no-anchor', !tag() && ed.alignAnchor === null);
  click(b); app.gizmo.layout();
  check('align-anchor-shown', ed.alignAnchor === b.id && tag() && colour(b) === 0xff7043 && colour(a) !== 0xff7043, [ed.alignAnchor, colour(b)]);
  const x0 = minX(b);
  // the dot itself: the leftmost X one, now around the object that stays still
  document.querySelector('.gz-align').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  check('align-to-anchor', minX(b) === x0 && minX(a) === x0, [minX(a), minX(b), x0]);
  await ed.undo(); app.gizmo.layout();
  check('align-undo-keeps-anchor', ed.alignAnchor === b.id && tag() && minX(a) !== x0 && colour(b) === 0xff7043, [ed.alignAnchor, minX(a)]);
  click(c);   // not selected before: joins, and is now the one that stays
  check('align-click-adds', ed.selection.size === 3 && ed.alignAnchor === c.id, [ed.selection.size, ed.alignAnchor]);
  const cx = minX(c); ed.align('x', 'min');
  check('align-to-added', minX(a) === cx && minX(b) === cx && minX(c) === cx, [minX(a), minX(b), cx]);
  // a different side: their right against its left, then their left on its middle
  const side = (id) => document.querySelector(`[data-side="${id}"]`);
  const box = (n) => ed.bounds([ed.node(n.id)]);
  side('max').click(); check('align-side-shown', ed.alignFrom === 'max' && side('max').classList.contains('active'), ed.alignFrom);
  { const r = [...document.querySelectorAll('[data-side]')]; check('align-side-fits', r.length === 4 && r.every((x) => x.scrollWidth <= x.clientWidth + 1), r.map((x) => [x.scrollWidth, x.clientWidth])); }
  document.querySelector('.gz-align').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  check('align-right-to-left', minX(c) === cx && [a, b].every((n) => Math.abs(box(n).max.x - cx) < 1e-6), [box(a).max.x, box(b).max.x, cx]);
  ed.align('x', 'center', false, 'min');
  check('align-left-to-middle', Math.abs(minX(a) - (box(c).min.x + box(c).max.x) / 2) < 1e-3, minX(a));
  side('same').click(); check('align-side-same', ed.alignFrom === null);
  click(c); app.gizmo.layout(); check('align-let-go', ed.alignAnchor === null && ed.selection.size === 3 && !tag());
  click(c); ed.setTool('select'); check('align-done', ed.alignAnchor === null && colour(c) !== 0xff7043);
  ed.select([a.id, b.id, c.id]); ed.deleteSelection(); ed.select(was);
  check('align-cleaned', ed.doc.nodes.length === count, ed.doc.nodes.length);
}
out.fails = fails; out.csg = lib.geometry.stats;
return out;
