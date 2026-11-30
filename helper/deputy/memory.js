'use strict';
// Marshall's memory: plain files in helper/marshall-home/memory/, outside any run.
//   Loaded every run (kept lean):  instructions.md, index.md, reported.md
//   Read on demand (READ lines):   notes/*.md, progress/*.md
// Only the helper writes here. Marshall asks with actions; instructions.md changes need the Sheriff.
const fs = require('fs');
const path = require('path');

const ALWAYS = ['instructions.md', 'index.md', 'reported.md'];
const ALWAYS_MAX = Number(process.env.DEPUTY_MEMORY_MAX) || 12000;   // characters, all three together
const WARN_AT = 0.85;
const REPORTED_KEEP = 80;                                            // lines kept in reported.md; older ones move to notes/

function create(dir) {
  const seed = path.join(__dirname, 'memory-seed');
  const ensure = () => {
    fs.mkdirSync(path.join(dir, 'notes'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'progress'), { recursive: true });
    for (const f of ALWAYS) if (!fs.existsSync(path.join(dir, f))) fs.copyFileSync(path.join(seed, f), path.join(dir, f));
  };
  // a safe path inside memory/, or null. kind: 'read' | 'write'
  const resolve = (rel, kind) => {
    rel = String(rel || '').trim().replace(/^\.?\//, '');
    if (!/^(notes|progress)\/[a-z0-9][a-z0-9._-]{0,60}\.md$|^(index|reported|instructions)\.md$/i.test(rel)) return null;
    if (kind === 'write' && /^instructions\.md$/i.test(rel)) return null;     // only with the Sheriff's approval (applyApproved)
    return path.join(dir, rel);
  };
  const read = (rel) => { const f = resolve(rel, 'read'); if (!f) return null; try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
  const size = () => ALWAYS.reduce((n, f) => n + (read(f) || '').length, 0);
  function alwaysLoaded() {
    ensure();
    const parts = ALWAYS.map(f => [f, read(f)]);
    let total = parts.reduce((n, [, t]) => n + t.length, 0);
    // over the limit: drop the oldest "already told" lines first; never cut the standing rules
    const rep = parts.find(([f]) => f === 'reported.md');
    while (total > ALWAYS_MAX && rep[1].includes('\n- ')) {
      const cut = rep[1].indexOf('\n- '), next = rep[1].indexOf('\n- ', cut + 3);
      const before = rep[1].length;
      rep[1] = next > 0 ? rep[1].slice(0, cut) + rep[1].slice(next) : rep[1].slice(0, cut);
      total -= before - rep[1].length;
    }
    return { text: parts.map(([f, t]) => `### ${f}\n${t.trim()}`).join('\n\n'), size: size(), max: ALWAYS_MAX, warn: size() >= ALWAYS_MAX * WARN_AT };
  }
  // write a memory file for Marshall (Lane A). mode: append | replace
  function write(rel, text, mode = 'append', { allowInstructions = false } = {}) {
    ensure();
    const f = allowInstructions && /^instructions\.md$/i.test(String(rel).trim()) ? path.join(dir, 'instructions.md') : resolve(rel, 'write');
    if (!f) throw new Error(`"${rel}" isn't a memory file Marshall can write (notes/<name>.md, progress/<name>.md, index.md or reported.md).`);
    text = String(text || '').trim();
    if (!text) throw new Error('Nothing to write.');
    if (mode === 'replace') fs.writeFileSync(f, text + '\n');
    else fs.appendFileSync(f, (fs.existsSync(f) && !fs.readFileSync(f, 'utf8').endsWith('\n') ? '\n' : '') + text + '\n');
    return path.relative(dir, f);
  }
  // the helper records what reached the Sheriff
  function noteReported(lines) {
    ensure();
    const f = path.join(dir, 'reported.md');
    fs.appendFileSync(f, lines.map(l => `- ${l}`).join('\n') + '\n');
    const all = fs.readFileSync(f, 'utf8').split('\n');
    const items = all.filter(l => l.startsWith('- '));
    if (items.length > REPORTED_KEEP) {
      const old = items.slice(0, items.length - REPORTED_KEEP);
      fs.appendFileSync(path.join(dir, 'notes', 'reported-older.md'), old.join('\n') + '\n');
      const keep = new Set(items.slice(-REPORTED_KEEP));
      fs.writeFileSync(f, all.filter(l => !l.startsWith('- ') || keep.has(l)).join('\n'));
    }
  }
  const list = () => { ensure(); return ['notes', 'progress'].flatMap(d => fs.readdirSync(path.join(dir, d)).filter(n => n.endsWith('.md')).map(n => `${d}/${n}`)); };
  return { ensure, read, write, alwaysLoaded, noteReported, list, resolve, dir, ALWAYS_MAX };
}

module.exports = { create, ALWAYS_MAX };
