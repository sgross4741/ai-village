# Deputy Marshall: one always-on agent

Since 2026-11-30 the village runs a single agent, **Marshall, your Deputy**. The ten townspeople are parked (their charters are in `archive/agents/`); in Phase 3 they come back as role skills Marshall loads when a job needs one.

Design: Anthropic's "Building always-on agents" (inbox, timers, memory, permissions, outbox), with one agent and skills instead of a router and subagents.

## How a run happens

1. **Something arrives** in the inbox: your message, a timer, your answer to one of his requests, results coming in. The helper writes it down and answers at once.
2. **One worker** (never two) takes everything waiting and gives it to Marshall in **one run**. Anything arriving mid-run waits for the next run. Your taps in the digest wait a minute so several go into one run.
3. Marshall answers with words only (he has no tools). The run ends one of three ways: he **sends** you something (in chat, or a line for your digest), **nothing** needs sending, or he **asks** for something with an ACTION, which waits for you without blocking him.
4. The helper checks each ACTION against the **lane table** and acts by its rules, not by what Marshall says. Every decision goes into the audit log.

Crash-safe: an event is marked done only after its run finishes, so if the helper or your Mac stops mid-run, it's picked up again at restart. Each message from the page carries an id, so a resent message is one event. The same request twice in 3 days is done once.

## The lanes (in code: `lanes.js`)

| Lane | Who approves | Action types |
|---|---|---|
| **A** | Marshall alone (internal, reversible, free) | save_workshop_note, update_own_notes, save_research_summary, save_internal_draft, rerun_research, set_follow_up, cancel_follow_up |
| **B** | You, one tap in the digest | gmail_draft, proposal_draft, offer_idea, drive_draft_document, calendar_event_proposal, charter_or_skill_change, set_schedule |
| **C** | Always you; the helper never does these | send_anything_external, spend_money_or_credits, publish_anything, open_new_tool_or_permission, change_price, sign_or_commit, touch_client_data, delete_anything, change_helper_or_gate_rules |

- An unknown type is Lane C. Marshall's own approval only counts in Lane A.
- Anything based on content someone else wrote (emails, pages, files, coach notes) is raised from Lane A to at least Lane B. That content reaches Marshall only inside the run's message, fenced as `<untrusted_content>`, never in his instructions.
- What approval does in Lane B: **gmail_draft** saves a draft to your Gmail through a locked-down run whose only tool is `create_draft` (you send it). **proposal_draft, offer_idea** are saved in `marshall-home/deputy/approved/`. **drive_draft_document** and **calendar_event_proposal** are saved there too (Marshall has no Drive or calendar access; you add them). **charter_or_skill_change** updates his standing rules (`memory/instructions.md`).
- Lane C items show in the digest with **Done (I did it)** and **Reject**.

## Timers (`timers.js`)

- **Follow-ups** are reminders Marshall sets for himself (Lane A), like "Did Coach Miller reply?" in 3 days. When one comes due, he gets it as an inbox event and decides what to do. He can't see your email, so for coaches he asks you in one digest line.
- **Schedules** repeat. You set them in the Digest panel's **Timers** tab ("Sunday 18:00", "weekdays 8am", "day 7:30", "Monday, Thursday 9:00"), or Marshall proposes one (Lane B: each firing uses a run). The first one is already set: the weekly summary, **Sundays 18:00**. Cancel any timer there too; Marshall can cancel his follow-ups but never your schedules.
- **The scheduler** looks every 5 minutes. A due timer is marked and becomes an inbox event; it never starts a run itself. A schedule missed while your Mac slept fires once, late, then moves to its next time. The same firing can't be added twice, even after a crash.
- All times are New York time, including daylight saving changes. Follow-ups: at least 10 minutes and at most 120 days away; at most 40 open follow-ups and 10 schedules.

## Memory (`helper/marshall-home/memory/`)

- Loaded every run: `instructions.md` (standing rules and your preferences; changes need your approval), `index.md` (pointers), `reported.md` (what you've already been told; the helper adds a line for each digest item).
- Read on demand (Marshall asks with READ lines): `notes/` and `progress/`.
- Limit: 12 KB for the three always-loaded files. Over 85%, a digest line says so once a day; over the limit, the oldest `reported.md` lines are left out of the run (never your rules).

## Digests

- At **7:00**, **12:30** (only if something's waiting) and **20:00** New York time, and only when something needs you; a quiet day sends nothing. If your Mac was asleep, the latest missed one comes when it wakes.
- "Handled for you: N" (with the audit log one click away), then at most **7 items**, most important first, each one line: what, why, Marshall's recommendation, and the buttons. The rest carry to the next digest.
- At most **15 items a day** reach you, and at most **30 Marshall runs a day** (shown under the health bar). Change them in `marshall-home/settings.json`: `"deputy": { "itemsPerDay": 15, "runsPerDay": 30 }`.

## Files (`helper/marshall-home/deputy/`)

`events.json` (the inbox), `timers.json` (follow-ups and schedules), `actions.json` (requests and decisions), `outbox.json`, `digests.json`, `state.json` (counters), `runs.json` (Marshall's last 60 answers, for checking), `audit.jsonl` (append-only: time, event, role, action, lane, decided by, decision, rule, reason). Each table is a JSON file written safely (temp file, flush, rename), so no database or new dependency is needed.

## Tests

```bash
node --test helper/deputy/test/*.test.js
```

They use a scripted stand-in for Marshall: no Claude runs, nothing used from your plan.
