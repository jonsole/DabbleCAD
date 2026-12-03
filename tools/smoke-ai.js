// AI chat, desktop: keys stay in the main process, requests go through it, and a whole chat turn
// runs against a fake OpenAI-compatible server. Run with --smoke=tools/smoke-ai.js --fake-ai=<url>.
const app = window.dabble, native = window.dabbleNative;
const fails = [];
let checks = 0;
const check = (name, ok) => { checks++; if (!ok) fails.push(name); };
const fakeUrl = app.settings.fakeAi;
if (!fakeUrl) throw new Error('Start tools/fakeai.js and pass --fake-ai=<url>');

// the window never sees a key, and Anthropic requests can't be pointed elsewhere
check('no key getter in the bridge', !Object.keys(native).some((k) => /getKey|readKey/i.test(k)));
const evil = await native.aiFetch('t1', 'anthropic', 'https://example.com/v1/messages', { method: 'POST', headers: {}, body: '{}' });
check('anthropic key only goes to api.anthropic.com', !!evil.error);
const bad = await native.aiFetch('t2', 'nope', fakeUrl + '/v1/models', {});
check('unknown provider refused', !!bad.error);

// save a key for the local server
const base = fakeUrl + '/v1';
await native.aiSetKey('local', 'smoke-secret', base);
check('key saved', await native.aiHasKey('local'));
check('key not in settings', !JSON.stringify(app.settings).includes('smoke-secret'));
check('key not in storage', !JSON.stringify({ ...localStorage }).includes('smoke-secret'));

// a whole chat turn: tool call, tool result, text
app.patchSettings({ ai: { provider: 'local', baseURL: base, model: 'fake-model' } });
const n0 = app.editor.doc.nodes.length;
const reply = await app.ai.session.send('make a 30 mm box');
check('turn finished without error', !reply.error);
check('box added', app.editor.doc.nodes.length === n0 + 1 && app.editor.doc.nodes.some((n) => n.name === 'Smoke box'));
check('one labelled undo step', app.editor.history.undoLabel === 'AI: add Smoke box');
check('text streamed', reply.text === 'Made a 30 mm box.');
const seen = await (await fetch(fakeUrl + '/seen')).json();
check('main process added the key', seen.authorization === 'Bearer smoke-secret');
check('two model calls', seen.calls === 2);

// the key only goes to the server it was saved for
await native.aiFetch('t3', 'local', fakeUrl + '/elsewhere/models', { method: 'GET', headers: { authorization: 'Bearer from-window' } });
await new Promise((r) => setTimeout(r, 200));
const seen2 = await (await fetch(fakeUrl + '/seen')).json();
check('key not sent to another address, window header dropped', seen2.path === '/elsewhere/models' && !seen2.authorization);

// undo the reply
check('undo reply', app.ai.session.undoReply(reply).ok && app.editor.doc.nodes.length === n0);

await native.aiClearKey('local');
check('key removed', !(await native.aiHasKey('local')));

// ---- the chat loop with a scripted fake provider (no network)
const out = await (async () => {
    const ai = app.ai, s = ai.session, out = {};
    const log = [];
    // scripted fake provider: each call returns the next step
    const fake = (steps) => ({ async stream({ messages, onText, signal }) {
      log.push(messages.map((m) => m.role).join(','));
      const st = steps.shift();
      if (!st) return { content: [{ type: 'text', text: 'done' }], stopReason: 'end' };
      if (st.wait) await new Promise((r, j) => { const t = setTimeout(r, st.wait); signal.addEventListener('abort', () => { clearTimeout(t); const e = new Error('Request was aborted.'); e.name = 'AbortError'; j(e); }); });
      if (st.throw) { const { AiError } = { AiError: class extends Error { constructor(k, m) { super(m); this.kind = k; } } }; throw new AiError(st.throw, 'boom ' + st.throw); }
      if (st.text) onText(st.text);
      return st;
    } });
    const call = (name, input, id = Math.random().toString(36).slice(2)) => ({ type: 'tool_call', id, name, input });

    ai.toggle(true);
    // 1. live apply: two edits in one reply, then text
    const n0 = app.editor.doc.nodes.length, h0 = app.editor.history.index;
    s.getProvider = async () => fake([
      { content: [call('add_shape', { catalogId: 'box', name: 'Base', size: { x: 40, y: 30, z: 10 } })], stopReason: 'tool_use' },
      { content: [call('add_shape', { catalogId: 'cylinder', name: 'Peg', size: { x: 10, y: 10, z: 20 }, position: { x: 0, y: 0, z: 10 } })], stopReason: 'tool_use' },
      { text: 'Made a **base** and a peg.', content: [{ type: 'text', text: 'Made a base and a peg.' }], stopReason: 'end' },
    ]);
    const r1 = await s.send('make a base with a peg');
    out.live = { added: app.editor.doc.nodes.length - n0, steps: app.editor.history.index - h0, edits: r1.edits, label: app.editor.history.undoLabel, undoTitle: app.btn.undo.title, text: r1.text, roles: log.slice() };
    out.summaryInUser = s.messages[0].content.some((c) => c.type === 'text' && c.text.includes('<design_summary'));
    // 2. undo this reply (clean)
    const u = s.undoReply(r1);
    out.undo = { ok: u.ok, count: app.editor.doc.nodes.length - n0, index: app.editor.history.index - h0 };
    // 3. ask mode: skip first, apply second
    ai.askBox.checked = true; ai.save({ ask: true });
    s.getProvider = async () => fake([
      { content: [call('add_shape', { catalogId: 'box', name: 'Skipped' }, 'c1'), call('add_shape', { catalogId: 'sphere', name: 'Kept' }, 'c2')], stopReason: 'tool_use' },
      { content: [{ type: 'text', text: 'ok' }], stopReason: 'end' },
    ]);
    const pr = s.send('two shapes');
    await new Promise((r) => setTimeout(r, 100));
    const cards = [...document.querySelectorAll('.ai-card.waiting')].length;
    document.querySelector('.ai-card.waiting .btn-outline').click();   // Skip
    await new Promise((r) => setTimeout(r, 50));
    document.querySelector('.ai-card.waiting .btn-primary').click();   // Apply
    const r3 = await pr;
    const names = app.editor.doc.nodes.map((n) => n.name);
    const toolMsg = s.messages.findLast((m) => m.role === 'tool');
    out.ask = { cardsShown: cards, hasKept: names.includes('Kept'), hasSkipped: names.includes('Skipped'), skippedReported: toolMsg && toolMsg.results[0].isError && /skipped/.test(toolMsg.results[0].content), edits: r3.edits };
    ai.askBox.checked = false; ai.save({ ask: false });
    // 4. undo after the user edited since -> needs force
    app.editor.commit('user edit');
    const u2 = s.undoReply(r3);
    const u3 = s.undoReply(r3, { force: true });
    out.forceUndo = { first: u2.reason, forced: u3.ok, keptGone: !app.editor.doc.nodes.some((n) => n.name === 'Kept'), label: app.editor.history.undoLabel };
    // 5. error + retry
    s.getProvider = async () => fake([{ throw: 'rate' }]);
    const r5 = await s.send('hello');
    out.error = { kind: r5.error && r5.error.kind, msgsAfter: s.messages.length, shown: !!document.querySelector('.ai-error .btn') };
    // 6. cancel mid-stream
    s.getProvider = async () => fake([{ wait: 2000, content: [], stopReason: 'end' }]);
    const before = s.messages.length;
    const p6 = s.send('slow');
    await new Promise((r) => setTimeout(r, 100));
    out.stopVisible = ai.stopBtn.style.display !== 'none';
    s.stop();
    const r6 = await p6;
    out.cancel = { kind: r6.error && r6.error.kind, msgs: s.messages.length - before, busy: s.busy };
    // 7. locked shape refused, bad input refused, laser tool in 3d refused
    app.editor.addNode(window.dabbleLib.doc.makeShape('box', window.dabbleLib.shapes.defaultParams('box'), '#888888', 'Lockme')); app.editor.commit();
    const id = app.editor.doc.nodes.find((n) => n.name === 'Lockme').id;
    app.editor.doc.nodes.find((n) => n.id === id).locked = true;
    s.getProvider = async () => fake([
      { content: [call('set_color', { ids: [id], color: '#00ff00' }), call('set_size', { ids: [id] , size: { x: -3 } }), call('add_laser_shape', { type: 'rect', x: 0, y: 0, w: 5, h: 5 })], stopReason: 'tool_use' },
    ]);
    const r7 = await s.send('colour it');
    out.refuse = r7.chips.map((c) => c.status + ':' + String(c.result).slice(0, 60));
    app.editor.doc.nodes.find((n) => n.id === id).locked = false;
    // 8. laser workspace
    app.setViewMode('laser');
    const L0 = app.laser.doc.shapes.length, LH = app.laser.hIndex;
    s.getProvider = async () => fake([
      { content: [call('add_laser_shape', { type: 'rect', x: 10, y: 10, w: 50, h: 20, layer: 2 }), call('set_laser_layer', { layer: 2, mode: 'fill', power_max: 40 })], stopReason: 'tool_use' },
    ]);
    const r8 = await s.send('a rect');
    out.laser = { added: app.laser.doc.shapes.length - L0, hsteps: app.laser.hIndex - LH, mode: app.laser.doc.layers[1].mode, summary: s.messages[s.messages.length - 3]?.content?.at(-1)?.text?.slice(0, 50), chips: r8.chips.map((c) => c.status) };
    const ul = s.undoReply(r8);
    out.laserUndo = { ok: ul.ok, back: app.laser.doc.shapes.length - L0, mode: (app.laser.doc.layers[1] || {}).mode };
    // 9. slicer hides the window
    app.setViewMode('slicer');
    out.slicerHidden = ai.el.style.display === 'none' && app.aiBtn.style.display === 'none';
    app.setViewMode('design');
    out.backOpen = ai.el.style.display !== 'none';
    // no device tools
    out.deviceTools = s.tools.map((t) => t.name).filter((n) => /connect|start|pause|frame|home|jog|gcode|g_code|print|run_job|send/i.test(n));

    return out;
})();
const ok = (name, cond) => check('loop: ' + name, cond);
ok('live: two shapes, two labelled steps', out.live.added === 2 && out.live.steps === 2 && out.live.label === 'AI: add Peg' && /Undo AI: add Peg/.test(out.live.undoTitle));
ok('design summary in the user turn', out.summaryInUser);
ok('undo this reply', out.undo.ok && out.undo.count === 0 && out.undo.index === 0);
ok('ask mode: skip and apply', out.ask.cardsShown === 1 && out.ask.hasKept && !out.ask.hasSkipped && out.ask.skippedReported);
ok('undo after later edits needs confirming', out.forceUndo.first === 'changed-since' && out.forceUndo.forced && out.forceUndo.keptGone);
ok('error shown with Retry, conversation kept valid', out.error.kind === 'rate' && out.error.shown);
ok('cancel', out.stopVisible && out.cancel.kind === 'cancelled' && out.cancel.msgs === 0 && !out.cancel.busy);
ok('refusals: locked, bad input, wrong workspace', out.refuse.length === 3 && out.refuse.every((r) => r.startsWith('error:')));
ok('laser tools: one undo step each, undo reply', out.laser.added === 1 && out.laser.hsteps === 2 && out.laser.mode === 'fill' && out.laserUndo.ok && out.laserUndo.back === 0);
ok('hidden in the Slicer', out.slicerHidden && out.backOpen);
ok('no printer or laser control tools', out.deviceTools.length === 0);

// ---- the extra 3D tools (edges, split, parts, workplane, flags, notes, import)
{
  const { scopeFor } = window.dabbleAi;
  const sc = scopeFor(app, app.ai.session);
  const run = (n, i) => window.dabbleAi.runTool(sc.ctx, n, i, sc.tools);
  app.setViewMode('design');
  await run('add_shape', { catalogId: 'box', name: 'T', size: { x: 40, y: 30, z: 20 } });
  const id = app.editor.selectedNodes()[0].id;
  const e = await run('set_edges', { id, set: 'top', style: 'round', size: 3 });
  check('tools: round top edges', e.ok && e.result.edges.length === 4 && app.editor.history.undoLabel === 'AI: round top edges');
  const faces = (await run('list_parts', { id, kind: 'faces' })).result.faces;
  const top = faces.find((f) => f.outward.z > 0.9);
  check('tools: move a face', (await run('move_parts', { id, kind: 'faces', parts: [top.face], by: 5 })).ok && Math.abs(app.editor.bounds([app.editor.node(id)]).max.z - 25) < 0.01);
  const sp = await run('split', { ids: [id], axis: 'z', at: 8 });
  check('tools: split', sp.ok && sp.result.pieces.length === 2);
  check('tools: workplane on top and back', (await run('set_workplane', { to: 'on_top', ids: [sp.result.pieces[0].id] })).ok && app.editor.hasFrame && (await run('set_workplane', { to: 'main' })).ok && !app.editor.hasFrame);
  check('tools: lock, no unlock', (await run('set_flags', { ids: [sp.result.pieces[0].id], locked: true })).ok && !(await run('set_flags', { ids: [sp.result.pieces[0].id], locked: false })).ok);
  check('tools: note', (await run('note', { action: 'add', text: 'hi', at: { x: 0, y: 0, z: 30 } })).ok && app.editor.doc.notes.length >= 1);
  const stl = 'solid t\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 10 0 0\nvertex 0 10 0\nendloop\nendfacet\nendsolid t\n';
  app.ai.session.attachments = [{ name: 'tri.stl', data: new TextEncoder().encode(stl).buffer }];
  const im = await run('import_file', { name: 'tri.stl', largest_side: 30 });
  check('tools: import an attachment', im.ok && im.result.imported.length === 1);
}

// ---- variables: create, link, change, rename, delete (each one undo step), and the summary
{
  const { scopeFor } = window.dabbleAi;
  const sc = scopeFor(app, app.ai.session);
  const run = (n, i) => window.dabbleAi.runTool(sc.ctx, n, i, sc.tools);
  app.setViewMode('design');
  const ed = app.editor;
  await run('add_shape', { catalogId: 'cylinder', name: 'Post', size: { x: 20, y: 20, z: 20 } });
  const id = ed.selectedNodes()[0].id;
  const w = await run('set_variable', { name: 'w', formula: '30' });
  check('vars: create', w.ok && w.result.value === 30 && ed.history.undoLabel === 'AI: w = 30', w);
  const n = await run('set_variable', { name: 'n', formula: '6', kind: 'number' });
  check('vars: a number', n.ok && n.result.kind === 'number' && n.result.value === 6, n);
  const l1 = await run('link_field', { id, field: 'size.x', formula: 'w * 2' });
  const l2 = await run('link_field', { id, field: 'param.sides', formula: 'n * 2' });
  check('vars: link a size and an option', l1.ok && l2.ok && l2.result.links['size.x'] === 'w * 2' && l2.result.links['param.sides'] === 'n * 2' && ed.node(id).params.sides === 12, [l1, l2]);
  const ch = await run('set_variable', { name: 'w', formula: '25' });
  const b = ed.bounds([ed.node(id)]);
  check('vars: change follows', ch.ok && Math.abs((b.max.x - b.min.x) - 50) < 1e-6 && ch.result.used_by.some((u) => u.id === id && u.field === 'size.x'), ch);
  check('vars: refused loop', !(await run('set_variable', { name: 'w', formula: 'w + 1' })).ok);
  check('vars: refused field', !(await run('link_field', { id, field: 'colour', formula: 'w' })).ok);
  check('vars: refused option', !(await run('link_field', { id, field: 'param.nope', formula: 'n' })).ok);
  check('vars: out of range', !(await run('link_field', { id, field: 'param.sides', formula: 'n * 100' })).ok);
  const rn = await run('set_variable', { name: 'w', new_name: 'width' });
  check('vars: rename rewrites links', rn.ok && ed.node(id).links['size.x'].f === 'width * 2', rn);
  const sum = sc.summary();
  check('vars: in the summary', Array.isArray(sum.variables) && sum.variables.some((x) => x.startsWith('width = 25')) && sum.nodes.find((x) => x.id === id).links['param.sides'] === 'n * 2', sum.variables);
  const lv = await run('list_variables', {});
  check('vars: list', lv.ok && lv.result.variables.length === 2, lv);
  const ul = await run('unlink_field', { id, field: 'param.sides' });
  check('vars: unlink keeps the value', ul.ok && !ed.node(id).links['param.sides'] && ed.node(id).params.sides === 12, ul);
  const steps = ed.history.index;
  const del = await run('delete_variable', { name: 'width' });
  const b2 = ed.bounds([ed.node(id)]);
  check('vars: delete keeps values', del.ok && del.result.unlinked === 1 && !ed.node(id).links && Math.abs((b2.max.x - b2.min.x) - 50) < 1e-6 && ed.history.index === steps + 1, del);
  ed.undo();
  check('vars: undo brings it back', ed.variables.some((v) => v.name === 'width') && ed.node(id).links['size.x'].f === 'width * 2');
}

// ---- variables over MCP: the same commands, in mm, one undo step a call, the selection left alone
{
  const lib = window.dabbleLib, wait = (ms) => new Promise((r) => setTimeout(r, ms));
  app.setViewMode('design');
  const ed = app.editor;
  const mcp = (name, args) => app.mcp.tools.call(name, args);
  const text = (r) => r.content.map((c) => c.text || '').join(' ');
  const data = (r) => r.structuredContent || JSON.parse(r.content[r.content.length - 1].text);
  ed.load(lib.doc.newDoc()); await wait(60);
  ed.setWorkplane({ units: 'in' });          // MCP stays in mm even when the design shows inches
  const a = data(await mcp('add_shape', { kind: 'box', size: [20, 20, 20] }));
  const id = (a.objects ? a.objects[0] : a).id;
  const other = data(await mcp('add_shape', { kind: 'cylinder', size: [10, 10, 10], position: [40, 0, 0] }));
  const otherId = (other.objects ? other.objects[0] : other).id;
  ed.select([otherId]);
  const steps0 = ed.history.index;
  const sv = await mcp('set_variable', { name: 'w', formula: '30' });
  check('mcp-vars: create', !sv.isError && data(sv).value_mm === 30 && data(sv).formula_unit === 'mm' && ed.history.index === steps0 + 1, text(sv));
  const lk = await mcp('link_value', { id, field: 'size.x', formula: 'w + 10' });
  const b = ed.bounds([ed.node(id)], true);
  check('mcp-vars: link in mm', !lk.isError && Math.abs((b.max.x - b.min.x) - 40) < 1e-6 && data(lk).links['size.x'] === 'w + 10', [text(lk), b.max.x - b.min.x]);
  check('mcp-vars: selection kept', ed.selection.size === 1 && ed.selection.has(otherId), [...ed.selection]);
  await mcp('set_variable', { name: 'w', formula: '50' });
  const b2 = ed.bounds([ed.node(id)], true);
  check('mcp-vars: follows', Math.abs((b2.max.x - b2.min.x) - 60) < 1e-6, b2.max.x - b2.min.x);
  const gd = data(await mcp('get_design', {}));
  check('mcp-vars: in get_design', gd.variables && gd.variables[0].name === 'w' && gd.objects.find((o) => o.id === id).links['size.x'] === 'w + 10', gd.variables);
  const bad = await mcp('set_variable', { name: 'w', formula: 'w * 2' });
  check('mcp-vars: loop refused', bad.isError && /depends on itself/.test(text(bad)), text(bad));
  const badf = await mcp('link_value', { id, field: 'colour', formula: 'w' });
  check('mcp-vars: field refused', badf.isError && /invalid_args/.test(text(badf)));
  await mcp('set_variable', { name: 'n', formula: '6', kind: 'number' });
  const pr = await mcp('link_value', { id: otherId, field: 'param.sides', formula: 'n * 100' });
  check('mcp-vars: range refused', pr.isError && /out_of_range/.test(text(pr)), text(pr));
  const ok = await mcp('link_value', { id: otherId, field: 'param.sides', formula: 'n * 2' });
  check('mcp-vars: parameter linked', !ok.isError && ed.node(otherId).params.sides === 12, text(ok));
  const rn = await mcp('set_variable', { name: 'w', new_name: 'width' });
  check('mcp-vars: rename', !rn.isError && ed.node(id).links['size.x'].f === 'width + 10');
  const ul = await mcp('unlink_value', { id: otherId, field: 'param.sides' });
  check('mcp-vars: unlink', !ul.isError && !ed.node(otherId).links && ed.node(otherId).params.sides === 12);
  const del = await mcp('delete_variable', { name: 'width' });
  check('mcp-vars: delete keeps values', !del.isError && !ed.node(id).links && Math.abs((ed.bounds([ed.node(id)], true).max.x - ed.bounds([ed.node(id)], true).min.x) - 60) < 1e-6, text(del));
  ed.undo();
  check('mcp-vars: one undo step', ed.variables.some((v) => v.name === 'width') && ed.node(id).links['size.x'].f === 'width + 10');
  // a shape's real dimensions: reported and linkable (mm)
  const cy = data(await mcp('add_shape', { kind: 'cylinder', size: [20, 20, 20], position: [80, 0, 0] }));
  const cyId = (cy.objects ? cy.objects[0] : cy).id;
  check('mcp-dims: reported', cy.dimensions && cy.dimensions.diameter === 20 && cy.dimensions.radius === 10, cy.dimensions);
  const dl = await mcp('link_value', { id: cyId, field: 'dim.radius', formula: '25' });
  const db = ed.bounds([ed.node(cyId)], true);
  check('mcp-dims: set in mm', !dl.isError && Math.abs((db.max.x - db.min.x) - 50) < 1e-6, text(dl));
  const dn = await mcp('link_value', { id: cyId, field: 'dim.wall', formula: '2' });
  check('mcp-dims: not a dimension', dn.isError && /no dimension/.test(text(dn)), text(dn));
  const listed = (await app.mcp.tools.handle('tools/list', {})).tools.map((t) => t.name);
  check('mcp-vars: listed', ['list_variables', 'set_variable', 'delete_variable', 'link_value', 'unlink_value'].every((x) => listed.includes(x)), listed.length);
  ed.load(lib.doc.newDoc());
}

// ---- from ElectroCAD: names for shapes, check_design, look_at_design, tool pictures, usage, copy
{
  const { scopeFor } = window.dabbleAi;
  const lib = window.dabbleLib, wait = (ms) => new Promise((r) => setTimeout(r, ms));
  app.setViewMode('design');
  const ed = app.editor;
  ed.load(lib.doc.newDoc()); await wait(60);
  const sc = scopeFor(app, app.ai.session);
  const run = (n, i) => window.dabbleAi.runTool(sc.ctx, n, i, sc.tools);
  await run('add_shape', { catalogId: 'box', name: 'Base', size: { x: 40, y: 40, z: 10 } });
  const base = ed.selectedNodes()[0].id;
  await run('add_shape', { catalogId: 'box', name: 'Peg', size: { x: 10, y: 10, z: 10 }, position: { x: 0, y: 0, z: 10 } });
  await run('add_shape', { catalogId: 'box', name: 'Peg', size: { x: 10, y: 10, z: 10 }, position: { x: 60, y: 0, z: 30 } });   // in mid-air
  const pegs = ed.doc.nodes.filter((n) => n.name === 'Peg');
  // by name, a repeated name by #n, and an ambiguous one refused with the choices
  const byName = await run('get_node', { id: 'Base' });
  check('names: by name', byName.ok && byName.result.id === base);
  const second = await run('get_node', { id: 'Peg#2' });
  check('names: #n picks', second.ok && second.result.id === pegs[1].id);
  const amb = await run('get_node', { id: 'Peg' });
  check('names: ambiguous refused with choices', !amb.ok && /2 shapes are called "Peg"/.test(amb.error) && amb.error.includes(pegs[0].id));
  // a hole on its own, and the floating peg
  await run('add_shape', { catalogId: 'cylinder-hole', name: 'Bore', size: { x: 6, y: 6, z: 12 }, position: { x: 0, y: 0, z: 0 } });
  const chk = await run('check_design', {});
  const floatP = chk.ok && chk.result.problems.find((p) => /mid-air/.test(p.problem));
  const holeP = chk.ok && chk.result.problems.find((p) => /cuts? nothing/.test(p.problem));
  check('check: floating shape named', !!floatP && floatP.shapes.length === 1 && floatP.shapes[0].id === pegs[1].id && floatP.shapes[0].name === 'Peg');
  check('check: loose hole named', !!holeP && holeP.shapes.some((s) => s.name === 'Bore'));
  check('check: not ok', chk.ok && chk.result.ok === false);
  // look_at_design: pictures, and x-ray puts the materials back
  const mats = [...ed.meshes.values()].map((m) => [m.material, m.material.opacity, m.material.transparent]);
  const look = await run('look_at_design', { views: ['iso', 'top'], xray: true });
  check('look: two pictures', look.ok && look.result.images.length === 2 && look.result.images.every((im) => im.mediaType === 'image/png' && im.data.length > 1000));
  check('look: x-ray undone', mats.every(([m, o, t]) => m.opacity === o && m.transparent === t));
  check('look: framed on a shape', (await run('look_at_design', { ids: ['Base'] })).ok);
  // the chat puts a tool's pictures beside its text (not in the JSON), and shows them in the chip
  const s = app.ai.session;
  s.scope = sc;   // as a sent message sets it
  const reply = { id: 'pics1', kind: 'reply', text: '', chips: [], cards: [], sources: [], error: null, refusal: null, done: false, edits: 0 };
  const res = await s._runCall(reply, { id: 'tc-look', name: 'look_at_design', input: {} });
  check('pictures: beside the text', Array.isArray(res.images) && res.images.length === 1 && !res.content.includes('"images"') && !res.content.includes(res.images[0].data.slice(0, 40)));
  const win = document.querySelector('.ai-win') || document;
  check('pictures: shown in the chip', !!win.querySelector('.ai-tool-pic'));
  // a reply's usage line
  const r = { id: 'usage1', kind: 'reply', text: 'Done.', chips: [], cards: [], sources: [], error: null, refusal: null, done: true, edits: 0,
    usage: { input: 1200, cacheRead: 40000, cacheWrite: 3000, cacheWrite1h: 0, output: 2100, requests: 3 }, model: 'claude-opus-5-5' };
  app.ai._event({ type: 'text', reply: r, text: 'Done.' });
  app.ai._event({ type: 'done', reply: r });
  const line = [...document.querySelectorAll('.ai-usage')].at(-1)?.textContent || '';
  check('usage line', /^≈ \$0\.07 · 3 requests · 44k tokens in \(90% from the cache\) · 2\.1k out$/.test(line));
  // chat text can be selected, and copied through the main process
  const msg = [...document.querySelectorAll('.ai-msg')].at(-1);
  check('copy: text selectable', !!msg && getComputedStyle(msg).userSelect === 'text');
  await native.copyText('copied from the chat');
  check('copy: main-process clipboard', (await native.readClipboard()) === 'copied from the chat');
  msg.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 50, clientY: 50 }));
  await wait(30);
  const items = [...document.querySelectorAll('.menu .menu-label')].map((x) => x.textContent);
  check('copy: right-click menu', items.includes('Copy') && items.includes('Copy message'));
  document.querySelectorAll('.menu').forEach((m) => m.remove());
}

// ---- web tools: a paused search is sent back, chips and sources are shown
{
  const s = app.ai.session;
  app.setViewMode('design');
  let calls = 0;
  s.getProvider = async () => ({ async stream({ messages, onToolStart, onText }) {
    calls++;
    if (calls === 1) {
      onToolStart('web_search', 'srv1', { server: true });
      return { content: [], stopReason: 'pause', server: [{ id: 'srv1', name: 'web_search', input: { query: 'M3 nut' }, results: [{ title: 'M3 nuts', url: 'https://example.com/m3' }] }], sources: [], raw: { anthropic: [{ type: 'server_tool_use', id: 'srv1', name: 'web_search', input: { query: 'M3 nut' } }] } };
    }
    const last = messages[messages.length - 1];
    onText('An M3 nut is 5.5 mm across.');
    return { content: [{ type: 'text', text: 'An M3 nut is 5.5 mm across.' }], stopReason: 'end', server: [], sources: [{ title: 'M3 nuts', url: 'https://example.com/m3' }], raw: { anthropic: [], lastRole: last.role } };
  } });
  const r = await s.send('how big is an M3 nut?');
  check('web: paused search carried on', calls === 2 && !r.error && r.text.includes('5.5'));
  check('web: chip and sources', r.chips.length === 1 && r.chips[0].web && r.chips[0].status === 'ok' && r.sources.length === 1 && !!document.querySelector('.ai-sources a[href="https://example.com/m3"]'));
}

// ---- fetch_page (desktop): reads public pages, never the local network
{
  const { FETCH_PAGE } = window.dabbleAi;
  const run = (i) => window.dabbleAi.runTool({ editor: app.editor }, 'fetch_page', i, [FETCH_PAGE]);
  const ok = await run({ url: fakeUrl + '/page', links: true });
  check('fetch_page: reads a page as text', ok.ok && ok.result.title === 'Pi 4 drawing' && /# Raspberry Pi 4/.test(ok.result.text) && /58 x 49 mm/.test(ok.result.text) && /Hole \| 2.7 mm|Hole \|  2.7 mm|\| Hole \| 2.7 mm/.test(ok.result.text) && !/var x|menu/.test(ok.result.text) && ok.result.links.length === 1);
  for (const u of ['http://192.168.88.210/rr_status', 'http://localhost:5183/', 'http://127.0.0.1:1/', 'http://printer.local/', 'file:///etc/passwd', fakeUrl + '/moved']) {
    const r = await run({ url: u });
    check('fetch_page: refuses ' + u, !r.ok);
  }
  app.patchSettings({ ai: { provider: 'local', baseURL: fakeUrl + '/v1', model: 'fake-model' } });
  const s = app.ai.session;
  s.getProvider = async () => ({ web: false, async stream() { return { content: [{ type: 'text', text: 'ok' }], stopReason: 'end' }; } });
  await s.send('hi');
  check('fetch_page offered to models without web tools', s.tools.some((t) => t.name === 'fetch_page'));
  s.getProvider = async () => ({ web: true, async stream() { return { content: [{ type: 'text', text: 'ok' }], stopReason: 'end' }; } });
  await s.send('hi');
  check('fetch_page not offered with Anthropic web access', !s.tools.some((t) => t.name === 'fetch_page'));
}

if (fails.length) throw new Error(fails.join('\n'));
return { checks, fails };
