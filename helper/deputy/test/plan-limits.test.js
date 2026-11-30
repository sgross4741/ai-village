'use strict';
// No daily run cap by default: the plan's 5-hour and weekly limits decide. When a limit is used up,
// Marshall waits for the refill instead of failing. No Claude runs.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { create } = require('../deputy');

const wait = (ms) => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 3000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await wait(20); } return false; }

function village(ask, lim = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'deputyL-'));
  const clock = { now: new Date('2026-12-01T15:00:00Z') }, logs = [];
  const d = create({ home, ask, clock: () => clock.now, limits: () => lim.value || {}, log: (f, t, text, k, x) => logs.push({ f, text, ...(x || {}) }), notify: () => {}, gmailDraft: async () => ({ saved: true }) });
  d.mem.ensure();
  return { d, clock, logs, lim, events: () => d._tables.events.read().list };
}

test('no daily run cap by default', async () => {
  let n = 0;
  const v = village(async () => { n++; return 'NOTHING'; });
  for (let i = 0; i < 40; i++) { v.d.addEvent('timer', { text: `t${i}` }); await until(() => v.events().every(e => e.status === 'done')); }
  assert.ok(n >= 40 / 20, 'ran'); assert.equal(v.events().filter(e => e.status !== 'done').length, 0);
  assert.equal(v.d.status().runCap, null);
});

test('hitting the plan limit pauses until the refill: no retries burned, nothing lost', async () => {
  const lim = {};
  let calls = 0;
  const v = village(async () => { calls++; if (calls === 1) { lim.value = { fiveHour: { status: 'rejected', utilization: 1, resetsAt: Date.parse('2026-12-01T17:00:00Z') / 1000 } }; throw new Error("Marshall couldn't answer: Claude AI usage limit reached"); } return 'SAY: Back, Sheriff.'; }, lim);
  v.d.addEvent('sheriff_message', { text: 'Draft the palettes' });
  await until(() => calls === 1 && v.events()[0].status === 'new');
  const e = v.events()[0];
  assert.equal(e.attempts, 0, 'the limit does not count as a failed try');
  assert.equal(e.notBefore, Date.parse('2026-12-01T17:01:00Z'));
  assert.ok(v.logs.some(l => l.chat === 'marshall' && /limit is used up for now[\s\S]*12:00 PM/.test(l.text)));
  assert.equal(v.d.status().pausedUntil, Date.parse('2026-12-01T17:00:00Z'));
  // while the limit is used up, nothing starts
  v.d.addEvent('timer', { text: 'tick' });
  await wait(100);
  assert.equal(calls, 1);
  // after the refill, it picks up where it left off
  v.clock.now = new Date('2026-12-01T17:02:00Z'); lim.value = { fiveHour: { status: 'allowed', utilization: 0.1 } };
  await v.d.kick();
  assert.ok(await until(() => v.events().every(x => x.status === 'done')));
  assert.equal(calls, 2);
});
