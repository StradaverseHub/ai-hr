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
