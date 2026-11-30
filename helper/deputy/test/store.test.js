'use strict';
// Marshall's work goes to the General Store, not a folder. No Claude runs.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { create } = require('../deputy');

const wait = (ms) => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 3000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await wait(20); } return false; }
const action = (type, f, body) => `ACTION ${type}\n${Object.entries(f).map(([k, v]) => `${k.toUpperCase()}: ${v}`).join('\n')}\nBODY:\n${body}\nEND ACTION`;

test('drafts, summaries and approved work go to the General Store; memory files are listed for it', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'deputyS-'));
  const stored = [], logs = [];
  const d = create({ home, log: (f, t, text) => logs.push(text), notify: () => {}, gmailDraft: async () => ({ saved: true, link: '' }),
    store: (x) => { stored.push(x); return { task: x.title }; },
    ask: async (a, s, m, o) => /The Sheriff approved/.test(m) ? 'NOTHING' : (/<skill/.test(m) ? action('gmail_draft', { from: 'e1', role: 'outreach', to: 'c@x.co', subject: 'Hello coach' }, 'Hi coach.') + '\n' : 'LOAD outreach') });
  d.mem.ensure();
  d.sheriffTools({ grant: { tool: 'gmail_drafts', days: 'forever' } });
  d.addEvent('sheriff_message', { text: 'Write to a coach' });
  await until(() => d._tables.events.read().list.every(e => e.status === 'done'));
  const a = d._tables.actions.read().list.find(x => x.type === 'gmail_draft');
  const r = await d.decide(a.id, 'approve');
  assert.match(r.result, /A copy is in the General Store/);
  assert.deepEqual(stored.map(x => [x.title, x.by]), [['Email: Hello coach', 'Marshall (outreach role)']]);
  assert.match(stored[0].text, /To: c@x\.co[\s\S]*Hi coach/);
  assert.equal(fs.existsSync(path.join(home, 'deputy/approved')), false, 'no stray folder');
  assert.deepEqual(d.memoryFiles().map(f => f.path).slice(0, 3), ['instructions.md', 'index.md', 'reported.md']);
});
