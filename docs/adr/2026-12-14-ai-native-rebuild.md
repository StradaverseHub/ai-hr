# AI-native rebuild: tool contracts, one checkpoint, and teams of agents

Date: 14 December 2026

Status: **Direction approved; phase 0 authorised.** The owner asked on 14 December 2026 for a new plan for the AI
layer, reviewed it the same day as a visual plan with 14 decisions, and answered "Okay lets proceed". This record
takes that answer as approval of decisions 1–8 and 11–14 as worded below, and as the go-ahead to build phase 0.
Decision 9 was settled on 20 December 2026 (see "The pilot"); decision 10 needs the owner's own input and stays
open. Earlier the same day the owner ruled on three points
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
| Tools | A module function that an HR job needs declares a contract (decision 1). A generator builds the catalogue. The model is given five fixed tools: find a tool, describe it, read, preview, run. |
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
| 1 | Rebuild the AI on generated tools. **A function gets a contract when a real HR job needs it**, not because it exists. The older layers are deleted as the jobs they served convert. | Approved; changed by the owner, 27 December 2026 (see "Converting by job"). It first read "Every module function gets a contract" |
| 2 | One checkpoint in place of the separate gates, with the always-a-person list above. | Approved |
| 3 | AI teams finish routine work. "Ask first" is the default. "Do and tell me" is for low-risk work that can be undone, offered as trust is earned. | Approved |
| 4 | Scheduled agents may use the model, under a named mandate (which agent, which skills, which companies, until when) and a monthly spend limit per company, re-checked at every step. | Approved |
| 5 | One approval per payroll. The Payroll team prepares everything. A person approves the close, the bank file and the statutory submission. | Approved |
| 6 | Self-improvement up to staging. Skills tune themselves within tests. Code fixes reach staging on their own, never for payroll calculation, database changes or access control. Production stays the owner's. | Approved |
| 7 | Names: Ask, Work, Teams, Skills, Automations, Settings, all inside AI Centre. Each team is named by its job. Loops stay as the process view inside a team. Workers and Control Tower go. | Approved |
| 8 | Leave converts first, then payroll. | Approved |
| 9 | The pilot and its baseline month. One company, payroll only at first. Baseline month: January 2027. The company's name is kept out of this public record. | **Decided by the owner, 20 December 2026** (see "The pilot") |
| 10 | Legal advice on data protection and the provider data agreement. The current provider stays for the pilot; a provider change is a separate change. The provider account is ours (see "The provider account"). | Settled on the owner's word, 20 December 2026: the lawyer has signed off. The advice itself is not recorded here; any condition in it applies before a pilot |
| 11 | Customers create their own teams, opening in phase 4. A team can never reach more than the person who made it. | Approved |
| 12 | Speed targets are release gates: first words in 1 second, a simple answer in 3, a prepared change in 8, long work in the background. | Approved |
| 13 | Few agents per team: one, unless the team needs an independent checker where money moves or a safety split between reading outside text and changing records. Six agents in four teams to start. | Approved |
| 14 | People are members of teams as approvers and exception handlers, which gives no new access. A restricted efficiency page compares people, as a group, with the agents on the same work. It never marks a named person as redundant. The owner's lawyer confirms the wording. | Approved |

The targets in decision 12 and the measures in the roadmap are proposals until the first measurements exist.

### Converting by job

Owner decision, 27 December 2026 ("Change decision 1"), on the recommendation to convert by job and not every function.
On that day 52 functions had a contract and 2,005 were on the packs' pending lists. By their names, a little under half of
the 2,005 are helpers that no person would ask for, and the rest are roughly half reads and half changes.

- **What converts.** A function gets a contract when a stage of a team's loop, or a question people ask and Ask cannot
  answer, needs it. The slice names that job.
- **What does not.** Helpers, set-up that is rarely changed, and anything on the always-a-person list. A function that is
  decided against is moved from its pack's pending list to its internal list, with the reason.
- **Why.** The model picks a tool by searching the catalogue, so many near-identical tools make a wrong pick more likely.
  Each contract also needs its own tests, and the owner's approval of every new field it may send.
- **What stays.** `core/tool-contract/coverage.ts` is unchanged: every function a converted pack's facade exports is
  contracted, internal or pending, a new export needs a contract or an internal mark, and a pending list only shrinks.
  A pending entry now means "not decided yet". It is no longer a promise to convert.
- **Order.** First, prove the 52 with a real model. Then let the chat draw cards for the changes that already have a
  contract and no card (Claims, Attendance, Payroll and Employees). Then the gaps in the pilot's payroll work. Then what
  people ask for.

### The pilot

Owner decision, 20 December 2026 (decision 9): the pilot is one named company, and its baseline month is January
2027. The name is held in the owner's private notes because this repository is public.

- The pilot covers payroll only at first. The attendance and claims parts of phase 1 join once the pilot company
  records attendance and claims in the product; until then there is nothing for those agents to prepare or measure.
- The baseline is the payroll team's own hours preparing the January 2027 payroll, noted by a person as they work.
  The time between opening and closing a run is calendar time and is not the measure.
- This settles who and when. It turns on no AI and authorises no production change. Phase 1 still waits for phase 0
  to be signed off, including the legal advice (decision 10).

### Data sent to a model

The four field classes and identifier screening stay. Phase 0 closes four gaps:

1. Names of other people in a typed question become placeholders before the question leaves.
2. Each leave, claim and pay item type carries a "sensitive" mark, replacing the fixed word list. A new type
   starts as sensitive until an administrator says otherwise.
   *Amended 28 December 2026 for leave types only:* the administrator's choice was removed; a new leave type stays
   sensitive and a rename can only raise the mark. See
   [the leave type AI name mark record](2026-12-28-leave-type-ai-name-mark-no-box.md).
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

### Default monthly spend limit

Owner decision, 20 December 2026 (input C of the phase 0 review): each new customer starts with a limit of US$25 a
month for AI use. The limit can be changed for each customer, and a large customer gets its own figure.

- **Basis.** GPT-6 Luna cost US$0.00068 a question over 134 scored answers (run `41740712701`, 3 November 2026). The
  estimate doubles that for longer chats and later prompt changes, and assumes US$0.004 for an eight-step agent run.
  On assumed heavy use (2,000 questions and 500 agent runs a month per 100 employees) that is about US$4.80 per 100
  employees, so US$25 covers about 500 employees.
- **Limits of the basis.** Usage volumes and the agent-run cost are assumptions; nothing has run at real traffic.
  Review the figure after the pilot's first month, and again before choosing a dearer model.
- **Not built.** A limit can be set for a customer today, but a new customer does not receive one automatically, and
  without one chat has no monthly dollar limit. Applying the default is separate work that needs the owner's go-ahead.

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
- From S3b, converted kinds stop preparing on the old store and stop issuing signed proposals in the chat. Old pending
  rows can still be confirmed until they expire. Their confirm code is removed in a later release, once none remain.
- Amended at the S3b review: the module-action pages `/assistant/leave` and `/assistant/approvals` keep preparing on the
  old stores until a later release. Their browser handlers still prepare old-store reviews for a leave application
  (`core/assistant-actions/own-leave-browser.ts`, `prepareOwnLeaveReviewTx`), a pending withdrawal
  (`leaveCancellation` in `core/assistant-actions/module-action-server.ts`) and an assigned decision
  (`assignedDecision`, `prepareLeaveDecisionReview`). S3b leaves those routes in place. A change confirmed on both a
  page review and a chat card is refused the second time by the owner's own checks: a decision by the reviewed
  digest's request and step versions and the pending-step check; a withdrawal because the request is no longer
  pending; an application by the old review's available-balance recheck (`own-leave-store.ts`) and the card's digest,
  which both move once the first application reserves its days, and, on a leave type that restricts duplicate
  applications, by `DuplicateLeaveApplicationError` (`core/leave.ts`). Moving these pages to the checkpoint is a later
  release's.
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
| Triggers and policies | Event attribution on `domain_event`; the refusal on `assistant_own_leave_review` and on 17 control tables; decision guards on 99 tables, decided-state on the six an agent's own leave changes write (`leave_request`, `leave_request_date`, `leave_cancellation_request`, both step tables and `personnel_posting`) and refusing any write on 93 more (section 4's starting list and every table the ratchet scan found); the resume definer trigger on `ai_change_review`, with the retention-session policy and `resume_after`-only guard on `ai_agent_run`; run and step rows final once terminal, except through erasure; three RESTRICTIVE policies. A trigger on a large table takes a brief share-row-exclusive lock, so 9520 ships in its own window. |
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
| Unauthorised | The acting session calling each of S3's person functions, a sample of the 34 legacy completes, the follow-up, learning-signal and task-memory writes, and a write to each of the 99 guarded decision tables (a deciding write to the six decided-state ones, including `leave_cancellation_step`): each refused. Pending steps from the agent's own `leave.request_cancellation` are still written. An event inserted with an invalid acting value is refused, not written unattributed. A forged acting value; a value left on a reused connection after its transaction; a value used after the lease lapsed. A person granting a contract they lack. |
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

### Build adjustments (S4 build, 15 December 2026)

The build follows the design above with these changes. Each was made because the design's version could not be built
as written against the merged S3 (PR 493, `d862e06f62`) or the protected source, or because a review asked for it.

**S3 change requests.** Option chosen: **fold into 9510 in place.** 9510 has been applied nowhere, so items 1 to 3 and
7 to 8 above, and the S3 re-review notes, change its SQL directly rather than through drift-guarded restatements in
9520. Its SHA-256 is re-pinned in `test/helpers/approved-upgrade.ts` and `docs/MIGRATION-ALLOCATION.md`
(`43625a47…`). Item 4: the agent-principal mandate branch of the person prepare is kept, refusing. The coordinator's
re-review items are in the same commit: `openChangeAsApprover` runs the server's `aiGateTx` before
`openChangeReviewAsApproverTx`; a confirm from an old tab (a record the same person already decided) answers an
unrecorded `reopen`; only an `AiAllowanceError` whose reason is `paused` is recorded as `ai_stopped`, any other reason
answers `try_later` and records nothing; the Access rule is written on `ChangeOwnerSteps.lockTx`, and the stale
comments in `record.ts` and 9510 are corrected. A non-mandate card keeps S3's guarantee that only a person confirms it.

**Migration 9520.**

1. *Mandate companies* are a `company_ids uuid[]` column on `teras_mandate` (1 to 50 entries, CHECKed with the
   contracts), not a `public.teras_mandate_company` table. A run reads its mandate in one row; erasure is unchanged.
2. *No `bulk_job_kind` row, handler registration or lane change.* `core/bulk-job-lanes.ts` is in the provider-data
   closure, and the resume tick needs a scheduler that S7 owns. The `ai_agent_run` handler, admission and resume tick
   are built and tested here (tests insert the kind row inside the test); S7 adds the kind row, registers the handler in
   the `default` lane and schedules the resume tick. Until then no installation can enqueue an agent run.
3. *`core/mandates/*` is not edited* (provider-data closure). The agent-mandate grant is the definer
   `app.ai_agent_mandate_grant`, called by `core/agent-run/grant.ts`. The existing `revokeMandate` revokes an agent
   mandate (it is generic); the existing `renewMandate` refuses one (its job type is not a work job type), so an agent
   mandate is renewed by a new grant.
4. *The release gate is twice off.* `app.ai_agent_release_gate` holds one row, `do_it_enabled=false`; only the
   owner's own session (never a definer, never the application) changes it, and the acting commit refuses (0A000) while
   it is off. In code, the runner passes no dial: a mandate step runs at `PHASE_ZERO_DIAL`, whose rule never answers
   "do it". `test/agent-run-dormancy.test.ts` proves both, and turns the gate on only inside its own transaction.
5. *Five acting record definers*, not four: prepare, nominate, lock, commit and close, matching S3's split of
   nomination from the row lock. Close only ever closes the run's own prepared "do it" (refused or expired); "ask me"
   and "send to approver" cards are the person's to decide and otherwise expire through the retention runner.
6. *The administrator reader* uses `app.access_workforce_companies('workforce.view')`, as 9510's administrator reader
   does, instead of `admin_company_ids()`, so both administrator views of agent work answer the same scope.
7. *The event attribution trigger is SECURITY DEFINER*: `app.ai_agent_acting()` is not executable by the application
   role. Outside an acting session it changes nothing, except that it refuses a forged mandate attribution.
8. *Person-only and decided-state triggers read the setting itself*, so a table another role writes cannot fail on
   execute privilege; a present but invalid acting value is refused wherever it is checked in full.
9. *Indexes* carry `id` for keyset paging: grantor, company and tenant-newest pages each have their own index, plus the
   resume partial index and two partial indexes on `app.ai_change_review` (by run; by mandate and time, for admission).

**Runner.**

10. *"Do it" commits in the run's next unit*, as its own planned step (`commit`), never in the unit that prepared it, so
    a lease loss between the two leaves a sealed record that the next holder commits or closes.
11. *Gate closed.* When the commit finds the release gate off, the run ends `refused` with reason `gate_closed` and the
    record is left to expire (15 minutes). It does not fall back to asking: the same intent cannot be prepared twice
    in one run.
12. *Reads run in the fixed tools' own transaction* (a tool session opened for the grantor narrowed to the run's
    company), bracketed by two fenced transactions: the step is planned before, and recorded after. The input's
    subject is checked before the read (one statement) and the output's subjects after it; a read whose record or
    subject check fails is withheld from the planner (fail closed).
13. *A step guard's own refusal* (a revoked mandate, a retired agent, a stop switch, a limit, a lost lease) is not a
    record refusal: it ends the commit as a fault, and the runner then closes the record through
    `closeMandateContractChange` with `mandate_ended`, `ai_stopped` or `access_changed` (nothing for a lost lease, whose
    next holder decides).
14. *Outcome records* are written by the runner after each committed change and once per run (summary), each in its
    own short transaction under a per-mandate lock with an existence check. Corrected by the runner review (item 4,
    see 18): the kind's `settle` runs for every job that ends (completed, failed or cancelled) and writes the summary
    of any ended run that lacks one and the card or change record of any step that lacks one; a run that ends with no
    unit left to run (stopped while waiting, or before its claim) has its summary written by the stop. An erased run
    gets none.
14b. *What the planner reads is disclosed by S6b's policy* (coordinator, 15 December 2026, after S6b merged at
    `a42dd6622d`). A read or preview reply reaches the planner only through `core/tool-catalogue/disclose.ts`, the
    disclosure step the S2 fixed tools left to S4. It uses the chat's own parts: S6b's `TurnDisclosure`, read once per
    runner unit by `readTurnDisclosure` under the grantor narrowed to the run's company (one transaction, at most two
    statements, no Access lock), and the harness's `DisclosureLedger`, `bandOf`, `typeNameKey` and `screenIdentifiers`.
    The rules are the chat's: a field screened as a type name sends only a name the marks release, otherwise the
    ledger's one placeholder for that name; while any company of the tenant is strict no type name is released (S6b
    follow-up, PR 505); a strict company (or a strict company the narrowed grantor administers) also withholds every
    `name` field; figures leave as placeholders with bands; personal facts about another person, and every name, are
    withheld; other held values stay held. It fails closed: a policy read that fails, answers anything malformed or
    is given a malformed company id is `TURN_DISCLOSURE_CLOSED`. No placeholder is resolved on the way back: the
    planner's input reaches the contract as it came, and no agent skill's contract declares a type-name input. The walk is S4's because
    `discloseToolOutput` walks a semantic-model entity, and a contract declares its own fields with no entity; and
    `core/harness` is in the provider-data closure, which S4 does not change. A narrowed grantor is never a group
    administrator, so a run cannot change the strict setting.

**Runner and database reviews (15 December 2026).** Changes asked for by the runner and disclosure review and by the
database and authority review. 9510 and 9520 are applied nowhere, so both were edited in place and re-pinned.

15. *Declared subjects* (runner review, blocker 1). Visibility that is not a grant (the grantor's own records, line
    reach) can cross companies, so every contract offered to an agent declares in `core/agent-run/subjects.ts` which
    input and output fields name whose records (an employment, a leave request, a leave cancellation) and how its rows
    are tied to the run's company. The runner checks every subject an input names before any owner runs, and every
    subject an output names (held values read) before the planner sees the reply, one statement each; an undeclared
    field named for a subject is checked by its name, and a value that is not a record id is checked as nobody's
    record. A contract with no declaration is not offered. `test/agent-run-subjects.test.ts` fails the build for an
    undeclared id or subject-named field at any depth, a declaration naming a field the contract no longer has, and a
    read tied by an output field the runner cannot read. `leave.own_credit_history` is dropped from the leave agent's
    reads: its rows name records through fields the runner could not tie to the run's company. The skill reads
    `leave.balance` only.
16. *Request ids are checked against the run's company* (runner review, item 2). A leave request or cancellation id
    resolves to its employment, which must be the grantor's own in the run's company. A grantor employed in two
    companies sees nothing of the other, and naming the other company's employment, request or cancellation is refused
    `subject_outside` before anything runs (`test/agent-run-runner.test.ts`, 11).
17. *Crash recovery* (runner review, item 3). A change step that began and was never recorded is settled from the
    record its prepare wrote, found through the run's record index (run, step): it waits on its card, carries its "do
    it" on, or counts its refusal. Only a step with no record ends the run `uncertain`. A step recorded whose run never
    reached its wait waits on the same card again, its outcome record written once. Both crash points are tested.
18. *Settle* (runner review, item 4): as corrected in 14. `app.ai_agent_run_settle` reports what is missing, so the
    owner's session reads no table itself.
19. *The grantor's stop* (runner review, item 5): `app.ai_agent_run_cancel`, not the bulk-job cancel, whose semantics
    are shared and unchanged (a running agent job sits in `finalizing`, which that cancel answers as final). A run not
    yet claimed or waiting on a card ends `cancelled` at once and its card is declined as the grantor; a running run is
    marked, and its next planning or step begin refuses `cancelled`; a card it has just prepared is declined by its
    finish. No open card is left.
20. *Resume admission* (runner review, item 6; database review, D2). The operation key is the run, the card it waits on
    and its wake count, so admitting the same wake again returns the same job; the admission moves `resume_after` ten
    minutes on, so the next tick does not admit it again; the claim that wakes the run counts the wake. Each due row is
    admitted in its own transaction: one that fails is listed and logged, stays due, and never stops the tick.
21. *Agent steps are always outside text* (runner review, item 7). `outsideText` is fixed true for every agent step, so
    phase 0's rule never answers "do it", and the runner's "do it", commit and change-outcome path is **unverified end
    to end**. It must be tested through the runner before the release gate opens; opening the gate without that test
    is not allowed.
22. *The planner holds no run or company id* (runner review, item 8). `PlannerInput` is the skill, the steps (codes),
    the last reply and how the waited card ended. Handles are not built in S4: **S7 must add per-run opaque handles**
    (one per record the planner may name, resolved by the runner, valid in that run only) before a model planner is
    bound, so no raw record id reaches a model. Until then the scripted planner names raw ids, which 15 and 16 bound.
23. *One lock order for the agent and its mandates* (database review, D1): the agent row first, then the mandate row.
    The reviewer proposed mandates first; agent first is kept because the grant takes the agent row before it writes a
    mandate, so a retirement in flight (agent row, then its mandates) finishes first and the grant then sees the agent
    retired. With mandates first, a grant could add a mandate the retirement never saw. Step begin takes both FOR SHARE
    in the same order, so a retirement never deadlocks with a step; a concurrency test holds a retirement on the agent
    row while a step begins.
24. *Decision guards and the ratchet* (database review, D3). Any write is refused under an acting session to every
    decision table; to the rows an agent's own leave changes write (the leave request, its per-date rows, its
    cancellation request, both step tables and the personnel posting) a write is refused when it decides, changes a
    decision or deletes a decided row. The reporting line (delegate edges hand approval duty on), the leave approval
    policy and templates, and the notice and payroll check acknowledgements are a person's only, beside the control
    tables. `test/agent-run-acting.test.ts` scans `public` and `app`: a table whose name or columns look like a decision
    fails the build until 9520 guards it or the test lists it as not a decision, with the reason.
25. *Undecided rows are written freely* (database review, D4). An undecided row may be inserted, changed and deleted
    (an edit rebuilds its approval chain); a decided row may change only where its decision does not (the same status
    and deciders), and may not be undecided or deleted. Tested with a real agent edit at a company with a two-step
    chain.
26. *Attribution and narrowing* (database review, D5 and D6). The acting attribution carries the run's own mandate
    version. `prepare_acting` and `commit_acting` check again that the session is the grantor narrowed to the run's
    company, so grants set again inside the acting transaction are refused before anything else.
27. *A system decision inside an agent's step fails closed.* A cancellation whose leave type approves itself at once,
    or an edit of a request one approver has already cleared (the edit would undo that decision), is refused by the
    decided-state guard. The grantor makes those changes on the Leave page.

**Open owner questions.** The S4 decisions 1 to 27 above are recommendations until the owner rules. Two more came from
the build:

28. A system decision inside an agent's step (27) is refused. Recommendation: accept in phase 0 (it fails closed) and
    revisit when a skill needs it.
29. An agent mandate is renewed by a new grant, not by `renewMandate` (point 3). Recommendation: accept until
    `core/mandates/*` may change.

**S4 follow-up (re-review of PR 501, 15 December 2026).** 9520 is still applied nowhere, so it was edited in place and
re-pinned. These amend 19, 20 and 24 above, and are recommendations until the owner rules like them.

30. *No row holds the resume tick* (amends 20). A row whose admission fails is no longer left due at its old
    `resume_after`, where the scan (oldest first, 50 a tick) would meet it first on every tick. The tick puts the
    page's failed rows back in one owner statement (`app.ai_agent_run_resume_defer`): `resume_failures` counts them and
    the next try is 1, 2, 4 ... minutes on, at most an hour; the run's admission resets the count. A run whose grantor
    has no session any more (S7's resolver answers none: archived, disabled, no login; a fault it cannot settle throws
    and is put back) ends `refused`, reason `grantor_unavailable`, with its summary, one owner transaction per tenant
    (`app.ai_agent_run_resume_unresolved`); nobody could admit its wake. A full page is followed by the next, up to
    four. Sixty such rows ahead of a good one no longer delay it (`test/agent-run-runner.test.ts`, 16).
31. *A stopped run leaves no open card* (amends 19). However a stopped run ends, its finish declines every record of
    the run still prepared, as the grantor: the card it would have waited on, a "do it" not yet carried out, and one
    left open when the next claim saw the stop first (it ends the run before reaching 2b and 2c) or when a busy close
    (55P03) rolled the finish back and the unit retried. The stop of a waiting run declines every prepared record of
    the run too. Until the finish runs, the confirm's mandate check also asks `app.ai_agent_run_stopped`, so a card
    of a stopped run is refused `mandate_ended` (recorded) and never confirmed, by its grantor or an approver.
32. *The decision scan is wider* (amends 24). A table looks like a decision by its name, by a decider column
    (`…_by`, `reviewed_by`, `decision`, `approval_status`), by a decision time (`approved_at`, `decided_at`,
    `acknowledged_at`, `rejected_at`, `enacted_at`, with any prefix), or by a status its CHECK or enum spells as
    approved, rejected, acknowledged or enacted. The scan found 100 such tables; 31 were neither guarded nor listed.
    29 are now guarded `any` in 9520 (among them `performance_review`, `probation_letter_personnel_proposal` and
    `recruitment_requisition`); `tenant` (an operator's closure approval) and `app.recruitment_survey_invitation` (a
    survey link copying a decided outcome) are listed as not decisions, and the test checks that the application role
    cannot write either. Their live writers' tests ran in the same run as the agent tests.
33. *Tests only* (S4 follow-up notes). Company A's pending figure is compared with the band B's pending request would
    move it into; the dual-employment fixture covers every read and preview tied by its input, and a new one fails the
    coverage test until it has an entry; the D5 forgery also forges `version`.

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
  the card's human inputs, and calls `confirmContractChange` with the `shownDigest` the card showed. Prepare and
  confirm both run in the action's pause scope (`withAgentActionPauseScope`), so the per-action pause (WP12) draws no
  card and stops a card drawn before it, as it stopped the signed-proposal confirm. The replies are fixed codes the
  card turns into its own words: done, refused (with the owner's page), changed (stale, or S4's unrecorded `reopen`
  for a card showing a digest it was never given), AI stopped (a pause, or S4's unrecorded `try_later` for a limit),
  retired (already closed), busy and unavailable. Discard calls `declineChange`.
- **The card in the chat.** `components/ai-centre/change-card-actions.tsx`, inside the existing reply. A decision card
  shows the recommender's "approve" or "needs review" only, preselects nothing and keeps Confirm off until the person
  chooses; a rejection is sent only with the reason they typed. An application card prefills the person's own words
  from the chat and requires a remark when the leave type does. A refusal card has no buttons, only its page.
- **Leave rules (section 5).** A decision asked for by someone who is not the current step's approver or delegate is
  refused at birth with reason `no_authority` and the owner's code (`request_not_found`, `not_your_decision`): in a
  person run the rule records an owner refusal for lack of authority that way. A give-back on a leave type that approves
  give-backs itself is refused with a link to `/leave` (`use_leave_page`).
- **Re-review items.** (a) The approver open's AI check came with S4 (`openChangeAsApprover` runs
  `assertAiCentreRunningSharedTx` and the server's `aiGateTx` before keeping the approver's preview), and the other S3
  re-review items are folded into 9510 and `core/checkpoint` there. S3b edits neither and has no approver card in phase
  0; it adds the missing test (`test/checkpoint-path.test.ts`): with the server's AI gate refusing, or the AI Centre
  stopped, the approver's preview is not kept.
- **Review fixes to the `leave.apply` preview** (`packs/leave/changes.ts`). A card that the Leave owner could only
  refuse is not drawn: a later leave year than today's for anyone but an administrator (the owner's
  `LeaveYearNotOpenError`), and days the available balance does not cover, as the old candidate did, are refused at
  birth with `use_leave_page` and the filled-in Request Leave form's link. The balance figures are kept for the card
  only where the leave type's employee view shows the available balance (`ess_view_config`, `resolveEssView`); the
  card shows the available balance after, never the raw ledger figure. The digest still covers the hidden figures, so
  a moved balance makes the card stale either way.
- **Leave-owner fix: who decided.** `decideReviewedLeaveTx` (`core/leave.ts`) takes the confirming approver's or
  delegate's employment and stamps it as `decided_by_employment_id` on the step and, at the final decision, the
  request, as the bulk, per-date and cancellation decisions on `/approvals` and mobile approvals do. Both callers, the
  chat card's commit and the old reviewed decision source, resolve it with `myDecidingEmploymentIdTx` (`core/read.ts`,
  `myEmployment`'s rule in the caller's transaction). The admin history's "Approved by", its approver filter, the
  approvers picker and the employee's own approval trail now name the person. A session with no person, as in some
  tests, records none, as before. It is not part of the reviewed digest.
- **Not done here.** The learning signals the old proposal card posted (`recordCardSignalAction`) are not posted for
  change cards. The new copy in `messages/ai-centre` needs translation review for ms, ta, th, vi and zh. The single
  request approve on `/approvals` (`approveLeaveAction`) still passes no decider employment; that is the Leave
  owner's, outside S3b.
- **Re-binds for the release coordinator.** The agent source manifest and the provider-data manifest digests move
  (`core/harness/tools.ts`, `core/proposals/*` and `core/teras-wiring/*` are in their closures); all 31 approvals in
  `lib/ai/provider-data-approvals.ts` need re-binding. `test/provider-data-review-gate.test.ts` fails until then.

## Addendum: S7 one Leave skill end to end (design, 15 December 2026)

**Status.** Design for review. No product code yet. The build starts only after the coordinator's go-ahead, and after
the S4 follow-up (`claude/ai-native-s4-followup`) and S3b are on `claude/ai-native-phase0` (see "Order of landing").
Builders never edit `lib/ai/provider-data-approvals.ts` and never regenerate a manifest.

**What S7 delivers.** One person grants the Leave agent a mandate, presses "Run now" with a small form, and the S4
runner carries the run through the five fixed tools to one "ask me" card. The person answers the card on Today, the
run resumes and ends, and Today shows each state with a Cancel button. Nothing is ever carried out without the person:
"do it" stays dormant twice (`outsideText` fixed true, and `app.ai_agent_release_gate.do_it_enabled=false`).

Designed against the S4 follow-up as intended behaviour: stuck resume rows back off and a run whose grantor cannot be
resolved ends as refused; ending a cancelled run declines every prepared card of the run, and confirm may refuse a card
whose run is cancelled; the decision ratchet scans more tables; the two-company tests are stronger, including
`rows.by:'input'` fixtures. Today's card and Cancel button rely on "cancel declines open cards".

### 1. The skill: `leave.apply_for_me`

The skill stays `leave.apply_for_me` (S4 registry, `core/agent-run/agents.ts`). It is the only skill whose every record
is the grantor's own, so subject checks are simple and no other person's text is read. No other skill is needed to
prove the path.

**Goal, not free text.** PlannerInput today has no goal, and the run stores only `input_digest`. S7 adds a structured
goal, chosen on a form from the product's own screens, never typed as a sentence:

| Goal field | Where it comes from | What the planner sees |
|---|---|---|
| `intent` | `apply` or `cancel` (phase 0; question 3) | the code |
| employment | the grantor's own employment in the run's company, resolved by the start service | a handle |
| leave type (apply) | picked from the person's own balance (`myCurrentLeaveCards`, the owner's read) | a handle |
| leave request (cancel) | picked from the person's own pending requests (the owner's own index) | a handle |
| start date, end date, half day | the form (`durationType` codes) | the dates and the code |
| planner | `procedure` in phase 0; `model` only after decision 10 (question 1) | nothing |

The reason and remark are `humanInputs` of `leave.apply`: the person types them on the card when confirming (S3's
`confirmContractChange(..., human)`). They never enter the goal, the planner input or a model request. So the run has
no free text at all on the way in.

**The plan with the five fixed tools.** The skill's procedure, which the fixed procedure planner follows exactly and a
model planner must stay inside:

| Step | Fixed tool | Contract and input | What happens |
|---|---|---|---|
| 1 | read | `leave.balance {employmentId:<employment handle>}` | balance rows: type handle, released type name or `{{T#}}`, bands |
| 2 | preview | `leave.preview_application {employmentId, leaveTypeId, startDate, endDate, durationType}` | the owner's deduction preview; on a refusal (no balance, a clash) the planner finishes |
| 3 | run | `leave.apply` with the same input | the checkpoint answers "ask me": a card, run `awaiting_human` |
| 4 | (resume) | none | the card ended (confirmed, declined, expired, refused): the planner finishes |
| cancel | run | `leave.cancel_own_request {leaveRequestId:<request handle>}` | a card, then finish |

**A finish after a refusal is not "completed" (new runner rule).** S4 ends every `finish` as completed. S7: when the
planner finishes, no change was prepared in the run and the last step was refused, the run ends `refused` with the
owner's refusal code when it is a code (else `owner_refused`), so Today never says "Done" for a run that did nothing.

`find` and `describe` are not needed by the procedure; the runner refuses them for this skill (`outside_skill`), as
S4 already does for anything `skillUse` does not offer.

**The goal fence (new, runner).** For a `run` or `preview` step, every input field the goal binds must equal the goal:
employment, leave type, dates and `durationType` for apply; the request for cancel. A read must name the goal's
employment. Anything else is refused `off_goal` and ends the run. `leave.edit_own_request` and
`leave.request_cancellation` stay frozen in the mandate's contracts (the skill offers them) but no phase 0 goal binds
them, so the fence refuses them. The fence is what makes a model planner, when one is allowed, unable to apply for
anything the person did not pick.

**"Do it" stays dormant twice.** Unchanged from S4: `outsideText` is true for every agent step and the release gate is
closed. S7 adds no path that sets either.

### 2. Per-run opaque handles (adjustment 22)

**Format.** `H<n>-<tag>`, for example `H2-K7QD`. `n` counts from 1 within one runner unit (at most 64). `tag` is four
Crockford base32 characters of `sha256(runId + ':' + stepsDone)`, `stepsDone` as the unit's claim returned it (revision
9 in section 14). A handle is not a uuid, not a placeholder (`{{T#}}`,
`{{F#}}`) and carries no record fact. The tag is not a secret: it only lets the runner tell a stale handle from a
foreign one. Safety comes from the table: a handle resolves only to a record this unit issued.

**Issue.** One `HandleTable` per runner unit, in memory (`core/agent-run/handles.ts`):

- at unit start the runner issues the goal's handles (employment first, then type or request), so `PlannerInput.goal`
  is built from them;
- when a read or preview reply is disclosed, every held `record_id` at a path `AGENT_HANDLES` declares for that
  contract becomes a handle of the declared kind (`leave_type`, `employment`, `leave_request`);
- the same record gives the same handle within the unit; a reply needing more than 64 handles is withheld
  (`too_many_records`, the step refused).

**Why the leave contract changes.** Record ids are `never` in leave outputs today, so they are dropped before
disclosure and no handle can be issued. S7 keeps the class `never` (`defineTool` refuses an `id` of any other
class, `core/tool-contract/contract.ts`) and adds an explicit field marker, `handle:'leave_type'`, on `leave.balance`'s
`leaveTypeId` only. `core/tool-contract/output.ts` holds a marked `never` id as `record_id` instead of dropping it. A
test checks every marker against `AGENT_HANDLES` (revision 1 in section 14). `core/tool-catalogue/disclose.ts`
gains an optional issuer: with one, a declared held `record_id` serialises as its handle; without one (every other
caller) it stays the `{held:'record_id'}` marker, as today. Neither file is in the provider-data closure.

**Resolve.** Before the subject check, the runner walks the planner's input at the paths `AGENT_SUBJECTS` declares as
ids (`employmentId`, `leaveTypeId`, `leaveRequestId`) and replaces each handle with its record id. Then S4's subject
check runs on the real ids as before.

| Planner input value | Result | Ends the run? |
|---|---|---|
| a handle this unit issued, of the field's kind | resolved | no |
| a handle of another kind (a type handle as `employmentId`) | refused `wrong_handle` | after two in a row |
| a handle with this run's tag from an earlier unit | refused `stale_handle` | after two in a row |
| any other handle-shaped value (another run's) | refused `unknown_handle` | after two in a row |
| a uuid anywhere in the decision, at any depth | refused `raw_id` | yes, at once |
| a `{{T#}}` or `{{F#}}` placeholder in any input | refused `placeholder` (no skill input is a type name) | after two in a row |

**Lifetime.** A handle is valid only in the unit that issued it. A resumed unit starts a fresh table and a fresh
ledger (S4's rule) and issues the goal's handles again under the new tag. The planner keeps no memory across units:
it sees only PlannerInput.

**The proof.** A runtime check before every `planner.next`: the serialised PlannerInput must match no uuid pattern (with
and without dashes); a match fails the run closed (`planner_input_refused`). And a test,
`test/agent-run-planner-uuid-scan.test.ts`, that records every PlannerInput, every planner decision and every model
request (messages and tool schema) across all S7 scenarios, the procedure planner, adversarial scripted planners and
the recorded model client, and asserts: the recorded slices are nonempty, at least one reply carries handles, and no
uuid (dashed or 32 hex) appears anywhere.

S4's tests whose scripted planner names raw ids move to handles. A new adversarial scripted planner keeps the raw-id
cases, now expecting `raw_id`.

### 3. The model planner

**Ports.** `core/agent-run/model-planner.ts` implements `AgentPlanner` over the harness's `ModelClient` port
(`core/harness/model-client.ts`, a type import only). `core/agent-run/planner-gateway.ts` builds the production client:
`preparePrivateAiTask(config, AGENT_PLANNER_CONTRACT, () => plannerInput)`, then `converse`, under the run's narrowed
grantor session, as `core/module-agent-releases.ts` does: the config from the feature's own resolver, the strict spend
root `kind:'agent'` rooted at the run id, `withAiAdmissionCheck` per call (company budget and, per question 13, the
grantor's own). It does not touch `core/teras-wiring/*` or `core/harness/*`.

**Separate agent spec, not HARNESS_SPEC.** The planner's system text and tool schema live in
`lib/ai/agent-planner-policy.ts` as `AGENT_PLANNER_SPEC` version 1, with `AGENT_PLANNER_SPEC_DIGESTS` (append-only,
the same test pattern as `HARNESS_SPEC_DIGESTS`). Nothing in the code makes a separate spec wrong: the planner never
runs the chat's turn and shares none of its text. So S3b may take HARNESS_SPEC v35 freely; S7 takes no harness version.

**Provider-data declaration** (`lib/ai/agent-planner-policy.ts`, registered in `lib/ai/provider-task-registry.ts`):

| Item | Value |
|---|---|
| Contract id | `agent_planner_step_v1` |
| Purpose | Choose the next step of one Leave skill run for the person who granted it: which offered read, preview or change to call, with handles and dates, or finish. Every change still becomes a card the person confirms. |
| Feature key | `agent_skill_planning`, a new key (revision 2 in section 14; question 2) |
| Operation | `conversation` (one `next_step` tool, `toolChoice:'required'`) |
| Sent, by class | `full`: skill and contract codes, step states and answer codes, booleans such as `annualLeave`, refusal codes. `bands`: `canApplyFor` and `pending` as a figure placeholder and its band. `minimum`: the grantor's own goal dates (their own record). Type names: only names S6b's policy releases, otherwise `{{T#}}`; none while any company of the tenant is strict. Handles. |
| Never sent | record ids, run or company ids, any person's name, any free text (reasons, remarks, notes), other people's records, exact balances |
| Transform | `discloseFixedReply` with S6b's policy, then handles, then the capture: a closed schema that refuses any key it does not list, any uuid, any string that is not a code, handle, placeholder, band, ISO date or released type name of at most 60 characters, and any message over 8 KiB |
| Reply | the `next_step` call parsed strictly (`fromStrictArguments` style): `tool` in read, preview, run, finish; `name` in the skill's contracts; `input` limited to the declared keys. Anything else is the step refused `invalid_plan`. |
| Outgoing field class | a new `own_leave_plan` in `PROVIDER_OUTGOING_FIELDS` (question 4), listed in `provider-disclosure-inventory.ts` |
| Review status | **declared, not approved.** No record in `provider-data-approvals.ts`, exactly like `recruitment_match_summary_v1`. The gateway refuses every send with `AiPrivacyGateError('unreviewed')`. |

**Errors the runner now maps** (S4 does not catch planner errors, so today they would fail the job as `job_failed`):

| From the planner | Run ends | Reason |
|---|---|---|
| `AiPrivacyGateError('unreviewed')` | refused | `planner_unreviewed` |
| `AiAllowanceError` paused | refused | `ai_stopped` |
| `AiAllowanceError` daily, monthly or concurrent limit | refused | `spend_limit` |
| provider down, timeout, malformed reply after one retry | failed | `planner_unavailable` |
| a reply that is not one valid `next_step` call | step refused `invalid_plan` | ends after two in a row |

**Which planner runs.** The goal row records `planner`. The handler is registered with a router: `procedure` uses
`core/agent-run/procedure-planner.ts` (no model, no spend); `model` uses the model planner, and the gateway decides.
In phase 0 the start form always writes `procedure`. It offers the model planner only when
`providerDataReviewStatus('agent_planner_step_v1')` is `approved` and the feature switch is on; that offer is display,
the gateway stays the authority. Tests use the procedure planner, scripted planners and a recorded fake `ModelClient`;
one test drives the real `preparePrivateAiTask` path with no approval and expects `planner_unreviewed`, and one mocks
the review status as approved (as `test/recruitment-match-summary.test.ts` does) to reach the fake transport.

### 4. Kernel wiring

**Migration `9540_ai_agent_skill_runs`** (provisional): journal index `12940`, timestamp `1795495009540` (renumbered
from 9530 on 15 December 2026: PR 510's `9530_control_context_visible_check_once` took 9530). Checked on
15 December 2026: `claude/ai-native-phase0` ends at `9520_ai_agent_runs` (`12920`, `1795495009520`); `origin/main` and
`origin/alpha` end at `9170_access_workforce_company_fast_path` (`12570`, `1795495009170`); no branch's journal and no
`MIGRATION-ALLOCATION.md` then held 9530 or 12930; PR 510 has since taken 9530, so S7 is 9540. Never 9700 or above.
The allocation entry is added with the build.

| Part | Content |
|---|---|
| Kind row | `INSERT INTO public.bulk_job_kind(kind,scope_kind,exclusive,input_shape,input_max_bytes,finalize_owner) VALUES('ai_agent_run',NULL,'none','{"runId":"string","companyId":"string"}',1024,false)`, the shape S4's fixture installs. `none`: a run's own lease serialises its units, and S4's per-mandate locks bound the rest. |
| Goal table | `app.ai_agent_run_goal(tenant_id, run_id, skill_key, goal jsonb, planner text, created_at)`. Primary key `(tenant_id,run_id)`, composite foreign key to `app.ai_agent_run` on delete cascade; `goal` an object of at most 1 KiB; `planner IN ('procedure','model')`. Row security enabled and forced; `REVOKE ALL` from `PUBLIC` and `ai_hr_app`; reached only through the definers below, like 9520's tables. |
| Goal definers | `app.ai_agent_run_goal_put(p_run, p_goal, p_planner)`: the caller is the run's grantor, the run is `proposed`, no goal yet, not an agent or acting session; same transaction as admission. `app.ai_agent_run_goal_read(p_run)`: the narrowed grantor of a `running` run. |
| Goal retention | a trigger deletes the goal when the run reaches a final state or is erased (`erased_at` set), in the same transaction. Finished rows on Today show codes only. |
| Today reader | `app.ai_agent_run_today(p_limit)`: the caller's own runs, at most 10: the open ones first, newest first, then those finished in the last 3 days, most recently finished first (ordered by `finished_at`), with the waiting card's contract and expiry, and, for open runs, the goal's dates and leave type name. One statement: the open part on `ai_agent_run_grantor_open`, the finished part on `ai_agent_run_grantor_finished`, which stops at the 3-day bound. Same session checks as `ai_agent_run_mine`. |
| Ended-mandate cleanup | `app.ai_agent_end_runs(p_mandate, p_agent)`: when the mandate (or every mandate of the agent) is already revoked, expired or its agent retired, ends its open runs as refused `mandate_ended` and declines their prepared cards, in one statement. It grants nothing, so any session of the tenant may call it (question 5). |
| Grants | `EXECUTE` on the four definers to `ai_hr_app`; owner-only otherwise. Applies as the restricted owner. |

**Handler.** `core/bulk-job-handlers.ts` registers `agentRunHandler(plannerRouter)`. `core/bulk-job-lanes.ts` lists
`ai_agent_run` in the `default` lane (`test/bulk-job-lanes.test.ts` requires every kind in one lane). That file is in
the provider-data closure, so the digest changes (section 11). `lib/bulk-job.ts` gains the kind's completion-notice
entry: none, because Today shows the run.

**Resume tick.** A new optional `agentResume` singleton tick in `core/worker-lane-loop.ts` and
`scripts/lib/worker-lane-process.ts`, run only where the default lane is served, at most once every 10 seconds per
process: `runAgentResumeTick(owner, grantorSession, 50)`. `grantorSession` (`core/agent-run/resume-tick.ts`) builds the
grantor's session the way `bulkJobContext` builds a creator's, and returns null for a grantor who no longer resolves;
the S4 follow-up then ends that run as refused. One statement per tick when nothing is due.

**No scheduled runs in phase 0.** A leave application has no goal until a person picks one, so a schedule has nothing
to do. `trigger='schedule'` stays unused, and S7 adds no schedule admission. The resume tick is still required.

### 5. The grant screen

**Where.** AI Centre, a new page **AI helpers** at `/assistant/helpers`, guard `assistantSession` (every signed-in
role reaches it; the data and every action are decided by the database). Added to `assistantWorkspace` in
`lib/permissions.ts`. Administrators' controls go on the existing AI Centre administration pages.

**Who may do what.**

| Action | Who | Enforced by |
|---|---|---|
| Turn on agent skills and set their caps (key 1) | a group administrator | new `setAgentSkillEnablement` in `core/agent-run/enablement.ts`: the same checks and audit event as `setJobTypeEnablement`, for job type `agent_skill`. `core/mandates/*` is not edited (adjustment 3), and today nothing outside tests can write this row. |
| Create or retire the Leave agent | a group administrator | `createAgent`, `retireAgent` (9520 definers); retirement then calls `ai_agent_end_runs` |
| Grant (key 2) | a person, for companies where they hold one of the skill's grant roles (`employee`, `manager`, `hr_admin`) through a company-scoped or group-wide grant; `super_admin` never counts. The page offers it only to people who may use AI Centre, because confirming the card requires it (`mayUseAssistant`). | `app.ai_agent_mandate_grant` (9520) |
| Stop a helper (revoke) | the grantor, a group administrator, or the grantor's manager where the revocation policy allows (`revokeMandate`). A company administrator cannot; S7 adds no path, because `core/mandates` is in the closure. | existing `revokeMandate`; the 9540 trigger ends its runs in the same transaction |
| Renew | the grantor, by a new grant (adjustment 3) | as grant |
| See runs | the grantor (this page and Today); an administrator over the run's company (AI Centre runs page) | `ai_agent_run_mine`, `ai_agent_run_admin` |

**What it shows**, in plain words for an HR administrator or employee:

- "Leave helper. It can prepare a leave application, or the cancellation of a pending one, for you. It never sends
  anything on its own: each change waits for you to confirm it on Today."
- Companies it may work in (ticks, only companies where the person may grant).
- Allowed until (date; default 30 days, at most the administrator's limit).
- Limits: "At most N runs a day", "At most N changes a day", "At most N steps in one run", prefilled with the caps.
- "Tell me after each change" or "once a day".
- AI spending: "This helper follows fixed steps and uses no AI spending yet." When the model planner is allowed:
  "AI spending limit for <company>: <amount> a month, set by your administrator. Runs count against it and against
  your own AI allowance."
- Each active helper with "Run now", "Stop this helper" ("It stops at once. Anything waiting for your answer is
  withdrawn.") and "Renew".
- Run history (keyset pages, 20 a page).

**Run now.** A small form: company (when there are several), what to do (apply, or cancel a pending request), leave
type from the person's own balance, dates, half day. `core/agent-run/start.ts` checks the form, resolves the person's
own employment in that company, checks the type is one their balance offers (or the request is their own pending one),
then admits the run and writes the goal in one transaction with an operation key from the form, so a double click
starts one run.

**S4 issue fixed here.** `grantAgentMandate` opens one tool session per company (up to 50 statements in a request).
The contract revisions it freezes come from the code registry and do not differ by company, and the definer already
checks every company's authority in one statement. S7 reads revisions from the registry and keeps the definer as the
authority: at most 2 statements per grant.

### 6. Status on Today

Web only. Mobile Today reminders do not share this feed (`core/mobile-today.ts` builds them from the loops' own cards,
and `lib/mobile-api/v2/today.ts` is a strict schema a shipped app would reject a new kind of), so mobile waits for a
contract version.

A section **Your AI helpers** on the person's Today, shown only when the reader returns a row:

| State | What the person sees | Actions |
|---|---|---|
| proposed, running | "Working on your leave application for 3 to 4 January." | Cancel |
| awaiting_human | "Waiting for your answer." The card: what will be applied, from the owner's preview, the reason and remark fields, and when it expires | Confirm, Don't do it, Cancel |
| completed | "Done: your leave application was sent for approval." or "Finished: nothing needed changing." | Open My leave |
| refused | "Stopped: " and the reason in words (permission ended, AI Centre is stopped, not enough balance, the spending limit was reached, the request no longer matches) | none |
| failed | "Something went wrong. Nothing was sent after your last confirmation." | none |
| cancelled | "Cancelled by you." | none |
| uncertain | "We could not confirm the last step. Please check My leave." | Open My leave |

**The card.** Opened on demand, not with the page: one statement for the custody record, then the owner's preview in
its own transaction. Confirm calls `confirmContractChange` with a fresh confirm key and what the person typed; it checks
the mandate again (`personRunServer`'s `mandateTx`) and the assistant guard. "Don't do it" declines. Either
ends the card, the 9520 trigger wakes the run and the resume tick continues it. Cancel calls `cancelAgentRun`, which
(S4 follow-up) declines every open card of the run, so the card leaves Today at once.

**Who sees a run.** Today shows only the caller's own runs (the reader filters on `grantor_user_id`). Administrators
over the run's company see it on the AI Centre runs page through `ai_agent_run_admin`. That reader still uses the
legacy `access_workforce_companies('workforce.view')` stopgap; it is never on Today.

**Statements.** One for the list (`ai_agent_run_today`), a separate statement beside the Needs-you bundle rather than a
section inside it, because the bundle's equivalence harness covers owners whose reads it reproduces, and this owner is
new. Budget entry in `test/read-cost-ratchets/read-budget-registry.json`: Today +1.

**Statement budgets for the slice** (no loop per company or per row in any request):

| Read or write | Statements | Note |
|---|---|---|
| Today list | 1 | `ai_agent_run_today`, keyed on the grantor index |
| Open a card | 1 + the owner's preview | on demand |
| Confirm, decline, Cancel | S3's and S4's own paths | unchanged |
| AI helpers page | at most 3 | the person's agent mandates with companies and caps; the companies' spend limits; one page of runs |
| Grant | at most 2 | the definer, plus the enablement caps; replaces S4's per-company sessions |
| Run now | 1 check + admission (admit, goal, enqueue) in one transaction | the owner's balance read is the owner's |
| Runner unit | S4's, + 1 (the goal) | handles are in memory |
| Resume tick | 1 when idle | S4's per due run, in the worker |
| AI Centre runs (administrators) | 1 | `ai_agent_run_admin` |

### 7. Failure, attack and leakage paths

| Path | What stops it | Test |
|---|---|---|
| Injection through a leave reason | reasons and remarks are typed on the card only, never in the goal, planner input or a model request | reason with an instruction; recorded inputs contain no reason text |
| Other people's text | the skill reads only the grantor's own employment; `outsideText` is true so no "do it"; the goal fence | a type name holding an instruction reaches the model planner only as released text, and the scripted "obeying" planner is refused `off_goal` |
| A stale or foreign handle | the unit's table; tags | `stale_handle`, `unknown_handle`, `wrong_handle` |
| Revocation mid-run | S4's covers check at every step (`mandate_ended`); `ai_agent_end_runs` declines the open card at once | revoke while running and while waiting |
| Spend cap reached | model planner only: `spend_limit`; a confirm spends nothing and still works | allowance exhausted with the review mocked approved |
| AI Centre stopped | step refused `ai_stopped` (S4); planner call `ai_stopped`; confirm refused `ai_stopped` by S3's assistant gate | stop while running and while waiting |
| Unoffered tool or invalid arguments | `outside_skill` (S4); `invalid_plan`; the owner's own input check | fake model replies of each kind |
| A uuid or placeholder in model output | `raw_id` ends the run; `placeholder` refused | fake model replies |
| Company B data, two-company grantor | one company per run; narrowed session; goal checked at start; handles only from this company's replies; subject check on real ids | grantor with employments in A and B, run in A, every way of naming B refused |
| Strict company, sensitive types | S6b: no type name while any company is strict; a sensitive type is always `{{T#}}`; handles make names unnecessary | both, with the procedure and model planners |
| Worker killed between steps | S4's idempotent steps and settle | unchanged S4 tests |
| Double "Run now" | operation key | one run |

### 8. Files

| File | Change | Closure? |
|---|---|---|
| `db/migrations/9540_ai_agent_skill_runs.sql`, journal, `docs/MIGRATION-ALLOCATION.md` | section 4 | no |
| `core/agent-run/handles.ts` (new) | handle table, `AGENT_HANDLES` | no |
| `core/agent-run/goal.ts` (new) | goal schema, goal view, the goal fence | no |
| `core/agent-run/procedure-planner.ts`, `model-planner.ts`, `planner-gateway.ts` (new) | planners and the gateway client | no |
| `core/agent-run/start.ts`, `enablement.ts`, `today.ts`, `resume-tick.ts` (new) | Run now, key 1, Today reader and card, the tick's session | no |
| `core/agent-run/runner.ts`, `grant.ts`, `admit.ts`, `handler.ts`, `index.ts` | goal in PlannerInput, handle resolution, fence, error mapping; grant without the per-company loop; goal in admission | no |
| `core/tool-contract/output.ts`, `core/tool-catalogue/disclose.ts` | `id`+`minimum` held as `record_id`; optional handle issuer | no |
| `packs/leave/tools.ts` | `leave.balance` `leaveTypeId`: `never` to `minimum` | no |
| `core/bulk-job-handlers.ts`, `lib/bulk-job.ts` | register the kind | no |
| `core/bulk-job-lanes.ts` | `ai_agent_run` in `default` | **yes** |
| `core/worker-lane-loop.ts`, `scripts/lib/worker-lane-process.ts` | the resume tick | no |
| `lib/ai/agent-planner-policy.ts` (new), `lib/ai/provider-task-registry.ts`, `lib/ai/provider-disclosure-inventory.ts` | contract, spec, capture; registry branch; inventory row and field class | **yes** |
| `app/assistant/helpers/*`, `components/agent-helpers/*` (new) | AI helpers page and actions | no |
| `components/today/agent-runs.tsx` (new), `components/today/reads.ts`, Today pages, `app/today-agent-run-actions.ts` (new) | Today section, card, Cancel | no |
| `app/control-tower/agents/*` | agent skills enablement row, create and retire the agent, agent runs | no |
| `lib/permissions.ts`, `messages/agent-helpers/*.json` (new namespace, six locales) | route; strings | no |
| tests | section 9 | no |

Not touched: `core/harness/*`, `core/teras-wiring/*`, `core/proposals/*`, `core/mandates/*`,
`lib/ai/provider-data-approvals.ts`, both manifests, `HARNESS_SPEC`.

### 9. Tests (run on Actions)

| Test | Proves |
|---|---|
| `agent-run-handles.test.ts` | issue, same record same handle, the 64 cap, every refusal in section 2 |
| `agent-run-planner-uuid-scan.test.ts` | no uuid in any planner input, decision or model request, over nonempty recorded slices |
| `agent-planner-policy.test.ts` | the capture refuses unknown keys, uuids, long or free strings; spec digests append-only |
| `agent-run-model-planner.test.ts` | the recorded client's replies parse or refuse; the real gateway path refuses `unreviewed`; with the review mocked approved, the call reaches the fake transport with the spend root on the run |
| `agent-run-skill-db.test.ts` | grant with both keys; Run now; balance, preview, card, confirm with a reason, wake, resume tick, completed, outcome records; decline, expiry, cancel (cards declined), revoke mid-run, AI Centre stopped, two companies, strict company, sensitive type, `off_goal`, owner refusal at preview |
| `agent-run-today-db.test.ts` | one statement; only the grantor's runs; states in order against independently built expected rows; at the group shape (70+ companies, 1,000+ employments) |
| `agent-run-grant-db.test.ts` | who may grant; `super_admin` never; at most 2 statements; key 1 writer is group-administrator only and audited |
| `agent-helpers.dom.test.tsx`, `today-agent-runs.dom.test.tsx` | rendered states, card fields, Cancel, plain strings |
| migration test for 9540 | kind row, RLS forced, grants, definer refusals, the retention trigger |
| updates | S4's agent-run tests move to handles; `bulk-job-lanes.test.ts`; output-class test; tool contract drift; permissions registry; read budgets |

A rendered staging journey closes the slice: grant, Run now, answer the card on Today, the leave request on My leave.

### 10. Conflicts

| With | Where | Handling |
|---|---|---|
| S3b | S7 edits none of `core/harness/tools.ts`, `core/teras-wiring/turn.ts`, `core/proposals/*`. Shared: `packs/leave/tools.ts` (other hunks), `read-budget-registry.json`, this ADR (both append). S7's card reuses S3b's human-input fields from `components/ai-centre/change-card-actions.tsx`. | S7 builds after S3b lands; strings go in a new namespace so `messages/ai-centre/*` is untouched |
| S4 follow-up | `core/agent-run/admit.ts`, `runner.ts`, the `agent-run-*` tests, perhaps a migration | S7 starts after it lands; migration number as in section 4 |
| S3b, S7 and the provider-data digest | both change the closure | one re-bind after both land |

### 11. What the release coordinator must do

1. Confirm migration 9540 at admission: watermarks and ordered applied hashes of both installations, and
   every competing reservation; add the allocation entry's hash once the SQL is final.
2. Regenerate the provider-data manifest (`node scripts/ai-provider-data-source-manifest.mjs`). The closure changes
   through `core/bulk-job-lanes.ts`, `lib/ai/provider-task-registry.ts`, `lib/ai/provider-disclosure-inventory.ts` and
   the new `lib/ai/agent-planner-policy.ts`.
3. Re-bind every existing **approved** record in `lib/ai/provider-data-approvals.ts` (`teras_harness_turn_v1`
   included) to the new digest. S7 changes no existing transform, field or purpose. Keep the pending records pending.
4. **Add no record for `agent_planner_step_v1`.** Absent means refused, as for `recruitment_match_summary_v1`.
5. Add a note to `docs/reviews/ai-functions-board-source-binding-2026-11.md`: S7 adds `agent_planner_step_v1`
   (feature `agent_skill_planning`, class `own_leave_plan`), unapproved while decision 10 is open; the re-bind covers
   unchanged transforms only.
6. Regenerate the agent source manifest (`scripts/ai-agent-source-manifest.mjs`): `core/agent-run/*`, `lib/ai/*` and a
   migration named `ai` change.
7. Do 2 to 6 once, after S3b, the S4 follow-up and S7 have all landed.
8. On staging, turning on agent skills, creating the Leave agent and a QA grant are data-creating configuration, so
   they go through the shared staging queue. The worker restarts with the release, so its default lane serves the kind.

**Release note, 15 December 2026: phase 0 ships with main's two manifest scripts.** The release gate admits only the
manifest generator and scope scripts that are byte-identical to the controller's, so phase 0 restores main's
`scripts/ai-provider-data-source-manifest.mjs` (no `core/agent-run/planner-gateway.ts` root) and
`scripts/ai-agent-source-scope.mjs` (no `core/agent-run/` prefix). Measured on the frozen tree: the provider-data closure
is 1,943 files, the owner-approved 1,957 less 14 files reached only from the planner gateway, and the agent source
manifest is 505 files. Nothing changes at run time: the gateway still refuses every planner send because
`agent_planner_step_v1` has no record, and the agent source digest gates only module-agent candidates, not helper runs.
A separate controller change on main, after phase 0 is installed and merged, restores both additions and the approved
1,957-file coverage. It must land before any record for `agent_planner_step_v1` is created.

**Controller change (follow-up to the release note above).** Restores `core/agent-run/planner-gateway.ts` as a root of
the provider-data closure and `core/agent-run/` in the agent source scope, with the WP11 scope test that names
`core/agent-run/runner.ts` and `agents.ts`. On main `44d4e51c7f` (phase 0 accepted on staging, 16 December 2026) the
restored generator computes 1,957 files, digest `7285b0e7`, the approved coverage, and the agent source scope 523 files.
The release coordinator re-binds the approvals and regenerates both manifests in the same change.

9. After decision 10, if approved: record the approval with its evidence. The spend root for agent runs is built in
   S7 (revision 2), but the model planner still needs its own staging proof before the start form offers it.

### 12. Questions for the owner

| # | Question | Recommendation |
|---|---|---|
| 1 | While decision 10 is open, may phase 0 runs use the fixed procedure planner (no model, no spend), so staging proves the whole path now? | Yes. The model planner ships declared and refused; recording its approval later switches nothing on by itself. |
| 2 | Feature key: a separate `agent_skill_planning`, or reuse `module_agent_planning`? | Separate key (built). SQL changes are needed for the spend root anyway, and reuse would tie the planner's switch, pause, budget and AI Centre reporting to job-architecture advice. Section 14 lists the protected functions it touches. |
| 3 | Phase 0 intents: apply, and cancel a pending request. Editing and giving back days wait for a "my own requests" read contract. | Yes. |
| 4 | The review class for what the model planner would send: a new `own_leave_plan` (the person's own dates, banded balance, released type names, under handles)? | Yes; it describes the data more exactly than `closed_references` for the lawyer's review in decision 10. |
| 5 | When a helper is stopped, expires, its agent is retired, agent skills are turned off or the mandate stop switch is on, end its open runs and withdraw their cards? | Yes: in the same transaction for a stop or a retirement; at the next resume tick for expiry, key 1 off and the stop switch, whose cards confirm already refuses (revision 5). |
| 6 | One active helper per person per agent, a new grant replacing the old one? | Yes (revision 6). |

### 13. What in S4 blocks S7

Nothing blocks S7 outright. S7 must fix or add these, all inside this design:

1. No goal: PlannerInput has none and the run stores only a digest (goal table and `PlannerInput.goal`).
2. Record ids are `never` in leave outputs, so handles need the `id`+`minimum` rule and one contract field change.
3. Planner errors are not caught, so a gateway refusal would fail the job as `job_failed` (section 3 mapping).
4. `grantAgentMandate` opens a tool session per company (section 5).
5. Key 1 for `agent_skill` has no writer outside tests (`setJobTypeEnablement` accepts only `WORK_JOB_TYPES`).
6. `cancelAgentRun` is the grantor's only; an administrator stops runs by revoking, hence `ai_agent_end_runs`.
7. The administrator reader's legacy access stopgap (kept off Today).
8. Every `finish` ends a run as completed, even after a refused step with no change (section 1's new rule).

### Riskiest part

The output-class change: `id`+`minimum` held as `record_id`. It is the one place S7 changes what a fixed tool keeps.
Mitigation: only paths `AGENT_HANDLES` declares may use it (a test), the marker stays for every other caller, and the
uuid scan plus the runtime check fail closed if an id ever leaks.

### Order of landing

S4 follow-up, then S3b, then S7 on `claude/ai-native-phase0`; then the coordinator's single re-bind (section 11).

### 14. Review revisions (15 December 2026, the build basis)

An independent review of `67ae74d4e1` confirmed four points: the live chat never reaches `output.ts`; the unapproved
planner is refused before admission; approvals are keyed by contract id; handles resolve only from their unit's table,
and the subject check then runs on real ids. It found the points below, each checked against the cited source. Where
this section and sections 1 to 13 differ, this section holds.

1. **Handle marker, not a class change.** `core/tool-contract/contract.ts` (`defineTool`'s field check) refuses an `id`
   or `text` field whose class is not `never`, so moving `leaveTypeId` to `minimum` would break `packs/leave/tools.ts`
   at load, and S3b's chat leave cards with it. Instead `SemanticField`-compatible contract fields gain an optional
   `handle` marker (a handle kind) that `contract.ts` accepts only on an `id` field classed `never`. `output.ts` holds a
   marked field as `record_id` (with its kind) instead of dropping it; unmarked `never` fields are dropped as today. The
   marker lives in the tool contract's field declaration, not in `core/semantic-model/types.ts`. A test checks every
   marker against `AGENT_HANDLES` both ways. `contract.ts` joins the file list.

2. **A new feature key, `agent_skill_planning`, with its spend root.** No spend root accepts an agent run today:
   `_ai_spend_policy_context` (0678) raises "Actual AI task root unavailable" unless `_ai_optional_root_allowed` (latest
   0814) accepts the root, and that accepts only provider candidates, baseline runs, module-agent candidates and
   `ai_spend_task` rows (`_ai_spend_task_root_current`, 0651; `_ai_spend_task_source_allowed`, latest 0667). Every model
   step would fail once approved. Since SQL changes are needed anyway, the planner gets its own key rather than tying its
   switch, pause, budget and reporting to job-architecture advice. Migration 9540 restates, each with its latest body
   plus the one addition:

   | Function (latest) | Addition |
   |---|---|
   | `app._ai_control_context_for_purpose` (4338) | `agent_skill_planning` in the closed feature list |
   | `app.ai_control_policy_guard` (0812) | `agent_skill_planning` allowed as a `feature` policy row (its AI Centre switch) |
   | `app._ai_spend_policy_context` (0678) | `agent_skill_planning` in the features that need a task root |
   | `app._ai_optional_root_allowed` (0814) | root kind `agent`, feature `agent_skill_planning`: the root is an `app.ai_agent_run` of the tenant, in state `running`, whose grantor is the caller |
   | `app.ai_spend_budget_save` (0654) | `agent_skill_planning` accepted for a feature budget |
   | `app._ai_spend_task_source_allowed` (0667) | unchanged (the run is the root itself, not an `ai_spend_task`) |

   In code: `lib/ai/features.ts` (`{id:'agent_skill_planning',module:'assistant',kind:'feature',setting:null}`),
   `STRICT_AI_SPEND_FEATURES`, `lib/ai-centre/worker-families.ts`, the AI data register entry, the AI Centre feature
   strings, and every test that lists the features. The descriptor's features are `['agent_skill_planning']`.

3. **The planner gateway is a closure root.** What the model receives is built outside the closure (`disclose.ts`,
   `handles.ts`, `output.ts`, the leave output classes), and the gateway's source is the planner input. So
   `core/agent-run/planner-gateway.ts` becomes a root in `scripts/ai-provider-data-source-manifest.mjs`: a later change
   to anything it imports makes the approval stale. The coordinator's re-bind (section 11) covers the larger closure.

4. **A tight goal fence.** Each intent allows exactly one change contract and its preview: `apply` allows
   `leave.preview_application` and `leave.apply`; `cancel` allows `leave.cancel_own_request` only. Every read must name
   the goal's employment. The input's keys must equal the goal's projection for that contract exactly: no missing key
   (an omitted `durationType` would default a half-day goal to `full_day`, `packs/leave/changes.ts`) and no extra key.
   Tests: a cancel run calling `leave.apply` with any dates; a half-day goal whose step omits `durationType`.

5. **Ending runs of an ended mandate, attributed correctly.** A callable `ai_agent_end_runs` would either record the
   caller as the decider (`ai_change_review_close` records the caller, 9510) or forge the grantor, would run as a second
   call after `revokeMandate`, and would miss expiry, key 1 off and the stop switch. Instead:
   - AFTER UPDATE triggers on `public.teras_mandate.revoked_at` (agent skill mandates) and `app.ai_agent.retired_at`, in
     the revoking transaction, set-based: open runs that hold no live unit (`proposed`, `awaiting_human`) end `refused`
     `mandate_ended`; their prepared cards close `refused` `mandate_ended` with no decider. A `running` run ends at its
     next step (S4's covers check).
   - Expiry, key 1 off and the mandate stop switch: confirm already refuses (`personRunServer`'s `mandateTx` calls
     `app.ai_agent_mandate_covers`, which checks `valid_until`, the enablement and `teras_mandate_control.stopped`). The
     resume tick first runs one owner statement, `app.ai_agent_run_close_ended(limit)`, that ends such waiting runs and
     closes their cards the same way.
   - Tests for each of the five causes. `ai_agent_end_runs` is dropped.

6. **One active helper per person per agent.** 9520's grant allows any number. 9540 adds a partial unique index on
   `teras_mandate(tenant_id, grantor_user_id, agent_id)` for `job_type='agent_skill' AND revoked_at IS NULL`, and
   restates `app.ai_agent_mandate_grant` (from the S4 follow-up's 9520) so a grant first revokes the grantor's previous
   unrevoked mandate for the agent in the same transaction (the trigger in 5 ends its runs). Question 6.

7. **Today shows how the card ended.** A run whose card was declined, expired or refused at confirm must not end
   "completed, nothing needed changing". When the planner finishes after a resume, the runner ends the run from the card:
   confirmed: `completed`; declined: `completed` `declined`; expired: `completed` `expired`; refused at confirm:
   `refused` with the card's closed reason (`mandate_ended`, `access_changed`, `stale`, `ai_stopped`,
   `version_changed`, and the rest of S3's list). Each reason has its own words on Today.

8. **Per-company checks kept at grant.** The grant still applies `openToolSession`'s steps 1 and 2 (the pack active and
   in the menu, the menu area) per company, in memory from the session's entitlements and roles, and step 3 (the login
   current, the companies in the tenant) as one statement over a `uuid[]`.

9. **Handle tags from the claim.** The tag uses the `stepsDone` the unit's claim returns, not `resume_seq`, so a
   handle from an earlier unit of the same wake is `stale_handle`.

10. **Who can stop a helper** is corrected in section 5. No new path.

**Order and numbers.** The S4 follow-up (`claude/ai-native-s4-followup`, `4e0a578c8d`) edits 9520 in place and adds no
migration. PR 510 then took 9530 (`9530_control_context_visible_check_once`, which restates
`app._ai_control_context_policy_facts`), so S7's migration is 9540; it restates `_ai_control_context_for_purpose`,
which only calls that function, so no body of 9530 is carried. S7 merges
`claude/ai-native-phase0` when it moves (merge, not rebase). Rendered-screen proof of the AI helpers page and the Today
card is pending: it is taken on staging under a lease after the release.

## S7 build notes (15 December 2026)

What was built for S7, and where it differs from the S7 addendum above (sections 1 to 13 as revised by section 14).

- **What the planner reads of a refused step.** `PlannerLast` gains `{tool:'refused', name, refused}`: after a step the
  runner refused (or an `invalid_plan` decision), the next planner call is told the code and nothing else.
- **`invalid_plan` is handled in memory.** A decision the runner cannot read records no step; the planner is asked
  again with the refusal as its `last`. Two in a row end the run `refused` `invalid_plan`; one followed by a good step
  does not.
- **A raw id ends the run.** A record id anywhere in a decision, a finish included, ends the run `refused` `raw_id`
  before the step runs. Separately, a record id in what would be sent to the planner fails the run
  `planner_input_refused` before the call (RAW_ID_PATTERN, on every planner input).
- **An owner's refusal at prepare.** The change step is recorded with the owner's code (for example `use_leave_page`)
  and the run goes on; when the planner then finishes, the run ends `refused` with that code. No card waits.
- **No goal, or an unreadable one.** A run with no goal row fails `goal_missing`, and one whose goal does not parse
  fails `goal_invalid`, at its first unit, before the planner is asked anything.
- **The model planner.** It builds `toolChoice:'required'` requests on the harness's port, but the gateway's
  transports send `tool_choice: auto`; "exactly one `next_step` call" is enforced by the strict parse. A malformed reply
  (cut off, arguments not JSON) or a failed call is tried once more, then `planner_unavailable`; a reply that parses
  but is not a valid `next_step` call is `PlannerInvalid` (`invalid_plan` above, or the run fails
  `planner_unavailable` when the factory itself cannot give a planner). A stop while the planner is being asked ends
  the run `failed` `planner_unavailable`.
- **The grant and the catalogue.** `grantAgentMandate` reaches change contracts through the catalogue only
  (`callerToolCandidates`): the revision it freezes is the catalogue entry's. A change whose checkpoint steps are still
  pending is not left out at grant; it is refused at prepare as `not_enabled`, as before.
- **The agent tick.** When idle it sends two owner statements, not one: `app.ai_agent_run_close_ended` and
  `app.ai_agent_run_resume_due`, at most once every 10 seconds per process, under the stall watchdog's `bulk` phase
  (the watchdog has no phase of its own for it). `ai_agent_run_close_ended` returns a jsonb array of the runs it ended
  (`tenantId`, `runId`, `state`, `reason`, `mandateId`, `companyId`, `skillKey`, `stepsDone`, `createdAt`,
  `finishedAt`, `agentIdentityId`, `principalId`), and the tick writes each run's outcome summary bound to that run's
  tenant, as its agent principal. Runs ended by the revoke and retire triggers get no outcome summary: the triggers
  run in the revoking transaction and write none; the tick writes them only for the runs `close_ended` and the resume
  follow-up end.
- **Spend limits on the AI helpers page** are read only for a group administrator whose login is current (one
  statement, `ai_spend_status`); anyone else sees none.
- **The kind's handler.** `core/bulk-job-handlers.ts` registers `agentRunHandler(plannerRouter({modelPlannerFor:
  gatewayModelPlannerFor}))`, in the `default` lane. "No completion notice" is the handler's `quietNotice`, so the
  kernel appends no `bulk-job.finished` event at all, rather than an event with no notice entry.
- **The harness bridge.** Section 3 said the planner gateway touches nothing in `core/teras-wiring` or `core/harness`.
  It, the model planner and the planner's disclosure (`core/tool-catalogue/disclose.ts`) use harness pieces (the
  disclosure ledger and its rules, the identifier screen, the policy read, the `ModelClient` port's types), which broke
  the rule that only `core/teras-wiring` imports the harness. `core/teras-wiring/harness-bridge.ts` re-exports exactly
  those pieces and nothing else; those three files import it, and `test/teras-wiring-boundary.test.ts` pins its
  importers and its contents. The bridge is in the provider-data closure (the gateway, a root, imports it), so the
  digest changes with it (section 11).
- **Today's card opens through the checkpoint.** `core/agent-run/today.ts` no longer keeps its own copy of the sealed
  input's envelope. `core/checkpoint/path.ts` exports `openChangeAsStarterTx` (with `openContractChangeAsStarterTx` in
  `contract-path.ts`): in the caller's transaction, after Access, the server's guard, the record nominated as the
  starter's own, the sealed input opened and checked as confirm checks it, and the owner's preview. Open is therefore
  the Access lock, the run on Today, the guard, the custody statement and the preview, in one transaction (section 6
  said one statement plus the preview, in two).
- **Tests drive runs as production does.** The services' DB tests drive a run through the kind's real handler with
  `plannerRouter` (the procedure planner) or with scripted planners that name records by handle; the resume tick's DB
  test seeds waiting runs as the owner and drives no planner. The fixture's `admitAgentRunWithGoal` writes the goal
  through `admitAgentRun`'s in-transaction hook, as the start service does, so a refused goal leaves no run and no
  queued job. Leave dates come from the HR date owner (`test/helpers/leave-year-days.ts`).
- **A helper that ends while its step runs (PR 515 review, round 2, item 1).** Step begin holds the agent and mandate
  rows `FOR SHARE`, so a revocation or a retirement during a step waits for the step to commit, and its trigger then
  finds the run `running` and leaves it. 9540 restates `app.ai_agent_run_finish`: a run about to wait takes the agent
  row, then the mandate row, `FOR SHARE` (9520's lock order) and re-checks the run (`app._ai_agent_run_refusal`). If it
  may no longer run and the card it would wait on is still prepared, the run ends as the ended-mandate triggers and the
  tick's close end a waiting run, whatever the cause: `refused` `mandate_ended`, its prepared cards closed `refused`
  `mandate_ended` with no decider (the same helper, `app._ai_agent_run_end_mandate_ended`), and the runner writes the
  one `refused` summary. Today shows it stopped because the helper ended. An expiry, agent skills switched off or the
  stop switch that commits after the finish leaves the run waiting; the tick's close ends it.
- **The expired cause reads from a watermark (PR 515 review, round 2, item 2).** A fixed window ("expired in the last
  4 days") was not safe: a proposed run whose job ended without its settle (the kernel stops retrying a settle) and a
  waiting run whose card no retention pass has expired have no other way to end, so a tick that had not run for that
  long would leave them open for good. `app.ai_agent_run_expiry_sweep` holds one row, `swept_until`; the close reads
  the expiry index only after it, and moves it to an hour before the pass, only after a page with room (one that held
  every due run) and at most once in five minutes. The hour covers a transaction that found the mandate valid just
  before it expired. Forced row security and no grant: only the owner's own session reads and moves it. With 3,000
  mandates expired before the watermark and a tenant with agent skills off, the close reads within 8 buffers of the
  same close with none (`test/agent-run-9540-policy-timing.test.ts`).
  The watermark is safe only if every transaction that found a mandate valid (an admission, a step's begin, a finish
  about to wait) commits within that hour. Nothing enforces it (PR 515 review, round 3, item 5). No migration, deploy
  script or bootstrap sets `statement_timeout`, `idle_in_transaction_session_timeout` or `transaction_timeout` for
  `ai_hr_app` or `ai_hr_owner` (no `ALTER ROLE` or `ALTER DATABASE ... SET`), so PostgreSQL's default of 0 (no
  limit) applies to all three. The web process connects with the driver's defaults. The worker connection
  (`db/worker-connection.ts`) sets only TCP keepalives, `tcp_user_timeout` (180 s) and
  `client_connection_check_interval` (10 s): a worker whose host is lost is closed in about 190 s, but a live worker
  that holds a transaction open is not. PgBouncer's `query_wait_timeout` (30 s) bounds waiting for a server
  connection, not a transaction, and its `idle_transaction_timeout` is not set (0). The only idle-in-transaction
  bound in source is one `SET LOCAL` in `deploy/upgrade/index-expansion.mjs`. The CI database prints its values as a
  `WATERMARK_SLACK_TIMEOUTS` line (`test/agent-run-9540-db.test.ts`, which fails if either role is given one of these
  timeouts, so this note is revisited). The installations' values were not queried. A transaction left open past the
  hour could leave a run the close never reads; it is then left to its job's claim, its mandate's revocation (the
  trigger) or, for a waiting run, its card's expiry.
- **A stop after the card committed (the phase 0 coordinator's ruling, 15 December 2026).** The committed card wins:
  the change was really made, so the run is never `cancelled`. `app.ai_agent_run_cancel` (restated in 9540) completes
  a run waiting on a committed card at once, and the runner completes a woken run whose card committed whatever stop
  it then reads (at its claim, its next planning or its finish), with the card's receipt and a `done` summary. To take
  the change back, the person undoes it the normal way (for leave, by cancelling the request). The stop still wins
  over a card still prepared, or none: the run ends `cancelled` and the card is declined. As applied (round 3,
  item 5, the coordinator's ruling): the committed card wins only while it is the run's last card. Once a later step
  has prepared another card, the run waits on that card, and a stop cancels the run and declines it, though the
  earlier change was made and stays. The outcome therefore depends on whether that later step has prepared its card
  yet, and this is intended. Phase 0's fixed planner prepares one card per run, so phase 0 cannot reach the case.
- **PR 515 review, round 3.**
  - *A busy finish whose retry is refused.* A run whose finish answered busy (its card held by a decision in flight)
    is run again; if its claim is then refused (the helper revoked or retired, agent skills off, the stop switch on)
    with its card still prepared, the runner sends it to wait on that card, and 9540's finish ends both as a waiting
    run ends: run and card `refused` `mandate_ended`. Before, the run ended for the claim's own reason and its card
    stayed prepared until it expired (up to 72 hours). The grantor's stop is unchanged: the finish declines the card.
  - *No lost wake.* The finish takes the card it would wait on `FOR SHARE NOWAIT` before it reads it. A confirm, a
    decline or an approver's decision in flight holds that card, and its wake trigger finds the run still `running`
    and wakes nothing; reading the card unlocked (9520), the finish saw it prepared and left the run waiting with no
    wake. Now the finish answers busy and its retry reads the card as the decision left it.
  - *No open card after a stop.* `app.ai_agent_run_cancel` declines every prepared card of the run in both of its
    branches, so a run completed by its committed card leaves no other card open (9520's rule).

## Phase 0 follow-ups (20 December 2026)

The owner approved four follow-ups on 20 December 2026. Three are built with this note; one needed no code.

- **The approver is named after a single approval.** The Approvals page's own Approve and Reject (`approveLeaveAction`)
  did not pass the deciding employment, so `decided_by_employment_id` stayed empty and the history showed no name. It now
  passes `myEmployment`, as the per-date, bulk, mobile and chat paths do. Decisions already recorded stay as they are.
- **An edit holds to the submission's leave-year rule.** `editLeaveRequest` refuses an employee a start date in a leave
  year after today's (`LeaveYearNotOpenError`), and an HR administrator keeps the bypass. The own-leave edit card answers
  "use the Leave page" for such a date instead of failing at confirm. An employee's pending request already in the next
  leave year (an administrator booked it) can therefore not be edited by the employee until that year; they can withdraw it.
- **A withdrawal by a helper names the helper.** The copy (CC) email queued by 8970's trigger said "System", because the
  agent principal has no person. Migration 10260 names "Leave helper" from the event's mandate stamp, which only the
  database writes (9520). The approver's and HR's in-app notice says "An employee's Leave helper withdrew ...".
- **Hidden leave balances: nothing to build.** Board item bcf3c0ce removed the per-type setting that hid balance lines
  from employees, and `resolveEssView` now shows every line. No company can hide a balance, so none reaches the AI that
  the employee cannot see. `leave.balance` already reads through that view; `leave.preview_application` does not. If the
  setting ever returns, the preview must withhold `balanceAvailable`, `balanceAfter`, `availableBalance`,
  `availableAfter` and `unpaidDays` with it.

## Build order, phases 1 to 4 (20 December 2026)

On 20 December 2026 the owner asked for all phases to be built directly and released to staging. So a phase no longer
waits for the measured result of the one before it **to be built and released to staging**. The measures in the Phases
table still decide what reaches a customer.

Slices are built in this order, each with its own pull request and its own staging release:

1. Phase 1: Claims tools (P1-1), Attendance tools, Payroll tools; then the Payroll team's skills, its three loops, the
   Teams screens and the efficiency page.
2. Phase 2: People and documents tools; the Employee service and Compliance teams; Ask on every page and on mobile; then
   the old chat stack is removed.
3. Phase 3: On/Off Boarding and Recruitment tools; the Joiners and leavers team; improvement loops 2 and 3; then the old
   review pages and registries are removed.
4. Phase 4: customers' own skills and teams; Performance and Rewards tools.

Not covered by that request, and unchanged:

- no production release, and no switch-on for any customer;
- no real customer data, no provider key and no model planner;
- the gates that let an agent carry out a change by itself stay off: every change waits for a person;
- the efficiency page's wording waits for the lawyer.

### P1-1 Claims

Six contracts: the caller's own claims and limits, the claims that wait for the caller, and three changes (cancel an own
claim, send an own draft, decide a claim). Each change is the claims service's own function, reached through the
ADR-0151 reviewed sources. No contract takes an amount as input, and a read gives amounts as a range. A decision and the
reason for a rejection are the person's, typed on the card. No migration.

Left on the pending list on purpose: marking reimbursements paid, claim types, limits and mileage rates (pay rules stay
with a person), and the reimbursements list, which carries bank account numbers. The chat does not prepare these changes
as cards yet, and no agent is declared for them: the Payroll team's slice does both.

### P1-2 Attendance

Seven contracts: the caller's own requests, today's team counts, a month summary and the requests that still wait (both for
administrators), and three changes (ask for a correction or overtime, cancel an own waiting request, decide a request). A
request records no clock time: the service writes the day only when a person approves it. The reason, the remark and the
decision are the person's, typed on the card. No migration.

Clocking in or out, and every step of it, is marked as not a tool: a person clocks for themselves. Schedules, attendance
rules, overtime patterns, allowances and the clocking import stay on the pending list.

`prepareAttendanceCorrectionRequestTx` gained one option, so that a preview joins the Access lock the checkpoint already
holds instead of asking for it exclusively. Its existing callers are unchanged.

### P1-3 Payroll

Nine contracts: the caller's own next pay date, and for payroll administrators the month's runs, set-up readiness, who still
has a gap on a draft, who waits or was left out, tax holds, pay transactions no payslip has picked up, and one change that
opens a month's first regular run as a draft. No migration.

The payroll engine stays the only thing that calculates money. No contract calculates, approves, closes, reopens or deletes a
run, and no amount is given to a model. A read for a company the caller does not run payroll for is refused, because row
security would otherwise answer "nothing there".

`createBatch` gained an optional transaction, so the checkpoint can run it; its existing callers are unchanged.

### P1-4 The Payroll team, first part

`core/teams/definitions.ts` says what the Payroll team is: two agents (Preparer, Auditor), three loops, fourteen stages and
the contracts each stage uses. It grants nothing. Approving, preparing files and closing are a person's, with no tool.

AI Centre › Operations › Teams shows it for one month. Where a stage stands comes from the records the existing loops already
keep, so there is no migration and no new job. A stage with no record is "Not started", never "Done".

Not in this part: members, the team's dial and spend limit (they need stored settings), agents running the stages
themselves, and the efficiency page.

### P1-5 Opening the month's draft run from the team's page

While a company's month is ready to start, the Pre-salary loop offers an administrator a card: "Check" prepares
`payroll.start_run` through the checkpoint and shows the company, month, cycle and payment date; "Open the draft run"
confirms it. The owner's preview runs again at confirm, so a month opened elsewhere in between is refused. No model has a
part in it and no migration is needed.

The card's sealed token shares its code with the chat's card (`core/change-cards/box.ts`), each under its own domain.

### P1-6 The team's autonomy choice and its people

Owner, 20 December 2026 ("Build those now", then "Payroll team first"): members and three autonomy choices. Migration 10270
stores them by team key, so a later team needs no new table.

- **Off** offers nothing. **Suggest** names the companies that are ready and links Payroll Process. **Ask first** (the
  default) offers the draft-run card. The card's prepare and confirm both ask the choice, so turning the team down also
  stops a card prepared before. The loops' own checks keep their own switches.
- **"Do and tell me" is left out** until agents may make changes on their own, and **the team's spend limit** until a team
  uses a paid model: today both would do nothing.
- **Members** have a duty (approves, handles exceptions). Membership grants nothing and sends nothing yet. Names are read
  under the viewer's row security and are not stored.
- **Read cost.** The Teams page's ceiling goes from 40 statements in two transactions to 44 in three: the settings are one
  transaction of their own. The new access rules are timed at 71 companies (`test/team-settings-10270-timing.test.ts`).

A group administrator changes these; the service checks it again in the database, and an agent's step is refused.

### P1-7 The team efficiency page

Owner, 21 December 2026: "Work log first", then, asked how to get people's time per item, "Standard time". No new work
log: the loops' runs, cases and fixes, the AI Centre change reviews and payroll already record what the page counts, so a
second log would copy them. Migration 10280.

- **Workforce insights** (`ai.workforce_insights`) is a new tenant-wide permission. Only its holders open the page or set
  its standard times. It is installed with no holders, as the owner was told: nobody, System administrators included,
  sees the figures until an administrator grants it in Security Center › Roles, and the page's wording waits for the
  owner's lawyer before any customer's people are given it.
  This holds for every existing customer. A tenant set up later gets the platform's usual defaults, in which the System
  Administrators group holds every permission, this one included (`app.access_install_defaults`).
- **What is counted**, per kind of work and for the whole group: the loops' runs (agents' time measured from their start
  and end), the follow-ups people closed (kept as the agent prepared them, or changed), the clock-out fixes a loop made and
  those people undid or changed, the draft runs the card prepared, and payroll closes, which are always a person's.
  "Not recorded" means no record holds that count yet; a person opening a draft run by hand is one.
- **People's time** is the standard minutes a holder sets for a kind of work, times its items, shown as an estimate.
  Nobody's own working time is recorded. The total is given only when every counted kind has a standard time.
- **Suggestions** are rules over these counts with at least 20 items: all items kept as prepared (the person's check may
  not be needed), more than 1% of an agent's items undone or changed (a person is still needed), and an agent with no run
  in three months. None is about a named person, and none about staffing: the plan's staffing line is left out.
- The reader `app.ai_team_efficiency` is a SECURITY DEFINER function because the change reviews have no application
  grant. It refuses anyone without the permission and an agent's step, and returns totals only, no person or company.

### P2-1 The Employees pack and the documents read

Owner, 21 December 2026, asked how phase 2 should start: "Grant the catalogue line". The core Employees catalogue row
becomes pack-backed. That one line of `packs/catalog.ts` is an approved replacement in the frozen-runtime comparison
(`test/combined-board-baseline-restricted-upgrade.test.ts`), beside the unlock line; nothing else in the catalogue
changes. The module stays core: never billable and never switched off, so the pack adds no menu and no switch.

- `packs/employees` owns the employee document store (`employee_document`); the person and employment records stay the
  spine every module reads and belong to no pack. Its facade wraps `core/employee-documents` unchanged.
  `test/employees-pack-drift.test.ts` keeps new importers on the facade; the seventeen files that imported the store before
  the pack are listed and the list only shrinks.
- One read, `employees.documents`, for administrators (Personnel): one employee's documents with title, category, type,
  size and who added or changed them. Titles and categories pass the sensitive-label screen. The typed description, the
  file name and the file are never offered, and opening a file stays a person's audited download. An employment the
  caller cannot see is refused, not answered as "no documents".
- Upload, rename, replace and delete stay on the pending list until the chat prepares them as cards and the Employee
  service team declares an agent for them. The profile (personal details, family, bank) is the next slice.

### P2-2 The profile, without its values

Built under the owner's 20 December request ("build all the phases ... and release it to staging"); no new owner
decision was needed. The profile service (`core/profile`) stays the spine's: the facade re-exports only the four
functions the new contracts describe.

- `employees.own_profile_gaps` (self): which of ten details of the caller's own profile are filled in (work and
  personal email, phone, home address, date of birth, gender, marital status, emergency contact, bank account,
  children). No value leaves: the person reads and changes them on My Profile.
- `employees.own_profile_requests` (self): the caller's own change requests, as the fields each one names and whether it
  waits, was approved or was rejected. The new values and the approver's reason stay on My Profile.
- `employees.profile_requests_to_decide` (assigned approver): who asked and when, from the same reader as the Approvals
  inbox. The new values are reviewed in Personnel.
- Two changes, each through the checkpoint and an ADR-0151 reviewed source, with every word typed by the person on the
  card (`humanInputs`): `employees.reject_profile_request` (the reason; nothing in the record changes, and approving
  stays in Personnel because it writes the new values) and `employees.update_document_details` (title, category,
  description; a field left out stays as it is, and the file is not touched). Both sources bind what the person typed
  into their digest, so the card is drawn with the person's words held at a fixed stand-in; the record unchanged gives
  the same digest at confirm, and the source then reviews and writes the person's real words.
- Still pending: the caller's own change request (its values are the person's and the form takes files), the bank
  details, and document upload, replace and delete. The Employee service team's slice takes them up.

### P2-3 The Employee service team, first part

Like the Payroll team's first part (P1-4): `core/teams/definitions.ts` says what the team is, and AI Centre › Operations ›
Teams shows it. It grants nothing, and there is no migration.

- Two agents: the Helpdesk, which only reads and answers an employee's questions about their own profile, leave, claims
  and pay date; and the Clerk, which gathers the requests that wait for HR, checks the records and prepares document
  details as a card for a person to confirm.
- Two loops, six stages. Deciding a request and referring a question to HR are a person's, with no tool. No stage names
  a decision contract or one an agent skill may never name.
- Its loops do not run yet, so its stages show no state (a stage is never "Done" without a record), and the page reads
  nothing more for it.
- It has no stored settings: `TEAM_KEYS`, the teams whose autonomy, members and standard times can be saved, stays
  Payroll only, so nothing can be set for a team that does not act. `TEAMS` lists every team the page shows.
- Not in this part: running its loops, an agent skill for it (agent skills are a closed list, and a new one is an owner
  decision with its own change), the caller's own profile change request, the bank details, and document upload,
  replace and delete.

### P2-4 The Compliance team, first part, and the deadlines read

One read and one team. No migration, and it grants nothing.

- `employees.compliance_deadlines` (packs/employees/compliance.ts): for one company, to an administrator who may view
  its employee records (owner, 21 Dec 2026, "Admins who can view": `app.is_admin()` then the Workforce owner's company
  check, which replaced a per-row admin check in batch24), the
  probations that end within 30 days with no decision for that end date, and the passports that expire within 90 days,
  soonest first, at most 100 of each. Each is a date and where it stands: a probation's review is not started, with the
  manager or with HR, and whether the date has passed. No name, record id or passport detail is offered, and the dates
  are held (`minimum`), not sent as written. The person opens the employee's record in Personnel to act.
- Probations come from their one owner, `probationDecisionFacts` in core/employment-review.ts, with the probation-ending
  loop's own rule for "decided" (a decision recorded for the current end date). A resignation that is pending or an
  ended employment is left out. Passports are the recorded expiry on the employee's statutory record, read as the
  caller under row-level security. "Today" is the HR date.
- Only an administrator who may view the company's employee records may read it: `app.is_admin()`, then the Workforce
  owner's company check, as the first bullet says. Anyone else, and a company that does not exist, is refused rather
  than answered as empty.
- The Compliance team (`COMPLIANCE_TEAM`): one agent, the Watcher, which only reads, and one loop, Deadlines, of four
  stages. It finds the deadlines and checks the records kept for them; following up and recording the outcome (the
  probation decision on its review, a renewed passport's details) are a person's, with no tool. Its loop does not run
  yet, so the Teams page shows its stages with no state, and it has no settings (`TEAM_KEYS` stays Payroll only).
- The new output fields change what the model may be given, so the staging re-bind for this slice needs the owner's own
  approval of these fields; the standing approval covers no field change.
- Not in this part: running the loop, reminders to the employee or manager, work permits and contracts ending.

### P2-5 Deleting an employee's document

Owner, 21 December 2026, chose the Employees changes as the next slice ("Employees changes (Recommended)").

- `employees.delete_document`: deletes one ordinary document, with its file, from another employee's record, through
  the checkpoint. The person confirms the card; nothing is typed. It cannot be undone: the file is gone, the deletion is
  recorded as the Documents tab records it, and the document can be added again there. The model is told only whether
  it was deleted.
- There is no reviewed source for a deletion. The change uses the document-details source's subject check (an ordinary
  document of another employee whom the caller maintains; never a filed letter or contract, never the caller's own),
  and draws its digest over the document row as it stands. Confirm re-reads the row and deletes through the owner's own
  `deleteEmployeeDocumentTx`, split out of `deleteEmployeeDocument` with no change to what it does.
- Still pending, and why:
  - uploading or replacing a document: a person chooses the file, and a card cannot carry one;
  - the caller's own profile change request and the bank details: the reviewed sources exist
    (`prepareOwnProfileChangeRequestReviewTx`, `bank-maintenance-source.ts`), but every new value is the person's, and a
    card today takes only a reason, a remark or a decision. These need a card that lets the person type each field's
    value, with the field's own checks, which is its own slice.

### P2-6 Asking HR to change one's own profile

Owner, 21 December 2026: "Build the next slice", after P2-5 named the own profile change request as next.

- `employees.request_profile_change`: the caller asks HR to change details of their own profile, through the
  checkpoint. The model names the details by personnel field id; it sends no values. The person types every new value
  on the card (`fieldValues`, one string per named detail, turned into the field's own type). Confirming files one
  pending request, as My Profile files it; nothing in the record changes until HR approves it on the usual page. The
  model is told only where the request stands.
- Offered only for details the caller's My Profile shows, lets them edit, and sends to HR for approval without a
  required file. A detail saved at once, one needing a file, and the rows kept as records of their own (dependants,
  qualifications, emergency contacts) stay on My Profile. The caller's own bank details are covered the same way, when
  the company's profile settings send them to HR.
- The card's digest is drawn over each named detail's My Profile baseline. At confirm the change re-reads them, refuses
  the card if any moved, and files the request through the reviewed source (`own-profile-change-source.ts`), whose
  profile owner checks the values as My Profile checks them.
- The chat does not draw cards for the Employees changes yet (P2-2 to P2-6 are contracts with proofs). When it does, a
  card that lets the person type each named detail's value is part of that step, as the owner's design call.
- Still pending: uploading or replacing a document (a card cannot carry a file), and HR maintaining another employee's
  bank details (`bank-maintenance-source.ts`), which is a decision-grade change to how a person is paid and needs the
  owner's call on whether a card may do it.

### P3-1 The Lifecycle pack and its first read

Owner, 20 December 2026: "build all the phases ... and release it to staging"; 21 December 2026: "Build the next slice".
Phase 3 starts with On/Off Boarding. One read, no change, no team, no screen and no migration.

- **Which system.** On/Off Boarding runs on the V9 workflow and the native onboarding cases it shows. The older hub
  (`/lifecycle`) and its worklist read the earlier `lc_case` records; the menu no longer shows them (the shell replaces
  their rows with the V9 hierarchy, and the menu catalogue marks My Lifecycle as replaced). So the read wraps `v9OwnWork`,
  the owner My onboarding & offboarding (`/me/lifecycle`) renders, and not `getMyOnboarding` or `lifecycleWorklist`. The
  database decides what the caller sees (`app.lc_v9_work`, `app.onboarding_v9_work`): their own cases, and only the
  tasks and items assigned to them on anyone else's.
- `lifecycle.my_work` gives both parts of that page. A contract wraps one owner function, so the two parts are one read:
  - its own cases: each as onboarding or offboarding and where it stands, the join date or last working day, the
    caller's tasks (status, due date, whether overdue and required), the documents HR sent (status), the company items
    to return (kind, status, due date, whether reported) and the equipment handed over (kind, handed over, the caller's
    receipt);
  - the work assigned to the caller on other employees' cases, soonest due first, at most 25 cases, each with who it is
    about, the case's date, and each assigned task or item return with its status, due date and whether it is overdue.
  "Overdue" is counted from the HR date. Because part of the answer is about other people, its audience is theirs.
- **Sent as written:** the kind of case, where it stands, statuses, kinds and the yes/no facts. **Held:** every date
  and the employee's name (`minimum`), and every task, document and item name, which is company wording, also passes
  the sensitive-label screen. **Never sent:** the employee number, the case number, record ids, the supervisor, the
  company, a reason or note a person typed, document contents and files.
- It sits on My onboarding & offboarding, the person's own page, and is offered only while the billable On/Off Boarding
  module is active. That row is no longer drawn in the rail: people reach the page from My Tasks, the documents HR sends
  and the case emails. The owner shows each person only their own work, so an employee with no case and no assignment
  reads nothing.
- Still pending: the HR registers (New Joiners and Leavers, from `v9Workspace` and the native onboarding list), whose
  menu rows are shown by On/Off Boarding module access, which no menu area for tools can express yet, and whose
  workspace read loads the whole configuration; the native onboarding tasks HR's teams do, which My Tasks reads
  (`onboardingTasks`); every change (tasks, items, documents, cases); requisitions and assets; and the resignation
  journey. Functions that only run inside a caller's transaction, and the task bundle's query fragments, are marked as
  not tools.
- The new output fields change what the model may be given, so the staging re-bind for this slice needs the owner's own
  approval of these fields.

### P3-2 The Recruitment pack and its first reads

Owner, 22 December 2026: "Build the next slice". Two reads, no change, no team, no screen and no migration.

- **Which pages.** The recruiter's and hiring manager's pages sit under one menu row (`/recruitment`), which the menu
  shows to recruitment administrators and to anyone on a job team, scheduled to interview or asked to approve, looked
  up per person (`recruitmentTeamPresence`). No menu area for tools expresses that: `own_record` would offer the tools
  to every employee, and `admin` is not the row's rule. Their overview and job list also check each company one by one.
  So the first reads are the employee's own referral pages, My referrals (`/me/referrals`), whose owners already answer
  each person with their own data through the 5857 definer functions. The area is `own_record`, and the tools are
  offered only while the billable Recruitment module is active.
- `recruitment.own_referrals` wraps `myReferrals` (My referrals tab). Audience `visible_scope`, because each row is about
  an outside person, the candidate. Newest first, at most fifty:
  - `referrals` (full), each with `candidate` (name, `minimum`: always a placeholder the person sees restored; none
    once the candidate's data was removed), `job` (label, `minimum`, sensitive-label screen), `referredOn` (date,
    `minimum`, the Kuala Lumpur day from the HR date owner), `status` (enum, full: in review, interviewing, offer,
    hired, not progressing, removed) and `reward` (enum, full: none, if hired, waiting, approved, sent, not payable);
  - `moreReferrals` (boolean, full).
- `recruitment.referral_jobs` wraps `referralPortal` (the portal tab). Audience `self`: the jobs are company postings
  about no person. In the portal's own order, at most fifty:
  - `eligible` (boolean, full): whether the caller may refer anyone;
  - `jobs` (full), each with `title` (label, `minimum`, sensitive-label screen), `employmentType` (enum, full),
    `recruitmentType` (enum, full) and `hasReward` (boolean, full);
  - `moreJobs` (boolean, full).
- **Never sent:** record ids, job numbers, the company, the work location, job levels and description HR typed, every
  reward amount, currency and pay month, and anything about a candidate beyond the held name: the owners return no
  e-mail, phone, resume, reason or HR note, and the contracts map only the fields above.
- The pack's drift guard (`test/recruitment-pack-drift.test.ts`) now counts `tools.ts` as declared pack surface beside
  the facade and the client-safe wiring, so `packs/register-tools.ts` may load it; a new check pins the tools file's own
  imports of the pack to `./service`. The allowlist stays empty.
- Like My referrals itself, the reads answer a person with no active employment in a company with Recruitment with
  "may not refer" and nothing else; the menu hides the row from them, the catalogue (which reads no per-person query)
  does not.
- Still pending: every other recruitment read and every change, including referring a candidate (the form takes the
  candidate's contact details, a typed reason and a file); the recruiter's, hiring manager's and interviewer's pages until
  a menu area can express the Recruitment row's rule; and the public careers and agency pages, which have no login.
  Functions that only run inside a caller's transaction are marked as not tools.
- The new output fields change what the model may be given, so the staging re-bind for this slice needs the owner's own
  approval of these fields.

### P2-7 Ask on every page (web)

Owner, 22 December 2026, on the plan "Ask on every page" (the floating chat moves from its old chat-only reads onto the
five fixed tools, reaches only tools the person's own menu offers, and turns a change into a card they confirm; staging
only, off by default): "Build as recommended (Recommended)".

- **D1, the tools.** On a switched-on company the floating chat's turn offers the five fixed tools (`find`, `describe`,
  `read`, `preview`, `run`; `core/tool-catalogue/fixed-tools.ts`) and `final_answer`, bound for the caller by
  `core/teras-wiring/fixed-tools.ts`. Each turn opens one tool session as the caller for the chat's company, so every
  name the model gives is looked up in the caller's own menu-scoped catalogue: a tool outside the menu answers as no
  tool at all, and another company opens an empty session. The model never types a record id. A raw id in any input is
  refused, a record is named only by a handle this turn's disclosure issued for that same input, and the server fills
  `employmentId` (the caller's own, for a tool of their own pages), `companyId` and `companyIds` (the chat's company).
  With the switch off, or on a turn it does not cover, the old chat answers exactly as before; the old stack stays as
  the fallback.
- **D2, the model.** This is the chat's own model choice. The agent runner, its planner and `agent_planner_step_v1` are
  untouched; nothing was approved.
- **D3, changes.** `run` answers with a card only where the chat already draws one (`CHAT_CHANGE_CONTRACTS`: the Leave
  changes), through the checkpoint as a person's run at "Ask first"; the person confirms on the card. Any other change
  answers with what it would do and its menu page, with no database read and no card. There are no new card kinds.
- **D4, the page.** The browser sends only the open page's menu area (`own_record`, `team`, `approvals`, `admin` or
  none; `lib/ai/page-menu-area.ts`, kept equal to the menu by test). It only puts `find`'s matches of that area first,
  over the same matches. No path, record id or anything on the screen is sent, and the area is never given to the model.
- **D5.** Web only. Mobile is the next slice.
- **The switch.** `AIHR_ASK_EVERY_PAGE_COMPANIES`, a server setting listing company ids, unset (off) by default. Any
  malformed entry turns it off for everyone. A database switch would need a migration, which this slice avoids. It
  applies only on the conversation harness route (the conversation switch is on), to floating-chat turns (the workspace
  Ask is unchanged), never with an attached file, and only while the contract is approved. On a listed company whose
  contract is not approved, the chat answers the usual way and says so under the reply
  (`aiCentre.conversation.askPage.unavailable`); never an error page.
- **The provider-data contract `ask_page_turn_v1`** (`lib/ai/ask-page-policy.ts`) is declared for `hr_assistant` and
  **not approved**: there is no record in `provider-data-approvals.ts`, so the gateway refuses every send as
  unreviewed. It is the harness turn's conversion (`teras_harness_turn_v1`) with two rules added. It declares only the
  six tools above. A request whose tool results or declarations hold a record id is refused whole, never cleaned. What a
  request sends, by class:
  - **closed references:** the spec's `fixedTools` instructions, the fixed tools' definitions, and from the caller's own
    catalogue only what `find` and `describe` return (tool names, purposes, input schemas without patterns, output field
    paths and classes, checkpoint facts, menu page paths), refusal codes, and a `run` answer's kind and page;
  - **the person's own words**, screened, and the model-side history, as on every chat turn;
  - **read and preview outputs**, disclosed by each contract's own fields with the turn's ledger and S6b policy
    (`discloseFixedReply`): `full` sent and screened; `bands` as a placeholder and its band; `minimum` kept for the
    person's own records and a placeholder about anyone else; a type name by its sensitive mark; a marked record id as a
    handle.
  - **Never sent:** record ids, employee or case numbers, typed notes and reasons, undeclared and `never` fields, and the
    page the person has open.
- **Spec v35** adds a `fixedTools` section (instructions and the link retry note) used only on these turns. Every other
  section, and so every native turn, is v34's. The runner gains two hooks for a fixed-tools binding: it discloses its own
  result with the turn's ledger and policy (a failure withholds the result), and a result names the read it counts as
  (the catalogue tool), so that read's figures are restored for the person on a fixed-tools turn only.
- **Statements per question**, besides the owners' own: the session (one transaction, one statement) and the policy
  (one transaction, two statements), the same for every role; the caller's own employment (one read-only transaction,
  at most once a turn, only when needed); a card is the checkpoint's one prepare transaction. `find`, `describe` and a
  page-only `run` read nothing. No read takes a lock (`test/ask-page-db.test.ts` counts them).
- **Not reachable yet:** team tools that take `employmentIds`, and Leave cancel and decide, whose request ids no read
  marks for a handle; the AI Centre's per-read function switches (the turn-level stop and gateway checks apply); the
  administrator name release of the native reads (names stay placeholders, the stricter way).
- **Pending:** the owner's staging re-bind for `ask_page_turn_v1` and the provider-data manifest (the coordinator's);
  sign-off of the spec v35 and runner hooks, the drift-pin updates (`fixed-tools.ts` importing the catalogue and the
  checkpoint) and the note's wording and translations; mobile (D5); and removing the old chat once this path has proved
  itself.

### P3-3 The Joiners and leavers team, first part

Owner, 22 December 2026: "Build the next slice". Like the Employee service (P2-3) and Compliance (P2-4) teams:
`core/teams/definitions.ts` says what the team is (`JOINERS_LEAVERS_TEAM`), and AI Centre › Operations › Teams shows it.
It grants nothing. No new contract, no new output field, no migration and no change to the pack catalogue.

- One agent, the Coordinator, which only reads. From the live On/Off Boarding work (`lifecycle.my_work`, P3-1) it
  gathers the open tasks and item returns on joiners' and leavers' cases that wait on the person it works for, soonest
  due first, with what is overdue. It checks the documents kept on a joiner's record (`employees.documents`). It
  changes nothing, so there is no Clerk in this part: no On/Off Boarding change contract exists yet for one to prepare.
- Two loops, ten stages:
  - Onboarding: gather the joiners' work (Coordinator, `lifecycle.my_work`); check the joiner's documents
    (Coordinator, `employees.documents`); do the tasks (a person); approve the case (a person).
  - Offboarding: gather the leavers' work (Coordinator, `lifecycle.my_work`); confirm the last day (a person); track
    item returns (Coordinator, `lifecycle.my_work`); remove access (a person); settle final pay (a person); approve the
    case (a person).
- Every decision is a person's, with no tool: approving a case, the last day, final pay and removing access, and the
  tasks themselves. Every stage names only read contracts on main; none is a decision contract or one an agent skill
  may never name (test/payroll-team.test.ts).
- Its loops do not run yet, so its stages show no state, and the page reads nothing more for it. It has no stored
  settings: `TEAM_KEYS` stays Payroll only.
- What the Coordinator can see is what `lifecycle.my_work` gives the person it works for: the tasks and item returns
  assigned to them on other people's cases, and their own case. A joiner's documents HR sent and the equipment handed
  over are on the joiner's own case only, and `lifecycle.my_work` sends no record id, so a case is not yet linked to the
  employee's record for the document check, as with the Compliance team's deadlines.
- Not in this part: running the loops; an agent skill for the team (a new one is an owner decision); the HR registers
  (New Joiners and Leavers) as a read, which would give HR every case and not only the work assigned to them; any
  change to tasks, item returns, documents or cases, and so a Clerk; reminders; requisitions and assets; and the
  resignation journey.

### P4-1 The Performance pack and its first reads

Owner, 20 December 2026: "build all the phases ... and release it to staging"; 22 December 2026: "Build the next slice".
Phase 4 starts with Performance. Two reads, no change, no team, no screen and no migration.

- **Which page.** My Performance (`/me/performance`) is the person's own page, reached from the Performance & Talent
  row (`/performance/home`, which owns it). Its owners answer each person with their own records only, under row-level
  security. The area is `own_record`, and the tools are offered only while the billable Performance module is active
  (the row's own gate, so no extra module is declared).
- `performance.own_goals` wraps `myGoals` (My goals). Audience `self`. Newest first, at most fifty:
  - `goals` (list, full), each with `title` (label, `minimum`, sensitive-label screen), `status` (enum, full: active,
    achieved, missed, dropped), `cycle` (label, `minimum`, sensitive-label screen; none for a goal outside any cycle),
    `dueOn` (date, `minimum`) and `overdue` (boolean, full: still active after its due date, by the HR date);
  - `moreGoals` (boolean, full).
- `performance.own_check_ins` wraps `myCheckIns` (My 1:1 check-ins). Audience `self`. Latest day first, at most fifty:
  - `checkIns` (list, full), each with `scheduledOn` (date, `minimum`) and `status` (enum, full: scheduled, completed,
    cancelled);
  - `moreCheckIns` (boolean, full).
- **Held:** a goal's title and a cycle's name are typed wording. Both are `minimum` and pass the sensitive-label screen,
  which releases only a name a non-sensitive type shows, so on any turn they leave as placeholders the person sees
  restored. The dates are the caller's own.
- **Never sent:** record ids; a goal's description, measure, target, weight and progress figure; a check-in's notes; the
  manager's or anyone's name; and every rating, score, comment and class. The contracts map only the fields above.
- **Reviews stay pending.** `myReviews` returns the newer Performance & Talent reviews beside the standard ones with
  nothing to tell them apart, and those keep the status they opened with until their cycle closes; the page separates
  them with a second owner (`onehrAssignments`), and a contract wraps one owner. `ownPerformanceWorkStatusesTx`, which
  does tell them apart, runs only inside a caller's transaction and no screen renders it. A review read waits for an
  owner that gives both kinds their real stage.
- The pack's drift guard (`test/performance-pack-drift.test.ts`) needs no change: it guards the implementation file
  (`core/performance`), and the whole pack directory, `tools.ts` included, is surface. The tools file's own imports are
  pinned to the facade and the kernel by `test/tool-contract-pack-drift.test.ts`. The allowlist does not grow.
- Still pending: every other Performance read and every change (goals, check-ins, reviews, feedback, calibration,
  release, leader seats and the assessment workflow), the manager's and HR's pages, and the reviews above. Functions
  that only run inside a caller's transaction, and the shared task bundles' query fragments, are marked as not tools.

### P4-2 The Rewards pack and its first read

Owner, 20 December 2026: "build all the phases ... and release it to staging"; phase 4 includes the Rewards tools. One
read, no change, no team, no screen and no migration.

- **Which screen.** Rewards has no page of the person's own: its reviews are run by the people who hold a step on them.
  Its desk pages (Reward Desk, its approvals board, Off-Cycle, Analytics and the rest) are menu rows the Rewards access
  policy places (`rewardMenuDestinations`), which no menu area for tools can express. The one Rewards list on a menu
  row an area can express is the Rewards card of Approvals (`/approvals`), which renders `pendingRewardReviews`. So
  `rewards.reviews_waiting` wraps that owner, and sits in the Approvals area (a manager or an administrator, like every
  Approvals tool) only while the billable Rewards module is active.
- **Who sees what.** The database decides: a review at the BG CEO, Group Rewards, CTRO or Executive Chairman step is
  listed only for the person who holds that step on it (`app.reward_roles`), under the Rewards module gate and row
  security. The contract adds no access rule. The companies are the caller's own company list as the Approvals page
  passes it (`allowedCompanies`, the page's own scope when no company is picked), so the read lists what the card
  lists. The model gives no input.
- **What it sends**, per review (oldest first, at most fifty), with the total:

  | Field | Class | Why |
  | --- | --- | --- |
  | `reviews[].kind` (annual, ad hoc, mid-year) | full | a closed list |
  | `reviews[].stage` (bg, gr, ctro, ec) | full | a closed list: the step it waits at |
  | `reviews[].businessUnit` | minimum, screened | company wording |
  | `reviews[].cycle` | minimum, screened | company wording |
  | `reviews[].company` | minimum, screened | company wording |
  | `reviews[].dueOn` | minimum | the step's date on the company's reward calendar, or none |
  | `reviews[].overdue` | full | counted from the HR date |
  | `waiting` | full | how many reviews wait at the caller's step |

  The audience is `assigned_approver`: the reviews wait for the caller to decide them.
- **Never sent, and not read.** Rewards is pay. No salary, increase, percentage, bonus, budget, pool, band, salary
  range, rating, talent mark, recommendation, typed justification, return reason, person or record id: the owner
  selects none of them, and the contract declares none. `test/rewards-tool-contract-db.test.ts` proves it on a real
  review whose employees have a salary and whose policy has ranges.
- **Left out on purpose.** `pendingRewardTasks` (the bell and Home) also lists drafts returned to the caller, but it
  first records a Rewards access observation, a write, so it is not a read. A whole-group step holder (Group Rewards,
  CTRO or Executive Chairman) is also reached there for companies outside their own company list; this read follows
  the Approvals card, which does not. A step holder who is neither a manager nor an administrator has no Approvals row
  in the menu, so is not offered the read yet (fail closed, as for every Approvals tool).
- **Still pending**: every other function of the facade (`test/tool-contract-coverage/rewards-pending.json`), among them
  the review itself (`getRewardUnit`, which carries pay), the approvals board, decisions, Off-Cycle and every setting.
  The task bundle's query fragments are marked as not tools. Deciding a review is a review outcome on the
  always-a-person list.
- The new output fields change what the model may be given, so the staging re-bind for this slice needs the owner's own
  approval of these fields.

### P2-8 Ask on mobile

Owner, 22 December 2026, D5 of "Ask on every page": web first, then the mobile Ask screen in the next slice, "using the
same server turn".

- **One turn.** `POST /api/mobile/v2/ask` (`mobileRoute`: the bearer session, the mobile admission budgets and error
  shapes) runs `askFromMobile` in `app/assistant/turn-stream.ts`, which is the floating chat's `runConversationTurn` with
  `page: {area: null}`. It uses the same conversation switch and permit, the same Ask switch
  (`AIHR_ASK_EVERY_PAGE_COMPANIES`) and contract `ask_page_turn_v1`, the same disclosure, card rule, spend and gateway
  checks, and the same error codes. The phone has no menu, so `find` ranks with no area. The body names only the
  question (up to 2,000 characters) and the turn's signed continuation. The company is the first of the person's
  allowed companies by id, which is the web's default without its company cookie. Nothing new reaches the provider: for
  the same question, the request is the web's (`test/mobile-ask-db.test.ts` compares them).
- **Not available.** The setting off, a company it does not list, the contract not approved, the conversation closed to
  the person, or a turn the Ask path does not cover: each answers `{outcome: 'refused', code: 'not_available'}` before
  any provider call. The phone has no old chat to fall back on.
- **What the phone gets** (`lib/mobile-api/v2/ask.ts`): one JSON answer per question, mapped after the turn has ended.
  It holds the reply as plain text (a link keeps its words; bold, code and heading marks are dropped), the app screens
  its links named, the privacy notice and the continuation, or else a refusal code. The screens come from a closed list:
  leave, leave history, approvals, pay, profile and attendance requests. Any other page stays as words.
- **Leave card (D3).** The app's leave flow cannot confirm a checkpoint record, so a card arrives as its summary: kind,
  type, dates, days, dates to give back, the applicant for an approver, and the screen of a page-only card. Its record
  id, digest, confirm key and expiry stay on the server. The screen says nothing has changed and to ask and confirm on
  the web. A record prepared from the phone expires unconfirmed. There is no new confirm flow.
- **Home's flag.** `/api/mobile/v2/home/summary` gains an additive `ask` part (`{status: 'ok', enabled}` or
  `unavailable`). It is on when the Ask switch covers the person's company, the contract is approved and the
  conversation is open to them. With the setting unset it reads nothing; otherwise it makes one allowed-companies read
  and the conversation's presentation read. Today's branded home ends its quick actions with "Ask AI Centre" only while
  the flag is on. The composed home is unchanged.
- **The deadline.** The installation's proxy ends an `/api/mobile/` request with a 504 when no answer has started within
  its read timeout: `proxy_read_timeout 45s` in `deploy/internal-auth/abuse-mobile-location.conf`. A test reads that file
  and keeps it equal to `MOBILE_PROXY_READ_TIMEOUT_MS` (`lib/mobile-api/v2/ask.ts`).
  - A question has **38 seconds** from the route's start (`ASK_DEADLINE_MS`: the proxy's 45 s less a 7-second margin for
    admission, the checks before the turn and the answer's way back).
  - The turn runs through the web's own streamed surface, with a writer that sends nothing. At the deadline, or when the
    app lets go of the request, that writer counts as gone. The turn then stops as the web's does for a person who left:
    no further model call and no tool, no chat stored and no gap learned. The phone is answered at the deadline with the
    closed code `took_too_long` ("That question took too long to answer. Try a shorter or simpler question, or ask
    again."), without waiting for the model call in flight.
  - That call finishes on its own. **A cut turn's spend so far is still counted**, as on the web: the accounting row,
    question budget and trace are recorded when the turn ends.
  - The app waits 42 seconds (`ASK_CLIENT_TIMEOUT_MS`), after the deadline and before the proxy's limit, so it gets the
    closed answer rather than a 504. No app command may wait 45 seconds or more (`mobile/lib/api.ts`).
  - The screen shows `took_too_long` as plain words, not an error, and keeps the question in the box to shorten or
    resend.
- **The screen** (`mobile/app/ask.tsx`, a stack screen). A conversation lives in this screen only: nothing is stored on
  the phone, and leaving or New chat ends it. One question is in flight at a time. A failed send keeps the question. The
  strings are in all six languages; the refusal and privacy lines are the web chat's own.
  - **Known limit:** leaving the app while a question runs loses its answer. Backgrounding locks the session and closes
    the screen, so the answer is never shown. On the server the turn runs to its end or its deadline, or stops earlier
    if the phone drops the connection. Either way its spend is counted.
- **Where it differs from the web turn.** Phone turns are not stored as chats, so they cannot be reopened on the web and
  need no deleted-chat check. The whole answer is sent at once, as JSON. The stop switch is still read while the turn
  runs, through the same surface. A gap is learned in the phone's language.
- **Statements per question:** the mobile admission budget, the allowed-companies read, the conversation route and the
  turn. That is no more than the web's streamed turn (scope read, route, turn and stored chat) for the same question; the
  test counts both.
- **Pending:**
  - the owner's approval of `ask_page_turn_v1` (as for P2-7) and the coordinator's manifest re-bind
    (`lib/ai/agent-capability-inventory.ts` lists the route);
  - sign-off of the new app strings and an app build that carries the screen.

### P3-4 Tools for module staff, and the first HR register reads

Owner, 22 December 2026: "Build the next slice". A menu area for a module's staff row, and one read on it. No change
contract, no team, no screen, no migration and no change to the pack catalogue.

- **The area, `module_staff`.** The other areas are the menu's role rules for whole menus. A module's staff pages instead
  hang from one row with the module's own rule. A pack now hands that row and its rule to the kernel with its contracts
  (`registerPackTools({…, staffRow})`, type `ToolStaffRow` in `core/tool-contract/types.ts`), because the kernel imports
  no pack. The rule has two parts, each the owner the shell itself asks for that row, never a copy:
  - `shown`, the session-only part, decided with no query;
  - `presence`, the rest as one boolean SQL expression, run as the caller under tenant isolation and row security, or
    null without a login.

  `core/tool-catalogue/menu.ts` answers each contract with offered, hidden, or "offered if its pack's presence answers
  true". A `module_staff` contract must sit on its pack's row and nowhere else: a pack with no row, or a contract
  placed on another row, is hidden. Like every area it only hides. The owner's guard and row security decide every call.
- **Recruitment's row.** `/recruitment` (the pack's own navLink, `RECRUITMENT_ROW`), declared as `RECRUITMENT_STAFF_ROW` in
  `packs/recruitment/data.ts` and exported by the facade:
  - `shown` is `canAdminRecruitment` (`lib/authz-model.ts`: an `hr_admin`, `super_admin` or `recruiting_partner` grant),
    the call `app/layout.tsx` makes;
  - `presence` is the job-team, interview, pending-offer-approval and pending-requisition-approval expression. It now has
    one owner, `recruitmentTeamPresenceSql`, which the shell's `recruitmentTeamPresence` also runs.

  The module itself is step 1, as for every pack.
- **Statements per session: unchanged.** Opening a session is still one transaction with one statement after its
  identity statement. When step 2 leaves a staff-row tool to its presence, that expression is one more column of the same
  statement (`staff_<n>`, once per pack, never per tool or row). That happens only where Recruitment is active, for a
  login that is not a Recruitment administrator. An administrator's statement does not carry it. For the people who
  need it, it is the same four `exists` checks the menu already runs on every page. `callerToolCandidates`, which sends
  no query (the agent runner's change grant uses it), never offers a presence-only tool: it fails closed.
  `test/tool-catalogue-db.test.ts` counts the statements and shows each answer: an administrator by grant, an approver
  by presence, a bystander and a manager not, and another tenant nothing.
- **`recruitment.my_approvals`** wraps `myApprovals`, which Recruitment › Approvals (`/recruitment/approvals`) renders.
  The owner reads only the offers and requisitions whose pending approver is the caller, under row security, in one
  transaction, with no per-company or per-row access check. Audience `assigned_approver`. Least recently changed first,
  at most fifty of each:
  - `requisitions` (list, full), each with `title` (label, `minimum`, sensitive-label screen), `vacancies` (integer,
    full), `step` (integer, full) and `steps` (integer, full);
  - `moreRequisitions` (boolean, full);
  - `offers` (list, full), each with `step` (integer, full) and `steps` (integer, full);
  - `moreOffers` (boolean, full).
- **Never sent:** record ids, requisition numbers, the company, the approval round, and anything about an offer beyond
  its step. The page reads the candidate, the job and the offer's values one offer at a time through `offerForApprover`,
  which no tool wraps. Decision comments are never read.
- **Ask on every page.** `/recruitment` is now a menu row with tools, so `lib/ai/page-menu-area.ts` gains it with the key
  `module_staff`. That makes five closed keys, kept equal to the menu by `test/ask-page.test.ts`. The file is a
  provider-data transform source, so the transform digest moves. Regenerating the manifest and re-binding
  `ask_page_turn_v1` are left to the release coordinator.
- **The HR registers (New Joiners, Leavers) are blocked**, both the row and the owners:
  - **The row.** It needs `onboardingV9Access`. `onboardingNavigation` works that out in TypeScript from the On/Off
    Boarding configuration and the actor over several statements, together with
    `app.onboarding_v9_page_reader()` and `app.lc_v9_off_access()`. No single expression gives it without copying that
    rule.
  - **The owners.** `v9Workspace` checks each company in turn (`companySignersTx`) and calls `app.is_admin_for` per
    company and employment row. `onboardingList` loads the whole configuration and every case without a limit, calling
    `app.onboarding_current_personnel` for each open case.

  The way forward is a set-based register owner and the row's rule as one definer function, which needs a migration.
  It is not built here.
- **The other recruitment staff pages are blocked too.** The overview, job list, requisition list, interview schedule,
  screening, updates and pipeline counts each check access one company or one row at a time, so they stay pending.
- **Pending:** the HR registers; every other `/recruitment` read; the offer detail an approver sees; and every
  recruitment change. Deciding an offer or a requisition is a hiring outcome, always a person's.
- The new output fields and the moved transform digest change what the model may be given. The staging re-bind for this
  slice needs the owner's own approval of these fields.

### P3-5 The HR joiner and leaver registers

Owner, 22 December 2026, on the plan page for this slice: "Build as recommended". One new bounded read of the open
cases on New Joiners and Leavers, offered only to On/Off Boarding's own staff on the registers' row. No change contract,
no team, no screen, no migration, no definer function and no new database privilege. Staging only.

- **Which data.** New Joiners and Leavers are two views of one page, `/lifecycle/v9`. Joiners are the native onboarding
  cases (`lc_onboarding_case`); leavers are the V9 offboarding cases (`lc_v9_case`, module `off`). The page's loaders,
  `v9Workspace` and `onboardingList`, stay untouched and are not wrapped: they read every case the tenant ever had and
  check signers company by company (P3-4).
- **The owner, `openLifecycleCases`** (`packs/lifecycle/v9/registers.ts`, exported by the facade). It reads only open
  cases, as the caller, under row security:
  - a joiner is open while being prepared, or once submitted while a task is not done or the current equipment
    requisition is not handed over. That is the active part of `visibleRecentJoiner`, with the same facts rule as
    `packs/lifecycle/onboarding/navigation-count.ts`. Only a New Joiners page or record reader is listed joiners
    (`app.onboarding_v9_page_reader()` or `app.onboarding_v9_record_reader()`, asked once per statement), so a person
    who merely has a task on a joiner's case reads none;
  - a leaver is open while pending or submitted. Row security (`app.lc_v9_off_access(company)`) already limits leavers to
    the Offboarding members who administer that company;
  - both are narrowed to the caller's own companies (`allowedCompaniesTx`), as the register page is
    (`app/lifecycle/v9/read-workspace.ts`). Without it a company-scoped HR administrator who is a joiner page reader would
    see every company's joiners, because the joiner readers are group-wide;
  - an HR administrator is narrowed further, to the companies an administrator role covers
    (`isRoleCovered`, board 3a58ec92). The page asks the same rule (`lifecycleRegisterCompanyIds`, owner 23 December
    2026) and drops every other company's joiner on the server, so none reaches the browser. Migration 10520 asks it in
    the database too, for a direct link and the older list (`docs/adr/2026-12-23-joiner-case-company-scope.md`). Someone who works at company A, or manages a team there, and is HR administrator
    of company B only reads none of A's cases. A member of a joiner viewing group holds no administrator role and reads
    the joiners of their own company, as the page shows them. The tool uses all the caller's companies,
    not the page's scope cookie.

  Soonest date first (the joiner's start date, the leaver's last working day; no date last), at most fifty, plus a
  total.
- **`lifecycle.open_cases`**, audience `visible_scope`, no input:

  | Field | Type | Class |
  |---|---|---|
  | `cases` | list | full |
  | `cases.kind` | enum `joiner`, `leaver` | full |
  | `cases.stage` | enum `pending`, `submitted` | full |
  | `cases.date` | date | minimum |
  | `cases.openTasks` | integer | full |
  | `cases.overdueTasks` | integer (open tasks due before the HR date) | full |
  | `cases.itemsNotReturned` | integer (a leaver's items still to return or recorded not returned; 0 for a joiner) | full |
  | `cases.name` | name | minimum |
  | `cases.company` | label, sensitive-label screen | minimum |
  | `more` | boolean | full |
  | `total` | integer | full |

  The plan named three stages ("pending, submitted, in progress"). A case stores two states while it is open, so
  `submitted` covers "submitted and in progress". The joiner's date is the one stored on the case. The page also refreshes
  it from current Personnel through `app.onboarding_current_personnel`, which reads statutory data, so the tool does not.
- **Never read or sent:** IC and passport numbers, personal email, phone, address, salary, bank details, the leaving
  type or reason, a cancellation reason, notes, a replaced person's name, the case contact, documents, task and item
  names, case and requisition numbers, employee numbers and every record id. The statement selects none of them.
  `test/lifecycle-registers-tool-contract-db.test.ts` stores those values on a joiner's case and proves that none is sent.
- **Statements.** The read is one read-only transaction (repeatable read), with no lock: the identity statement, then
  the caller's company list (`allowedCompaniesTx`), then one statement over both registers. That is two statements
  after the identity statement, not the one the plan asked for. The company list has one owner in `core/read.ts`;
  copying its SQL would make a second owner, and the per-company `app.is_admin_for` is banned in packs by the read-cost
  ratchet. A login with no person and no grant reads nothing, after the identity statement only. The statement reads the
  caller's companies' open leavers through `lc_v9_case_company`, and all their joiner cases through
  `lc_onboarding_case_tenant_company`, before filtering on the stored state. No index is added. A tenant with very many
  closed joiner cases pays for scanning them.
- **The row.** `/lifecycle/v9`, declared as `LIFECYCLE_STAFF_ROW` next to the owner. It equals `V9_NAVIGATION`'s
  New Joiners row and the `module_staff` entry in `core/tool-catalogue/menu.ts`.
  - `shown` is never true. No grant alone shows the registers: an administrator also needs a place in On/Off Boarding's
    access, so the session always asks `presence`.
  - `presence` is `(app.onboarding_v9_page_reader() or app.lc_v9_off_access()) and (app.is_group_admin() or
    app.onboarding_v9_checklists() is not null)`. The shell shows New Joiners for V9 access and a page reader, and
    Leavers for V9 access and `app.lc_v9_off_access()`. For anyone who reads either register, `onboardingNavigation`'s
    V9 access reduces to "a group administrator, or the V9 configuration exists". Every part is the database function
    the shell asks.

  The rule now has two forms: the shell's TypeScript in `onboardingNavigation` and this expression. The DB test checks
  them login by login (a group administrator, a company administrator, a joiner viewer, a bystander, the person with a
  leaver's task, and the leaver).
- **Statements per session: unchanged.** Still one statement after the identity statement. Where Lifecycle is active,
  every login's statement carries one more `staff_<n>` column. It is the two reader functions the shell already runs on
  every page.
- **Ask on every page.** `lib/ai/page-menu-area.ts` gains `/lifecycle/v9` as `module_staff`. The transform digest moves.
  Regenerating `lib/ai/provider-data-source-manifest.ts` and re-binding `ask_page_turn_v1` are left to the release
  coordinator.
- **Pending:** a register case's detail and every register change; the asset, IT and requisition registers;
  resignations and probation; adding the read to a team; and `v9Workspace` and `onboardingList` themselves.
- The new output fields and the moved transform digest change what the model may be given. The staging re-bind for this
  slice needs the owner's own approval of these fields.

### P3-6 The Joiners and leavers team, second part

Owner, 22 December 2026: "Build the next slice". The team (P3-3) gains HR's view of the open cases, the read P3-5 added.
It grants nothing. No new contract, no new output field, no migration, no grant and no change to the pack catalogue.

- Each loop now starts with a Coordinator stage that reads HR's registers (`lifecycle.open_cases`): onboarding with
  "Review the open joiners" (`reviewOpenJoiners`), offboarding with "Review the open leavers" (`reviewOpenLeavers`). The
  first part's stages follow in their order, so the loops have twelve stages.
- The Coordinator still only reads. Its description now says it lists the open cases for On/Off Boarding staff. The
  catalogue offers `lifecycle.open_cases` only to On/Off Boarding's own staff on the registers' row (P3-5); the Teams page
  shows the stage to any administrator as a description and reads nothing more for it.
- `TEAM_KEYS` stays Payroll only. The output fields are P3-5's, unchanged, so this slice needs no re-bind of fields
  beyond P3-5's.
- The two stage names and the Coordinator's description are in all six languages.
- Still pending: a Clerk and any On/Off Boarding change contracts; the asset, IT and requisition registers; resignations
  and probation; and running the loops.

### P4-3 Customers' own teams

Owner, 22 December 2026 ("Build as recommended"): a customer builds its own teams, only from the loops AI Centre already
ships. Migration 10500. Saved asks (P4-4) are not in this slice.

- **What a team is (D1).** A name (up to 80 characters), a job (up to 200), at least one of our loops, its people and
  its autonomy choice. The loops are the eight of the Payroll, Employee service, Compliance and Joiners and leavers teams
  (`core/teams/definitions.ts`), keyed `<team>.<loop>` (`core/teams/own-team-rules.ts`), each with its own stages. A
  team adds no stage, tool, contract, agent or grant, so it runs nothing: the Teams page draws its loops' stages as
  descriptions, with no state. People have the same duties as the Payroll team's (approves, handles exceptions), at most
  20, each a current login of the tenant; being on a team grants nothing. The choices are Off, Suggest and Ask first; "Do
  and tell me" is not offered. The choice is kept with the team for when its loops run; today it changes nothing.
- **One table (D3).** `ai_own_team`, tenant-keyed (`(tenant_id, id)`; its user columns reference `app_user (id,
  tenant_id)`), with forced row security, grants (`SELECT, INSERT, UPDATE` to the application, nothing to the public
  role, no delete: a team is archived, never deleted), one partial unique index on the active names, whatever their case,
  and the 9520 person-only trigger. Its own checks hold the limits again: lengths, a loop list with no blank, and a member
  list of at most 20 well-formed entries. A group administrator reads every team; anyone else reads only the teams they
  are on. At most 20 active teams per tenant; the 21st is refused until one is archived.
- **Who changes them (D4).** Only a current group administrator creates, edits or archives a team. The service
  (`core/teams/own-teams.ts`) takes the Access configuration lock, rechecks the group-administrator authority in the
  database, as `core/teams/settings.ts` does, and appends the audit event in the same transaction:
  `ai-own-team.created`, `ai-own-team.changed` (from and to) and `ai-own-team.archived`. Saving a team unchanged records
  nothing. Row security refuses anyone else's write past the service, and the person-only trigger an agent's step. The
  Teams page stays the administrators' page it was; a one-company administrator sees the teams they are on, with no
  controls.
- **Off by default (D5).** The server setting `AIHR_OWN_TEAMS_COMPANIES` lists the companies it is shown for, read as
  `AIHR_ASK_EVERY_PAGE_COMPANIES` is: unset, empty or any malformed entry is off for everyone. A team belongs to the
  tenant, so it is shown when the caller's current company context holds a listed company. That context is the admin
  company picker's choice, or every company the caller's role covers when none is picked
  (`app/control-tower/teams/own-teams-scope.ts`, `adminCompanyContextForPage`). Off, "New team" is not drawn, every
  action is refused, and stored teams stay as they are, hidden. Staging only until the owner says otherwise.
- **Read budget.** Off, the page reads nothing more. On, the page reads the teams in one read-only transaction of two
  statements (the identity statement and one statement for the teams with their people's names, at most 20 teams) and
  takes no lock; its company context is the frame's cached read. Measured on the 71-company fixture, the page goes
  from 44 statements in 3 transactions to 47 in 5 with own teams on (the read-budget test has no frame, so it reads the
  company context itself). Create and edit send 12 statements and archive 11, each in 3 transactions (the session, the
  company context and the write). The new rules are timed at 71 companies with 20 teams of 20 people
  (`test/own-teams-10500-timing.test.ts`): about 14 ms (14.24 ms at most, measured on run 51052135324).
- **Nothing reaches a model.** No model is involved and nothing is sent to any provider. The migration's name puts it in
  the AI source digest; regenerating the manifests is left to the release coordinator.
- Still pending: saved asks (P4-4); a team's loops running as that team, with its people and its autonomy choice; and
  scheduled or agent skills, which need the planner's approval.

### P4-4 Saved asks

Owner, 22 December 2026 (D2, "Build as recommended"): an own team (P4-3) keeps saved asks, and its people run them as
an Ask turn. Migration 10510. No schedule, agent, planner or new card kind.

- **What a saved ask is.** A short instruction (up to 500 characters, one line, no control or direction characters) and
  from 1 to 10 read tools of the tool catalogue, chosen by name (`core/teams/saved-ask-rules.ts`: the 34 catalogue
  entries whose effect is a read; no preview, run or change contract). At most 10 per team. They are kept on the team's
  own row, in one validated `asks` column of `ai_own_team` (no new table, no definer); the column's check holds the same
  limits again (an array of at most 10 objects, each with a UUID id, an instruction of 1 to 500 characters with no
  control character, and 1 to 10 tool names). The migration sets `lock_timeout` to 5 seconds, adds the check `NOT VALID`
  and validates it in the same file.
- **Who changes them.** Only a current group administrator adds, edits or removes a saved ask, as a team is changed
  (`core/teams/own-teams.ts`): the Access configuration lock, the group-administrator recheck in the database, and the
  audit event in the same transaction: `ai-own-team.ask-added`, `ai-own-team.ask-changed` (from and to) and
  `ai-own-team.ask-removed`. An unchanged edit records nothing. Row security refuses anyone else's write past the
  service.
- **Run.** Anyone on the team, or a group administrator, presses Run on the Teams page. Run is exactly one Ask turn
  through the approved Ask path (`core/teras-wiring/turn.ts`, `ask_page_turn_v1`, the five fixed tools), as the person
  who pressed it, in the floating chat's company, with the instruction as the question. The turn's tool session is the
  person's own menu-scoped catalogue for that company narrowed to the saved ask's tools (`core/tool-catalogue/caller.ts`
  `only`, opened by `openSavedAskSession` in `core/teras-wiring/fixed-tools.ts`): find, describe and read see nothing
  else, and describe, read, preview and run answer any other name exactly as they answer a name that exists nowhere. A
  tool outside the person's menu area is not theirs even when the ask chose it. When none of the chosen tools is open to
  the person, Run answers "None of this ask's tools are open to you." before admission: no provider call, allowance,
  accounting or trace. The answer is drawn below the ask as the floating chat draws a reply
  (`components/ai-centre/conversation-reply.tsx`, with its links). Run stores no chat and learns no gap; its accounting
  row is the Ask turn's.
- **Switches.** Run needs `AIHR_OWN_TEAMS_COMPANIES` and `AIHR_ASK_EVERY_PAGE_COMPANIES` both to list the chat's company,
  and `ask_page_turn_v1` approved. Otherwise Run is not drawn and the action answers "Saved asks cannot be run here yet."
  inline, never an error page. The writes follow `AIHR_OWN_TEAMS_COMPANIES` alone, as a team's do.
- **What is sent.** The provider-data contract gains no field, tool or purpose. The instruction travels as a typed
  question does: the person's message, in the same form and with the same screening, and the first request of a Run is
  byte-for-byte the first request of the same question typed in the floating chat (the same system text, the same five
  fixed tools; `test/saved-asks-db.test.ts`). The chosen tools are never declared to the provider. Their catalogue
  entries (name, effect, purpose, page and input schema) reach it only when the model calls find or describe, and then
  only those in the narrowed session; a typed question has the person's whole catalogue behind the same calls. Source in
  the AI digest changed (`turn.ts`, `fixed-tools.ts`, `caller.ts`); regenerating the manifests and re-binding the
  approvals is left to the release coordinator.
- **Read budget.** The Teams page reads nothing more while the Ask path lists no company; otherwise it adds the chat
  company from the frame's cached company context. Run sends no more statements, and opens no more transactions, than the
  same question typed in the floating chat plus the saved-ask read (one read-only transaction: the identity statement and
  one select). Measured on run 51069284766 with one read tool call: the typed question 171 statements in 27
  transactions, Run 173 in 28, the saved-ask read 2 in 1. The saved-ask read takes no lock; Run takes exactly the locks
  the typed question takes (the Ask turn's own) and no other. Adding, editing and removing a saved ask send 12
  statements each, in 3 transactions (the session, the company context and the write).
- Still pending: scheduled or agent-run customer skills, which need the model planner and the owner's separate approval;
  a team's loops running as that team.

### P4-5 Saved asks for team members

Owner, 22 December 2026: group administrators build saved asks (P4-4) and the team's people run them; "ship, members
next". A person on an own team now sees their teams' saved asks in the floating chat on every page and presses Run
there. The Teams page stays the group administrators' surface, unchanged. No migration, contract, field, purpose,
transform or provider data.

- **Who sees what.** The list holds the saved asks of the active teams whose people include the signed-in person,
  within their own tenant, teams in name order, at most 20 teams of 10 asks (`core/teams/own-teams.ts`
  `readMemberSavedAsks`). The database keeps everyone else out: the statement runs under the table's row security
  (10500 `ai_own_team_read`: the caller's tenant, and a group administrator or a person on the team), and it adds its own
  condition that the caller is on the team, so a group administrator also lists only the teams they are on. A team with
  no ask, an archived team and a team the person is not on are not listed. A login of the tenant on no team, and a
  member of another tenant's team, list nothing of the tenant's, and row security alone returns them no row of it
  (`test/saved-asks-members-db.test.ts`). No agent session lists anything.
- **Run.** Run in the chat calls the Teams page's Run (`runSavedAskAction`) as it is: the same company, the same
  re-read of the ask under row security, the same narrowed tool session and the same Ask turn. Someone not on the team
  is told "This saved ask was removed, or you are not on its team." with no provider call. The first provider request
  of a Run from the chat is byte-for-byte the first request of the same question typed in the floating chat (the same
  system text, the same five fixed tools). The answer is drawn below the ask, as on the Teams page, and is not a chat
  turn: it is not stored in the chat and is gone when the window closes.
- **Switches.** Nothing is listed while `AIHR_OWN_TEAMS_COMPANIES` or `AIHR_ASK_EVERY_PAGE_COMPANIES` lists no company
  or holds a malformed entry, and then nothing is read. Nothing is listed while the two settings do not both list the
  chat's company or `ask_page_turn_v1` is not approved (the company Run takes, `savedAskRunCompany`). Any failure of the
  list draws nothing: the chat works as before, with no error, Busy or timeout page.
- **Read budget.** Opening a page reads nothing more: the list is read when the floating chat opens, once per opening
  (`components/assistant/chat-saved-asks.tsx`). Measured on run 51082610952: the list sends 8 statements in 3
  transactions (the session 4 in 1, the chat's company 2 in 1, the member read 2 in 1: the identity statement and one
  select), with no lock; 0 statements while either setting is off. The member read's plan on the fixture took 0.16 ms to
  execute. It is bounded by the tenant and the 20-team limit, as the Teams page's own read is. Run from the chat sends
  what the Teams page's Run sends: the typed question 171 statements in 27 transactions, Run 173 in 28, the saved-ask
  read 2 in 1. Run takes exactly the locks the typed question takes and no other.
- **Text.** Two new strings under `aiCentre.teams.asks.chat` in the six AI Centre catalogues: the list's title and its
  one help line. The tools line, Run, the running state and the refusals are P4-4's.
- **AI digest.** No file in the AI provider-data source closure changed (`core/teams`, `app/` and `components/` are
  outside it); the manifests need no regeneration for this slice.

## Amendment, 28 December 2026 (board a708233b): three Leave tools are removed

The owner approved the removal of Leave > Settings > Company Rules, and with it the company setting "Minimum people present"
(ADR-0069's amendment of the same date covers the page's other card). The setting had three tools, and none of them has anything
left to read or change:

- `leave.set_team_minimum`, bound in slice S3b, with its steps, its preview and `core/leave-team-minimum.ts`;
- `leave.team_minimums`, the administrator's read of the setting;
- `leave.team_presence_for_request`, the count of the team against the setting for one request.

The Leave pack now registers ten contracts: four reads, one preview and five changes. The rows and examples above that name the three
stay as the record of what was built.

- **A removed name is refused as a name that never existed** (`unknown_tool`), by describe, read, preview and run, to every
  caller. The catalogue, the menu areas, the saved-ask choices and their titles in six languages no longer have it.
- **An approver is still told who is away.** The leave recommendation keeps its "others away on the same dates" check, and gives it
  also where a minimum is stored; it no longer compares a head count with the setting. Its version is now
  `leave_decision_recommender:v2`.
- **Saved asks (P4-4) are not rewritten.** An ask stored with one of the names still opens and runs with its other tools. An ask that
  names only removed tools is not shown and stays as stored. It still counts towards the ten asks of its team.
- **What the provider is sent does not grow.** No field, purpose or transform is added.
- **Nothing is deleted.** `company.leave_team_minimum_present` and its check stay and are not read. There is no migration.
