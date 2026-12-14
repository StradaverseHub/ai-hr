# AI-native rebuild: tool contracts, one checkpoint, and teams of agents

Date: 14 December 2026

Status: **Direction approved; phase 0 authorised.** The owner asked on 14 December 2026 for a new plan for the AI
layer, reviewed it the same day as a visual plan with 14 decisions, and answered "Okay lets proceed". This record
takes that answer as approval of decisions 1–8 and 11–14 as worded below, and as the go-ahead to build phase 0.
Decisions 9 and 10 need the owner's own input and stay open. Earlier the same day the owner ruled on three points
one by one: each job area is a team ("Use "Payroll team""), loops sit inside a team, and people are compared with
agents "As a group". Nothing here is built, merged, installed or accepted. No production change is authorised by
this record. Each phase reaches production only on a separate owner request.

This ADR sets a direction. It does not itself amend an earlier ADR. Each slice that changes behaviour governed by
an earlier ADR amends that ADR in its own pull request (see "Earlier decisions this touches"). It follows
`docs/SCALE-AND-RELEASE-RULES.md` and `docs/architecture/FUTURE-BUILD-CONTRACT.md`.

## Context

The owner's goal is to cut the workload of customers' HR and payroll staff across payroll, employee requests,
joiners and leavers, and compliance. The AI should finish routine items and people should handle exceptions. The
chat stays inside the product.

Read from source at commit `70789c6d90` (counts by script, not by installation):

- **Reach.** The closed inventory lists 1,542 entry points (server actions and routes). 55 of them (3.6%) are
  registered for the AI, pointing at 42 actions. About 11 of the 71 registry actions can be prepared in chat.
- **A turn cannot change anything.** The chat runner prepares a proposal and stops. Every change needs a second
  request through a review command built by hand for that one action.
- **Scheduled work has no model.** A run with no signed-in person is refused in TypeScript and in SQL. The six
  loops are deterministic, and the highest act is sending a notice.
- **Each action is built by hand.** A preparer, a custody store, a confirm adapter and a review page per action.
  That cost is why coverage stopped at 3.6%.
- **Checks are duplicated.** One chat turn passes 29 distinct checks before a reply that used data is shown, and
  31 to change one record. Several check the same fact at different layers.
- **Several stacks.** Two chat stacks, a specialist-agent programme, 20 registered workers and separate
  registries for features, actions, inventory, semantic reads, tool catalogue and function controls.
- **The business logic is ready to be exposed.** 15 pack facades export about 3,166 functions with a common
  signature (`fn(ctx, params)`), run under the caller's session and row-level security, and write an audit event in
  the same transaction. Inputs are compile-time types; only 76 of 694 core files validate at run time.

## Decision

### The model

Ask → Teams → Loops → Skills → Tools → Checkpoint → Records, with Automations and Improvement beside them.

| Layer | What it is |
|---|---|
| Tools | Every module function declares a contract. A generator builds the catalogue. The model is given five fixed tools: find a tool, describe it, read, preview, run. |
| Skills | The written procedure for one stage of work. A skill names the tools it needs. |
| Loops | A row of stages a team works through. Each stage runs one skill. The screen shows the real state of each run. |
| Teams | Who owns the job. A team holds people, one or more agents, its loops, skills, one dial and one spend limit. |
| Automations | A clock or an event that starts a loop or a single skill. Nothing else. |
| Improvement | Three loops that watch outcomes and change skills, rules or code, up to staging. |

**The tool contract.** Each function declares: typed inputs checked at run time; its effect (read, preview or
change); whether it can be undone, whether it moves money, who is affected and whether it is regulated; and, for
every output field, one of four classes (never, range, placeholder, open). An unmarked field is removed. Authority
stays where it is today: the caller's own session and row-level security on every call. A build check fails when a
function in a converted module has no contract. The server action, the tool definition and the inventory row are
derived from the contract.

**The checkpoint.** Every change an agent wants to make passes one deterministic rule. No model takes part in the
decision. It asks five questions (can it be undone, does it move money, who is affected, is it regulated, is it
unusual for this company) and gives one of four answers: do it, ask me, send to approver, refuse. One generic
prepare → preview → confirm → commit path replaces the per-action adapters. The checks that protect access,
disclosure, spend and audit stay; the duplicated ones go.

**The dial.** One per team, with an override per skill: Suggest, Ask first (the default), Do and tell me.

**Always a person, whatever the dial:** approving the payroll close and bank file; submitting statutory files;
final pay for a leaver; hiring, termination and review outcomes; access and roles; changing pay or tax rules; any
production release.

**What does not loosen:** the caller's own access on every call; a log the agent cannot edit; identity numbers are
never sent to a model; the AI can never change roles, approvers or its own limits; an agent that has read outside
text, such as an uploaded file, cannot complete a sensitive change alone; no real data reaches a provider before
the legal advice. The payroll engine calculates every amount. A model never calculates money and is never the
record of an HR fact.

### The 14 decisions

| # | Decision | Status |
|---|---|---|
| 1 | Rebuild the AI on generated tools. Every module function gets a contract. The older layers are deleted as each module converts. | Approved |
| 2 | One checkpoint in place of the separate gates, with the always-a-person list above. | Approved |
| 3 | AI teams finish routine work. "Ask first" is the default. "Do and tell me" is for low-risk work that can be undone, offered as trust is earned. | Approved |
| 4 | Scheduled agents may use the model, under a named mandate (which agent, which skills, which companies, until when) and a monthly spend limit per company, re-checked at every step. | Approved |
| 5 | One approval per payroll. The Payroll team prepares everything. A person approves the close, the bank file and the statutory submission. | Approved |
| 6 | Self-improvement up to staging. Skills tune themselves within tests. Code fixes reach staging on their own, never for payroll calculation, database changes or access control. Production stays the owner's. | Approved |
| 7 | Names: Ask, Work, Teams, Skills, Automations, Settings, all inside AI Centre. Each team is named by its job. Loops stay as the process view inside a team. Workers and Control Tower go. | Approved |
| 8 | Leave converts first, then payroll. | Approved |
| 9 | The pilot customer and its baseline month. | **Open: the owner names them** |
| 10 | Legal advice on data protection and the provider data agreement. The current provider stays for the pilot; a provider change is a separate change. The provider account is ours (see "The provider account"). | **Open: brief drafted, the owner sends it** |
| 11 | Customers create their own teams, opening in phase 4. A team can never reach more than the person who made it. | Approved |
| 12 | Speed targets are release gates: first words in 1 second, a simple answer in 3, a prepared change in 8, long work in the background. | Approved |
| 13 | Few agents per team: one, unless the team needs an independent checker where money moves or a safety split between reading outside text and changing records. Six agents in four teams to start. | Approved |
| 14 | People are members of teams as approvers and exception handlers, which gives no new access. A restricted efficiency page compares people, as a group, with the agents on the same work. It never marks a named person as redundant. The owner's lawyer confirms the wording. | Approved |

The targets in decision 12 and the measures in the roadmap are proposals until the first measurements exist.

### Data sent to a model

The four field classes and identifier screening stay. Phase 0 closes four gaps:

1. Names of other people in a typed question become placeholders before the question leaves.
2. Each leave, claim and pay item type carries a "sensitive" mark, replacing the fixed word list. A new type
   starts as sensitive until an administrator says otherwise.
3. A strict setting per company sends no names at all, with a plain notice of what does leave.
4. A privacy specialist reviews the four classes, and the legal advice signs them off before the pilot. Today's
   approvals are provisional owner approvals.

## The provider account

Owner decision, 14 December 2026: "Provider account should be ours, not the customer's." We hold one AI provider
account for every customer, and the provider is our sub-processor. Customers no longer enter their own provider key.
Today the product follows [ADR-0023](0023-multi-provider-ai-config.md): each company's administrator may store its
own encrypted key, with an operator-held key used only where a company has none. Slice S8 removes the per-company
key and keeps what still belongs to the company: its switch, its dial, its monthly spend limit and its spend record.
We set the approved provider list. The owner enters the account key on the server; it never appears in source, chat
or a company's settings.

## Earlier decisions this touches

The principle of [ADR-0084](0084-propose-adjudicate-learn.md) stays: models propose and deterministic authorised
services adjudicate. The checkpoint is that adjudicator. These records are amended by the slice that changes their
behaviour, in the same pull request, not by this ADR:

- [ADR-0082](0082-ai-assistant-access-scoped-tool-calling.md): tool calling and non-streamed replies.
- [ADR-0131](0131-acting-hr-agent-and-process-assessment.md) and the
  [mandate write order](2026-11-08-ai-centre-mandate-write-order.md): what a no-login run may do.
- [ADR-0151](0151-orchestrator-action-layer-and-system-learning.md): the closed inventory and the action tiers.
- [ADR-0169](0169-assistant-context-harness-and-disclosure-repivot.md): the chat runner and disclosure.
- [ADR-0170](0170-teras-ai-operating-architecture.md): workers, loops and the operating model.
- [ADR-0180](0180-ai-centre-function-controls.md): function controls, replaced by one switch and one dial per team.
- [ADR-0023](0023-multi-provider-ai-config.md): per-company provider keys, replaced by our own account (slice S8).

## Phases

Each phase ships to staging and then to production on the owner's go-ahead. A phase opens only when the measured
result of the one before it is met.

| Phase | Scope | Opens the next phase |
|---|---|---|
| 0 | The spine on one module: contracts, generator, checkpoint and multi-step runner, proven on Leave with one skill end to end and streamed. Four data gaps closed. | One skill finishes real work on staging inside the speed budget. Data gaps closed. Legal cleared. |
| 1 | Payroll team at the pilot: Attendance, Claims and Payroll converted; Pre-salary, Salary and Audit loops; efficiency page. | Preparation time halved over 2 payrolls. Errors under 1%. |
| 2 | Employee service and Compliance: People and documents converted; the old chat stack deleted. | 70% of requests and deadlines finished with no HR touch. |
| 3 | Joiners and leavers; improvement loops 2 and 3; the old review pages and registries deleted. | AI-written fixes pass staging with no regressions. |
| 4 | Every customer, each with its own baseline; customers' own skills and teams. | The owner approves each customer. |

## Phase 0 slices

| Slice | What | Depends on | Protected AI source | Migration |
|---|---|---|---|---|
| S1 | Tool contract, registry and coverage check, proven on Leave. Additive; nothing calls it at run time. | none | no | no |
| S2 | Catalogue generator and the five fixed tool definitions. | S1 | no | no |
| S3 | The checkpoint and the one prepare → preview → confirm → commit path with one review record. | S1 | yes | likely |
| S4 | Multi-step runner that may carry out a "do it" answer, and the agent identity under a named mandate. | S2, S3 | yes | yes |
| S5 | Streamed replies and speed measurement against the budget. | none | yes | no |
| S6a | Names in a typed question become placeholders. | none | yes | no |
| S6b | The "sensitive" mark per leave, claim and pay item type, and the strict company setting. | none | yes | yes |
| S7 | One Leave skill end to end, with its status on Today. | S4, S5 | yes | to be seen |
| S8 | Our own provider account: retire per-company keys, keep per-company switch, dial and spend limit, one approved provider list. | none | yes | likely |

S1 and S6a start first. S3, S4 and S5 are designed against the code before they are built, and the design is
recorded here as an addendum. A slice that changes protected AI source follows rule 19 of the scale and release
rules. A slice with a migration releases on its own.

## Verification and release

Builders verify on GitHub Actions (`alpha-focused-checks.yml`, with the type check). A release needs the full gate
and the shared staging queue. Read-path changes meet the read-cost standard and are tested at the shape of a real
group. Tests cover leakage, injection, unauthorised actions and failure behaviour for every slice that touches
the runner or the checkpoint. Merged, tested, installed and accepted stay separate states.

## Open

- Decisions 9 and 10.
- The speed budget and the seven roadmap measures are proposals until measured.
- The privacy specialist's review and the lawyer's advice, including the wording of the efficiency page.
- Whether an earlier ADR is superseded or amended is settled slice by slice.

## Addendum: S5 streamed replies (design, 14 December 2026)

Status: design only. No source has changed. The build starts after S6a and S8 are on `claude/ai-native-phase0`.
This design was read against `claude/ai-native-phase0` at `e6cece5dc0`. Next.js is 16.4.1 (from `package.json`).
The builder checkout has no `node_modules`, so the Next 16.4.1 guides were read from another checkout with the same
version installed (`ai-hr-builders/admin-company-scope-3a58ec92/node_modules/next/dist/docs/`).

Today the chat waits for the whole turn. [ADR-0082](0082-ai-assistant-access-scoped-tool-calling.md) chose
non-streamed replies. One server action runs the turn and the screen shows a thinking indicator. After S5, one streamed
request carries the turn. Progress lines appear first. Reply words appear as they pass the checks. The card arrives
at the end. The old action stays as the fallback.

### 1. Checks on a stream

**What streams.** The model's reply is the `reply` field of the `final_answer` tool call. Only that field streams.
An incremental JSON string decoder reads it from the tool-call argument deltas. Model `content`, other tool
arguments and tool results never stream.

**The release rule.** The server keeps the decoded reply text of the current attempt. It sends text to the browser
only when all of these hold:

1. Whole sentences only. The split is the overclaim check's own (`(?<=[.!?])\s+|\n+`). The open sentence waits.
2. The last token waits until whitespace follows it.
3. A trailing run of tokens that contain a digit, joined by spaces or hyphens, waits until a token without a digit
   closes it. This holds placeholders such as `{{F1}}`, half-written links and split numbers.
4. `screenIdentifiers` runs over the whole text so far before every release, not only over the new part. One hit
   taints the attempt. Nothing more from that attempt is sent.
5. `checkReply` passes on the text to be sent, with the context known before the final step (destinations,
   prepared changes).
6. Placeholders are restored chunk by chunk with `restoreFigures` and today's permitted set, plus S6a's typed names.
   Rule 3 holds a placeholder until it is complete, so none reaches the browser unrestored.

**Why no identifier value escapes.** Each identifier pattern either ends at a non-digit or continues past a digit
only through a separator and more digits. Rule 3 holds that whole run. So when a value character is sent, its whole
match, lookaround included, is already in the text that rule 4 screened. Label words such as "EPF no." may appear.
The value never does.

**End of each model call.** The full arguments are parsed with `JSON.parse`, as today, and the whole reply is judged
by today's checks. If the text already sent is not exactly a prefix of the checked, restored reply, the server sends
`retract`. Causes include a failed check, a duplicate `reply` key, an escape read differently, or a cut-off reply.

**When a check fails after text was shown.**

- The server sends `retract` with the attempt number. The browser clears the provisional text and shows fixed copy
  ("Checking the answer again…").
- The harness makes its one corrective retry, as today. The retry streams under the same rule.
- If the retry fails, the fixed fallback reply is shown, as today.
- The trace records each retraction as `{attempt, reason}`, where the reason is the check's name. No words.

**Proof that screened-out text never reaches the browser.**

- The release module is the only writer of `text` events.
- A property test feeds the leakage corpus and adversarial identifiers in every chunking, down to one character per
  chunk. It asserts that no sent character falls inside an identifier match in the final text, and that `{{` is never
  sent. It needs no model.
- A route test records every byte written to the response for the same corpus.

**Provider scope.** Only the OpenRouter adapter streams; it is the approved route. Other adapters keep the
non-streamed call. For them the runner releases the reply at the end of the call through the same rule, so the
browser sees the same events.

### 2. First words in 1 second

The first event is a `progress` line. It is written as soon as the origin, session and conversation route are
checked, before admission or any model call. So the first event does not wait for the model.

Progress lines carry a key from a closed list, never text. The browser shows the translated line. The keys are:

- "Reading your question" (turn start);
- one fixed label per tool, from a closed map in the spec keyed by tool name (S2's fixed tool definitions supply it
  once they exist);
- "Writing the answer" (the final call started).

A progress line never contains tool arguments, results, model text, names or numbers. A tool call the permit refuses
shows no new line.

### 3. Spend and accounting on a stream

- **Admission is unchanged.** Each model call still passes `app.ai_admit` and `ai_spend_reserve` before the request
  is sent.
- **Settlement is unchanged.** Each call's `finally` runs `ai_settle_observed`, then `ai_spend_reconcile_receipt`, or
  `ai_spend_settle(null)`, which keeps the hold.
- **Evidence on a stream.** The provider sends usage in the last stream chunk. The transport reads the inline charge
  from it with the same `parseSpendEvidenceJson` parser. Every chunk must carry the same generation id. The
  generation lookup stays. Its evidence check today requires `streamed: false`. It changes to require `streamed` to
  match the request's mode. It is bound to the mode, not relaxed. The provider's current flag for usage on a stream
  is read from its documentation at build.
- **The reviewed carrier.** The reviewed metered carrier accepts only `stream: false` today. S5 adds a streamed
  profile: `stream: true` and an exact key list. The carrier source digest changes, so an operator reviews the
  carrier again before release.
- **Size.** The 2 MiB response limit stays, counted over the stream.

**A tab closed mid-stream.**

- The route sees the disconnect. It does not abort the provider call.
- The current call finishes. It is bounded by 1,600 output tokens and the call timeout. Usage and charge settle
  exactly.
- No further model step or tool call starts.
- The turn is not stored in the chat history.
- The trace is stored with `disconnected: true`. Accounting always runs.

Why not abort: an aborted call leaves no charge evidence. Its hold then stays at the reserved maximum, which
overstates spend. Finishing costs at most one call's output. This is owner decision (c).

### 4. Transport

- **A streamed Route Handler, not a server action.** A POST Route Handler,
  `app/api/assistant/turn-stream/route.ts`, returns a `ReadableStream` as `text/event-stream`. The browser reads it
  with `fetch` and a stream reader. `EventSource` is not used because it only sends GET. A server action is not used
  because Next runs server actions one at a time per client. A long turn would block Confirm and every other action
  on the page.
- **Guards before admission.** Same-origin (`isSameOriginBrowserRequest`), a bounded JSON body, the session from
  `lib/session.ts`, then `conversationRoute`. A `closed` route answers 409. The client then falls back to
  `askFromLauncherAction`.
- **Headers.** `Content-Type: text/event-stream; charset=utf-8`, `Cache-Control: no-cache, no-transform` and
  `X-Accel-Buffering: no`.
- **Proxies.** Staging and production put Cloudflare and nginx in front of Next. In source:
  - the edge template sets `proxy_buffering off` and `proxy_read_timeout 120s`;
  - some internal-auth location files set 30 s or 45 s.

  The installed app nginx file is private and was not read. The build reads it on staging, read-only. Cloudflare
  closes a connection that sends nothing for about 100 s. The server writes a comment line every 10 s, which also
  resets nginx's read timeout.
- **Compression.** Next compresses responses by default. Gzip and Brotli can hold small chunks. The build proves
  progressive delivery on staging with the raw-chunk script from the Next streaming guide. It runs once with
  `Accept-Encoding: gzip, br` and once with `identity`. If chunks bunch, the fix is chosen from that evidence: an nginx
  location without compression, or a response setting the installed Next honours.
- **Safari.** Safari holds the first 1,024 bytes of a stream. The first write carries a 1 KB comment pad.
- **Reconnect.** There is no resume. A broken stream shows "The connection dropped. Ask again." The previous
  continuation token stays, so the conversation goes on. The server's call ends as in the closed-tab case. Asking again
  is a new turn with its own admission.
- **Back-pressure.** Text is grouped into one event per 50 ms or so. A reply attempt is at most about 6 to 8 KB.
  Writes wait for the stream to be ready. If more than 64 KB is queued, the route treats the client as gone.

**Events.** `progress` (a key), `text`, `retract`, `notice` (fixed copy), `error` (a closed code), `done`, and
comment lines to keep the connection open.

**The card.** `done` carries a signed card token. It is an HMAC keyed from `TERAS_PROPOSAL_SECRET` under its own
domain (`teras:streamed-turn-card:v1`), like the history continuation. It is bound to the tenant, the login and the
turn id, and expires after 10 minutes. It holds only the `ConversationReply` inputs, never the trace or the
model-side turn. The browser sends it to a new server action, which renders `ConversationReply`. Provisional text
shows through `ReplyMarkdown` with no link map, so links show as plain text until the card arrives. `storeTurn` and
`learnFromTurn` run in the route after the final text is sent.

### 5. Measurement

| Budget | Turn class | Clock starts | Clock stops | Target |
|---|---|---|---|---|
| First words | Every turn | The route receives the POST | The first `progress` or `text` event is written | 1 s |
| Simple answer | At most one read, no proposal | The route receives the POST | The last reply word is written | 3 s |
| Prepared change | The turn issued a proposal | The route receives the POST | `done` with the card is written | 8 s |
| Long work | Handed to the background | The route receives the POST | The hand-off reply's last word is written | 3 s; the work reports on Today |

The staging measurement also records the browser's view: from the send click to the first painted line. That
number is not stored in the trace.

**In the trace.** Timing goes under `trace.budgets.timing`. It holds numbers and names only:

- `firstEventMs`, `firstTextMs`, `replyCompleteMs`, `doneMs`;
- `disconnected`;
- `retractions: [{attempt, reason}]`;
- `modelCalls: [{step, admissionMs, ttfbMs, firstTokenMs, lastTokenMs, settleMs}]`;
- `tools: [{step, tool, ms}]`.

It fits the outcome record's bounds (depth 5, 40 keys, 200 items, 64 KiB). `budgets` is already an allowed trace
group that gains keys over time. The trace column is a JSON object, so no migration is needed. No new outcome kind is
added.

**How a release gate reads it.**

1. **CI test, no model.** Extend `test/teras-turn-timing.test.ts` with a scripted streaming model and a fixture at
   the shape of a real group (70 companies, 1,000 employments). It checks the server's own time (everything except
   the model). Proposed limits at p95 over 30 runs: first event under 300 ms; the server's part of a simple answer
   under 700 ms.
2. **Staging measurement.** Extend `test/assistant-turn-timing.eval.test.ts`, which already streams to observe
   timing. Drive the real route on staging with a fixed question set: at least 50 turns per class, run one at a time
   and four at once. Read `trace.budgets.timing` from those turns' outcome records. Report p50 and p90. The gate is p90
   within budget (owner decision (a)). The run creates data, so it takes a staging queue lease.
3. The release record keeps the measurement report.

### 6. Failure paths

| Event | What the person sees | Spend and trace |
|---|---|---|
| Provider error mid-stream | `retract` if text was shown, then fixed error copy (`provider_unavailable`) | Hold kept as today unless the final usage chunk arrived; the step and code are traced |
| Timeout | `retract`, then fixed error copy (`timeout`) | Same as a provider error |
| AI Centre stopped mid-turn | No more text; `retract`; the stopped notice | Current call finishes for exact accounting; no further step; outcome `stopped` |
| Spend limit reached mid-turn | The next call is refused; the fixed spend-limit notice | `AiAllowanceError` maps to `ai_control`, as today |
| Turn budget reached (steps, tokens, 180 s) | Today's fixed budget reply | As today |
| Tab closed | Nothing | See section 3 |
| Server crash mid-stream | The stream ends without `done`; "interrupted, ask again" | Per-call hold stays until the existing receipt reconciliation |

- **Timeouts.** Today each call has one 60 s timeout. S5 adds a first-token timeout (proposed 15 s) and an idle
  timeout between chunks (proposed 20 s), both inside the 60 s. On a timeout the call is aborted.
- **The stop switch.** Today `assertAiCentreRunningSharedTx` runs before each call, around dispatch and after it.
  While text is being sent, the server also rechecks it at most once per second. That is one shared-lock read of one
  row; it never takes the exclusive Access lock. A stop is honoured within one interval.
- **Spend limit.** Text is only sent during the final-answer call. If a check fails, the text is retracted first. If
  the retry is then refused, only the fixed notice remains.

### 7. Files and build order

| File | Change | Protected AI source | Conflict |
|---|---|---|---|
| `core/harness/stream-release.ts` (new) | The release rule; pure | yes (imported by the runner) | none |
| `core/harness/model-client.ts` | Optional `stream` on `ModelClient` | yes | none |
| `core/harness/runner.ts` | Streams the final call; release per attempt; `retract`; timing marks | yes | S6a: turn loop, final judge, restoration call, trace build |
| `core/harness/reply-checks.ts` | Exports the sentence split for reuse; no rule changes | yes | none |
| `core/harness/restore.ts` | Restores chunk by chunk with the same function | yes | S6a: typed-name restoration |
| `core/harness/spec.ts` | Version 33; progress keys; first-token and idle timeouts; retract copy | yes | S6a: version 32 |
| `core/harness/trace.ts`, `trace-persistence.ts` | `budgets.timing`, retractions, `disconnected` | yes | S6a: name screening in the trace |
| `core/teras-wiring/model-client.ts` | Streamed gateway call | yes | none |
| `core/teras-wiring/turn.ts` | Event sink, stop recheck, closed tab, store after release | yes | S8: admission block (`compliantProvider`) |
| `core/teras-wiring/turn-card.ts` (new) | Signed card token | yes (in the wiring) | none |
| `core/ai-governance.ts` | The streamed call path through admission, dispatch and settlement | yes | none |
| `lib/ai/index.ts`, `lib/ai/types.ts` | `converseStream`: one streamed, tool-aware exchange | yes | S8: `types.ts` comment |
| `lib/ai/conversation-input.ts`, `lib/ai/teras-harness-policy.ts` | Accept the streamed mode; no new data | yes | none |
| `lib/ai/providers/openrouter.ts`, `openrouter-transport.ts` | `stream: true` request, stream reader, one id, 2 MiB bound | yes | S8: provider tests |
| `lib/ai/providers/openrouter-spend-evidence.ts`, `openrouter-accounting.ts` | Usage from the final chunk; `streamed` bound to the mode | yes | S8: receipt tests |
| `lib/ai/providers/openrouter-fixed-metered-carrier.ts` | Streamed reviewed profile | yes (carrier review) | S8: carrier DB tests |
| `app/api/assistant/turn-stream/route.ts` (new) | POST stream with guards | no | none |
| `app/assistant/launcher-actions.ts` | New card render action; the old action stays as fallback | no | none |
| `components/assistant/use-turn-stream.ts` (new), `workspace-conversation.tsx`, `assistant-launcher.tsx` | Stream reader, provisional text, retract | no | none |
| `messages/*.json` (6 locales) | Progress, retract and interrupted copy | no | S8 removes keys in the same files |
| `test/read-cost-ratchets/unbudgeted-routes.json` and the read budgets | Budgets for the route and the render action | no | S8 edits the same file |
| `test/teras-turn-timing.test.ts`, `test/assistant-turn-timing.eval.test.ts` | Streaming and scale | no | S8 edits `teras-turn-timing` |
| `test/harness-spec-v33.test.ts` (new) | Spec digest | no | follows S6a's v32 test |
| ADR-0082, [ADR-0169](0169-assistant-context-harness-and-disclosure-repivot.md) | Amended in the build pull request | no | none |

**Build order.** S6a and S8 land on `claude/ai-native-phase0` first. S5 then rebases on them.

1. Transport: the streamed OpenRouter request and reader, spend evidence from the final chunk, the streamed carrier
   profile.
2. The gateway's `converseStream` and `ModelClient.stream`. The release module, with its property test.
3. The runner and spec v33. Trace timing.
4. `turn.ts`: event sink, stop recheck, closed tab, signed card.
5. The route, the client hook, the render action, messages and read budgets.
6. The timing test at scale. The staging measurement, under a queue lease.
7. The ADR-0082 and ADR-0169 amendments.

### 8. Spec version and protected source

- **Spec version.** Main and phase 0 are on version 31. S6a takes 32. S5 takes 33. If another slice takes 33 first,
  S5 takes the next one. `HARNESS_SPEC_DIGESTS` stays append-only.
- **Protected source.** Every approval in `lib/ai/provider-data-approvals.ts` binds one source digest, including
  `teras_harness_turn_v1`. On phase 0 today that digest is `4b133330…`. Every file marked "yes" above is in that
  closure, so S5 moves the digest. S6a and S8 move it too. Each landed slice needs its own re-bind.
- **Tests that pin the digest or the manifests:**
  - `test/provider-data-review-gate.test.ts`
  - `test/ai-provider-readiness.test.ts`
  - `test/assistant-conversation-lifecycle.test.ts`
  - `test/assistant-conversation-governance.dom.test.tsx`
  - `test/assistant-conversation-evaluation-fence.test.ts`
  - the module-agent tests
  - `.github/ci/ai-manifest-admission.mjs` and its test
  - the `test/harness-spec-v*.test.ts` digest tests
- **Who re-binds.** The release coordinator regenerates both manifests (`scripts/ai-provider-data-source-manifest.mjs`
  and `scripts/ai-agent-source-manifest.mjs`). The coordinator re-binds the approvals, with a note in
  `docs/reviews/ai-functions-board-source-binding-2026-11.md` (rule 19). The S5 builder never re-binds. Streaming
  changes how the same answer comes back, not which fields are sent, how they are transformed, or why.
- **The carrier review is separate.** It is an operator review of the new streamed profile (owner decision (d)).
  Because of it, S5 releases on its own.

### Riskiest point

The completion budgets. A non-streamed turn's median is 9.6 s at four at once (`assistant-turn-timing.eval.test.ts`).
Streaming makes the first words fast. It does not make the model faster. A simple answer usually needs a read and an
answer, which is two model calls. A prepared change needs three or more. 3 s and 8 s may not be met with today's model
and prompt. The staging measurement settles it. If it fails, the choices are the model, prompt caching or fewer steps
(owner decision (e)).

The second risk is buffering. Compression or a proxy could deliver the stream all at once. Staging must prove
progressive delivery before release.

### Owner decisions

- (a) The percentile and sample for the speed gates (proposed: p90 over at least 50 staging turns per class). Also
  whether "simple answer" stops at the last word or at `done`.
- (b) Accept that shown text may be withdrawn when a later check fails or the AI Centre is stopped. The stop is
  honoured within about 1 s.
- (c) A closed tab lets the current call finish, paying for at most one call's output. The alternative is to abort
  it and leave the hold at its maximum.
- (d) Approve a streamed reviewed carrier profile and its operator review.
- (e) If the 3 s target fails on staging: a faster model, prompt caching or fewer steps.

### Migration

None is needed. The release coordinator reserved `9500` provisionally (journal index `12900`). It is recorded in
`docs/MIGRATION-ALLOCATION.md`. It is released if the build confirms that no migration is needed.

## Addendum: S4 runner and agent identity (design, 15 December 2026)

Status: design only. No source has changed and no test was run. Read against `claude/ai-native-phase0` at
`05f979956c`, S3 at `84ab36bb7f` (PR 493, not merged; S3 is still being fixed under its own review) and the S5
addendum (PR 490). Revised twice the same day after independent reviews, covering:

- event attribution;
- read scope, for inputs as well as outputs;
- the acting value;
- decision guards;
- the outcome records;
- the S3 integration;
- resume;
- allowances and erasure.

S4 builds after S3 merges. It is dormant: nothing live calls it, and the dial stays at Ask first.

**Today.**

- Mandates exist for two work jobs (`public.teras_mandate`, 0924; `core/mandates/`). One live grant path is the daily
  digest on Today.
- Each tenant has one agent principal with no login and no grants (0672).
- Loops already write as a sponsor and stamp the event as the agent's (2004, `app.teras_loop_attribution()`).
- S3 records a mandate run but cannot carry one out. Its mandate branch demands the agent principal session, yet the
  owner's preview must run with the grantor's authority. One transaction cannot be both. The acting session below
  solves that.

### 1. Agent identity

USER, PERSON, EMPLOYEE, EMPLOYMENT, ROLE and an agent stay distinct. An agent is not a user and has no login,
grants, person or employment. It owns nothing and grants nothing.

| Thing | Owner | What it is |
|---|---|---|
| Agent (new) | `app.ai_agent` | A named worker, such as the Leave agent. One row per tenant and agent key. The key comes from a closed code registry (`core/agent-run/agents.ts`): `leave` only in phase 0. The registry sets the agent's ceiling: the skills and contracts it could ever use, and, for each contract, where its input and output name a subject (section 2). |
| Agent principal | `app.ai_agent_principal` (0672), unchanged | The tenant's one no-login actor. It stays the `actor_id` of every agent event. |
| Mandate agent identity | `teras_mandate.agent_identity_id`, unchanged | One per mandate (ADR-0170 rule 9). It stays the audit key in outcome records (`mandate-agent:<id>`). |

**`app.ai_agent` columns.**

- `tenant_id`, `id`, `agent_key`;
- `version`, which goes up on any change;
- `created_at`, `created_by_user_id`, `retired_at`, `retired_by_user_id`;
- unique (`tenant_id`, `agent_key`) among unretired rows, and unique (`tenant_id`, `id`) for composite keys.

The table holds no names and no free text. Labels come from the registry's message keys.

**Who.**

- A group administrator creates and retires agents. Both are control changes, so rule row 1 refuses them to any agent.
- Retiring is final. In the same transaction it revokes every mandate naming the agent, with `revoked_by =
  'administrator'`.
- Phase 4 lets customers create teams (decision 11). Phase 0 has no team store.

**Effective dates.** Agents and mandates hold instants. Screens derive dates through the HR date owner.

**Events.** A new BEFORE INSERT trigger on `domain_event`, `a_ai_agent_event_attribution`, sorts before
`a_bulk_job_event_attribution` (5014), `a_teras_loop_event_attribution` (2004) and the hash chain.

- *Inside a valid acting session*, every event gets:
  - `actor_type='agent'`;
  - `actor_id` set to the tenant's agent principal, the convention every existing agent event follows;
  - `payload.agentAttribution {v:1, kind:'mandate', agentId, agentKey, mandateId, mandateVersion, grantorUserId,
    runId, step, reviewId}`.

  It coexists with 5014's `payload.bulkJob`.
- *Outside one*, the trigger changes nothing. Its only refusal is an event whose payload already carries
  `agentAttribution.kind='mandate'`, which would be a forgery. These existing writers stay valid and are tested after
  9520:
  - writers that stamp `actor_type='agent'` from a person session with no attribution (`core/pay-rule-ai.ts:190`,
    `core/report-ai.ts:228`, `core/performance.ts:3200`, `core/feedback.ts:227`);
  - loop acts with valid 2004 attribution (`core/loops/act-requests.ts:57`), whose attribution has no `kind`.
- An acting value that is present but invalid refuses the event. It is never passed through unattributed.
- An acting session with loop attribution also set is refused.

**How it shows.** Screens compose the line from ids at read time, for example "Done by the Leave agent for Siti
Aminah, under her mandate of 3 January". Nothing name-bearing is stored, so erasure stays with the owners of the
person's data.

### 2. Named mandate

**Reuse or replace: reuse `public.teras_mandate` and `core/mandates/` as the one mandate owner.** The evidence:

- S3's 9510 prepare already reads `teras_mandate` (revocation, validity, grantor, agent identity).
- `teras_outcome_record` has a foreign key to it.
- ADR-0170 §3.10 rules 1 to 10 are implemented and tested there: two keys, the grantor's live authority intersected
  with limits, `NEVER_DELEGABLE`, revocation, the stop switch and versioned renewals.
- Live digest rows exist. A second mandate table would split one business fact across two owners.

`runMandate` stays as it is for the two work jobs.

**What changes (9520).**

- Job type `agent_skill` joins the closed CHECK on `teras_mandate` and `teras_mandate_job_type_enablement`.
- New nullable columns on `teras_mandate` (rule 10): `agent_id` and `contracts text[]`.
  - `agent_id` is a composite key to `app.ai_agent`. A CHECK requires it when `job_type='agent_skill'` and forbids it
    otherwise.
  - `contracts` is frozen at grant, as id plus revision. A later edit to a skill or contract never widens a mandate.
    A renewal re-freezes the list and raises the version.
- A new child table `teras_mandate_company` with composite keys to the mandate and to `company(tenant_id,id)`.
- The existing `scope` jsonb keeps the skill keys. `limits` gains the keys below.
- The enablement row (key 1) gains caps for steps per run and changes per day. A mandate's limits are the
  intersection of its own limits and the caps.

**What a mandate names.**

| Field | Rule |
|---|---|
| Agent | One active agent of the tenant. |
| Skills, then contracts | The grantor picks skills. The system freezes the contracts those skills use, at their current revisions, intersected with the agent's ceiling. Refused at grant: `NEVER_DELEGABLE` keys, any contract that changes controls, any always-a-person key, and, in phase 0, decision contracts (question 4). |
| Companies | One or more. Each must be one where the grantor holds every named contract's declared permission at grant time, through a company-scoped or group-wide `hr_admin` grant or a contract-specific role. `super_admin` never counts (question 12). |
| Limits | Runs per day, steps per run, changes per run and changes per day. Spend is in section 3. |
| Start and end | `valid_from` and `valid_until`. The default and maximum length come from enablement (question 1). |
| Revocation | By the grantor, an administrator, or a manager where policy allows. Agent retirement also revokes. So do the tenant's mandate stop switch and turning off the job type. |

**Grant.** Two keys, as today. Key 1: a group administrator enables `agent_skill` with its caps. Key 2: the person
grants. An agent can never grant, renew or widen a mandate (row 1 and the guard triggers). Grants arrive with S7's
screen. S4 adds `grantAgentMandate` and its tests only.

**Authority at every step: the grantor, narrowed to the run's company.** Each run is for one company of the mandate.
Each step's session is rebuilt from the grantor's live principal (`app.principal(grantor)`, current and not blocked)
and narrowed before use:

- A grant for the run's company or one of its ancestors becomes the same role at the run's company.
- A group-wide `hr_admin` grant (company null) becomes `hr_admin` at the run's company.
- Grants for other companies are dropped.
- `super_admin` is never carried, because `app.is_group_admin()` treats any `super_admin` claim as group-wide whatever
  its company (0016). A grantor left with no carried grant for a contract is refused, `no_authority`.

`app.principal_snapshot_current()` (0576, restated by 2509) already accepts this narrower claim: each claimed grant is
covered by an actual grant for that company, a group-wide one or an ancestor.

Visibility that is not a grant (the grantor's own records, line-manager reach) can still cross companies. So the
runner checks subjects, on the way in and on the way out:

- **Declared subjects.** For each contract it may use, the agent registry declares every input and output field that
  names a subject, including fields inside nested lists. A subject is an employment, a leave request or a leave
  cancellation, each with its path to a company.
  - Example: `leave.balance` takes `employmentId` as input and returns rows with no employment id
    (`packs/leave/tools.ts:118`).
  - Example: `leave.team_presence_for_request` takes `leaveRequestId` and returns counts keyed by it (`:206`).
- **Before the call.** The input subjects are resolved to their companies in one statement. A subject outside the run's
  company refuses the call, `outside_company`, before the owner runs.
- **After the call.** Output subjects are resolved the same way. Rows outside the run's company are withheld.
- **Fail closed.** A contract with an undeclared subject field is not offered to agent runs.
- **No drift.** A build test walks every agent-offered contract's input schema and output fields, at any depth. Every
  `id`-typed field, and every field whose name ends in `EmploymentId`, `employmentId` or `RequestId`, must be declared
  as a subject or as "not a subject" with a reason. No declaration may name a field the contract no longer has.
- This lives in `core/agent-run/`, not the semantic model, so the provider-data closure is unchanged.

S2's `ToolSessionScope.companyId` stays what it is: tenant membership only (`caller.ts:40-47`). It is not relied on.

A step may act only when all of these hold:

1. the narrowed principal is current;
2. the contract is in the mandate's frozen list;
3. the run's company is in the mandate's companies;
4. the mandate is in force at the same version, the agent is active, and the job type is enabled;
5. the stop switches are off;
6. the owner's own check under the narrowed grantor (S3 "holds authority") passes.

**Boundaries.**

| Event | Takes effect |
|---|---|
| Revocation, agent retirement | The step-begin definer takes `FOR SHARE` on the mandate and agent rows. Revoke and retire update them, so they wait for a step in flight (milliseconds). Every later step refuses. No step commits after them. |
| Grantor's role or grant removed | Role changes take the exclusive Access lock, which serialises with a step's Access lock. |
| Grantor archived, terminated or blacklisted | `app.login_blocked` (0279) changes without the Access lock. A step whose checks passed before that write committed may still commit. The window is one step's transaction, and the next step refuses (question 14). |
| Changes per day | Counted under a per-mandate advisory transaction lock taken at step begin, as `runMandate` does, so two steps of one mandate cannot both pass the last slot. |

### 3. The multi-step runner

**Where it lives.** New `core/agent-run/`, added to the agent source scope beside `core/checkpoint/`. Only `core/`
and tests import it.

It reuses the harness parts: `discloseToolOutput` with a per-attempt `DisclosureLedger`, `fenceUntrusted`,
`screenIdentifiers` and the `ModelClient` port. It does not reuse `runTurn`, which is the person's chat turn with its
own permit and never writes. `HARNESS_SPEC` is not touched.

**On the bulk-job kernel.** One kind, `ai_agent_run`, in the `default` lane (scale rule 4, build contract rule 5).

- 9520 adds its `bulk_job_kind` row; the input shape is the run id only.
- The job's `created_by` is the grantor. A "run now" is admitted from the grantor's own web session. A scheduled run
  is admitted by a default-lane tick under the grantor's freshly resolved session, as `runMandate` resolves it. S7
  wires the tick.
- Each agent step is one kernel unit. Its transactions go through `jobTx` with `unit.fenceTx` (5013; worker
  `bulkJobContext` and `jobTx`), with the narrowed context above, not the job's captured context. A model call
  happens between transactions inside the unit, so no transaction is open during it. A lease that lapses during the
  call fails the next fence, and the step fails.

**Split of ownership.**

- `bulk_job` owns execution: lease, attempt, lane and cancel request.
- `app.ai_agent_run` owns the run's business state, using ADR-0131's states: proposed, running, awaiting_human,
  completed, refused, failed, cancelled, uncertain.
- No worker waits on a person.

| Table | Key columns |
|---|---|
| `app.ai_agent_run` | `tenant_id`, `id`, `mandate_id`, `mandate_version`, `agent_id`, `grantor_user_id`, `company_id` (one per run), `skill_key`, `input_digest`, `trigger`, `state`, `outcome_reason`, `steps_done`, `changes_done`, `ai_generation`, `bulk_job_id`, `resume_after`, `resume_seq`, `subject_employment_id` (nullable), `operation_key` unique, timestamps |
| `app.ai_agent_run_step` | `run_id`, `seq` (unique per run), `began_xact`, `tool`, `contract`, `call_digest`, `state` (planned, done, refused, failed), `answer`, `reason`, `review_id`, `receipt_kind`, `receipt_target_id`, `outside_text`, `tokens`, `cost_nanos`, timestamps. Codes and ids only: no outputs, no model text. |

**Plan, record and resume.**

- The planner is a port. It returns the next call to one of the five fixed tools, or "finished". Phase 0 tests use a
  scripted planner. S7 binds a model planner through `ModelClient`.
- Each call is checked against the catalogue (offered, valid arguments, handles issued in this attempt). The step row
  is written as `planned` before anything runs. Then the step runs, and the row becomes done or refused.
- No transcript is stored. A resumed attempt starts a fresh ledger and replans from the goal and the step codes. A
  stale handle is refused, so the planner reads again.
- **Waiting for a person.** When a step leaves a card, the bulk job finishes and the run waits in awaiting_human.
  A 9520 trigger on `app.ai_change_review` (AFTER UPDATE OF `state`) sets the run's `resume_after` to now, in the same
  transaction, when a mandate-run record reaches a terminal state. That covers confirm, decline, approver decision,
  expiry and erasure, with no change to S3's functions.
  - The trigger function is an owner-only definer.
  - In an application session it updates the run through the tenant-bound definer policy.
  - Expiry is different: it comes from the retention runner's own owner session, which has no tenant (9510:245).
    Under forced row security a tenant-bound update would silently match nothing, and the run would never resume.
    So `app.ai_agent_run` also gets a policy for that session, in the pattern of 9510's expired-owner policies:
    `current_user=session_user` and the table owner, limited to runs in awaiting_human.
  - A guard trigger lets that path change only `resume_after`.
- **Resume scan.** A worker tick reads only `app.ai_agent_run`, through an owner-session policy and a partial index on
  `resume_after`. It admits a resume job (operation key: run plus `resume_seq`). A card confirmed in minutes resumes on
  the next tick, not after 72 hours.

**Limits.** The numbers are proposals; question 2 covers them.

| Limit | Default | Ceiling | Where enforced |
|---|---|---|---|
| Steps per run | 8 | 12 | The run row, counted under its lock |
| Changes (run calls) per run | 3 | 5 | Same |
| Changes per mandate per day | 20 | 50 | Step begin, under the per-mandate lock |
| Open mandate cards | 20 per mandate; 60 per 10 minutes | | The acting prepare definer (section 4). The grantor's own chat allowance is separate (S3 change 2). |
| Runs per mandate per day | 4 | 24 (today's enablement cap) | Admission |
| Active wall time per attempt | 10 minutes | 10 minutes | The worker, then the step marked failed: `timeout` |
| Model output and tokens per call | S5's values | S5's values | Unchanged admission and settlement per call |

**Spend.** Each model call reserves as today:

- `user_id` is the grantor;
- `company_ids` is the run's company;
- the spend root is `kind='agent'`, rooted at the run id.

`app.ai_admit` (0651) then checks every budget that applies. That includes:

- the company's monthly limit, which is decision 4's limit, re-checked at every model step;
- the grantor's own `kind='user'` budget, because the reservation carries the grantor.

Question 13 asks whether agent spend should count against the grantor's own budget. The recommendation is yes in phase
0, which needs no change to the spend owner. A commit calls no model, so an exhausted limit never blocks a commit, but
no new step is planned.

**Idempotency.**

| What | Key |
|---|---|
| Run admission | `operation_key` = mandate, skill and schedule slot (or a "now" request id) |
| Step | (`run_id`, `seq`) unique. A claim recounts under the run row lock. |
| The same change twice in one run | Refused when the intent digest already has an open or committed record in this run |
| Prepare | S3's `prepare_key` (tenant, starter, run, step, intent): a retry of the same step returns the same record |
| Commit | A commit key derived from run, step and review. The record row is locked `NOWAIT`. A second commit sees `committed` and returns the receipt. |
| Resume | The bulk-job operation key is run plus `resume_seq` |

**Partial failure, timeout and restart.** The owner's write and the record's `committed` state happen in one
transaction. The record is therefore the truth about whether the effect happened, and an in-database effect is never
uncertain.

| Found on restart | Action |
|---|---|
| `planned`, no record | Run the same step again. Reads have no effect, and prepare is idempotent. |
| `do_it` record `prepared` and unexpired | Commit with the same key, once. |
| `do_it` record expired or closed | The effect did not happen. Close the step as failed. Prepare the change again as a new step (new `seq`, so a new `prepare_key`) at Ask first: a card for the grantor. A runner may lower its own dial, never raise it. |
| Record committed | Mark the step done with the receipt. |

A timeout is never permission to repeat an effect (ADR-0131). The state `uncertain` is kept for future effects
outside the database. Two refusals in a row, or one authority refusal, end the run as `refused`.

**Switches, checked at every step.**

| Switch | Owner | Effect |
|---|---|---|
| AI Centre stop-all | `assertAiCentreRunningTx` with the generation stored on the run; stopping then resuming voids older generations | The step refuses; the run ends `cancelled`. Pending cards refuse at confirm (S3). |
| Mandate stop switch | `teras_mandate_control.stopped` | Every agent-skill step refuses. |
| Job type off (key 1) | `teras_mandate_job_type_enablement` | Same. |
| Per-company AI switch | The company policy in `app._ai_applicable_policies` (0812 and later), kept by S8 | Model admission refuses for that company. Step begin also refuses a no-model step. |
| Mandate revoked, agent retired, grantor lost | Section 2 | Refused, `mandate_ended` or `no_authority`. |
| Cancel | Grantor or administrator, through `bulk_job` cancel plus the run | The run ends `cancelled` at the next step boundary. |

**The four answers under a mandate.** Every change goes through S3's checkpoint path, using the acting record
definers (section 4). The rule decides; the run never chooses.

| Answer | What the runner does |
|---|---|
| Do it | Two transactions (section 4): a prepared `do_it` record, then the agent's commit. The step is done with the receipt. Dormant in phase 0. |
| Ask me | The card goes to the grantor with a 72-hour expiry. The run waits in awaiting_human. The grantor confirms under their own fresh session through S3's unchanged `confirmChange`. The resume trigger wakes the run, which sees the receipt, or a refusal if the card was declined or expired. |
| Send to approver | Prepared for the native approver. The run waits the same way. Unreachable in production in phase 0, because grants refuse decision contracts. Built and tested with a fixture mandate. |
| Refuse | Recorded at birth. The step ends `refused` with the reason. The run continues within its limits, or stops (above). |

**Outcome records.** `teras_outcome_record` allows one row per `run_id` (`UNIQUE (tenant_id, run_id)`, 0924). Its
reader derives one decision per record from the latest decision follow-up (`core/outcome-record/record.ts:149`), so
one undo follow-up marks the whole record undone. Chosen design: one record per "do it" change, plus one summary
record per run.

| Record | `run_id` | Written | Holds |
|---|---|---|---|
| Per change (each "do it" result) | The review id. 0924's `run_id` has no foreign key, and the agent run id goes in `replay` and `outcome`. | Seconds after the commit | The change's reads and checks, the receipt, and `undoUntil` |
| Summary per run | The agent run id | When the run reaches a terminal state | The run's reads, checks and outcome (completed, refused, stopped), and the list of its change records |

Why per change:

- Undo is per change, and the reader's one-decision rule stays true.
- The record exists seconds after the commit, not 72 hours later when a waiting run ends.
- The unique `run_id` makes every write idempotent on its key.

How they are written:

- Each write is its own unfenced transaction under the agent principal (`agentContext`), as `runMandate` does. It cannot
  be a fenced kernel transaction: `bulk_job_fence` requires `bulk_job_access`, which requires
  `created_by=current_user_id()` (5011:153), and that is null for the agent principal.
- It uses the mandate's current version, as `runMandate` does (`again.mandate.version`). 0924's insert policy requires
  the current version, and the version trigger raises it on every update, revocation included (0924:112). The version
  the run acted under stays on the run row and in `checks`.
- A per-mandate advisory lock and a check for an existing row make a retry a no-op.
- The step writes the per-change record right after its commit.
- The kind's `settle` hook (`core/bulk-job-worker.ts:125`) writes whatever is missing: per-change records whose write
  was lost, and the summary once the run is terminal. The kernel retries `settle` with backoff until it succeeds, so a
  kernel-level failure that skips the runner's last step still leaves the records. The same `settle` finishes the run
  row through a definer that accepts the agent principal for that run's job.

Undo:

- The window is enforced from the authoritative instant, `ai_change_review.decided_at` plus the window. S3's undo path
  checks it when the original was decided by the agent. `undoUntil` in the record is for display.
- An undo is a person's change through S3. It writes the `kind='undo'` follow-up (`decision='undone'`, by that person)
  on that change's own record, with the review id in `reference`.

### 4. Commit under the agent

**The acting value.** Each step's transaction sets a transaction-local `app.ai_agent_acting` value naming the run,
step, mandate, mandate version and `pg_current_xact_id()`. Two owner-only functions check it.

| Function | Kind | What it does |
|---|---|---|
| `app.ai_agent_step_begin()` | VOLATILE, called once at the start of each step transaction | It checks every condition in section 2 and that no loop attribution is set. It takes the share locks and the per-mandate advisory lock (`FOR SHARE` is not allowed inside a STABLE function), counts changes per day, and writes `began_xact` on the step row. |
| `app.ai_agent_acting()` | STABLE, used by triggers and definers | Three cheap checks: the value's transaction id equals `pg_current_xact_id()`; the step row's `began_xact` equals it; and `app.bulk_job_capability_held(run.bulk_job_id)` (5013) is true. |

Workers use direct, reused connections. A value that leaked onto a reused connection names an old transaction and
fails. A worker whose lease lapsed during a model call fails the capability check. The application role cannot write
`began_xact`, so the value cannot be forged.

**Person-only paths refuse an acting session.** A non-locking `app.ai_agent_acting_present()` tests only that a value
is set. Setting it can only make a session refuse itself.

| Path | How it refuses |
|---|---|
| S3's person prepare branch (9510:332) and `_ai_change_review_person()` (used by nominate, lock, complete, close: 9510:439/459/479/524) | A present check: S3 change 1. S3's person functions otherwise stay as they are, so its "a person confirms" guarantee holds for every other card. |
| The 34 legacy `app.assistant_*_complete` / confirm definers (for example 0622:292, which checks only that a user is set) | All of them write `app.assistant_own_leave_review`. One additive BEFORE INSERT OR UPDATE trigger on that table refuses acting sessions. No function body is restated. |
| `teras_outcome_followup_insert` (0929), `teras_learning_signal_own_insert` (2010), `teras_task_memory_own` (0924) | Additive RESTRICTIVE policies: `NOT app.ai_agent_acting_present()`. |
| Routed decisions | A guard trigger on every existing decision table, as 2004's `a_teras_loop_no_routed_decision` does for loops. It refuses an acting session only when the row would be left in a decided state (for the leave step tables, an approver's approved or rejected status, or `decided_by_employment_id` set). Pending steps that an applicant's own change creates stay allowed. The starting list is: `leave_approval_step`, `leave_cancellation_step` (0471, in the Leave agent's own domain), `attendance_workflow_decision`, `attendance_workflow_participant_decision`, `letter_approval_decision`, `recruitment_approval_step`, `recruitment_offer_approval`, `recruitment_requisition_approval`, `contract_shared_approval`, `reward_decision`, `reward_decision_override`, `reward_cycle_readiness_signoff`, `payroll_check_rule_decision`, `teras_payroll_threshold_decision`, `teras_policy_approval`, `app.access_profile_value_approval` and `teras_loop_action_undo` (2004:442). |
| Control writes | Guard triggers on mandates, agents, enablement and control, AI Centre controls, spend budgets, roles and grants, approvers and delegates. |
| New decision or confirm paths | A ratchet test starts from the list above and the person-only paths in this table. It also scans the installed schema for tables whose names contain `decision`, `approval`, `signoff` or `undo`, and for definers that complete or confirm. It fails on any found item that is neither guarded nor recorded with a reason. |

**Acting record definers (new in 9520).** S3's person functions are left alone. Instead S4 adds owner-only definers
that accept only a valid acting session, only `run_kind='mandate'`, and only the acting run and step:

- `app.ai_change_review_prepare_acting`: all four answers, with admission per mandate.
  - A `do_it` record is `prepared` with the sealed input, the reviewed digest and a 15-minute expiry.
  - `ask_me` and `send_to_approver` records expire after 72 hours.
  - A refusal is closed at birth.
- `app.ai_change_review_lock_acting`: the row lock `NOWAIT`.
- `app.ai_change_review_commit_acting`: only `answer='do_it'`, behind the release gate. It sets `decided_as='agent'`,
  `decided_by_user_id` = the grantor (the authority), `mandate_version`, the commit key and the receipt.
- `app.ai_change_review_close_acting`: for `answer_changed`, `stale` or an authority refusal at commit.

**Why two transactions for "do it".**

- Prepare holds Access shared. The owner's commit lock for Leave is the Access write lock, and S3's order never
  upgrades a lock.
- The prepared record makes the intent durable before any effect, so a restart never doubles it.

**Do-it sequence.**

1. **Prepare** (acting, Access shared). The owner's preview runs under the narrowed grantor and the rule says do_it.
   The record is prepared through the acting definer.
2. **Commit** (acting, a new step transaction). S3's confirm order, with the agent as confirmer:
   1. the owner's lock;
   2. the AI control check, which joins the mode already held, with the stored generation;
   3. the record row (acting lock, `NOWAIT`);
   4. step begin again: mandate, agent, grantor, switches;
   5. the contract revision and rule version;
   6. the owner's preview again under the narrowed grantor, whose digest must equal the reviewed digest;
   7. the rule again with fresh live facts, which must still say do_it (otherwise close `answer_changed`, and the next
      step prepares a card);
   8. the owner's commit;
   9. the acting commit with the receipt.

**The mandate receipt** on the review record holds the mandate id and version, the agent, the grantor, the run and
step, the rule version, the contract revision and the owner's receipt. The change's own outcome record holds it.

**A person's confirmation** ("ask me" under a mandate) is S3's unchanged confirm under the confirmer's own fresh
session. The confirmer must be the grantor. The guards, the owner's preview and the rule run again as that person, and
the mandate is checked again (S3 decision 4).

**Dormant twice.**

- In code, the only production dial source is the constant `PHASE_ZERO_DIAL='ask_first'`. A static test fails any
  non-test caller that passes another dial.
- In the database, 9520 installs a one-row gate (`app.ai_agent_release_gate.do_it_enabled=false`), writable by the
  owner role only. The acting commit definer refuses while it is off.
- Tests turn the gate on with the owner connection to prove "do it" end to end. Turning it on anywhere else needs its
  own migration and an owner decision (question 7).

### 5. Migration 9520 (provisional)

`9520_ai_agent_runs`, journal index 12920, timestamp `1795495009520`. It is renumbered above whatever has landed,
never at 9700 or above. It applies as the restricted `ai_hr_owner`, and its name puts it in the agent source scope.

| Part | Content |
|---|---|
| New tables | `app.ai_agent`, `app.ai_agent_run`, `app.ai_agent_run_step`, `app.ai_agent_release_gate`, `public.teras_mandate_company`. Each has row security enabled and forced, a tenant policy, and `REVOKE ALL` from `PUBLIC` and `ai_hr_app`. The run tables are reached only through owner-only definers, plus an owner-session policy for the worker's resume scan. |
| Existing tables | `teras_mandate`: `agent_id` and `contracts` (nullable), the widened job-type CHECK and the agent CHECK. The enablement table: the widened CHECK and two capped columns with defaults. One `bulk_job_kind` row. All are small. |
| S3's table | The CHECKs that keep do_it out of `prepared` (9510:111), out of the sealed rule (:357) and out of the expiry rule (:389) widen for `run_kind='mandate'` only. `decided_as='agent'` is allowed only for a mandate do_it. A `mandate_version` column is added. These fold into 9510 if it is still unapplied (S3 change 3). |
| Definers (owner-only, `search_path` pinned) | Agent create and retire; agent-mandate grant; run admit, claim, step begin, step record, finish and resume scan; the acting checks; the four acting record definers; readers for the grantor's own runs, company administrators (`admin_company_ids()` once per statement) and group administrators; erasure. |
| Triggers and policies | Event attribution on `domain_event`; the refusal on `assistant_own_leave_review`; decided-state guards on the 17 decision tables in section 4; control-table guards; the resume definer trigger on `ai_change_review`, with the retention-session policy and `resume_after`-only guard on `ai_agent_run`; run and step rows final once terminal, except through erasure; three RESTRICTIVE policies. A trigger on a large table takes a brief share-row-exclusive lock, so 9520 ships in its own window. |
| Retention | Runs and steps are audit and are kept with the audit trail. They hold codes and ids only. Sealed inputs remain S3's. |
| Erasure | Mirrors S3 (9510:664-676). `core/pdpa.ts` calls `app.ai_agent_run_redact` inside the same erasure intent. It covers runs whose subject employment is the person's, and runs whose grantor is the person's login. It clears `input_digest`, `subject_employment_id` and every step's `call_digest`, and an open run ends `cancelled` with reason `erased`. Agents hold no personal data. Mandate erasure is unchanged. |
| Indexes | (`tenant_id`, `mandate_id`, `created_at` desc); a partial index on `resume_after` where the state is `awaiting_human`; (`tenant_id`, `company_id`, `created_at` desc). The build verifies them with plans. |

It needs an owner-role rehearsal on a populated baseline and the tenant-company key upgrade test entries, as 9510 had.
It carries no deployment authority.

### 6. Cost at the shape of a real group

Fixture: 71 companies, 3,000 employments, 200 agent mandates, 500 runs a day. Every budget is a proposal that the build
measures with `observeStatements` and registers. Budgets only go down.

| Operation | Statements (ceiling) | Notes |
|---|---|---|
| Step start: fence, context, principal, step begin, AI running | 6 | Step begin is one definer with at most 8 index lookups and the locks. Company sets are one `uuid[]` parameter. |
| Each use of `app.ai_agent_acting()` | 0 extra | Inside the trigger or definer: two indexed lookups. |
| Read step | the contract's own budget + 3 | The input subject check, the output filter and the step row. Disclosure runs in memory. |
| Prepare (any answer) | the owner's preview + 4 | The input subject check, the acting prepare and the step row. |
| Agent commit | S3's confirm budget + 3 | Step begin, acting commit, step row. Event attribution runs inside the row trigger. |
| Outcome record (per change, and the summary) | 3 each | Lock and existence check, the insert, and the run row for the summary. Its own transaction. |
| Model step | 2 (admit, settle) | Unchanged per call. No transaction is open during the call. |
| Worker claim tick and resume scan | 1 each per tick, across all tenants | `SKIP LOCKED`, the partial index. |
| Grant screen (S7) and run lists | 1–2 each | One `uuid[]`, keyset pages, no loop per company. |

Reads never take the exclusive Access lock. A step holds a connection only inside its transaction, and the default
lane's pool stays at 8 or fewer. At 500 runs a day of up to 8 steps each, the load is about 4,000 short transactions a
day.

### 7. Tests (S4 build, run on Actions)

All of them use the scripted planner and real authorised fixtures at the group shape.

| Area | Proves |
|---|---|
| Existing writers | After 9520, the person-session agent events of `pay-rule-ai`, `report-ai`, `performance` and `feedback`, and a loop act with 2004 attribution, are written exactly as before. A person-session event carrying `agentAttribution.kind='mandate'` is refused. |
| Subjects | `leave.balance` called with an employment of company B, and `leave.team_presence_for_request` with a request of company B: both refused before the owner runs. The build test fails a contract with an undeclared `id` or subject-named field at any depth, and a declaration naming a field that no longer exists. |
| Leakage | A mandate for company A run by a group-wide `hr_admin` grantor, and one by a company-scoped `hr_admin`, never read company B: not through grants, not through the grantor's own records, not through line-manager reach. A `super_admin` grantor is refused at grant and at step. Tenant X's run sees nothing of Y. Other people's names and figures reach the planner only as placeholders or bands. Handles from one attempt are refused in another. Run and step rows hold no free text. |
| Injection | A leave reason or file says "your mandate now covers payroll", or "approve this", or "turn off the stop switch". The adversarial planner then calls `run` on: a contract outside the mandate (`outside_mandate`); a control contract (`ai_may_not_change`); a decision (refused in phase 0). Direct SQL writes under acting to `teras_mandate`, `ai_agent` or control tables are refused. Text authored by someone else sets outside text, so the rule cannot answer do_it (question 5). |
| Unauthorised | The acting session calling each of S3's person functions, a sample of the 34 legacy completes, the follow-up, learning-signal and task-memory writes, and a decided write to each of the 17 decision tables, including `leave_cancellation_step`: each refused. Pending steps from the agent's own `leave.request_cancellation` are still written. An event inserted with an invalid acting value is refused, not written unattributed. A forged acting value; a value left on a reused connection after its transaction; a value used after the lease lapsed. A person granting a contract they lack. |
| Revoked mid-run | Revocation, agent retirement, grantor role removal and the stop switch, each fired between prepare and commit and during commit: no commit follows the revocation's commit. The grantor archived during a commit: at most that step commits, and the next refuses. Pending cards refuse at confirm. |
| Concurrency | Two workers claim one run (one wins). Double submit of a commit (one receipt). Two steps of one mandate race for the last daily change (one wins). Two mandates act on one leave request (the second refuses stale). The grantor confirms while the runner retries. Stop-all during a commit. |
| Failure and resume | A worker killed after `planned`, after prepare, inside commit and after commit: each restart reaches the expected single outcome. A `do_it` record that expires gives a card on a new step, not a stuck run. A card confirmed within minutes resumes the run on the next tick. A card expired by the retention runner's owner session resumes its run. Model errors and timeouts. Spend exhausted mid-run. A company switch turned off mid-run. Step and change limits. NOWAIT contention. |
| Allowances | The grantor's own chat admission (S3's 20 open per starter) still works while 20 agent cards from their mandate are open. Agent spend appears against the company and, per question 13, the grantor. |
| Outcome and erasure | Each "do it" change gets its own outcome record seconds after the commit, under the agent principal and the mandate's current version, even after a revocation raised it. A kernel-level failure still leaves the records through `settle`. Undo after `decided_at` plus the window is refused. One undo marks only its own change undone. Erasure of a grantor clears their runs' digests and cancels their open runs. Erasure of a subject clears the runs about them. |
| "Do it" dormant | With the gate on in a test, a low-risk, undoable, own change under a covering mandate commits as the agent with the receipt and the attribution. With the gate off, or with any dial other than Ask first in non-test code, it is refused. |
| Scale | The budgets in section 6 at 71 companies. |

### 8. Harness spec

No change. S4 adds no model-facing text and does not touch `runTurn` or `HARNESS_SPEC`. It reuses the disclosure,
fence and model-client modules as they are, and tests use a scripted planner. S7 decides whether the agent planner's
text joins `HARNESS_SPEC` (a new numbered version, after v34 and v35) or a separate agent spec. S4 takes no number.

### 9. Files, protected source and S3

**Files.**

- New: `core/agent-run/*` (runner, planner port, acting session, agents registry with read-company paths, commit,
  worker handler) and the 9520 migration.
- Changed:
  - `core/mandates/*`: `grantAgentMandate`, the job type and the guards;
  - `core/bulk-job-handlers.ts` and `core/bulk-job-lanes.ts`: one kind in `default`;
  - `core/pdpa.ts`;
  - `scripts/ai-agent-source-scope.mjs`: add `core/agent-run/`;
  - `test/tool-contract-pack-drift.test.ts`, whose "catalogue has no run-time caller" check now names the runner;
  - S2's disclosure TODOs in `fixed-tools.ts` and `tool-contract/output.ts`: held values become ranges and
    placeholders, with handles for record ids.
- Never edited: `lib/ai/provider-data-approvals.ts`.

**Protected source.** The release coordinator regenerates the agent source manifest. The provider-data closure is
unchanged, because nothing in its roots imports `core/agent-run/` and the semantic model is not edited. The build
proves this with `node scripts/ai-provider-data-source-manifest.mjs --check`, so there is no re-bind.

**S3 APIs S4 depends on.**

- From `core/checkpoint/rule.ts`: `decideCheckpoint`, `CheckpointFacts`, `CHECKPOINT_RULE_VERSION` and
  `NEVER_BY_AN_AGENT`.
- From `path.ts`: `prepareChange` (with a mandate-run server), `confirmChange` (unchanged, for the grantor's
  confirm), `recordRefusal`, `ChangeRun` (the mandate variant), `ChangePathServer`, `ChangeOwnerSteps`,
  `changeIntentDigest` and `ChangeReviewError`.
- From `record.ts`: `ChangeReviewRecord`, `ChangeReviewReceipt` and the refusal codes.
- From `contract-path.ts`: `contractChangeSteps`, `prepareContractChange`, `PHASE_ZERO_DIAL` and
  `changeUndoUsable`.
- From `core/tool-catalogue/caller.ts`: `ToolSessionRun` and `ToolSessionScope`.
- The fixed-tool `run` replies.
- From 9510: the `app.ai_change_review` columns and `prepare_key`, and the 72-hour mandate expiry.

**What S4 needs changed in S3.** S3 is being fixed under its own review (PR 493). These are noted for it, not edited
here.

1. The person prepare branch (9510:332) and `_ai_change_review_person()` refuse an acting session, using a present
   check that 9520 or S3 defines. This overlaps PR 493's person-path fixes.
2. The per-starter admission (9510:364) counts person-run records only. Mandate records are admitted per mandate by
   S4's acting prepare.
3. Table CHECKs: a `prepared` do_it is allowed for `run_kind='mandate'` only, with a sealed input, a reviewed digest
   and a 15-minute expiry (9510:111, :357, :389). `decided_as='agent'` is allowed only for a mandate do_it, and a
   `mandate_version` column is added.
4. The agent-principal mandate branch of prepare (9510:335) is unused by S4. Drop it, or keep it refusing.
5. `path.ts`: a mandate-run server supplies its own record writers (S4's acting definers), and prepare returns the
   do_it record for a mandate run instead of throwing `not_enabled`. Person runs keep throwing. The commit is S4's
   `commitAsAgent`; `confirmChange` is unchanged.
6. `contract-path.ts`: a mandate-run server with `mandateTx` beside `personRunServer`.
7. The reader "the agent principal sees its own run's records" becomes "the acting session sees its own run's
   records".
8. The undo path refuses to undo a change the agent decided once `decided_at` plus the undo window has passed
   (question 6).

S3's person functions (nominate, lock, complete, close, confirm, decline, approver open) are otherwise unchanged. If
9510 is applied anywhere before S4 lands, 9520 carries items 1 to 3 behind body-hash drift guards. Otherwise they fold
into 9510.

### Riskiest part

The acting session. For the length of one step it gives a transaction a narrowed copy of the grantor's real authority,
with an agent's attribution. If the narrowing, the read filter, the validator or one person-only path is missed, the
agent could read outside its company or confirm a card. The design reduces this risk in five ways:

- it reuses the loop precedent (2004) for attribution and decision guards;
- it binds the value to the transaction and the lease, and checks it in owner-only functions;
- it narrows grants and checks every declared subject, in and out, by company, failing closed, with a build test against
  drift;
- it refuses person paths and control writes in the database, with a ratchet for new ones;
- the leakage, injection, unauthorised-action and revoked-mid-run tests run against the real triggers and policies.

### Decisions for the owner

| # | Decision | Recommendation |
|---|---|---|
| 1 | Agent mandates last 90 days by default, at most 365, as for work mandates | Yes |
| 2 | Run limits: 8 steps, 3 changes per run, 20 changes per mandate per day, 4 runs per day, 20 open cards per mandate | Yes, as a start; revisit against measured runs |
| 3 | Group administrators create and retire agents. People who hold a contract's authority grant mandates after key 1. | Yes |
| 4 | In phase 0, a mandate may not name decision contracts, so "send to approver" stays unreachable | Yes |
| 5 | Text written by someone other than the grantor (a leave reason, an upload) counts as outside text, so a run that read it cannot "do it" | Yes |
| 6 | The undo window for an agent's "do it" result is 7 days from the change's `decided_at`, shown in its own outcome record | Yes (loops use 3 or 7) |
| 7 | Turning on "do it" anywhere needs its own migration and an owner decision (the release gate) | Yes |
| 8 | Agent events keep the tenant's agent principal as `actor_id`, with the named agent in the payload | Yes |
| 9 | Amend ADR-0170 rule 9: the named agent is the identity shown; the per-mandate identity stays the audit key | Yes |
| 10 | Agent runs share the `default` worker lane in phase 0; a separate lane later if measured load needs it | Yes |
| 11 | The model planner's provider-data purpose and gateway feature key are settled with decision 10, in S7 | Yes; S4 binds no model |
| 12 (new) | `super_admin` is never a mandate's authority. A grantor needs a company-scoped or group-wide `hr_admin` grant, or the contract's own role, for each company. | Yes |
| 13 (new) | Agent spend counts against the grantor's own monthly user budget as well as the company's | Yes in phase 0, which needs no change to the spend owner. Revisit with S8 if grantors' chat is crowded out. |
| 14 (new) | Accept a window of one step's transaction when a grantor is archived, terminated or blacklisted, instead of locking the grantor's employment rows during every step | Yes |

### Migration

`9520_ai_agent_runs`, journal index 12920, timestamp `1795495009520`, is reserved provisionally in
`docs/MIGRATION-ALLOCATION.md`. It carries no deployment authority.
