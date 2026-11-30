'use strict';
// Small durable tables, kept as JSON files in helper/marshall-home/deputy/.
//
// Why not a database: the village has no dependencies, and SQLite needs Node 22.13 or later,
// which the Sheriff's Mac may not have. These tables are tiny (hundreds of rows), so a file
// per table is enough. Every write goes to a temporary file, is flushed to disk, and is then
// renamed over the old file: after a crash or power cut a table is either the old version or
// the new one, never half-written.
const fs = require('fs');
const path = require('path');

function table(file, empty) {
  const read = () => {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (e) { if (e.code === 'ENOENT') return JSON.parse(JSON.stringify(empty)); throw new Error(`${path.basename(file)} is unreadable: ${e.message}`); }
  };
  const write = (value) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp';
    const fd = fs.openSync(tmp, 'w');
    try { fs.writeSync(fd, JSON.stringify(value, null, 2)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, file);
  };
  // read, change, write back: one step (the helper is a single process, so nothing interleaves)
  const update = (change) => { const v = read(); const out = change(v); write(v); return out; };
  return { read, write, update, file };
}

// append-only: lines are only ever added, never rewritten (the audit log)
function appendOnly(file) {
  return {
    add(entry) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const fd = fs.openSync(file, 'a');
      try { fs.writeSync(fd, JSON.stringify(entry) + '\n'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    },
    tail(n) {
      try { return fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).slice(-n).map(l => JSON.parse(l)); }
      catch { return []; }
    },
    file,
  };
}

module.exports = { table, appendOnly };
