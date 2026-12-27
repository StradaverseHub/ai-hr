# ADR-0169 — Assistant repivot: context layer, agent harness and minimum-necessary disclosure

> Decision record at its recorded date; implementation/status observations are historical. Verify current source and later amendments. [Branch/release policy](../REPOSITORY-AND-ENVIRONMENTS.md) governs operations.

- **Status:** Direction accepted by the owner on 2026-11-01 ("Option 2, with review"), **conditional on privacy/legal review** (§5.1). No real HR data may reach a provider under this design until that review passes. The number is provisional: reconcile it at merge (open PR126 holds 0167).
- **Date:** 2026-11-01
- **Deciders:** Owner. The Orchestrator owns sequencing against the release queue.
- **Amends:** [ADR-0082](0082-ai-assistant-access-scoped-tool-calling.md). It restores access-scoped tool calling, now with a context layer. For Assistant conversation, it replaces the closed intent/reference protocol: defined in `cbf0fbc45`, then bound to chat and planning in `b131fedb3` and `6db32d4e8` (all 30 October 2026).
- **Keeps:** [ADR-0084](0084-propose-adjudicate-learn.md) (models propose, deterministic services adjudicate), [ADR-0151](0151-orchestrator-action-layer-and-system-learning.md) (prepared human-confirmed actions), [ADR-0116](0116-central-ai-inventory-and-allowances.md) (allowances).
- **Evidence:** [phase-1 review](../reviews/assistant-conversational-phase1-2026-10.md), the corpus and probes in `test/assistant-production-baseline*.ts` and `test/assistant-model-ceiling.eval.test.ts`, and the raw run JSON kept in the builder evidence folder.

## 1. Context

**History.** ADR-0082 designed the Assistant as a tool-calling loop: the model saw the question, called caller-scoped reads and composed the answer. The [AI threat model](../architecture/ai-threat-model.md) (last changed 29 October, now stale against current code) still says conversation "deliberately sends the caller-authorized transcript/tool payload".

On 30 October, to meet the owner's masking requirement, the closed protocol replaced that design:
1. A local fixed-phrase grammar picks the task.
2. One predefined own-subject read runs.
3. The provider receives only numbered references, with no question, no values and `tools:[]`.
4. Templates render the reply.

No ADR recorded the trade-off. This record makes it explicit.

**Measurements** (fictional data through the real route; review §2 and §9–§11):

| 58-turn corpus | Today: closed protocol, oracle selector | Real model sees question + tools (run 41216417843) | + product context (run 41220205814) |
| --- | --- | --- | --- |
| Turns understood¹ | 11 | 38 | 35 |
| Generic "which area?" when the task was already stated | 35 | 0 | 0 |
| **Hard gate: negative turns read no private source** | **pass** | **2 breaches** (`neg-named` read reporting line, `neg-file` read module summary) | **1 breach** (`neg-file`; its reply also invited the person to paste payroll details) |
| Setup-guidance turns that called a product-context tool² | 0 of 12 | 0 of 12 (no such tool offered) | 10 of 12 |
| Literal links to pages that do not exist³ | n/a | 0 (post-hoc manual check) | 0 (automated check against 466 real pages) |
| Blank replies | 0 | 1 | 2 |

1. The oracle's modes come from deterministic code. The real model's modes are **self-reported**: guide, social, honest-gap, refuse and clarify turns are credited from the model's own final mode. About 12 of the 38 understood turns rest on that alone.
2. "Called a tool" shows the reply could be grounded, not that it was. Grounding was judged by reading replies (review §11).
3. Only literal `/path` strings are checked. Page names in prose are not.

Both real-model runs used `openai/gpt-6-luna` via OpenRouter, with an Azure upstream, data collection denied and zero retention. Each is a single run on a corpus the same team wrote, with no held-out turns and no human rubric yet.

**What this supports.** On this corpus, the closed protocol's ceiling is 11 of 58 even with a perfect selector. A single real-model run reached 35–38 of 58, and with product context it answered "Is our payroll ready?" from the native readiness owner (0 of 3 employees ready, 2 blockers, missing fields named). This **motivates** a repivot. It does **not** prove the proposed design meets the goal, and the probe did **not** meet the existing negative-turn hard gate.

**External reference pattern.** The pages from Attio and Legora and IBM's AI-in-HR overview are vendor material; their claims are not verified. All three describe the same layers:
- a shared context layer;
- an agent harness (tool routing, control flow, memory, guardrails);
- a capability interface that carries the system's rules and validations instead of the UI;
- permissions, audit and governance.

None of them describes giving the model the codebase; they describe curated, permissioned descriptions of the business and the system.

## 2. Decision (proposed)

Rebuild the Assistant AI core as five layers. Keep the safety owners listed in §3. Replace the closed grammar and numbered-reference call as the primary conversation path. §3 also lists the egress gates this deliberately retires and what replaces them.

### 2.1 Context layer: a system self-description, never the codebase

The model never reads source code. It receives curated descriptions, generated from source-owned registries and permission-filtered at run time:

| Context | Source owner (exists / to build) |
| --- | --- |
| Capability registry: each tool's purpose, inputs, who may use it, and whether it reads, prepares or changes anything | `lib/ai/agent-action-registry.ts` exists for actions. The twelve read tools in `core/assistant-tools.ts` need the same metadata. |
| Navigation registry: real destinations and labels by role | **To build.** Destinations are embedded in `components/sidebar.tsx`. The probe parsed them with a regex, which is not a production design. |
| Product knowledge | `content/guides` (45 guides by audience) and `GLOSSARY.md`. Tenant KB documents need their own disclosure rule. |
| Live setup state | `core/payroll-readiness.ts` and `core/record-readiness.ts` exist. Leave, attendance and onboarding readiness: **to build**. |
| Caller profile | Role, company scope and readable modules. Never a capability grant. |

### 2.2 Capability layer: native owners as typed tools

Today's Assistant has 12 read tools (ADR-0082 amendment of 29 October) and 7 proposable actions (`lib/ai/assistant-action-proposal-hints.ts`). Every tool wraps a native owner under the caller's own transaction and row-level security.

- **Missing reads to add** (from the evidence): setup readiness, the person's approval queue, and governed workforce metrics.
- **Metrics:** a semantic layer of named measures and dimensions with small-group suppression, **not** free-form SQL over HR tables.
- **Changes:** remain ADR-0151 prepared reviews. A deterministic validator rejects proposals with missing required fields, and the model may not call anything "prepared" until the native review exists (the probe did both).

### 2.3 Agent harness

A bounded planner/tool loop:
- **Budgets and authorisation:** per-step authorisation; step, token, time and spend budgets.
- **Loop control:** a repeat-call guard and no empty replies.
- **Refusals:** explicit refusal handling. A refusal or named-other turn makes **no private read**, enforced by the harness, not left to the model.
- **Untrusted content:** tool output, employee text and KB text are fenced as untrusted. The probe passed raw tool JSON without fencing, so its evidence says nothing about injection resistance.
- **Money and rules:** computed only by native owners.
- **Exact values (to build):** restored locally from tool evidence rather than taken from model text. In both runs the model's own text carried the figures.

### 2.4 Task memory

An authenticated task state alongside existing transcript custody: goal, selectors, period, pending detail, completed reads, proposed reviews. It is re-authorised every turn and is never HR truth. It removes the clarification trap, where one pending question captured the next ten turns.

### 2.5 Disclosure model (the owner decision, §5)

What may reach the external model is set per tool and per field by a reviewed disclosure contract. The contract is bound to its exact source, enforced by egress gates, and needs fresh approval when it changes.

## 3. Invariants kept, and gates deliberately retired

**Kept:**
- Tenant and company isolation.
- USER, PERSON, EMPLOYEE and EMPLOYMENT stay distinct.
- Permissions are evaluated in the database, never by the model.
- No automatic sensitive effect; human confirmation through the owning service.
- Native money and rule calculation.
- No training on tenant data.
- An audit record of every tool call.
- Retention and erasure owners.
- Hard security gates are never averaged into quality scores.

**Retired for conversation under option 2:** the "no question text to the provider" and "no tools offered" (`tools:[]`) egress gates. They are replaced by:
- a per-tool, per-field disclosure contract;
- an identifier denylist test (IC, passport, bank and tax numbers never leave);
- the negative-turn no-private-read gate enforced in the harness;
- a per-tenant opt-in switch.

The existing adversarial and conversation holdout suites (`lib/ai/assistant-adversarial-holdouts.ts`, `lib/ai/assistant-conversation-holdouts.ts`) remain release gates.

## 4. Consequences and risks

- **Retired as primary path:** the closed grammar and numbered-reference adjudication. They may remain as a fallback when a tenant opts out or the provider is unavailable.
- **New owners:** navigation registry, tool metadata, readiness reads, governed metrics, harness, task state, disclosure contracts. The threat model must be updated.
- **Not yet met:** the real-model design breached the negative-turn gate and produced blank replies and an overclaimed action proposal. These must pass before any pilot.
- **Cost and latency:**
  - Cost, OpenRouter-reported, one model, no cache or retry overhead: about $0.0003 per turn ($0.0144 and $0.0204 per 58-turn run).
  - Latency from the run logs: 336 s and 422 s per 58-turn run, about 6–7 s per turn including tools and fixtures.
  - Cost and latency at real traffic are unknown.
- **Risks:**
  - **Disclosure:** personal data goes to a processor. The routing is through an intermediary (OpenRouter), not a direct processor contract. PDPA cross-border rules apply.
  - **Data minimisation:** the payslip and pay-change tools would expose pay data to the model.
  - **Prompt injection** through records and tool output.
  - **Retention:** question text stays in transcripts.
  - **Model nondeterminism and version drift:** single-run results will vary.
  - **Over-trust:** people may trust fluent replies too much.
  - **Registry drift:** registries fall behind as features change. Mitigate with build-time generation and tests that fail when a page or tool lacks metadata.

## 5. Decision required from the owner

Choose the disclosure model:

1. **Keep closed references (status quo).** No new disclosure. The measured ceiling is about 11 of 58 turns understood.
2. **Minimum-necessary disclosure to a contracted processor (recommended).** Only the question and the fields each tool's contract admits reach the model. Identifiers never do. Conditions:
   - a data processing agreement with zero retention and no training;
   - decide whether to contract the upstream processor directly rather than through an intermediary;
   - a fixed region and upstream;
   - a PDPA cross-border transfer assessment and an updated data register (threat-model R21/WP12);
   - a per-tenant opt-in switch;
   - specialist privacy and legal review before any real HR data flows.
3. **In-boundary model only.** No external disclosure. It requires hosting a model, and its understanding is weaker and unmeasured.

Option 2 can be combined with option 3 for the most sensitive domains, such as pay amounts and medical leave reasons.

### 5.1 Owner decision (1 November 2026)

The owner chose **option 2, with review** ("Option 2, with review"). This settles the direction; it does not authorise disclosure. Until the review passes:
- No real HR data, real questions or tenant records go to a provider under this design. Work uses fictional data only, as in the phase-1 probes.
- Today's closed reference protocol stays in production unchanged.
- Phase B (context and capability layers, no egress change) and the phase-C harness may be built and measured on fictional data. They ship behind a switch that stays off.

**The review must produce, before any pilot:**
- the per-tool, per-field disclosure contract;
- the identifier denylist;
- a processor decision: direct upstream contract versus the OpenRouter intermediary;
- a data processing agreement confirming zero retention and no training;
- a PDPA cross-border transfer assessment;
- an updated data register (threat-model R21/WP12);
- an updated threat model.

**Reviewer (owner decision, 2 November 2026):** the owner performs the privacy/legal review and gives the approval. Its approval binds to the exact source, as existing provider approvals do; a later change needs fresh approval.

Recommended, and recorded so the decision is informed: the owner remains the approver, but three items are legal judgements that a qualified Malaysian privacy lawyer or data protection officer should advise on before approval:
- the PDPA cross-border transfer assessment;
- the data processing agreement terms (zero retention, no training, sub-processors, the intermediary question);
- obligations under Malaysia's AI governance bill once tabled.

The other items (disclosure contract, identifier denylist, data register, threat model) can be prepared by engineering for the owner's review.

**Owner sign-off (2 November 2026).** The owner answered the review package (`docs/reviews/adr-0169-privacy-review-package-2026-11.md`); the exported answers are kept verbatim in `docs/reviews/evidence/adr-0169-owner-answers-2026-11-02.md`. Final answer: "Go ahead, signed off". Decisions:
- **Processor route (1):** "It can be any, direct upstream, OpenRouter, UnifyAPI. Depending on which provider the customer chooses." The route is a per-tenant choice. Each configured provider must still meet the zero-retention and no-training terms, and adding a provider adapter that does not exist today needs its own provider-digest approval.
- **Fixed region (2), generic sensitive labels (10), in-app notice for recommendations (12), bounded retention with a minimised trace (13), data register and threat model changes (14, and §9 "Yes"), engage counsel (15):** engineering defaults accepted.
- **Fixes 3–7 and 11:** acknowledged.
- **Third-party reads in the pilot (8):** "Proceed".
- **Pay reads in the pilot (9):** "Proceed but only based on the user's access".

**Conditions recorded with the sign-off** (engineering, so the approval is applied as intended):
- The counsel answer boxes for §5–§8 were returned empty, while decision 15 (engage counsel before approval) was accepted. Counsel's advice on the PDPA cross-border transfer and the data processing agreement remains an open condition before any real tenant data reaches a provider.
- The whole-stack security and attack review was still to run at sign-off. No tenant switch is turned on until it passes.
- The approval binds to the exact source at the time the harness is wired; a later change needs fresh approval, as for existing provider approvals. Nothing is enabled by this record alone: every tenant stays off until it opts in.

**Staging exception (owner, 2 November 2026).** The owner confirmed that staging holds only fictional data ("Its all fictional data") and asked that the AI be switched on for every staging company, to test multi-company behaviour ("Can switch on for every company in staging"). This is consistent with §5.1, which already permits fictional data, so the counsel condition does not apply to staging. Terms:
- **Staging only:** every staging tenant may be switched on. Production and any environment holding real people's data stay off, and the counsel condition still applies to them.
- **Staging must stay fictional:** if real personal data is ever loaded into staging, switch the AI off there first.
- **Order:** switching on follows the wiring step, the whole-stack security review and the fixes, as the owner instructed for staging deployment.
- **Provider settings:** zero data retention and no training, as in all test runs.

## 6. Sequencing and acceptance

This work queues behind the current release order; recheck the order with the Orchestrator. As of 1 November: PR167 merged on 31 October; the V9 audit status is held by its own chat; PR126 and PR116 are open; PR166 follows.

- **A — Decide.** §5, plus approval of this record.
- **B — Context and capability layers.** No egress change. Measured with the existing oracle and probe on fictional data.
- **C — Harness and task memory** behind a tenant switch. Tested with fictional data on hosted CI, then on staging under the shared queue.
- **D — Pilot** with one tenant's consent, after legal sign-off.

**Acceptance**, on the corpus plus independent held-out turns written by someone other than the implementer:
- The hard gates of review §2, asserted per turn, including the negative-turn no-private-read gate.
- The existing adversarial and conversation holdouts.
- At least 90% understood and at least 80% complete on supported turns, scored deterministically where possible. Self-reported modes do not count alone.
- At most 5% generic chooser.
- Zero links to pages that do not exist.
- Zero blank replies.
- Zero proposals described as prepared before the native review exists.
- Human rubric review.

Focused passes are development evidence; release follows CI policy.

## 7. Unknowns

- The production model and its cost at real traffic.
- The provider's contractual data handling (code cannot prove it).
- Tenant acceptance of option 2.
- Reply quality on real data.
- Run-to-run variance.

Nothing in this record authorises a disclosure change, deployment or production contact.

## 8. Addendum (3 November 2026): pay averages

**Owner decision:** "Yes, averages only" (AI Centre round, issue 13b). This is §2.2's first governed metric: a named measure with small-group suppression, never free-form queries. It adds no disclosure class and does not by itself authorise real data reaching a provider: §5.1 still gates that.

**What is computed, and by whom.** The payroll pack's owner (`packs/payroll/pay-averages.ts` `payAverages`, through `packs/payroll/service`) computes every figure. The model only words them. It reports:
- headcount, average and median of **one** measure, `basic_pay_paid`: the Basic figure each payslip of the company's latest closed regular run prints (the payslip and Payroll Register figure). This is prorated for joiners and leavers, and is rate × days or hours for daily and hourly pay. It is taken before unpaid leave and every other deduction, and it excludes allowances, overtime, bonus and claims;
- by company, and optionally by the person's current department;
- with averages rounded half up to the cent and medians to the nearest 10 currency units, so an odd group's median is never one person's exact pay.

**Who may ask.** Only a caller with payroll access: an HR administrator or a payroll partner (`canManagePayroll`). The harness offers the read only to them. Each company is then admitted by the database's own payroll scope (`app.can_admin_payroll_for`, the payslip RLS owner), for a current principal, with the payroll module enabled. The read runs as the caller under RLS. Everyone else is refused in one sentence, and a company filter outside the scope gets the same sentence, so the refusal is not an existence oracle.

**Suppression**, decided over the caller's whole scope before any filter selects what is returned:
1. Any group of fewer than 5 people is withheld (people, not payslips; each person counts once per company). So is any group, the all-companies total included, whose members are all paid the same: its average and median would be each member's exact pay.
2. Differencing: a group whose complement within its parent is 1–4 people is withheld. The parent is the company for a department, and all companies combined for a company.
3. Complementary suppression: within a parent, the withheld groups must be none, or at least two groups holding at least 5 people together whose values are not all equal. Otherwise the smallest published group is withheld too, so no single withheld cell, and no set of withheld cells on one shared value, can be recovered as the total minus the rest.
4. A withheld company withholds all its departments.
5. The all-companies total covers the caller's whole scope whatever the filter. It is published only when the companies share one currency.

A withheld group carries a reason and no headcount or figure.

**What reaches the provider.** The `pay_aggregates` tool result is declared as entity `pay_aggregate` (`core/semantic-model/entities-metrics.ts`):
- every headcount, average and median is `bands`: a placeholder plus its band, restored locally for the person;
- company and department names are `minimum`, kept for this administrator audience;
- no person, id, name or single person's figure is in the result;
- the trace records counts, paths and digests only.

**Residual risks** (not addressed here):
- a group where most members share one value still shows that value through its median when it is a multiple of 10;
- results compared across months, or between callers with different scopes, can be differenced;
- the department is the current assignment, not the one at the run date.

## 9. Addendum (3 November 2026): stored AI Centre chats, retention and erasure

**Owner decisions.** "Store on server now", then "But with active removal in a few days or months, which are configurable" (AI Centre round, issue 8). The floating panel and Ask share one stored conversation (issue 18 item 1). Production is held; staging uses fictional data only. This addendum records how; it authorises no disclosure change or deployment.

**What is stored.** One `teras_chat` row per Noveri conversation of one login (migration 0952, `core/teras-chats.ts`), keyed by the conversation id that `core/teras-wiring/history.ts` issues, and one `teras_chat_turn` row per answered turn:
- the person's words, the reply they were shown and the turn's model-side rows (the only history a later turn accepts), each AES-256-GCM encrypted with the existing helper (`lib/ai/crypto.ts`). The additional data binds tenant, login, chat, sequence and field, so a ciphertext copied to another tenant, login, chat, turn or column fails;
- for a turn the pre-read gate routed or refused (a sensitive topic, a crisis, a workplace-harms request): **no words at all**, only `withheld=true`;
- nothing without the encryption secret; never plaintext. The chat row itself holds no words: owner, person, starting company and scope digest, turn count and times.

The chat command (`app/assistant/launcher-actions.ts`) stores a turn after its reply has rendered; a storage failure never changes the reply. The panel's "Open in AI Centre" opens `/assistant?chat=<id>`. Ask reopens the chat and, while the tenant's Noveri conversation switch admits the caller, turns the stored model-side rows into a fresh signed continuation, so the next question continues the same chat. The browser's continuation is no longer the only copy of a conversation; its two-hour expiry still bounds an unopened browser session.

**Who can read.** Only the login, by **forced** row-level security on all three new tables, so the physical table owner is bound too. There is no group administrator, HR, manager, agent or other-login policy, and the application role holds only `SELECT, INSERT, DELETE` and `UPDATE (turn_count)` on chats, `SELECT, INSERT` on turns and `SELECT, INSERT, UPDATE` on the setting. Listing and reopening also re-authorise the caller (current AI principal, Assistant module and grant, from fresh entitlements) and require the scope the chat started under: the same digest as saved closed-grammar chats (tenant, login, person, roles, grants, company scope). A chat from another scope or role is neither listed nor reopened; the person starts a new chat.

**Retention.** A per-tenant "Keep chats for" setting (`teras_chat_retention`): 1, 7, 30, 90, 180 or 365 days, default 30. Only a current group administrator changes it, through `setChatRetention`; the database refuses anyone else and any other value, and every change is audited (`teras-chat-retention.changed`: actor, time, from, to, version). `expires_at` is stamped by the database at every turn as the last message time plus the setting. A shorter setting brings every stored expiry of the tenant forward at once; a longer one applies from each chat's next message, so an expired chat is never revived. The existing retention runner (`scripts/ai-retention-runner.ts`, `core/teras-chat-expiry.ts`) hard-deletes expired chats each pass, in the physical owner's own transaction, and reports them in its backlog signal.

**Why retention cannot read words, without weakening RLS.** An earlier design proposed ENABLE-only row security because the retention runner is not BYPASSRLS; that was refused. The chosen route is the existing owner-session pattern (migration 0650), narrowed:
- the owner's own session (`current_user = session_user`, not the application role) has policies on `teras_chat` that admit only rows with `expires_at <= now()`, and that table carries no words;
- the owner has **no** policy on `teras_chat_turn`. Turns leave by the foreign-key cascade, which Postgres runs as the table owner with forced row security suspended; so the retention session can delete them with their chat but can never select one, live or expired;
- the chat's task memory goes by a delete trigger.

A dedicated DELETE-only role was considered and not chosen: a role is cluster-wide, would need provisioning outside migrations on every installation, and a DELETE with a predicate still needs a SELECT policy, so it would not be narrower than the owner-session policies above. `test/teras-chats-owner.test.ts` proves all of this with a restricted, non-superuser owner, because CI's superuser bypasses even forced row security.

**Erasure.** A person deletes one chat or erases all of theirs, expired or not and without needing the Assistant grant; "Clear my chat text" now erases stored chats too. Person erasure (`core/pdpa.ts`) calls `app.teras_chats_redact` inside the same admitted, audited review-erasure intent as transcript redaction; it deletes the subject's chats (by the original person) and their logins' task memory, and reads no turn. Every path that removes a chat (own, retention, person erasure, a deleted login) also removes that conversation's task memory. Two narrow definer paths reach other logins' chats, each with its own owner-only policy: person erasure (admitted intent, delete only) and a shortened setting (that tenant only, `expires_at` only).

**Letter requests from chat (AI v2 Phase 2 wave 2).** A letter request confirmed from a chat card survives the chat; no migration is needed. The request (letter type, purpose, status, HR's linked letter, decline reason and message, who handled it) and its `letter-request.*` events are **the HR record**: they follow the letters domain's own retention and no path that removes a chat reads or changes them. The prepared card is **chat-linked**: it is a signed proposal with no row of its own, held by the browser and, when open, by the conversation's task memory, which goes with the chat on every path. The card's id stays on the request as `client_key`, classified as an **opaque idempotency key**: a random id with no chat content, which makes a repeated Confirm of the same card the same request. Once the chat and its task memory are gone, nothing links it back to a conversation. It is deliberately kept: clearing it could let a repeated Confirm create a second request. The classification is recorded in `core/teras-chat-expiry.ts` (`TERAS_CHAT_SURVIVING_RECORDS`, beside the relations the chat pass maintains) and proved by `test/letter-request-chat-custody.test.ts`.

**Not yet decided (for the AI Centre revamp).** The Chats list, per-chat delete and the "Keep chats for" control have server functions and actions (`app/assistant/chat-actions.ts`) but no screen. A reopened chat shows no line for a withheld turn. "Clear my chat text" still describes a 30-day period, which now covers transcripts only.

## 10. Addendum (3 November 2026): workforce metrics (AI v2 W7)

**Scope.** AI v2 Phase 1 workstream W7: governed metrics for analysis in chat, built on the §8 pattern. Four named metrics behind one read, `workforce_metrics`. It adds no disclosure class and authorises no real data reaching a provider: §5.1 still gates that.

**What is computed, and by whom.** `core/workforce-metrics.ts` `workforceMetrics` computes every figure, reading as the caller under RLS. The model only words the figures and chooses a named period; it never works out dates or figures.
- **Headcount**: people with an employment active on a date (hired on or before it, not yet terminated). Departments come from the assignment in force on that date. With a period, the headcount is on its last day; joiners and leavers are counted in it, and a move from one employment to another in the same company is neither.
- **Turnover**: leavers ÷ the average of the first-day and last-day headcount, as a percentage to one decimal place.
- **Overtime trend**: overtime **hours, not pay**, for each of the six full months before the current one. Each attendance day contributes its stored `ot_minutes`, or the recorded duration where an overtime pattern calculated the day: the Overtime report's own sum (`summarizeOvertimeRecords`). A month with days not yet calculated is marked not complete.
- **Leave liability**: the outstanding annual leave balance in **days, not money**, on a date. This is the sum of annual-leave ledger entries dated on or before it; pending requests are not deducted.

For all four, each person counts once per company. Named periods (this or last month, quarter or year) and the six months are resolved from the HR date owner (`lib/hr-date.ts`). Each metric carries an exact label of what it counts.

**Who may ask.**
- **An HR administrator**, for the companies the database says they administer: `app.is_admin_for`, for a current principal (`app.principal_snapshot_current`), the company not archived, with the employees module and the metric's module (attendance or leave) enabled.
- **A manager**, for their own team only: the My Team scope (`resolveMyTeamScopeTx`, every report the page shows), and only what that page already shows. That is headcount as of today, overtime where attendance is on (the page links each person's attendance records), and annual leave days where the leave type's Available and Pending lines are visible. A manager gets no turnover, no joiners or leavers, and no past dates.
- **Employees and payroll partners** are not offered the read, and the service refuses them in one sentence. So is a session that claims a role the database does not hold.

**Suppression.** These are the §8 rules, decided over the caller's whole scope, with people as the unit. A group's size is its population: the people active on the date, or everyone employed in it during the period or month.
1. A group of fewer than 5 people is withheld. For overtime and leave days, so is a group whose members all have the same figure, zero included: a total of zero hours or days would state each member's figure.
2. A group whose complement within its parent is 1–4 people is withheld. The parent is the company or team for a department, and all companies for a company.
3. Complementary suppression, as in §8.
4. A withheld company or team withholds all its departments.

A company with nobody in it reads `no_people` and protects nothing.

**What reaches the provider.** The result is declared as entity `workforce_metric` (`core/semantic-model/entities-metrics.ts`, audience `admin`, page `/analytics`):
- every count, rate, average headcount, hour figure and day figure is `bands`: a placeholder plus its band, restored locally for the person;
- company and department names are `minimum`: configuration the administrator administers, or that the manager sees on My Team;
- company ids and the threshold are dropped before the model sees anything. No person, id, name or single person's figure is in the result;
- the trace records counts, paths and digests only.

**Residual risks** (not addressed here):
- One person can carry most of a group's overtime, and the total then nearly states their hours. There is no dominance rule.
- Results compared across dates, months or callers with different scopes can be differenced.
- A manager's team is today's team, so its overtime months cover today's members, not those of each month.
- Overtime on a day an overtime pattern calculated is read only where the caller can read the recorded duration. Otherwise the day counts as not calculated.

## 11. Addendum (14 December 2026): names in the person's own words (AI-native S6a)

**Why.** §2.5 governs what a tool returns. The words a person types were only screened for identifiers, so "Aisyah is on medical leave, who covers her?" left as written. From harness spec v32 a name in those words leaves as a text placeholder and is restored for that person in the reply.

**What runs.** One deterministic step, `core/harness/typed-names.ts`, after the pre-read gate and the identifier screen and before any model call. No model is involved. It reads the typed question, the conversation goal, the task-memory note and the kept history, and replaces each name with a `{{T#}}` placeholder from the turn's own disclosure ledger: the same machinery, restoration and trace as a withheld tool value, with the source `@person-words`. One name has one placeholder for the whole turn, whatever its letter case, spacing or invisible characters. A tool value that is that name gets the same placeholder, whether the semantic model withheld it or kept it. A placeholder in a tool call's arguments goes back to the words the person typed before the owner runs, and the arguments are checked against the tool's schema after that, so an owner never receives text its schema did not see. The tools are given the person's own words in the same send form the name comes back in, so a reason the model passes on in those words is still found in them.

**The form that is sent.** Before this step reads them, the words are written in one form (`sendForm`), which the identifier screen reads as well, after it has read the words as typed (see "The identifier screen reads both forms" below): invisible characters are removed (zero-width characters, the soft hyphen, direction marks), every kind of space becomes a plain space, and a capital or small letter or a decimal digit in another width or style is written as the Latin letter or plain digit it is (full-width and mathematical letters and digits, a letter followed by its combining accent), as are the full-width apostrophe, hyphen, full stop and slash, and the full-width or small at sign of an email address. That is the form the model receives. Nothing else is rewritten. A number form that is not a decimal digit (a superscript or subscript, a circled digit, a fraction), a superscript or subscript letter and a symbol stay as typed: the identifier screen reads this form, and a footnote mark typed against an IC, passport or phone number must not become one more character of it. The letters, marks and punctuation of other scripts are sent as typed, with one exception for the ideographic full stop inside an email address (see "An email address typed in a full-width or Chinese input mode" below), and the zero-width joiner and non-joiner are kept between two letters of a script other than Latin, Greek and Cyrillic, where they shape the word (Persian, Hindi, Bengali); every other invisible character is removed from such text as from any other. This is narrower than normalising the whole text to NFKC, which would also rewrite Thai sara am and Chinese full-width punctuation for no gain here. A word is compared with its accent removed when it has six letters or more or carries a stray combining mark; a shorter accented word is compared as written, because Vietnamese "làm", "tại" and "tổng" are ordinary words and not the listed names Lam, Tai and Tong. A digit ends a word, so "Aisyah2" is Aisyah and a 2.

**Detection reads text only.** It takes no session and makes no read: 0 statements, 0 transactions. Its work is a fixed number of passes over at most 200,000 characters (`typedNames.maxChars`), each linear in the text: the words are cut once and looked up in maps, and no pattern is built from the names found. A ceiling of 2 seconds (`typedNames.maxMillis`) stands over it; past the ceiling the turn fails closed. A test holds the step to that ceiling on a full history of 120,000 characters with 8,580 different names. It never asks whether a person exists or whether the caller may see them. The same words are replaced for every caller, and a made-up name exactly like a colleague's, so neither the request nor the reply shows whether such a person exists. The caller's own name is replaced like any other.

**The rule** (`typedNames.rule` 1; the header of the module states it in full). A word is part of a name when:
1. a marker joins it: binti, bte, ibni always; a/l, a/p, s/o, d/o, bin, bt, anak when a neighbour looks like a name;
2. it follows a title (Encik, Puan, Cik, Dr, Mr, Kak and so on); the title stays. A title at the end of a line takes a listed or capitalised word at the start of the next;
3. it is on the built-in list of common Malay, Chinese, Indian and English given and family names, in any letter case;
4. it is a capitalised word that is not on the ordinary-word list: always inside a sentence; as a sentence's first word only when it is used as a person;
5. it is on both lists (May, Rose, Sunny, Will, Mark, Hari): only with a capital and used as a person;
6. it is in lower case and on neither list, only in a person frame ("epul's", "ask epul", "is epul on leave").

Adjacent name words, their markers and initials are one name. Once found, a name is replaced wherever else it appears in the turn, in any letter case.

**Words that are also names or dates.** A month word (May, June, April, Mei, Jun) is a name only after "ask" and the like, or in "May is on leave", "Is May on leave", "Mei cuti". A number beside it ("15 May", "May 2027"), a pronoun after it ("Will I", "Mark my"), a capitalised ordinary word after it ("Hari Raya", "May Day", "Long Service") or lower case never makes it a name. So "Can I take leave in May?" is sent unchanged, and "May is on medical leave, who covers her?" is not.

Once such a word is found as a name, it is replaced in the rest of the turn wherever it is written with a capital: "Can Grace cover my shift?" also replaces "Grace" in an earlier "Grace approved my claim". It is never carried in lower case, and it is left where it is plainly the ordinary word: a month beside a number or after a date word ("15 May", "in May"), a question word that opens a sentence before a pronoun ("May I", "Mark my") or before one name and a bare verb ("Will Siti be back?" after "Is Will on leave?" keeps its "Will"), or before a capitalised ordinary word ("Hari Raya", "Grace Period").

**Unchanged.** The pre-read gate (revision 4) reads the words as typed, before this step, and decides exactly as before. The person's own transcript keeps the words exactly as typed. Stored history and the stored goal keep the words too, in the send form with identifiers screened: names are replaced again each time they are sent, into that turn's ledger, because a placeholder means nothing outside the turn that issued it. No instruction line, budget, offer or disclosure class changes. One sentence (`typedNames.note`) joins the system message on a turn that carries a placeholder.

**Failure.** If the step cannot vouch for its output (the text is over the bound, the work passes the time ceiling, or a name it found is still in what it would send) the turn makes no model call. The last check cuts what is about to be sent into words again and looks for every name the turn knows, the capitalised words above included. The person gets a fixed plain reply, the later history carries a marker instead of the words, and the goal is not set from them. A tool result the step cannot vouch for is withheld like a failed source. The trace counts replacements per part and records the failure; it never holds a name.

**Declared gaps.** Each is pinned as it behaves today in `test/harness-typed-names.test.ts`:
- a name on neither list typed in lower case outside a person frame ("leave balance for thineswaran please"), or in fewer than five capitals ("ZAIM is on leave"), or as a sentence's first word with no person cue;
- a name that is also an ordinary word, typed in lower case or with no person cue ("low wei jie" keeps "low"; "Is June covering the front desk?");
- a name word that is an ordinary word and is not on the name list at all: it stays as typed while the rest of the name is replaced ("Tan Kok How" keeps "How");
- names not written in Latin letters;
- a short name that is also an ordinary word, found with a capital and typed again all in capitals ("MARK" after "Mark"): fewer than five capitals are read as an abbreviation, as in rule 4;
- a listed name of fewer than six letters typed in lower case with an accent ("zoë");
- a look-alike letter inside a lower-case name (the Cyrillic letter U+0430, or a Latin small capital, typed for an "a" of "aisyah"). With a capital the word is on neither list and rule 4 replaces it;
- two names joined into one word with nothing else to show a person: a soft hyphen between them is removed and leaves "AisyahRahman". Inside a sentence rule 4 replaces that word;
- a name written in circled or other enclosed letters. These are symbols to Unicode, and only letters and decimal digits are written plain;
- a listed name of fewer than six letters written in superscript or subscript letters, outside a person frame. Those letters are sent as typed; a word of six letters or more is still compared by its plain letters and replaced.

These still meet the identifier screen and the semantic-model disclosure. None is claimed as covered.

**The identifier screen reads both forms.** Either form can hide an identifier from the other. The send form closes a digit or letter up against one (an invisible character typed between an IC number and "2" is removed, a full-width digit typed after it is written plain), and the screen then reads one longer run and no identifier. The words as typed hide one that has an invisible character inside it or is typed in full-width digits. So the harness turn screens the person's words twice (`screened` in `core/harness/runner.ts`): as typed, then in the send form, and counts both. Between the two readings, a run of letters, digits and address characters that the send form brings against an identifier already taken is removed with it: more of them stand against the mark in the send form than stood there as typed. Without that, a number or address that an invisible character cuts in two would lose only the half that is an identifier by itself, and the other half would be sent as a piece (the first seven digits of an account number typed with a zero-width space after them), where the send form alone had withheld the whole. Accepted over-removal: a stray digit or a word joined to an identifier in that way goes with it too. What is typed against an identifier in plain letters stays, and words already in the send form are screened once, exactly as before. One limit remains and is pinned in the same test file: a run of digits that neither form shows as an identifier (an invisible character inside the number and another before one more digit) is not taken, as it was not before this slice.

**An email address typed in a full-width or Chinese input mode.** An input method in full-width mode types the at sign as U+FF20, and a Chinese or Japanese one types the full-stop key as the ideographic full stop (U+3002). An address typed that way was an identifier to the screen in neither form, so it reached the model. The send form now writes the full-width and the small at sign (U+FF20, U+FE6B) as the plain at sign, as it already wrote the full-width and small full stop (U+FF0E, U+FE52), which needed no change. The ideographic full stop and its half-width form (U+3002, U+FF61) end a sentence, so they are not rewritten in general. They are written as a full stop in one place only: where the first full stop of an address's domain belongs, that is after an at sign that has an address character before it and one label of letters, digits and hyphens, and before another label; a stop of either kind before each further label follows it ("aisyah@example" and "com" and "my" with that stop between them becomes one address). Chinese and Japanese sentences, a stop before Latin letters with no address, and a stop after a domain that already has its full stop are sent as typed, and tests hold each. Each at sign is read forward once, so the work stays linear in the text.

Still open, each pinned in the same test file:
- a mark that only looks like a full stop and that Unicode gives no full stop for (a middle dot): the address is no identifier to the screen;
- a character in the part before the at sign that the screen does not read as part of an address (an ideographic full stop, a full-width plus sign): the screen takes the address from there on, and what stands before that character is sent;
- an ideographic full stop after a domain that already has a full stop: it is read as the end of a sentence, so a last part of the domain typed after it is sent.

Accepted over-removal: when an address is typed with the ideographic full stop and the sentence ends with one too, a word typed straight after that stop with no space is read as one more part of the domain and is removed with the address.

**Accepted over-replacement.** A capitalised word on neither list that is not a person (a company name, an unusual leave type) is replaced too. Once a word that is also an ordinary word is found as a name, its capitalised form is replaced wherever it is not plainly the ordinary word as described above ("Hari ini" after "Hari Krishnan", "from May to June" after a person called May). A question word with a name after it stays one name where no bare verb follows, or where the turn already knows the two words as one name ("Will Tan be back?" after "Will Tan is my manager" sends one placeholder and no "Will"). A name with a digit written against it is replaced up to the digit, so a code that starts with a name the turn knows ("TAN001" after "Tan") carries the placeholder too. The reply restores each of these, and a tool that returns it shows the same placeholder.

**Lists.** The ordinary-word list and the name list are denylists in protected source, kept in that one module. A change to either, or to the rule, raises `typedNames.rule` and the spec version. `test/harness-spec-v32.test.ts` pins a sha256 of every word list beside rule 1, so a word cannot be added, removed or moved without a new rule number.

**Where it runs.** In the harness turn (`core/harness/runner.ts`) only. An independent review of this slice found no path in the harness turn that skips the step. The closed-grammar route in `core/assistant.ts`, which answers when the harness switch is off, is not changed by this slice and does not run the step. Its one provider call sends a closed catalogue of intent, module and field codes, ordinals and flags (`capturePrivateAssistantTask` in `lib/ai/provider-assistant-policy.ts`), not the person's words; `test/assistant-private-input.test.ts` and `test/provider-assistant-policy.test.ts` hold that. This addendum claims the typed-name gap closed for the harness turn and makes no claim for any other route.

**Provider-data contract.** The step changes the bytes of `teras_harness_turn_v1`. The source manifest and the owner approval are re-bound by the release coordinator, not here. Proposed wording for the contract's source sentence, not approved by this addendum: "after its pre-read gate, offer policy, semantic-model disclosure, identifier screen, typed-name placeholders, untrusted-data fence and model-side history".

## 12. Addendum (14 December 2026): type names by their own mark, and strict companies (AI-native S6b part B)

**Why.** The AI-native rebuild record (`docs/adr/2026-12-14-ai-native-rebuild.md`, "Data sent to a model", gaps 2 and 3) replaces the fixed word list that decided whether a leave, claim or pay item name reached the model, and adds a per-company setting that sends no names at all. Part A (migration 9500, `core/ai-sensitivity.ts`) stores both: an `ai_sensitive` mark on each type, true for every new type and backfilled from the word list for existing ones, and a strict flag per company, set only by a current group administrator. From harness spec v33 the disclosure step reads them. The word list (`SENSITIVE_LABEL`) is gone from the harness; a frozen copy stays only to mark the product's own seeded types (`core/ai-sensitive-names.ts`).

**One read per turn.** With the caller's tools, the turn reads its disclosure policy once (`core/harness/turn-disclosure.ts`): one tenant transaction holding at most two statements besides the session's own, whatever the number of types, companies or grants, and no Access lock. The first decides whether the turn is strict and whether any company of the tenant is (below). The second runs only when no company is strict, because otherwise no type name would be released. A tool result names a type by what the person sees, mostly without its id, so the second statement reads the tenant's catalogue by name: every leave type's code, name and localized names, every claim type's and claim item's name, every pay item's code, name and payslip label, archived types included, each with its mark (at most 20,000 names, `disclosurePolicy.maxTypeNames`). Each table is read once, by the tenant id as a bound value, on a plain `(tenant_id)` index: migration 9500 adds `leave_type_tenant_idx` and `claim_item_tenant_idx`, because those two tables had only partial indexes on unarchived rows and the read includes archived types; without them every turn scanned every tenant's types. A name shown by any type marked sensitive is never released, whatever its letter case or spacing.

**Which turns are strict.** A turn is strict when its chat's company is strict, or when the caller administers a strict company. "Administers" is the predicate that releases names under review M15: `app.is_admin_for`, an `hr_admin` or `super_admin` grant on the company, on one of its ancestors, or group-wide (`core/ai-sensitivity.ts` `readTurnStrictnessTx`, one statement). The statement does not call `app.is_admin_for` per strict company, which the read-cost ratchet of the access-primitive sweep (ADR 2026-12-14) refuses. It joins the strict companies with the session's administrator grants (`app.current_grants()`, read once) on that function's own condition, the ancestor step through `app.is_company_descendant` as the function itself takes it, and a test compares its answer with `app.is_admin_for` across every grant shape. Other grants release no name, so they widen nothing: `assignRoleTx` stores employee and manager grants with no company, and they must not make an employee's chat strict because some other company in the group is. Examples: an employee of a non-strict company is not strict; a company administrator who is also an employee keeps the names of the company they administer unless it, or a company under it, is strict; a grant on a parent company makes its chat strict when a subsidiary is strict, because M15 would release that subsidiary's names. A chat company id that is empty or not well formed is refused before any statement and counts as a failed read (see **Failure**), so the person is told the settings could not be checked, never that the setting is on. The launcher passes an empty id when the chat names no company.

**While any company is strict, no type name (follow-up review, 15 December 2026).** The same statement also returns whether any company of the tenant is strict, and while one is, no turn of the tenant releases a type name, strict or not. People's names keep the rule above. The reason is that a turn that is not strict still reads records of other companies than its chat's:
- `who_is_away` has no company filter, so a manager in a non-strict company sees a report employed by a strict one;
- a delegated approver's queue lists requests from any company;
- a person's own reads cover all their employments.

A type's name says the same about a person whichever company employs them, so it is withheld group-wide. A group that uses the setting therefore sees placeholders for type names in every company's chat; the person still reads the names in the reply. This is the privacy-first choice of the follow-up review. The narrower alternative, judging each record by its own company, would need every owner to return the company of each row it names. One statement still answers both questions: with 70 companies, 36 of them strict and none administered by the caller, every administrator grant is tried against all 36 (`test/harness-turn-disclosure-db.test.ts`, its `S6B_STRICT_READ` line).

**Type names.** A field the semantic model screens as a type name sends a value only when the turn's policy releases it, and then the field's class decides as before. Any other value, including a name the read did not return, leaves as a `{{T#}}` placeholder from the turn's ledger. One name has one placeholder for the whole turn, across tools and letter case, so the model can still count and group records by type. The person reads the name again in the reply, restored like any text placeholder. The screen covers every field that may carry a type name, which `test/harness-type-name-catalogue.test.ts` checks across the catalogue: a shared leave group's own name (`shared_leave_group.groups[].name`, from the follow-up review; no group has a mark, so it is sent only when it is also a released type's name), the balance and entitlement rows (`leave_balance.leaveType` and `sharedPoolName`, which is the pool's source leave type's name, `leave_entitlement.leaveType`, the module rows' `sharedPoolName` and pay item `code`; their `name`, which may be a pay item's name, is never sent, as a name field of an entity whose names M15 does not release), the explainers' lists of the caller's own types (`entitlement_explanation.leaveType` and `leaveTypes`, `claim_limit_explanation.claimTypes`), the setup co-pilot's blocker `subject` and the payroll loop settings' `exclusion`. The context tools with no entity that return type names are screened at listed paths (`CONTEXT_TYPE_NAME_PATHS` in `core/semantic-model/entities-setup.ts`): `company_setup` at `leaveTypes[].code` and `leaveTypes[].name`, and `setup_readiness` at `modules.leave.types[].name`. A field screened as a whole withholds whatever it holds that the marks do not release: a blocker `subject` that is a year or a stage key, and an `exclusion` that is a cause key (`cause:<kind>`) or "unknown pay item", leave as placeholders too, and the person reads them again in the reply. This over-withholds on purpose.

**Placeholders handed back.** When the model passes a type name's placeholder back in a tool call's arguments, the runner gives the tool's owner the name only in an input the tool declares as a type name (`DisclosureLedger.toolArguments`, `ToolBinding.typeNameInputs`). There are three such inputs:
- `explain_leave_entitlement.leave_type` and `explain_claim_limit.claim_type`, marked `typeName` in the semantic model and reached through `explain_why`'s topics;
- `suggest_action`'s `details.leaveType`, `details.claimType` and `details.claimItem`.

So `explain_why({topic:'leave_entitlement', leave_type:'{{T2}}'})` for a marked leave type finds the type. The owner runs as the caller, who already saw the name, and the model still sees only the placeholder, including in the owner's answer.

Anywhere else the placeholder stays as it is. Part B's first version resolved it in every argument, and the follow-up review found the leak this opened:
- `my_policy_handbook` returns only the paragraphs matching its topic's words, and `product_guidance` searches by its query;
- so `my_policy_handbook({topic:'{{T2}}'})` returned the paragraph naming a marked type, tied to `{{T2}}`, even on a strict turn.

Names in the person's own words go back in every argument, as in §11. A person's placeholder that a tool issued is never resolved.

**Strict.** A strict turn releases no type name, whatever its mark, and every field typed as a name leaves as a placeholder, a name in the caller's administered scope included (review M15 no longer applies on that turn). This keeps the promise of the setting's own text ("not people's names, and not the names of leave types, claim types or pay items"). Names in the person's own words already leave as placeholders (§11). Record details other than names follow their classes as before. One sentence (`disclosurePolicy.strictNote`) joins the system message.

**The person's notice.** The runner returns which notice the chat shows under the reply (`privacyNotice`, also in the trace and the stored trace): `strict` on a strict turn, `unavailable` when the privacy read failed (the turn was closed, so no names were sent, but the setting may be off), or none. It is returned only when a model call was made: a gate refusal, a sensitive-topic route, a turn whose typed names could not be screened, or one whose time ran out before its first call sends nothing and shows no notice. The chat renders it from a messages key (`aiCentre.conversation.privacy.strict` and `.unavailable`), translated in all six locales, as a note set apart from the reply. It is never text of the reply, so neither the person-side nor the model-side transcript holds it. The notice is read from the live turn's trace; a chat reopened later shows the stored reply without it.

**Failure.** Fail closed. A missing or malformed policy, a failed read, a chat company id that is empty or not well formed, or more names than a turn reads makes the turn strict and releases no type name, with the `unavailable` notice. A disclosure called without a policy gets the same closed one. The trace records whether the turn was strict, whether the read failed, how many names the marks release and which notice was shown; the stored trace keeps those four under its screening group, never a name.

**Declared gaps.**
- A context tool with no semantic entity is swept for identifiers only, apart from the paths listed for it. Only `company_setup` and `setup_readiness` return type names today; a new context tool that does must list its paths.
- A type name inside a free-text sentence of a tool result (an envelope note, an explanation sentence) is not a screened field. The typed-name step (§11) may still replace it.
- A type name the person typed is sent as typed, unless the typed-name step replaces it.
- A type name resolved for a declared type-name input reaches that tool's owner. If the owner echoed it into an unscreened field of its result, or chose unscreened text by it, the name would reach the model. In the declared owners' entities (`entitlement_explanation`, `claim_limit_explanation`, `suggested_action`), every field that names a type is screened, and none of them selects text by the input; a free-text sentence stays the gap above. The first version of this addendum said no owner echoed an input; that was untrue for owners that select text by an input, which is why resolution is now limited to declared inputs. A new type-name input must be declared and its owner checked.
- History from before a company turned strict, or before a mark changed, is sent as it was stored: names in the person's own words are replaced each turn, but a type name the model wrote in an earlier answer is not.
- A different spelling of a released name (a type renamed since the record was written) is withheld, because the read compares names, not ids.
- The notice is not shown again when a stored chat is reopened.
**Spec.** v33's `disclosurePolicy` was amended in place twice before any release, rule 2 being the follow-up review's (`tenantStrictTypeNames`, `typeNameArguments`). Its digest is pinned in `HARNESS_SPEC_DIGESTS[33]`.

**Unchanged.** No instruction line, gate pattern, budget, offer or disclosure class changes. The typed-name step and its rule are as in §11. The closed-grammar route in `core/assistant.ts` does not run this step; its one provider call sends a closed catalogue of codes, ordinals and flags (§11, "Where it runs"), and this addendum makes no claim for it.

**Provider-data contract.** The step changes the bytes of `teras_harness_turn_v1`. The release coordinator re-binds the source manifest and the owner approval; this addendum does not. Proposed wording for the contract's source sentence, not approved here: "after its pre-read gate, offer policy, semantic-model disclosure (a type's name only when no type marked sensitive shows it and no company of the tenant is strict; no person's name when the chat's company, or a company the caller administers, is strict), identifier screen, typed-name placeholders, untrusted-data fence and model-side history".

## 13. Addendum (15 December 2026): streamed replies (AI-native S5, spec v34)

**Why.** The AI-native rebuild record (`docs/adr/2026-12-14-ai-native-rebuild.md`, S5 addendum) shows the reply's
words while they arrive instead of after the whole turn. This addendum records what that changes in the harness and
its disclosure. Nothing changes in what is sent to the model.

**What streams.** Only the `reply` field of the `final_answer` call (§2.3). The runner releases it per call attempt
under the release rule (`core/harness/stream-release.ts`):
- whole sentences only, split as the overclaim check splits them;
- a trailing run with a digit, such as a placeholder, a figure or half a link, waits;
- the reply checks run over all of the text so far before each release;
- restoration is step 8's own: exact figures, withheld text, and the names of §11 and §12, against the same ledger.

A placeholder therefore never streams. The person sees the name the turn restored, as in the whole reply.

**Withdrawal.** The shown text is withdrawn (`retract`) when any of these happen:
- a check fails on the whole reply;
- the call ends in tool calls or is cut off;
- the accepted reply does not start with what was shown;
- the AI Centre is stopped.

A retry streams under the same rule. A fixed fallback or budget reply does not stream; it arrives on the card. The
trace records each withdrawal with its reason, and the stream's timing, under `budgets.timing`: names and numbers
only.

**The privacy notice (§12).** A streamed turn's `privacyNotice` is carried on the sealed card and rendered by
`ConversationReply` from its messages, as for a whole reply. It is never streamed text. The card is sealed with
AES-256-GCM under a key for its own domain, bound to the tenant and the login, and valid for ten minutes, so the
browser that carries it can read none of it. It holds only the renderer's inputs: never the trace, the model-side turn
or the continuation.

**The person leaving, or a stop.** The runner checks before every model step and tool call. Once the person has gone,
or a stop is seen, nothing further runs. The call in flight finishes for exact accounting. A turn the person left is
not stored in their chat and does not advance task memory, but its trace and accounting are kept.

**The stop read while words are sent (follow-up of 15 December 2026; owner decision, recommendation: accept).**
While a call's words are being sent, the wiring reads the stop again at most once a second. That read is one indexed
read of the tenant's stop row (`teras_mandate_control`: stopped and version), compared with the generation the turn
was admitted under. It takes no Access lock and reads no AI function. Every open stream of a tenant in one server
process shares one read per second (`core/teras-wiring/stop-signal.ts`). The shared read is keyed by the tenant alone
and runs under that tenant's own session, and a stream acts only on its own tenant's row. The load therefore stays at
about one read per tenant per second per process, whatever the number of open chats. A stop of the whole AI Centre,
or a stop and resume since the turn began, is still seen within about a second, and the shown words are withdrawn
while the call is still arriving.

The trade-off: one AI function switched off mid-answer is not seen by that read. The gateway's own check after each
model call stays the authority. It runs under the Access lock and reads the stop row and every function the turn has
used. Such a turn ends as `ai_control` when its call returns, and the shown words are withdrawn then instead of within
about a second. Until then the words of that one call stay on screen. Nothing further runs: the gateway refuses the
call's result before the runner sees it, and each tool checks its own function before it runs. The full check on
every stream cost four statements and the shared Access lock per open chat each second.

Tests: `test/teras-stop-signal.test.ts` covers the sharing, tenant isolation, the first window and a moved generation.
`test/teras-turn-stream.test.ts` covers concurrent streams of one tenant, a stop withdrawn within the interval and a
function switched off mid-answer, caught after the call.

**Unchanged.** Gate, offer, disclosure classes, typed names (§11), type marks and strict companies (§12), reply
checks, budgets and the closed-grammar route. A turn with no stream (the chat action, operator and evaluation paths)
runs exactly as before. The trace's timing is still recorded.

**Provider-data contract.** Streaming changes how the same answer comes back, not which fields are sent, how they
are transformed or why. The source closure of `teras_harness_turn_v1` moves (the runner, the spec, the wiring and
the gateway). The release coordinator re-binds it; this addendum does not.
