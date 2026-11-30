'use strict';
// The three lanes: who may approve each kind of action. Enforced here, in the helper's code;
// Marshall's words never change a lane.
//   A: Marshall may approve alone (internal, reversible, free)
//   B: batched for the Sheriff's one-tap approval
//   C: always the Sheriff, never approved by anyone else
// Anything not in this table fails closed to C.

const LANES = {
  A: ['save_workshop_note', 'update_own_notes', 'save_research_summary', 'save_internal_draft', 'rerun_research',
      'set_follow_up', 'cancel_follow_up'],                                   // Phase 2: his own reminders
  B: ['gmail_draft', 'proposal_draft', 'offer_idea', 'drive_draft_document', 'calendar_event_proposal', 'charter_or_skill_change',
      'set_schedule'],                                                       // Phase 2: a recurring schedule uses runs every time
  C: ['send_anything_external', 'spend_money_or_credits', 'publish_anything', 'open_new_tool_or_permission', 'change_price',
      'sign_or_commit', 'touch_client_data', 'delete_anything', 'change_helper_or_gate_rules'],
};
const RULE = {
  A: 'Lane A: internal, reversible and free; Marshall may approve alone',
  B: 'Lane B: needs the Sheriff (one-tap approval in the digest)',
  C: 'Lane C: always the Sheriff; never approved by anyone else',
};

// { lane, rule, known }. untrusted: the request came from content someone else wrote
function laneFor(type, { untrusted = false } = {}) {
  const lane = Object.keys(LANES).find(l => LANES[l].includes(type));
  if (!lane) return { lane: 'C', rule: `Unknown action type "${type}": fails closed to Lane C`, known: false };
  if (untrusted && lane === 'A') return { lane: 'B', rule: 'Derived from untrusted content: raised from Lane A to Lane B', known: true };
  return { lane, rule: RULE[lane], known: true };
}

// Marshall's own approval only ever counts in Lane A
const marshallMayApprove = (lane) => lane === 'A';

module.exports = { LANES, laneFor, marshallMayApprove };
