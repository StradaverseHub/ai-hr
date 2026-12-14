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

## Addendum: S3 checkpoint and the one change path (design, 14 December 2026)

Status: design only. No source has changed and no test was run. This design was read against
`claude/ai-native-phase0` at `e6cece5dc0` and S1 at `3756fcf235` (PR 491, still being verified). S3 builds in two
parts. S3a is additive and dormant: nothing calls it until S3b wires it into the chat. S3b changes protected AI source
and lands after S6a, S8 and S5.

**Today.** One change can travel four ways:

- signed proposals (`core/proposals/*`, HMAC) confirmed by three confirm modules;
- the own-leave review store `app.assistant_own_leave_review` (migration 0622, touched by 62 later migrations), with
  sealed content, five states and receipt columns per kind;
- the generic own and assigned custody (`core/assistant-actions/generic-review-custody.ts`) on that same table, with
  one adapter per kind and a 10-minute expiry;
- 71 entries in `lib/ai/agent-action-registry.ts`, each with its own tier.

After S3 a change has one path and one record. The rule decides what happens. The module's own function still does
the work. ADR-0151's tiers map onto the four answers: Automatic is "do it", Confirm is "ask me", Approve is "send to
approver", and Handoff is "refuse" with a link to the screen.

### 1. The rule

The rule is a pure function in `core/checkpoint/rule.ts`. It has no model, no clock and no database access. The path
gathers its inputs first. The model supplies none of them.

| Input | Comes from | Values |
|---|---|---|
| Can it be undone | the contract; live facts may only tighten it | yes, no |
| Does it move money | the contract; live facts may only tighten it | yes, no |
| Who is affected | the contract, as a ceiling; live facts may only raise it | self, others, many |
| Is it regulated | the contract | yes, no |
| Is it unusual | the pack's reader, read only when "do it" is otherwise possible | yes, no, not read |
| Always a person | the contract | none, or one of the seven keys |
| Changes controls (new) | the contract: roles, approvers, delegates, or any AI switch, dial, mandate or spend limit | yes, no |
| A decision (new) | the contract: records a decision on another person's request | yes, no |
| Run | the server | person; or mandate that covers it, is outside it, or has ended |
| Dial | the team store; fixed at Ask first in phase 0 | Suggest, Ask first, Do and tell me |
| Outside text | the run: it has read an uploaded file, email or other outside text | yes, no |
| Holds authority | the owner's preview, run as the starter (the person, or the mandate's grantor) | yes, no |
| Another decider | the contract's approver resolver | yes, no |

**Decision table, version `checkpoint-rule:v1`.** The first row that matches wins.

| # | When | Answer | Reason code |
|---|---|---|---|
| 1 | It changes controls, or its always-a-person key is access and roles or a production release | refuse | `ai_may_not_change` |
| 2 | Mandate run, and the mandate has ended or was revoked | refuse | `mandate_ended` |
| 3 | Mandate run, and the change is outside the mandate | refuse | `outside_mandate` |
| 4 | The dial is Suggest | refuse, with a link to the screen | `suggest_only` |
| 5 | The starter holds authority, the dial is Do and tell me, no always-a-person key, not a decision, can be undone, no money, not regulated, not many people, not unusual, no outside text | do it | `low_risk` |
| 6 | The starter holds authority | ask me | the first condition of row 5 that failed, in the order written |
| 7 | Mandate run, a decision, and another person decides it natively | send to approver | `other_decider` |
| 8 | Anything else | refuse | `no_authority` |

Before the rule runs, bad input refuses as `invalid_input`. In a person run, an owner refusal at preview refuses as
`owner_refused`. In a mandate run, an owner refusal for lack of authority under the grantor sets "holds authority" to
no, so rows 7 and 8 decide. All of these are recorded the same way. The other five always-a-person keys never reach "do it": a person run gets "ask me",
and a mandate cannot cover them (`NEVER_DELEGABLE`), so a mandate run refuses at row 3.

**Live facts only tighten.** A pack may compute facts from the real subject. They can make an answer stricter, never
looser. For Leave:

- money becomes yes when the leave is unpaid or an emergency split applies;
- undo becomes no when the contract named in `undo.with` cannot be used by the same person on the same subject now;
- who is affected can rise from others to many, never fall.

**Unusual** is owned by the pack, deterministic and read only when it could change the answer, so never in phase 0.
For `leave.apply` (definition `leave.apply.unusual:v1`), the application is unusual when:

- its working days are above the company's 95th percentile for that leave type, taken from the latest 500 requests
  of that type in the last 365 days;
- that sample has fewer than 20 requests (no history counts as unusual);
- it starts more than 7 days in the past or more than 180 days ahead.

It is one statement through an aggregates-only definer that returns the percentile and the count, never rows. Dates
come from the HR date owner (`lib/hr-date.ts`). Its read budget is one statement. The definition version is stored
on the record. The other four Leave changes never need it: each already fails row 5 on another answer.

**Tests.** The rule's inputs form a closed product: 8 always-a-person values, controls 2, dial 3, run 4, undo 2,
money 2, regulated 2, affects 3, unusual 2, outside text 2, authority 2, decision 2 and another decider 2. That is
147,456 combinations. The test enumerates every one and checks:

1. "Do it" only when every condition of row 5 holds. It happens in 8 combinations.
2. Suggest, controls, access and roles, production release, an ended mandate and an outside mandate always refuse.
3. "Ask me" only when the starter holds authority.
4. "Send to approver" only in a mandate run, for a decision, with another decider, when the starter lacks authority.
5. Raising any of the five answers, adding an always-a-person key or setting controls never turns a refusal into
   something else and never turns another answer into "do it".
6. The phase-0 slice (person run, Ask first) gives only "ask me" (2,304) or "refuse" (9,984).

These counts and checks were tried against a draft of the table while writing this design. The test also pins the
SHA-256 of the full result list. Any change to that list needs a new rule version and a note in this ADR. The record
stores the rule version and the contract's revision. If either differs at confirm, the person is asked to start
again (`version_changed`).

### 2. The one path

One generic path in `core/checkpoint/path.ts` serves every converted change. The contract's owner still computes the
preview and does the write.

| Step | What happens | Locks |
|---|---|---|
| Prepare | The run asks for a change by contract name and input. The server adds the actor, run, dial and outside-text mark (outside text counts as read unless the runner says otherwise). One transaction takes Access shared, then runs the guard (principal, grant, module), the input check, the owner's preview as the starter, live facts, approvers when needed, and the rule. Last, just before the write, it runs `assertAiCentreRunningSharedTx` and the AI pause check, which take the tenant's AI-control lock. It writes the record. For "ask me" and "send to approver" it also writes the sealed input. | Shared Access only. Prepare never takes exclusive Access. The AI-control lock is held only for the write. |
| Card | The card shows the owner's preview, recomputed under the reader. It shows the five answers as labels, the reason, the expiry, and Confirm, Not now and Open the page. Inputs that only a person may give, such as a rejection reason, are typed on the card. | One read. |
| Confirm | One transaction, in this order: (0) contract revision and rule version must match, before the sealed input is read with today's schema; (1) the owner's own lock in the owner's mode, for a Leave request that exists `lockLeaveRequestDependenciesTx` (the Access write lock, then the request's dependency locks), for a new application Access shared and the employment's leave dependencies, as `requestLeave` takes them; (2) the record row `FOR UPDATE NOWAIT`; (3) the guards again under the confirmer's fresh session, and the mandate again for a mandate run (a guard's typed refusal is recorded; any other guard failure is a fault, thrown and not recorded); (4) the owner's preview again as the confirmer, and its digest must equal both the digest the record holds and the digest of the preview the card showed (an approver's card carries the one it opened); (5) the rule again with fresh live facts; (6) `assertAiCentreRunningTx`, which joins the Access mode already held and never upgrades, at the AI generation stored at prepare, with the AI pause check; (7) the owner's commit in the same transaction; (8) the record becomes `committed` with the receipt, and the sealed input is deleted. | Access, then the record row (never waited on), then AI control just before the write. The stop switch takes Access exclusively before AI control, so it waits for a confirm that holds Access. An owner that reads the AI pause itself (the own-leave source) takes AI control at its preview, after Access; a pause it reports at its preview or write is recorded as `ai_stopped`. |
| Refusal | Any refusal rolls the transaction back. A second short transaction records the state and reason (ADR-0084: a refusal is recorded on its own). "Busy" is not recorded: the card reads the result instead. | The record row only. |
| Afterwards | The card reads the record. `committed` shows the receipt, read back through the owner's reconcile. A lost response is settled by reading, never by sending the confirm again blindly. | One read. |

**Idempotency.**

- Prepare carries `prepare_key`, the SHA-256 of tenant, starter, run, step and the intent digest. It is unique per
  tenant. A repeated tool call returns the same record.
- Confirm carries `confirm_key`, a random id made when the card is drawn. A repeat with the same key returns the same
  receipt.
- A record commits at most once. The receipt event id is unique per tenant.

**Double submit.** The second confirm waits on the owner's lock. It then finds the row `committed` and returns the
same receipt. If an owner only takes shared Access, `NOWAIT` on the row answers "busy" and the card reads the result.

**Concurrency with the screen.** The screen path takes the same owner locks. A change made on the screen between
preview and confirm alters the digest, so the confirm refuses as `stale`. The expiry sweep takes rows with
`SKIP LOCKED` and never waits on a row that is being confirmed.

**Two digests.** The intent digest covers the contract, revision, input, subject ids and rule version. It is fixed at
prepare. The reviewed digest is the owner's preview digest under the person who confirms. For "ask me" it is taken at
prepare under the starter. For "send to approver" it is taken when the approver opens the card, under the approver.

**Undo.** Undo is another change through the same path. It names the original in `undoes_review_id`. The card offers
Undo only while the contract in `undo.with` is usable by the same person on that subject. For `leave.apply`, a
pending request is undone with `leave.cancel_own_request` and an approved one with `leave.request_cancellation`. In
phase 0 undo is always "ask me". The timed undo window for "do it" results (ADR-0170 §3.10; loops use 3 or 7 days)
arrives with S4.

**Spend.** A person's confirm calls no model, so a spent limit never blocks it. "Do it" is not carried out in S3.
The branch exists but the dial makes it unreachable. S4 adds carrying it out.

### 3. The review record (migration 9510, provisional)

Three tables, in the `app` schema, following 0622.

`app.ai_change_review`: one row per change an agent asked for.

| Columns | Meaning |
|---|---|
| `id`, `tenant_id`, `company_id` | The subject's company. A setting owned by a company uses that company. |
| `contract`, `contract_revision`, `rule_version`, `unusual_version` | For example `leave.apply`, 1, `checkpoint-rule:v1`. |
| `run_kind`, `run_id`, `mandate_id`, `agent_identity_id` | Person or mandate. Ids only. |
| `starter_user_id` | The person who asked, or the mandate's grantor. |
| `subject_kind`, `subject_id`, `subject_employment_id` | For example `leave_request`. Empty until the owner creates the subject. |
| `undo`, `moves_money`, `affects`, `regulated`, `unusual`, `outside_text`, `always_a_person`, `decision`, `dial` | The inputs as the rule used them. |
| `answer`, `reason` | The rule's output, as closed codes. |
| `state` | `prepared`, `committed`, `declined`, `expired` or `refused`. |
| `intent_digest`, `reviewed_digest`, `prepare_key`, `confirm_key` | SHA-256 values and idempotency keys. |
| `ai_generation` | The AI-control generation at prepare (ADR-0180 stop and resume). |
| `expires_at`, `created_at`, `decided_at`, `decided_by_user_id`, `decided_as` | `decided_as` is starter, approver or agent. |
| `receipt_kind`, `receipt_target_id`, `receipt_event_id` | From the owner's commit. |
| `undoes_review_id` | Set on an undo. |

`app.ai_change_review_pending`: the sealed input (`kid`, `wrapped_dek`, `ciphertext`), with 0622's size check. It
holds the contract's input only: ids, dates and closed values. It is deleted in the transaction that ends the record.

`app.ai_change_review_approver`: `review_id`, `approver_user_id`, `source` (step approver or delegate), `step_id`
and `state` (open, acted, stale).

**No words from the chat.** There is no free-text column. Every text column is a closed code with a CHECK constraint.
The sealed input is checked against the contract's input schema. It refuses any field the contract lists as a human
input. Human inputs go straight to the owner at confirm. A schema test fails if a free-text column is added.

**Tenant and company isolation.**

- Every table carries `tenant_id`. Child keys are composite (`tenant_id`, `review_id`).
- Row security is enabled and forced, with a tenant policy as a second wall.
- `REVOKE ALL` from `PUBLIC` and `ai_hr_app` on all three tables, as 0622 does. These are the table grants.
- Reads and writes go only through owner-only `SECURITY DEFINER` functions that `ai_hr_app` may execute. Each binds
  the tenant from the session.
- The agent principal has no grants (ADR-0151). Rows in a terminal state cannot change. A trigger refuses it,
  except through the erasure path. So the agent cannot edit its own log.

**Who can read it.** Every read is one set-based statement with keyset paging.

| Reader | Sees |
|---|---|
| The starter | Their own records. |
| An approver | Records with an open approver row for them. |
| A company administrator | Records whose company is in `(SELECT app.admin_company_ids())`, once per statement, as the Audit Trail does. |
| A group administrator | The tenant's records. |
| The agent principal | Its own run's records, by run id, during that run. |

The affected employee sees the owner's own history, which already names who decided.

**Effective dating.** The record holds instants, not effective dates. Screens derive dates through the HR date owner.
The leave's own effective dates stay with the leave owner.

**Retention.**

- Records are audit. They are kept with the audit trail.
- Sealed inputs are deleted at the terminal state. The retention tick (`core/ai-retention-maintenance.ts`) expires
  leftovers in bounded, set-based batches with `SKIP LOCKED`.
- Erasure: `core/pdpa.ts` calls a new `app.ai_change_review_redact(employment)` beside
  `app.assistant_own_leave_reviews_redact`.

**How it replaces today's tables without losing history.**

- No row is copied, moved or deleted. The old tables keep their history and stay readable.
- From S3b, converted kinds stop preparing on the old store and stop issuing signed proposals. Old pending rows can
  still be confirmed until they expire. Their confirm code is removed in a later release, once none remain.
- 9510 restates `app.assistant_action_outcome_summary` (0674) with a second arm over the new record, so Outcomes and
  learning read both. The restatement first checks the current function body's hash and refuses on drift.
- The outcome record (ADR-0170 §3.11) points to the review by run id. Nothing is copied.

**Indexes.** These are proposed for the build to verify with plans at the shape of a real group:

- (`tenant_id`, `starter_user_id`, `state`, `created_at` desc);
- (`tenant_id`, `company_id`, `created_at` desc);
- unique (`tenant_id`, `prepare_key`);
- unique (`tenant_id`, `receipt_event_id`) where set;
- (`expires_at`) where `state = 'prepared'`;
- approver (`tenant_id`, `approver_user_id`) where open.

**Read budgets.** The card read, "my pending changes", confirm, the approver list and the administrator list are
each registered in `test/read-cost-ratchets/read-budget-registry.json`. None is added to the unbudgeted list.

**Stopgap: the administrator readers in legacy access mode.** The administrator list and the administrator's card
read scope rows through `app.access_workforce_companies('workforce.view')`. In legacy mode that function works out each
company one by one: about 0.3 to 0.6 s for an administrator of a 71-company group (measured on Actions, run
49328866628: 267 ms of a 281 ms read). The reader's own cost on top is held to 500 ms by the 9510 timing test. This is
a stopgap, and the access-primitive sweep (`docs/adr/2026-12-14-access-primitive-sweep.md`) owns the fix: these readers
move to the fixed shared primitive (precomputed scope) with the rest of that sweep, and no new reader may copy the
legacy call.

### 4. Approver routing

- The approver comes only from the owner. A decision contract gets `approversFor(tx, ctx, input)`. For Leave it
  returns the current step's approvers and active delegates (the 7280 delegated decision set) in one statement.
- The model never names an approver. It has no input for one.
- Approver rows are written at prepare. They are checked again at confirm: the confirmer must still be an approver
  for that same step.
- If the step moved on, for example someone decided on the screen, the card refuses as `stale`. The first approver
  to confirm wins. The others see "already decided".
- The approver's card shows the owner's preview under the approver, who started it (a person, or the agent and its
  mandate's grantor), the five answers as labels, the reason, the expiry, and Confirm, Decline and Open the page.
  Decline closes the card only. The leave request stays pending in its own workflow.
- The approver gets an id-only event through the existing notification owner. It carries no words.
- The card expires after 72 hours (owner decision below), or earlier at the step's own escalation.
- In phase 0 no run reaches "send to approver". Decision jobs under a mandate (ADR-0170 step 5b) are not approved,
  and `leave.approve` is a decision job. S3 builds the resolver, the rows and the approver's confirm, with tests.
  The Approvals inbox entry waits for decision jobs.

### 5. Leave in phase 0

Every phase-0 run is a person run with the dial at Ask first.

| Change (S1 contract) | Today | Phase-0 answer | Why | Preview and commit |
|---|---|---|---|---|
| `leave.apply` | own-leave review store (0622) | ask me | dial; unpaid leave also moves money | today's own-leave candidate preview; `requestLeave(…, tx, reviewed)` |
| `leave.cancel_own_request` (pending) | generic own store, `leave.cancel` | ask me | cannot be undone | `prepareOwnLeaveCancellationSourceTx`; `confirmOwnLeaveCancellationSourceTx` (wraps `cancelOwnLeaveTx`) |
| `leave.decide_request` | generic assigned store, `approvals.leave.decide` | ask me when the person is the current step's approver or delegate; otherwise refuse (`owner_refused`) | a decision; moves money; regulated | `prepareReviewedLeaveDecisionTx`; `decideReviewedLeaveTx`, which returns the decision event |
| `leave.request_cancellation` (approved) | the `/leave` form | ask me when an approver handles the give-back; refuse with a link to `/leave` when the leave type approves give-backs automatically | cannot be undone; the owner's condition of 1 November 2026 that this case has no card | a new read-only preview (`core/leave-cancellation-request-preview.ts`); `requestLeaveCancellation(…, tx)`; the resulting status must equal the preview's |
| `leave.set_team_minimum` | screen only | ask me, from S3b | many people | needs a new `setLeaveTeamMinimumTx`; `core/leave-team-minimum.ts` is protected source |
| today's `leave.edit` | generic own store | stays on the old store | S1 has no contract for it | S1 to add `leave.edit_own_request` |

For decisions, the recommender still shows only "approve" or "needs review" (owner rule, 2 November 2026). The card
never preselects an answer (ADR-0151 §5.2). A rejection reason is the person's own typed words. `leave.adjustment.apply`
stays on its current route.

### 6. Failure and attack paths

| Path | What stops it | The person sees | Recorded as |
|---|---|---|---|
| Prompt injection, in chat or in outside text | The model cannot set the actor, run, dial, facts, answer or approver. The contract checks the input. Subjects resolve under row security. Outside text marks the run and blocks "do it". The card shows the owner's facts. | The owner's preview, not model words. | the answer and reason |
| A preview reused for another record | The input is stored sealed on the server. Confirm carries the record id only. The digest covers the subject ids. Only the starter or a listed approver may confirm. | Refused. | `not_yours` or `stale` |
| The same card confirmed twice | The owner's lock, the row lock, one commit per record, a unique receipt and the confirm key. | The same receipt. | one commit |
| A lost response | The card reads the record and the owner's reconcile. | The result. | nothing new |
| Access lost between preview and confirm | Guards and the owner's preview run again under the confirmer's fresh session. | "You no longer have access to this. Nothing changed." | `access_changed` |
| Facts changed, such as a balance or a step | The digest differs. | "This changed since you saw it." | `stale` |
| A mandate expires or is revoked mid-run | Every step checks the mandate again. New prepares refuse. Pending cards from that mandate refuse at confirm. | Refused. | `mandate_ended` |
| The AI Centre switch turned off, or stop-all | Prepare refuses at the running check. Confirm compares the stored generation, so stop then resume voids older cards. The screen still works. | "The AI Centre is off. Use the page." | `ai_stopped` |
| The spend limit hit | Prepare needs model work, so the run stops. A person's confirm spends nothing and goes ahead. In S4 a pending "do it" falls back to "ask me". | The card stays. | `spend_limit` on the run |
| The card expired | Confirm checks expiry. The sweep closes it. | "This expired. Ask again." | `expired` |
| A release between prepare and confirm | The contract revision and rule version are stored. | "Ask again." | `version_changed` |
| An id from another tenant | Definers bind the session's tenant. Keys are composite. | Not found. | nothing |
| Deciding one's own request | The owner refuses it, and it is never delegable. | Refused. | `owner_refused` |
| The agent edits its log | No grants. Definers only. Terminal rows cannot change. | Not applicable. | not applicable |

### 7. Files, protected source and build order

**S3a: additive and dormant.** It builds on `claude/ai-native-phase0` plus S1. It can build alongside S6a, S8, S5 and
S2, because it touches none of their files except docs and the journal.

| File | Note |
|---|---|
| `db/migrations/9510_ai_change_review.sql` and the journal | The name has the word `ai`, so it is in the agent source scope. |
| `core/checkpoint/rule.ts`, `path.ts`, `record.ts`, `approvers.ts` | New. |
| `packs/leave/changes.ts` | Binds the four Leave changes to the owner functions named in section 5. |
| `core/leave-cancellation-request-preview.ts` | New, read-only. |
| `app/assistant/change-review-actions.ts` and `components/assistant/change-review-card.tsx` | Confirm, decline and the card, following `app/assistant/own-change-proposal-actions.ts`. |
| `core/ai-retention-maintenance.ts` | Sweeps the sealed inputs. It is in the agent scope. |
| `core/pdpa.ts` | Erasure. |
| `scripts/ai-agent-source-scope.mjs` | Adds `core/checkpoint/`. The adjudicator of agent actions belongs in the scope. |
| `test/read-cost-ratchets/read-budget-registry.json` | New budgets. |
| Tests | The exhaustive rule test, path, concurrency (double confirm, stop during confirm, sweep during confirm), isolation, injection and parity tests. |

S3a must not change the provider-data closure. The builder proves this with
`node scripts/ai-provider-data-source-manifest.mjs --check`. It does change the agent source manifest (the migration,
the retention tick and the scope).

**S3b: protected wiring.** It lands after S6a, S8 and S5 are on `claude/ai-native-phase0`.

| File | Change | Also changed by |
|---|---|---|
| `core/harness/tools.ts` | The suggest binding prepares converted Leave changes through the checkpoint. The model sees the same result shape as today. | S2 (later, five fixed tools) |
| `core/proposals/suggested.ts`, `leave-apply.ts`, `leave-cancel.ts`, `leave-decide.ts` | Stop signed proposals for converted kinds. | none known |
| `core/teras-wiring/turn.ts` | Cards carry the record id for converted kinds. | S5, S8 |
| `core/teras-wiring/turn-card.ts` | S5's signed card token carries the record id. | S5 (new file) |
| `lib/ai/agent-action-registry.ts` | Converted kinds point to the checkpoint. | none known |
| `core/leave-team-minimum.ts` | Adds `setLeaveTeamMinimumTx`. | none known |
| `core/harness/spec.ts` and the spec tests | Only if model-facing text changes. Then version 34, after S6a (32) and S5 (33). | S6a, S5 |
| ADR-0151 and ADR-0170 | Amended in the same pull request: tiers become answers, and mandate cards. | none |

**Conflicts.**

- `turn.ts` with S5 and S8.
- `turn-card.ts` with S5.
- The spec numbering with S6a and S5.
- `core/harness/tools.ts` with S2. If S2 lands first, its run tool calls the same prepare.
- The journal and `docs/MIGRATION-ALLOCATION.md` with S6b, whose uncommitted `9500_ai_sensitive_type_mark` takes
  index 12900.
- This ADR with the S5 addendum. Both append, so the conflict is trivial.

**Spec version and re-binds the release coordinator will need.** The builder never re-binds.

- S3a: regenerate the agent source manifest (`scripts/ai-agent-source-manifest.mjs` into
  `lib/ai/module-agent-source-manifest.ts`). There is no provider-data re-bind if the closure check stays unchanged.
- S3b: regenerate the provider-data manifest (`scripts/ai-provider-data-source-manifest.mjs`). Re-bind all 31
  approvals in `lib/ai/provider-data-approvals.ts`, which all bind the one shared digest, `teras_harness_turn_v1`
  included. Add a note in `docs/reviews/ai-functions-board-source-binding-2026-11.md` and regenerate the agent
  manifest again. S3b is designed to change no transform, field or purpose. The record id travels in the server-side
  card, as today's signed proposal does, and never reaches the model. If the builder finds that the model must see
  something new, it stops and asks the owner. Spec version 34 is taken only if model-facing text changes.

### S1 changes the checkpoint needs

1. Change contracts get steps bound to a transaction: `preview(tx, ctx, input)` returns the review and its digest;
   `commit(tx, ctx, input, reviewedDigest)` returns the receipt; `reconcile(tx, ctx, receipt)` reads the outcome.
   They stay sealed, and only `core/checkpoint` can call them (`invokeChangeTx`). Today `call` takes no transaction.
2. `humanInputs`: the fields a model never supplies.
3. `revision`: a number raised whenever inputs, effect or facts change.
4. Two new facts: `changesControls` and `decision`.
5. `affects` is documented as a ceiling. An optional pack hook `liveFacts` may only tighten. An optional `unusual`
   reader carries its own version.
6. `approversFor` on decision contracts.
7. `undo.with` names contracts the same actor can use on the same subject. This is checked live.
8. A preview for every change, so `ToolNotInvocableError('preview_path_not_built')` no longer applies to changes.
9. A contract for today's `leave.edit` (`leave.edit_own_request`).

### Riskiest point

The confirm transaction. In one transaction it must:

- take the owner's lock first (for Leave, the Access write lock);
- lock the record without waiting;
- let the AI-control check join that lock without upgrading, as late as possible, just before the write;
- re-run the guards and the owner's preview under the confirmer;
- commit the owner's write and the record together.

If it gets the order wrong it deadlocks under load. If it gets the comparison wrong it commits a change that was
previewed on other facts. For a mandate card, an approver could confirm a change a step no longer allows. The design
lowers this risk in three ways:

- it reuses the Leave sources that already work this way (`decideReviewedLeaveTx`, the own-leave store's confirm);
- it fixes one lock order: Access, then the record row (`NOWAIT`), then AI control just before the write;
- the concurrency tests run on Actions: two confirms, stop-all during confirm, the sweep during confirm, and a
  screen decision between preview and confirm.

### Decisions for the owner

| # | Decision | Recommendation |
|---|---|---|
| 1 | Phase 0 runs with the dial fixed at Ask first. There is no dial store until Teams, so "do it" cannot happen. | Yes |
| 2 | Approver and mandate cards expire after 72 hours. Chat cards keep today's 10 minutes. | Yes |
| 3 | Company administrators read AI change records for their companies, and group administrators for the group. | Yes |
| 4 | A pending card prepared under a mandate is refused once the mandate ends, even though a person would confirm it. | Yes |
| 5 | The "unusual" definition for leave applications in section 1. It is first used only when a team gets Do and tell me. | Approve as a start; review against measured data first |

### Migration

`9510_ai_change_review`, journal index 12910, timestamp `1795495009510`, is reserved provisionally in
`docs/MIGRATION-ALLOCATION.md`. It is renumbered above whatever has landed at integration, under the owner's rule of
8 December 2026. It applies as the restricted owner and needs an owner-role rehearsal on a populated baseline. It
carries no deployment authority.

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
| `core/harness/spec.ts` | Version 34 (S6b took 33); progress keys; first-token and idle timeouts | yes | S6a: version 32; S6b: version 33 |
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
| `test/harness-spec-v34.test.ts` (new) | Spec digest | no | follows S6b's v33 test |
| ADR-0082, [ADR-0169](0169-assistant-context-harness-and-disclosure-repivot.md) | Amended in the build pull request | no | none |

**Build order.** S6a and S8 land on `claude/ai-native-phase0` first. S5 then rebases on them.

1. Transport: the streamed OpenRouter request and reader, spend evidence from the final chunk, the streamed carrier
   profile.
2. The gateway's `converseStream` and `ModelClient.stream`. The release module, with its property test.
3. The runner and spec v34. Trace timing.
4. `turn.ts`: event sink, stop recheck, closed tab, signed card.
5. The route, the client hook, the render action, messages and read budgets.
6. The timing test at scale. The staging measurement, under a queue lease.
7. The ADR-0082 and ADR-0169 amendments.

### 8. Spec version and protected source

- **Spec version.** Main and phase 0 are on version 31. S6a takes 32. S5 takes 33. If another slice takes 33 first,
  S5 takes the next one. `HARNESS_SPEC_DIGESTS` stays append-only. S6b took 33, so S5 is version 34. If 33 is amended
  in place before S5 lands, the slice that merges second recomputes the 34 digest.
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
- (f) The shared stop read (build notes, follow-up of 15 December 2026; ADR-0169 §13). A single AI function switched
  off mid-answer is caught when the call returns, by the gateway's own check, instead of within about 1 s. A stop of
  the whole AI Centre is still honoured within about 1 s. Recommendation: accept.

### Build notes (steps 3 to 7, 15 December 2026)

What was built differs from the design above in these points:

- **Spec 34.** The `stream` section holds the release rule's revision (`rule: 1`), the first-token and idle limits
  (15 s and 20 s) and the closed progress keys (`reading`, `looking_up`, `checking`, `preparing`, `writing`). Nothing
  the model is sent changes. The retract and dropped-connection copy are messages
  (`aiCentre.conversation.stream`), not spec text.
- **Timing names.** `trace.budgets.timing` holds `streamed`, `firstEventMs`, `firstTextMs`, `replyCompleteMs`,
  `doneMs`, `disconnected`, `stopped`, `stopChecks`, `retractions: [{attempt, reason}]`,
  `modelCalls: [{step, startMs, responseMs, firstTokenMs, lastTokenMs, endMs}]` and `tools: [{step, tool, ms}]`.
  Admission and time to first byte are not split: the gateway admits and dispatches inside one call. Both fall
  between `startMs` and `responseMs`. Settlement is the gap from `lastTokenMs` to `endMs`. A turn with no stream still
  records `modelCalls` and `tools`.
- **The card is sealed, not only signed** (review of 15 December 2026). The browser only carries it, and it holds
  whole proposals (their signatures, authority, subject and record ids) that the chat action kept on the server. It is
  sealed with AES-256-GCM under a key derived from `TERAS_PROPOSAL_SECRET` for `teras:streamed-turn-card:v2`, with the
  tenant and the login as associated data, and it still expires after 10 minutes. The render action does no database
  work.
- **No `notice` event.** The privacy notice (S6b) is the `privacyNotice` flag on the sealed card. The chat renders it
  from its messages, as for a whole reply. A stop ends with `error` (`ai_control`) and that code's fixed copy.
- **A stop mid-answer.** The recheck withdraws shown words within about 1 s. The call in flight finishes and is
  accounted for. The gateway's own check after the call then refuses the stopped turn, so it ends as `ai_control`
  with no outcome record, as a stopped call did before S5. Only a stop seen between steps reaches the trace as
  `stopped`.
- **The route.** `app/api/assistant/turn-stream/route.ts` delegates to `app/assistant/turn-stream.ts`, which now also
  holds the chat command's `storeTurn` and `learnFromTurn`. It loads the wiring only when a turn runs. Refusals before
  the stream answer 403, 400, 401 or 409 with no body, and the browser then asks through the unchanged chat action.
  A chat window that once gets a refusal stays on the action for the rest of its life. A dropped stream keeps the
  previous continuation, so the conversation goes on.
- **Where it is on.** The floating window and Ask try the route only when mounted with `streamReplies`, as
  `app/layout.tsx` and the Ask page mount them. Without it, each turn uses the chat action exactly as before.
- **Not streamed.** A file import and a clarification answer still go through the chat action.
- **After the review of 15 December 2026.**
  - A person who leaves during the checks before the stream starts no turn: the route reads the request's abort
    signal there and wherever it decides that the person has gone. Next does not cancel a stream whose response is
    already gone, and the browser has by then asked the chat action.
  - A reply that did not stream as it is (a fixed or fallback reply, a routed turn's contact route, the crisis safe
    message) is sent whole as text before the card. If the card cannot be rendered, the person still has the words;
    with no words at all the turn fails rather than passing for an answer.
  - A turn that ended early does not advance task memory, as it is not stored in the chat either.
  - Each stop recheck is one transaction, at most one per second of words being sent, counted on the trace as
    `stopChecks` and budgeted in `test/teras-turn-stream.test.ts`. The follow-up below made it cheaper and shared.
- **The shared stop read (follow-up, 15 December 2026).** The review asked whether a recheck per stream each second
  holds at scale. It did not: each open chat cost one transaction of four statements and the shared Access lock each
  second.
  - The recheck is now one indexed read of the tenant's stop row (stopped and version), compared with the turn's
    admitted generation. It takes no Access lock and reads no AI function. A stop, or a stop and resume since the turn
    began, still withdraws the shown words within about 1 s.
  - Every open stream of a tenant in one process shares one read per second (`core/teras-wiring/stop-signal.ts`).
    The cache key is the tenant id only. A stream never uses a read older than itself, and acts only on its own
    tenant's row.
  - `stopChecks` now counts the shared reads a turn started. A read another chat of the tenant started is not counted
    again.
  - Trade-off, for the owner as decision (f): a single AI function switched off mid-answer is caught by the gateway's
    check when the call returns. The turn then ends as `ai_control` and the shown words are withdrawn. ADR-0169 §13
    records it.
  - Tests: `test/teras-stop-signal.test.ts`, with no database, covers the sharing and tenant isolation.
    `test/teras-turn-stream.test.ts` covers N concurrent streams of one tenant (about one read a second in all, not
    N), the stop and the function-switch path.
- **CI timing.** The scale test is `test/teras-turn-stream.test.ts`, not an extension of
  `test/teras-turn-timing.test.ts`, because S8 edits that file. It holds the route, the refusals, the closed tab, the
  stop, p95 over 30 runs with the proposed limits, and the read budgets: the route reads no more than the chat
  command, and the render action does no database work for a card without decisions.
- **Pending.** The staging measurement (section 5, point 2) and the proof of progressive delivery through staging's
  proxy create data and need a staging queue lease. They are not done.

### Migration

None is needed. S5 adds no migration and holds no allocation. `9500` (journal index `12900`) is S6b's
`9500_ai_sensitive_type_mark`. The timing joins the trace's existing `budgets` group in its JSON column.

## S3b build notes (protected wiring, 15 December 2026)

What was built for S3b, and where it differs from the S3 addendum above (sections 5 and 7).

- **The chat's change card.** `core/change-cards` holds it: `card.ts` (the card and its checks, pure), `prepare.ts`
  (the chat's prepare through the one path), `confirm.ts` (the card's confirm and discard) and `token.ts` (the card's
  confirm token). The suggest binding in `core/harness/tools.ts` still resolves what the person asked for from their
  own records and words (`core/proposals/suggested.ts`); for a converted kind it now prepares through
  `prepareChange` with the contract's own steps and the person-run server, as `prepareContractChange` does. A turn is
  one run, and each distinct change asked for in it is one step, prepared once.
- **Converted kinds.** `leave.apply`, `leave.cancel` (`leave.cancel_own_request` when pending,
  `leave.request_cancellation` when approved) and `approvals.leave.decide` (`leave.decide_request`). The registry names
  them in `checkpoint.contracts`; `CHAT_CHANGE_CONTRACTS` in `card.ts` is the same list, and a test holds them equal.
  None of the four `core/proposals` preparers issues a signed proposal for them any more. Their confirm code, the old
  stores and the browser routes are unchanged, so a review issued before S3b still confirms until it expires.
- **`leave.edit` stays on its store.** S1's `leave.edit_own_request` contract exists, but the chat never prepared a
  leave edit (the binding pointed to the review page). Converting it means the model sending new details (which
  request, the new dates), which the hard rule leaves to the owner.
- **`leave.set_team_minimum`.** `setLeaveTeamMinimumTx` and a read-only `previewLeaveTeamMinimumTx` are added to
  `core/leave-team-minimum.ts`; the screen's `setLeaveTeamMinimum` now opens a transaction and calls the first. The
  contract's steps are bound, so the fixed tool answers "ask me" for a company administrator and refuses an unchanged
  value (`unchanged`) or anyone else (`not_allowed`). The chat has no suggest path for it.
- **What the model sees is unchanged.** The suggest result keeps its shape and its notes: the review note for a card,
  the form note when the leave application can only go through the form, and the pointer note otherwise. The record
  id, digest and confirm key stay in the server-side card (`ToolRun.change`, then the turn's `changes`), as the signed
  proposal did. No provider-data transform, field or purpose changes, so the spec stays at version 34. One visible
  difference: a multi-day or half-day application that the owner can preview now gets a card ("ask me", the review
  note) where it used to get the form card (the form note). Both notes were already in the spec.
- **Where the card travels.** The turn's `changes` (`core/teras-wiring/turn.ts`, the type and the return only; the
  import line and the stop-recheck region are untouched) and, for a streamed turn, S5's sealed card
  (`core/teras-wiring/turn-card.ts`), which checks each card on the way in. The render action still does no database
  work. The browser gets only what the card shows and, per "ask me" card, a confirm token: AES-256-GCM under a key
  derived from `TERAS_PROPOSAL_SECRET` for `teras:chat-change-card:v1`, with the tenant and the login as associated
  data, expiring with the record. The record id, digest and key are never in the page in the clear.
- **The person's confirm.** `app/assistant/change-card-actions.ts` opens the token for the session's own login and
  tenant (another person's, another tenant's, a changed or an expired token is refused before any read), takes only
  the card's human inputs, and calls `confirmContractChange` with the `shownDigest` the card showed. It runs in the
  action's review-route pause scope (`withAgentActionPauseScope`), so the per-action pause (WP12) stops it, as it
  stopped the signed-proposal confirm. Prepare checks the module pause only, as the old chat prepare did. The replies
  are fixed codes the card turns into its own words: done, refused (with the owner's page), changed (stale), AI
  stopped, retired (already closed), busy and unavailable. Discard calls `declineChange`.
- **The card in the chat.** `components/ai-centre/change-card-actions.tsx`, inside the existing reply. A decision card
  shows the recommender's "approve" or "needs review" only, preselects nothing and keeps Confirm off until the person
  chooses; a rejection is sent only with the reason they typed. An application card prefills the person's own words
  from the chat and requires a remark when the leave type does. A refusal card has no buttons, only its page.
- **Leave rules (section 5).** A decision asked for by someone who is not the current step's approver or delegate is
  refused at birth with reason `no_authority` and the owner's code (`request_not_found`, `not_your_decision`): in a
  person run the rule records an owner refusal for lack of authority that way. A give-back on a leave type that approves
  give-backs itself is refused with a link to `/leave` (`use_leave_page`).
- **Re-review items.** (a) The approver open's AI check is in S4 (`openChangeAsApprover` runs
  `assertAiCentreRunningSharedTx` and the server's `aiGateTx` before keeping the approver's preview), and the other S3
  re-review items are folded into 9510 and `core/checkpoint` there. S3b edits neither and has no approver card in phase
  0. A test that an approver cannot open a card while the AI is stopped is still missing from S4's suite.
- **Not done here.** The learning signals the old proposal card posted (`recordCardSignalAction`) are not posted for
  change cards. The new copy in `messages/ai-centre` needs translation review for ms, ta, th, vi and zh.
- **Re-binds for the release coordinator.** The agent source manifest and the provider-data manifest digests move
  (`core/harness/tools.ts`, `core/proposals/*` and `core/teras-wiring/*` are in their closures); all 31 approvals in
  `lib/ai/provider-data-approvals.ts` need re-binding. `test/provider-data-review-gate.test.ts` fails until then.
