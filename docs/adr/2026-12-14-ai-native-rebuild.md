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
