# Reward Desk Team Review company form, Approvals and Activity (boards 6cf6ad1c, efe64e48, f156ce40, 112d05a0)

Date: 30 November 2026. Status: built for the board item owners' approved plans (6cf6ad1c Team Review; the Approvals and
Activity parts of umbrella efe64e48; the Activity part of f156ce40; the Team Review part of 112d05a0), stage 2 of the
Reward Desk v42 rebuild. Source on branch `claude/rd42-team`, not installed. Builds on
[Reward Desk v42 presentation](2026-11-30-reward-desk-v42-presentation.md) and [Home](2026-11-30-reward-desk-home.md).

## Context

The annual review page (`/rewards/[unitId]`, the 37f82412 desk) already held the review's rules: the route Company CEO →
BU CEO → Group Rewards → CTRO → Executive Chairman, blocking flags that disable Submit and Approve, a 10-character return
reason, no own line, no salary reduction, EC direct reports for Group Rewards / CTRO / EC only and BU CEO direct reports
hidden from Company CEOs and PBPs. v42 changes the page itself (header, company tabs, Sections 1–3, a Flags panel, the
person card) and adds promotion rules (successor, business case only outside calibration), Group Rewards' return to the BU
CEO, CTRO overrides, an Approvals view and an Activity trail.

## Decisions

1. **One owner per rule, the look changes.** The review projection (`getRewardUnit` / `reviewProjectionTx`), the engine and
   `saveRewardEntry` / `decideRewardUnit` keep every figure and rule. The page (`app/rewards/[unitId]/team/*`) reuses the
   desk state (`ReviewDeskProvider`), its cells and panels; no figure is calculated on the page. Edits to `service.ts`,
   `engine.ts` and `model.ts` are marked `6cf6ad1c` and kept to the lines below.

2. **Successor (PRO-04).** `Recommendation.successorEmploymentId` (optional jsonb field; older entries and digests are
   unchanged). Required when the current grade is numeric and 16 or above (JG H and other non-numeric grades count as
   below 16); missing is a blocking flag PRO-04. The picker and the save check use one definer,
   `app.reward_successor_candidates`: active employments whose assignment at the review's snapshot date is in the
   review's business unit, other than the nominee; name, job title, grade and company only, never pay. Clearing the new
   grade clears the successor. Interim: the business unit comes from the assignment's `business_unit_id` (the legacy
   placement), not the organisation tags owner; the in-row picker is on the person card (the table shows the name).

3. **Business case (PRO-02) only outside talent calibration.** "Nominated in calibration" is the review's frozen calibrated
   result from Performance & Talent (`source.onehr.promotion`), so no new read is needed. A nominee may leave it empty.

4. **Return targets.** `transition(stage, roles, 'return', returnTo)`: Group Rewards, CTRO and EC may return to the BU CEO
   (`bg`) or the Company CEO (draft); the BU CEO returns to the Company CEO only. A return to the BU CEO keeps the submitted
   inputs pinned (`approved_digest`), so the BU CEO can change figures and approve again. Uploaded reviews keep the draft
   return only (their route guard owns the sequence). The 10-character reason stays in the service.

5. **CTRO overrides.** At the CTRO step the CTRO's seat may change figures (as the BU CEO at theirs); every change of a
   figure field (merit, promotion grade and %, special, multiplier, bonus, lump sum, withholding, successor) needs a reason
   of at least 10 characters and writes a `reward_decision` row (`action 'override'`, from and to `ctro`) plus its detail
   (field, before, after) in the new append-only `reward_decision_override` (migration 7950), through
   `app.reward_override_record`, which accepts only the caller's own override of the same transaction at the CTRO step.
   Override rows are ignored by the "different reviewer must sign" check. After the EC's final approval the pack is locked
   (`approved`), so no override is possible. Interim: v42 also lets the CTRO override while the pack is with the EC; the
   capability grid gives the CTRO figures only at their step, and the override switch per cycle is the Approval Matrix's
   (f156ce40, Budgets & limits lane).

6. **PIP / ER on the form (112d05a0).** Case decisions are Group Rewards' (`saveRewardEntry` case fields: Group Rewards
   only); the Company CEO and BU CEO see the outcome read-only, without the reason, and no PIP / ER lines in their Flags
   panel (an undecided case shows as one line without the person). The pre-cycle decision recording and its data-blocker
   gate are the Data Centre lane's; `reward_entry.facts` stays the owner.

7. **Company tabs.** The Home read (`rewardHome`, two set-based statements) lists the viewer's reviews of the same cycle
   year; whole-group viewers see the tabs of the open review's business unit. Blocking flags are computed at read time and
   not stored, so tabs show the headcount only; the open company shows its own red dot.

8. **People facts.** `app.reward_team_people(unit)` returns, in one statement, job title, department, location, cost centre,
   the two earlier years' calibrated ratings (reward_person_history) and the named successor for every entry the viewer may
   see (the review's entry rule, as `app.reward_person_history`).

9. **Approvals: held back until the engine figures are read in one pass (owner decision, 1 December 2026).** The v42
   Approvals table shows, on every company row, Salary increase (amount and % of pool), Bonus (amount and % of budget),
   Exceptions and Blocking, all sortable, and Approve is disabled while a row has blocking flags. Those are the engine's
   figures, worked out at read time and not stored.
   - The built page ran the review list's summary once per listed review. On the 71-company / 1,000-employment fixture
     (alpha-focused-checks run 46378445468) it measured 4 transactions: 34 statements for one review and 1,474 for 61.
     That is 10 + 24 per review, a per-review loop in a request, which docs/SCALE-AND-RELEASE-RULES.md forbids.
   - The options were put to the owner: drop the figure columns, cap them, keep a recorded budget as a temporary
     exception, or batch the engine inputs. The owner answered "Until C".
   - So stages 2–5 ship without the new Approvals page. `/rewards/approvals` keeps the existing board
     (`rewardApprovalsBoard`), unchanged and still listed in `unbudgeted-routes.json`, and the v42 menu links to it.
   - The v42 reader (`rewardApprovalsV42`), its page, strings, DB test and read budget are removed. They remain in commit
     f8dae27326 for reference.
   - Next release, C: read the engine inputs (`load`, capability and level reads, governance, uploads and `calculateUnit`'s
     reads) in one pass over all review ids, with the calculation in memory. It needs parity tests against the per-review
     path and a measured statement count that stays constant as reviews grow.
   - C also replaces the same per-review loop in All reviews (`listRewardReviewStatus`) and the existing board. The v42
     Approvals page with all its columns then ships on top of C.

10. **Activity.** `app.reward_activity_page` merges the existing owners only (no copy table): `reward_decision` with the
    override detail, the review owner's `reward-unit.recommendation-updated` events (figures edited; text fields named,
    values not shown) and `reward_config_change` (configuration and access). Group Rewards, CTRO and EC see the reviews they
    hold; PBP sees their companies; Payroll sees only approvals of packs approved for payroll; Company CEO and BU CEO
    seats give no Activity. Entries about the reader's own record and restricted (EC) records outside Group Rewards / CTRO
    / EC are never returned; configuration rows keep the change log's visibility. Each source is ordered and limited before
    the merge; pages are keyset (time, id), 50 newest first; the counts per kind read at most 1,001 entries and show "1,000+"
    when capped (a kind count is then a lower bound). `/admin/rewards/change-log` redirects to Activity with its filters;
    the change log's own audited Excel export stays and is linked from Activity.

## Not done here (reported to the integrator)

- Immutability triggers on `reward_decision` and `reward_config_change` (f156ce40): the test harness truncates every table
  between files, and a statement-level TRUNCATE guard would break it; the application role already has no UPDATE / DELETE
  path on either table (no policy). The new override table refuses UPDATE and DELETE for every role.
- Senior leadership plan "JG 21–23 plus named": membership stays the existing owner's rule (`isSeniorPlanMember`); combining
  grade and named membership is the Organisation & route lane's (ae15b9d4) list.
- Activity export to Excel for review decisions; the Approval Matrix's override switch; v42's "Send all".
- Menu wiring: Approvals and Activity entries and their access predicates are the integrator's.
