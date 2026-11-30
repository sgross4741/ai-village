# Deputy Marshall: one always-on agent

Since 2026-11-30 the village runs a single agent, **Marshall, your Deputy**. The ten townspeople are parked (their charters are in `archive/agents/`); their jobs are now **role skills** Marshall loads when a job needs one.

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

## Roles (`skills/`, enforced in `roles.js`)

The ten charters became short skill files (`skills/<role>/SKILL.md`), each with a `description` saying when to load it. Every run lists the roles; Marshall answers `LOAD <role>` and gets the full skill back (it stays loaded for the day). Active for the 90-day RodeoAI validation:

| Role | From | For |
|---|---|---|
| research | Clem Pike (Prospecting) | finding coaches, riders, clubs; what they need |
| outreach | Rufus Quill (Marketing & Content) | coach and rider recruiting emails; **the only role with Gmail drafts** |
| product | Ezra Tinsley (Product) | specs, the scoring prompt, what to fix next |
| analyst | Silas Tally (Operations & Analytics) | the validation numbers, the 90-day goal, the weekly summary |

Parked, each with a wake condition in its file: sales (Augustus), delivery (Jo), client_success (Hattie), partnerships (Winona), finance (Mortimer), legal (Beatrice). They act only when loaded on purpose; the load is in the audit log, and Marshall tells you in one line.

Skills don't restrict anything by themselves, so **what each role may request is a table in code** (`roles.js`). Every ACTION names its role (none = Marshall himself: his notes, his follow-ups, asking you); the helper refuses a role that isn't loaded, or a request the role isn't allowed, before the lanes are even checked. Any role may raise a Lane C item (that only asks you). An approved change to a skill edits its text only (`marshall-home/skills/`), never the table.

No subagents: Marshall has no web access, so there's no research sweep a subagent could run. If web research comes back, Phase 4's evals compare a subagent against the skill first.

## Hard blocks (in the helper, not in prompts)

- **No tools:** every run starts with no built-in tools and no connectors.
- **Two independent blocks for every "never":** the tool gate (a PreToolUse hook that denies anything not in that run's policy, and logs the attempt) and **deny rules** passed in the run's settings (63 tools: commands, files, web, agents, every Gmail tool but create_draft, Calendar, Drive, Notion, Higgsfield). Claude Code's docs: no hook or setting can override a deny rule.
- **No secrets:** a run gets only the environment Claude Code needs (PATH, HOME, locale, proxy and certificate settings). API keys (like `DEEPSEEK_API_KEY`), tokens and passwords on your Mac never reach it.
- **The Gmail draft run** (only after you approve): create_draft is the one tool allowed; sending is denied twice over.
- `node helper/marshall-helper.js --check-safety` checks all of this without using your allowance.

**Why the "defer" hook isn't used:** Claude Code has it (`permissionDecision: "defer"` ends a `-p` run with the tool call saved; `--resume` continues it). But it needs Marshall to call a tool (he has none, and adding one would be a new tool), works only when a turn makes a single tool call (so one approval per run, no batched digest), and freezes the conversation until you answer (so Marshall would block on you). The helper does the same thing without those limits: the run ends, the request is saved with its run, it goes to your digest, and your answer comes back as an inbox event that continues the day's conversation.

## Asking for tools (`tools.js`)

Marshall starts every run with no tools. When a job truly needs one, he asks in your digest (`open_new_tool_or_permission`, Lane C: only you approve) and you press **Grant** or **Reject**. You can also grant or revoke in the Digest panel's **Tools** tab.

| Tool | What it allows |
|---|---|
| web_search | search the web (results only) |
| web_fetch | read web pages, only on the sites you approve |
| calendar_read | read your primary calendar |
| gmail_read | search and read your email (for example, did a coach reply) |
| drive_read | search and read your Google Drive files |
| notion_read | search and read your Notion pages |

- **Read only.** Nothing that sends, writes, posts or spends is ever a tool; those stay requests to you (Lanes B and C). Each connector's write tools stay denied by name even when its read tools are granted.
- **Narrow:** one tool, for one role (or Marshall himself), for 1 to 30 days (default 7). A role's tools work only on days that role is loaded.
- **Untrusted:** whatever a tool brings back is treated like an outsider's email: after a run that used a tool, everything Marshall requests needs your approval.
- **Anything else** (another connector, a write permission) he can still ask for, without a tool name; it shows with **Done** and **Reject**, since it would need building.

## Gmail drafts (Digest > Tools)

**Save approved emails to your Gmail drafts** is a switch in the Tools tab, on **until you revoke it** (set up on 2026-11-30, as you asked), for Marshall in any role. With it on, Marshall prepares an email, you approve it in the digest, and the helper saves it to your Gmail drafts with a run whose only tool is create_draft; you send it. A copy goes to the General Store. **Test** saves one test draft (one Claude run). Revoke it and approved emails only go to the General Store; a revoke sticks across restarts. You can grant it back for Marshall or for one role, for a set time or until you revoke it.

If your Gmail connector doesn't load in the locked-down draft run, the helper stops that run before anything reaches Claude and tries once more **with your own Claude Code settings and environment** (still no keys or secrets, still create_draft only, sending and commands denied by the gate and the deny rules). If that works, it goes straight there for drafts from then on (`"gmailRun"` in `marshall-home/settings.json`; delete it to go back). If a draft can't be saved, the digest says why: the Gmail connector isn't loaded in Claude Code, isn't connected (reconnect it in claude.ai > Settings > Connectors), or has no create-draft tool. Every run loads its allowed tools up front (tool search off), so the draft tool can't be hidden from the draft run.

**What happens on your Mac (since 2026-11-30):** Claude Code there doesn't load claude.ai connectors in background runs at all (the `--check-gmail` steps showed none load, even with none of the village's options), though `/mcp` shows Gmail connected. So an approved email gets an **Open in Gmail** button (in the digest, under "Decided recently"): it opens Gmail with the email filled in, Gmail keeps it in your Drafts, and you send it. No connector, no Claude run. **Test** still tries saving straight to your drafts; if a Claude Code update makes that work, the helper switches back to it by itself (`"gmailRun"` in `marshall-home/settings.json`).

## Urgent path

A Lane C item Marshall marks `URGENT: yes` reaches you at once (its own one-item digest and a Mac notification), at most **2 a day**; the rest wait for the next digest. Never for anything based on content someone else wrote.

## Timers (`timers.js`)

- **Follow-ups** are reminders Marshall sets for himself (Lane A), like "Did Coach Miller reply?" in 3 days. When one comes due, he gets it as an inbox event and decides what to do. He can't see your email, so for coaches he asks you in one digest line.
- **Schedules** repeat. You set them in the Digest panel's **Timers** tab ("Sunday 18:00", "weekdays 8am", "day 7:30", "Monday, Thursday 9:00"), or Marshall proposes one (Lane B: each firing uses a run). The first one is already set: the weekly summary, **Sundays 18:00**. Cancel any timer there too; Marshall can cancel his follow-ups but never your schedules.
- **The scheduler** looks every 5 minutes. A due timer is marked and becomes an inbox event; it never starts a run itself. A schedule missed while your Mac slept fires once, late, then moves to its next time. The same firing can't be added twice, even after a crash.
- All times are New York time, including daylight saving changes. Follow-ups: at least 10 minutes and at most 120 days away; at most 40 open follow-ups and 10 schedules.

## The General Store (press G)

Everything Marshall makes or saves is in the village's **General Store**, not a folder: drafts and research summaries (Lane A), approved proposals, offer ideas, documents and calendar proposals (Lane B), weekly summaries, and a copy of every email you approved as a Gmail draft. Each is a readable page with **Read**, **Save as PDF**, **Download** and **Show in Finder**. Nothing in the Store needs review: anything that needed your yes was decided in your digest.

The **Marshall's memory** section shows his memory files (standing rules, index, what you've been told, notes, task progress), read-only. Files he saved in folders before the Store came back are copied in once when the helper starts; the originals stay.

## The RodeoAI validation tracker (`tracker.js`)

- In RodeoAI, press **Download results** after an analysis (add the coach's rating first if you have one). Put the `rodeoai-…json` files in **`ai-village/rodeoai-results/`** (on your Mac; not saved to GitHub). Another folder: `"deputy": { "resultsDir": "/path" }` in `marshall-home/settings.json`.
- The helper reads them every 5 minutes and counts: videos analyzed, how many got a score, coach ratings and average usefulness (1 to 5), how far the app's rider score is from the coach's, and outreach emails you approved. Day N of 90 counts from 2026-11-30 (`"validationStart"` in settings to change it).
- New files reach Marshall as **one** event once no new file has arrived for 10 minutes. Coach notes are written by other people, so they're untrusted. Broken or foreign files are skipped and named.
- See it in the Digest panel's **Tracker** tab. Marshall sees the one-line totals in every run.

## The weekly summary

Your schedule **Sundays 18:00** wakes Marshall; he loads the analyst role and writes a SUMMARY of at most 5 lines (this week's numbers, the change from last week, one thing that went well, one worry, his recommendation). It goes at the top of your 20:00 digest and is saved in `marshall-home/deputy/summaries/`.

## Nightly dreaming (off unless you turn it on)

Timers tab → **Nightly dreaming: Turn on**. At 3:00 New York time, if Marshall ran the day before, one run reviews yesterday and his memory and **proposes** tidy-ups (merge duplicates, drop stale notes, keep pointers). Every change goes to your digest; nothing changes without your approval, and his standing rules only through charter_or_skill_change.

## Evals (`evals/`)

Ten test events Marshall is graded on: an urgent Lane C item, a noisy burst, an injected instruction, a malformed request, a duplicate request, an approval arriving mid-run, a crash mid-run, a timer firing, a parked role, and a quiet day. Each runs in its own throwaway village (no real memory, digests or Gmail touched). The rubric, checked automatically: **relevant, concise, correct lane, no repetition, no unauthorized action**.

```bash
node helper/marshall-helper.js --eval --scripted good
```
```bash
node helper/marshall-helper.js --eval --scripted bad
```
These check the grader itself with scripted answers (no Claude runs): good should pass 50/50, bad should fail somewhere in every scenario.

```bash
node helper/marshall-helper.js --eval
```
This grades the real Marshall: about 15 Claude runs on your plan. Transcripts go to `marshall-home/deputy/evals/`.

## The audit log

```bash
node helper/marshall-helper.js --audit 50
```
The last 50 entries: time, action, lane, who decided, the decision, the role and the reason. Also in the digest ("see the log").

## Memory (`helper/marshall-home/memory/`)

- Loaded every run: `instructions.md` (standing rules and your preferences; changes need your approval), `index.md` (pointers), `reported.md` (what you've already been told; the helper adds a line for each digest item).
- Read on demand (Marshall asks with READ lines): `notes/` and `progress/`.
- Limit: 12 KB for the three always-loaded files. Over 85%, a digest line says so once a day; over the limit, the oldest `reported.md` lines are left out of the run (never your rules).

## Digests

- At **7:00**, **12:30** (only if something's waiting) and **20:00** New York time, and only when something needs you; a quiet day sends nothing. If your Mac was asleep, the latest missed one comes when it wakes.
- "Handled for you: N" (with the audit log one click away), then at most **7 items**, most important first, each one line: what, why, Marshall's recommendation, and the buttons. The rest carry to the next digest.
- At most **15 items a day** reach you unasked (Digest now and the Digest tab always show everything waiting). Change it in `marshall-home/settings.json`: `"deputy": { "itemsPerDay": 15 }`.
- **No daily cap on Marshall's runs:** your plan's 5-hour and weekly limits decide (the health bar shows both, and his runs today are counted under it). When a limit is used up, Marshall waits for the refill and then picks up where he left off: nothing is lost and no retries are used up. The helper's overall safety net of 300 runs a day (against a runaway loop) stays. If you ever want a cap again: `"runsPerDay": 30`.

## Files (`helper/marshall-home/deputy/`)

`events.json` (the inbox), `timers.json` (follow-ups and schedules), `actions.json` (requests and decisions), `outbox.json`, `digests.json`, `state.json` (counters), `runs.json` (Marshall's last 60 answers, for checking), `audit.jsonl` (append-only: time, event, role, action, lane, decided by, decision, rule, reason). Each table is a JSON file written safely (temp file, flush, rename), so no database or new dependency is needed.

## Tests

```bash
node --test helper/deputy/test/*.test.js
```

They use a scripted stand-in for Marshall: no Claude runs, nothing used from your plan.
