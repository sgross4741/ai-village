'use strict';
// Timers: follow-ups Marshall sets for himself ("check if Coach Miller replied in 3 days") and
// recurring schedules the Sheriff sets ("weekly validation summary, Sundays 6 PM").
// A scheduler looks every few minutes; when something is due it marks it and adds an event to
// the inbox. Timers never start a run themselves. All times are New York time.
const { table } = require('./store');
const path = require('path');

const TZ = 'America/New_York';
const DAY = 864e5;
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MAX_FOLLOW_UPS = 40, MAX_SCHEDULES = 10;
const MIN_DELAY = 10 * 60e3, MAX_DELAY = 120 * DAY;

// ---------- New York wall time <-> real time (handles daylight saving) ----------
function nyWall(d) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', weekday: 'long', hour12: false })
    .formatToParts(d).map(x => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour % 24, mi: +p.minute, wd: WEEKDAYS.indexOf(p.weekday.toLowerCase()) };
}
function fromNy(y, m, d, h, mi) {
  const want = Date.UTC(y, m - 1, d, h, mi);
  let t = want + 5 * 3600e3;
  for (let i = 0; i < 3; i++) { const w = nyWall(new Date(t)); t += want - Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi); }
  const w = nyWall(new Date(t));
  if (w.h !== h || w.mi !== mi) t += 3600e3;           // a time skipped when clocks spring forward: the hour after
  return new Date(t);
}
const addDays = (w, n) => { const x = new Date(Date.UTC(w.y, w.m - 1, w.d + n)); return { y: x.getUTCFullYear(), m: x.getUTCMonth() + 1, d: x.getUTCDate(), wd: x.getUTCDay() }; };
const fmt = (date) => { const w = nyWall(date); return `${WEEKDAYS[w.wd][0].toUpperCase() + WEEKDAYS[w.wd].slice(1, 3)} ${w.y}-${String(w.m).padStart(2, '0')}-${String(w.d).padStart(2, '0')} ${String(w.h).padStart(2, '0')}:${String(w.mi).padStart(2, '0')}`; };

// "18:00", "6 PM", "6:30pm", "9am" -> [h, mi]
function parseTime(s) {
  const m = String(s || '').trim().toLowerCase().match(/^(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?$/);
  if (!m) return null;
  let h = +m[1]; const mi = +(m[2] || 0), ap = m[3] ? m[3][0] : '';
  if (ap && (h < 1 || h > 12)) return null;
  if (ap === 'p' && h < 12) h += 12;
  if (ap === 'a' && h === 12) h = 0;
  return h < 24 && mi < 60 ? [h, mi] : null;
}

// a one-time "when": "in 3 days", "in 2 hours", "tomorrow 9:00", "Monday 9am", "2026-12-04 15:30" (default time 9:00)
function parseWhen(s, now) {
  const t = String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
  let m = t.match(/^in (\d{1,3}) ?(minute|min|hour|hr|day|week)s?$/);
  if (m) return new Date(now.getTime() + +m[1] * { minute: 60e3, min: 60e3, hour: 3600e3, hr: 3600e3, day: DAY, week: 7 * DAY }[m[2]]);
  const w = nyWall(now);
  const at = (rest) => rest ? parseTime(rest) : [9, 0];
  m = t.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ t](.+))?$/);
  if (m) { const tm = at(m[4]); return tm ? fromNy(+m[1], +m[2], +m[3], ...tm) : null; }
  m = t.match(/^(today|tomorrow)(?: (.+))?$/);
  if (m) { const tm = at(m[2]); if (!tm) return null; const d = addDays(w, m[1] === 'tomorrow' ? 1 : 0); return fromNy(d.y, d.m, d.d, ...tm); }
  m = t.match(/^(?:next |on )?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)(?: (.+))?$/);
  if (m) {
    const tm = at(m[2]); if (!tm) return null;
    for (let i = 0; i <= 7; i++) { const d = addDays(w, i); const c = fromNy(d.y, d.m, d.d, ...tm); if (d.wd === WEEKDAYS.indexOf(m[1]) && c > now) return c; }
  }
  return null;
}

// a recurring "every": "Sunday 18:00", "Sundays at 6 PM", "day 7:30", "weekdays 8am", "Monday, Thursday 9:00"
function parseEvery(s) {
  const t = String(s || '').trim().toLowerCase().replace(/\s+/g, ' ').replace(/^every /, '');
  const m = t.match(/^(.+?)(?: at)? (\d{1,2}(?::\d{2})? ?(?:am|pm)?)$/);
  if (!m) return null;
  const tm = parseTime(m[2]); if (!tm) return null;
  let days;
  if (/^(day|daily|days)$/.test(m[1])) days = [0, 1, 2, 3, 4, 5, 6];
  else if (/^(weekday|weekdays)$/.test(m[1])) days = [1, 2, 3, 4, 5];
  else {
    days = m[1].split(/,| and | & /).map(x => WEEKDAYS.indexOf(x.trim().replace(/s$/, ''))).filter(x => x >= 0);
    if (!days.length || days.length !== m[1].split(/,| and | & /).length) return null;
  }
  days = [...new Set(days)].sort();
  const names = days.length === 7 ? 'Every day' : days.join() === '1,2,3,4,5' ? 'Weekdays' : days.map(d => WEEKDAYS[d][0].toUpperCase() + WEEKDAYS[d].slice(1) + 's').join(', ');
  return { days, time: tm, label: `${names} at ${String(tm[0]).padStart(2, '0')}:${String(tm[1]).padStart(2, '0')}` };
}
function nextOccurrence(rule, after) {
  const w = nyWall(after);
  for (let i = 0; i <= 8; i++) {
    const d = addDays(w, i);
    if (!rule.days.includes(d.wd)) continue;
    const c = fromNy(d.y, d.m, d.d, ...rule.time);
    if (c > after) return c;
  }
  return null;
}

function create({ home, addEvent, record = () => {}, clock = () => new Date() }) {
  const timers = table(path.join(home, 'deputy', 'timers.json'), { seq: 0, list: [], seeded: false });
  const open = (t) => t.list.filter(x => x.status === 'waiting');

  // seed the Sheriff's first schedule once (he can cancel it)
  function seed() {
    timers.update(t => {
      if (t.seeded) return;
      t.seeded = true;
      const rule = parseEvery('Sunday 18:00');
      t.list.push({ id: 's' + (++t.seq), kind: 'schedule', text: 'Write the short weekly summary for the Sheriff: RodeoAI validation progress (videos run, coach ratings, outreach), what changed, and what you recommend next.',
        every: 'Sunday 18:00', rule, label: rule.label, next: nextOccurrence(rule, clock()).toISOString(), createdBy: 'Sheriff', created: clock().toISOString(), status: 'waiting' });
    });
  }

  function addFollowUp({ when, text, by = 'Marshall', derived = false }) {
    const now = clock(), due = parseWhen(when, now);
    if (!due) throw new Error(`"${when}" isn't a time I understand (try "in 3 days", "tomorrow 9am", "Monday 9:00" or "2026-12-04 15:30")`);
    if (due - now < MIN_DELAY) throw new Error('a follow-up must be at least 10 minutes away');
    if (due - now > MAX_DELAY) throw new Error('a follow-up can be at most 120 days away');
    if (!String(text || '').trim()) throw new Error('the follow-up has no text');
    return timers.update(t => {
      if (open(t).filter(x => x.kind === 'follow_up').length >= MAX_FOLLOW_UPS) throw new Error(`there are already ${MAX_FOLLOW_UPS} open follow-ups; cancel some first`);
      const x = { id: 'f' + (++t.seq), kind: 'follow_up', text: String(text).trim().slice(0, 600), due: due.toISOString(), when: fmt(due), createdBy: by, derived, created: now.toISOString(), status: 'waiting' };
      t.list.push(x);
      return x;
    });
  }
  function addSchedule({ every, text, by = 'Sheriff', derived = false }) {
    const rule = parseEvery(every);
    if (!rule) throw new Error(`"${every}" isn't a schedule I understand (try "Sunday 18:00", "weekdays 8am" or "day 7:30")`);
    if (!String(text || '').trim()) throw new Error('the schedule has no text');
    return timers.update(t => {
      if (open(t).filter(x => x.kind === 'schedule').length >= MAX_SCHEDULES) throw new Error(`there are already ${MAX_SCHEDULES} schedules`);
      const x = { id: 's' + (++t.seq), kind: 'schedule', text: String(text).trim().slice(0, 600), every, rule, label: rule.label, next: nextOccurrence(rule, clock()).toISOString(), createdBy: by, derived, created: clock().toISOString(), status: 'waiting' };
      t.list.push(x);
      return x;
    });
  }
  function cancel(id, by) {
    return timers.update(t => {
      const x = t.list.find(y => y.id === id);
      if (!x || x.status !== 'waiting') throw new Error(`there is no open timer ${id}`);
      if (by === 'Marshall' && x.kind === 'schedule') throw new Error('only the Sheriff can cancel a schedule');
      x.status = 'cancelled'; x.cancelledBy = by; x.cancelled = clock().toISOString();
      return x;
    });
  }

  // the scheduler: due timers become inbox events (never runs). The event key makes it safe to repeat
  // after a crash: the same firing is the same event.
  function poll() {
    const now = clock(), fired = [];
    const due = timers.read().list.filter(x => x.status === 'waiting' && Date.parse(x.kind === 'schedule' ? x.next : x.due) <= now.getTime());
    for (const x of due) {
      const at = x.kind === 'schedule' ? x.next : x.due;
      const late = now.getTime() - Date.parse(at) > 30 * 60e3 ? ` (due ${fmt(new Date(at))}; the computer was off or asleep)` : '';
      const text = x.kind === 'schedule'
        ? `Scheduled (${x.label}), set by ${x.createdBy}: ${x.text}${late}`
        : `Follow-up you set on ${x.created.slice(0, 10)}: ${x.text}${late}`;
      const ev = addEvent('timer', { key: `timer:${x.id}:${at}`, text, trusted: !x.derived, data: { timer: x.id } });
      timers.update(t => {
        const y = t.list.find(z => z.id === x.id);
        if (y.kind === 'schedule') { y.lastFired = at; y.next = nextOccurrence(y.rule, now).toISOString(); }   // missed ones fire once, then on to the next
        else { y.status = 'done'; y.fired = now.toISOString(); }
        y.event = ev.id;
      });
      record({ event: ev.id, action: x.kind === 'schedule' ? 'schedule_fired' : 'follow_up_fired', by: 'helper', decision: 'added to the inbox', rule: 'a timer came due', reason: `${x.id}: ${x.text}`.slice(0, 200) });
      fired.push(x.id);
    }
    return fired;
  }
  function list() {
    const t = timers.read();
    return open(t).map(x => ({ ...x, at: x.kind === 'schedule' ? x.next : x.due, atText: fmt(new Date(x.kind === 'schedule' ? x.next : x.due)) }))
      .sort((a, b) => a.at.localeCompare(b.at));
  }
  return { seed, addFollowUp, addSchedule, cancel, poll, list, _table: timers };
}

module.exports = { create, parseWhen, parseEvery, nextOccurrence, fromNy, nyWall, fmt };
