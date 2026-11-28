// The printer connection's Emergency stop, against fake printers on 127.0.0.1 (no real hardware):
//   node tools/test-printer.mjs
import assert from 'node:assert/strict';
import http from 'node:http';
import { emergencyStop } from '../src/renderer/slicer/printerlink.js';

globalThis.location ??= { protocol: 'http:' };   // printerlink reads the page's protocol, as in a browser

/** A fake printer: answers with `handler(method, url, body)` and records every request. */
async function fakePrinter(handler) {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, body, headers: req.headers });
      const [status, text] = handler(req.method, req.url, body) || [404, 'not found'];
      res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(text);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, seen, close: () => server.close() };
}

let n = 0;
const ok = (name) => { n++; console.log('ok  ', name); };

// Klipper: Moonraker's emergency stop endpoint, with the API key
{
  const p = await fakePrinter((m, u) => (m === 'POST' && u === '/printer/emergency_stop' ? [200, '{"result":"ok"}'] : null));
  const msg = await emergencyStop({ kind: 'moonraker', url: p.url, password: 'k123' });
  assert.equal(p.seen.length, 1);
  assert.equal(p.seen[0].headers['x-api-key'], 'k123');
  assert.match(msg, /FIRMWARE_RESTART/);
  p.close(); ok('moonraker: POST /printer/emergency_stop with the API key');
}
// OctoPrint: M112 through the printer command API
{
  const p = await fakePrinter((m, u) => (m === 'POST' && u === '/api/printer/command' ? [204, ''] : null));
  await emergencyStop({ kind: 'octoprint', url: p.url, password: 'oct' });
  assert.equal(p.seen.length, 1);
  assert.deepEqual(JSON.parse(p.seen[0].body), { commands: ['M112'] });
  assert.equal(p.seen[0].headers['x-api-key'], 'oct');
  assert.match(p.seen[0].headers['content-type'], /application\/json/);
  p.close(); ok('octoprint: M112 via /api/printer/command');
}
// Duet, standalone: connect, M112, disconnect
{
  const p = await fakePrinter((m, u) => (u.startsWith('/rr_connect') ? [200, '{"err":0}'] : u.startsWith('/rr_gcode') ? [200, '{"buff":200}'] : u.startsWith('/rr_disconnect') ? [200, '{"err":0}'] : null));
  const msg = await emergencyStop({ kind: 'duet', url: p.url, password: 'reprap' });
  await new Promise((r) => setTimeout(r, 50));      // the disconnect is not awaited
  assert.ok(p.seen.some((r) => r.url === '/rr_gcode?gcode=M112'), JSON.stringify(p.seen.map((r) => r.url)));
  assert.match(msg, /M999/);
  p.close(); ok('duet (standalone): rr_gcode M112');
}
// Duet, SBC mode: /machine/code with the session key
{
  const p = await fakePrinter((m, u) => (u.startsWith('/rr_connect') ? [404, ''] : u.startsWith('/machine/connect') ? [200, '{"sessionKey":"s1"}'] : u === '/machine/code' ? [200, ''] : u === '/machine/disconnect' ? [204, ''] : null));
  await emergencyStop({ kind: 'duet', url: p.url, password: 'reprap' });
  const code = p.seen.find((r) => r.url === '/machine/code');
  assert.ok(code && code.body === 'M112' && code.headers['x-session-key'] === 's1');
  p.close(); ok('duet (SBC): /machine/code M112 with the session key');
}
// a refusal is an error, not a silent success
{
  const p = await fakePrinter(() => [503, 'Klippy not ready']);
  await assert.rejects(emergencyStop({ kind: 'moonraker', url: p.url }), /did not take the emergency stop \(503/);
  p.close(); ok('a refused stop throws');
}
// no printer at the address
await assert.rejects(emergencyStop({ kind: 'moonraker', url: 'http://127.0.0.1:9' }), /Couldn't reach/);
ok('an unreachable printer throws');

console.log(`\n${n} passed`);
