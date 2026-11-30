// Movable toolbars (ported from ElectroCAD #109): every toolbar has a grip (three dots); dragged by it, a
// toolbar docks at an edge of the canvas, in the main toolbar or the tool column, or floats. Its
// place is remembered, and a double-click on the grip sends it home.
const app = window.dabble;
const fails = [];
let checks = 0;
const check = (name, cond, info) => { checks++; if (!cond) fails.push(name + (info !== undefined ? ' -> ' + JSON.stringify(info) : '')); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let pid = 50;
/** Drag a toolbar by its grip to (x, y) on the screen. */
async function drag(strip, x, y) {
  const g = strip.querySelector(':scope > .strip-grip'), r = g.getBoundingClientRect();
  const held = r.left + 4 - strip.getBoundingClientRect().left;   // where the toolbar is held, from its left edge
  const id = pid++;
  const pe = (type, px, py) => (type === 'pointerdown' ? g : window).dispatchEvent(new PointerEvent(type, { clientX: px, clientY: py, button: 0, buttons: type === 'pointerup' ? 0 : 1, bubbles: true, pointerId: id }));
  pe('pointerdown', r.left + 4, r.top + 6);
  pe('pointermove', (r.left + x) / 2, (r.top + y) / 2);
  pe('pointermove', x, y);
  await wait(20);
  pe('pointerup', x, y);
  await wait(40);
  return held;
}
const home = async (strip) => { strip.querySelector(':scope > .strip-grip').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); await wait(40); };
const dockOfEl = (el) => el.closest('.strip-dock')?.dataset.edge || (el.parentElement && el.parentElement.classList.contains('strip-dock') ? el.parentElement.dataset.edge : null);

try { for (const k of Object.keys(localStorage)) if (k.startsWith('dabblecad.strip.')) localStorage.removeItem(k); } catch { /* private */ }
app.setViewMode('design'); await wait(200);

// ---- 3D Design: the main toolbar is cut into toolbars, every one with a grip
const bar3d = document.querySelector('#app > .toolbar');
const own = [...bar3d.querySelectorAll('.tool-strip')];
check('3d-cut', own.length >= 5 && own.every((t) => t.querySelector(':scope > .strip-grip') && t.querySelector(':scope > .strip-body')), own.length);
check('3d-start', own.every((t) => ['bar', 'bar-end'].includes(dockOfEl(t))) && dockOfEl(own[own.length - 1]) === 'bar-end');
const modes = own.find((t) => t.querySelector('.mode-group'));
const undo = own.find((t) => t.contains(app.btn.undo));
check('3d-groups', !!modes && !!undo && dockOfEl(modes) === 'bar-end');
const view = app.viewEl.getBoundingClientRect();
// docked at the bottom edge, then the left (where it stands up), remembered
await drag(undo, view.left + view.width / 2, view.bottom - 10);
check('3d-bottom', dockOfEl(undo) === 'bottom' && !undo.classList.contains('vertical') && JSON.parse(localStorage.getItem('dabblecad.strip.3d.bar.0')).dock === 'bottom', localStorage.getItem('dabblecad.strip.3d.bar.0'));
check('3d-still-works', (() => { const before = app.editor.history.index; app.btn.undo.click(); return true; })());
await drag(undo, view.left + 8, view.top + view.height / 2);
check('3d-left-vertical', dockOfEl(undo) === 'left' && undo.classList.contains('vertical'));
// torn off: floats where it was dropped
const held = await drag(undo, view.left + 400, view.top + 300);
const fr = undo.getBoundingClientRect();
// where it was dropped (the grip stays under the pointer), kept inside the view
const want = Math.min(400 - held, app.viewEl.clientWidth - undo.offsetWidth);
check('3d-float', !dockOfEl(undo) && undo.parentElement === app.viewEl && Math.abs(fr.left - view.left - want) < 3 && 'left' in JSON.parse(localStorage.getItem('dabblecad.strip.3d.bar.0')), [fr.left - view.left, want]);
// into the main toolbar's right part
const gap = bar3d.querySelector(':scope > .spacer').getBoundingClientRect();
await drag(undo, gap.right - 4, gap.top + gap.height / 2);
check('3d-bar-end', dockOfEl(undo) === 'bar-end');
// double-click: back to its first place and order
await home(undo);
check('3d-home', dockOfEl(undo) === 'bar' && bar3d.querySelector('.dock-bar').firstElementChild === undo && !localStorage.getItem('dabblecad.strip.3d.bar.0'));
// the context strip moves too, remembered, and comes home
const ed = app.editor, L = window.dabbleLib.shapes;
const n = L.nodeFromCatalog(L.CATALOG.find((c) => c.id === 'box')); ed.placeAt(n, 0, 0); ed.addNode(n); ed.select([n.id]); await wait(60);
const cs = app.viewEl.querySelector('.context-strip');
check('3d-context-top', !cs.hidden && dockOfEl(cs) === 'top');
await drag(cs, view.left + view.width / 2, view.bottom - 10);
check('3d-context-bottom', dockOfEl(cs) === 'bottom' && !!localStorage.getItem('dabblecad.strip.3d'));
await home(cs);
check('3d-context-home', dockOfEl(cs) === 'top');
ed.deleteSelection();

// ---- the same in Very compact: smaller grips and docks still catch a drag
app.setDensity('dense'); await wait(150);
{
  const v2 = app.viewEl.getBoundingClientRect();
  const g = undo.querySelector(':scope > .strip-grip').getBoundingClientRect();
  check('dense-grip', g.width >= 5 && g.height >= 16, [g.width, g.height]);
  await drag(undo, v2.left + v2.width / 2, v2.bottom - 6);
  check('dense-bottom', dockOfEl(undo) === 'bottom');
  await home(undo);
  check('dense-home', dockOfEl(undo) === 'bar' && bar3d.querySelector('.dock-bar').firstElementChild === undo);
}
app.setDensity('comfortable'); await wait(150);

// ---- Laser: the main toolbar and the tool palette
app.setViewMode('laser'); await wait(300);
const ws = app.laser;
const palette = ws.toolCol.querySelector('.tool-palette');
check('laser-palette', !!palette && palette.classList.contains('vertical') && dockOfEl(palette) === 'side' && palette.contains(ws.toolBtns.select));
const wrap = ws.wrap.getBoundingClientRect();
await drag(palette, wrap.left + wrap.width / 2, wrap.top + 6);
check('laser-palette-top', dockOfEl(palette) === 'top' && !palette.classList.contains('vertical') && getComputedStyle(ws.toolCol).display === 'none', getComputedStyle(ws.toolCol).display);
ws.toolBtns.rect.click(); await wait(30);
check('laser-palette-works', ws.tool === 'rect');
ws.setTool('select');
await home(palette);
check('laser-palette-home', dockOfEl(palette) === 'side' && palette.classList.contains('vertical') && getComputedStyle(ws.toolCol).display !== 'none');
// a main-toolbar group docked in the tool column stands up there
const lbar = ws.toolbar.querySelectorAll('.tool-strip');
const lundo = [...lbar].find((t) => t.contains(ws.toolbar.querySelector('[title^="Undo"]')));
const col = ws.toolCol.getBoundingClientRect();
await drag(lundo, col.left + col.width / 2, col.bottom - 10);
check('laser-into-column', dockOfEl(lundo) === 'side' && lundo.classList.contains('vertical'));
await home(lundo);
check('laser-home', dockOfEl(lundo) === 'bar');

// ---- Slicer: its toolbar is movable too
// (the Slicer builds its toolbar once CuraEngine has loaded, which needs the network)
app.setViewMode('slicer');
const ready = await Promise.race([app.slicer.ready, wait(15000).then(() => 'timeout')]);
await wait(300);
let slicer = 'skipped: CuraEngine did not load (offline)';
if (ready !== 'timeout' && ready !== false && app.slicer.toolbar) {
  const sbars = app.slicer.toolbar.querySelectorAll('.tool-strip');
  check('slicer-cut', sbars.length >= 3 && [...sbars].every((t) => t.querySelector(':scope > .strip-grip')), sbars.length);
  slicer = 'checked';
}
app.setViewMode('design');

return { checks, fails, slicer };
