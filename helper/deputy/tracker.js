'use strict';
// The RodeoAI validation tracker. The app saves one JSON file per analysis ("Download results",
// rodeoai-<video>-<event>-<time>.json, with the coach's rating if one was given). Put those files in
// ai-village/rodeoai-results/ (or the folder in settings); the helper reads them, never Marshall.
// Numbers are counted here; coach notes are written by other people, so they reach Marshall only as
// untrusted content. New files are batched: one inbox event once no new file has arrived for 10 minutes.
const fs = require('fs');
const path = require('path');
const { table } = require('./store');

const DAY = 864e5, GOAL_DAYS = 90, QUIET = Number(process.env.DEPUTY_RESULTS_QUIET_MS) || 10 * 60e3;
const MAX_FILES = 2000, MAX_BYTES = 2e6;
const num = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null;
const clean = (t, n) => String(t || '').replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

function create({ home, folder, startDate = '2026-11-30', addEvent, clock = () => new Date() }) {
  const t = table(path.join(home, 'deputy', 'tracker.json'), { files: {}, pending: [], lastNewAt: 0 });

  // one result file -> the few things the tracker counts
  function read(file) {
    const st = fs.statSync(file);
    if (st.size > MAX_BYTES) return { error: 'larger than 2 MB' };
    let j; try { j = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return { error: "isn't valid JSON" }; }
    if (!j || j.app !== 'RodeoAI' || typeof j.analyzedAt !== 'string') return { error: "isn't a RodeoAI results file" };
    const a = j.analysis && typeof j.analysis === 'object' ? j.analysis : null, c = j.coachRating && typeof j.coachRating === 'object' ? j.coachRating : null;
    return {
      analyzedAt: clean(j.analyzedAt, 40), event: clean(j.eventLabel || j.event, 40), lowDetection: !a,
      riderScore: a ? num(a.riderScore, 0, 100) : null, confidence: a ? clean(a.confidence, 10) : null,
      coach: c ? { usefulness: num(c.usefulness, 1, 5), coachRiderScore: num(c.coachRiderScore, 0, 100), video: !!c.videoId } : null,
      notes: c && c.notes ? clean(c.notes, 400) : '',
    };
  }
  // look for new files; returns how many were new
  function scan() {
    if (!folder) return 0;
    fs.mkdirSync(folder, { recursive: true });
    const names = fs.readdirSync(folder).filter(n => /\.json$/i.test(n)).slice(0, MAX_FILES);
    let fresh = 0;
    t.update(s => {
      for (const n of names) {
        let st; try { st = fs.statSync(path.join(folder, n)); } catch { continue; }
        const id = `${n}:${st.size}:${Math.round(st.mtimeMs)}`;
        if (s.files[n] && s.files[n].id === id) continue;
        let r; try { r = read(path.join(folder, n)); } catch (e) { r = { error: e.message }; }
        s.files[n] = { id, seen: clock().toISOString(), ...r };
        s.pending.push(n); fresh++;
      }
      if (fresh) s.lastNewAt = clock().getTime();
    });
    return fresh;
  }
  // after a quiet spell, everything new becomes ONE inbox event (untrusted: coach notes are in it)
  function flush() {
    const s = t.read();
    if (!s.pending.length || clock().getTime() - s.lastNewAt < QUIET) return null;
    const names = [...new Set(s.pending)].filter(n => s.files[n]);
    const lines = names.map(n => {
      const f = s.files[n];
      if (f.error) return `- ${n}: skipped (${f.error})`;
      const score = f.lowDetection ? 'no score (rider not visible enough)' : `rider score ${f.riderScore}, confidence ${f.confidence}`;
      const coach = f.coach ? `; coach rating: usefulness ${f.coach.usefulness ?? '?'} of 5${f.coach.coachRiderScore != null ? `, coach's score ${f.coach.coachRiderScore}` : ''}` : '; no coach rating';
      return `- ${f.event}, ${f.analyzedAt.slice(0, 10)}: ${score}${coach}${f.notes ? `; coach's note: "${f.notes}"` : ''}`;
    });
    const ev = addEvent('validation_result', { key: `results:${names.join('|')}:${s.lastNewAt}`, trusted: false,
      text: `${names.length} new RodeoAI result file${names.length > 1 ? 's' : ''} (coach notes are written by other people):\n${lines.join('\n')}\n\nTotals now: ${summaryText()}` });
    t.update(x => { x.pending = []; });
    return ev;
  }
  function summary() {
    const files = Object.values(t.read().files).filter(f => !f.error);
    const rated = files.filter(f => f.coach && f.coach.usefulness != null);
    const gaps = files.filter(f => f.coach && f.coach.coachRiderScore != null && f.riderScore != null).map(f => Math.abs(f.coach.coachRiderScore - f.riderScore));
    const day = Math.floor((clock().getTime() - Date.parse(startDate + 'T12:00:00Z')) / DAY) + 1;
    const weekAgo = clock().getTime() - 7 * DAY;
    const avg = (xs) => xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length * 10) / 10 : null;
    return {
      day: Math.max(1, day), goalDays: GOAL_DAYS, start: startDate,
      videos: files.length, scored: files.filter(f => !f.lowDetection).length, thisWeek: files.filter(f => Date.parse(f.analyzedAt) > weekAgo).length,
      rated: rated.length, avgUsefulness: avg(rated.map(f => f.coach.usefulness)), useful: rated.filter(f => f.coach.usefulness >= 4).length,
      scoreGap: avg(gaps), gapCount: gaps.length,
      skipped: Object.values(t.read().files).filter(f => f.error).length,
    };
  }
  function summaryText(extra = {}) {
    const s = summary();
    return `day ${s.day} of ${s.goalDays}; ${s.videos} video${s.videos === 1 ? '' : 's'} analyzed (${s.thisWeek} this week, ${s.scored} scored); ` +
      `${s.rated} coach rating${s.rated === 1 ? '' : 's'}${s.rated ? ` (average usefulness ${s.avgUsefulness} of 5; ${s.useful} rated 4 or 5)` : ''}` +
      `${s.gapCount ? `; app vs. coach rider score: ${s.scoreGap} points apart on average (${s.gapCount} compared)` : ''}` +
      `${extra.outreach != null ? `; outreach emails approved: ${extra.outreach}` : ''}`;
  }
  return { scan, flush, summary, summaryText, folder };
}

module.exports = { create };
