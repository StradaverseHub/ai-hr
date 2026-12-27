# Mid-Year group: access and gates

Ported from OneHR `app.py` at `cc994df2`. Standing rule (Chris, 7 Dec): "Yes, everything follows our setting in
OneHR". One section per slice; the core table (`CORE-ACCESS.md`, `core-permissions.ts`) is not changed here.

## Slice 1: the KPI check-in

Code: `midyear-permissions.ts` (who), `midyear-checkin-model.ts` (when and what), `kpi-unit-model.ts` (unit
normalising, `_kpi_unit_normalise`). Parity: `scripts/onehr-parity/slice_midyear_1.py`, `cases-midyear-1.json`,
`fixtures/midyear-1-cc994df2.json`; tests `test/onehr-midyear-1.test.ts`, `scripts/onehr-parity/tests/test_midyear_1.py`.

### Who may act

| Role | Ability | Scope | OneHR |
|---|---|---|---|
| employee | `performance.checkin.view` / `.edit` / `.submit` | self | `review_state` 32041, `_review_record_one` 66283, `_review_do_confirm` 67139: the subject is the signed-in user |
| line_manager | `performance.team_checkin.view` | reports | `leader_role_of` "lm" 43466 |
| bu_admin / bg_admin / super_admin | `performance.admin_checkin.view` | unit / business_group / tenant | admin person page in scope; BG and BU admins are view only |
| hod, bu_ceo, calibrator, bg_ceo, group_chief | none in this slice | | |

No admin role writes a person's check-in here. Group People's Reopen (`_reopen_submission`, super admin) and an
admin-filled result stay in OneHR's admin; the gates only respect their effect.

### When, in order

1. **Cycle half** (`cycle_row_is_mid_year` 43320, `cycle_row_is_early_year` 43338): half is read as an int; 0, "",
   None and "0" are the Early Year (half 0 is falsy, so it is never tested by truthiness); kind `early_year` wins.
2. **Window** (`window_state` 17074, `window_closed` 17089, cell `pm_results`, `WINDOW_CELLS` 16990,
   `_WINDOW_SUBJECT` 17022, `_parse_when` 18488, `_when_disp` 18520): not yet open or past the deadline refuses
   every write, so after the deadline it is read only. Passes that keep it open: a Reopen, a late pass, a KPI added
   after submit, the quick start; an undated window opens by date only when the cycle says so.
3. **Figure** (`_agent_figure` 66342): parsed, percent sign allowed only for a % line, finite only.
4. **Rating line** (`kpi_is_rating_line` 80899, `_rating_line_error` 80919): a whole number 1 to 5.
5. **Record one draft** (`_review_record_one` 66283): window, finite, the line is the person's own this cycle, not
   a BU-level line (Group People's), not locked by a submitted check-in (`pm_review_locked` 31669,
   `pm_locked_line_refusal` 31753) unless added after it (`pm_added_open_ids` 31736), editable
   (`_review_line_editable` 65465, `pm_result_entry_open` 40411, `pm_can_self_edit` 40434), then the rating check.
6. **Confirm** (`_review_do_confirm` 67139, `_review_submit_blockers` 66664): window; nothing to do when every
   line is BU-level; every own line keyed (`_review_unkeyed` 66655); the AE / OU supporting FILE
   (`_review_kpis_needing_file` 65389, `_review_hr_owned` 65364, `_review_kpi_attachment_ids` 65346); the
   overall remark; the unified submit; a submitted check-in is final; after a submit only added lines confirm
   (`_review_added_check` 67184, `_review_do_confirm_added` 67210).

The Total KPI score is never computed: a line's score label is an input from the scorer.

### Not ported (decisions)

The save-all route's own parse; the demo-account bypass in `_review_line_editable`; `window_closed`'s Early Year
pm_setting branch; the late-pass band pin; the admin Reopen writer (only its pass is an input); score computation;
the next_step and score fields of `_review_record_one`'s reply. `review_state` and the passes are shims driven by
the case's world data. Python vs JS whitespace and `isdigit` differences are kept out of the cases.

### Guards and how each is falsified

38 guard tags, every case tagged (`test_every_case_is_tagged`). `test_midyear_1.py` holds 39 recorded mutations
of OneHR's own code (one per guard, two for some); each must change at least one case carrying its tag
(`test_every_guard_is_falsified`). The vitest file flips each gate in the TS port and asserts the result changes.

| Area | Guards |
|---|---|
| window | open, not_open, closed, reopen_pass, late_pass, added_pass, quick_start, opens_by_date, parse, cell |
| half | mid, early_zero, early_kind |
| figure | parse, pct, finite |
| rating | range, whole, none, line |
| record | ok, window, finite, own, bu_level, locked, added, editable, rating |
| confirm | ok, window, bu_only, unkeyed, file, remark, unified, locked, added |

## Slice 2: the line manager's assessment, on behalf, the moderation chain

Code: `midyear-moderation-model.ts` (when and what), `midyear-permissions.ts` (who). Parity:
`scripts/onehr-parity/slice_midyear_2.py`, `cases-midyear-2.json` (120 cases), `fixtures/midyear-2-cc994df2.json`; tests
`test/onehr-midyear-2.test.ts`, `scripts/onehr-parity/tests/test_midyear_2.py` (74 OneHR mutants, each caught; 35 mutants of the TS port, each caught).

### Who may act

| Role | Ability | Scope | OneHR |
|---|---|---|---|
| line_manager | `performance.kpi_moderation.act` | reports | `_pm_moderate_commit` 99255; the default chain is the line manager (`_pm_default_moderators` 14533) |
| line_manager | `performance.kpi_behalf.act` | reports | `_pm_behalf_commit` 99528, ability `lm.behalf` (`_pm_behalf_ability` 14788) |
| line_manager | `performance.manager_remark.write` | reports | `_pm_manager_remark_write` 99699 |
| matrix manager named in a chain | the same, through the chain | that line | `mx.moderate` / `mx.behalf` (`_pm_mod_ability` 14775): the model checks the chain; no role row |
| every admin role, hod, bu_ceo, calibrator, bg_ceo, group_chief | none | | no admin writes a moderation; Reopen stays OneHR's admin tool |

The step is only ever the approver whose turn it is (`_pm_line_actionable_by` 58635); an approver sees only the lines
whose chain names them (`_pm_team_mine` 58500).

### When, in order

1. **Moderation** (`_pm_moderate_commit`): the `pm_approve` window; the Executive Chairman's rule then the seat's
   ability switch (`_pm_mod_off` 14782); the line exists; the person takes part (`_report_takes_part`); it is this
   approver's turn; the figure is a finite number ('' confirms as is, none takes the draft's); a 1-5 rating line takes a
   whole rating only (before and after the draft is read); the note is screened (`_store_text`, manager); on the journey
   paths the LINE MANAGER's overall remark is required once the moderation moves the overall band
   (`_pm_remark_missing` 99238; only the scorer's two bands come in, never a Total KPI score); then one step at
   seq = steps + 1 (UNIQUE: a clash is `MODERATE_CONFLICT`), the draft is cleared, the line locks once every step acted.
2. **Overall remark** (`_pm_manager_remark_write`): window, rule and ability, part; this approver is in a chain; not
   every line locked; not already done (`_pm_approver_done` 99691: final once their steps are all acted); over 300
   words refused, never trimmed; screened. One row per subject / cycle / approver; an existing row is updated even to
   empty, a new empty one is not written.
3. **On behalf** (`_pm_behalf_state` 99426, the one gate): a review open; takes part; not under the chair rule; not
   BU-only; lines with no submitted result, not locked, this approver next, BU-level KPIs left out; nothing if their
   check-in is submitted; the person's own part closed with no late pass held and no open reopen
   (`_behalf_part_closed`); the `pm_approve` window; the `lm.behalf` / `mx.behalf` switch. A draft saves as they type
   (`_pm_behalf_draft`); the confirm needs a figure for every line, whole ratings, and their remark, then writes each
   as an `adjust` step flagged `on_behalf` (never the person's result) and clears the drafts.
4. **Executive Chairman** (14469-14548): flag on, seated, Moderate tick off: his direct reports (himself aside) have no
   moderator (empty default chain), his delegate is refused (`PM_CHAIR_UNMOD_WHY`), population reads append
   `chairUnmodSql` so they never read as a problem.
5. Nobody sets their own band: `calibSelfMsg` (`_calib_self_msg` 17534).

Not ported (OneHR side effects after a write, owned by ai-hr's services): activity log, the rating record refresh,
Reopen / late-pass close, KPI Not relevant, the paste-mark recount, the moderation previews and band jump.

## Slice 3: the HOD's Department Review

Code: `midyear-hod-review-model.ts` (when and what), `midyear-permissions.ts` (who); the seat read is slice A's
(`core-seats.ts` `seatKinds`, fed in by `holdersFromSeats`). Parity: `scripts/onehr-parity/slice_midyear_3.py`,
`cases-midyear-3.json` (93 cases), `fixtures/midyear-3-cc994df2.json`; tests `test/onehr-midyear-3.test.ts`,
`scripts/onehr-parity/tests/test_midyear_3.py` (75 OneHR mutants, each caught; 53 mutants of the TS port, each caught).

### Who may act

| Role | Ability | Scope | OneHR |
|---|---|---|---|
| hod | `performance.dept_review.view` | department | `dash_dept_review` 32884, `hod_review_axes` 32831 |
| hod | `performance.dept_review.act` | department | `_pm_calib_apply` tier hod through `_dept_review_save_remark` 89787 |
| a BU CEO / BG CEO seat holder, a BU calibration group's or a Group Chief group's calibrator | none (normal review) | | `_hod_review_holders` 13287 / `hod_has_role` 13300: a calibrator is no HOD (Chris 2026-10-30); `_hod_review_skip_sql` leaves their whole department out |
| Grade H | only a CEO seat takes it away | | `gradeh_hod_has_role` 13307 (`core-seats.ts` `gradeHHodHasRole`); no Grade H reader in this slice |
| every admin role, line_manager, bu_ceo, calibrator, bg_ceo, group_chief | none | | Group People's Set (`gp_set`) is the super admin's OneHR admin tool; not ported |

Nobody reviews their own band (`calibSelfMsg`, slice 2). The Remarks box takes a person only from the HOD's own list
(`deptReviewPerson`: a crafted id is never one of theirs).

### When, in order

1. **Has a review** (`hodIdsWithReview`, `hodReviewAxes`): holds the HOD role; someone in the department in the
   calibration population; per part null when its module is off, the cycle has no period, or (performance) nobody holds a
   scorecard; else submitted = the HOD's own session (tier hod, scope = their id) locked. One pass over the population.
   `hodReviewSubmitted`: every part that applies. `hodReviewsOpen` names the unsubmitted departments of a unit for the BU
   CEO: information only, they never wait.
2. **Closed** (`hodReviewClosed`): the HOD's window (`pm_hod` / `pot_hod`), lifted only by THAT HOD's late pass (a page
   read with no HOD: any pass); Group People's Set skips the window. Then, pass or not, the locks above
   (`hodHigherLockInfo`): a BU CEO's or a calibrator's lock on any of the people's BU-level scopes, then the BG CEO on the
   Talent Box (`bgClosed`: a unit lock, an open Round 2, or the business group's BG session on that part), with when
   (`bgLockAt`, the earliest).
3. **The band and remark**: a change of band needs the HOD's remark (`hodRemarkNeeded`, `HOD_REMARK_MSG`); over 300 words
   refused, never trimmed (1,000 characters for a BU CEO or calibration group's calibrator: `calibRemarkOver`); "keep this
   remark" keeps the saved wording (`hodKeepSavedRemark`). The save goes through the one band writer with the band the
   page holds, else the band they sit at; none (UA by default only) asks for a band first (`deptReviewSaveRemark`).
4. **Saved once** (`hodSavedAlready`): the HOD's row for a person is final (Group People's own Set is not theirs), unless
   the HOD holds their own late pass for that session (`hodPassReedit`, `deptReviewReedit` while not submitted or closed).
5. **Submit**: blocked while anyone has no final result (`deptReviewUnassigned`, `deptReviewUnassignedMsg`: names five,
   "and N more"; potential says the default band). Order: no final result, still to review, decided
   (`deptReviewRank`). `deptReviewComplete` when every person is saved. After a submit the agent ASKS to go on to the
   other part, never moves on its own (`deptReviewAfterSubmit`).

Not ported (owned elsewhere): the band writers themselves (`_pm_calib_apply` / `_pot_calib_apply`, calibration),
`_dept_review_record` (the agent's fenced data: Ask OneHR / agent, slice 7), the window dates and late-pass rows
(callbacks: `windowClosed`, `latePass`), display names of units (`unitLabel`, `bgLabel`: the org-display port).

### Guards and how each is falsified

Each guard has a OneHR mutant in `test_midyear_3.py` that a tagged case catches, and a TS mutant of the same rule:
holders (cal, ceo), hasrole.none, withreview.falsy, skip; open (calib, locked, admin, axis, args); axes (module, scored,
locked, calib), submitted; closed (window, scope, skip, order); lock (buceo, bgnull, calibrator, cycle, bgceo, tbunit,
round, axis, at); remark (needed, tier, text), over (buceo, chars, words), keep (re, saved); saved (row, gp, pass, msg),
pass (tier, scope, cell); reedit (review, locked, closed, scope, stage); unassigned (self, super, pot, msg5, plural,
potwords), rank; complete (locked, closed, unassigned, rows, self); after (notlocked, live, otherlocked, otherclosed,
plural); person (stage, tier, int, mine); save (band, default, case, notmine, err, pot).

## Slice 4: 360 panels (rater cap, panel size, rater privacy)

Code: `midyear-panel-model.ts` (the rules and the five add paths), `midyear-permissions.ts` (who). Parity:
`scripts/onehr-parity/slice_midyear_4.py`, `cases-midyear-4.json` (67 cases), `fixtures/midyear-4-cc994df2.json`; tests
`test/onehr-midyear-4.test.ts` (parity plus the hand-cased route order), `scripts/onehr-parity/tests/test_midyear_4.py`
(71 OneHR mutants, each caught; 67 mutants of the TS port, each caught).

### Who may act

| Role | Ability | Scope | OneHR |
|---|---|---|---|
| bu_admin | `performance.panel.view` | unit | `admin_subject_detail` 119155: who is on the panel and whether they submitted |
| bg_admin | `performance.panel.view` | business_group | as above; BG and BU admins are view only on production |
| super_admin | `performance.panel.view`, `.edit`, `.rater_names`, `.rules` | tenant | `admin_panel` 123511; `is_super` names raters; 360 Feedback › Settings › Rules (`_parse_cap_form` 22012) |
| every other role | none | | |

A rater's NAME beside what they wrote, answered or scored is the super admin's alone (`ratersNamedFor`). Every other
admin reads "Rater N", N from `raterOrder` (`_rater_order` 159524: submitted, live, by submitted_at then id; drafts and
archived ratings take no number), the one numbering the record's 360 block (`rf360Remarks`), the per-principle comments
(`numberedComments`), the Results download's "Rater n remark" (`resultsRaterRemarks`) and the Responses download
(`numberResponses`, no relationship) share. The panel table keeps who and whether they submitted, never when, score or
answers (`maskedPanelRow`).

### The two settings (each with No maximum)

- **Panel size** (`defaultPanelSize` / `effectivePanelSize`): the cycle's own (`0` = No maximum) else the setting
  (`"none"` = No maximum), else 5 (`PANEL_TARGET`). A letter grade's (H, GM) panel is 1 (`targetPanelSize`).
- **Rater cap** (`defaultAssessorCap` / `effectiveAssessorCap`): the most people one person rates in the cycle, in any
  role; same precedence, default 4 (`build_assignments.ASSESSOR_CAP`). Not the bulk build's `peerCap`
  (`panel-build-model.ts`: peers only, default 10, counted within one build).
- Quirk kept from OneHR: a stored setting of `"0"` reads as 0, not No maximum (only a cycle's own 0 means none).

### The cap on every add path (`raterCapRefusal`, `_rater_cap_refusal` 123399; for every admin, the super admin too)

1. `rated360Sync` (`_rated_360_sync` 120117): rows taken out for a rated-out reason come back, each within its rater's
   cap read afresh; the rest are kept back and counted.
2. `applyLineManagerChange` (`_apply_line_manager_change` 123414): the person is still made line manager, but a rater
   the cap refuses is not put on the panel ("capped"); a pair already active adds no one.
3. `panelAddOne` (`admin_panel` "add", 123545-123625): a pair already active skips the cap; the line manager bypasses
   the panel size; then the panel size, then an archived pair is restored, else added.
4. `panelAddTicked` ("add_suggested", 123632-123695): up to the free slots; a ticked person at the cap is counted in
   `atCap`, never added.
5. `panelRestore` ("restore", 123742-123765): Grade H, then the panel size, then the cap.

The panel import (`importAssessmentPanels`, ai-hr's own) and the bulk build (`buildAssessmentPanels`) do not yet read
`effectiveAssessorCap`: wiring the cap and No maximum into the cycle policy (`model.ts` `panelTarget` is 1-20 today) is
an integration step, not done here.

### Guards and how each is falsified

Each guard has a OneHR mutant in `test_midyear_4.py` that a tagged case catches: panel (none, default, setting,
invalid, cycle, cycle0, config), cap (the same seven), letter; parse (absent, none, ok, range, int); load (archived,
cycle, anyrole, status, falsy); refusal (lt, msg, plural, none, load, who, nocycle); sync (out, back, reasons, cap,
cycle, guard); lm (created, cap, addsone, updated, conflict, remove, gradeh, panel); order (submitted, archived, cycle,
sort, tie); remarks (slots, trail, strip, drop); rf (named, order, more, count, numbered, blank, none, orphan). The TS port has
its own sweep (each mutant of `midyear-panel-model.ts` fails a vitest case), which also covers the hand-cased route
order and masking.

## Slice 5: competencies (self-assessment, manager rating)

Port of OneHR cc994df2 `tc_*` (app.py 23305-30000, 74059, 81200-81270), model `midyear-competency-model.ts`, oracle
`scripts/onehr-parity/slice_midyear_5.py` (132 cases), vitest `test/onehr-midyear-5.test.ts`.

### Who sees and does what (follows OneHR today)

| Ability | Role | Scope | What |
|---|---|---|---|
| `performance.competency.view` / `.edit` / `.submit` | employee | self | Own card; answer Yes / No with a remark; submit once. |
| `performance.team_competency.view` / `.act` | line_manager | reports | Report's card; moderate, approve, on behalf, overall remark. |

- No admin role holds a competency ability (as in OneHR: admins reopen, never edit).
- **BG CEOs do no competency self-assessment**: `bgCeoRoleModules` (core-participation) leaves `competency` out; no new rule.
- **The person's card never names the level** (`personCardItems`: no level, number or current / next marker); two levels
  of one competency show as two rows with the same title. **The manager's card reads Current level / Next level** with the
  level number (`managerCardItems`).
- A draft is private: the manager sees nothing until the person submits. On behalf (the person's window closed while
  pending): the manager sees the saved answers as a starting point, never the person's remark.
- Someone not taking part is refused on every manager write (`_report_part_refusal`).

### Gates
- 5 competencies a person, current and next level, ordered category (none last), current before next, seq, title.
- **The overall remark is always required** before submit (`tcRemarkGate`), except when nothing is assigned or only
  competencies added after submit are open.
- **Ceilings refuse, never trim**: 300 words for the person's overall remark and the manager's remark. (OneHR also cuts the
  stored self remark to 2,000 characters behind the 300-word refusal; kept for parity.)
- **`tc_added_open`**: after submit, only a newly added competency opens (`tcRowOpen`); submitting it closes just that row.
- Approve needs every competency to have a standing answer (the manager's, else the person's); a band move needs the
  manager's overall remark; on behalf needs every moderated answer and the remark.
- Every text store runs the refusal check (`hooks.refuses`); a stub note ("ok", "na", ...) is treated as empty.

### Guards and how each is falsified
`test_midyear_5.py` holds about 106 OneHR mutants, each caught by a tagged case. Two are equivalent and documented:
`tc_added_open`'s `if not cid` and the demo branch, which only an unknown status ("draft") reaches. The TS sweep ran 88
mutants of `midyear-competency-model.ts`. 86 fail a vitest case. The two equivalent survivors are noted in the code:
`tcRowOpen`'s null guard and `tcRemarkGate`'s empty-rows guard.

### Not ported (hooks or later slices)
Section-remark autosave routes, AI drafts, `_tc_reports_for`'s SQL (`reportIds` hook), `_tc_manager_remark_required` /
`_lm_potential_view` (`bandMove` hook), the overview pipeline, competency points settings (`points` hook).

## Slice 6: the email outbox

Port of OneHR cc994df2's outbox, waves, re-check, "something changed" email and templates (app.py 17853-18320,
167075-167965), plus the closed-admin rule from 8f104590 (production since 8 Dec 2026 11:12 MYT, an admin email fix). Model
`midyear-outbox-model.ts`, oracle `scripts/onehr-parity/slice_midyear_6.py` (162 cases), vitest `test/onehr-midyear-6.test.ts`.
No email is sent anywhere in this slice: every send, token and clock is a hook.

### Who sees and does what (follows OneHR today)

| Ability | Role | Scope | What |
|---|---|---|---|
| `performance.outbox.view` | super_admin | tenant | Email › Schedule and Sent: what is queued, sent, skipped or failed, and why. |
| `performance.email_settings.edit` | super_admin | tenant | Waves, the "something changed" switch, templates, each email's switch. |

- **Email is the super admin's, every page** (`@super_required` on every `/admin/email` route): no BG, BU or custom
  admin role reads or writes it.
- Nobody sends by hand: a writer queues (`outboxAdd`) and the sender (`outboxDrain`) works each row out again just before
  it goes. A person's email names only their own changes; no other person is in it.
- **A closed admin gets no task emails**: `adminNotifyAddresses` returns nothing for an account with `left_at`, and
  `adminTaskEmail` refuses again (defence in depth). The baseline cc994df2 lacks this; the fixture runs both commits and
  the port follows production.

### Rules
- **Waves**: default 200 people every 30 minutes (`EMAIL_WAVE_DEFAULT`); a stored size outside 25-2,000 or gap outside
  5-240 reads as the default. Row i of a mass email goes at start + (i // size) x gap; waves off = all due now.
- **The re-check** (`outboxReminderRecheck`): the opt-out fails CLOSED (unreadable = not sent, logged). Everyone's
  reminder is written again from what waits now, with the template of the day it was queued; nothing left = cancelled
  and logged as skipped. A signed CSF copy ignores the opt-out but is dropped once a Reopen retired it. Leader progress,
  ready notes, Grade H notes and "open early" follow their opt-outs. Own, Grade H reminder, CSF pending, 2027 flow and
  late-pass emails go to their own checks (hooks, ported in their slices).
- **The sender** (`outboxDrain`): due rows only, oldest first, each claimed first; a re-check that fails sends the row as
  it was queued; a failed send is tried once more on a fresh token before the row is marked failed (error kept, 300
  characters).
- **"Something changed"** (`redoCollect` → `redoFlush`): a KPI line or competency added that makes the person do
  something (started, taking part, not a BU-level KPI, no result yet; a swap always) emails them once, naming every
  change; in waves when more than one person. Not for an admin, a leaver, no address, or with the switch off. The admin
  can untick "Email them" (`redoWithhold`, logged). Just before it goes it is dropped when nothing it names still waits
  or the switch was turned off.
- **Templates**: `emailTplWords` picks the template whose dates cover the day, else the usual one, else the older
  settings; `tplWordsFrom` refuses an empty required field, text over its ceiling (never trimmed) and an unknown
  placeholder. `EMAIL_TPL_KINDS` (38 emails) matches the source's literals.

### Guards and how each is falsified
`test_midyear_6.py` holds about 120 OneHR mutants (both commits for the admin rule), each caught by a tagged case. Two
are equivalent and documented: `_admin_task_email`'s `who["left_at"]` and `not who` checks, made redundant by the JOIN
in `admin_notify_addresses`; both stay in the TS as defence in depth. The TS sweep ran 107 mutants of `midyear-outbox-model.ts`; the
first run left 15 alive. Seven were real gaps: six oracle cases were added (a cc-only rewrite, a score on another person's
assessment, a NULL assessment status, withholding for an admin, two overlapping dated templates, placeholder order), plus a
hand-cased attachment test. All seven are now killed. The rest: one redundant line was removed (`waveSetting`'s NaN check),
one mutant was a no-op, and six are equivalent and commented in the code: `outboxNextWait`'s max(); `redoFacts`' `need`,
users-table filter and active-cycle read; and the flush's admin / leaver / switch skips, which `redoNotice` repeats.

### Not ported (hooks or later slices)
The other kinds' own checks and template defaults (own, Grade H, CSF, 2027 flow, late pass, leader progress, release),
`reminder_items_with_staff` / `reminder_mail` / `reminder_lm_cc` (hooks), attachments' files, the background sender's
sleep and heartbeat, the Graph mailer itself, and the admin pages' HTML.

# 7a Ask OneHR: access notes
- Ask OneHR follows the OneHR setting (Chris 7 Dec: "everything follows our setting in OneHR"). No new abilities; midyear-permissions.ts untouched.
- Admins get 404 on /ask (app.py 39690); everyone else asks as themselves. Guide only: nothing is written, the model never submits.
- Hooks the host must supply: intent answers, the model call, facts (no result in them), rate-limit count, KB stopwords, log writer.

# 7b access notes (for the orchestrator)
Standing rule (Chris, 7 Dec): everything follows our setting in OneHR. Slice 7b adds NO new abilities and does not touch
midyear-permissions.ts or MIDYEAR-ACCESS.md.
- Help quick answers (midyear-help-model.ts): fixed words for the signed-in person; no model. The caller gathers HelpFacts
  (one batched read per fact). Admin/super/chair/BG CEO shape the lists via HelpUser exactly as help_answers does. No
  write path. Past talent status never appears; no Total KPI score.
- Tour stops (midyear-tour-model.ts): pure filter over what the page draws; every signed-in user; no data read.
- Suggested block for MIDYEAR-ACCESS.md: "Help and the tour: every signed-in person, own view only; read-only, fixed words."
- NOT ported: journey intro / start picker / journey agent system prompt (app.py 78337-79000). No access impact yet.

# Slice 7c access notes
No new ability. The intro steps and start picker are the signed-in person's own journey chat: they read only the caller's
own transcript and facts (OneHR app.py _journey_intro_* at cc994df2). Follows OneHR's setting; no role gate beyond sign-in.
Past talent status never shown; the model never submits; the Total KPI score is never computed.
Suggested MIDYEAR-ACCESS.md line: "Journey intro and start picker: own chat only, no ability row."

## Slice 7d, journey agent system prompt (words only)
- No new ability and no new route: the prompt is text the existing journey chat already sends; access follows OneHR's setting.
- Which paragraphs a person gets is decided by facts the caller passes in (their stage, seats, Grade H audiences, leader views);
  the port decides nothing about who may see a stage.
- The prompt carries five facts about the person (name, current role, grade, department, business group). It never carries a past
  talent status, a band or a Total KPI score; tests prove an injected extra field never appears.
- AGENT_SCOPE_GUARD is in every variant; the list-reply rule is in none.

## Slice 8: KPI targets import


KPI targets import (File, Quality, Changes, Apply): super admin only, as in OneHR (`_imp_answers` defaults to `is_super`;
no spec here sets `answers`). A BG or BU admin and a system admin without super have no right. Decisions in step 3 are
the super admin's; a database backup is taken first and Apply is refused if it fails.

Ability rows (applied as two: `performance.kpi_import.view` for steps 1-3 read only, `performance.kpi_import.act` for stage, Quality acknowledgement, decisions and Apply; super_admin, tenant):
Write routes to classify (ADMIN_ACCESS_MAP equivalent): stage, quality_ok, decide, apply: super only; unclassified = super.

## Slice 9: the leader agents' system prompts (words only)
No new route, tool, ability, role or `UROLE_MODULES` row: the prompts are pure functions of typed facts and read no database.
- `midyear-team-prompt.ts`: the line manager / leader team chat (`_journey_team_agent_system` app.py 86747,
  `_journey_team_stage_task` 86352, `_journey_team_next_stage`, `_team_all_done`, and `_journey_team_profiles`' projection 86561).
  One prompt serves the line manager, HOD, BU CEO, BG CEO and Group Chief views; the caller passes the view and tier.
- `midyear-leader-prompt.ts`: HOD Department Review (`_dept_review_system` 102879), the calibration assistant
  (`_pm_calib_assist_system` 103017), Grade H (`_gh_agent_system` 196292) and their pure helpers.
- Who is in a roster or profile list is the caller's ONE batched, already-scoped read (OneHR: the review's people, plus a
  line manager's direct reports only on `TEAM_DIRECT_STAGES`; a BU CEO sees their unit only). The prompt only words it.
- Privacy by construction: no input type has a past-talent-status or Total-KPI-score field; rows (reports, profiles,
  rosters) are copied by named field, and a test injects a stray field on every row and shows it never reaches the prompt.
  The BU / BG CEO's `past_talent` tool line is words only, as `test_past_talent` allows. 360 rater data is never an input.
- The model never submits, locks or moves a band unasked: lock / approve stay "only on an explicit ask", as OneHR.
- `AGENT_SCOPE_GUARD` and `LIST_REPLY_RULE` end every chat prompt; the journey variants of the leader prompts omit them, as OneHR.
- The KPI targets template now reads OneHR's 18 columns (Focus third) from one list, `midyear-kpi-import-columns.ts`.

## Slice 13a part 2: KPI targets import, classify step (TypeScript port)
No new route, ability or role: classify is the read-only half of step 2 of slice 8's import, so the rights stay slice 8's
(super admin only). The model never writes; every database read or write is a typed hook the caller supplies.
- `midyear-kpi-import-classify.ts` ports OneHR's classify (`_kti_classify` and its helpers) as pure functions of typed
  hooks: `ktiIn` (chunks of 500), `ktiClassify`, `ktiCtx`, `ktiUnits`, `ktiInfo`, `ktiRowOptions`, `ktiBuMatches`,
  `cpCmp` (code-point sort), `kpiLineBase`, `buRoot`. It uses OneHR's `kpiKey` order and the real `kpiUnitNormalise`.
  Writer hooks are recorded in `calls`; the classify step writes nothing itself.
- Parity: `test/onehr-midyear-13a.test.ts` replays the 192 Python-oracle cases (fixture `cc994df2`) plus 6 extra cases
  made by perturbing base cases (`gen_cases_midyear_13a_extra.py`; the same Python oracle answers them) and a KeyError
  unit test: 201 tests.
- Mutants: 84 hand-written TS mutants. 76 killed (69 by the 192 cases, 6 more by the extras, 1 by the KeyError test);
  8 EQUIVALENT (2, 9, 26, 27, 30, 31, 45, 81; #9 and #30 because `pm_kpi_targets.weightage` is NOT NULL, so a null weight
  cannot exist), proofs in the commit message. Carried over from the Python round, still equivalent: blank-company
  filters, cross-company ORDER BY, empty qualifier, alias_of-or, s0, term dedup. #19 was a no-op (a == b), skipped.

## Slice 13b part 2: KPI targets import, quality step (TypeScript port)

- No new route, ability or role. The quality step only reads and builds the "fix / look at" lists the import's Changes
  screen shows; the import stays super admin only, as slice 8 set it.
- `packs/performance/onehr/midyear-kpi-import-quality.ts`: `ktiQuality(chk, cls, hooks)` is OneHR's `_kti_quality`
  (cc994df2, app.py 48059): fix groups by refusal kind, the five look groups in `KTI_LOOK` order (weights not 100%,
  linked IDs, people not taking part, units written another way, KPIs not in the library), the clean-row count and the
  fingerprint (`impFp`). It reuses the model's `KTI_LOOK`, `kpiKey`, `impFp`, `fmtG` and `pyRound2`, and 13a's `cpCmp`.
- Two typed hooks, one call each, nothing else read: `libraryRows` (pm_kpi_library, all rows; the port keeps `active = 1`
  so a NULL or 0 row is not a library KPI) and `aliasRows` (pm_kpi_aliases).
- Python behaviours kept: round-half-even on the weight total (100.125 prints 100.12), `%g` printing, fix kinds sorted
  by code point, Python whitespace folding in the library key, insertion order of every group, and a plain left-to-right
  sum (production runs Python 3.11; the oracle's 3.15 `sum` is compensated, and no case differs).
- One edit outside the new file: the model's `fmtG` now rounds an exact `%g` tie half to even as Python does
  (`'%g' % 123456.5` is `123456`; JS gave `123457`). No earlier case reached a tie.
- Parity: `test/onehr-midyear-13b.test.ts` replays all 87 oracle cases (12 `direct: true`: shapes the real tables never
  produce), plus 16 `fmtG` values printed by CPython and a numeric row-sort check.
- Mutants: `scripts/onehr-parity/mutants_midyear_13b.py`, 91 named TS mutants, each killed by its named case; 7
  EQUIVALENT with written proofs in that file (not run).

## Slice 13c-i: KPI targets import, apply step (TypeScript port)

- No new route, ability or role. The apply step is what the import's last step runs once the super admin has confirmed;
  the import stays super admin only, as slice 8 set it.
- `packs/performance/onehr/midyear-kpi-import-apply.ts`: `ktiApply` is OneHR's `_kti_apply` (cc994df2) with its own helpers
  (`ktiMakeSetup`, `ktiBuJoin`, `ktiBuGuest`, `buTouch`, `buKpiGuests`, `buKpiCovers`, `buAddCycleRefusal`, `jaEid`,
  `redoCollect`, `pmSetModerator`). It reuses 13a's and 13b's helpers and the model's `ktiChoice` / `ktiNewPlan`.
- Everything is written in ONE transaction that the caller commits or rolls back. The writers of slice 13c-ii (`_bu_kpi_save_one`,
  `_bu_kpi_apply`, `_bu_fill_carry`, `_bu_kpi_add_guest`, `_bu_follow_flush`, the person and cycle refusals, the redo bucket)
  are typed hooks (`ApplyHooks`) here. After any raise the redo bucket is emptied.
- Parity: `test/onehr-midyear-13c.test.ts` replays all 138 oracle cases (32 `direct: true`) including the plan, plus 7 own checks
  of helper edges no case reaches through `ktiApply`.
- Mutants: `scripts/onehr-parity/mutants_midyear_13c.py`, 100 named TS mutants, each killed by its named case or own check;
  1 EQUIVALENT with its proof in that file (a missing decision key reads undefined instead of null, and `ktiChoice` finds no
  option for either).

## Slice 13c-ii-a: the BU KPI writers (TypeScript port)

- No new route, ability or role. These are the writers the BU KPI page and the KPI targets import already call; who may use
  them stays as slices 8 and 13c-i set it (the BU KPI page's own gate, the import super admin only).
- `packs/performance/onehr/midyear-bu-kpi-writers.ts`: `cycleFlow27`, `buCols`, `buBandOf`, `buAddWeight`, `buKpiPool`,
  `buKpiWeight`, `buFollowFlush` (batch of 300), `buApplyTrail`, `withSuperRemark`, `leaderLog`, `buKpiUnitRow`,
  `buKpiSaveOne` and `buKpiAddGuest`, ported from OneHR `app.py` at cc994df2. The rest of slice 13c-ii (apply, fill-carry and
  the page routes) stays as typed hooks (`BuHooks`) until 13c-ii-b.
- Small fixes in the shared 13c-i files, found by the oracle: `buTouch` reads Python truthiness, `buKpiGuests` skips a
  non-string guest block, `pyFloatParse` takes Python's whitespace and digit forms and is now the one float grammar (`source-rules` `pyFloat` and `ktiNum` use it); `pyStrip` lives in `midyear-py-text`.
- Parity: `test/onehr-midyear-13c2.test.ts` replays all 421 oracle cases plus own checks. The writers open their own transaction when the caller has none (`ApplyDb.begin` / `inTransaction`), so a Grade H refusal rolls back.
- Mutants: `scripts/onehr-parity/mutants_midyear_13c2.py`: 244 killed by their named case, 22 EQUIVALENT claims with a written proof (19 plus 3 "closure only", which hold only because the one caller passes such inputs); not run.

## Slice 13c-ii-b: the BU KPI apply (TypeScript port)

- No new route, ability or role. These are the writers behind the BU KPI page's Save and the KPI targets import; who may use
  them stays as slices 8, 13c-i and 13c-ii-a set it (the BU KPI page's own gate; the import super admin only). Nothing here
  is reachable on its own.
- `packs/performance/onehr/midyear-bu-kpi-apply.ts`: `buKpiApply` (`_bu_kpi_apply`) and `buFillCarry`, with `buLineLocked`,
  `buLineUnitFill`, `buLineRelease`, `buKpiBackToModeration`, `buKpiNotice`, `adminKpiInsert`, `pmKpiModerator` (with the Chairman's
  two tests), `buMeaning`, `buNum`, `setupReleasedMany` (batches of 400), `confirmationSetAsideIds` (900), `reopenPmSeed`,
  `pmNrUnlock`, `kpiNotePerson`, `mchatScope`, `eidResolve` / `eidResolveMany`, from OneHR `app.py` at cc994df2. It reuses 13c-i's
  and 13c-ii-a's `dbRun`, `buTouch`, `buKpiCovers`, `redoCollect`, `pmSetModerator`, `buCols`, `buKpiWeight`, `leaderLog`.
- Who is told what (kept as OneHR has it): the person whose line took a new target gets one in-app note in their own AI+
  check-in, with no email; a moderator gets a note in their Team review only for a moderation that was lifted, and a moderator
  told twice is told once, in id order. A line that has a result, an approval or a check-in is locked and held unless the caller
  allows locked lines; only a line HR filled for the unit and nobody moderated is replaced in place. A released person (the
  result release for their part) is counted and skipped. The Executive Chairman's direct reports have no KPI moderator while his
  Moderate tick is off; the Chairman himself is never one of them.
- Typed hooks, NOT the real rule here (`BuApplyHooks`): the Chairman's state (`chairOn` / `chairState`), the redo bucket and its
  withhold rule (`redoBucket` / `redoWithhold`: the real one also checks the email switch, admins, leavers and writes a
  "skipped" row), the rating-record refresh and the pre-run event. `mchatScope` raises `Unsupported` for the leader-tier stages
  (`calibration`, `calibration_pot`, `talent_box`, `group_calib`, `bu_tbox`): their request context is a later slice; the BU stages
  (`pm_review`, `account`) return none.
- Every write goes through `dbRun`: a transaction opens when the caller has none, and the caller commits or rolls back (a raise
  leaves nothing behind).
- Parity: `test/onehr-midyear-13c2b.test.ts` replays all 253 oracle cases (14 `direct: true`) against the fixture OneHR's own
  Python produced, plus 6 own checks (the float tags; the leader-tier scopes raise; the bound apply passes `only`; the wiring; an explicit `null` insert option is falsy like Python None; `eidResolve` of a truthy non-string raises). The oracle also has direct
  calls of `_reopen_pm_seed` with an approver and `lines_only`, and of `_eid_resolve_many`, which the BU stages never reach.
- Mutants: `scripts/onehr-parity/mutants_midyear_13c2b.py`, 147 named TS mutants, each killed by its named case (0 bad), and 5
  EQUIVALENT, each stored as exact old/new text with its proof and run green (`pm_kpi_results.kpi_target_id` and `users.employee_id` are UNIQUE; an ID that
  already resolved is dropped by the linked read's own guard; the 900 batch size is invisible below 32766 variables; an empty
  pool changes nothing after the early return).

## Slice 13d: the KPI targets import's views (TypeScript port)

- `midyear-kpi-import-view.ts`: `ktiLoad` (`_kti_load`, 48114) and `ktiView` (`_kti_view`, 48269) only, from OneHR `app.py` at cc994df2. The helpers
  they call are slice 8's (`ktiChangesFp`, `ktiChoice`, `ktiChoiceLabel`, `ktiNewPlan`, `ktiUndecided`, `ktiRouting`, `ktiAfter`, `ktiTargetSig`,
  `ktiSigId` in `midyear-kpi-import-model.ts`), imported and never copied. The 2027 path (`_kti27_*`) is a later slice.
- Nothing is read or written here: the kept upload and the three upstream owners (13a classify and matches, 13b check and quality) are typed
  hooks (`LoadHooks`) and the caller hands the SAME objects along. Access is the import's own: super admin only, as slice 8 set it.
- Parity: `test/onehr-midyear-13d.test.ts` replays all 158 oracle cases (14 `direct: true`) of every kind (view, load, fp, label, choice, plan,
  undecided, routing, after) with the fixture's hook calls, floats kept as `PyFloat` where a fingerprint hashes them. 5 direct cases are DOCUMENTED
  slice-8 differences (Python raises, the TS returns a value; no real caller builds those inputs; slice 8 is not edited): `label-unknown-kind`,
  `label-own-unit-missing`, `choice-option-no-disabled`, `routing-bad-route`, `after-weight-none-file`. The 2 `ktiView` crash cases throw `KeyError`.
- Mutants: `scripts/onehr-parity/sweep_midyear_13d.py`, 193 named TS mutants each killed by its named case (85 on the new file, 108 on slice 8's
  helpers), plus 6 EQUIVALENT with the exact before/after text and a proof (`after-lines-weights`, `after-tolerance-ge`, `after-tolerance-exact`,
  `view-step-list`, and two that hold only in TS: `plan-kind`, `after-weight-none`). 4 are killed only by direct cases (`after-new-branch`,
  `after-own-branch`, `view-row-of`, `view-same-target-none`).
- Known gap: slice 8's plan sort compares UTF-16 units and `toLowerCase`; Python compares code points, so an astral unit name sorts differently
  in `ktiNewPlan` (the view's own group sort is code-point exact). No case reaches it; fix belongs to a slice 8 change.
