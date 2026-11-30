'use strict';
// Tools Marshall can ASK for. Every request is Lane C (only the Sheriff approves), and a grant is
// narrow: one tool, for one role (or Marshall himself), until a date; web pages only on sites the
// Sheriff approved. Only READ tools are in the catalog: anything that sends, writes, posts or spends
// stays a request to the Sheriff (Lanes B and C). Whatever a tool brings back is untrusted.
const path = require('path');
const { table } = require('./store');

const DAY = 864e5, MAX_DAYS = 30;
const HOST = /^(?=.{4,100}$)([a-z0-9-]+\.)+[a-z]{2,}$/;

function catalog({ gmail = 'claude_ai_Gmail', calendar = 'claude_ai_Google_Calendar', drive = 'claude_ai_Google_Drive', notion = 'claude_ai_Notion' } = {}) {
  const m = (server, t) => `mcp__${server}__${t}`;
  return {
    // not a tool Marshall runs: the helper's own draft-only run, after you approve each email in the digest
    gmail_drafts: { label: 'Save approved emails to your Gmail drafts', what: 'Only after you approve each email in the digest. Drafts only: never sends, reads or deletes mail.', helperOnly: true, policy: () => ({}) },
    web_search: { label: 'Web search', what: 'Search the web (results only; it can\'t open pages).', policy: () => ({ WebSearch: {} }) },
    web_fetch: { label: 'Open web pages', what: 'Read pages, only on the sites you approve.', needsHosts: true, policy: (g) => ({ WebFetch: { hostSuffix: g.hosts } }) },
    calendar_read: { label: 'Read your calendar', what: 'Your primary calendar only; can\'t create or change events.', policy: () => ({ [m(calendar, 'list_events')]: { calendarIdIn: ['primary'] }, [m(calendar, 'get_event')]: { calendarIdIn: ['primary'] }, [m(calendar, 'search_events')]: {} }) },
    gmail_read: { label: 'Read your Gmail', what: 'Search and read emails (for example, did a coach reply). Can\'t send, draft, label or delete.', policy: () => ({ [m(gmail, 'search_threads')]: {}, [m(gmail, 'get_thread')]: {}, [m(gmail, 'get_message')]: {} }) },
    drive_read: { label: 'Read your Google Drive', what: 'Search and read files. Can\'t create, change, share or delete.', policy: () => ({ [m(drive, 'search_files')]: {}, [m(drive, 'read_file_content')]: {}, [m(drive, 'get_file_metadata')]: {} }) },
    notion_read: { label: 'Read your Notion', what: 'Search and read pages. Can\'t create, change or delete.', policy: () => ({ [m(notion, 'notion-search')]: {}, [m(notion, 'notion-fetch')]: {} }) },
  };
}

function create({ home, roles, clock = () => new Date(), servers }) {
  const CAT = catalog(servers);
  const grants = table(path.join(home, 'deputy', 'grants.json'), { seq: 0, list: [] });
  const live = (g) => g.status === 'active' && Date.parse(g.expires) > clock().getTime();

  // read a request's fields: TOOL, FOR (a role, or none for Marshall himself), DAYS, HOSTS
  function parseRequest(fields) {
    const tool = String(fields.tool || '').trim().toLowerCase();
    if (!CAT[tool]) return { inCatalog: false, why: tool ? `"${tool}" isn't in the tool catalog (${Object.keys(CAT).join(', ')}); the Sheriff would need it built` : 'no TOOL line' };
    const role = String(fields.for || fields.role || 'deputy').trim().toLowerCase();
    if (role !== 'deputy' && !roles.roles().includes(role)) return { inCatalog: false, why: `"${role}" isn't a role` };
    // "forever" (until revoked) only when the Sheriff grants it himself; Marshall can ask for at most 30 days
    const forever = /^(forever|indefinitely|until revoked|0)$/i.test(String(fields.days || '').trim()) && fields.bySheriff;
    const days = forever ? 0 : Math.min(MAX_DAYS, Math.max(1, parseInt(fields.days, 10) || 7));
    const hosts = String(fields.hosts || '').toLowerCase().split(/[\s,]+/).map(h => h.replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^\*\./, '')).filter(Boolean);
    if (CAT[tool].needsHosts) {
      if (!hosts.length) return { inCatalog: false, why: 'web_fetch needs HOSTS: the sites to allow, like usrodeo.org, prorodeo.com' };
      const bad = hosts.find(h => !HOST.test(h));
      if (bad) return { inCatalog: false, why: `"${bad}" isn't a site name` };
      if (hosts.length > 10) return { inCatalog: false, why: 'at most 10 sites per request' };
    }
    return { inCatalog: true, tool, role, days, forever: !!forever, hosts: CAT[tool].needsHosts ? [...new Set(hosts)] : [] };
  }
  const describe = (r) => `${CAT[r.tool].label} for ${r.role === 'deputy' ? 'Marshall' : `the ${r.role} role`}, ${r.forever ? 'until you revoke it' : `${r.days} day${r.days > 1 ? 's' : ''}`}${r.hosts.length ? ` (sites: ${r.hosts.join(', ')})` : ''}`;

  function grant(r, by = 'Sheriff', request = null) {
    return grants.update(t => {
      const g = { id: 'g' + (++t.seq), tool: r.tool, role: r.role, hosts: r.hosts, granted: clock().toISOString(), expires: r.forever ? '9999-12-31T00:00:00.000Z' : new Date(clock().getTime() + r.days * DAY).toISOString(), forever: !!r.forever, by, request, status: 'active' };
      t.list.push(g);
      return g;
    });
  }
  function revoke(id) {
    return grants.update(t => { const g = t.list.find(x => x.id === id); if (!g || !live(g)) throw new Error('That tool grant is not active.'); g.status = 'revoked'; g.revoked = clock().toISOString(); return g; });
  }
  const active = () => grants.read().list.filter(live);
  // the tools a run may use: grants for Marshall himself, plus grants for the roles loaded today
  function policyFor(loaded) {
    const policy = {};
    for (const g of active()) {
      if (g.role !== 'deputy' && !loaded.has(g.role)) continue;
      for (const [tool, rule] of Object.entries(CAT[g.tool].policy(g))) {
        if (tool === 'WebFetch' && policy.WebFetch) policy.WebFetch = { hostSuffix: [...new Set([...policy.WebFetch.hostSuffix, ...rule.hostSuffix])] };
        else policy[tool] = rule;
      }
    }
    return policy;
  }
  const list = () => active().map(g => ({ ...g, label: CAT[g.tool].label, what: CAT[g.tool].what }));
  // is saving approved emails to Gmail on, and for which roles? (for Marshall = any role)
  const gmailDrafts = () => active().filter(g => g.tool === 'gmail_drafts');
  const draftsAllowed = (role) => gmailDrafts().some(g => g.role === 'deputy' || g.role === role);
  const everGranted = (tool) => grants.read().list.some(g => g.tool === tool);
  const catalogText = () => Object.entries(CAT).map(([k, c]) => `${k} (${c.label}: ${c.what})`).join('; ');
  return { parseRequest, describe, grant, revoke, policyFor, list, catalogText, gmailDrafts, draftsAllowed, everGranted, CATALOG: CAT };
}

module.exports = { create, catalog };
