'use strict';
// Roles: the old townspeople's charters as skills Marshall loads only when a job needs one.
// Skills don't restrict anything by themselves, so what each role may REQUEST is here, in code.
// Every ACTION names its role; the helper checks it against this table before the lanes.
const fs = require('fs');
const path = require('path');
const { LANES } = require('./lanes');

const OWN = ['update_own_notes', 'save_workshop_note', 'save_internal_draft', 'set_follow_up', 'cancel_follow_up'];
const ROLE_ACTIONS = {
  // Marshall himself, with no role loaded: his memory, his reminders, and asking the Sheriff
  deputy: [...OWN, 'charter_or_skill_change', 'set_schedule', 'calendar_event_proposal'],
  research: ['save_research_summary', 'rerun_research', 'save_internal_draft', 'update_own_notes', 'set_follow_up', 'cancel_follow_up'],
  outreach: ['gmail_draft', 'proposal_draft', 'save_internal_draft', 'update_own_notes', 'set_follow_up', 'cancel_follow_up'],   // the only role with Gmail drafts
  product: ['save_internal_draft', 'save_workshop_note', 'drive_draft_document', 'proposal_draft', 'update_own_notes', 'set_follow_up'],
  analyst: ['save_research_summary', 'save_internal_draft', 'drive_draft_document', 'update_own_notes', 'set_follow_up'],
  sales: ['proposal_draft', 'offer_idea', 'save_internal_draft', 'update_own_notes', 'set_follow_up'],
  delivery: ['save_internal_draft', 'update_own_notes', 'set_follow_up'],
  client_success: ['save_internal_draft', 'update_own_notes', 'set_follow_up'],
  partnerships: ['offer_idea', 'save_internal_draft', 'update_own_notes', 'set_follow_up'],
  finance: ['save_internal_draft', 'update_own_notes'],
  legal: ['save_research_summary', 'save_internal_draft', 'update_own_notes'],
};

function create({ overrideDir }) {
  const dir = path.join(__dirname, 'skills');
  const file = (role) => {
    const own = overrideDir && path.join(overrideDir, role, 'SKILL.md');
    return own && fs.existsSync(own) ? own : path.join(dir, role, 'SKILL.md');
  };
  const meta = (role) => {
    const text = fs.readFileSync(file(role), 'utf8');
    const fm = (text.match(/^---\n([\s\S]*?)\n---/) || [])[1] || '';
    const get = (k) => ((fm.match(new RegExp(`^${k}:\\s*(.*)$`, 'm')) || [])[1] || '').trim();
    return { role, description: get('description'), status: get('status') || 'parked', wake: get('wake_condition'), charter: get('charter'), text };
  };
  const roles = () => Object.keys(ROLE_ACTIONS).filter(r => r !== 'deputy' && fs.existsSync(path.join(dir, r, 'SKILL.md')));
  // the short list in every run: name, status, when to load
  const index = () => roles().map(r => { const m = meta(r); return `- ${r} (${m.status}): ${m.description}`; }).join('\n');
  // may this role request this action? Lane C requests only ask the Sheriff, so any role may raise them
  function allowed(role, type) {
    if (!ROLE_ACTIONS[role]) return { ok: false, why: `"${role}" isn't a role` };
    if (LANES.C.includes(type) || !Object.values(LANES).some(l => l.includes(type))) return { ok: true };   // C (or unknown, which becomes C)
    if (ROLE_ACTIONS[role].includes(type)) return { ok: true };
    const who = Object.keys(ROLE_ACTIONS).filter(r => ROLE_ACTIONS[r].includes(type));
    return { ok: false, why: `the ${role} role can't request ${type}${who.length ? ` (roles that can: ${who.join(', ')})` : ''}` };
  }
  // an approved change to a skill's text (never to what it may request: that's in this file)
  function writeOverride(role, text) {
    if (!roles().includes(role)) throw new Error(`"${role}" isn't a role`);
    const f = path.join(overrideDir, role, 'SKILL.md');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, String(text).trim() + '\n');
    return path.relative(path.dirname(overrideDir), f);
  }
  return { roles, meta, index, allowed, writeOverride };
}

module.exports = { create, ROLE_ACTIONS };
