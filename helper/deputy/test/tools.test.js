'use strict';
// Tool requests: Marshall asks (Lane C), only the Sheriff grants, grants are narrow and expire, and
// whatever a tool brings back is untrusted. No Claude runs: a scripted Marshall.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { create } = require('../deputy');

const wait = (ms) => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 3000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await wait(20); } return false; }
const action = (type, fields, body) => `ACTION ${type}\n${Object.entries(fields).map(([k, v]) => `${k.toUpperCase()}: ${v}`).join('\n')}${body !== undefined ? `\nBODY:\n${body}` : ''}\nEND ACTION`;

function village(script, used = () => []) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'deputyT-'));
  const clock = { now: new Date('2026-12-01T15:00:00Z') };
  const calls = [];
  const d = create({ home, clock: () => clock.now, log: () => {}, notify: () => {}, gmailDraft: async () => ({ saved: true }),
    ask: async (a, sys, msg, opts) => { calls.push({ msg, tools: opts.allowTools }); if (opts.toolsUsed) opts.toolsUsed(used(calls.length)); return script(msg, calls.length); } });
  d.mem.ensure();
  const done = () => d._tables.events.read().list.every(e => e.status === 'done' || e.status === 'failed');
  return { d, clock, calls, done, actions: () => d._tables.actions.read().list.filter(a => a.status !== 'done' || a.grant), audit: () => d.audit(500) };
}
const ask = (fields) => action('open_new_tool_or_permission', { from: 'e1', why: 'need to find coaches', recommend: 'Grant for a week', ...fields });

test('Marshall asks for a tool; only the Sheriff can grant it; it works only for that role', async () => {
  const v = village((m, n) => n === 1 ? 'LOAD research' : n === 2 ? ask({ role: 'research', tool: 'web_search', for: 'research', days: 7 }) : 'NOTHING');
  v.d.addEvent('sheriff_message', { text: 'Find rodeo coaches in Texas' });
  await until(v.done);
  assert.equal(v.calls[0].tools, null, 'no tools before a grant');
  const a = v.actions().find(x => x.type === 'open_new_tool_or_permission');
  assert.equal(a.lane, 'C');
  assert.equal(a.title, 'Web search for the research role, 7 days');
  const dg = v.d.digestNow('test');
  assert.equal(dg.items[0].grantable, true); assert.match(dg.items[0].what, /^Tool request: Web search/);
  const r = await v.d.decide(a.id, 'approve');
  assert.match(r.result, /Granted g1: Web search for the research role, 7 days, until 2026-12-08/);
  assert.ok(v.audit().some(x => x.action === 'open_new_tool_or_permission' && x.decided_by === 'Sheriff' && x.decision === 'approved'));
  // research is loaded today, so the next run gets WebSearch, and nothing else
  v.d.addEvent('sheriff_message', { text: 'go on' });
  await until(() => v.calls.length === 3 && v.done());
  assert.deepEqual(v.calls[2].tools, { WebSearch: {} });
  assert.match(v.calls[2].msg, /Tools the Sheriff granted[\s\S]*web_search for research, until 2026-12-08/);
});

test('a grant for a role does nothing on a day that role isn\'t loaded', async () => {
  const v = village(() => 'NOTHING');
  v.d.sheriffTools({ grant: { tool: 'web_search', for: 'research', days: 3 } });
  v.d.addEvent('timer', { text: 'tick' });
  await until(v.done);
  assert.equal(v.calls[0].tools, null);
});

test('grants expire, and the Sheriff can revoke them', async () => {
  const v = village(() => 'NOTHING');
  const g = v.d.sheriffTools({ grant: { tool: 'calendar_read', days: 2 } });
  v.d.addEvent('timer', { text: 'a' });
  await until(v.done);
  assert.ok(Object.keys(v.calls[0].tools).some(t => /Google_Calendar__list_events/.test(t)));
  v.clock.now = new Date('2026-12-03T15:01:00Z');
  v.d.addEvent('timer', { text: 'b' });
  await until(() => v.calls.length === 2 && v.done());
  assert.equal(v.calls[1].tools, null, 'expired after 2 days');
  const g2 = v.d.sheriffTools({ grant: { tool: 'gmail_read', days: 5 } });
  v.d.sheriffTools({ revoke: g2.id });
  assert.equal(v.d.tools.list().length, 0);
  assert.throws(() => v.d.sheriffTools({ revoke: g.id }), /not active/);
});

test('web pages only on the sites the Sheriff approved', () => {
  const v = village(() => 'NOTHING');
  assert.throws(() => v.d.sheriffTools({ grant: { tool: 'web_fetch', days: 3 } }), /needs HOSTS/);
  assert.throws(() => v.d.sheriffTools({ grant: { tool: 'web_fetch', hosts: 'not a site' } }), /isn't a site name/);
  v.d.sheriffTools({ grant: { tool: 'web_fetch', hosts: 'https://www.usrodeo.org/coaches, prorodeo.com' } });
  assert.deepEqual(v.d.tools.policyFor(new Set(['deputy'])), { WebFetch: { hostSuffix: ['www.usrodeo.org', 'prorodeo.com'] } });
});

test('only read tools exist; anything else can be asked for but not granted from here', async () => {
  const v = village(() => ask({ tool: 'gmail_send' }) + '\n' + ask({ subject: 'Zapier connector' }, ) .replace('END ACTION', 'BODY:\nConnect Zapier so I can post to Instagram.\nEND ACTION'));
  v.d.addEvent('sheriff_message', { text: 'go' });
  await until(v.done);
  const [x, y] = v.actions().filter(a => a.type === 'open_new_tool_or_permission');
  assert.equal(x.grant.inCatalog, false); assert.match(x.grant.why, /isn't in the tool catalog/);
  await assert.rejects(v.d.decide(x.id, 'approve'), /can't be granted from here/);
  await assert.rejects(v.d.decide(y.id, 'approve'), /can't be granted from here/);
  await v.d.decide(y.id, 'done');
  assert.equal(v.d.tools.list().length, 0);
  assert.equal(Object.values(v.d.tools.CATALOG).length, 7);
});

test('after a run used a tool, everything Marshall requests needs the Sheriff (tool results are untrusted)', async () => {
  const v = village((m, n) => action('update_own_notes', { from: 'e1', target: 'notes/business.md' }, '- Coach list from the web'), (n) => ['WebSearch']);
  v.d.sheriffTools({ grant: { tool: 'web_search', days: 3 } });
  v.d.addEvent('sheriff_message', { text: 'search for coaches' });
  await until(v.done);
  const a = v.actions().find(x => x.type === 'update_own_notes');
  assert.equal(a.lane, 'B'); assert.equal(a.derived, true);
  assert.ok(v.audit().some(x => x.action === 'used_tools' && /WebSearch/.test(x.reason)));
});

test('Gmail drafts: on by default after start (the Sheriff asked), any role, until revoked; off means nothing goes to Gmail', async () => {
  const fs2 = require('fs'), os2 = require('os'), path2 = require('path');
  const home = fs2.mkdtempSync(path2.join(os2.tmpdir(), 'deputyG-'));
  const saved = [];
  const msgs = [];
  const draft = `ACTION gmail_draft\nFROM: e1\nTO: coach@example.com\nSUBJECT: Hi coach\nBODY:\nWould you try RodeoAI?\nEND ACTION`;
  const d = create({ home, log: () => {}, notify: () => {}, gmailDraft: async (g) => { saved.push(g); return { saved: true, link: '' }; },
    ask: async (a, s, m) => { msgs.push(m); return /The Sheriff/.test(m) ? 'NOTHING' : draft; } });
  d.start();
  const g = d.tools.gmailDrafts();
  assert.equal(g.length, 1); assert.equal(g[0].role, 'deputy'); assert.equal(g[0].forever, true);
  d.start();
  assert.equal(d.tools.gmailDrafts().length, 1, 'set up once, never again (even after a revoke)');
  d.addEvent('sheriff_message', { text: 'Write to a coach' });
  await until(() => d._tables.events.read().list.every(e => e.status === 'done'));
  assert.match(msgs[0], /Gmail drafts: ON \(for you, in any role\)/);
  const a = d._tables.actions.read().list.find(x => x.type === 'gmail_draft' && x.status === 'waiting');
  assert.ok(a, 'Marshall can prepare a draft without loading outreach');
  // the Sheriff switches it off before approving: nothing goes to Gmail
  d.sheriffTools({ revoke: g[0].id });
  const r = await d.decide(a.id, 'approve');
  assert.match(r.result, /switched off[\s\S]*nothing went to Gmail/);
  assert.equal(saved.length, 0);
  d.start();
  assert.equal(d.tools.gmailDrafts().length, 0, 'a revoke sticks across restarts');
});

test('when Gmail can\'t be reached from the background, an approved email gets an "Open in Gmail" link instead', async () => {
  const fs2 = require('fs'), os2 = require('os'), path2 = require('path');
  const home = fs2.mkdtempSync(path2.join(os2.tmpdir(), 'deputyC-'));
  const stored = [];
  const d = create({ home, log: () => {}, notify: () => {}, store: (x) => { stored.push(x); return { task: x.title }; },
    gmailDraft: async (g) => ({ saved: false, compose: `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(g.to)}`, reason: 'no connector' }),
    ask: async (a, s, m) => /The Sheriff/.test(m) ? 'NOTHING' : `ACTION gmail_draft\nFROM: e1\nTO: coach@example.com\nSUBJECT: Hi\nBODY:\nTry RodeoAI?\nEND ACTION` });
  d.start();
  d.addEvent('sheriff_message', { text: 'Write to a coach' });
  await until(() => d._tables.events.read().list.every(e => e.status === 'done'));
  const a = d._tables.actions.read().list.find(x => x.type === 'gmail_draft' && x.status === 'waiting');
  const r = await d.decide(a.id, 'approve');
  assert.equal(r.status, 'done');
  assert.match(r.result, /Open in Gmail/);
  const v = d.digestView().waiting.concat(d._tables.actions.read().list).find(x => (x.ref || x.id) === a.id);
  assert.match(d._tables.actions.read().list.find(x => x.id === a.id).compose, /mail\.google\.com\/mail\/\?view=cm.*coach%40example\.com/);
  assert.equal(stored.length, 1, 'a copy in the General Store');
});
