'use strict';
// Regression (2026-11-30): the Digest button said (4) but the panel showed nothing, and "Digest now"
// did nothing. Requests not yet in a digest were hidden, and "Digest now" obeyed the daily cap.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { create } = require('../deputy');

const wait = (ms) => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 3000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await wait(20); } return false; }
const action = (type, f, body) => `ACTION ${type}\n${Object.entries(f).map(([k, v]) => `${k.toUpperCase()}: ${v}`).join('\n')}\nBODY:\n${body}\nEND ACTION`;

test('every waiting request is visible, and Digest now works even after the daily cap', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'deputyV-'));
  const d = create({ home, log: () => {}, notify: () => {}, gmailDraft: async () => ({ saved: true }), settings: () => ({ deputy: { itemsPerDay: 2 } }),
    ask: async (a, s, m, o) => { o.toolsUsed && o.toolsUsed(['WebSearch']); return [1, 2, 3, 4, 5, 6].map(i => action('save_internal_draft', { from: 'e1', subject: `goround color palette ${i}` }, 'palette')).join('\n'); } });
  d.mem.ensure();
  d.sheriffTools({ grant: { tool: 'web_search', days: 3 } });
  d.addEvent('sheriff_message', { text: 'Draft color palettes for Goround' });
  await until(() => d._tables.events.read().list.every(e => e.status === 'done'));
  // after a web search, his own Lane A drafts need the Sheriff (Lane B)
  assert.equal(d.status().waiting, 6);
  assert.equal(d.digestNow('07:00').items.length, 2, 'the scheduled digest respects the daily cap');
  assert.equal(d.digestNow('20:00'), null, 'cap reached: nothing more is pushed');
  const v = d.digestView();
  assert.equal(v.waiting.length, 6, 'but the panel lists every waiting request');
  assert.equal(v.waiting.filter(w => w.notYetSent).length, 4);
  assert.match(v.waiting[0].raised, /untrusted/);
  const asked = d.digestNow('on request');
  assert.equal(asked.items.length, 4, 'Digest now gathers what is waiting, cap or not');
});

test('Marshall sees each waiting request\'s lane and why', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'deputyV-'));
  const msgs = [];
  const d = create({ home, log: () => {}, notify: () => {}, gmailDraft: async () => ({ saved: true }),
    ask: async (a, s, m) => { msgs.push(m); return msgs.length === 1 ? action('save_internal_draft', { from: 'e1', subject: 'Palettes' }, 'x') : 'NOTHING'; } });
  d.mem.ensure();
  d.addEvent('validation_result', { text: 'coach note' });
  await until(() => d._tables.events.read().list.every(e => e.status === 'done'));
  d.addEvent('sheriff_message', { text: 'where are the palettes?' });
  await until(() => msgs.length === 2 && d._tables.events.read().list.every(e => e.status === 'done'));
  assert.match(msgs[1], /Waiting on the Sheriff in his digest[^\n]*save_internal_draft "Palettes" \(Lane B: Derived from untrusted content/);
});
