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
