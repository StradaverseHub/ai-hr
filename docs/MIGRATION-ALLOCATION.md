# One replacement public holiday rule for every company (board 274894d1, revision 1), 31 December 2026

Reserve `11180_replacement_holiday_organisation_rule`, journal index `14580`, timestamp `1795495011180`, SQL SHA-256
`c44310fb58fc2f144263c8266ebe9fc35da5e34a671d362f31c0216c4eafd67a`. PROVISIONAL: allocated by the release
coordinator on 31 December 2026. Follows `11170_leave_type_proration_rule` (index `14570`). A lower number arriving after a higher one
is applied would be silently skipped, so nothing below 11180 may be installed after it. It needs `0547`, `0559`, `0602`, `7250` and `7760`, and none of its
neighbours. Admission must recheck both installations' watermarks, ordered applied hashes and every competing reservation. Applies as
the restricted owner.

`replacement_holiday_policy.company_id` may be empty: that version is the organisation's rule. `follows_organisation` marks the version
with which a company gives its own rule up. `replacement_holiday_queue` gets `reconciled_at` and `individual`. Two policies are added
(an administrator reads the organisation's versions; the table owner reads the cases of the tenant first), two trigger functions are
replaced (`app.validate_replacement_holiday`, `app.enqueue_replacement_holidays`, both behind a check of their installed source), and
five read-only functions and one `bulk_job_kind` row are new. `replacement_holiday_revision` gets its first index beside its key, on the
case and the time, through `online_migration.index_or_defer` (2103). No row is written or changed: no rule is saved, nobody is queued and
nothing is assigned. The new CHECK is added NOT VALID, then validated; the two new queue columns have constant defaults. The previous
build asks for the versions of named companies, so it does not see the organisation's and keeps every date that was assigned.
`lock_timeout` is 5 seconds. Policy evidence: `test/replacement-holiday-rule-11180-timing.test.ts`; populated-table evidence:
`test/replacement-holiday-rule-11180-upgrade.test.ts`. This record carries no deployment authority.

# Who gets only a part of the year's leave (board 80f9d462, revision 5), 31 December 2026

Reserve `11170_leave_type_proration_rule`, journal index `14570`, timestamp `1795495011170`, SQL SHA-256
`3c1e0a7a142a48fcfc2f6a1cfaae037ee6520ccc20a25ef5e293182127794980`. PROVISIONAL: given by the release coordinator
on 31 December 2026, in this order: `11160` (boards 470dbc9d and fed8129b), `11170` (this one), `11180` (board 274894d1). Nothing below
`11170` may be installed after it: a lower number arriving after a higher one is applied would be silently skipped. It needs `10030` (the leave category rule) and
`5079` (the capture function of the movement undo). Admission must recheck both installations' watermarks, ordered applied hashes and
every competing reservation. Applies as the restricted owner.

One append-only table, `leave_type_proration_rule`: for each leave type, from which day which Leave Cycle and which of the ticks New
Joiners and Resignees count, and whether its days are a legal minimum that everybody gets in full. Tenant-safe keys, row security on
and not forced, the tenant reads, an administrator adds, no update and no delete. One row for each existing leave type, from the DAY
AFTER the migration, with both ticks on (owner decision D2). Two triggers on `leave_type` write a row for a new type and for a change
of the Leave Cycle. `employment.end_recorded_at` (null on every existing row, no default) with two triggers: when a last day was last
recorded, changed or taken back. The capture triggers of `5079` also stand on `leave_ledger` and `leave_entitlement_recalc_audit`, behind
the same WHEN. No ledger row is read or written, so nobody's balance changes on release day. The previous build ignores the table and the
column, and its triggers go on writing both. `lock_timeout` is 5 seconds. Read rule evidence: `test/leave-proration-11170-timing.test.ts`;
populated-table evidence, from the level before and in one run from `10430`: `test/leave-proration-11170-upgrade.test.ts`. No row of an
existing table is written, so no `DISCARD PLANS` is needed; no function runs as its definer. Decision: `docs/adr/2026-12-31-leave-proration-ticks.md`. This
record carries no deployment authority.

# Generate Entitlement for the employees in the entitlement tables (board 470dbc9d, revision 2), 31 December 2026

Reserve `11160_leave_generation_tables_run`, journal index `14560`, timestamp `1795495011160`, SQL SHA-256
`f4d93deedb2ec6456db1c473dbf2586005d81d1b942a9e903e1dcf7ab5e75bec`. PROVISIONAL: allocated by the release
coordinator on 31 December 2026. Follows `11150_entitlement_selection_exclusions` (index `14550`). A lower number arriving after a
higher one is applied would be silently skipped, so nothing below 11160 may be installed after it. It needs
`11070_leave_generation_execution_records` and none of its neighbours. Admission must recheck both installations' watermarks, ordered
applied hashes and every competing reservation. Applies as the restricted owner.

Additive. `leave_generation_run.target_mode` also takes `tables` (its CHECK, `leave_generation_run_mode_check`, is replaced), and
`leave_generation_run_item` gets one nullable column, `reason_detail jsonb`, whose CHECK takes an object only and is added NOT VALID,
then validated. No row is written or changed; no policy, grant, function, trigger or index changes. The previous build does not name
the column, and reads a run made for the tables as one made by filters. `lock_timeout` is 5 seconds. Populated-table evidence:
`test/leave-generation-11160-upgrade.test.ts`. This record carries no deployment authority.

# Performance: development plans and career answers, 30 December 2026

Reserve ten migrations. PROVISIONAL: for the release coordinator to confirm. They follow `12270_onehr_supporting_file_rules` in this order.

| Tag | Index | Timestamp | SQL SHA-256 |
|---|---|---|---|
| `12280_onehr_plan_privacy` | `15680` | `1795495012280` | `ac1a17efda15579d040be5a01a4229a2697e7374f47b4d7338b95625fb7f6d4f` |
| `12290_onehr_career_plan_year` | `15690` | `1795495012290` | `5dff9e75a008baf40422aa77a3791f7635a024cde19b2555621fbf3598e3bb23` |
| `12300_onehr_plan_event_privacy` | `15700` | `1795495012300` | `9a7e948f11d65caaaf939ec092cef6b4cc76e00cb869bd146dfcd64e8a6b23b7` |
| `12310_onehr_plan_reminder_status` | `15710` | `1795495012310` | `1cc3d92791fe6b476c26b987863e3462e9a356356301d05492e3eb32c0f248da` |
| `12320_onehr_plan_admin_reading` | `15720` | `1795495012320` | `eaa308fcc9555c5165add5953cf6931cc32f48f7f1b9371b20561201f683da1c` |
| `12330_onehr_evidence_event_read` | `15730` | `1795495012330` | `d8fa42575c02aa0c9b28d9e631ab89a430d7b747644cbcff8a0f46040514a697` |
| `12340_onehr_review_task_facts` | `15740` | `1795495012340` | `03882aa1c17b1dc7cfef237b9f215d2b74e49826fca55beb98f7952ca98c808f` |
| `12350_audit_chain_reader` | `15750` | `1795495012350` | `0f6e0f05eb57184b06f39c64bc078c9c86f20c7b51852c6ea02d0982234412e3` |
| `12360_onehr_feedback_event_rule` | `15760` | `1795495012360` | `6a9f9715f012d2d799b18ed78914db0b447b7a1bfa12d722d47fc118c4792cf8` |
| `12370_onehr_review_event_read` | `15770` | `1795495012370` | `73a07cd5893a1221fc440c330574c5ec7f7bd859e1ea18530428db7164a81e74` |

A lower number arriving after a higher one is applied would be silently skipped, so nothing below 12370 may be installed after it.
Admission must recheck both installations' watermarks, ordered applied hashes and every competing reservation. They apply as the
restricted owner. This record carries no deployment authority.

- 12280: who reads and changes a development plan, career answer and KPI answer at each stage.
- 12290: a career answer is read for its own plan year.
- 12300: the read rule for the plan and KPI events, with the Audit Trail anchor digest moved to match.
- 12310: reminders read plan status through one function.
- 12320: administrators read plans and career answers in their own scope.
- 12330: the evidence note event joins the 12300 rule.
- 12340: reminders read review facts through one function.
- 12350: the audit chain check reads through one function.
- 12360: the 360 card event rule and the Talent Box source, stated once with the plan year rule. Needs 12130 and 12290.
- 12370: seven review events join the 12300 rule. Needs 12350 and 12360.

# Performance: KPI scores and files, 30 December 2026

Reserve three migrations. PROVISIONAL: for the release coordinator to confirm. They follow `12240_onehr_360_reviewer_follows_line` in this order.

| Tag | Index | Timestamp | SQL SHA-256 |
|---|---|---|---|
| `12250_onehr_kpi_score_parity` | `15650` | `1795495012250` | `11179bd53467fbd0d4967ea85b63c2fe72f48e5a5837fe7ba7809a6a39483c83` |
| `12260_onehr_competency_self_waits` | `15660` | `1795495012260` | `5ced78a99810db95364b8ff5e28538827e05f8e0753715e926fbaf75ebb9c69c` |
| `12270_onehr_supporting_file_rules` | `15670` | `1795495012270` | `255f7334db822258658a2312a12bcede975f306a14b524bb78ae57d105f58914` |

A lower number arriving after a higher one is applied would be silently skipped, so nothing below 12270 may be installed after it.
Admission must recheck both installations' watermarks, ordered applied hashes and every competing reservation. They apply as the
restricted owner. This record carries no deployment authority.

- 12250: the KPI score, the card's total and its band as OneHR works them out, and the rating record that stores them. Needs 12210.
- 12260: the competency self figure waits for the person's submission, as the KPI self score does.
- 12270: supporting files up to 5 MB, PowerPoint allowed.

# Performance: 360 feedback and results, 30 December 2026

Reserve fourteen migrations. PROVISIONAL: for the release coordinator to confirm. They follow `12100_onehr_review_reviewer_guard` in this order.

| Tag | Index | Timestamp | SQL SHA-256 |
|---|---|---|---|
| `12110_onehr_panel_rater_anonymity` | `15510` | `1795495012110` | `02da09d2298c5444a184b92afb4f48c5f8252d58c82a8da53bc425fec9e6dfdd` |
| `12120_onehr_panel_blank_insert_private_draft` | `15520` | `1795495012120` | `d113c0e534289665fe3ef0ac88e5b8a7210bbc60143e7fdd3d62cdf3547cf67f` |
| `12130_onehr_feedback_event_privacy` | `15530` | `1795495012130` | `b541955118927d5f986c90b6d2f78ed9cac1664013f4ccaedcb779ae064ab43c` |
| `12140_onehr_rating_record_reader` | `15540` | `1795495012140` | `61ebe065b9a337dea5955fe89deae7a2f469bbd845459f4d86af51d75b0ce0ec` |
| `12150_onehr_result_card_reader` | `15550` | `1795495012150` | `dd0619cf26f5fe6d72c7fd844146c6a88dbc1f5fcf49b3a1e4dd95ef4d0484c5` |
| `12160_onehr_result_one_writer` | `15560` | `1795495012160` | `50e09b6eea881000b2def0954160947ac1f1c1a71d38e446fafd49ac4a40205b` |
| `12170_onehr_feedback_release_closed` | `15570` | `1795495012170` | `25b26a43a15a10ffbe81f70ff97130109b6c47474a49f40301cf6f12675fa2c6` |
| `12180_onehr_result_reader` | `15580` | `1795495012180` | `f6af886686b1e926af45bbb3d9a576c25c6b6dc29ffe7996d8911ddf9ec85ae8` |
| `12190_onehr_panel_own_card` | `15590` | `1795495012190` | `f6dfae779450e43376c1c25868f2efedde574a7c225c0f5a36cc314e200b9c01` |
| `12200_onehr_360_answers_held` | `15600` | `1795495012200` | `21ef4b089f0948a65587c3851f424e8e478adcd88566458620f5c3e60d93093e` |
| `12210_onehr_360_minimum_raters` | `15610` | `1795495012210` | `951a63af3785253a2870647087121e1352a523a078940a9add9668b9c1ba487c` |
| `12220_onehr_frozen_record_from_the_review` | `15620` | `1795495012220` | `552dc88b655eb9e68fbe822d78aebd3aebeb818da2662a9ccdd5cd4ddbb054cc` |
| `12230_onehr_360_readers_by_role` | `15630` | `1795495012230` | `f69ae56ed13d66fe275b4688c579595052379d4c809ad74d8bb3ec67c44fe9e4` |
| `12240_onehr_360_reviewer_follows_line` | `15640` | `1795495012240` | `d88d98dfda625138781c43b539e0d187b6fde49be00eba13737706ec8ad7ec00` |

A lower number arriving after a higher one is applied would be silently skipped, so nothing below 12240 may be installed after it.
Admission must recheck both installations' watermarks, ordered applied hashes and every competing reservation. They apply as the
restricted owner. This record carries no deployment authority.

- 12110: who reads and changes a 360 panel.
- 12120: a panel row starts blank and a draft is its writer's.
- 12130: the read rule for the 360 card's events, with the Audit Trail anchor digest moved to match.
- 12140: the rating record is read through `app.onehr_rating_records`.
- 12150: the result card and the release step share one 360 rule.
- 12160: a closed result has one writer, `app.onehr_freeze_result`.
- 12170: the 360 report is released once its result is closed.
- 12180: a closed result is read through `app.onehr_frozen_results`.
- 12190: which columns of a 360 card the application updates.
- 12200: who reads a 360 answer.
- 12210: one rule for the minimum number of raters, `app.onehr_360_minimum`.
- 12220: a closed result is written from the review's own rows.
- 12230: 360 readers follow the reader's role and whether the 360 has closed.
- 12240: an open assessment follows the person's line manager.

# Performance: competencies, 30 December 2026

Reserve two migrations. PROVISIONAL: for the release coordinator to confirm. They follow `12080_onehr_group_chief_group_read` in this order.

| Tag | Index | Timestamp | SQL SHA-256 |
|---|---|---|---|
| `12090_onehr_competency_manager_guard` | `15490` | `1795495012090` | `78b5bd24144cf24846dbce82e5bbf68e368b6595693eb288201c4444cb3cedb3` |
| `12100_onehr_review_reviewer_guard` | `15500` | `1795495012100` | `662f2bd9b085138420a4882a7fb2a1db069aae1e253317ba9c930d60661c86e9` |

A lower number arriving after a higher one is applied would be silently skipped, so nothing below 12100 may be installed after it.
Admission must recheck both installations' watermarks, ordered applied hashes and every competing reservation. They apply as the
restricted owner. This record carries no deployment authority.

- 12090: two triggers on `performance_onehr_review`: the line manager's competency review.
- 12100: one trigger on `performance_review`: who a review belongs to and who reviews it.

# Performance: people link, 30 December 2026

Reserve four migrations. PROVISIONAL: for the release coordinator to confirm. They follow `12040_onehr_yearend_released_talent` in this order.

| Tag | Index | Timestamp | SQL SHA-256 |
|---|---|---|---|
| `12050_onehr_yearend_kpi_approval_guard` | `15450` | `1795495012050` | `11ac30fa53c01bdb59ce9333984a0502c99b8c36d4f12864feb930599258252d` |
| `12060_onehr_seat_people` | `15460` | `1795495012060` | `71f0dfc0f4cbbb1bc55eb195b257470b5027f16c82c01e7e5854e0665d3429ba` |
| `12070_onehr_seat_people_module_and_holder` | `15470` | `1795495012070` | `5c94fcd988d2b56a20ca7548dc729ceaf325d5511f1053c687ada4bf38596d32` |
| `12080_onehr_group_chief_group_read` | `15480` | `1795495012080` | `a1edda2342ff678279199c2fac9e93f9e81c0540a0618fb9f4850a5387bd5681` |

A lower number arriving after a higher one is applied would be silently skipped, so nothing below 12080 may be installed after it.
Admission must recheck both installations' watermarks, ordered applied hashes and every competing reservation. They apply as the
restricted owner. This record carries no deployment authority.

- 12050: one trigger on `onehr_ye_kpi_approval`: the AI agent guard every decision table carries. Needs 12020.
- 12060: one function, `app.onehr_seat_people()`: the people a leader seat covers.
- 12070: the same function, asked only while the module is on and for a current holder.
- 12080: two read policies: a Group Chief reads their own calibration group and its members.

# Performance Year-End: release, inputs, re-pin queue, released talent status, 30 December 2026

Reserve four migrations. PROVISIONAL: numbered on 30 December 2026 while preparing the Performance Year-End pull request, for the release
coordinator to confirm. Built on main, whose own steps all come before these in the journal.
They need each other in this order and Performance Core (`10710_performance_core_record`) before them.

| Tag | Index | Timestamp | SQL SHA-256 |
|---|---|---|---|
| `12010_onehr_yearend_release` | `15410` | `1795495012010` | `d6fd6d76c5bde65816c5b4c0b2cd48085926c26a37e532338137b9c66a698092` |
| `12020_onehr_yearend_inputs` | `15420` | `1795495012020` | `f26a83892d77368ccd2b8824e556fa73f46ecc9b2b13884197041c55e86293a1` |
| `12030_onehr_yearend_repin_queue` | `15430` | `1795495012030` | `6a190d076ea9bfb9f058f5ec6e7de6afc1fab5c6a05780e2ea21b75a6ec43b54` |
| `12040_onehr_yearend_released_talent` | `15440` | `1795495012040` | `dee9f7fa4ee1943bbecb48cc8411c22f1cc094d6399948fdd5af3c537befd069` |

A lower number arriving after a higher one is applied would be silently skipped, so nothing below 12040 may be installed after it.
Admission must recheck both installations' watermarks, ordered applied hashes and every competing reservation. All four apply as the
restricted owner.

- 12010: 21 new tables (who takes part, who is released, what was pinned) and `app.onehr_ye_super()`. The application reads them and writes
  only the release, pin, freeze and activity rows.
- 12020: 35 new tables, the calculation's inputs. The application only reads them.
- 12030: one new table, `onehr_ye_repin_queue`, on which the application holds no privilege, and `app.onehr_ye_me()`,
  `app.onehr_ye_seats_over()`, `app.onehr_ye_repin_ask()` and `app.onehr_ye_calc_attach()`.
- 12040: `app.onehr_ye_released_imported_talent()`.

Row security is enabled, not forced: an administrator with no company, or for anything that gives a result before release the tenant-wide
super admin alone. No existing object or row changes and no backfill. The tables arrive empty and no page, route or job uses them.

The login `ai_hr_ye_calc` is NOT made here. Only `deploy/runner-control/yearend-calc-role.sql`, run by the installation DBA after 12030 and
only when Year-End is switched on, creates it and calls `app.onehr_ye_calc_attach()`. Until then the objects are the same on every
installation and nothing drains the queue. Timing evidence: `test/onehr-yearend-12010-timing.test.ts`. This record carries no deployment
authority.

# The employees taken out of an entitlement table (board 1472380d, revision 1), 31 December 2026

Reserve `11150_entitlement_selection_exclusions`, journal index `14550`, timestamp `1795495011150`, SQL SHA-256
`147180c923aa63de63d81cc9ee922134d753a10928409daa473d1adde3d58497`. PROVISIONAL: allocated by the release
coordinator on 31 December 2026. Follows `11140_leave_reason_two_settings` (index `14540`) in the same release, which must
reach an installation before this one, so a gap below it is expected here. A lower number arriving after a higher one
is applied would be silently skipped, so nothing below 11150 may be installed after it. It needs only `10040`, whose member table it
stands beside. Admission must recheck both installations' watermarks, ordered applied hashes and every competing reservation. Applies as
the restricted owner.

One table, `entitlement_eligibility_exclusion` (tenant_id, rule_id: the rule VERSION, employment_id, valid_from): an entitlement
table holds the employees its conditions match or its list names, without the employees listed here for that version from
`valid_from` on. Unique on (rule_id, employment_id), indexed on (tenant_id, employment_id). Both keys name the tenant and cascade.
Row security on, not forced, as the member table: the tenant reads, an administrator adds and removes, and there is no UPDATE grant
or policy. The rule row, which the service writes in the same transaction, decides the administrator's companies (0409). No row is
written, so every employee keeps the table they had. No existing row, policy, grant, function or trigger changes. The previous build
does not read the table: under it an employee who was taken out is in both tables again, as before HR moved them. Two keys are added
on `entitlement_eligibility_rule` and `employment`; `lock_timeout` is 5 seconds. Policy evidence:
`test/entitlement-exclusions-11150-timing.test.ts`; populated-table evidence: `test/entitlement-exclusions-11150-upgrade.test.ts`.
This record carries no deployment authority.

# The Reason field of a leave type is Required or Optional (board df384f3d, revision 3), 31 December 2026

Reserve `11140_leave_reason_two_settings`, journal index `14540`, timestamp `1795495011140`, SQL SHA-256
`f5e69b1fbecff67001fd461903dc428b3f6d45043adaf07508f7235a6b63c28c`. PROVISIONAL: allocated by the release
coordinator on 31 December 2026. Follows `11130_attendance_requests_waiting` (index `14530`). A lower number arriving after a higher one is applied would be silently skipped, so nothing below 11140 may
be installed after it. It needs `10930_leave_type_reason` and none of its neighbours. Admission must recheck both installations'
watermarks, ordered applied hashes and every competing reservation. Applies as the restricted owner.

Data only. A leave type whose Reason was Not shown becomes Optional, and the reasons ticked for a leave type that does not read them
(Optional, or Not shown) are removed, because an Optional leave type offers its ticked reasons from this build on. One system
`leave-type.updated` event for each leave type it touches. No table, column, constraint, index, policy, grant or function changes;
`leave_type.reason_shown` stays, unread, for the previous build. `lock_timeout` is 5 seconds. Count first, on an installation that has
10930, with `scripts/count-leave-reason-settings-df384f3d.sql` (read only) and tell the owner what it says. Populated-table evidence:
`test/leave-reason-settings-11140-upgrade.test.ts`. Decision: `docs/adr/2026-12-29-leave-reasons-by-type.md`, amendment. This record
carries no deployment authority.

# Attendance requests still waiting, by company (board 1d8bcf8e), 31 December 2026

Reserve `11130_attendance_requests_waiting`, journal index `14530`, timestamp `1795495011130`, SQL SHA-256
`f71061d4649fb8f25423c4946e1e275f7f7961b46b215a4d6f3c9e3be0963324`. PROVISIONAL: allocated by the release
coordinator on 31 December 2026. Follows `11090_leave_cancellation_on_behalf` (index `14490`) in the same release. `11100` to `11120`
were given back, so the gap below it is expected. A lower number arriving after a higher one is applied would be silently skipped, so nothing below 11130 may
be installed after it. It needs only the tables `attendance_workflow_request` and `attendance_correction` and none of its neighbours.
Admission must recheck both installations' watermarks, ordered applied hashes and every competing reservation. Applies as the restricted owner.

Adds `attendance_workflow_request_waiting_idx (tenant_id, company_id)`, partial on `current_stage < jsonb_array_length(stages)`,
and the read rule `zz_attendance_visible_first` on both tables.
Approve On Behalf (`core/attendance-on-behalf-pending.ts`) finds the waiting requests by it instead of asking the read rules of every
request ever decided. It goes through `online_migration.index_or_defer`, which builds it concurrently after the migrations on a large
table. The rule repeats the condition on the visible people that both tables already have, under a name that is asked first, and only in a
transaction that sets `app.attendance_visible_first`: nobody reads anything new. No row, grant or function changes; the previous build
runs unchanged with it. `lock_timeout` is 5 seconds. Definition, use, identical answers with and without both, and their time:
`test/attendance-on-behalf-read-budget-1d8bcf8e.test.ts`. This record carries no deployment authority.

# Approve on Behalf decides leave cancellations too (board 8c6b510b, revision 1), 30 December 2026

Reserve `11090_leave_cancellation_on_behalf`, journal index `14490`, timestamp `1795495011090`, SQL SHA-256
`792d68b08db8b11365f95d489176f86eb07512a3dd75e6837bb32e78611380d7`. PROVISIONAL: allocated by the release
coordinator on 30 December 2026. Built on `11080_leave_type_schedule` (index `14480`). A lower number arriving after a higher one is
applied would be silently skipped, so nothing below 11090 may be installed after it. It needs `0132` and `0471`, whose tables it
extends, and none of its neighbours. Admission must recheck both installations' watermarks, ordered applied hashes and every competing reservation. Applies
as the restricted owner.

Three nullable columns on `leave_cancellation_step` (`acting_mode`, `on_behalf_of_employment_id`, `decided_by_user_id`) and three on
`leave_cancellation_request` (`decided_acting_mode`, `decided_on_behalf_of_employment_id`, `decided_by_user_id`), each pair of tables
with a CHECK on the four acting modes of `10140_leave_on_behalf`. No backfill, no data script, no grant, policy or function changes and
no existing row changes. `lock_timeout` is 5 seconds. The previous build ignores the columns. This record carries no deployment
authority.

# The Automatic Entitlement Scheduler of a leave type (board dea9ee30, revision 1), 29 December 2026

Reserve `11080_leave_type_schedule`, journal index `14480`, timestamp `1795495011080`, SQL SHA-256
`5e41b4af15a0660a4aec616d580a9aa0167f6adf202b8d95f7c9791e7034d5e4`. PROVISIONAL: allocated by the release
coordinator on 29 December 2026. Built on `11070_leave_generation_execution_records` (index `14470`), whose run records are this
scheduler's own claims; the two go in together. A lower number arriving after a higher one is applied would be silently skipped, so
nothing below 11080 may be installed after it. Admission must recheck both installations' watermarks, ordered applied hashes and every
competing reservation. Applies as the restricted owner.

One table, `leave_type_schedule`: for each leave type whose schedule HR has saved, whether it runs, the hour, the employee groups, since
when each is on, why the system turned it off, and when the scheduler last looked. The keys name the tenant; the row of a deleted leave
type goes with it. Row security on: the tenant reads, an administrator adds and changes, and there is no DELETE grant, because turning a
schedule off keeps its row. No row is written: every leave type starts without a schedule and keeps today's monthly run, and nothing
is switched on at release. No existing row, policy, grant, function or trigger changes. The previous build ignores the table; under it
the monthly run covers every leave type again. Populated-table evidence: `test/leave-type-schedule-11080-upgrade.test.ts`. The scheduler
runs only where an operator names its job; see `docs/adr/2026-12-29-entitlement-scheduler.md`. This record carries no deployment
authority.

# The execution records of Generate Entitlement (board a90db304, revision 1), 29 December 2026

Reserve `11070_leave_generation_execution_records`, journal index `14470`, timestamp `1795495011070`, SQL SHA-256
`a0d8f9b6b80d64f2f12d8fff07784ffd12c6339bf695e73f1e4edaa13b4be4b2`. PROVISIONAL: allocated by the release
coordinator on 29 December 2026. Built on `10950_leave_minimum_decides_durations` (index `14350`). `11050` and `11060` belong to
release batch 51 and must reach an installation before this one; `10960` to `11040` are held for two draft pull requests, so a gap below
it is expected. A lower number arriving after a higher one is applied would be silently skipped, so nothing below
11070 may be installed after it. It needs none of its neighbours. Admission must recheck both installations' watermarks, ordered applied
hashes and every competing reservation. Applies as the restricted owner.

Eleven columns on `leave_generation_run` (how a run was started, for which group and hour, how and when it ended, who failed, a summary
for each leave type, and what a running automatic run is held by), a failure code on `leave_generation_run_item`, and
`leave_ledger.generation_run_id`, the run that wrote a row. Defaults are constants and every other column is nullable, so no table is
rewritten and rows that exist now read as Manual and Completed with their counts unchanged. One unique index lets an hour of one tenant
and employee group be taken once. `leave_ledger` is the busiest leave table: its column has no default and no key, and its index (tenant, run and
employee), over rows with a run only, goes through `online_migration.index_or_defer`, which builds it concurrently after the migrations on a large
table. No policy, grant, function or trigger changes. The previous build names none of the columns. Populated-table evidence:
`test/leave-generation-11070-upgrade.test.ts`. This record carries no deployment authority.

# The leave approval workflows are one ordered list (board 86f2a191, revision 3), 29 December 2026

Reserve `11060_leave_workflow_order`, journal index `14460`, timestamp `1795495011060`, SQL SHA-256
`9a6be2d8cfde21578cd26b41b5ede6bf61203fa4b09a92d2d84ea28883ae9481`. PROVISIONAL: allocated by the release
coordinator on 29 December 2026. Built on `10920_leave_approval_levels_together` (index `14320`). `10930` to `10950` belong to
release batch 50, `10960` to `11040` to two draft pull requests and `11050` to another item, so the gap below it is expected. A
lower number arriving after a higher one is applied would be silently skipped, so nothing below 11060 may be installed after it. It
needs `8990`, `10870` (whose function it replaces after checking that its body is the one it was written from) and `10880`. Admission
must recheck both installations' watermarks, ordered applied hashes and every competing reservation. Applies as the restricted owner.

Four columns on `leave_approval_template`: `code` (unique in the account whatever its letter case), `priority`, `all_companies` and
`eligibility`. Three tables with row security: `leave_approval_template_company` (SELECT, INSERT, DELETE), `leave_approval_workflow_order`
(SELECT, INSERT, UPDATE of its version) and `leave_workflow_use` (SELECT, INSERT). Three restrictive write rules on
`leave_approval_template`: in an account that has an order, an administrator writes only a workflow whose companies are all theirs.
`a_ai_agent_person_only` on the first two tables. `app.leave_submission_approvers(uuid,uuid[])` (10870) also names the people of a
workflow the order may give the employee; its grants stay. One data step: an account without an active assignment, without a current
rule and with an active default workflow, or with no active workflow at all, gets its order (the default covers every company and comes
first), so nobody's approver changes. Every other account keeps its lookups until `scripts/convert-leave-workflow-order.ts` has
replayed every employee and found no difference; that script is run separately and is not part of the installation. The step starts
with DISCARD PLANS, because the rule-version trigger keeps the columns it saw first. `lock_timeout` is 5 seconds.

The previous build ignores the columns and tables and keeps deciding by `leave_approval_policy`, `leave_approval_rule` and the default,
which nothing here changes. Policy evidence: `test/leave-workflow-order-11060-policy-timing.test.ts`; the data step:
`test/leave-workflow-order-11060-upgrade.test.ts`. This record carries no deployment authority.

# Auto Email Address Generator (board 59c30760, revision 1), 29 December 2026

Reserve `11050_work_email_generator`, journal index `14450`, timestamp `1795495011050`, SQL SHA-256
`2b49aa76d77d72652262974b5432ee485f7e0a4b84463f8942826913a71ce1d9`. PROVISIONAL: allocated by the release
coordinator on 29 December 2026. Built on release batch 49, whose journal ends at `10910_leave_entitlement_type` (index `14310`).
`10920` to `10950` belong to release batch 50 and must reach an installation before this one; `10960` to `11040` are held for two
draft pull requests. None of them is in this branch, so gaps below it are expected. A lower number arriving after a higher one is
applied would be silently skipped, so nothing below 11050 may be installed after it. It needs none of its neighbours. Admission
must recheck both installations' watermarks, ordered applied hashes and every competing reservation. Applies as the restricted owner.

Three tables: `work_email_template` (how a work email is formed), `work_email_template_company` (the companies a template names; its
`active` follows the template through the foreign key, so one unique index holds "one active template for each company") and
`work_email_setting` (the switch; no row means off). Forced row security: an administrator reads the templates that name one of
their companies and every all-companies template, and changes one only when they administer every company it names; an all-companies
template and the switch belong to group administrators; never an agent. The access rules are timed by
`test/work-email-generator-11050-timing.test.ts`. Two functions: `app.work_email_shared_templates(uuid[])`, asked once for a statement
by those rules, and `app.work_emails_taken(text[], uuid, uuid)`, SECURITY DEFINER, EXECUTE for `ai_hr_app` and nobody else: it checks
that the caller may edit work emails, looks in the caller's tenant only and answers with the taken addresses and nothing else.

Two plain indexes, `person_tenant_work_email_idx` and `employee_draft_tenant_work_email_idx`, on the lowercase trimmed address. NOT
unique: people who share an address keep it. Each goes through `online_migration.index_or_defer`: built in the migration below 8 MB,
otherwise CONCURRENTLY by `scripts/post-migrate-online.ts` before the new version starts, with an ANALYZE of the table. `person` and
`employee_draft` get no column, rule or trigger. No backfill, no data script, no existing row changes and nothing is switched on. The
previous build ignores the tables and never calls the functions. This record carries no deployment authority.

# The minimum days per application decides a leave type's durations (board 54667f1a, revision 1), 29 December 2026

Reserve `10950_leave_minimum_decides_durations`, journal index `14350`, timestamp `1795495010950`, SQL SHA-256
`e0f5e6dda500d38bd538bdf50d8ab70f923412008b3e4429ae6ffa419ca1ef04`. PROVISIONAL: allocated by the release
coordinator on 29 December 2026. Built on `10940_leave_earning_changed_at` (index `14340`), the first part of the same board item. A
lower number arriving after a higher one is applied would be silently skipped, so nothing below 10950 may be installed after it. It
needs none of its neighbours; it needs `10170_leave_type_min_days_per_application`, whose column it fills. Admission must recheck both
installations' watermarks, ordered applied hashes and every competing reservation. Applies as the restricted owner.

A value conversion of `leave_type`, no schema change. Where no minimum is set, `min_days_per_application` becomes 1 for a leave type
with full days only and 0.5 for one with both half days; one with half days and hours stays without a minimum. A leave type whose
durations no minimum stands for is left as it is and named by its id in a WARNING. An enabled override rule that refuses a short
balance is dropped where negative balance and unpaid leave are both off, because the application is refused all the same.
`leave_type.durations` is not written. The rule version of a changed row moves once. `DISCARD PLANS` runs before the first row is
written, so that the version trigger sees columns added earlier in the same transaction. No column default, grant, policy, function,
trigger or index changes; the preflight stops when row security is forced on `leave_type`. BEFORE A RELEASE, on each installation:
`scripts/count-leave-durations-54667f1a.sql` (read only, counts only); the release waits for the owner when one of the four counts
named in its header is above 0. The previous build offers the same durations on a converted row; what it answers differently is in
`docs/adr/2026-12-29-leave-minimum-decides-durations.md`. Populated-table evidence: `test/leave-durations-10950-upgrade.test.ts`. This
record carries no deployment authority.

# When a leave type's earning method was chosen (board 54667f1a, part 1), 29 December 2026

Reserve `10940_leave_earning_changed_at`, journal index `14340`, timestamp `1795495010940`, SQL SHA-256
`760ff80dd9287ba3f57e9cec7aab47b48a0f15670348732a64ae88c47b0c6a1b`. PROVISIONAL: allocated by the release
coordinator on 29 December 2026. Built on `10930_leave_type_reason` (index `14330`), which goes in first or with it. `10920` is held for
another item, so a gap below it is expected. A lower number arriving after a higher one is applied would be silently skipped, so nothing below 10940
may be installed after it. It needs none of its neighbours. Admission must recheck both installations' watermarks, ordered applied hashes
and every competing reservation. Applies as the restricted owner.

One nullable column, `leave_type.earning_changed_at` (timestamptz): when HR last moved a leave type between days given up front and days
earned over the year. No backfill, on purpose: an earned method stored on a type other than Annual Leave before this release is not in
use until HR chooses a method. The table holds tens of rows per account and is locked briefly. No default, constraint, index, policy,
function, trigger or grant changes: `leave_type` is granted as a table, and its version trigger (10030) compares whole rows and so covers
the column. The previous build never names it. Evidence: `test/leave-earning-changed-at-10940-upgrade.test.ts`. This record carries no
deployment authority.

# The leave reasons of a leave type (board df384f3d, revision 2), 28 December 2026

Reserve `10930_leave_type_reason`, journal index `14330`, timestamp `1795495010930`, SQL SHA-256
`d772375b174ff8783cca8e3da920a6847aff0deaab63efd75d8be820a3937a7f`. PROVISIONAL: allocated by the release
coordinator on 28 December 2026. Built on `10910_leave_entitlement_type` (index `14310`) with release batch 48. `10920` is held for
another item, so a gap below it is expected. A lower number arriving after a higher one is applied would be silently skipped, so
nothing below 10930 may be installed after it. It needs none of its neighbours; it needs `10190_leave_reason`, whose key it names.
Admission must recheck both installations' watermarks, ordered applied hashes and every competing reservation. Applies as the
restricted owner.

One column, `leave_type.reason_shown`: boolean, NOT NULL, default true. One unique key on `leave_type`,
`leave_type_id_tenant_uq` (id, tenant). One table, `leave_type_reason`: a leave type and a leave reason of the same tenant, with
who ticked it and when; both foreign keys name the tenant, and the ticks of a deleted leave type go with it. Row security on: the tenant reads, an administrator adds and removes,
and there is no UPDATE grant. No backfill, no function or trigger, and no policy or grant of another table changes. The previous build
ignores both: every leave type then offers every active reason. This record carries no deployment authority.

# A leave level that asks everyone at once (board bf9cab9e, revision 2, stage 2), 29 December 2026

Reserve `10920_leave_approval_levels_together`, journal index `14320`, timestamp `1795495010920`, SQL SHA-256
`09475debec0a09fe9506f3f33249ddc875363ab149f3dc54ee07e3878f24c91a`. PROVISIONAL: allocated by the release
coordinator on 29 December 2026. Built on batch 49, whose journal ends at `10890_attendance_payroll_deduction`
(index `14290`) and `10910_leave_entitlement_type` (index `14310`). `10900` is held for another item, so that gap is expected. A lower number arriving after a higher one is applied would be
silently skipped, so nothing below 10920 may be installed after it. It needs `10420`, `10430`, `10580` and `10830`, whose functions
it replaces after checking that their bodies are the ones it was written from. Admission must recheck both installations'
watermarks, ordered applied hashes and every competing reservation. Applies as the restricted owner.

Two nullable columns on `leave_approval_step` and on `leave_cancellation_step`: `level_index` and `open_together`. No default and no
backfill: a step that has neither is asked one at a time, as before. Two new functions say whose turn it is,
`app.leave_open_steps(uuid)` and `app.leave_cancellation_open_steps(uuid)`: SQL, with the caller's own rights and row security,
EXECUTE for `ai_hr_app`. Seven functions ask them instead of finding the lowest pending step: `app.leave_request_outside_targets`,
`app.leave_cancellation_outside_targets` (10420), `app.leave_stand_in_targets`, `app.own_leave_request_approvals` (10830),
`app.leave_requests_waiting_outside` (10580), `app.leave_cancellations_waiting_outside` (10430) and
`app.assistant_leave_decision_review_complete` (0622). The three readers that return new fields are dropped and created again with
the grants they had. No policy, table grant, index or trigger changes, and no data script. `lock_timeout` is 5 seconds.

The previous build never names the columns. It asks the people of a level that is asked at once one after another and approves a
request only when no step is pending, so it cannot approve one that still waits for somebody. Evidence:
`test/leave-approval-together-bf9cab9e-db.test.ts`; time and pages read: `test/leave-outside-approver-timing.test.ts`,
`test/leave-stand-in-timing.test.ts` and `test/leave-approval-levels-10830-timing.test.ts`. This record carries no deployment
authority.

# Entitlement Type of a leave type (board ea12f4c1, revision 1), 28 December 2026

Reserve `10910_leave_entitlement_type`, journal index `14310`, timestamp `1795495010910`, SQL SHA-256
`c91fa38608cf57592d1b5a9fdede6c9df479636e74a2d1b27b6e301d2000993b`. PROVISIONAL: allocated by the release
coordinator on 28 December 2026. Built on release batch 48, whose journal ends at `10880_leave_type_approval_workflow` (index
`14280`). `10890` and `10900` are held for other items, so gaps below it are expected. A lower number arriving after a higher one is
applied would be silently skipped, so nothing below 10910 may be installed after it. It needs none of its neighbours. Admission must recheck both installations' watermarks, ordered applied
hashes and every competing reservation. Applies as the restricted owner.

One column, `leave_type.entitlement_type`: text, NOT NULL, default `balance`, CHECK `balance` or `none`. One backfill statement marks
`none` only on a leave type whose every day is already unpaid leave for everybody: unpaid, Allow Unpaid Leave on, no entitlement
table, no override rule switched on, no balance source, no type that takes its days from it, not on the Event / Lifetime Quota
cycle, not following Replacement Credit, not one of the seven kinds of leave No Balance is refused for, and no employee with a
balance. Everything else stays `balance`. No grant, policy, function, trigger or index changes. The preflight stops when row security
is forced on a table the backfill reads. The previous build ignores the column and gives a marked type the same results. Populated-table
evidence, each condition on its own: `test/leave-entitlement-type-10910-upgrade.test.ts`. This record carries no deployment authority.

# Late In, Early Out and Absent payroll deductions from attendance (board 9f9e4adb, plan revision 1), 28 December 2026

Reserve `10890_attendance_payroll_deduction`, journal index `14290`, timestamp `1795495010890`, SQL SHA-256
`edb5218fb9d950274b4bf6d1a20b9b22be4e7fd90036ad47cf6b82ebe97b7e42`. PROVISIONAL: allocated by the release
coordinator on 28 December 2026. Built on `10880_leave_type_approval_workflow` (index `14280`) with release batches 47 and 48 at
`84913e1474`. A lower number arriving after a higher one is applied would be silently skipped, so nothing below 10890 may be installed
after it. It needs none of its neighbours.
Admission must recheck both installations' watermarks, ordered applied hashes and every competing reservation. Applies as the restricted
owner.

Two tables. `attendance_deduction_revision`: what a Schedule Group deducts from pay, append only and dated; SELECT and INSERT for the
application, forced row security, read by the account and added by an administrator in their own name, a guard trigger and
`a_ai_agent_person_only`. `payroll_attendance_deduction_day`: the dates behind an attendance line of payroll; SELECT, INSERT and DELETE, for
the payroll administrators of the line's company; no amount. One unique index on `payroll_individual_txn`, built in the migration below 8 MB
and otherwise CONCURRENTLY by `scripts/post-migrate-online.ts` before the new version starts, through a new owner-only
`online_migration.unique_index_or_defer` and the column `online_migration.deferred_index.is_unique`. One reader for leave decisions,
`app.leave_attendance_deduction_days` (dates only; PUBLIC revoked). The access rules are timed by
`test/attendance-deduction-10890-timing.test.ts`. `app.payroll_run_review(uuid)` (7100, restated in 10460) is restated once more and also
returns `attendanceDeduction` and `overtimeLimit` (board e51a0471, which the job records and the result page reads but 10460 never
returned), under the same payroll authority per company. No existing row or rule changes, no backfill, no data script and
nothing is switched on. The previous build ignores both tables and keeps working after the migration; it would treat a line written by the new build as
an ordinary one-off transaction, so after a code rollback process the open months again before closing them. This record carries no
deployment authority.

# A leave type's own approval workflow (board ba72bef2, revision 2), 28 December 2026

Reserve `10880_leave_type_approval_workflow`, journal index `14280`, timestamp `1795495010880`, SQL SHA-256
`991917cbc59c0b414f11ba88da4c14158bda5db9dc74d9c9209d02785379a7a7`. PROVISIONAL: allocated by the release
coordinator on 28 December 2026. Built on `10870_leave_submission_approvers` (index `14270`) with release batch 46 at `6fb6c7dbac`.
`10820`, `10840` and `10860` belong to other items, so gaps below it are expected. A lower number arriving after a higher one is
applied would be silently skipped, so nothing below 10880 may be installed after it. It needs none of its neighbours; 10870 already
reads the new column when it is there. Admission must recheck both installations' watermarks, ordered applied hashes and every
competing reservation. Applies as the restricted owner.

One nullable column, `leave_type.approval_template_id`: the approval workflow a leave type has chosen for its applications. Its
foreign key `leave_type_approval_template_tenant_fk` names the tenant with the workflow, for which `leave_approval_template` gains
the unique key `leave_approval_template_tenant_id_uq` (tenant, id). No cascade: a chosen workflow is not deleted. Both tables hold
tens of rows per account and are locked briefly, with a 5 second `lock_timeout`. Grants: none, both tables are granted as tables.
Row security, policies, functions and triggers are unchanged; the leave type version trigger (10030) compares whole rows and covers
the new column. No backfill and no data script: a leave type without a choice follows the assignments as before. The previous build
never names the column. This record carries no deployment authority.

# Approvers shown on the leave form (board 4ba2e127, revision 1), 28 December 2026

Reserve `10870_leave_submission_approvers`, journal index `14270`, timestamp `1795495010870`, SQL SHA-256
`ad683db90c3d065ab190c2cf9848d385c2f6487e219097efdeae10991e859b4c`. PROVISIONAL: allocated by the release
coordinator on 28 December 2026. Built on `10830_leave_superior_levels` (index `14230`) with release batch 46 at `6fb6c7dbac`.
`10850_leave_half_shift_full_deduction` (index `14250`) is in this branch too; `10820`, `10840` and `10860` belong to other items,
so gaps below it are expected. A lower number arriving after a higher one is applied would be silently skipped, so nothing below
10870 may be installed after it. It needs `app.leave_superiors` (10830) and none of its other neighbours. Admission must recheck
both installations' watermarks, ordered applied hashes and every competing reservation. Applies as the restricted owner.

One function, `app.leave_submission_approvers(uuid, uuid[])`: SECURITY DEFINER, read only, EXECUTE for `ai_hr_app` and nobody else.
It names an approver the service has already worked out (name, Employee ID, position) to the employee or to somebody who may apply
for them, and answers nothing else. No table, column, policy, index, stored value or grant on a table, no backfill and no data
script. No read rule changes, so no timing evidence is needed; its cost is in `test/leave-approval-flow-4ba2e127-db.test.ts`. The
previous build does not call it. This record carries no deployment authority.

# Generate Entitlement Until Month (board 790f6fbc, revision 1), 28 December 2026

Reserve `10860_leave_generation_until_month`, journal index `14260`, timestamp `1795495010860`, SQL SHA-256
`7912e5c80b5c0141335de2e5982ea6f1403206a22c0deaeef7b9b24755a8f5c3`. PROVISIONAL: allocated by the release
coordinator on 28 December 2026. Built on release batch 46 (`6fb6c7dbac`), whose journal ends at `10810_leave_benefit_date_any_date`
(index `14210`). `10820` to `10850` are held for other items of the same day. A lower number arriving after a higher one is applied
would be silently skipped, so nothing below 10860 may be installed after it. It needs none of its neighbours. Admission must
recheck both installations' watermarks, ordered applied hashes and every competing reservation. Applies as the restricted owner.

Three nullable columns with no default and no backfill: `leave_generation_run.until_month` (CHECK 1 to 12) and
`leave_generation_run_item.earning_method` and `earned_days`. One row of `bulk_job_kind` (`leave_generation`) gains the optional
input keys `untilMonth` and `untilYear`. No grant, policy, function, trigger or index changes, so no timing evidence is needed.
Records only: no calculation reads them, no existing row changes, and the previous web and worker versions keep working after the
migration. Populated-table evidence: `test/leave-generation-10860-upgrade.test.ts`. This record carries no deployment authority.

# Full-day deduction for half-day shifts, per leave type (board c3d7050f, revision 1), 28 December 2026

Reserve `10850_leave_half_shift_full_deduction`, journal index `14250`, timestamp `1795495010850`, SQL SHA-256
`d20fe76cd7fa1e8dd01665e041354d5b4a0f1eefd64cd357696a3b28048987e8`. PROVISIONAL: allocated by the release
coordinator on 28 December 2026. Built on release batch 46, whose journal ends at `10810_leave_benefit_date_any_date`
(index `14210`). 10820 to 10840 come before it in release batch 47: 10850 must never be installed before them if they ship, because a lower
number arriving after a higher one is applied would be silently skipped. It needs none of its neighbours. Admission must recheck
both installations' watermarks, ordered applied hashes and every competing reservation. Applies as the restricted owner.

Two columns: `leave_type.half_shift_full_deduction` (boolean, not null, default false), the checkbox "Allow Full-Day Deduction for
Half-Day Shifts", and `leave_request.half_shift_full_deduction` (boolean, null allowed), the rule an application was charged
under. Neither table is rewritten (a constant default, and a nullable column); each is locked briefly while the catalog changes,
with a 5 second `lock_timeout`. Grants: none, both tables are granted as tables. Row security, policies, functions, triggers and
indexes are unchanged; the leave type version trigger (10030) compares whole rows and covers the new column. No backfill and no
data script: with every box unticked and no stored rule, every figure is what it was. The previous build never names the columns;
an application it takes after the migration has no stored rule and is read as before. This record carries no deployment authority.

# Application Status, approver names (board 40efe4ea, revision 1), 28 December 2026

Reserve `10840_leave_approver_names`, journal index `14240`, timestamp `1795495010840`, SQL SHA-256
`0b7a548cdb473f1b3d76a8a5e52f85e6a4acddbc77278443ace9314464c87a42`. PROVISIONAL: allocated by the release
coordinator on 28 December 2026. Built on release batch 46 at `6fb6c7dbac` and on `10830_leave_superior_levels` (index `14230`)
at `6feda87b54`. IT GOES AFTER 10830: it reads the superiors above the first level through `app.leave_superiors` and
`app.leave_superior_kinds`, and stops if they are not there. A lower number arriving after a higher one is applied would be silently
skipped, so nothing below 10840 may be installed after it. It also reads through `app.employment_admin_maps` (7760) and
`app.subject_head`. Admission must recheck both installations' watermarks, ordered applied hashes and every competing reservation.
Applies as the restricted owner.

One new function, `app.leave_request_approver_names(uuid[])` (PUBLIC revoked, `ai_hr_app` executes): the display name and Employee
ID of the people a leave request waits for or was decided by, for requests of employees in a company the caller administers as HR.
It is needed because 10360 stops a company's HR from reading a person employed only in another company, and an approver can be
exactly that. No table, column, index, policy or data change and no data script. No timing evidence is needed: no read rule changes.
This record carries no deployment authority.
# Leave approval by a superior up to the fifth level (board bf9cab9e, stage 1), 28 December 2026

Reserve `10830_leave_superior_levels`, journal index `14230`, timestamp `1795495010830`, SQL SHA-256
`ee1c9a03b9031701cdadb3db0bad57a02dcaf39f21e03301713e815c8c6df7fe`. PROVISIONAL: allocated by the release coordinator on 28
December 2026. Built on release batch 45 at `44938bbc91`, whose journal ends at `10800_api_builder_administrator_access` (index
`14200`). A lower number arriving after a higher one is applied would be silently skipped, so nothing below 10830 may be installed
after it. It needs the 0472, 10420 and 10430 bodies (md5 checked) and `online_migration.index_or_defer` (2103). Admission must
recheck both installations' watermarks, ordered applied hashes and every competing reservation. Applies as the restricted owner.

No table, column, rule, stored value or grant on a table. Three new functions (`app.leave_superiors`, which the application asks;
`app.leave_superior_kinds` and `app.leave_superior_reach`, owner only), three replaced with the same signatures and grants
(`app.own_leave_request_approvals`, `app.leave_turn_caller`, `app.leave_stand_in_targets`), and two partial indexes on the waiting
steps (`leave_approval_step_pending_kind_idx`, `leave_cancellation_step_pending_kind_idx`), deferred to the post-migration step on
a large table. The previous build keeps working on it. Timing evidence: `test/leave-approval-levels-10830-timing.test.ts`. No data
script. This record carries no deployment authority.
# Pay items for leave when an employee resigns (board d5444f97, plan revision 1), 28 December 2026

Reserve `10820_leave_resignation_pay_items`, journal index `14220`, timestamp `1795495010820`, SQL SHA-256
`c3886726ab3821a7f4fa7af83c320922be4a34e5838e473a743e16ee7aef9b1e`. PROVISIONAL: allocated by the release
coordinator on 28 December 2026. Built on release batch 46 (`6fb6c7dbac`), whose journal ends at
`10810_leave_benefit_date_any_date` (index `14210`). A lower number arriving after a higher one is applied would be silently skipped,
so nothing below 10820 may be installed after it. It needs none of its neighbours. Admission must recheck both installations' watermarks, ordered applied hashes and every competing
reservation. Applies as the restricted owner.

Additive: three nullable columns on `leave_type`, `encashment_pay_item_id`, `overtaken_pay_item_id` and `negative_pay_item_id`, each
a reference to `pay_component` with ON DELETE SET NULL (NOT VALID, then validated), like `unpaid_pay_item_id` (10370). They name the
pay item HR uses for leave when an employee resigns; "Leavers this period" on a draft payroll shows the name, and nothing computes
with them. Grants and row security: no new grant, the columns inherit the table's (0001, 0396). No table, index, policy, function or
trigger, no backfill and no data script: every existing row reads NULL, "not set". The previous build ignores the columns and keeps
working after the migration. This record carries no deployment authority.

# Leave benefit date, any date (board 52307561, revision 1), 28 December 2026

Reserve `10810_leave_benefit_date_any_date`, journal index `14210`, timestamp `1795495010810`, SQL SHA-256
`39ad53f0c30021545b95156212700d741c306b119ba84317296e889df82750c8`. PROVISIONAL: allocated by the release
coordinator on 28 December 2026. Built on release batch 45, whose journal ends at `10800_api_builder_administrator_access`
(index `14200`). A lower number arriving after a higher one is applied would be silently skipped, so nothing below 10810 may be
installed after it. It needs `10700_leave_benefit_date` (the table it changes) and none of its other neighbours. Admission must
recheck both installations' watermarks, ordered applied hashes and every competing reservation. Applies as the restricted owner.

One table, `employment_leave_benefit_date`: the CHECK `employment_leave_benefit_date_not_before_grade` goes, `grade_id` and
`kept_grade_id` may be null, and the CHECK `employment_leave_benefit_date_kept_has_grade` says that an earlier Job Grade is never
kept without the current one. A row without `kept_grade_id` is a ticked box that changes nobody's leave: every reader that works
leave out leaves it out. No row security rule, grant, index, function or row changes, no backfill and no data script, so no timing
evidence is needed (`test/leave-benefit-date-10700-timing.test.ts` still times the unchanged rules). The previous web version keeps
working after the migration. It does not know a row without `kept_grade_id`, which only the new version writes: before a code
rollback, end such live rows (the SQL file says how). This record carries no deployment authority.

# API Builder for administrators (board 55958aa0, revision 1), 28 December 2026

Reserve `10800_api_builder_administrator_access`, journal index `14200`, timestamp `1795495010800`, SQL SHA-256
`a9d9aefb6c49f21fb45506cfc30742f8cc2495b9f3c524e1521379e9785f99bf`. PROVISIONAL: chosen by the builder on 28 December 2026 above main `719f00bf02`, whose journal ends at
`10780_overtime_claim_condition` (index `14180`), above every open pull request's claim, and above `10790` (held for board
b0cdd1da and left unused). The release coordinator confirms or renumbers it at integration. A lower number arriving after a higher
one is applied would be silently skipped, so nothing below 10800 may be installed after it. It needs `10660_api_builder` (its
predecessor body of `app.access_install_defaults` is md5 checked) and must reach production in the same release as 10660, or
before API Builder is used. Admission must recheck both installations' watermarks, ordered applied hashes and every competing
reservation. Applies as the restricted owner.

Data and one function, no table or rule change: the three API Builder permissions for every customer's System Administrators and
HR Administrators roles (all companies; a member's own role scope narrows it), skipped where already held and never for a
retired role; per customer that received them, a new access configuration revision and one system event
(`access-configuration.api-builder-administrators-granted`); and `app.access_install_defaults` restated so a new customer's
two roles receive them too. No timing evidence is needed: no read rule changes (the role-derived path is timed by
`test/api-builder-10660-timing.test.ts`). No data script. This record carries no deployment authority.

# OT Claimable Condition (board b0cdd1da, stage 1), 28 December 2026

Reserve `10780_overtime_claim_condition`, journal index `14180`, timestamp `1795495010780`, SQL SHA-256
`819ab1e6ce0b7bb5b985347f568e232180450e13491415508afa1c69eb58c03c`. PROVISIONAL: allocated by the release
coordinator on 28 December 2026. Built on main `265bd2eeb8`, whose journal ends at `10700_leave_benefit_date`
(index `14100`). A lower number arriving after a higher one is applied would be silently skipped, so nothing below 10780 may be
installed after it. It needs none of its neighbours. Admission must recheck both installations' watermarks, ordered applied hashes
and every competing reservation. Applies as the restricted owner. `10790` was held for the same item and is not used.

Four new tables: `overtime_claim_template` (the ordered list), `overtime_claim_template_version` (append only),
`overtime_claim_version_salary` (the Basic Salary range, in a table of its own because fewer people read it) and
`overtime_claim_decision` (append only: which template decided each overtime request and each date of a Replacement Credit request).
Row security: templates are read by HR of one of their companies and written by HR of all of them, as they were and as they become;
the salary range is read by those who may write it; a decision is inserted with the request it belongs to and read by HR of the
employee's company. Grants: SELECT and INSERT, UPDATE of nine columns of the template, no DELETE. Functions: three readers for a
submission, the move, the in-use answer of a company, and owner-only guards. Timing evidence:
`test/overtime-claim-10780-timing.test.ts`. No existing row, rule or function changes, no backfill and no data script: with no
template every request is decided as before, and the previous web version keeps working after the migration (its requests have no
decision and read "Not recorded"). This record carries no deployment authority.

# Waiting decisions for a movement overwrite (board af21d85f, stage 1), 28 December 2026

Reserve `10770_movement_replace_postings`, journal index `14170`, timestamp `1795495010770`, SQL SHA-256
`f0fd2f6db4d8005ab5b8176693b7b0d497b99819326e4e30790056a8bf932d5d`. PROVISIONAL: allocated by the release
coordinator on 28 December 2026. Built on main `265bd2eeb8`, whose journal ends at `10700_leave_benefit_date` (index `14100`).
10710 to 10760 ARE NOT IN THIS BRANCH: 10770 must never be installed before them if they ship, because a lower number arriving
after a higher one is applied would be silently skipped. It needs none of them. Admission must recheck both installations'
watermarks, ordered applied hashes and every competing reservation. Applies as the restricted owner.

One definer function, `app.movement_replace_postings(uuid)`, executable by the application role only. For one employment it
returns the source, event type and status of every waiting Personnel Posting and of every approved one that created a movement,
with that movement's id; no value, reason or approver. The caller must hold `workforce.maintain` for the employment, otherwise it
is refused (42501), never answered with an empty list. The movement import's "Overwrite All Existing Movement Records" asks it so
that it leaves out an employee whose Probation, Offboarding or Contract Personnel decision is waiting for approval. No table,
column, policy, index or data change, no backfill and no data script; the previous build never calls it. This record carries no

# Transaction Submission: HR chooses the payroll cycle (board c464e05a, revision 1), 28 December 2026

Reserve `10760_payroll_txn_submission_cycle_by_hr`, journal index `14160`, timestamp `1795495010760`, SQL SHA-256
`6ebd9de911c003b78c94e52889a7fe5765042b0fe688bf33f9f63babed8e9089`. PROVISIONAL: allocated by the release
coordinator on 28 December 2026. Built on main `265bd2eeb8`, whose journal ends at `10700_leave_benefit_date`
(index `14100`). A lower number arriving after a higher one is applied would be silently skipped, so nothing below 10760 may be
installed after it: the numbers between 10700 and 10760 belong to other work and go first or are given up. It needs none of them.
Admission must recheck both installations' watermarks, ordered applied hashes and every competing reservation. Applies as the
restricted owner.

`payroll_txn_submission.cycle_pending` (NOT NULL DEFAULT false, a constant, so no row is rewritten) with a CHECK that a pending
submission names no cycle; `payroll_txn_submission_action.cycle_name` with a CHECK, and the action `cycle_chosen` in the list of
actions. Two existing row rules of the action table are narrowed: a submitter neither reads nor writes a `cycle_chosen` entry.
`app.payroll_txn_submission_guard` is restated from 10690's text; what differs is listed in the migration's header. No table, key,
index, grant or data script.

DATA: none changed. Every existing submission keeps its payroll cycle and reads as chosen. The previous web version keeps working
against this schema: what it inserts is chosen by its submitter as before, and it cannot send a submission whose cycle is not
chosen. This entry gives no deployment authority.

# Performance Core: the KPI record (PR 718), 27 December 2026

Reserve `10710_performance_core_record`, journal index `14110`, timestamp `1795495010710`, SQL SHA-256
`57c8473bca71f0ea95d41a4443948081883b1fb5315d45f65f3c7215599c3009`. PROVISIONAL: allocated on 27 December 2026 while preparing PR 718
for staging. Built on main `da5b81430f`, whose journal ends at `10700_leave_benefit_date` (index `14100`). A lower number arriving
after a higher one is applied would be silently skipped, so nothing below 10710 may be installed after it. It needs none of its
neighbours. Admission must recheck both installations' watermarks, ordered applied hashes and every competing reservation. Applies
as the restricted owner.

Four new tables: `onehr_kpi_line`, `onehr_kpi_plan`, `onehr_kpi_correction` and `onehr_result_history`. Two functions:
`app.onehr_core_corrector()` (is the session the tenant-wide super admin) and `app.onehr_core_partner_employment_ids()` (the people
of the companies it is the performance and compensation partner of, once per statement). Row security: read wherever the employment
is visible or in a partner company; a line or plan is corrected, and its audit row read and added, by the tenant-wide super admin
only. Grants: SELECT on all four, INSERT on the corrections, UPDATE of named columns on the lines and plans; no DELETE. The
lines, plans and corrections carry 9520's guard (`a_ai_agent_no_decision`): an AI agent's acting step never writes them. Timing and
same-people evidence: `test/onehr-core-record-10710-timing.test.ts`. No existing object or row changes and no backfill. The tables
arrive empty: the loader (`loadCoreImport`) is a separate, owner-run step that this migration does not imply. This record carries no
deployment authority.

# Leave benefit date (board 7ee0135e, revision 3, stage 1), 26 December 2026

Reserve `10700_leave_benefit_date`, journal index `14100`, timestamp `1795495010700`, SQL SHA-256
`907616dea1d764dd4b14223b940121d8749928e4aa637ac8414a91c0f65dbb8b`. PROVISIONAL: allocated by the release
coordinator on 26 December 2026. Built on main `e1ddd9152a`, whose journal ends at `10690_payroll_txn_submission_one_config`
(index `14090`). A lower number arriving after a higher one is applied would be silently skipped, so nothing below 10700 may be
installed after it. It needs none of its neighbours. Admission must recheck both installations' watermarks, ordered applied hashes
and every competing reservation. Applies as the restricted owner.

One new table, `employment_leave_benefit_date`: the day an employee's leave starts to follow their current Job Grade. At most one
live row for an employment (a partial unique index), one index for its history, three CHECKs. Row security: read wherever the
employment is visible (the stored visibility answer, once per statement), inserted and ended by an administrator of the employee's
company. Grants: SELECT, INSERT and UPDATE of the three `ended_*` columns; no DELETE. Timing evidence:
`test/leave-benefit-date-10700-timing.test.ts`. No existing object or row changes, no backfill and no data script: with no row in
the table every leave figure is worked out as before, so the previous build keeps working after the migration. This record carries
no deployment authority.

# Payroll Transaction Submission: one configuration (board aa66fa72, stage 1), 24 December 2026

Reserve `10690_payroll_txn_submission_one_config`, journal index `14090`, timestamp `1795495010690`, SQL SHA-256
`8891b58a9e7a4f767edeaf67d544a4303b7ce1719a38d195088a17148d801032`. PROVISIONAL: allocated by the release
coordinator on 24 December 2026. Built on main `fe5946c459`, whose journal ends at `10630_hiring_default_template` (index
`14030`). 10640, 10650, 10660, 10670 AND 10680 ARE RESERVED ELSEWHERE for work that is not in this branch: 10690 must never be
installed before them if they ship, because a lower number arriving after a higher one is applied would be silently skipped. It
needs none of them. Admission must recheck both installations' watermarks, ordered applied hashes and every competing
reservation. Applies as the restricted owner (the owner of the submission tables).

`payroll_txn_submission_config` gains `criteria` (jsonb, NOT NULL, default `{}` = every employee), `cutoff_day` (1 to 31 or NULL),
`after_cutoff` ('refuse' or 'late', NOT NULL, default 'late') and `review_notes` (what an administrator should look at after the
conversion), with three CHECKs. `payroll_txn_submission` gains `config_id` with a validated key to its configuration and one
partial index. Four functions are added and one trigger function; `app.payroll_txn_submission_record_use(uuid)` is dropped and
created again with the configuration as its second argument; the submission guard, the notice recipients, the page-visibility
question and the two Master Person functions are restated with their signatures unchanged. No policy changes.

DATA: within one configuration every submitter now has every company. A configuration whose submitters differed in their
companies is split into one configuration for each set of companies, so every login keeps exactly the same (company, Pay Item)
pairs. Company cut-off days move to the configurations (the earliest where they differ, noted for HR), with the present behaviour
after them ('late'). Master Persons gain nothing. A submission's configuration is filled in only where there is exactly one
answer; an older draft with none or several stays NULL and its submitter chooses. The stored cut-off settings, Master Persons and
used configurations stay as history. The submission guard trigger is off for the one backfill statement, inside the migration's
transaction. This record carries no deployment authority.

# Movement import: historical records only (board 8753bcbc), 24 December 2026

Reserve `10680_movement_historical_records`, journal index `14080`, timestamp `1795495010680`, SQL SHA-256
`cde284ffbdc084ee291df806f8fe960268343534a16f9bc48c0f7f2462136cb1`. PROVISIONAL: allocated by the release
coordinator on 24 December 2026. Built on main `fe5946c459`, whose journal ends at `10630_hiring_default_template` (index
`14030`). Numbers between 10630 and 10680 are reserved elsewhere for work that is not in this branch: 10680 must never be
installed before them if they ship, because a lower number arriving after a higher one is applied would be silently skipped.
It needs none of them. Admission must recheck both installations' watermarks, ordered applied hashes and every competing
reservation. Applies as the restricted owner (the owner of `bulk_job_kind` and `app.movement_history_pay_evidence`).

Two statements. One optional key, `historicalRecords`, in the `movement_check` kind's `input_shape` (a one-row UPDATE, as 10000
added `replaceHistory`). And the insert rule of `app.movement_history_pay_evidence` (7000) also accepts an
`employment.movement.recorded` event that is record-only and names its import (`historicalImport`); its other conditions are
unchanged, and so is the read rule. ALTER POLICY takes ACCESS EXCLUSIVE on that one table for a moment. The old rule text accepts
everything the previous release writes, so the previous build keeps working after the migration. Timing evidence:
`test/movement-historical-records-10680-timing.test.ts`. No table, column, grant, function, index, backfill or data script. This
record carries no deployment authority.

# Replacement Leave follows Replacement Credit (board b3a88b4c, plan revision 1), 24 December 2026

Reserve `10670_leave_type_follow_replacement_credit`, journal index `14070`, timestamp `1795495010670`, SQL SHA-256
`6a87046ec787e91d20aafc842885730b91a2d7c06a1031e42c65e590fba8f5c8`. PROVISIONAL: allocated by the release
coordinator on 24 December 2026. Built on main `fe5946c459`, whose journal ends at `10630_hiring_default_template` (index
`14030`). 10640, 10650 and 10660 ARE RESERVED ELSEWHERE for work that is not in this branch: 10670 must never be installed before
them if they ship, because a lower number arriving after a higher one is applied would be silently skipped. It needs none of them.
Admission must recheck both installations' watermarks, ordered applied hashes and every competing reservation. Applies as the
restricted owner.

Additive: one column, `leave_type.follow_replacement_credit` (boolean, NOT NULL DEFAULT false), and one CHECK,
`leave_type_follow_replacement_credit_check`: true only on a type that is Replacement Leave by its role, or by its code when it has
no role. Every existing row reads false, so the CHECK holds at once, also for an account that holds two Replacement Leave types. No
backfill, data script, grant, policy, function, trigger or index. This record carries no deployment authority.

# API Builder stage 1: connections, API actions, approval and Run now (board 4972accf), 23 December 2026

Reserve `10660_api_builder`, journal index `14060`, timestamp `1795495010660`, SQL SHA-256
`822b9a80bed33f3311073a55859837add5d6e0e76a792e0c9920aa7d069313d8`. PROVISIONAL: the number was given by the release
coordinator on 24 December 2026. It was built as `10600_api_builder` (index `14000`) on PR 683, never installed anywhere;
10630 is applied on staging, so 10600 would be silently skipped and must never be used. `10640` is PR 705
(`10640_overtime_application`) and `10650` is reserved for the database delete rules: neither is in this branch's journal and
it needs neither, but each one that ships must reach an installation before this one. Admission must recheck both
installations' watermarks, ordered applied hashes and every competing reservation. Applies as the restricted owner.

Additive. Three company-scope permissions (`integration.api_view`, `integration.api_manage`, `integration.api_approve`)
held by nobody: no grant row is written, and `app.access_install_defaults` is restated (its predecessor body is md5
checked) so a customer whose access is set up later does not give them to its System Administrators either. Eight new
tables, `api_connection`, `api_connection_version`, `api_connection_secret`, `api_action`, `api_action_version`,
`api_approval`, `api_run` and `api_run_batch`, each with row security and explicit grants: a person reaches a row only
with the permission in every company it lists, through `app.api_builder_company_ids(text)` (one InitPlan per statement);
versions are insert-only; the application has no privilege on `api_connection_secret` and reaches it only through three
SECURITY DEFINER functions. `api_approval` refuses a decision by its requester or by the author of either version in a CHECK.
The application updates only named columns; run outcomes go through `app.api_run_batch_record` and `app.api_run_finish`, and
the worker's owner connection calls `app.api_builder_housekeeping()` (no application grant).
Company-list guards on the new tables, a BEFORE DELETE guard on `company` that refuses deleting a company an API
Builder connection or action still lists, `app.api_builder_company_in_use(uuid)`, the person-only agent guard on every
new table, and the `api_delivery_run` background job kind (served by the new `integration` worker lane of
`core/bulk-job-lanes.ts`). No existing row changes and no backfill;
no data script. The import worker is upgraded in the same release (the new lane). This entry carries no deployment
authority.

# Who may delete a row (administrator DELETE rules), 24 December 2026

Reserve `10650_delete_admin_rules`, journal index `14050`, timestamp `1795495010650`, SQL SHA-256
`5637f324ac3bba35bb7edb1d4433f76cad0809d76c3b694c444b3ef560456759`. PROVISIONAL: the number was given by the release
coordinator on 24 December 2026. Built on main `5ea22007fe`, whose journal ends at `10630_hiring_default_template` (index
`14030`). 10640 (PR 705) and 10660 (API Builder) belong to other branches, so the gap is deliberate: 10640 must reach an
installation before or together with this one, since a lower number arriving after a higher one is applied would be silently
skipped. It needs neither. Admission must recheck both installations' watermarks, ordered applied hashes and every competing
reservation. Applies as the restricted owner.

One restrictive DELETE rule for `ai_hr_app` on each of 65 set-up, employee and payroll tables (ADR
`docs/adr/2026-12-24-delete-admin-rules.md`). No table, column, index, grant, function or data change. Each statement takes a
short ACCESS EXCLUSIVE lock without reading a row; `lock_timeout` is 5 seconds. The previous release keeps working on it.
Source reservation only; it carries no deployment authority.

# Self Overtime: several dates in one application (board 9f7e15ef, stage 2), 24 December 2026

Reserve `10640_overtime_application`, journal index `14040`, timestamp `1795495010640`, SQL SHA-256
`35f57cd751b6b5bd5e20c4b35d6230d00a07bfe3ef60c8a8c003924d94820f78`. PROVISIONAL: the number was given by the release
coordinator. It was 10620 (index `14020`), withdrawn when 10630 was put in batch 33 ahead of it (see the next section); only the
number in the file's comment changed then. Before it was applied anywhere shared, its read-only function was rewritten in place to
ask access and replaced payslips as sets (docs/adr/2026-12-14-access-primitive-sweep.md, Part 3.1). Built on batch 33, whose journal ends at `10630_hiring_default_template` (index `14030`).
It needs neither 10630 nor the Replacement Credit conversion of board cc6006e7 (PR 691), which is not in this branch and takes a
later number. Admission must recheck both installations' watermarks, ordered applied hashes and every competing reservation.
Applies as the restricted owner.

New table `overtime_application` (one row per application, SELECT and INSERT only, row security enabled) and a nullable
`overtime_application_id` on `attendance_correction` and `attendance_correction_attachment`, NULL on every existing row and never
filled in, each with a composite foreign key that carries the tenant and the employment. One new SELECT policy on
`attendance_correction_attachment`: the one file of an application is readable by whoever can read one of its dates. One
read-only function, `app.overtime_closed_pay_months(uuid, date, date)`. No existing policy, trigger, grant, function, index or
row is changed. The previous web version ignores all of it. Decisions and rollback:
docs/adr/2026-12-23-overtime-application-several-dates.md. Source reservation only; it carries no deployment authority.

# 10610 and 10620 released for renumbering, 24 December 2026

10630_hiring_default_template ships in batch 33 WITHOUT 10610 (board cc6006e7 stage 2, PR 691) and 10620 (board 9f7e15ef stage 2,
PR 694): the owner took PRs 691, 694, 696 and 697 out of the batch ("Take them out"), because a production package is captured from
the build running on staging and 10610 waits for an employment-law review before production. Once 10630 is applied, a lower number
would be silently skipped, so 10610 and 10620 are withdrawn: both changes MUST take new numbers above 10630 before they ship. Never
install a migration numbered 10600, 10610 or 10620 after 10630. This record carries no deployment authority.

# Hiring Default Templates (board 85115f2d), 23 December 2026

Reserve `10630_hiring_default_template`, journal index `14030`, timestamp `1795495010630`, SQL SHA-256
`d6481323d4b36f066a70960c27989eed2efe1e08f17f0700a47a31cb6dc84475`. PROVISIONAL: allocated by the release
coordinator on 23 December 2026. Built on batch 32, whose journal ends at `10590_replacement_credit_fixed_expiry` (index
`13990`). 10600 and 10610 ARE RESERVED ELSEWHERE for work that is not in this branch: 10630 must never be installed before them
if they ship, because a lower number arriving after a higher one is applied would be silently skipped. It needs none of them.
Admission must recheck both installations' watermarks, ordered applied hashes and every competing reservation. Applies as the
restricted owner.

A new table, `hiring_default_template`: the employee information HR administrators prepare for a kind of hire, for one company
or (`company_id` NULL) for all companies. ENABLE and FORCE row security, four rules, grants to `ai_hr_app` and none to PUBLIC, one
unique index (a name once per company or among the all-companies templates, ignoring capital letters) and a validated
company/tenant key. A second new table, `employee_draft_hiring_template`: one row for a draft that a template filled in, with the
template (ON DELETE SET NULL on that column only), its name on that day and the fields it could not fill in. ENABLE and FORCE row
security, a read and an insert rule, SELECT and INSERT to `ai_hr_app` and none to PUBLIC, one partial index; it goes with its
draft. `employee_draft` itself gains nothing: 0859's discard custody compares its exact columns. The setting
`people.hiring_templates_enabled` is a catalogue row written by `scripts/seed-catalogs.ts`, not by this migration. No backfill
and no data script. This record carries no deployment authority.

# Replacement Credit Configuration: a fixed calendar expiry date (board cc6006e7, plan revision 3, stage 3), 23 December 2026

Reserve `10590_replacement_credit_fixed_expiry`, journal index `13990`, timestamp `1795495010590`, SQL SHA-256
`198b44a76476ce1983c38359669c5237e08ed8dbf2b6267229eaf94b01b32aa0`. PROVISIONAL: the number was given by the release
coordinator. Built on stage 1's branch, whose journal ends at `10570_replacement_request_selection` (index `13970`). 10520 to
10580 MUST BE INSTALLED FIRST: they belong to this item's earlier two migrations (10550, 10570) and to other branches (10580 is
the leave resubmission branch), and a lower number arriving after a higher one is applied would be silently skipped. It needs
10570 (the same table) and none of the others. Stage 2 of this item, built later, takes 10610. Admission must recheck both
installations' watermarks, ordered applied hashes and every competing reservation. Applies as the restricted owner.

The enum `toil_expiry_unit` gains the value `fixed_date`. `toil_policy` gains `expiry_fixed_month` and `expiry_fixed_day`, NULL
on every existing row, with a CHECK that they are a real day of a month exactly when the unit is `fixed_date`. `toil_accrual`
gains `expiry_rule`, NULL on every existing credit and never filled in, with a CHECK on its four values. One owner-only trigger
function, `app.guard_toil_accrual_expiry_rule()`: a new credit under a fixed date must name its rule, so the earlier web
version, which would work the date out as days, is refused. No policy, grant, index, data or existing expiry date is changed.
Decisions and rollback: docs/adr/2026-12-23-replacement-credit-configuration.md. Source reservation only; it carries no
deployment authority.

# Leave: Edit & Resubmit of a rejected or cancelled application (board c507f512, plan revision 4, stage 2), 23 December 2026

Reserve `10580_leave_resubmission`, journal index `13980`, timestamp `1795495010580`, SQL SHA-256
`e5d575511d27cb0380b6fbb29e77ddd090cbed0e79ec150bdefd27cee2b95cf7`. PROVISIONAL: 10580 was given by the release
coordinator. `10520_joiner_case_company_scope`, `10530_leave_shared_group_description`,
`10550_replacement_credit_protection_check` and the reservations 10560 and 10570 belong to other branches and are not in
this journal yet; every one that ships must reach an installation before this one, since a lower number arriving after a
higher one is applied would be silently skipped. This branch's journal ended at `10540_leave_type_delete_rule` (index
`13940`), merged here from its own branch, which ships first. Admission must recheck both installations' watermarks, ordered
applied hashes and every competing reservation. Applies as the restricted owner.

`leave_request` gains `resubmitted_from_id` (nullable; no backfill, no row written), a unique index on its own
(`tenant_id`, `employment_id`, `id`), a composite foreign key to itself on it, a partial unique index (one resubmission per
application) and one trigger that refuses a later change of the link. `app.leave_requests_waiting_outside` (10420, last body
10430, checked by digest) is dropped and created again with one more returned field, the short Application ID of the old
application; its rule, order, limit and grants are unchanged and the previous release keeps working on it. Each index or key
build scans `leave_request` once and holds off writes to it while it runs; none is deferred, because both rules have to hold
from the first use. This entry carries no deployment authority.

# Replacement Credit Configuration: who may ask for a credit (board cc6006e7, plan revision 3, stage 1), 23 December 2026

Reserve `10570_replacement_request_selection`, journal index `13970`, timestamp `1795495010570`, SQL SHA-256
`315693d2908022419dd198233eb68803072ca541ec9381b86109373563456c62`. PROVISIONAL: the number was given by the release
coordinator. Built on the protection fix's branch, whose journal ends at `10550_replacement_credit_protection_check` (index
`13950`). Numbers 10520 to 10560 belong to other branches, so the gap is deliberate. It needs none of them except that every
lower five-digit migration that ships must reach an installation before this one, since a lower number arriving after a higher
one is applied would be silently skipped. Admission must recheck both installations' watermarks, ordered applied hashes and
every competing reservation. Applies as the restricted owner.

`toil_policy` gains two columns, `request_selection_mode` and `request_criteria`, NULL on every existing row, with a CHECK on
the three allowed shapes and a unique index on (id, tenant_id). New table `toil_request_member` (row security and grants): the
employees HR ticked as the only ones who may ask, per company policy. No backfill: while the mode is NULL the earlier
`request_eligibility` value keeps deciding, read by the same matcher. `toil_policy` holds one row per company. Decisions and
rollback: docs/adr/2026-12-23-replacement-credit-configuration.md. Source reservation only; it carries no deployment authority.

# Payroll: an employee's own TP3 draft names its form by assessment year (board 07fa93d7, stage 2), 23 December 2026

Reserve `10560_my_tp3_form_by_year`, journal index `13960`, timestamp `1795495010560`, SQL SHA-256
`55b801afcd7cc112aa045ed3ecf8c9128e4a1ed54b4342e9afe5977a1f339597`. PROVISIONAL: number given by the release
coordinator on 23 December 2026, to be confirmed at admission. Built on the stage 1 branch, whose journal ends at
`10510_ai_own_team_saved_asks` (index `13910`). 10520 to 10550 are reserved by other branches and are not in this
journal: 10520, 10530, 10540 and 10550 must reach an installation before or together with this one, since a lower number
arriving after a higher one is applied would be silently skipped. Admission must recheck both installations' watermarks,
ordered applied hashes and every competing reservation. Applies as the restricted owner (the owner of the function).

One `CREATE OR REPLACE` of `app.my_tp3_save_draft` with the body of 5004; only the form condition changed, from
`tp3-2026` alone to `tp3-` and a year from 2026 up to the draft's own assessment year. The definer setting, search path,
locks and their order, error text and grants are unchanged. No table, policy, trigger, index or data change, and every
stored draft stays valid. The previous application version keeps saving during an installation, since it writes
`tp3-2026`. This entry carries no deployment authority.

# Replacement Credit: the overtime-law check answers the same for every approver (board cc6006e7, protection fix), 23 December 2026

Reserve `10550_replacement_credit_protection_check`, journal index `13950`, timestamp `1795495010550`, SQL SHA-256
`0f151fffdc4f733b583fc2ec4e3322c6d84908c1843bf17048fcc8372aef02eb`. PROVISIONAL: the number was given by the release coordinator (first
planned as 10540, which now belongs to another item). Merged with main `d4ec2d88ae`, whose journal ends at
`10510_ai_own_team_saved_asks` (index `13910`). Numbers 10520 to 10540 are claimed on other branches, so the gap is
deliberate. It needs none of them, but every lower five-digit migration that ships must reach an installation before this one, since a lower number
arriving after a higher one is applied would be silently skipped. Admission must recheck both installations' watermarks,
ordered applied hashes and every competing reservation. Applies as the restricted owner.

Adds one function, `app.first_schedule_standing(uuid,numeric,date)`, SECURITY DEFINER, executable by `ai_hr_app` only. It
says whether the overtime law protects an employee in one word, never an amount. No policy, table, column, index or data, and
no existing credit is changed. Decisions and rollback: docs/adr/2026-12-23-replacement-credit-protection-check.md. Source
reservation only; it carries no deployment authority.

# Leave Configuration: the delete rule of a leave type, 23 December 2026

Reserve `10540_leave_type_delete_rule`, journal index `13940`, timestamp `1795495010540`, SQL SHA-256
`3bc313a8f7b2c0ee7ef1b7734b7ad493d6fc8e4ab6740082d3fa9fedcb578ffd`. The number was confirmed by the release coordinator on 23 December 2026
(first given as 10530, which belongs to board 0fad018e). Built on main `d4ec2d88ae`, whose journal ends at
`10510_ai_own_team_saved_asks` (index `13910`); 10520 and 10530 are reserved by other builds and leave a gap in this
branch's journal. Every lower five-digit migration that ships must reach an installation before this one, since a lower number
arriving after a higher one is applied would be silently skipped. Admission must recheck both installations' watermarks,
ordered applied hashes and every competing reservation. Applies as the restricted owner.

Adds two administrator-only functions (`app.leave_type_record_kinds(uuid)`, `app.leave_type_reaches_unseen(uuid,date)`), a
restrictive DELETE rule on `leave_type`, and on `leave_approval_rule` a DELETE rule, its grant and a deferred guard trigger that
refuses the commit while the leave type still exists. No table, column, index or data. Rollback is in the file's header.
Source reservation only; it carries no deployment authority.

# Leave: an optional description on a shared leave group (board 0fad018e), 23 December 2026

Reserve `10530_leave_shared_group_description`, journal index `13930`, timestamp `1795495010530`, SQL SHA-256
`bc89da90d37c5e41a01fb0d290339f4dd1028d94699e68c2f1f4296c02eb7141`. PROVISIONAL: the number was confirmed by the release
coordinator (`10520_joiner_case_company_scope` is held by another branch and is not in this journal, so the gap is
deliberate). Brought up to date with main `d4ec2d88ae`, whose journal ends at `10510_ai_own_team_saved_asks` (index `13910`). Every
lower five-digit migration that ships must reach an installation before this one, since a lower number arriving after a
higher one is applied would be silently skipped. Admission must recheck both installations' watermarks, ordered applied
hashes and every competing reservation. Applies as the restricted owner (the owner of `leave_shared_group`).

Additive: one nullable column `leave_shared_group.description` (text), NULL on every existing group. No data script, grant,
policy, constraint, function, trigger or index changes. This entry carries no deployment authority.

# Joiner cases follow each person's companies (AI-native P3-5 follow-up), 23 December 2026

Reserve `10520_joiner_case_company_scope`, journal index `13920`, timestamp `1795495010520`, SQL SHA-256
`f6f28b61959ae81fc3f9975454afce7b011bdb4f491cc58206b73548e96113b0`. Allocated by the release coordinator on
23 December 2026. Built on the batch 28 branch, whose journal ends at `10510_ai_own_team_saved_asks` (index `13910`),
and never installed before it. Applies as the restricted owner.

New `app.onboarding_company_ids()` and `app.onboarding_open_work_elsewhere(text[],text[],boolean)` (PUBLIC revoked,
`ai_hr_app` executes). Ten policies of `lc_onboarding_case`, `lc_onboarding_case_revision`, `lc_onboarding_note`,
`lc_onboarding_seen` and `lc_onboarding_notice` and five functions are restated, each guarded by the text or body it
replaces; `onb_v9_group_read` and `onb_v9_case_actions` are dropped, their arms now in the two case policies. No table,
column, index or data. Access only narrows: count the people who lose joiner cases before production. See
`docs/adr/2026-12-23-joiner-case-company-scope.md`. This entry carries no deployment authority.

# Payroll: Transaction Submission check before transfer (board 6e7d2d2f, plan revision 2, stage 2), 22 December 2026

Reserve `10490_payroll_txn_submission_transfer_check`, journal index `13890`, timestamp `1795495010490`, SQL SHA-256
`b79fd837253fa9c541a638d0676452717fa0715155e80bd1cffaff4af94f2d81`. PROVISIONAL: the number is to be confirmed by the
release coordinator. Built on the stage 1 branch, whose journal ends at `10480_payroll_txn_submission_config` (index
`13880`), and never installed before it: a lower number arriving after a higher one is applied would be silently skipped.
Admission must recheck both installations' watermarks, ordered applied hashes and every competing reservation. Applies as
the restricted owner (the owner of the 10180 tables).

New tables `payroll_txn_submission_check` and `payroll_txn_submission_check_line` (row security and grants; the company's
payroll administrators only). `payroll_txn_submission` gains `rest_closed_at` and the status `transfer_failed`;
`payroll_txn_submission_line` gains `closed_reason`, `closed_by` and `closed_at` and a partial index on `txn_id`; the
history gains three actions. One `bulk_job_kind` row (`payroll_txn_submission_check`), so the worker must carry the new
code before a check is started. Three definers (`app.payroll_txn_own_logins`, `app.payroll_txn_submission_jobs`,
`app.payroll_txn_submission_removed`); the submission and row guards and the possible-duplicates definer are restated in
place. Every new column is NULL on existing rows, no row is written, and no
existing payroll table changes. The two CHECK lists only gain values, so the re-added constraints hold for every existing
row; each scan reads this item's own tables. A transfer started by the previous web code has no check behind it: the
new worker writes nothing to payroll for it, the submission reads Transfer Failed, and HR checks and transfers it from the
new page. This entry carries no deployment authority.

# Payroll: Transaction Submission configurations, Master Persons and payroll cycle (board 6e7d2d2f, plan revision 2, stage 1), 22 December 2026

Reserve `10480_payroll_txn_submission_config`, journal index `13880`, timestamp `1795495010480`, SQL SHA-256
`5bf58b84228a686fa7ee41f206dddfbe3080458c15b14e9488e4bb9b52c996f5`. PROVISIONAL: the number is to be confirmed by the
release coordinator (10420 to 10470 are reserved for other pull requests that go in before this one; they are not in this
journal yet). Built on main `411b8dc50a` and brought up to date with main `5a4d9d12aa`, whose journal ends at
`10410_leave_half_day_both_edges` (index `13810`). Every lower five-digit migration that ships must reach an installation
before this one, since a lower number arriving after a higher one is applied would be silently skipped.
Admission must recheck both installations' watermarks, ordered applied hashes and every competing reservation. Applies as
the restricted owner (the owner of the 10180 tables).

New tables `payroll_txn_submission_config`, `…_config_pay_item`, `…_config_master` and `…_config_use`, each with row
security and grants. `payroll_txn_submitter_grant` gains `config_id`: existing grants of one company with the same Pay
Items become one configuration with a neutral name, every grant keeps its row, company and active flag, and the column is
then NOT NULL with a new unique key (tenant, configuration, login, company). Submissions already sent are recorded in
`…_config_use` under the configuration their submitter's grant became, so a configuration with earlier submissions cannot
be deleted. `payroll_txn_submission` gains a nullable `payroll_cycle_id` (NULL = the regular payroll, as every earlier row). The backfill reads and writes only this item's own
10180 tables; `payroll_txn_submitter_pay_item` is copied, kept and no longer read. No existing payroll table changes
(`payroll_cycle` gains only an incoming foreign key).

`app.payroll_txn_review_company_ids()` now answers the companies whose payroll the caller administers (owner, 22 December
2026: every payroll administrator reviews; the reviewer rows only decide who is notified). The submission and row guards,
the employee lookup, the reference counter and the notice recipients are restated in place. While the previous web code is
still serving it can read, submit, review and transfer as before; only its settings page cannot save a person's access (it
does not name a configuration, and its upsert names the replaced unique key), and that save fails without changing anything.
The release coordinator decides whether that is acceptable for a zero-downtime release (owner rule of 15 November 2026 on
breaking migrations). This entry carries no deployment authority.

# Shift: overtime time windows end on a chosen date (board cd72cebb, stage 1), 22 December 2026

Reserve `10470_shift_ot_window_retirement`, journal index `13870`, timestamp `1795495010470`, SQL SHA-256
`5eac0a782b4443db0c3dbfd105480104412f66b59e07c9fa134892ef4468f22d`. PROVISIONAL: the number is to be confirmed by the
release coordinator. Built on `10460_shift_auto_overtime` (board cd72cebb, stage 2), which must reach every installation
first. Every lower five-digit migration that ships must reach an installation before this one, since a lower number arriving
after a higher one is applied would be silently skipped. Admission must recheck both installations' watermarks, ordered
applied hashes and every competing reservation. Applies as the restricted owner (the owner of `shift_ot_window`, `shift` and
the two functions below).

Additive: one nullable column `shift_ot_window.retired_from` (no default, no backfill: every existing window keeps applying to
every date), five new tables `shift_ot_window_comparison`, `_company`, `_line`, `_acceptance` and `_company_acceptance` (row
security on, not forced; read and inserted by a group-wide HR administrator only, never by an AI agent; `ai_hr_app` SELECT and
INSERT, and UPDATE of `completed_at` and `settings_digest` only), three trigger functions with seven triggers (four ask once per
statement: a finished check keeps its figures, and only what a finished check leaves open can be accepted; the fifth: a window's
end date is set once, on a future date, while no check of the shift is running and after a finished one that leaves no
difference and no company with fewer than three closed months, or without a compared day, without a reason, and the row then
cannot be changed or directly deleted; the last two, on `bulk_job` and for this kind only: the statement that ends a check's job
without a result, or removes it, marks its report stopped) and one `bulk_job_kind` row (`shift_ot_window_comparison`, one runs at a time per tenant, input
`{shiftId, comparisonId}`, 4 KB). `app.home_own_clock_day` (5082) and `app.home_own_schedule_range` (5083) are restated with one
more returned field, `retiredFrom`, after their installed bodies are proved to be the reviewed ones. `lock_timeout` 5 s. No data
script. The application of the previous release keeps working: it ignores the date (a window that has ended would apply again
under it) and is refused when it tries to change windows that have a date. The import worker must be upgraded with the
application (a new job kind). This entry carries no deployment authority.

# Shift: Auto Pre-Planned Overtime (board cd72cebb, stage 2), 22 December 2026

Reserve `10460_shift_auto_overtime`, journal index `13860`, timestamp `1795495010460`, SQL SHA-256
`7bf5d61d302ad8d815e5b61f87376abc81db4711bd88434d7ca5620159904112`. PROVISIONAL: the number is to be confirmed by the
release coordinator. Renumbered on 22 December 2026, before any installation had it. Stacked on `10440_overtime_rules_switch`
(index `13840`, board 94b2edd0), which must ship before or with it; 10450 stays a gap. Every lower five-digit migration that ships must
reach an installation before this one, since a lower number arriving after a higher one is applied would be silently skipped.
Admission must recheck both installations' watermarks, ordered applied hashes and every competing reservation. Applies as the
restricted owner (the owner of `attendance_correction` and `shift`).

One new table `shift_auto_overtime` (append-only setting per shift; row security on, not forced; `ai_hr_app` SELECT
and INSERT only; read by an administrator, inserted by a group-wide administrator), one new table `shift_auto_overtime_run`
(append-only outcome of each run; the same grants; read and inserted by a group-wide administrator), one nullable column
`attendance_correction.auto_preplanned_shift_id` with a CHECK (added NOT VALID, then validated) and one partial unique index
over auto rows only (one auto plan per employee and date that is not cancelled), and one `bulk_job_kind` row
(`auto_preplanned_overtime`, one runs at a time per tenant, input `{trigger, shiftId?}`, 4 KB). One existing index changes:
`attendance_correction_one_pending_uq` is dropped and recreated for requests a person files, beside a new
`attendance_correction_one_pending_ot_uq` for waiting overtime requests, whoever filed them; every existing row satisfies both,
because the old index covered them all. `lock_timeout` 5 s; the ACCESS EXCLUSIVE lock on `attendance_correction` is held until
the Drizzle batch commits, for a validation scan of a column that is NULL on every row and three partial index builds. Every
existing row stays NULL; no data script, and no existing policy, trigger or grant changes. One existing function is restated:
`app.payroll_run_review(uuid)` (7100) also returns `overtimeHeld`, under the same payroll authority per company. The import worker must be upgraded with the application (a new job kind). This entry carries no
deployment authority.

# Overtime calculation rules from Overtime Patterns: the switch-over (board 94b2edd0, stage 2 of 24f1f0c9), 22 December 2026

Reserve `10440_overtime_rules_switch`, journal index `13840`, timestamp `1795495010440`, SQL SHA-256
`ea9b4667d02f8297c8d969e856b277493be7b48392283ed69edb6426ad8f9ce2`. PROVISIONAL: the number is to be confirmed by the
release coordinator. Merged with main `5a4d9d12aa` on 23 December 2026, whose journal ends at
`10410_leave_half_day_both_edges` (index `13810`). Renumbered from 10420 on 22 December 2026, before any installation had
it: 10420 and 10430 are reserved for the leave changes on other branches and are not in this journal, so the gap is
deliberate. Every lower five-digit migration that ships must reach an installation before this one, since a lower number
arriving after a higher one is applied would be silently skipped. Admission must recheck both installations' watermarks,
ordered applied hashes and every competing reservation. Applies as the restricted owner (the owner of
`attendance_group_policy_revision` and of the four functions it restates).

The database refused every version-2 Schedule Group setting (0581's CHECK and revision guard, 0590's policy-part guard and
attested-work effect), so this migration is required for the switch-over, not optional. It (1) widens
`attendance_group_policy_revision_policy_check` to version 1 or 2; (2) restates those three functions with a version-2
branch, every version-1 condition being the applied text (the migration stops unless the installed bodies hash to the
reviewed 0581/0590 ones); (3) adds the deferred `app.guard_attendance_policy_pattern_evidence()`, which returns at once for
version-1 and assigned-pattern results; (4) restates 0551's `app.check_overtime_assignment_final()` so that two Eligibility
assignments at one priority overlap only when some day type is included by both patterns, as the service now decides (every
assignment accepted before is still accepted; the new pure `app.overtime_pattern_day_types(jsonb)` reads the day types);
(5) creates `overtime_rules_comparison`, `_line`, `_amount`, `_acceptance`, `_group_acceptance` and
`overtime_rules_switch` (row security on and forced, explicit grants, no DELETE; money is in its own table, for payroll
administrators only; the guards of the added lines, money and reasons, and of the settings' switch-over, run once per
statement, over all its rows), and `app.overtime_rules_comparison_unproved_groups(uuid)`; a switch row is refused while an
automatic Schedule Group has no active pattern with Calculation Rules, or a difference or an uncompared group has no
reason; (6) registers the `overtime_rules_comparison` background job kind. No existing row changes and no
backfill. Swapping the CHECK takes ACCESS EXCLUSIVE on the settings table for a scan of its rows (one per company, Schedule
Group and start date); `lock_timeout` 5 s covers that step. Until a company's administrator switches it over, nothing
calculates differently. Once a version-2 setting is stored the release is fix forward only: older code cannot read it. The
import worker is upgraded in the same release. This entry carries no deployment authority.

# AI-native phase 4: saved asks on a customer's own team (P4-4), 22 December 2026

Reserve `10510_ai_own_team_saved_asks`, journal index `13910`, timestamp `1795495010510`, SQL SHA-256
`a224a8f2c63c418321a23c39cd05bcbbb18bf1b65e2124fc356b8615d237596a`. Number assigned by the release coordinator on 22 December 2026, as a
migration of its own after `10500_ai_own_teams` (P4-3, the base of this branch). Five-digit numbering. Every lower
five-digit migration that ships must reach an installation before this one, since a lower number arriving after a higher
one is applied would be silently skipped. Admission must recheck both installations' watermarks, ordered applied hashes
and every competing reservation. Applies as the restricted owner (the owner of `ai_own_team`).

Additive: one column, `ai_own_team.asks` (jsonb, NOT NULL, constant default `'[]'`: catalogue only, no rewrite), the team's
saved asks, at most ten, each an id, an instruction of 1 to 500 characters and 1 to 10 tool names; and its CHECK
`ai_own_team_asks_check`, added NOT VALID and then validated in the same migration, under `SET LOCAL lock_timeout = '5s'`.
The service writes the column whole and is its only writer (createOwnTeam and editOwnTeam never write it). No table, grant,
policy, trigger, index or function changes; no data script. This entry carries no deployment authority.

# AI-native phase 4: a customer's own teams (P4-3), 22 December 2026

Reserve `10500_ai_own_teams`, journal index `13900`, timestamp `1795495010500`, SQL SHA-256
`6cf845495b0d476f81d386b37aed16b5bd751eeb0563edb5e9e54cd985794805`. Number assigned by the release coordinator on
22 December 2026 (10490 is taken by another branch). Five-digit numbering. Built on `16d0913662` (the AI-native stack over
main `411b8dc50a`, whose journal ends at `10360_person_statutory_admin_scope`, index `13760`). Every lower five-digit
migration that ships must reach an installation before this one, since a lower number arriving after a higher one is
applied would be silently skipped. Admission must recheck both installations' watermarks, ordered applied hashes and every
competing reservation. Applies as the restricted owner.

Additive: one new table, `ai_own_team` (a team a group administrator built from AI Centre's loops: name, job, loop keys,
members with their duty, autonomy choice; archived, never deleted), with forced row security, three policies (read: a
group administrator, or a member; insert and update: a current group administrator as themselves, never an agent), grants
(`SELECT, INSERT, UPDATE` to `ai_hr_app`, nothing to the public role), one partial unique index on the active names and
the 9520 person-only trigger. No existing table, row, policy or function changes; no data script. This entry carries no
deployment authority.

# Leave: a stand-in gives the final decision and decides leave cancellations, 22 December 2026

Reserve `10430_leave_stand_in_final_decision`, journal index `13830`, timestamp `1795495010430`, SQL SHA-256
`5a437804048ce6de6488ab618c661d5d4e9ffc388dbb46166473a1ada90e77f2`. The number was given by the release coordinator (first reserved as 10500, renumbered in the change that merged
PR 656's own move to 10420). Built on `claude/leave-named-approver-access`, whose journal ends at
`10420_leave_approver_turn_access` (index `13820`), and needs it. Every lower five-digit migration that ships must reach an
installation before this one, since a lower number arriving after a higher one is applied would be silently skipped.
Admission must recheck both installations' watermarks, ordered applied hashes and every competing reservation. Applies as
the restricted owner.

Adds four functions (one granted to the application role) and restates three readers of 10420, each guarded by the md5 of the
body it replaces: `app.leave_waiting_outside(text)`, `app.leave_requests_waiting_outside(uuid,integer)` and
`app.leave_cancellations_waiting_outside(uuid,integer)`. No policy, no shared visibility function, no table, column, index or
data. Decisions and rollback:
docs/adr/2026-12-22-leave-stand-in-final-decision.md. Source reservation only; it carries no deployment authority.

# Leave: an approver outside the reporting line gets the one request that waits for them, 22 December 2026

Reserve `10420_leave_approver_turn_access`, journal index `13820`, timestamp `1795495010420`, SQL SHA-256
`e602cff5102c3c736e198acdd2c10809ab56c718224f31fd4cdf3ce6fb9aa896`. The number was given by the release coordinator
(first reserved as 10480, renumbered when main was merged). Built on main `5a4d9d12aa`, whose journal ends at
`10410_leave_half_day_both_edges` (index `13810`). Every lower five-digit migration that ships must reach an installation
before this one, since a lower number arriving after a higher one is applied would be silently skipped. Admission must recheck both
installations' watermarks, ordered applied hashes and every competing reservation. Applies as the restricted owner.

Adds the owner-only table `app.leave_decision_window` (with 9520's `a_ai_agent_no_decision('any')` trigger), ten functions (five granted to the application role) and nine
partial or lookup indexes through `online_migration.index_or_defer`, so a table over the size limit is indexed by the
post-migration index pass. Restates two functions, each guarded by the md5 of the body it replaces:
`app.attendance_effect_window_employment()` (5144) and `app.approval_history_events(...)` (7290). No policy, no shared
visibility function, no public table or column, and no data. Decisions and rollback:
docs/adr/2026-12-22-leave-approver-turn-access.md. Source reservation only; it carries no deployment authority.

# Domain events follow the HR administrator's companies (board 0bf0b3f9, owner "Narrow them (b)"), 22 December 2026

Requested `10390_domain_event_admin_scope`, journal index `13790`, timestamp `1795495010390`, SQL SHA-256
`374e1691fb7e796b1706302582310316e3d40cd88291e996c2b3f93516b7a9ac`. PROVISIONAL: the number is reserved through the release coordinator. Built on
`claude/admin-scope-followup-0bf0b3f9` at `42d18c2ffe` (10380 on main `411b8dc50a`, where 10360 is merged). It must apply after `10380_admin_scope_followup` and every lower five-digit migration that ships;
admission must recheck both installations' watermarks, ordered applied hashes and every competing reservation. Applies as
the restricted owner.

Changes `domain_event_read`'s administrator arm (guarded on its exact installed text), restates the 8040 definer
`app.audit_filter_anchor_set()` and moves `app.audit_filter_pins_hold()`'s policy digest (both guarded on their 8040
bodies), and adds one definer, `app.catalogue_codes_in_history(text)`, executable by `ai_hr_app` only. No table, data,
role or command changes. Source reservation only; it carries no deployment authority.

# Employee data access follow-up (board 0bf0b3f9): the other admin-scope rules, 22 December 2026

Requested `10380_admin_scope_followup`, journal index `13780`, timestamp `1795495010380`, SQL SHA-256
`4215181b39d0e8c44f426c80bcad4cb1daa6664e360c6970bbb6f04c804def49`. PROVISIONAL: reserved by the coordinator for this number; built on main `411b8dc50a`, where 10360 (PR 626) is merged. It must apply after `10360_person_statutory_admin_scope` (it reads
`app.employed_person_ids()` and restates the WITH CHECK of the two rules 10360 scoped) and after a32e894e's `10370`, which
lives on another branch and is not added here. Every lower five-digit migration that ships must reach an installation
before this one, since a lower number arriving after a higher one is applied would be silently skipped. Admission must
recheck both installations' watermarks, ordered applied hashes and every competing reservation. Applies as the restricted
owner.

Changes only existing row rules, each guarded by the exact text it replaces: the unscoped `app.is_admin()` arm of
`employee_tp3_rls`, `tp1_relief_rls`, `employee_dependent_rls`, `person_emergency_contact_rls`, `person_photo_rls`,
`overtime_assignment_employment_read`, `payroll_employee_result_history_rls` and `pii_key_rls` (USING and, where they have
one, WITH CHECK), and the WITH CHECK of `person_rls` and `employee_statutory_my_rls`. `domain_event_read` is left as it is
(owner decision, ADR-0182 Phase 2). No table, data, function, role or command changes; EXECUTE grants on existing readers
only to roles already holding the affected tables. Source reservation only; it carries no deployment authority.
# Payroll history: a reverted import returns the employee to the AIHR run, 22 December 2026

Reserve `10400_payroll_history_revert_returns_to_run`, journal index `13800`, timestamp `1795495010400`, SQL SHA-256
`4d5836f60db6cd68ee5c45d45991c7223022009b553bc93d3c8858abd133a21f`. PROVISIONAL: the number is to be confirmed by the
release coordinator. Built on main `1e306547ef`, whose journal ends at `10360_person_statutory_admin_scope` (index
`13760`); another branch claims 10380, so 10400 follows it. Every lower five-digit migration that ships must reach an
installation before this one, since a lower number arriving after a higher one is applied would be silently skipped.
Admission must recheck both installations' watermarks, ordered applied hashes and every competing reservation. Applies as
the restricted owner (the owner of the history tables and functions).

Additive: one owner-only table `app.payroll_history_native_return` (row security on, no policy, no application grant), its
tenant index, three functions (`app.payroll_history_native_return_run`, `app.payroll_history_native_return_record`,
`app.payroll_history_native_returns`; only the last may be executed by the application) and one AFTER INSERT trigger on
`payroll_history_import_revision`. Two bodies are restated with one added condition each, guarded by the md5 of the text
they replace: `app.payroll_history_effective_ids` (6695) and `app.payroll_history_ineffective_compute` (7490). It then
records the reverts already on file (one record on production on 22 December 2026) and rebuilds the stored history filter
and run summaries of those tenants. No policy, payslip, revision, snapshot or run row changes; no company/tenant key. The
trigger and the foreign keys take SHARE ROW EXCLUSIVE on `payroll_history_import_revision` and `tenant` until the batch
commits; `lock_timeout` 5 s. This entry carries no deployment authority.
# Leave: a half day on both ends of a multi-day leave (board b19e17cd, revision 2), 22 December 2026

Reserve `10410_leave_half_day_both_edges`, journal index `13810`, timestamp `1795495010410`, SQL SHA-256
`09beabb71220d15aa1cd7766dc8b35ab9c0f7f24cf52a0a1e3d950211bae9be2`. PROVISIONAL: the number was given by the
release coordinator and is to be confirmed at integration. Built on main `a5ba4d33fb`, whose journal ends at
`10360_person_statutory_admin_scope` (index `13760`); 10370 to 10400 are claimed on other branches. Every lower
five-digit migration that ships must reach an installation before this one, since a lower number arriving after a higher
one is applied would be silently skipped. Admission must recheck both installations' watermarks, ordered applied hashes
and every competing reservation. Applies as the restricted owner (the owner of `leave_request`).

Widens one CHECK of 10300: `leave_request_half_day_edge_check` admits 'both' beside 'first' and 'last'. The old CHECK is
dropped and the wider one added NOT VALID in one statement, so the column is never unchecked, and then validated (one
scan). The ACCESS EXCLUSIVE lock is held until the Drizzle batch commits, so the window is that scan; `lock_timeout` is
5s. Every stored value stays valid and no row changes. 10300's bytes, its full-day CHECK, and all grants, policies,
functions, triggers and indexes are unchanged. Source reservation only; it carries no deployment authority.

# Leave: a half day on the first or last day of a multi-day leave (board b19e17cd, stage 1), 21 December 2026

Reserve `10300_leave_half_day_edge`, journal index `13700`, timestamp `1795495010300`, SQL SHA-256
`bd302952d08b0fe88c9ba1a2c2305ec064f4dad403608a196a39a6998290964e`. PROVISIONAL: the number is to be confirmed by the
release coordinator. Built on main `0b67a68b18`, whose journal ends at `10270_ai_team_settings` (index `13670`); another
branch claims 10280, so 10300 leaves room. Every lower five-digit migration that ships must reach an installation before
this one, since a lower number arriving after a higher one is applied would be silently skipped. Admission must recheck
both installations' watermarks, ordered applied hashes and every competing reservation. Applies as the restricted owner
(the owner of `leave_request`).

Additive: one nullable column `leave_request.half_day_edge` (text) and two CHECK constraints
(`leave_request_half_day_edge_check`: NULL, 'first' or 'last'; `leave_request_half_day_edge_full_day_check`: only on a
`full_day` row with `start_date <= end_date`), each added NOT VALID and then validated in the same migration (VALIDATE
takes SHARE UPDATE EXCLUSIVE; precedent 8910). The ADD COLUMN's ACCESS EXCLUSIVE lock is still held until the Drizzle
batch commits, so the exclusive window is the validation scan of a column that is NULL on every row; `lock_timeout` 5 s.
Every existing row is NULL, so both hold at once; no data script, grant, policy, function, trigger or index changes.
This entry carries no deployment authority.
# Holiday Groups: every group's current calendar written in as its ticks, year by year (board 66b9acc6 stage 2), 21 December 2026

Reserve `10320_holiday_group_year_ticks`, journal index `13720`, timestamp `1795495010320`, SQL SHA-256
`e183fc7380d2256c15d2ce3836fb7edfb2cc1bd26e1c0d2afbfd9eae004bd592`. PROVISIONAL: the number is to be confirmed by the release coordinator (10300, 10310 and
10330 belong to other builders). Built on main `0b67a68b18`, whose journal ended at `10270_ai_team_settings` (index `13670`); main `f77b647dd2` (batch24) then added `10280_ai_team_efficiency` (index `13680`), which this branch carries before 10320. Every
lower five-digit migration that ships must reach an installation before this one, since a lower number arriving after a
higher one is applied would be silently skipped. Admission must recheck both installations' watermarks, ordered applied
hashes and every competing reservation. Applies as the restricted owner (the owner of `holiday_group_holiday`).

Data only: one set-based `INSERT … SELECT … ON CONFLICT DO NOTHING` into the existing `holiday_group_holiday` (grants and
row security unchanged; no column, constraint, policy, function or trigger definition changes; `holiday_group.archetype`,
`states` and `parent_group_id` are kept). The 0547 `replacement_holiday_dirty` row trigger is disabled for the insert and
enabled again in the same migration, as 10230 did, because it would re-queue every employment of the tenant once per
inserted row. Run the read-only rehearsal on the target first (`scripts/rehearse-holiday-group-year-ticks.sql` over read-only psql as the migration owner, or `scripts/rehearse-holiday-group-year-ticks.ts`); any
differing employment-year stops the release. This entry carries no deployment authority.

# Replacement Credit Expiry Date Basis (board 29246f3d stage 2), 21 December 2026

Reserve `10310_toil_expiry_basis`, journal index `13710`, timestamp `1795495010310`, SQL SHA-256
`8a4b84bd164dc97ffc9d96e9edd4aac547782b3cae7d197438f7db402d5b922b`. PROVISIONAL: the number is to be confirmed by the
release coordinator. Five-digit numbering. Built on main `0b67a68b18`, then merged with main `f77b647dd2`, whose journal ends at
`10280_ai_team_efficiency` (index `13680`); 10290, 10300, 10320 and 10330 belong to other builders. Every lower five-digit migration that ships must reach an
installation before this one, since a lower number arriving after a higher one is applied would be silently skipped. Admission
must recheck both installations' watermarks, ordered applied hashes and every competing reservation.

Additive: one enum type `toil_expiry_basis` and one column `toil_policy.expiry_basis` (NOT NULL DEFAULT `'approval_date'`, a
catalogue-only default with no table rewrite, bounded by `lock_timeout`). No backfill, no data change; `toil_accrual.expires_on`
is untouched. The column is covered by `toil_policy`'s existing row security and table-level grants (0076); no grant, policy,
trigger or function changes. Applies as the restricted owner. Source reservation only; it carries no deployment authority.
# Attendance approval workflow: Sequential approval by approver source (board 3eb2a3f8), 21 December 2026

Reserve `10340_attendance_sequential_sources`, journal index `13740`, timestamp `1795495010340`, SQL SHA-256
`00e26d201a83032e2f748b2e0296095cf58e2219c816ce533b2c76910a034306`. PROVISIONAL: the number is to be confirmed by the release coordinator. Five-digit numbering. Built on main
`2a28ca0db0`, whose journal ends at `10270_ai_team_settings` (index `13670`); a scan of main, alpha and 400 recent remote
branches found the highest claim at 10330. Every lower five-digit migration that ships must reach an installation before
this one, since a lower number arriving after a higher one is applied would be silently skipped. Admission must recheck
both installations' watermarks, ordered applied hashes and every competing reservation. Applies as the restricted owner.

Function bodies only: `app.attendance_workflow_resolve_v4` (5141 body plus the optional `sequentialSources` level key,
refused with mode `sequential` or fewer than two sources and frozen only when set), `app.attendance_workflow_v3_outstanding`
and `app.attendance_workflow_v3_completed` (0592 bodies plus a source-by-source branch only for frozen stages carrying the
key). The migration stops if any installed body differs from 5141/0592. Same signatures, owner, SECURITY DEFINER and
search_path; grants kept. No table, column, index, policy, trigger, grant or row changes; no backfill. This entry carries
no deployment authority.

# Employee data access (board 0bf0b3f9, D3): company-scoped HR administrators and person / statutory rows, 21 December 2026

Requested `10360_person_statutory_admin_scope`, journal index `13760`, timestamp `1795495010360`, SQL SHA-256
`690ca93dbcf201f6071425bfeedf3322080376ab8a67440bb7e0232223867a31`. PROVISIONAL: the number is to be confirmed by the release coordinator; 10340 and 10350 are
claimed on other branches. Built on main `f77b647dd2`, whose journal ends at `10280_ai_team_efficiency` (index `13680`), then merged with main `4aa85efc5c` (batch25), whose journal ends at `10340_attendance_sequential_sources` (index `13740`); 10360 follows it. Every lower
five-digit migration that ships must reach an installation before this one, since a lower number arriving after a higher one
is applied would be silently skipped. Admission must recheck both installations' watermarks, ordered applied hashes and every
competing reservation. Applies as the restricted owner.

Changes one arm of two existing row rules, each guarded by the exact text it replaces: `person_rls` (piece 1 of its 7910
read-switch pieces, re-installed under the installation's current modes) and `employee_statutory_my_rls` (0492). The
unscoped `app.is_admin()` arm becomes the group administrator (`app.is_group_admin()`), or a company-scoped HR administrator
for persons of companies they administer and for persons with no employment. Adds the definer reader
`app.employed_person_ids()` and (owner 22 December 2026, option A) `app.actor_display_names(uuid[])`, which names
history actors (login id to current full name only, same tenant, at most 2,000 ids, EXECUTE to `ai_hr_app` only). Amended
before any installation applied it, so its SHA-256 changed. No table, data, WITH CHECK, role or command changes. Source reservation only; it carries no
deployment authority.
# Leave configuration Stages 2 and 3: carry forward per entitlement table and the unpaid-leave pay item, 21 December 2026

Allocated `10370_entitlement_table_carry_and_unpaid_pay_item`, journal index `13770`, timestamp `1795495010370`, SQL SHA-256
`3bf8c42b135a415bb3da656c5ccd42a9ebe791d1bbd1a5d005705b631ca9d77b`. Five-digit numbering. PROVISIONAL: number 10370 allocated by the release coordinator 22 Dec 2026, above 10360 from
0bf0b3f9 in batch25. First requested as 10340 (taken: `10340_attendance_sequential_sources`), then built as 10350, which
would have arrived below the applied 10360 and been skipped. Carries no deployment authority. Stacked on board a32e894e
Stage 1 (PR 619), whose journal ends at `10280_ai_team_efficiency` (index `13680`); it must reach an installation after 10360.

`entitlement_template` gains seven nullable carry forward columns (method, days, percentage, expiry), CHECKs added NOT VALID
and validated in their own statements, seeded in one set-based statement from each table's leave type's current setting.
`leave_type` gains four nullable columns, all NULL on release: the carry switch (`carry_by_table_from_year`, confirmed at/by)
and `unpaid_pay_item_id` (FK to `pay_component`, ON DELETE SET NULL, NOT VALID then validated). Nothing reads the table carry
until HR confirms a leave type, and only from its next leave year. No table, grant, policy or function changes.

# AI-native phase 1: the team efficiency page, 21 December 2026

Requested `10280_ai_team_efficiency`, journal index `13680`, timestamp `1795495010280`, SQL SHA-256
`5729177cf7878570deb0b59e7ff22ae515d3858b4501525d1fe4592e7dbc0515`. Five-digit numbering. Stacked on `10270_ai_team_settings` (index `13670`); it must reach an
installation after 10270. Reservation requested from the release coordinator on 21 December 2026.

Additive: the tenant-wide permission `ai.workforce_insights` ("Workforce insights") with grants to the System administrator
groups only, one new table `ai_team_standard_time` with forced row security, grants and the 9520 person-only trigger, and
the SECURITY DEFINER reader `app.ai_team_efficiency`, which returns tenant-wide counts per kind of work and no person. No
existing table, row, policy or function changes. Source reservation only; it carries no deployment authority.

# Profile > Leave Benefit Effective: the entitlement tables a Job Grade period had as it ended (board 7ee0135e, stage 2), 21 December 2026

Reserve `10330_benefit_period_snapshot`, journal index `13730`, timestamp `1795495010330`, SQL SHA-256
`ea215047337e770f60898ab4342cc7d1d7cf212cf008622e3b338b9d7a526b5a`. PROVISIONAL: the number is to be confirmed by the
release coordinator (10300, 10310 and 10320 are held by other builders). Built on main `0b67a68b18`, whose journal ends at
`10270_ai_team_settings` (index `13670`). Every lower five-digit migration that ships must reach an installation before this
one, since a lower number arriving after a higher one is applied would be silently skipped. Admission must recheck both
installations' watermarks, ordered applied hashes and every competing reservation. Applies as the restricted owner.

Additive: one new table `benefit_period_snapshot` (write-once; only `replaced_at` changes) with two indexes, row security
enabled (not forced, as its sibling `leave_entitlement_recalc_audit`), three policies (administrator read for the employments
they see, administrator insert, replaced-only update) and grants (SELECT, INSERT; UPDATE of `replaced_at` only; no DELETE).
No foreign key beyond the tenant. No existing table, row, policy, function or grant changes, and no backfill.
This entry carries no deployment authority.

# AI-native phase 1: an AI Centre team's settings, 20 December 2026

Reserve `10270_ai_team_settings`, journal index `13670`, timestamp `1795495010270`, SQL SHA-256
`ad4f8e79912b6bac351966dffeb99e2f4bfef53fcc800b656f46180a4af77851`. Five-digit numbering. Built on main `77bf2d9fd8`, whose journal
ends at `10260_leave_cc_names_helper` (index `13660`). It must reach an installation after 10250 and 10260. Number reserved by the
release coordinator on 20 December 2026.

Additive: two new tables, `ai_team_setting` (a team's autonomy choice) and `ai_team_member` (its people and their duty),
with forced row security, grants and the 9520 person-only trigger. No existing table, row, policy or function changes.
Source reservation only; it carries no deployment authority.

# AI-native phase 0 follow-ups: the leave copy email names the AI helper, 20 December 2026

Reserve `10260_leave_cc_names_helper`, journal index `13660`, timestamp `1795495010260`, SQL SHA-256
`a92ca6464df11e17426e4ea3b4e565a86308fe81c76e11bee80733464d1108ce`. Five-digit numbering. Built on main `997a6c8b4d`, whose journal
ends at `10240_information_documents_history_set` (index `13640`). A scan of main and 368 recent remote branches found no other claim.

Replaces the body of `app.leave_approval_cc_enqueue()` only: an event the Leave helper wrote under its mandate names
"Leave helper" where it said "System". Guarded by the exact 8970 body. No table, data, policy, trigger or grant changes.
Source reservation only; it carries no deployment authority.

# Employee import: Group structure tags of a group of hires in one statement (access sweep Part 1.2 follow-up), 20 December 2026

Reserve `10250_import_tag_set`, journal index `13650`, timestamp `1795495010250`, SQL SHA-256
`29c993e7084e1a435fac48496adfe8c9d667c568ede947c5773f2b99cfed17bf`. PROVISIONAL: the number is to be confirmed by the
release coordinator. Built on main `8b0d69853c`; applies after 10240 (`10240_information_documents_history_set`, never amended). Every lower
five-digit migration that ships must reach an installation before this one, since a lower number arriving after a higher
one is applied would be silently skipped. Admission must recheck both installations' watermarks, ordered applied hashes
and every competing reservation. Applies as the restricted owner (the owner of `assignment` and of the functions).

Trigger functions and triggers only: `app.company_org_assignment_record()` (6431) restated with one early return, two new
private functions (`app.company_org_assignment_framed`, `app.company_org_assignment_record_rows`), and the assignment
trigger split into its INSERT and UPDATE parts beside a new statement trigger. The migration stops if the installed
6431 bodies or the trigger differ. No table, column, index, policy, application grant or existing row changes. This entry
carries no deployment authority.

# Access sweep Part 1.3: retained documents ask the payroll history set once, 20 December 2026

Reserve `10240_information_documents_history_set`, journal index `13640`, timestamp `1795495010240`, SQL SHA-256
`c546f0f713eae953c604ff1407e185d3eadf3abe3a37f5108b9e3d9837de80a4`. Five-digit numbering. Built on main `8b0d69853c`, whose journal
ends at `10230_holiday_set` (index `13630`). A scan of main and 337 recent remote branches found no other claim.

Replaces the body of `app.information_payslip_documents(uuid[],integer,integer,text,uuid,boolean)` only: the 7200
statement with its per-document `app.payroll_history_effective` call replaced by the expression the payslip policy
already uses (7490). Guarded by the exact 7200 body. No table, data, policy or grant changes, and no new read switch.
Source reservation only; it carries no deployment authority.

# System Configuration > Holiday: one holiday for several states (board 2f9fa1de, stage 1), 20 December 2026

Reserve `10230_holiday_set`, journal index `13630`, timestamp `1795495010230`, SQL SHA-256
`2b13c1b77ce2bbccb399daa78a894b7155290bc987eef038f357954deb76c36d`. PROVISIONAL: the number is to be confirmed by the
release coordinator. Built on `05446529b7` (PR 578, board 0c726f32), which sits on main `805657369a`; applies after
10220 (`10220_holiday_pack_load`, never amended). Every lower five-digit migration that ships must reach an installation
before this one, since a lower number arriving after a higher one is applied would be silently skipped. Admission must
recheck both installations' watermarks, ordered applied hashes and every competing reservation. Applies as the
restricted owner (the owner of `holiday`, which may add a column and hold its own trigger).

Additive: one nullable column `holiday.holiday_set_id` (uuid) and one index `holiday_set_idx` on
(`tenant_id`, `holiday_set_id`). No grant, policy, constraint, function or trigger definition changes. One set-based
backfill: state rows sharing tenant, country, date, name, holiday type, company and Holiday Group, with more than one
state, get one new set id per group; every other row stays NULL (a set of its own row). The 0547 re-queue trigger
`replacement_holiday_dirty` is disabled for the backfill only and enabled again in the same migration, because the
backfill changes no date or scope and would otherwise re-queue every employment once per updated row. This entry
carries no deployment authority.

# System Configuration > Holiday: load the Malaysia public holiday calendar (board 0c726f32), 19 December 2026

Reserve `10220_holiday_pack_load`, journal index `13620`, timestamp `1795495010220`, SQL SHA-256
`4d2651517c388810ef7cc6bf3637004fabbb2f9033447948166ff8d945014f26`. Number confirmed by the release coordinator on 19
December 2026 for this item only. Built on main `805657369a`, after 10210 (`10210_payroll_txn_submission_answers`, never
amended). Every lower five-digit migration that ships must reach an installation before this one, since a lower number
arriving after a higher one is applied would be silently skipped. Admission must recheck both installations' watermarks,
ordered applied hashes and every competing reservation. Applies as the restricted owner.

Additive: one `bulk_job_kind` row and nothing else (owner decision, 19 December 2026: "one small migration, job type
only"; the replacement-holiday re-queue trigger of 0547 is unchanged). Kind `holiday_pack_load`, no Import History
scope (`scope_kind` NULL), exclusive per tenant (one load at a time), input
`{"country":"string","year":"number","alsoTickGroupIds":"array?"}` at most 4,096 bytes, `finalize_owner` false. No
table, column, index, policy, function or grant changes and no existing row is written. The handler
(core/holiday-pack-load.ts) runs in the default worker lane; it needs the signed import-worker upgrade at release so a
live worker advertises the kind (until then admission answers "still being installed" and queues nothing). This entry
carries no deployment authority.

# Payroll Transaction Submission: the owner's answers (board 6e7d2d2f), 19 December 2026

Reserve `10210_payroll_txn_submission_answers`, journal index `13610`, timestamp `1795495010210`, SQL SHA-256
`cd241118cd7ad91289cf6d909cbbe6c6ebdfc791a6c7f7a3dd855cb6d21b1db0`. Number granted by the release coordinator on 19 December 2026 for this item only
(10190 and 10200 belong to batch13; this one ships in batch14). Built on main `20a9b41cc5`; merged with main `5fde2f535a` (batch13), whose
journal ends at `10200_attendance_breakdown_export` (index `13600`), so it applies after 10180 (applied on staging, never
amended), 10190 and 10200. Every lower five-digit migration that ships must reach an installation before this one, since
a lower number arriving after a higher one is applied would be silently skipped. Admission must recheck both
installations' watermarks, ordered applied hashes and every competing reservation. Applies as the restricted owner.

Additive, with three guard functions restated in place. One new table, `payroll_txn_submission_setting` (a company's
optional monthly cut-off day, 1 to 31; row security enabled; `ai_hr_app` SELECT, INSERT, UPDATE; read by the company's
submitters, reviewers and payroll administrators, written by its payroll administrators as themselves; composite
company/tenant key). New nullable or defaulted columns, no backfill: on `payroll_txn_submission` `late` (default
false), `cutoff_on`, `import_job_id` and `purged_at`, with a partial retention index; on
`payroll_txn_submission_line` `duplicate_of_submission_id`, `duplicate_of_reference` and `duplicate_of_txn_id`, with
an (employment, Pay Item) index. One new SECURITY DEFINER function, `app.payroll_txn_submission_duplicates(uuid)`
(pinned search path, PUBLIC revoked, `ai_hr_app` executes, no access primitive called): for the caller's own
submission in a company they may submit for, each row's first match by employee, Pay Item and amount (or quantity)
among other sent submissions of the same company and month and the month's Individual Transaction rows, one statement.
The three 10180 guards are restated: `late`/`cutoff_on` change only when the submitter sends; the owner connection with
no login may stamp `purged_at` (blanking the free text) and delete a submission's rows and attachments (the nightly
seven-year retention step in scripts/review-sweep.ts); a purged header never changes again. One new `bulk_job_kind` row,
`payroll_txn_submission_import` (exclusive per creator, input `{"submissionId":"string"}` at most 1,024 bytes); it needs
the signed import-worker upgrade at release. The setting table holds configuration, not a review decision, so like the
10180 grant and reviewer tables it carries no agent-acting trigger. This entry carries no deployment authority.

# Leave Settings > Leave Reasons (board f03e1456, renumbered from 10160), 19 December 2026

Reserve `10190_leave_reason`, journal index `13590`, timestamp `1795495010190`, SQL SHA-256
`013616b1fa538c5ae1a2c6a86c50ac0658e40542579a58e2a9887cf620ba864f` (bytes unchanged from the 10160 reservation; the
header comment still says "Number 10160 (journal index 13560, when 1795495010160)"). Number allocated by the release
coordinator on 19 December 2026 for the combined staging release. Renumbered from `10160_leave_reason` (index `13560`,
timestamp `1795495010160`, never applied anywhere, now released), itself first built as `10130`, because main
`a11cfba011` carries `10160_support_ticket_email` (index `13560`) and `10170_leave_type_min_days_per_application`
(index `13570`), both applied on staging, and `10180` is reserved for another item. Merged onto main `a11cfba011`,
whose journal ends at `10170_leave_type_min_days_per_application`; this entry follows it, and index `13580` is left
free for `10180`. Every lower five-digit migration that ships, `10180` included, must reach an installation before this
one: a lower number arriving after a higher one is applied would be silently skipped. Admission must recheck both
installations' watermarks, ordered applied hashes and every competing reservation. Applies as the restricted owner.

One new table and one nullable column. `leave_reason` gets SELECT, INSERT and UPDATE for the application role (no
DELETE or TRUNCATE), row security on and not forced, and three policies (tenant read; administrator insert and
update). `leave_request` gains `leave_reason_id uuid` with the composite foreign key `leave_request_leave_reason_fk`
to `leave_reason (id, tenant_id)`: adding a nullable column without a default and a foreign key that every existing
row (all NULL) satisfies, under `lock_timeout` 5s. No index on the new column, no backfill, and no application data
is written. `10140_leave_on_behalf` also adds nullable columns to `leave_request`; neither migration reads or
constrains the other's columns. Timed by `test/leave-reasons-10190-scale.test.ts`. ADR:
`docs/adr/2026-12-18-leave-reasons.md`. This entry carries no deployment authority.

# Attendance Breakdown export (board 383bf151, PR 573), 18 December 2026

Reserve `10200_attendance_breakdown_export`, journal index `13600`, timestamp `1795495010200`, SQL SHA-256
`7a784565f374a2a99f04a03169f7aba1c3a5dd7e4896d82376103af11bd26fad`. Number allocated by the release coordinator for the combined staging release; first
proposed by the builder as `10170_attendance_breakdown_export` (index `13570`, timestamp
`1795495010170`), renumbered because main's `10170_leave_type_min_days_per_application` was applied on staging first.
Only the file name changed; the SQL bytes are those of the proposal, which was never applied anywhere. Built on main
`a11cfba011`, whose journal ends at `10170_leave_type_min_days_per_application` (index `13570`). Competing reservations:
`10180` (reserved) and `10190` (PR 569) are lower and not yet on main; they and every other lower five-digit migration
that ships must reach an installation before this one: a lower number arriving after a higher one is applied would be
silently skipped. Admission must recheck both installations' watermarks, ordered applied hashes and every competing
reservation. Applies as the restricted owner.

One `bulk_job_kind` row (`attendance_breakdown_export`, creator-exclusive, input `{from, to, locale}`, 4 KB), one new
private table `app.attendance_breakdown_export_part` (RLS enabled, PUBLIC and `ai_hr_app` revoked, parts of at most
256 KiB that expire after a day) with an expiry index, and two SECURITY DEFINER functions with search path
`pg_catalog, public, pg_temp`, PUBLIC revoked and `ai_hr_app` executing, modelled on 6980 and 8930:
`app.attendance_breakdown_export_store(uuid,integer,bytea)` (only the finalizing job, only its creator through
`app.bulk_job_access`, only while the session matches the live principal) and
`app.attendance_breakdown_export_read(uuid,integer)` (only the creator, only a completed job, only while the session
matches the live principal and every company named in the receipt's `amountCompanyIds` is still in the creator's
`app.payroll_admin_company_ids()`, read once per statement). The company gate is the screen's administrator door,
checked by the application in each step's transaction and by the download route. Neither definer calls a per-row
access primitive of the read-cost ratchet. No existing table, column,
constraint, policy or grant changes, and no application data is written. This entry carries no deployment authority.

# Payroll Transaction Submission for non-HR users, stage 1 (board 6e7d2d2f), 18 December 2026

Reserve `10180_payroll_txn_submission`, journal index `13580`, timestamp `1795495010180`, SQL SHA-256
`7b68e63d5406906868e3af50b5223ce4af7aa9042cf48dfb5bfecef27b9a051f`. Number granted by the release coordinator on 18
December 2026 for this item only. Built on main `d5a2b04351`; merged with main `a11cfba011`, whose journal ends at
`10170_leave_type_min_days_per_application` (index `13570`), so it applies after 10130, 10140, 10150, 10160 and 10170.
Every lower five-digit migration that ships must reach an installation before this one, since a lower number
arriving after a higher one is applied would be silently skipped. Admission must recheck both installations'
watermarks, ordered applied hashes and every competing reservation. Applies as the restricted owner.

Additive only: no existing table, column, constraint, policy, function or grant changes, and no existing row is
written apart from one new `bulk_job_kind` row (`payroll_txn_submission_transfer`, no exclusivity, input
`{"submissionId":"string"}` at most 1,024 bytes). Eight new tables, each with row security enabled and explicit grants
to `ai_hr_app`: `payroll_txn_submitter_grant` and `payroll_txn_submitter_pay_item` (who may submit for a company and
with which Pay Items), `payroll_txn_submission_reviewer`, `payroll_txn_submission`, `payroll_txn_submission_line`,
`payroll_txn_submission_line_version` (each submitted round's rows, kept), `payroll_txn_submission_attachment` and
`payroll_txn_submission_action` (history; counts and reasons, never an amount). Children carry a composite key to
their submission (id, tenant, company, submitter); company keys are composite with the tenant. Policies name only the
caller's own rows or `= any ((select app.<fn>())::uuid[])` of `app.payroll_txn_submit_company_ids()`,
`app.payroll_txn_review_company_ids()` (both new) and `app.payroll_admin_company_ids()` (8210), each an InitPlan.

New SECURITY DEFINER functions (pinned search path, PUBLIC revoked, `ai_hr_app` executes, no access primitive called):
the two company sets above (the caller's active grants / reviewer rows); `app.payroll_txn_submitter_employees(uuid,
text,text,text[],uuid[],integer)`, the submitter lookup, which returns only employment id, Employee ID, name and whether
the employment covers the month, for a company the caller holds an active grant for, at most 2,000 rows (30 for a
search), with the person and period facts (end, creation order, hire date) the shared Employee ID resolver chooses a
period by (board a1412a3d); and `app.payroll_txn_submission_next_seq(integer)`, the reference counter under a per-tenant, per-year
advisory lock; and `app.payroll_txn_submission_notice_recipients(uuid)`, the in-app notice audience of one submission
event (the company's reviewer rows on Submitted/Resubmitted, else the submitter, each at its current employment; a
transfer only when its payload says the status changed). Invoker-rights guard triggers enforce the status machine (version must advance by one), lock the rows
once submitted (a reviewer may only stamp an untransferred row's transfer result), and keep attachments append-only
after the first submission. `payroll_txn_submission` and `payroll_txn_submission_action` (the review decisions) carry
9520's `a_ai_agent_no_decision('any')` trigger, so an AI agent's acting session can never write them. Writers reviewed: only core/payroll-txn-submission.ts and
core/payroll-txn-submission-transfer.ts write these tables; Individual Transaction rows are written through its own
writer (source `submission`, source_ref the row id, the existing unique index `payroll_individual_txn_source_ref_uq`).
The transfer job kind needs the signed import-worker upgrade at release. This entry carries no deployment authority.

# Leave type Step 1 application rules: Minimum days per application (board 0a9934e0 stage 1), 18 December 2026

Reserve `10170_leave_type_min_days_per_application`, journal index `13570`, timestamp `1795495010170`, SQL SHA-256
`a1eed652cdf21034edba52eb301c233a08bfccc59ede4d96c201b3c4f2aa95a9`. Number granted by the release coordinator on 18
December 2026. Built on main `d5a2b04351`, whose journal ends at `10120_payroll_tax_basis_job_log` (index `13520`).
Every lower five-digit migration that ships must reach an installation before this one: a lower number arriving after a
higher one is applied would be silently skipped. Admission must recheck both installations' watermarks, ordered applied
hashes and every competing reservation. Applies as the restricted owner.

One nullable column, `leave_type.min_days_per_application numeric(6,2)`, with
`leave_type_min_days_per_application_check` (NULL, or at least 0.5 and a multiple of 0.5). No default, rewrite or
backfill: NULL (no minimum) on every existing leave type. No table, function, policy, grant or company key changes.
Writers of `leave_type` reviewed (core/admin.ts, core/toil.ts, localization/my/provision.ts,
core/entitlement-template.ts, scripts/archive-duplicate-replacement-leave-type.ts): only `updateLeaveType` names the
column, and it validates the same rule first; every insert leaves it NULL. The rule-version trigger compares the whole
row, so a change to the minimum moves the type's `rule_version`.

# Support Tickets: ticket notices by email (board f092b402), 18 December 2026

Reserve `10160_support_ticket_email`, journal index `13560`, timestamp `1795495010160`, SQL SHA-256
`f7f53051cf8ae7a506a2a8cfea6267147f2c24641fdf33f34bc6450229ffaafe`. Granted by the release coordinator on 18 December 2026 (held free for this item). Built on branch
`claude/ticket-emails-f092b402`, stacked on `claude/ticket-answer-roles-132ddc4b` (10150) and PR 567 (10130), none yet on
main, so it applies after 10150. Applies as the restricted owner.

Owner 18 Dec 2026: opt-in like other email types. One new workflow email category, `support_tickets`:
`notification_email_policy_category_check` is restated with it (last restated in 0603) and
`app.notification_email_enqueue` is restated byte-for-byte from 0564 with the category added to its list.
`app.private_workflow_mail` is restated from 4200 with one branch: for the writer's five Support Tickets notices the
email text is the Ticket ID only, in the delivery's locale, and only when the recipient is the ticket's writer.
`app.assistant_module_action_review_complete` (0622, the Assistant's own email-preference completion check, which
requires one preference row per category) is restated with the category added to its fixed list.
Predecessors are checked (the three function bodies by md5, the constraint by its exact category set). No policy or
preference row is inserted: every customer's switch stays off and each person opts in through the existing
verified-identity consent.

Writers reviewed: `notification_email_policy` is written only by `saveNotificationEmailPolicy`, which writes one row per
category of `notificationPreferenceCategories` (now including `support_tickets`, so the migration must precede that
code, as for every release); existing rows all hold old categories, so the new constraint validates. Locks: ACCESS
EXCLUSIVE on `notification_email_policy` (small, per tenant) for the constraint swap under `lock_timeout` 5 s; catalogue
locks for the three functions. Tenant 1111: no row changes. This entry carries no deployment authority.

# Support Tickets: who answers (board 132ddc4b), 18 December 2026

Reserve `10150_support_ticket_answer_access`, journal index `13550`, timestamp `1795495010150`, SQL SHA-256
`c3a063b6a7ec87b98ee7469f4c17514a9224fe4dfd9c9de4b0714c7f44c54743`. Granted by the release coordinator on 18 December 2026. Built on branch `claude/ticket-desk-773bab8f` (PR 567,
`10130_support_tickets`, index `13530`, not yet on main), so it applies after 10130; main's journal ends at
`10120_payroll_tax_basis_job_log` (index `13520`). Applies as the restricted owner.

One company-scoped capability `support.ticket.answer` ("Answer support tickets", three bindings), granted (company
NULL) to every active `system_administrator` and `hr_admin` access group, so the same people answer on day one; no
configuration revision moves and no event is written (as 5773). `app.access_install_defaults` is restated byte-for-byte
from 3211 (predecessor checked by md5) with the capability added to the HR administrators' list. Four new functions:
`app.support_desk_company_ids()` (the caller's desk companies, granted to `ai_hr_app`), `app.support_ticket_answerers(uuid,uuid)`
(owner only), `app.support_ticket_answerer_ids(uuid)` and `app.support_ticket_desk_recipients(uuid)` (granted to
`ai_hr_app`; the recipients answer only the ticket's writer, the event's actor, someone who answers for its company or the
complete-tenant projector, `app.is_group_admin()`). The desk branches of eight 10130 policies (ticket read and desk update; message, attachment and history
read and insert) read `(SELECT app.support_desk_company_ids())` in place of `app.admin_company_ids()`; the writer's
branches and the ticket guard are unchanged. Timed by `test/support-tickets-10150-policy-timing.test.ts`.

Writers reviewed: `access_group_grant` is written by the Access configuration commit (`app.access_configuration_commit`)
and `app.access_install_defaults`; neither validates against a fixed capability list, and the new rows reference an
existing capability and existing groups. No table, column or constraint changes. Locks: ROW EXCLUSIVE on
`access_capability` and `access_group_grant` for the inserts; ALTER POLICY takes ACCESS EXCLUSIVE on the four Support
Tickets tables (new in 10130) for a moment, under `lock_timeout` 5 s. Tenant 1111 (76 companies): its two
administrator groups gain one grant each; no other row changes. This entry carries no deployment authority.

# Leave Request on Behalf and Approve on Behalf (board 60c7dca0), 18 December 2026

Reserve `10140_leave_on_behalf`, journal index `13540`, timestamp `1795495010140`, SQL SHA-256
`1d9be41c7f6613529a94ae250f169c8dd37582c42697b6cc6e47946789aaf9ad`. Number granted by the release coordinator on 18
December 2026. Built on main `d5a2b04351`, whose journal ends at `10120_payroll_tax_basis_job_log` (index `13520`).
Competing reservation: `10110` (PR 567, index `13510`) is lower and not yet on main; it and every other lower five-digit
migration that ships must reach an installation before this one: a lower number arriving after a higher one is applied
would be silently skipped. Admission must recheck both installations' watermarks, ordered applied hashes and every
competing reservation. Applies as the restricted owner.

Eight nullable columns, two CHECK constraints, one redefined and one new function; no table, policy or grant changes,
and no application data is written.
- `leave_request`: `submitted_by_user_id`, `submitted_by_employment_id` (who filed it when not the employee),
  `decided_acting_mode`, `decided_on_behalf_of_employment_id`, `decided_by_user_id` (how its final decision was taken).
  `leave_approval_step`: `acting_mode`, `on_behalf_of_employment_id`, `decided_by_user_id`. Foreign keys to `app_user`
  and `employment`; NULL on every existing row. Each table's CHECK admits NULL or `assigned`, `delegate`,
  `administrator`, `on_behalf`. Writers reviewed before the CHECKs: the submission insert, the approval-step insert, the
  decision updates (chain step, single-level, final approval and rejection, per-date), the chain rebuild on edit,
  cancellation and withdrawal, the partial-cancellation split insert and Leave History Data Import; only the decision
  writers write the new columns, with the four values. ADD COLUMN without a default rewrites nothing; `lock_timeout` 5 s.
- `app.approval_history_page` (7290) keeps its signature, rows, filters and order; its two on-behalf columns report the
  stored approver when the decision recorded a non-assigned acting mode, and keep the delegate-edge derivation for old
  rows. `app.own_leave_request_acting(uuid[])` returns, for leave requests the caller owns (the 0472 ownership rule),
  the submitter's name and each decision's acting mode and approver name. Both SECURITY DEFINER, STABLE, LANGUAGE sql,
  search path `pg_catalog, public, pg_temp`, PUBLIC revoked, `ai_hr_app` executes; neither calls an access primitive.
This entry carries no deployment authority.

# Support Tickets: the ticket loop (board 773bab8f stage 1), 17 December 2026

Reserve `10130_support_tickets`, journal index `13530`, timestamp `1795495010130`, SQL SHA-256
`7877bccae99b52db2bddbb1b49def721c3a05944baad06a274326a9b88ad8bc6`. First allocated as `10110` (index `13510`) by the
release coordinator on 17 December 2026; renumbered to `10130` by the coordinator on 18 December 2026 because
`10120_payroll_tax_basis_job_log` (PR 568) was applied on staging first, and a lower number arriving after a higher one
is applied would be silently skipped. Only the file name and the SQL's two header comment lines changed; the statements
are byte-for-byte those of `10110` (SHA-256 `f6bfe30f8fa990eab069bc7f7b154f5ee4249c0d78ef1e6b14e68572c5179903`), which
was never applied anywhere. Built on main `d5a2b04351` (staging batch8b), whose journal ends at
`10120_payroll_tax_basis_job_log` (index `13520`). Applies as the restricted owner.

Six new tables, all with RLS enabled (not forced, like the sibling tenant tables) and composite tenant keys:
`support_ticket` (one per ticket or draft; Ticket ID `TKT-YYYY-NNNNNN` given on submit), `support_ticket_counter`
(owner only, no application grant), and the append-only `support_ticket_message`, `support_ticket_attachment` and
`support_ticket_event` (application: SELECT and INSERT only), plus `support_ticket_upload` (a person's staged files).
Four functions: `app.support_ticket_guard()` (BEFORE INSERT OR UPDATE on `support_ticket`: numbering under the
counter row's lock, identity and content immutable after submit, the status machine),
`app.support_ticket_message_touch()`, `app.support_ticket_attachment_limit()` (five files a message, under an
advisory transaction lock) and `app.support_ticket_company_in_use(uuid)` (the company-reference check of
`core/company-refs.ts`). Every new policy reads the administration scope once per statement
(`company_id = ANY ((SELECT app.admin_company_ids())::uuid[])`); no policy calls a function with a column of the row.
Timed by `test/support-tickets-10130-policy-timing.test.ts`.

Writers reviewed: the new tables have no writer outside `core/support-tickets.ts` and the nightly sweep
(`packs/support-tickets/sweep.ts`, owner connection). No existing table, column, constraint, grant, policy or function
changes. Locks: `CREATE TABLE` and `CREATE INDEX` on new, empty tables only; the foreign keys take a SHARE ROW EXCLUSIVE
lock on `tenant`, `company`, `app_user`, `employment` and `feedback_request` for the length of the migration
transaction (no table scan: the new tables are empty). The module (`support_tickets`, default off, not billable) is a
catalogue row in `packs/catalog.ts`, approved by the owner on 17 December 2026. This entry carries no deployment
authority.

# Recalculate Income Tax: Preview Recalculation Log and employee search (board 8a648e1b, PR 568), 17 December 2026

Reserve `10120_payroll_tax_basis_job_log`, journal index `13520`, timestamp `1795495010120`, SQL SHA-256
`4e1e8a65715aea4ea10637946d20f38a94e670fffcb0b906366e07cf084a30be`. Number allocated by the release coordinator on 17
December 2026; the employee search was added to it on the owner's approval of the same day, before it was applied
anywhere. Built on main `27a0d2e6de`, whose journal ends at `10000_movement_check_replace_history` (index `13400`).
Main `d81e9c7962` (staging batch7b) since carries `10010`–`10040` and `10100` (indices `13410`–`13440`, `13500`), merged
below this entry in the journal. Competing reservation: `10110` (PR 567, index `13510`) is lower and not yet on main; it
and every other lower five-digit migration that ships must reach an installation before this one: a lower number arriving after
a higher one is applied would be silently skipped. Admission must recheck both installations' watermarks, ordered
applied hashes and every competing reservation. Applies as the restricted owner.

Two functions and one index; no table, column, constraint, policy or existing grant changes, and no application data
is written. The index goes through `online_migration.index_or_defer` (2103): built inline while `bulk_job` is under
8 MB, otherwise one `online_migration.deferred_index` row is recorded and `scripts/post-migrate-online.ts` builds it
with CREATE INDEX CONCURRENTLY after the migration.
Both functions are SECURITY DEFINER, STABLE, LANGUAGE sql, search path `pg_catalog, public, pg_temp`, PUBLIC revoked,
`ai_hr_app` executes; both require a current principal, compute the caller's permitted companies once from the
session tenant's unarchived companies through `app.payroll_tax_basis_permission` (never from a client list), page by
keyset with the limit enforced in SQL, and call no access primitive.

- `app.payroll_tax_basis_job_log(timestamptz,uuid,integer)` lists `payroll_tax_basis_group` jobs, whoever started
  them, whose every company the caller may view; at most 51 rows by `(created_at, id)`. It returns job state, times,
  step counts, preview or recalculation, recorded counts, year, final month, scope, the permitted companies' names, the
  submitter's name, whether the caller submitted it and whether it was confirmed; never an employee identifier,
  preview, step payload, error text or input. `bulk_job` row security stays creator-only, so opening, confirming and
  refreshing a job still need the submitter.
- `app.payroll_tax_basis_subject_search(uuid[],text,text,uuid,uuid,integer)` is the history part of Selected
  Employees' search and replaces the page-by-page preload of 7011 (`app.payroll_tax_basis_subject_page`, left
  installed, no longer called by the application). For a 2 to 120 character term it returns each employment whose
  Employee ID or name contains it, with each company (view and recalculate permitted; a client company list only
  narrows) that paid it an effective, visible payslip of a processed or closed run (one
  `app.payroll_history_effective_ids` call over every candidate); at most 30 rows by (Employee ID in C collation,
  company, employment). It returns the employment, company, Employee ID and name only.

The partial index `bulk_job_tax_basis_log` (`tenant_id, created_at DESC, id DESC` where
`kind='payroll_tax_basis_group'`, precedent 7570) is the migration's last statement; it takes SHARE on `bulk_job` for
the build and waits at most 5 s for that lock. This entry carries no deployment authority.

# Individual import: stage timing and Stop Import (board 3da1419c stage 1), 17 December 2026

Reserve `10100_individual_import_stop_timing`, journal index `13500`, timestamp `1795495010100`, SQL SHA-256
`1440a23988345e1e7ddf7eccc9c0e831f217a71b6b592d143883ce7649d8043e`. Merged onto main `27a0d2e6de` (which carries the
Individual import speed fix, PR 562, no migration), whose journal ends at `10000_movement_check_replace_history`
(index `13400`, timestamp `1795495010000`); 10100 is above that tail and unused on main. Allocated by the release coordinator on 17
December. Competing reservations: `10010`–`10040` on the leave chain (BOARD 3's block `10020`–`10060`), `10050`–`10090`
held by the release coordinator, and `10110` given to board 773bab8f; this entry uses none of them. Every lower five-digit migration that ships must reach an installation before this one:
a lower number arriving after a higher one is applied would be silently skipped. Admission must recheck both
installations' watermarks, ordered applied hashes and every competing reservation. Applies as the restricted owner.

`payroll_individual_import_job` gains six nullable columns with no default (no rewrite, no backfill; NULL on every
existing batch): `confirmed_at`, `import_started_at`, `cancel_requested_at`, `cancel_requested_by`, `cancelled_at`
and `metrics` (a bounded jsonb object, at most 2 KB, checked on the new column only). The ADD COLUMN step waits at
most 5 s for its lock. A BEFORE UPDATE OF state-and-the-new-columns trigger (owner-only function
`app.payroll_individual_import_job_confirmed_at()`) stamps `confirmed_at` on the creator's ready -> confirmed update,
so the application gets no column grant, and refuses (42501) any change `ai_hr_app` itself makes to the six new
columns, which default privileges could otherwise allow inside the confirm update. `app.payroll_individual_import_request_cancel(uuid)` (SECURITY DEFINER,
pinned search path, PUBLIC revoked, `ai_hr_app` executes) records the creator's stop request once for a pending,
validating, confirmed or importing batch; it calls no access primitive (the caller proves company scope through the
job's row-security read in the same transaction). Writers of the table reviewed: the submit insert and the confirm
update (`core/individual-import-job.ts`), the worker (owner), `app.payroll_individual_import_request_revert` (7140)
and the new definer. No existing column, constraint, policy or grant changes. This entry carries no deployment
authority.

# Entitlement tables own their selection (board 16282297 phase A), 17 December 2026

Reserve `10040_entitlement_selection_members`, journal index `13440`, timestamp `1795495010040`, SQL SHA-256
`ef3a70803279a552a415c1c0b92c65412ada829ee47d5d83f925a8e641aabf4f`. Five-digit numbering (index = number + 3400,
timestamp = 1795495000000 + number). Built on main `9fef8addf5`, whose journal ends at
`10000_movement_check_replace_history` (index `13400`). Competing reservations, named so admission can recheck them:
`10010` (another session), and BOARD 3's block `10020`–`10060`, of which `10020` and `10030` belong to two other BOARD 3
builders and `10040` is this one. Index `13420` is left unused by this entry. Phase B stacks this branch on 030d6d8d,
so its journal runs `10030_leave_type_category` (index `13430`) then `10040`. A lower number that arrives after this one
is applied would be silently skipped, so `10010` and `10020` must reach every installation before `10040`, or be
renumbered above it. Applies as the restricted owner.

Adds `entitlement_eligibility_rule.selection_mode` (`'criteria'` | `'named'`, NOT NULL DEFAULT `'criteria'`, so every
existing rule is backfilled to `'criteria'` by the default), a unique index on `(id, tenant_id)` for the composite
foreign key, and the new table `entitlement_eligibility_member` (tenant_id, rule_id → the rule VERSION, employment_id;
composite foreign keys with ON DELETE CASCADE; unique (rule_id, employment_id); index (tenant_id, employment_id)) with
grants copied from the sibling and RLS (tenant read; admin write), not FORCED because its siblings are not. Writers
reviewed: only `core/entitlement-selection.ts` writes the member table; rule writers are unchanged apart from
`updateEligibilityRule` refusing named rules. Timing evidence: `test/entitlement-selection-10040-policy-timing.test.ts`
(registered in `test/read-cost-ratchets/policy-rewrite-evidence.json`).

# Leave type categories (board 030d6d8d), 17 December 2026

Reserve `10030_leave_type_category`, journal index `13430`, timestamp `1795495010030`, SQL SHA-256
`bfa8ee06a741ff7fb711a3c8178d7606e0dcf5eaf6ccb3533bbf966ee9274c45`. Allocated from BOARD 3's reservation `10020`-`10060`.
Built on main `9fef8addf5`, whose journal ends at `10000_movement_check_replace_history` (index `13400`). Competing
reservations at allocation: `10010` (another session, not landed) and `10020` (board 2e1666ba, index `13420`, not
landed; that index is left free here). Whichever reaches an installation first decides the order: a lower number
arriving after `10030` is applied there would be silently skipped, so it would have to be renumbered above `10030`.
Admission must recheck both installations' watermarks, ordered applied hashes and every competing reservation. Applies
as the restricted owner.

Adds `leave_type.category` (`text`, then `NOT NULL` with `CHECK leave_type_category_check` over `statutory`,
`operational`, `special_event`, `extended`) and places every existing row, archived included, in one set-based UPDATE by
`app.leave_type_category_rule(role, name)` (role, then name keywords, else `operational`; the rule of
`lib/leave-category.ts`); a NOTICE gives the counts per category and per rule and names each fallback row. Replaces
9500's `leave_type_rule_version` trigger in place so a category-only change does not move `rule_version`, and adds the
`BEFORE INSERT` trigger `leave_type_category_fill` (fills a NULL category from the same rule) so the previous release's
writers stay correct during the window and after a code rollback. `ai_hr_app` may execute the rule function (the fill
trigger is SECURITY INVOKER); `PUBLIC` may execute neither. No table grant or policy changes. Writers of `leave_type`
reviewed: `createLeaveType` (requires the category), `seedReferenceDataMY` and `ensureReplacementLeaveType` (name it
through `leaveCategoryFor`), `updateLeaveType` and the other update paths (never write it), test fixtures (the fill
trigger). Locks: `ADD COLUMN` takes `leave_type`'s ACCESS EXCLUSIVE lock until commit, `lock_timeout` 5 s; one small
table (56 rows on staging). ADR `docs/adr/2026-12-17-leave-type-category.md`. This entry carries no deployment
authority.

# Leave Type: Leave Cycle without "Company default" (board 2e1666ba, plan revision 4), 17 December 2026

Reserve `10020_leave_type_cycle_from_company`, journal index `13420`, timestamp `1795495010020`, SQL SHA-256
`fe3f9387a288a8c3342bf99a09cc92895b8d3f327d1a9650019cf47512f83acb`. Number given by BOARD 3, which holds
`10020`–`10060`. Built on `9fef8addf5`, whose journal ends at `10000_movement_check_replace_history` (index `13400`).
Competing reservation: `10010` belongs to another session and has not landed; index `13410` is kept for it, so this
branch's journal jumps from `13400` to `13420` (deliberate, as in the entries below). `10010` must reach every
installation before this one, or never be used: a lower number arriving after a higher one is applied would be
silently skipped. Admission must recheck both installations' watermarks, ordered applied hashes and every competing
reservation. Applies as the restricted owner.

A set-based backfill, nothing else: per tenant, when every company stores the same `company.leave_cycle` and it is
`calendar` or `anniversary`, each `leave_type` row whose `year_cycle_override` is NULL gets `c2c` or `a2a`, archived
types included. That is the cycle NULL already resolved to (`resolveLeaveYearCycle`), so no balance moves. Mixed
tenants and tenants without a company keep NULL; the editor asks HR to choose. Counts go to the deploy log as NOTICEs.
A read-only preflight refuses if row security is forced on `leave_type` or `company`. Writers of
`year_cycle_override` reviewed (listed in the file header). No new table, column, constraint, grant, policy or
function. ADR `docs/adr/2026-12-17-leave-cycle-and-credit-day.md`. This entry carries no deployment authority.

# Access sweep Part 1.2 follow-up: the step's mode installs the bodies, 17 December 2026

Proposed `10010_access_admin_scope_mode_bodies`, journal index `13410`, timestamp `1795495010010` (the five-digit
formulas). `10000` (movement import) is on main; 10010 follows it in the journal. Not yet accepted by the release coordinator
(ORCHESTRATOR): this entry records the request, not a reservation, until it is.

- **Branch.** `claude/access-admin-scope-mode-bodies`, with main `9fef8addf5` merged in (PR 543's numbering, 9660,
  9680, 9690 and 10000 all on main).
- **Ordering.** After `9660` (it refuses unless 9660's bodies are installed as reviewed) and after BOARD 2's `9680` and
  `9690`, as every five-digit migration. Admission must recheck both installations' watermarks and ordered applied
  hashes. Staging has 9660 at `shadow`; production has no 9660, which stays out of production packages until this lands.
- **SHA-256.** Recorded in `test/helpers/approved-upgrade.ts`. It changes until 10010 is applied anywhere.
- **Content.** Function bodies and two owner policies restated (`admin_scope_serving`,
  `company_organisation_source_epoch`); one new owner-only function; 9660's two PL/pgSQL workers dropped. No table,
  key or data change. Installs the bodies for the step's current mode: on staging at `shadow`, the previous bodies.
  Applies as the restricted owner.

# Movement import: remove all existing Movement events before import (board 0fa3eb53 step 1), 16 December 2026

Reserve `10000_movement_check_replace_history`, journal index `13400`, timestamp `1795495010000`, SQL SHA-256
`931ce2e1f7c2666e7bc907a2c2c70b9b60c07fd67d2962bf0b53de74c9cc7617`. The first five-digit number, by the owner decision
of 16 December 2026 (entry below; index = number + 3400, timestamp = 1795495000000 + number). Rebuilt on main
`3820da13b7`, whose journal ends at `9690_employee_code_one_person` (index `13090`), with PR 543 (five-digit
numbering) and PR 545 merged in. `9680` (PR 541) and `9690` (PR 542) are on main and on staging since 17 December;
they must reach every installation before this one: a lower number arriving after a higher one is applied would be
silently skipped. `9670` is not used. Admission must recheck both installations' watermarks, ordered applied hashes
and every competing reservation. Applies as the restricted owner.

A one-row `bulk_job_kind` UPDATE, nothing else: the `movement_check` kind's `input_shape` gains the optional key
`replaceHistory` (`boolean?`), so a check started with "Remove all existing Movement events before import" ticked can
carry it; `app.bulk_job_input_conforms` still refuses any other key or type. The `movement_import` kind is unchanged:
the commit takes the option only from the attempt's sealed plan. Writers of `bulk_job_kind` reviewed: migrations only
(5013, 5077 and the later kind rows); no application writer. No new table, column, constraint, grant, policy or
function. Before it is applied, a web that sends the key would have its check refused by the input shape (the release
applies migrations first); an older worker ignores the key, and its check seals no replace (ADR
`docs/adr/2026-12-16-movement-import-replace.md`). This entry carries no deployment authority.

# Numbering continues at 10000 with five-digit tags (owner decision), 16 December 2026

Owner decision of 16 December 2026, recorded in ADR `docs/adr/2026-12-16-migration-numbering-five-digit.md`. New
migrations take five-digit tags from `10000`, in steps of ten. They keep the two formulas every entry has followed
since 7200: journal index = number + 3400, and timestamp = 1795495000000 + number. The first one is `10000_<name>`,
index `13400`, timestamp `1795495010000`.

9700–9999 are retired for good. November 2026's unallocated drafts in that range (46 files, 9730–9995) were all
renumbered and never applied. But 43 of those names still sat on 55 branch tips on 16 December, and all are in
history, so the numbers are not free. Where an entry below says "never at 9700 or above", read "never 9700–9999".

The last four-digit migrations keep their numbers: `9660` (PR 539), `9680` (board 3c2cbc4e) and `9690` (board
a1412a3d), all on main by 17 December. Each must reach every installation before the first five-digit migration.
`9670` is no longer usable: an appended entry must sit above `9690`. `9691`–`9699` and index `13020` (9620) stay
unused, so the next number is `10000` (reserved by board 0fa3eb53 step 1, entry above).

`.github/ci/check-migration-order.mjs` now refuses, for entries appended to a numbered base:
- a tag that is not `<number>_<snake_case_name>`;
- a number in 9700–9999;
- an index or timestamp that does not follow the two formulas.

`scripts/ai-agent-source-scope.mjs` accepts five-digit names, so an AI-named migration stays in the AI source digest.

The installer (drizzle) follows journal order and `when`, and never reads the tag's digits. A lexical file listing puts
`10000_…` before `2000_…`. That is harmless: nothing orders migrations by file name. Admission is unchanged: recheck
both installations' watermarks, ordered applied hashes and every competing reservation, because a lower number
arriving after a higher one is applied would be silently skipped. Migrations apply as the restricted owner. This entry
reserves no number and carries no deployment authority.

# Personnel: one person per Employee ID, Rehired keeps the previous ID (board a1412a3d), 16 December 2026

Reserve `9690_employee_code_one_person`, journal index `13090`, timestamp `1795495009690`, SQL SHA-256
`b37f65c009e77c75a36aebb25fe90cff5155ef53b9f2b580c1942ebe3883896a`. Provisional: number, index and timestamp given by
the staging release coordinator on 16 December 2026. Built on main `7638305bc1`, whose journal ends at
`9640_leave_entitlement_rounding_one_setting` (index `13040`). Competing reservations: `9660` (PR 539) and `9680`
(board 3c2cbc4e), indexes `13060` and `13080` kept for them; until they land, this branch's journal jumps from `13040`
to `13090` (deliberate, as in the entries below). `9620` must never be used. Admission must recheck both
installations' watermarks, ordered applied hashes and every competing reservation: a lower number arriving after a
higher one is applied would be silently skipped. Applies as the restricted owner.

Replaces `employment_employee_code_uq` (0003, UNIQUE (tenant_id, employee_code)) with
`employment_employee_code_person_ex` (EXCLUDE USING gist (tenant_id WITH =, employee_code WITH =, person_id WITH <>)
WHERE (employee_code IS NOT NULL AND person_id IS NOT NULL); btree_gist from 0001) and a plain btree `employment_employee_code_idx` on the same columns; drops and re-creates
`app.employee_code_claim` with a defaulted fifth parameter `p_same_person` (preflight pins the 5001 body,
`12dbe678...3576`; owner, SECURITY DEFINER, search_path and the `ai_hr_app` grant restated); restates
`app.probation_form_import` (pinned 5762 body `c7d77af6...0662`, three anchor edits: newest period, distinct people).
Preflight refuses (55000) when btree_gist, the reviewed unique index or either pinned body is missing. Every existing
row satisfies the new rule. Writers of `employment.employee_code` reviewed: `hireEmployee` (claim; Rehired Keep
passes the person), the employee import and staged job, drafts, `app.access_workforce_set_employee_code`, the assistant
Employee ID maintenance (all claim without a person: unchanged) and the void writers (0676, 5010, 5012, 5062, 5064,
5695, setting NULL). No new table, column, policy or grant. Locks: `lock_timeout` 5s; `CREATE INDEX` takes SHARE and
`ADD CONSTRAINT ... EXCLUDE` / `DROP INDEX` take ACCESS EXCLUSIVE on `employment`, held until the release's migration
transaction commits (an exclusion constraint cannot be built CONCURRENTLY); these are the migration's last statements.
Measured on CI (run 49800791351): exclusion (gist) build 1,705 ms on 30,500 employments, btree 54 ms; about 0.2 s at
staging's 3,029. The partial predicate (17 December 2026, after the batch4 gate, run 49828604568) keeps the gist for
enforcement only: without it person lookups planned on the gist and three read budgets broke (see the 9690 header);
its build measured 1,791 ms against 1,831 ms for the full gist (run 49842138048). The SHA-256 above is the revised
file; 9690 had not been applied anywhere. NOT negligible at scale: read the production employment count first and, above about 10,000, plan the
release for a quiet window (ADR `docs/adr/2026-12-16-rehire-keep-employee-id.md`, "Release"). Do not combine 9690 with
a slow migration in one release. This entry carries no deployment authority.

# Statutory: the authorised signatory's one shared owner (board 3c2cbc4e), 16 December 2026 (provisional source only)

Reserve `9680_statutory_signatory_officer`, journal index `13080`, timestamp `1795495009680`, SQL SHA-256
`106db6ed07ff4161f98ff7fa8127697c11c03f87e64f2fe5a11a49f89ca0ed9a`. Number, index and timestamp given by the staging
release coordinator on 16 December 2026. Built on main `7638305bc1`, whose journal ends at
`9640_leave_entitlement_rounding_one_setting` (index `13040`). Competing numbers: PR 539's
`9660_access_admin_scope_fast_path` (index `13060`, below this one and releasing next) and board a1412a3d's `9690`
(above, built in parallel). `9620` is never to be used. Until `9660` lands and this branch merges main, the journal on
this branch jumps from index `13040` to `13080`: the gap is deliberate (the journal tests require only a strictly
ascending idx and `when`). Admission must recheck both installations' watermarks, ordered applied hashes and every
competing reservation: a lower number arriving after a higher one is applied would be silently skipped. Applies as the
restricted owner.

Functions only. (1) Pins the predecessor `app.ea_signatory(uuid,uuid,text)` (0698: owner, SQL, SECURITY DEFINER,
STABLE, set-returning record, search path, body md5 `4ab009f74b94965e01369c98687cf937`) and refuses (55000) if it
differs or the new functions already exist. (2) Creates `app.statutory_signatory_officer(uuid,uuid)`, SQL STABLE
SECURITY DEFINER, owner only (REVOKE ALL FROM PUBLIC, ai_hr_app): one person's name, IC, e-mail and position as one
company's signatory (current assignment in that company first, otherwise their current active assignment anywhere,
as of today in Malaysia), the employment that describes them and whether they are active. It calls no access
function. (3) Creates `app.statutory_signatory_officers(uuid)`, SQL STABLE SECURITY DEFINER, REVOKE ALL FROM PUBLIC,
GRANT EXECUTE TO ai_hr_app: one row per authority of the company with a saved signatory, only when the company is in
`(select app.payroll_admin_company_ids())` (8210, read once per statement; `company_statutory_authority`'s own rule,
0276). (4) Restates `app.ea_signatory` with the same signature, result, self / effective-year authorization and paying
company rule; only the officer comes from (2). Its attributes and ACL are asserted unchanged afterwards. No table,
column, constraint, policy, index, grant on a table or data change, so no writer is affected. Locks:
the catalogue rows of the three functions only, with `lock_timeout` 5s; no table lock. ADR:
`docs/adr/2026-12-16-statutory-signatory-officer.md`. This entry carries no deployment authority.

# Access sweep Part 1.2: administration-scope fast path, 16 December 2026

Reserve `9660_access_admin_scope_fast_path`, journal index `13060`, timestamp `1795495009660`, accepted by the release
coordinator (ORCHESTRATOR) on 16 December 2026. The index follows the number + 3400 precedent. First allocated the same
day as `9620` (index `13020`, timestamp `1795495009620`); renumbered before any installation applied it, because the next
staging batch carries BOARD 1's `9640` (index `13040`), and a `9620` arriving after `9640` was applied would sit below
the watermark and be silently skipped. On renumbering, `9660` was free in this file on `origin/main`, `origin/alpha` and
`origin/claude/board1-approved-batch`, and no migration numbered `9650`-`9990` existed on the 120 most recently updated
origin branches (only `9640` did).

- **Branch.** `claude/access-admin-scope-fast-path-e56ee1`, merged with main `7638305bc1` (batch2c, accepted on staging
  16 December 2026), whose journal ends at BOARD 1's `9640_leave_entitlement_rounding_one_setting` (index `13040`;
  staging ledger 1,259 rows ending 9640 by the coordinator's report). Index `13020` stays unused: `9620` was never
  created on main or applied anywhere.
- **Ordering.** 9660 applies after 9600 and after BOARD 1's `9640`. Admission must recheck both installations'
  watermarks and ordered applied hashes. Nothing is reserved above it here; 9700 and up are unavailable.
- **SHA-256.** Recorded in `test/helpers/approved-upgrade.ts`. It changes until 9660 is applied anywhere.
- **Content.** Function bodies, triggers, one 7460 control row, and one new owner-only table, `admin_scope_serving`
  (tenant key `ON DELETE CASCADE`, RLS enabled and forced with the 7460 owner policy, `REVOKE ALL` from PUBLIC and
  `ai_hr_app`, empty at install). No existing table, column, key or data changes. Shipped at `legacy`, so there is no
  behaviour change at install. Applies as the restricted owner.

# Leave: one rounding setting, Entitlement rounding (board a76bbe93), 16 December 2026

Reserve `9640_leave_entitlement_rounding_one_setting`, journal index `13040`, timestamp `1795495009640`, SQL SHA-256
`44004b13e40bc84e48bc422fea8962c978da2420eecce5b959186c7b537c4357`. Number, index and timestamp given by the staging
release coordinator on 16 December 2026. Built on `5b28bfff01` (`origin/claude/combined-board-release`), whose journal
ends at `9600_leave_event_quota` (index `13000`). Index `13020` is left free: `9620` is reserved for another change that
may land first, and this branch does not create it. Admission must recheck both installations' watermarks, ordered
applied hashes and every competing reservation: a lower number arriving after a higher one is applied would be silently
skipped. Applies as the restricted owner.

A data copy and a read-only guard on `leave_type`, nothing else. (1) Refuses if row security is forced on `leave_type`
(the owner's copy would otherwise see no row). (2) One set-based `UPDATE`, every tenant: where
`entitlement_rounding_method IS NULL`, `rounding_method IS NOT NULL` and `accrual_method` is not an earned method
(`earned_monthly`, `earned_quarterly`, `earned_daily`, `earned_yearly`), copies `rounding_method`,
`rounding_threshold` and `rounding_bands` into the three entitlement columns; `rounding_*` is untouched; idempotent (a
copied row no longer matches); a NOTICE reports the count, and a second NOTICE names (tenant, leave type id and code)
each copied Annual Leave type given up front whose rule rounds: the Entitlement shown to its joiners of the current
leave year is now rounded by the same rule as their credited days (no balance moves; coordinator decision, option A). (3) A read-only `DO` block refuses (55000) when any up-front
type carrying a rule would round its credited days differently under its two rules, naming each tenant, leave type and
both rules; it adds no constraint and updates nothing. Writers of `entitlement_rounding_*` reviewed: `setLeaveTypeRules`
(core/admin.ts, behind its own `entitlementRoundingMethodRendered` marker) is the only application writer; 0475 added
the columns and their CHECKs (method set, bands an array), which every copied value satisfies. No new table, column,
constraint, grant, policy or function: the table-level grants of 0001 and the existing tenant RLS policy cover the
columns. The 0925 rule-version trigger moves `rule_version` on each copied row. Row locks on the copied rows only, with
`lock_timeout` 5s around the copy; no read-blocking lock. ADR:
`docs/adr/2026-12-16-leave-entitlement-rounding-one-setting.md`. This entry carries no deployment authority.

# Leave: Event / Lifetime Quota leave cycle (board 2e1666ba Part 3), 15 December 2026

Reserve `9600_leave_event_quota`, journal index `13000`, timestamp `1795495009600`, SQL SHA-256
`96178a7f11dc39f526e7faa7e3730621f906a44d63a8b049b6fb456ca158ede4`. Number, index and timestamp given by the staging
release coordinator on 15 December 2026. Built on main `11eeb2d50f` (main = alpha = staging), whose journal ends at
`9470_contract_list_candidate_rows` (index `12870`; staging watermark 9470). Competing numbers: live `9210` and
`9440`-`9470`; below this one and expected to land first, AI-native phase 0's `9500`-`9540`, the board combined
ticket's `9560` and f9b437f4's `9580` (indexes `12900`-`12980` are kept for them); nothing above. Until those land and
this branch is rebased, the journal on this branch jumps from index `12870` to `13000`: the gap is deliberate and follows
the precedent of the earlier reservations above (the journal tests require only a strictly ascending idx and `when`).
Admission must recheck both installations' watermarks, ordered applied hashes and every competing reservation: a lower
number arriving after a higher one is applied would be silently skipped. Applies as the restricted owner. 16 December 2026: merged with main `44d4e51c7f` (= alpha), which carries AI-native phase 0's `9500`-`9540` (indexes `12900`-`12940`); of the reservations below this one only the board combined ticket's `9560` (index `12960`) is still to land.

Widens `leave_type_year_cycle_override_check` (0310) to admit `'event'`; adds three nullable columns to `leave_type`
(`event_days_per_event numeric(6,2)`, `event_max_events integer`, `event_max_total_days numeric(7,2)`) with
`leave_type_event_quota_check` (positive figures; days per event required when the cycle is `'event'`) and
`leave_type_event_quota_statutory_check` (`'event'` refused for the annual, maternity and paternity roles, the seeded code
when the role is unset); adds nullable `leave_request.event_date date`. Every existing row keeps NULL in every new column
and no existing row is `'event'`, so the new constraints hold on every row that predates them. No new table, so no new
grant or RLS policy is needed: the table-level grants of 0001 and the existing tenant RLS policies on both tables cover
the new columns (neither table has a column-level grant). No function, trigger or data change. `lock_timeout` 5s around
the catalogue locks. ADR: `docs/adr/2026-12-15-leave-event-lifetime-quota.md`. This entry carries no deployment
authority.

# SOCSO and EIS follow Nationality: "Malaysian Permanent Resident" (board f9b437f4 revision 3), 15 December 2026

Reserve `9580_socso_eis_permanent_resident`, journal index `12980`, timestamp `1795495009580`, SQL SHA-256
`76d85ef96fee317f2b61b492b329ed3b1b7b65200c8a8bec4b00bf2d1d52205f`. Number, index and timestamp confirmed by the staging release coordinator (ORCHESTRATOR) on 15 December 2026,
following the number + 3400 index precedent (9210 = 12610, 9470 = 12870). Built on main `11eeb2d50f` (main = alpha),
whose journal ends at `9470_contract_list_candidate_rows` (index `12870`). Journal indexes `12900`-`12960` are held for
the AI-native phase 0 branches (`9500`-`9540`) and the board combined ticket (`9560`), so on main this entry sits above a
gap until they land; that is expected. Competing numbers: live `9210` and `9440`-`9470` (staging watermark 9470);
phase 0's `9500`-`9540` and the board ticket's `9560` below this one; nothing reserved above. Admission must recheck
both installations' watermarks, ordered applied hashes and every competing reservation: 9580 must be applied after any
of 9500-9560 that ship before it, never before them (a lower timestamp arriving after a higher one is silently skipped).
Applies as the restricted owner. 16 December 2026: merged with main `44d4e51c7f` (= alpha), which carries AI-native phase 0's `9500`-`9540` (indexes `12900`-`12940`); of the reservations below this one only the board combined ticket's `9560` (index `12960`) is still to land.

What it does, in one transaction:
1. `ALTER TABLE public.employee_statutory_my ADD COLUMN socso_eis_permanent_resident boolean NOT NULL DEFAULT false`
   under `SET LOCAL lock_timeout='5s'` (constant default: catalogue-only, no rewrite). The table-level grant of 0004
   covers the column for `ai_hr_app`; the person-scoped RLS policies (0492, 0683) are column-blind. No grant or policy
   change.
2. One idempotent set-based backfill (no loop): the tick is set where `epf_citizenship = 'pr'` and `person.nationality`
   is filled in and not Malaysian (the pack's `isMalaysianNationality`: Malaysian / Malaysia / MY / MYS, trimmed, any
   case), matched on person id and tenant, so nobody's SOCSO or EIS changes on release. Staging read-only on 15
   December 2026 had no `pr` rows. The UPDATE names only the new column, so the `ic_number` triggers do not fire; the
   storage owner takes the early return of `profile_direct_statutory_guard` and the bank fence is inert outside an
   assistant bank review.
3. `app.profile_direct_statutory_guard()` (0683) restated with one key added to its INSERT baseline
   (`"socso_eis_permanent_resident":false`): that baseline names every NOT NULL default so an employee's direct
   identity or passport edit may create their statutory row with only declared fields; without the key that insert
   would be refused. The predecessor is pinned (owner = current user, SECURITY DEFINER, VOLATILE, plpgsql, trigger
   return, `search_path=pg_catalog, public, pg_temp`, body md5 `7e000471d2e04167bd765a524753bf2d`, the deferred
   constraint trigger present); afterwards OID, owner, ACL, configuration, security, volatility and language are
   asserted unchanged. No other function, table, policy, grant or data change.

Writers of `employee_statutory_my` reviewed before the NOT NULL default (main `11eeb2d50f`): the MY statutory owner
`localization/my/statutory.ts` (the full-row setter, which now carries the tick and keeps the stored value when a caller
does not send it; the ESS identity/passport inserts, which name only identity columns; and the partial column updates);
`core/employee-import-set.ts` (insert from the setter's own prepared values); `core/tp3.ts` and `core/pdpa.ts` (named
column updates); SQL `app.employment_void` (0676 and its 5010/5062/5064 restatements; `ic_number` only),
`app.import_discard_batch` (5012; `ic_number` only), `app.my_sync_family_child_relief` (0579/5002; `num_children` and
`child_relief_table` only) and `app.my_tp3_projection` (0591/0632/5004; TP3 columns only). None inserts through SQL;
every insert names its columns, so each takes the default.

# Board 6b7f4edf rev 2: Alliance Bank stages 2 and 3, binary Excel bank files, 15 December 2026

Reserve `9560_bank_payment_export_bytes`, journal index `12960`, timestamp `1795495009560`, SQL SHA-256
`69e5576f75a76392a38f5465631e17c4212b5d381131d46d0ce7462492506412`. First given 9480 by the staging release coordinator
on 15 December 2026 (in place of 9560), then renumbered back to 9560 by the same coordinator on 15 December 2026
because AI-native phase 0 (`9500`–`9540`) releases first. Only the file name, journal entry and pins changed; the SQL
bytes and hash are unchanged, so the file's own header still says "Allocated 9480". 9480 was never applied outside CI
scratch databases and is not reused by this entry. Built on origin/main `653801f03b`, whose journal ends at
`9210_perkeso_first_registered` (index `12610`). Competing numbers when renumbered, all below it: `9440`–`9470`
installed or installing (`9440`, `9450` and `9460` for PR 517; `9470` for the contract-stall fix replacing
`app.contract_shared_page`) and `9500`–`9540` (AI-native phase 0); nothing above it. Admission must recheck both
installations' watermarks, ordered applied hashes and every competing reservation: a lower number arriving after a
higher one is applied would be silently skipped. Applies as the restricted owner.

`public.bank_payment_export.content` becomes nullable and the table gains two nullable columns, `content_bytes bytea`
and `content_type text`, with the check `bank_payment_export_content_one`: a row holds either text `content` (and no
bytes or type) or non-empty `content_bytes` with `content_type` `application/vnd.ms-excel` or
`application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` (and no text). Every existing row holds text
content (the column was NOT NULL) and no bytes or type, so every existing row passes and nothing is backfilled. The
only writer is the bank-file download in `localization/my/ocbc-payment.ts`. Covered by the table-level `SELECT, INSERT`
grant of 0684 and its column-blind read and insert policies; no grant, policy, function or data change. DROP NOT NULL
and ADD COLUMN without a default are catalogue-only; the check reads the small table once, under `lock_timeout = 5s`.
Merged with main `44d4e51c7f` on 16 December 2026, after AI-native phase 0 was accepted on staging; that
journal ends at `9540_ai_agent_skill_runs` (index `12940`), so 9560 still orders last. This entry carries no deployment authority.

# AI-native S7: one Leave skill end to end (provisional), 15 December 2026

Provisional `9540_ai_agent_skill_runs`, journal index `12940`, timestamp `1795495009540`, renumbered from 9530 because PR
510's `9530_control_context_visible_check_once` took 9530. SQL written in the S7 build (SHA-256
`4f7136559fcdff39183e8a5da86258f7ca51268abed68878f9a85ac418ab272a`; changes until it is applied anywhere, and again if renumbered).
Reserved provisionally for branch `claude/ai-native-s7-db` (built from `claude/ai-native-s7` at `168b58b5e1` and merged
with it at `dcc5b11514`, whose journal ends at `9530_control_context_visible_check_once`, index `12930`). It must stay
above 9530; never at 9700 or above. Renumber it above whatever has landed at integration, under the owner's decision of
8 December 2026 recorded in the 8690 entry. Competing reservations: `9500_ai_sensitive_type_mark` (S6b),
`9510_ai_change_review` (S3), `9520_ai_agent_runs` (S4) and `9530_control_context_visible_check_once` (PR 510), all
already in this branch's journal and ordered before 9540. Admission must recheck both installations' watermarks, ordered
applied hashes and every competing reservation. Applies as the restricted owner.

Content (the S7 addendum of `docs/adr/2026-12-14-ai-native-rebuild.md`, section 4 with section 14's review revisions 2,
5 and 6): the `bulk_job_kind` row `ai_agent_run`; new table `app.ai_agent_run_goal` (row security enabled and forced,
`REVOKE ALL` from `PUBLIC` and `ai_hr_app`, one definer policy) with its put and read definers and a retention trigger
on `app.ai_agent_run`; the Today reader `app.ai_agent_run_today` (open runs first, newest first, then those finished in
the last 3 days, most recently finished first) with partial indexes of a grantor's open runs, `ai_agent_run_grantor_open`,
and finished runs, `ai_agent_run_grantor_finished`; the agent list `app.ai_agent_list` (any signed-in person of the
tenant with a current principal, not an acting session); AFTER UPDATE triggers on `public.teras_mandate` (revoked agent
mandates) and `app.ai_agent` (retired agents) that end open runs waiting on no ended card refused `mandate_ended` and
close their prepared cards with no decider (a woken run is left to the resume tick), and the owner-only resume-tick
statement `app.ai_agent_run_close_ended` for expiry, the agent job type switched off and the stop switch, driven from
those causes (it returns what each ended run's outcome summary needs), with a partial index of open runs by tenant and
mandate (`ai_agent_run_open`), a partial index of unrevoked agent-skill mandates by expiry on `public.teras_mandate`
(`teras_mandate_agent_skill_expiry`) read from a durable watermark, new one-row table `app.ai_agent_run_expiry_sweep`
(row security enabled and forced, `REVOKE ALL` from `PUBLIC` and `ai_hr_app`, owner-session read and move policies),
and an owner-session read policy on `app.ai_agent_run`; `app.ai_agent_run_finish` and `app.ai_agent_run_cancel`
restated from 9520 (a run about to wait whose mandate or agent ended during its step ends refused `mandate_ended` with
its card closed; a stop of a run waiting on a committed card completes it); older duplicate agent mandates revoked, a partial unique index for one active mandate per grantor and agent, and
`app.ai_agent_mandate_grant` restated to revoke the previous one; and the AI feature `agent_skill_planning`, restating
`_ai_control_context_for_purpose`, `ai_control_policy_guard`, `_ai_spend_policy_context`, `_ai_optional_root_allowed`
and `ai_spend_budget_save` from their latest bodies with that one addition. The name has the word `ai`, so the release
coordinator regenerates the agent source manifest. This entry carries no deployment authority.

# AI-native follow-up: the AI control context checks each visible employment once (provisional), 15 December 2026

Provisional `9530_control_context_visible_check_once`, journal index `12930`, timestamp `1795495009530`, SQL SHA-256
`8b896b22458d8376e3fb86ac612a249d82fba7298372d44081d6c16d2d12c8bf` (changes until it is applied anywhere, and again if renumbered). Reserved provisionally,
pending the release coordinator's confirmation, for branch `claude/ai-native-admission-fix` (cut from
`claude/ai-native-phase0` at `00f38ed4b9` and fast-forwarded to `cd7c9a3495`, whose journal ends at `9520_ai_agent_runs`,
index `12920`). It must stay above 9520; never at 9700 or above. Renumber it above whatever has landed at integration,
under the owner's decision of 8 December 2026 recorded in the 8690 entry. Competing reservations: 9500, 9510 and 9520,
all merged into `claude/ai-native-phase0` and ordered before 9530. Admission must recheck both installations'
watermarks, ordered applied hashes and every competing reservation. Applies as the restricted owner.

Content: `app._ai_control_context_policy_facts(text,boolean,boolean)` (4338) replaced in place, refused unless its owner,
invoker security, volatility, private execute grant and body (md5 `45d741e359e91bceb65be88e8b2ad18e`) are 4338's. The one
change moves `app.can_see_employment` into the materialized set of navigation-visible employments, on that set's own id,
so the check runs once per visible employment in every plan; a connection's cached generic plan built for an
administrator had applied it to every employment of the tenant on each later call (about 1.4 s per employee call on the
71-company scale fixture, three or four calls per model admission under the tenant's ai-control lock). Same companies,
signature, volatility, search_path, owner and privileges; no table, policy, grant, index or data change; no Access
configuration lock. The name has no `ai`, `agent`, `assistant` or `specialist` word, so the file is outside the agent
source scope (`scripts/ai-agent-source-scope.mjs`) and the agent source manifest is not regenerated; if the coordinator
wants it inside that scope, renaming it with such a word requires the manifest to be regenerated. This entry carries no
deployment authority.

# AI-native S4: multi-step runner and agent identity (provisional), 15 December 2026

Provisional `9520_ai_agent_runs`, journal index `12920`, timestamp `1795495009520`. SQL written in the S4 build (SHA-256
`ce20b74900f36b6a1e44af41b6b40e56e08c8c9a07520e7485dfaa0ee29dfae9` since the main sync of 15 December 2026, before 9520 was applied anywhere; `7c1efff9…3ac6a` before; changes until it
is applied anywhere, and again if renumbered).
Reserved provisionally for branch `claude/ai-native-s4-runner` (built from `claude/ai-native-phase0` at `d862e06f62`,
whose journal ends at `9510_ai_change_review`, index `12910`). It must stay above 9510; never at 9700 or above.
Renumber it above whatever has landed at integration, under the owner's decision of 8 December 2026 recorded in the 8690
entry. Competing reservation: S6b's `9500_ai_sensitive_type_mark` (index `12900`), merged into `claude/ai-native-phase0`
at `a42dd6622d` and so into this branch; 9500 and 9510 order before 9520. Admission
must recheck both installations' watermarks, ordered applied hashes and every competing reservation. Applies as the
restricted owner.

Content (the S4 addendum of `docs/adr/2026-12-14-ai-native-rebuild.md`, with its "Build adjustments"): new tables
`app.ai_agent`, `app.ai_agent_run`, `app.ai_agent_run_step` and `app.ai_agent_release_gate` (one row, `do_it_enabled`
false, owner only), each with row security enabled and forced and `REVOKE ALL` from `PUBLIC` and `ai_hr_app`; nullable
`agent_id`, `company_ids` and `contracts` on `public.teras_mandate` with the `agent_skill` job type in its CHECK and the
enablement table's, and two defaulted caps on the enablement table; owner-only definers (agents, the agent-mandate
grant, run admission, claim, plan, step begin, step record, finish, settle, resume, readers, erasure, and five acting
record definers on `app.ai_change_review`, with two partial indexes there); triggers on `domain_event` (attribution),
`app.assistant_own_leave_review` and 17 control tables (refuse an acting session), decision guards on 99 tables (six
decided-state, 93 refusing any write while acting), and the resume trigger on `app.ai_change_review` with a retention-session policy on `app.ai_agent_run`; three
additive RESTRICTIVE policies. No `bulk_job_kind` row (S7 adds the kind with its handler and lane). The name has the
word `ai`, so the release coordinator regenerates the agent source manifest. This entry carries no deployment authority.
Main sync, 15 December 2026 (branch `claude/ai-native-phase0-main-sync`, merging main `b5100c5f57`, whose journal ends at
`9210_perkeso_first_registered`, index `12610`): 9520 now also guards the tables main added that look like a decision,
edited in place because 9520 is applied nowhere: `reward_access_carryover` (9010), `reward_budget_sharing`,
`reward_budget_transfer` and `reward_budget_transfer_event` (9110) refuse any write while acting; the leave type priority
rules `leave_approval_rule` and `leave_approval_rule_cutover` (8990) and `reward_access_review` (9010) are person-only.
8970's `leave_approval_cc_delivery` is listed as not a decision in `test/agent-run-acting.test.ts`. No main migration
below 9500 changes an object that 9500 to 9530 guard or replace.

# AI-native S6b: the sensitive type mark and the strict disclosure setting (PROVISIONAL), 14 December 2026

PROVISIONAL reservation, confirmed by the release coordinator on 14 December 2026: `9500_ai_sensitive_type_mark`,
journal index `12900`, timestamp `1795495009500`, SQL SHA-256
`4031e259b9dea37261492bb5f3f76dceb2a01bed776798a46695b0c3e588e872` (since 15 December 2026, when the S6b follow-up corrected two
comments, the index build's lock and the strictness reader's name, before 9500 was applied anywhere; the hashes before
were `a362930f…0bff5` and `4155dbc1…7f75`), on branch
`claude/ai-native-s6b-sensitive-mark` (base `claude/ai-native-phase0`, whose journal then ended at
`8940_account_access_reasons`, index `12340`), merged into `claude/ai-native-phase0` on 15 December 2026. Under the owner's decision of
8 December 2026 recorded in the 8690 entry it is renumbered above whatever has landed when it is integrated; it never takes
9700 or above. Admission must recheck both installations' watermarks, ordered applied hashes and every competing
reservation. Applies as the restricted owner.

Decision: docs/adr/2026-12-14-ai-native-rebuild.md, "Data sent to a model", gaps 2 and 3, with the coordinator's rulings
of 14 December 2026. One NOT NULL boolean `ai_sensitive` on `leave_type`, `claim_type`, `claim_item` and `pay_component`
(added with a constant default, so no table rewrite), backfilled once for existing rows: true exactly when a name the
application shows for the type (a leave type's name and localized names, a claim type's or item's name, a pay item's
name and payslip label) matches the word list in `core/harness/disclosure.ts` as it stood on 14 December 2026, case-folded
for ASCII letters only. The default then becomes true, so a type an administrator or an import creates afterwards starts
sensitive; the product's own standard types are marked in application code by the same frozen rule
(`core/ai-sensitive-names.ts`). `leave_type`'s 0925 rule-version trigger is replaced in place (CREATE OR REPLACE: same name, function and
argument, so the same firing order) with a WHEN condition that skips it when only `ai_sensitive` (or a column the function already ignores)
changed; every update that leaves `ai_sensitive` alone behaves exactly as before, and the backfill moves no rule version.
The migration refuses to run unless the trigger's definition is exactly 0925's and `app.teras_bump_version()`'s body is
exactly 0924's (md5 `20c706b8b3a32536341edf558e1d81e9`), or if row security is forced on any of the four tables. One new
table `app.ai_disclosure_setting` keyed `(tenant_id, company_id)` (one row per company that was ever set; no row means
off; row security on, no policy, no application grant; foreign keys to `tenant` and `app_user`, and deliberately none to
`company`: the setter accepts only a company of the caller's tenant and the reader ignores a row whose company is gone).
Two definers executable by `ai_hr_app`: `app.ai_strict_disclosure_companies(uuid[])` (the strict companies of the
caller's tenant among those given, all of them for NULL) and `app.ai_strict_disclosure_set(uuid,boolean)` (a current
group administrator acting as a person, never an agent; inserts the row with ON CONFLICT DO NOTHING, locks and reads it,
updates it only if it differs, and returns the value it found). No policy, existing grant, index or other data change;
no Access configuration lock (the four ADD COLUMNs hold their tables' ACCESS EXCLUSIVE locks until commit, briefly, as
before). This entry carries no deployment authority.
Competing reservation since 15 December 2026: `9510_ai_change_review` (index `12910`, timestamp `1795495009510`, AI-native
S3), merged into `claude/ai-native-phase0` and so into this branch; 9500 orders before it. If 9510 is applied anywhere
first, 9500 must be renumbered above it rather than left with the lower timestamp.

# AI-native S3: checkpoint and one change path (provisional), 14 December 2026

Provisional `9510_ai_change_review`, journal index `12910`, timestamp `1795495009510`. SQL written in S3a part 1; S4's
S3 changes 1 to 3 and 7 to 8 and the S3 re-review notes were folded into it in place before it was applied anywhere (SHA-256
`43625a472fe6fd31d8bda4e2c4373c0cd677c42e37ab64a99578774fd21bf884`; changes until it is applied anywhere, and again if renumbered).
Reserved provisionally for branch `claude/ai-native-s3-checkpoint` (built from `claude/ai-native-phase0` at
`e6cece5dc0`, whose journal ends at `8940_account_access_reasons`, index `12340`). Renumber it above whatever has landed
at integration, under the owner's decision of 8 December 2026 recorded in the 8690 entry. Competing reservation: the
S6b worktree holds an uncommitted `9500_ai_sensitive_type_mark` at index `12900`. Admission must recheck both
installations' watermarks, ordered applied hashes and every competing reservation. Applies as the restricted owner.

Planned content (design in the S3 addendum of `docs/adr/2026-12-14-ai-native-rebuild.md`): three new tables,
`app.ai_change_review`, `app.ai_change_review_pending` (sealed input, deleted at the terminal state) and
`app.ai_change_review_approver`, each with row security enabled and forced, a tenant policy, `REVOKE ALL` from `PUBLIC`
and `ai_hr_app`, and access only through owner-only definers executable by `ai_hr_app`. One restatement of
`app.assistant_action_outcome_summary` (0674) with a second arm over the new record, guarded by the current body's hash.
One erasure definer. No existing table, column, policy, grant or data change. The name has the word `ai`, so the file
is in the agent source scope and the release coordinator regenerates the agent source manifest. This entry carries no
deployment authority.

# Contract list: per-case permission check only for superior and PBP candidate cases, 15 December 2026

Reserve `9470_contract_list_candidate_rows`, journal index `12870`, timestamp `1795495009470`, SQL SHA-256
`51ff468cb28342bad48cbce75e96b143f58f79ae118088746f330efb69dc12bc`. Number given by the staging release coordinator
on 15 December 2026. Built on main `7b6ccef5a7` (main = alpha = staging), whose journal ends at `9210_perkeso_first_registered` (index `12610`; staging
watermark 9210). Competing reservations: below, PR 517's `9440`, `9450` and `9460`; above, the board combined ticket's
`9480`, phase 0's `9500`-`9530` (claude/ai-native-phase0*) and PR 515's `9540`. Expected release order: PR 517, this
change, the board ticket, phase 0. Admission must recheck both installations' watermarks, ordered applied hashes and
every competing reservation: a lower number arriving after a higher one is applied would be silently skipped. Applies
as the restricted owner.

Replaces the body of `app.contract_shared_page(text, integer, integer)` (7150): with the company grant false, the
per-case `app.contract_shared_permitted` call now runs only for cases that meet a necessary condition of one of its two
employment terms (a reporting line from the case employment to an employment of the current user's Person, or a
non-revoked `pbp` contract_role_assignment of the current user in the case company); any other such case was already
false. Rows, order and paging unchanged. A predecessor guard pins the 7150 list body and the bodies of
`contract_shared_permitted`, `contract_manager_users`, `contract_users_for_employment` (7130),
`contract_pbp_for_employment` and `contract_pbp_users`, and the list's attributes. The exact 7150 body is kept as
`app.contract_shared_page_7150(text, integer, integer)`, owner-only (no PUBLIC or application execution), for
rollback; the replacement asserts the list's OID, arguments and defaults, SECURITY DEFINER, search_path, volatility,
cost, rows, parallel safety, strictness, language, return type, owner and ACL unchanged. No table, column, policy,
grant or data change; no lock beyond the catalogue lock of CREATE OR REPLACE and CREATE FUNCTION. This entry carries no
deployment authority.

# ADR access-primitive sweep Part 2 (early slice): three per-row readers, 15 December 2026

Confirmed by the staging release coordinator on 15 December 2026 (released together with 9470 in one candidate): reserve
`9440_attendance_headers_reader_gates` (journal index `12840`, timestamp `1795495009440`, SQL SHA-256
`b626bf24275fa64da3259addd9363fa14a96d4e0bcac73a05dae4081248ba3a5`),
`9450_my_team_role_check_per_company` (index `12850`, timestamp `1795495009450`, SHA-256
`6978763ea5b12fec3a10cf409d68e308e17879f5bee4984d67eaa11a0fde54a7`) and
`9460_spend_source_payroll_employer_once` (index `12860`, timestamp `1795495009460`, SHA-256
`96c6d84abdd139eb72f6016644214b7271bfe84d0cd02c83e188fca98890f666`). Free on 15 December 2026 in history, every
`origin` branch and this file; 9210 landed on main the same day (below these); 9500-9540 belong to the AI-native phase 0 branches and 9700 and above were not to be
taken. **Release dependency (recorded at the AI-native phase 0 coordinator's request, 15 December 2026):** 9440, 9450
and 9460 must reach each installation before phase 0's provisional `9500`, `9510`, `9520`, `9530` and `9540`
(`claude/ai-native-phase0`; none applied anywhere on that date). If any of those reaches staging or production first,
the timestamp watermark would make the installer silently skip 9440-9460: renumber these three above the highest
applied phase 0 migration before admission. The two sets share no function (9540 restates
`_ai_control_context_for_purpose`, `_ai_optional_root_allowed`, `_ai_spend_policy_context`, `ai_agent_mandate_grant`,
`ai_control_policy_guard` and `ai_spend_budget_save`; 9460 changes only `_ai_spend_task_source_allowed`). Admission
must recheck both installations' watermarks, ordered applied hashes and every competing reservation. Applies as the
restricted owner.

Function bodies only. Each migration pins its predecessor (owner, SECURITY DEFINER or not, volatility, language,
search path and the body's md5) and asserts afterwards that signature, volatility, security, search path, owner and
grants are unchanged. 9440 rewrites `app.attendance_pending_visible_headers(uuid)` so each per-request reader runs only
where the caller's own facts can admit the request (delegation line, named in the frozen stages or a reassignment, an
HR grant over the request's company, a visible routed employment). 9450 rewrites `app.my_team_authorized_subject_ids()`
to check roles once per company, and `app.my_team_subject_authorized(uuid)` back to the 0507 per-subject body.
9460 rewrites the payroll arm of `app._ai_spend_task_source_allowed(text,text,uuid,text)` to check each payslip
employer company once. Answers are unchanged (equivalence tests over every grant shape against the predecessor
bodies). No table, column, policy, grant or data change; no lock beyond the catalogue lock of CREATE OR REPLACE. This
entry carries no deployment authority.

# Board f9b437f4: date first registered with PERKESO for foreign workers' SOCSO category, 15 December 2026

Reserve `9210_perkeso_first_registered`, journal index `12610`, timestamp `1795495009210`, SQL SHA-256
`6677aeb60ef4958d94f97f4aaf0b8c03bfafb43fe7af412ae9f7e0639c7c27f1`. Built on main `78cd1ec7da`, whose journal ends at
`9110_reward_budget_sharing` (index `12510`); stacked on 15 December 2026 on the 0364a272 release candidate `aaec364c01`,
whose journal ends at `9170_access_workforce_company_fast_path` (index `12570`; `9190` was released). Competing numbers
open when allocated: `9500`–`9520`; 9210 sits below that range, so admission must recheck both
installations' watermarks, ordered applied hashes and every competing reservation: a lower number arriving after a
higher one is applied would be silently skipped. Applies as the restricted owner.

One nullable column, `public.employee_statutory_my.perkeso_first_registered_on date` (person-owned, no default, no
backfill: every existing row reads NULL, so every existing payroll result is unchanged until HR records a date; while
it is blank, Auto estimates the entry from the employment's own Group Join Date, `employment.hired_on`). Covered
by the table-level grant of 0004 and the column-blind person policies of 0492 and 0683; the generic row guards
(`app.profile_direct_statutory_guard`, `app._bank_retained_hash`) read the whole row and need no restatement. ADD COLUMN
without a default under `lock_timeout = 5s`: no rewrite, a brief exclusive lock only for the catalogue change, no lock
on later reads. No function, view, policy, grant or data change. This entry carries no deployment authority.

# ADR access-primitive sweep Part 1.1: precomputed fast path inside `app.access_workforce_company`, 14 December 2026

Reserve `9170_access_workforce_company_fast_path`, journal index `12570`, timestamp `1795495009170`, SQL SHA-256
`84afdb6135611d6012927e81734a6a3a486835e3e22ae180ac649f6dc25cfe04`. Number given by the staging release coordinator on
14 December 2026 (free in history, open branches and this file). It replaces two reservations, neither installed and
both released: `9050_access_workforce_company_fast_path` (index `12450`, timestamp `1795495009050`, SHA-256
`80375567f7b0d90efddd825417ef7061d18f74ddb5398bc60cd51b06bd5255ef`) and `9130_access_workforce_company_fast_path`
(index `12530`, timestamp `1795495009130`, SHA-256 `bf453c363726a00b38784c5715da871fb1b23c781c51e044202f65f46ba5d067`).
9130 renumbered 9050 above board batch 3 (`9070`, `9110`); 9170 also changes the statements: the public function's
body is now PL/pgSQL (ADR 2026-12-14 access-primitive sweep, amendment of the same day), after 9130's single SQL
statement timed out a contract posting test. Admission must recheck both installations' watermarks, ordered applied
hashes and every competing reservation: a lower number arriving after 9170 is applied would be silently skipped. Applies as the restricted owner.

Installs inert. Adds the 7460 read-switch step `workforce_company_access` in mode `legacy` and rewrites the body of
`app.access_workforce_company(uuid, text)` as PL/pgSQL (signature, SECURITY DEFINER, search path, STABLE, COST, ROWS,
owner and grants asserted unchanged): it answers from 7210's `access_effective_company` only when the step is `precomputed`, the tenant has a
trusted row for the step from a clean comparison in the last two days, and 7210's own control is `precomputed` with its
state trusted and in its window; otherwise it runs the previous body, kept as owner-only
`app.access_workforce_company_legacy`. Owner-only helpers `app.access_workforce_company_fast` and
`app.workforce_company_access_compare` (runs 7210's verification, then compares the two branches for every
administrator under each sign-in shape; a difference distrusts the step and 7210 for the tenant). One line added to the
generic `app.payroll_read_access_compare` hands this step to its own comparison, so the generic re-trust and the nightly
check work unchanged. A predecessor guard pins the previous body, the 7210 / 7460 functions, the live rules 7210 mirrors,
its maintenance trigger functions and its 36 statement triggers (present and enabled). No table, column, policy or data
change apart from the one control row; no lock beyond the catalogue lock of CREATE OR REPLACE. Switching the step to
`shadow` or `precomputed` is a separate config-only window. This entry carries no deployment authority.

# Board 189d139a: budget sharing within a Business Unit, 14 December 2026

Reserve `9110_reward_budget_sharing`, journal index `12510`, timestamp `1795495009110`, SQL SHA-256
`bd9835075153e3ebf39900cc2b76f51efbb090d9a0d1edd9678c7f165c4e0b83`. Source reservation recorded in the coordinator's
shared notes on 14 December 2026 beside 9070 (board 5932fc04) and 9090 (board a8305c22); 9010, 9030 and 9050 are open on
other branches. Built on main `fb1623d233`, whose journal ends at `8940_account_access_reasons` (index `12340`). Admission
must recheck both installations' watermarks, ordered applied hashes and every competing reservation. Applies as the
restricted owner. Its advisory lock keys use the namespace 9110.

Five new tables, each with row security on, no policy and no grant to `ai_hr_app` (reached only through definers):
`reward_budget_sharing` (one row per tenant, year-end cycle and Business Unit), `reward_budget_sharing_company`,
`reward_budget_sharing_evidence`, `reward_budget_transfer` and `reward_budget_transfer_event`. Definers executable by
`ai_hr_app`: `app.reward_save_budget_sharing`, `app.reward_budget_sharing_evidence_add`,
`app.reward_budget_sharing_evidence_read`, `app.reward_unit_budget_transfers`, `app.reward_budget_transfer_lock`,
`app.reward_budget_transfer_raise`, `app.reward_budget_transfer_locked`, `app.reward_budget_transfer_decide` and
`app.reward_budget_transfer_reverse`; owner-only helpers `app.reward_budget_sharing_section`,
`app.reward_budget_transfer_pair` and `app.reward_budget_transfer_row`. Restates `app.reward_budget_exemption_page` (7980
body plus the `sharing` section) and `app.reward_activity_page` (8850 body plus the `transfers` branch). No existing
table, column, policy or data change. This entry carries no deployment authority.
# Board a8305c22: Security Center Search Error ID, 14 December 2026

Reserve `9150_error_record`, journal index `12550`, timestamp `1795495009150`, SQL SHA-256
`169618f8aa6d87a2fa5343d94b7a4774f404ad870d820e049b3405ff0e4ab4f7`. Renumbered from `9090_error_record` (index `12490`, never
installed; now released) because the item missed the 14 December batch, whose journal ends at
`9110_reward_budget_sharing` (index `12510`); PR 477 holds `9130` provisionally. A lower number arriving after 9110 is
applied would be silently skipped. Admission must recheck both installations' watermarks, ordered applied hashes and
every competing reservation. Applies as the restricted owner.

Two new owner-only tables, `app.error_record` (unique per tenant and Error ID; its company key is the ADR-0174
`(company_id, tenant_id)` composite as well as the single key) and `app.error_record_note`
(append-only), with row security on, no policy and no application grant, and a guard trigger that refuses any change to
a record's original columns and any note update. Definers granted to the application: `app.error_record_capture`
(the failing request's own tenant transaction; person, employment and company derived from the account),
`app.error_record_own_id` (the caller's own page error in the last 15 minutes), and, for group administrators only
(`app.error_record_reader_assert`, 42501 otherwise), `app.error_record_page`, `_count`, `_modules`, `_detail`, `_notes`
and `app.error_record_review` (status change writes a status note and an `error-record.status-changed` event; a note
writes `error-record.note-added` without its text), and `app.error_record_company_in_use` (a boolean for the company
delete guard, `core/company-refs.ts`). No change to existing tables, policies, grants or data; no
retention job (open owner question). This entry carries no deployment authority.

# Board 5932fc04 rev 2: Data Centre › Data sets without a running annual review, 14 December 2026

Reserve `9070_reward_data_sets_year`, journal index `12470`, timestamp `1795495009070`, SQL SHA-256
`ce373a92e8a11707d15e086384fc413ddb7fe9b8b2ff236cf3f245a1b0a44810`. Built on main `fb1623d233`, whose journal ends at `8940_account_access_reasons`
(index `12340`). Competing reservations on open branches when allocated: `8950` (probation cut-over), `8970` and `8990`
(leave approval), `9010` (PR 459, Rewards access), `9030` (Alliance Bank) and `9050` (PR 477, access workforce fast
path); all are below 9070, so whichever lands first, 9070 stays above them. Admission must recheck both installations'
watermarks, ordered applied hashes and every competing reservation: a lower number arriving after 9070 is applied would
be silently skipped. Applies as the restricted owner.

One new read-only definer, `app.reward_data_sets(integer)` (executable by `ai_hr_app`): the Data sets tab's year-scoped
read, admitted by Cycle readiness, the whole-group full set-up authority or the Salary structures row at Manage, and not
by any annual review. The year is the one asked for when it is this year or one of the 2 previous years (Kuala Lumpur),
else this year; ratings are counts over the year's live annual reviews. `app.reward_data_check` and the salary
structure writers are unchanged. No table, column, policy, grant change to existing objects, index or data change; no
lock. This entry carries no deployment authority.
# Board d2736b4c part 2: leave type approval priority rules, 14 December 2026

Reserve `8990_leave_approval_rules`, journal index `12390`, timestamp `1795495008990`, SQL SHA-256
`8011c18a96811e95cb022157252dc7a4dfb523461036684693556be733220783`. Self-allocated during the 14 December builder round (claim recorded in the round's
shared notes beside 8970, 9010 and 9030), above main's watermark `8910_overtime_line_quantity` (index `12310`) and this
item's own `8970_leave_approval_cc` (index `12370`), which must be applied first. Admission must recheck both
installations' watermarks, ordered applied hashes and every competing reservation. Applies as the restricted owner.

Two new tables, no data change and no table rewrite: `leave_approval_rule` (one row per rule version: leave type,
companies as a UUID array, priority, Attendance-format criteria, optional day range, template) and
`leave_approval_rule_cutover` (one row per tenant once the administrator's conversion has replayed every employee
without a difference). Both have RLS and grants (application SELECT and INSERT; UPDATE only of
`superseded_at`/`superseded_by`; no DELETE). Policies call `app.is_admin()` and `app.admin_company_ids()` as InitPlans
(ADR 0181; timed by `test/leave-approval-rules-8990-policy-timing.test.ts`). An index on `leave_approval_rule(leave_type_id)` over every version serves the
`leave_type` foreign key's delete check and the leave type list's in-use test (rule versions are leave type history in
`core/leave-type-refs.ts`; added 14 December 2026 before any installation, so the hash above is the amended file's).
One retention function and one BEFORE
DELETE trigger on `company` keep a company that a current rule names (3700's Pay Item pattern); they restate no
existing function.

# Board d2736b4c: leave approval CC (renumbered from 8810), 14 December 2026

Reserve `8970_leave_approval_cc`, journal index `12370`, timestamp `1795495008970`, SQL SHA-256
`cf1af32fbae3aa699d64891a64af5266cb54a7f0064812bcde5996ce8d5582f0`. Renumbered from `8810_leave_approval_cc` (index
`12210`, reserved 9 December 2026 on main `5b8d1ef6a2`, never merged or installed; now released) because main's journal
now ends at `8910_overtime_line_quantity` (index `12310`) and a lower number arriving after 8910 would be silently
skipped. Only the file name and the header comment changed; the statements are byte-identical to the 8810 reservation.
Self-allocated on main `5db1156bde` during the 14 December builder round (claim recorded in the round's shared notes);
competing reservations still below the watermark (`8710`, `8730`, `8750`, `8770`, `8790`, `8890`) are being renumbered
by their own branches. No migration from 8690 to 8910 touches `leave_request`, `leave_approval_template`, `domain_event`
triggers or the identity-email relay, and 8970 restates no existing function. Admission must recheck both
installations' watermarks, ordered applied hashes and every competing reservation. Applies as the restricted owner.

Two columns with constant defaults (no table rewrite): `leave_approval_template.cc` and `leave_request.approval_cc`
(jsonb arrays, default `'[]'`), each with a plain shape CHECK that scans its table once inside the migration (every
existing row holds the default). Their only writers are `core/leave-approval-template.ts` (template CC sources) and
`core/leave.ts` (the recipients frozen at submission, copied on edit and split). Brief locks, bounded by a 5-second lock
timeout. One new table, `leave_approval_cc_delivery`, with RLS on, no grant but SELECT to `ai_hr_app`, and an admin read
rule that reads the administrator's companies once per statement (`admin_company_ids()` InitPlan; timing test
registered in `test/read-cost-ratchets/policy-rewrite-evidence.json`). An AFTER INSERT trigger on `domain_event` queues
rows for six leave decision events; it writes nothing for any other event. New owner functions: the claim, and the
relay's target/start/finish with `internal_auth_*` wrappers for the embedded login. The standalone identity-email agent
needs its installation grant step re-run before it reports the capability; until then rows stay pending. No data
change. This entry carries no deployment authority.

# Board 6b7f4edf: Alliance Bank file settings (renumbered from 8790), 14 December 2026

Reserve `9030_alliance_payment_settings`, journal index `12430`, timestamp `1795495009030`, SQL SHA-256
`3fa312c34c1b334361ed3cd9abe761a444029ef46b2249a187f5171d2c80f1fa`. Renumbered from the 9 December reservation `8790_alliance_payment_settings` (index `12190`,
timestamp `1795495008790`, SHA-256 `aaa27e91bc1a4ae8811f84b28a3bcf5dea4ce5274a8666024c6433584f8ec562`), which was never on
main or alpha and is released: main `013b98211e` has landed `8830` to `8910`, and a lower number arriving after them would
be silently skipped. Only the header comment changed. Claimed in the builder round of 14 December 2026; a scan of every
origin branch that day found `8920`, `8930`, `8940` (staging release batch) and `8970` in use, and the round's claims
list holds `8970`, `8990` and `9010`, so 9030 applies after all of them. Main `fb1623d233` has since landed `8920`, `8930` and `8940` (journal index
`12340`), all below 9030. Admission must recheck both installations'
watermarks, ordered applied hashes and every competing reservation. Applies as the restricted owner.

One nullable column, `company_bank_profile.alliance_payment_settings` (jsonb), and its shape check
`alliance_payment_settings_shape`, which admits a value only on an `alliance_bank` account, mirroring 3702's Maybank
settings. Existing rows stay NULL (not configured); no data change, no new grant (0072's table grant covers the column),
no policy or index change. Brief lock on a small configuration table, bounded by a 5-second lock timeout. The only
writer, `core/bank-profile.ts`, clears the value whenever the account's bank is not Alliance. This entry carries no
deployment authority.

# Board 7595a9c5 cut-over: the blank-Confirmation-Date rule only from a Group Join Date of 1 January 2027, 14 December 2026

Reserve `8950_employment_status_join_cutover`, journal index `12350`, timestamp `1795495008950`: returned to 8950,
goes first (owner, 14 December 2026, about 19:05 MYT: "Cut-over first at 8950 (Recommended)", replacing the earlier
"Renumber, go after" and its interim 9040 / `12440` / `1795495009040`, which never left a branch). Allocated above the
8940 watermark on main `fb1623d233` (staging's ledger ends at `1795495008940`) and below the combined release's 8970,
8990, 9010 and 9030, which build on top of it; 9050, 9070 and 9090 keep their numbers. Admission must recheck both
installations' watermarks, ordered applied hashes and every competing reservation. Applies as the restricted owner.

Owner decision, 14 December 2026, after the staging impact report listed 950 existing employments reading Probation
under 8920: "Should not change old data", then "Use 1 Jan 2027". Two new pure functions executable by `ai_hr_app`:
`app.employment_status_probation_on(date,date,date,date,date,date)` (rule 5 alone: R81 for a `hired_on` before
2027-01-01 or unknown, the recorded Confirmation Date only from that day) and the ten-argument
`app.employment_status_on(...,hired_on,day)`. The nine-argument ladder now delegates with an unknown join date (R81),
guarded by its 8920 prosrc hash. `app.information_document_metadata(uuid)`, its only database reader, passes
`e.hired_on` (prosrc hash and one-anchor guard). `app.access_workforce_list_facts()` gains `hired_on` as its last
column (DROP and CREATE of the installed body, prosrc hash guarded; owner, security definer, search path and grants
unchanged). New `app.personnel_overview_filter_fields_hired(date,uuid[])` (security definer, executable by `ai_hr_app`):
the narrow Personnel overview relation's rows plus `hired_on`, one key join on employment, no access function called;
the relation itself is unchanged because test oracles and 7770/8160 replays re-create it. No table, column, index,
policy, data or Access configuration change; no row locks. This entry carries no
deployment authority.
# Board b390f05c: why a login's account actions are unavailable (renumbered from 8750), 14 December 2026

Reserve `8940_account_access_reasons`, journal index `12340`, timestamp `1795495008940`, SQL SHA-256
`67e0a962f7a82a14e944408adfa3644ca495dddc492332d492834c3b790ec2d1` (bytes unchanged from the 8750 reservation).
Renumbered from `8750_account_access_reasons` (index `12150`, timestamp `1795495008750`, now released) under the owner's
decision of 8 December 2026 recorded in the 8690 entry. Integrated last, after 8920 (board 7595a9c5) and 8930 (board
5b6320fd), in one staging candidate on main `013b98211e` (journal ends at `8910`, index `12310`). 8830 restates two
Access configuration functions but not `app.account_management_subject` or `app.manual_identity_target`, which this
definer mirrors. Admission must recheck both installations' watermarks, ordered applied hashes and every competing
reservation. Applies as the restricted owner.

One new read-only definer, `app.account_access_reasons(uuid[],text)` (application), set-based over the requested
logins: `ok`, `out_of_scope` (with the legal names of the companies the caller does not administer), `other_provider`
or `no_login`, and whether `app.manual_identity_target` would admit creating that person's login. It uses 2106's scope
predicate without changing `app.account_management_subject`, which remains the only admission for account actions.
No table, column, policy, grant change to existing objects, index or data change; no Access configuration lock and no
row locks. This entry carries no deployment authority.
# Board 5b6320fd: Personnel All Employee Details as a background export (renumbered from 8730), 14 December 2026

Reserve `8930_personnel_details_export`, journal index `12330`, timestamp `1795495008930`, SQL SHA-256
`0da718ed447a75a5e866ff3aa110ef50c8753a89446dcd4b764219c4c4cd19e1` (bytes unchanged from the 8730 reservation).
Renumbered from `8730_personnel_details_export` (index `12130`, timestamp `1795495008730`, now released) under the
owner's decision of 8 December 2026 recorded in the 8690 entry. Integrated after 8920 (board 7595a9c5) and before 8940
(board b390f05c) in one staging candidate on main `013b98211e` (journal ends at `8910`, index `12310`). 8630 added a
different `bulk_job_kind` row (`company_organisation_publication`); no migration from 8510 to 8910 touches
`app.access_workforce_projection_company`. Admission must recheck both installations' watermarks, ordered applied hashes
and every competing reservation. Applies as the restricted owner.

One `bulk_job_kind` row (`personnel_details_export`, creator-exclusive, finalize as the application role), one new table
`app.personnel_details_export_part` (row security on, no policy, no application grant; 256 KiB parts that expire after one
day, cascade-deleted with their job) and two definers executable by `ai_hr_app`: `app.personnel_details_export_store`
(the job's lease holder while finalizing, every job company inside the creator's Workforce view) and
`app.personnel_details_export_read` (completed job, its creator only, unexpired, every company still inside the reader's
Workforce view), the 6980 payroll workbook pattern with `app.access_workforce_projection_company`. No existing table,
column, policy or data change. The export lane now runs this kind beside `payroll_transaction_export`, so the export
worker must be running the candidate before the kind is used. This entry carries no deployment authority.
# Board 7595a9c5: Employee Status reads the recorded Confirmation Date only (renumbered from 8710), 14 December 2026

Reserve `8920_employment_status_confirmation`, journal index `12320`, timestamp `1795495008920`, SQL SHA-256
`001651d87ff01bcab893edb4eb0b2741aaedc1880bbb36b3aaea4dd179909770` (bytes unchanged from the 8710 reservation; the header
comment still says "Allocated 8710"). Renumbered from `8710_employment_status_confirmation` (index `12110`, timestamp
`1795495008710`, now released) under the owner's decision of 8 December 2026 recorded in the 8690 entry: gated
reservations are renumbered above whatever has landed. Integrated with boards 5b6320fd (8930) and b390f05c (8940) in one
staging candidate on main `013b98211e`, whose journal ends at `8910_overtime_line_quantity` (index `12310`); staging's
applied ledger had 1,233 entries ending at `1795495008910` on 14 December 2026, and no origin branch or registered
worktree held a timestamp above it. No migration from 8510 to 8910 restates `app.employment_status_on`,
`app.probation_reconciliation_population` or `app.probation_reconciliation_schedule_tick`, so the prosrc guards still
hold. Admission must recheck both installations' watermarks, ordered applied hashes and every competing reservation.

Function bodies only. New immutable `app.employment_status_confirmation_date(date,date)` (final ?? confirmation) and
`app.probation_review_status_on` (0698's `app.employment_status_on` body, unchanged), both executable by `ai_hr_app`.
`app.probation_reconciliation_population(uuid,uuid)` and `app.probation_reconciliation_schedule_tick()` are repointed to
the review function at one exact anchor each, guarded by the SHA-256 of their installed prosrc (6600, read from staging on
8 December 2026), so the probation review population does not change. `app.employment_status_on` is replaced in place
(guarded by its 0698 prosrc; same signature, owner and grants): Probation when the recorded confirmation is blank or in
the future. No table, column, index, policy or data change; no Access-exclusive lock on a table. Before release, run
`scripts/probation-status-impact.sql` read-only on the target and hand the result to the reporter. This entry carries no
deployment authority.

# Board 6b85f06a: Rewards access has one owner (renumbered from 8890), 14 December 2026

Reserve `9010_reward_access_single_owner`, journal index `12410`, timestamp `1795495009010`, SQL SHA-256
`4b915e9004835dd7606289570f8151acf801f1be4d083698ab3268aa71ca06cf` (bytes unchanged from the 8890 reservation; the
header comment still says "Allocated 8890"). Renumbered from `8890_reward_access_single_owner` (index `12290`, timestamp
`1795495008890`, never applied anywhere, now released), itself renumbered from `8610` (index `12010`, SHA-256
`5d13ada5e8ccbb21e77391705b62b2165254936b1e59b85196a8c2dbb1cbf4d5`, never applied), under the owner's decision of
8 December 2026 recorded in the 8690 entry: main now ends at `8910_overtime_line_quantity` (index `12310`), and the
10-11 December staging release carried candidate `013b98211e` with 8910, so 8890 would be silently skipped. 9010 is above the claims of the parallel
14 December builder round (8970 and 8990 for board d2736b4c). The 9001-9995 files on 10-11 November branches are
unapplied drafts with older timestamps (`17933300...`), replaced by their 5xxx renumbers, and do not compete. Built on
main `013b98211e` (== alpha), whose journal ends at `8910`. None of 8830, 8850, 8860, 8870, 8880 or 8910 defines a
function or policy this migration restates, so no body needed regeneration. Merged again with main `fb1623d233`
(journal ends at `8940_account_access_reasons`, index `12340`); 8920, 8930 and 8940 restate none of its functions
either. Admission must recheck both installations'
watermarks and ordered applied hashes and every competing reservation: a lower number arriving after 9010 is applied
would be silently skipped. Applies as the restricted owner.

Regenerated against main's current bodies: `app.reward_config_change_recipients` and `app.reward_data_sync_recipients`
keep 8670's rules (still employed = `terminated_on` empty or later than today in Kuala Lumpur; a blocked login is not
addressed) and 8510's voided-employment filter; `app.reward_config_editor_companies` and `app.reward_group_grant_people`
keep 8510's voided-employment filter. `app.reward_upload_checker_recipients` (8690, owned by the confined
`ai_hr_reward_upload_reader`) is not touched, so no DBA prerequisite is needed for this migration. The restated bodies
are full `CREATE OR REPLACE` statements without installed-body guards (as 8610 was): any later migration that edits one
of the restated Rewards authority functions must be regenerated against this one if it lands after it.

Security Center roles stop giving Rewards access. Two new tenant tables (`reward_access_carryover`,
`reward_access_review`; row security on with no policy and no application grant, as 8410), `reward_scope_grant.cycle_id`
becomes nullable for company HR Admin (Rewards) rows with a widened role CHECK and a shape CHECK (every existing row
satisfies both), seven new functions and restated Rewards authority functions (owner, definer flags, search paths and
grants kept; no other policy text changes). The two 2250 restrictive stage policies (`reward_entry_group_stage_update`,
`reward_decision_group_stage_insert`) are re-created so that HR Admin (Rewards) alone does not confine its holder to a
review stage (timing evidence `test/reward-access-9010-policy-timing.test.ts`). A one-off set-based carry-over lists
Security Center admins with no Rewards grant as pending (no access) for Group Rewards to keep or revoke. Access-exclusive
locks: the ALTERs on `reward_scope_grant` and the brief DROP/CREATE POLICY locks on `reward_entry` and `reward_decision`,
so install it in a release window, not under load. Decision record:
[ADR 2026-12-08](adr/2026-12-08-rewards-access-single-owner.md). This entry carries no deployment authority.

# Board a9cfdca9: Security Center Role / User Groups delete guard (renumbered from 8530), 10 December 2026

Reserve `8830_access_role_group_delete_guard`, journal index `12230`, timestamp `1795495008830`, SQL SHA-256
`144ef70949c939f84828b4e85bdb8d443d3c050725cbc6650da849755ed24565` (bytes unchanged from the 8530 reservation; the
header comment still says "Reserved 8530"). Renumbered from `8530_access_role_group_delete_guard` (index `11930`,
timestamp `1795495008530`, now released) under the owner's decision of 8 December 2026 recorded in the 8690 entry:
gated reservations are renumbered above whatever has landed. Slot assigned by the board-round coordinator (10 December
2026). Built on main `897b778ff8`, whose journal ends at `8690_reward_upload_checker_rule` (index `12090`). Competing
reservations on other open branches: `8710` to `8810` (8710, 8730, 8750, 8770, 8790, 8810) and `8850` to `8910` (8850,
8860, 8870, 8880, 8890, 8910). Admission must recheck both installations' watermarks, ordered applied hashes and every
competing reservation: a lower number arriving after 8830 is applied would be silently skipped.

Two `CREATE OR REPLACE` bodies of functions defined in 0579 (main has no later definition of either up to 8690, so the
bodies need no regeneration): `app.access_configuration_editor_metadata` adds `groups` (`id`, `roleKey` =
`access_group.legacy_key`) to the configure-gated editor metadata, and `app.access_configuration_commit` refuses
`retireGroup` for a default role group (`access built in`) or a group with any current member, direct or derived from
`role_assignment` (`access assigned`). No table, column, view, policy, grant, owner or data change; no Access-exclusive
lock beyond the catalogue lock of CREATE OR REPLACE. Applies as the restricted owner. This entry carries no deployment
authority.

# Boards fc1ce5ce and 045cfc16 rev 2: Team Review migrations renumbered above 8690, 10 December 2026

Supersedes the 8 December reservations `8550_reward_activity_current_grade` (index `11950`) and
`8560_reward_data_sync_route_requests` (index `11960`), which are withdrawn and must not be installed under those numbers.
Renumbered under the owner decision of 8 December 2026 (recorded in the `8690` entry below): a gated reservation lower
than what has landed would be silently skipped, so it is renumbered above it. Slots assigned by the board-round
coordinator (10 December 2026, lane Team Review fc1ce5ce / 251eb59b / 045cfc16). Built on main `897b778ff8`, whose
journal ends at `8690_reward_upload_checker_rule` (index `12090`); staging has `8690` applied.

- `8850_reward_activity_current_grade`, journal index `12250`, timestamp `1795495008850`, SQL SHA-256
  `1aa0a51475f757aec6a10124fc623c4cab5fa712e7319550f91d7acf681aae45` (bytes unchanged from 8550).
- `8860_reward_data_sync_route_requests`, journal index `12260`, timestamp `1795495008860`, SQL SHA-256
  `3f3f82202b61711c6ff51568a8664fb6a00897920dddee0c37e77fbf68e66a0e` (was `320f924b7cb545a71d2eee4cafa183fa7441a33fb0cd5a63fe971fe23e3c56bb`
  as 8560). Regenerated: `app.reward_source_roster` is now restated from 8490's body (8490 added `voided_at IS NULL` to
  the confidentiality floor's manager and subject, which the 8560 text predated and would have reverted) and guarded by
  that exact installed source (prosrc SHA-256 `2292bbd49a488235604e5c129bf8f6fd5bc73a13bab85de16b2f115c32f0da65`). No
  other function it restates was changed by 8470–8690; the recipient functions 8670 / 8690 rewrote are called, not restated.

Competing reservations on other open branches: `8710`, `8730`, `8750`, `8770`, `8790`, `8810`, `8830`, `8870`, `8880`,
`8890` and `8910`. Admission must recheck both installations' watermarks, ordered applied hashes and every competing
reservation: a lower number arriving after 8850 / 8860 is applied would be silently skipped. Both apply as the restricted
owner.

8850: one function body, `app.reward_activity_page` (7950), appends a `currentGrade` detail element to a figures row when
the `reward-unit.recommendation-updated` payload carries one (stamped by the service for New grade changes from this
release). Visibility, signature, grants and owner unchanged; no table, column, policy or data change; no lock beyond the
catalogue lock of CREATE OR REPLACE.

8860: `reward_data_sync_run` (8270): nullable `requested_by`; its mode CHECKs are replaced by named ones (modes `nightly`,
`final`, `correction`, `catchup`, `request`; `as_of` never after 31 December of the year) and the one-system-run-a-night
unique index is rebuilt to leave requested runs out. The CHECKs validate the existing rows and the index build holds a
SHARE lock on the run table (small: one row per tenant and night), each under a brief Access-exclusive lock; no other
table is rewritten. `reward_entry_source_prior` gains nullable `after_source` (catalogue-only). New owner-only tables
`reward_data_sync_request` (one open request per review) and `reward_unit_data_check` (one latest check per review),
RLS on with no policy and no application grant. New definers granted to the application: `reward_data_correction_allowed`,
`reward_unit_sync_state`, `reward_data_sync_request`, `reward_cycle_headcount_check`; owner-only
`reward_unit_data_check_put`. Restates `reward_source_roster_allowed`, `reward_data_sync_admit`,
`reward_data_sync_begin`, `reward_source_roster`, `reward_data_sync_record`, `reward_data_sync_finish`,
`reward_data_sync_status`, `reward_data_update_view` and `reward_data_correction_begin`. No data step: the first nightly
run after install also updates reviews released to the Company CEO or with the BU CEO (decision (a)). Decision records:
[Data Centre ADR](adr/2026-11-30-reward-desk-data-centre-matrices.md) and
[Team Review ADR](adr/2026-11-30-reward-desk-team-review.md) (fc1ce5ce sections; owner decisions (a)-(c) approved 10 December 2026).
This entry carries no deployment authority.

# Boards 27025296 + 0015f666: Organisation & route Companies grid and editable cycle timeline, renumbered 10 December 2026

Reserve `8870_reward_org_companies_grid`, journal index `12270`, timestamp `1795495008870`, SQL SHA-256
`d1592f130e5f47dfdb0d6fa2ae93609ac58c1708114e74bf3f539f3d4393356b`, and `8880_reward_cycle_timeline`, journal index
`12280`, timestamp `1795495008880`, SQL SHA-256 `b94372b477e38aee753db139e491f87c665abba5a51a7660c89700e987269879`
(branch `claude/org-route-27025296`, PR 453). Renumbered from `8570_reward_org_companies_grid` (index `11970`, SHA-256
`390ad16d…0859`) and `8580_reward_cycle_timeline` (index `11980`, SHA-256 `89a500b2…f448`) under the owner's decision of
8 December 2026 (recorded in the 8690 entry below): a gated reservation is renumbered above whatever has landed. Slots
assigned by the board-round coordinator on 10 December 2026. Built on main `897b778ff8`, whose journal ends at
`8690_reward_upload_checker_rule` (index `12090`). Competing reservations of other open branches: `8710`, `8730`,
`8750`, `8770`, `8790`, `8810`, `8830`, `8850`, `8860`, `8890` and `8910`. Admission must recheck both installations'
watermarks and ordered applied hashes and every competing reservation: a lower number arriving after 8880 is applied
would be silently skipped. Both apply as the restricted owner.

8870 was regenerated against main's current bodies: `app.reward_org_employee_search`, `app.reward_org_seat_set` and
`app.reward_cycle_company_facts` keep 8510's voided-employment filters, `app.reward_config_create_planned_unit` keeps
8490's, and `app.reward_cycle_readiness` is restated from 8590's body (branch headcount from employee records). The
27025296 Matrices change moves to 8590's two-argument `app.reward_branch_ratings(integer,date)`; 8590's one-argument
wrapper is no longer restated. The new grid save refuses a voided employment. Otherwise unchanged from the 8570
reservation: one new table, `public.reward_company_bonus_structure` (RLS on, no policy, no application grant; definers
only), the definer `app.reward_org_grid_save` (EXECUTE to ai_hr_app), the helper `app.reward_org_listed`, and CREATE OR
REPLACE restates of `reward_org_route`, `reward_org_readiness_facts` and `reward_org_delete_company` (8170). 8880 is
unchanged from 8580 apart from its header (its three restated bodies, 7960 / 8270, are unchanged on main): one new
table, `public.reward_cycle_timeline_item` (definers only), six nullable `reward_calendar` start columns, seven new
definers with EXECUTE to ai_hr_app and two revoked helpers. No data change. ADRs
`docs/adr/2026-12-08-reward-org-companies-grid.md` and `docs/adr/2026-12-08-reward-cycle-timeline.md`. This entry
carries no deployment authority.

# Board 948d1662: Overtime Settings post a quantity to a Pay Item (renumbered from 8650), 10 December 2026

Reserve `8910_overtime_line_quantity`, journal index `12310`, timestamp `1795495008910`, SQL SHA-256
`2933b44024e34d293f63bd86bbcd60e7e5c95421c563beb8561325bad007f6f5` (bytes unchanged from the 8650 reservation; only the
file name moved). Renumbered from `8650_overtime_line_quantity` (index `12050`, reserved 8 December 2026 and never
applied) under the owner's decision of 8 December 2026 recorded in the 8690 entry: reservations below the landed
watermark are renumbered above it. Slot assigned by the board-round coordinator (10 December 2026). Built on main
`897b778ff8`, whose journal ends at `8690_reward_upload_checker_rule` (index `12090`). Competing reservations held by
other open branches: `8710`, `8730`, `8750`, `8770`, `8790`, `8810`, and the parallel refreshes `8830`, `8850`, `8860`,
`8870`, `8880`, `8890`; 8910 applies after all of them. No migration in 8470 to 8690 touches
`public.attendance_overtime_line`, so the SQL was not regenerated. Admission must recheck both installations' watermarks,
ordered applied hashes and every competing reservation: a lower number arriving after 8910 is applied would be silently
skipped. Applies as the restricted owner.

Three nullable columns on `public.attendance_overtime_line` (`quantity_unit`, `quantity_numerator`,
`quantity_denominator`) and one CHECK, `attendance_overtime_line_money_or_quantity`, added NOT VALID and then validated:
either all three are null (every existing and every money line), or the unit is minutes, hours or days, the numerator and
denominator are canonical non-negative/positive integers and the line amount is `0` (the Payroll Pay Item prices the
quantity at transfer, ADR-0123 addendum). No new table, grant, policy, function or data change; every existing writer
leaves the columns null. This entry carries no deployment authority.

# Rewards upload checker recipients use the still-employed rule, 8 December 2026

Reserve `8690_reward_upload_checker_rule`, journal index `12090`, timestamp `1795495008690`, SQL SHA-256
`5e779f70c0ad1ac1e33840a592122e2ea2b12b888463059acc788e04be0cd5d9`. Slot assigned by the board-round coordinator
(8 December 2026). Built on the release batch `c19aa1838a` (`claude/release-8630-batch-b`), whose journal ends at `8670`
(index `12070`). The gated reservations `8530`, `8550`/`8560`, `8570`/`8580` and `8610` are renumbered above whatever has
landed when they are released (owner decision, 8 December 2026). Admission must recheck both installations' watermarks,
ordered applied hashes and every competing reservation: a lower number arriving after 8690 is applied would be silently
skipped. Applies as the restricted owner.

One function body, guarded by its exact installed source: `app.reward_upload_checker_recipients` treats a person serving
notice (termination recorded for a later day) as still employed, as 8430 and 8670 do. Owner, grants and signature are
kept and checked. No table, column, policy, grant, index or data change.

**Owner-gated release prerequisite.** The function belongs to the confined role `ai_hr_reward_upload_reader` (2208), so the
installation DBA (`sudo -u postgres`) must run `deploy/runner-control/reward-upload-reader-prerequisite.sql` immediately
before `pnpm db:migrate` and `deploy/runner-control/reward-upload-reader-cleanup.sql` immediately after, pass or fail. The
prerequisite grants `ai_hr_owner` a temporary INHERIT-only membership (no SET, no ADMIN); the cleanup revokes it. Without
it the migration refuses with a message naming the file, and nothing of the release is applied. Each installation's
privileged step needs the owner's approval. This entry carries no deployment authority.

# Rewards notice recipients and current-source grade join, 8 December 2026

Reserve `8670_reward_recipient_rules`, journal index `12070`, timestamp `1795495008670`, SQL SHA-256
`6e48a16d65c3dfda66961bd0d8ef6a9d23ed86f27014c27df6964efaaba0966f`. Slot assigned by the board-round coordinator
(8 December 2026). Built on main `9118c8f024`, whose journal ends at `8510` (index `11910`). `8530` to `8650` are
reserved by other open branches; 8670 applies after all of them. `8610_reward_access_single_owner`
(`claude/rewards-access-6b85f06a`) restates `app.reward_config_change_recipients` and `app.reward_data_sync_recipients`:
if it lands first, this migration's body guard refuses and must be regenerated against 8610's bodies; if this lands
first, 8610 must keep the new rules (`test/reward-recipient-rules-db.test.ts` fails otherwise). Admission must recheck
both installations' watermarks, ordered applied hashes and every competing reservation: a lower number arriving after
8670 is applied would be silently skipped. Applies as the restricted owner.

Function bodies only, each guarded by its exact installed source: four Rewards recipient functions use one
still-employed rule (`terminated_on` empty or later than today in Kuala Lumpur), two of them also leave out users whose
login is blocked, and `app.reward_current_source` binds its `job_grade` join to the employment's tenant.
`app.reward_upload_checker_recipients` keeps the old rule: it belongs to the confined role
`ai_hr_reward_upload_reader` (2208), which the restricted owner cannot replace without a role-membership change. No table,
column, policy, grant, index or data change; no Access configuration lock. This entry carries no deployment authority.

# Board 87757bca: publish Group structure mapping changes in the background, 8 December 2026

Reserve `8630_group_structure_background_publish`, journal index `12030`, timestamp `1795495008630`, SQL SHA-256
`7dc1372337421d4a08d17721b5afd248bf713eda8f6e8debb46d1dae45937c75`. Slot assigned by the board-round coordinator (8 December 2026; 8640 also held). Built on
`claude/group-structure-restore-bdaae643` `a4fae89cd7` (8430 and 8450 not yet on main). Admission must recheck both
installations' watermarks, ordered applied hashes and every competing reservation: a lower number arriving after 8630
is applied would be silently skipped. Applies as the restricted owner. Decision record:
[ADR 2026-12-08](adr/2026-12-08-group-structure-background-publish.md).

Adds the owner-only table `company_organisation_publication` (RLS enabled, no application grant; one unfinished
publication per tenant by a partial unique index) and the `company_organisation_publication` bulk-job kind (exclusive
per tenant, default lane). New definers: `company_organisation_publication_start`, `_retry`, `_job`, `_plan`, `_step`,
`_record`, `_finish`, `company_organisation_run_report_rows` (application) and the internal
`company_org_publication_job_run`. Restates `company_organisation_run_view` (adds `publishing`, the publication's
progress and `publishBlocked`) and `begin_company_organisation_publication` (refuses while a publication is updating
employees) from their exact 2126 sources. No existing column, constraint, policy or row changes; no Access-exclusive
lock. This entry carries no deployment authority.

# Board 6035dd7a: Branch performance rating headcount from employee records, 8 December 2026

Reserve `8590_reward_branch_headcount`, journal index `11990`, timestamp `1795495008590`, SQL SHA-256
`1c2202057bb48a52a58c6e74bc673ce9612476821d1bbf145796d36c1d331ea8`. Slot assigned by the board-round coordinator (8 December 2026; 8600 also reserved
for this lane, unused). Built on main `9cb44fe8be` and merged with main `9118c8f024`, whose journal ends at `8510`
(index `11910`). Every employment read in its functions filters voided rows (8490 + 8510), as
`test/reward-voided-employment-inventory-db.test.ts` requires. Admission
must recheck both installations' watermarks, ordered applied hashes and every competing reservation.

Function bodies only, each owned by the migration owner: new internal definers `app.reward_branch_people`,
`app.reward_branch_eligibility`, `app.reward_yer_scope`, `app.reward_branch_headcounts`,
`app.reward_branch_headcount_moves`; new application reads `app.reward_branch_ratings(integer,date)` and
`app.reward_branch_headcount_people`; `CREATE OR REPLACE` of the 8290 `app.reward_branch_ratings(integer)`,
`app.reward_yer_population`, `app.reward_yer_branches`, `app.reward_yer_branch_save`, `app.reward_yer_copy`,
`app.reward_unit_branch_facts` and the 8410 `app.reward_cycle_readiness`. No table, column, index, policy, existing
grant or data change; no backfill; no Access-exclusive lock.

Ordering with 8510 (now on main, applied on staging): 8510 patches the installed
`app.reward_cycle_readiness` behind a SHA-256 guard of its 8410 body. 8590 restates that function with 8510's one
`voided_at IS NULL` anchor already in it, so 8510 must apply before 8590 (journal order does this); if 8510 were
renumbered above 8590 its guard would refuse. This entry carries no deployment authority.

# Board 3a58ec92: employment never adds admin access; payroll_cycle reads for payroll administrators, 7 December 2026

Reserve `8470_payroll_cycle_admin_read`, journal index `11870`, timestamp `1795495008470`, SQL SHA-256
`4735ff5c69b36bc956907ce622d1a486dbd6a22d6dc462eaf63c523705b5a6eb`. Slot assigned by the board-round coordinator
(7 December 2026). Built on main `af1634bd7f`, whose journal ends at `8410` (index `11810`); `8430`
(`claude/review-cancel-6ea6a6fc`) and `8450` (`claude/group-structure-restore-bdaae643`) are reserved by other open
branches of the same round, and 8470 applies after both. Admission must recheck both installations' watermarks, ordered
applied hashes and every competing reservation: a lower number arriving after 8470 is applied would be silently skipped.
Applies as the restricted owner. Decision record: [ADR 2026-12-07](adr/2026-12-07-admin-scope-role-covered.md).

One policy and one function. `payroll_cycle_rls` keeps its write rule and gains a read rule: the companies the session
administers payroll for (8210's `app.payroll_admin_company_ids()`, unchanged, guarded by its exact source) or the cycles
of the session's own payslips (new owner definer `app.payroll_own_payslip_cycle_ids()`), each asked once per statement
(timing evidence `test/payroll-cycle-admin-read-8470-policy-timing.test.ts`). EXECUTE on both goes to every grantee of
`payroll_cycle` (the 7480 derivation). ALTER POLICY takes a brief Access-exclusive lock on `payroll_cycle` (a small
catalogue); no Access configuration lock. No table, column, index or data change. This entry carries no deployment
authority.

# Board 6ea6a6fc: cancel and restore a Rewards review, remove a review plan with its reviews, 7 December 2026

Reserve `8430_reward_review_cancel_restore`, journal index `11830`, timestamp `1795495008430`, SQL SHA-256
`abf6d12d427d2e4aab148d765ac9fc66608a60b7696a0366fc0c91491325a517`. Slot assigned by the board-round coordinator
(7 December 2026). Built on main `af1634bd7f`, whose journal ends at `8410` (index `11810`). Admission must recheck both
installations' watermarks, ordered applied hashes and every competing reservation: a lower number arriving after 8430 is
applied would be silently skipped. Applies as the restricted owner. Decision record:
[ADR 2026-12-07](adr/2026-12-07-reward-review-cancel-restore.md).

Swaps the annual one-review unique index for `reward_annual_unit_live_unique` (excludes `withdrawn`; built before the
old index is dropped, so the rule never lapses; the build holds a SHARE lock on `reward_unit` for the build and the
drop a brief Access-exclusive lock, so install it in a release window, not under load).
Adds one owner-only UPDATE policy on `reward_company_year_review` (`reward_config_creation_year_repoint`, timing evidence
`test/reward-review-cancel-8430-policy-timing.test.ts`). New owner definers: `reward_review_cancel_allowed`,
`reward_review_cancel_rows`, `reward_review_cancel_apply`, `reward_review_restore_apply`, `reward_config_item_reviews`,
`reward_config_item_remove_reviews`, `reward_review_archive`, `reward_review_cancel_recipients`. Restates 3701's
preparation decision guard, the 8170 planned-review creator and `reward_preparation_notices_v2`, each from its exact
current source. No table, column or data change. This entry carries no deployment authority.
# Board bdaae643 revision 2: the Group structure page returns (reversal of 8230), 7 December 2026

Reserve `8450_group_structure_restore`, journal index `11850`, timestamp `1795495008450`, SQL SHA-256
`083b728f126a1333524842de396419c61aaf485ed70ceccff5a4dbff471d476e`. Slot assigned by the board-round coordinator
(7 December 2026). Built on main `af1634bd7f`, whose journal ends at `8410` (index `11810`). Admission must recheck both
installations' watermarks, ordered applied hashes and every competing reservation: a lower number arriving after 8450
is applied would be silently skipped.

The owner approved reversing board bdaae643 (plan revision 2). 8230 stays applied and unchanged; this forward migration
only moves grants, behind a cutover fence. A `DO` block refuses (SQLSTATE 55000, nothing applied) while any tenant has a
`business_unit` run waiting for its check, a confirmed `business_unit` run whose employee re-tag is owed, failed or
stopped, or a `company_business_unit_retag` job queued or running. Then it gives `ai_hr_app` EXECUTE back on the nine
2126 run functions 8230 revoked (prepare, decide, process, begin/finish publication, projection rows, options, run view,
run report), with their installed bodies and authorization checks, and revokes it from the thirteen application-granted
8230 functions (preview, request, decide, withdraw, the four re-tag entry points, list, choices, waiting-for-me, batch,
history). No table, column, constraint, index, policy, function body, owner or row changes; no Access-exclusive lock.
Runs closed by 8230's data step stay closed (the legacy decide and process refuse a `closed` run). Published
`business_unit` runs and their mapping rows stay, ordered with the reviewed runs by effective date, publication time and
id. The `company_business_unit_retag` job kind stays installed (its handler finishes with nothing to do) so the worker
readiness check still finds it served. This entry carries no deployment authority.

# Voided employments kept out of the other Rewards readers, 8 December 2026

Reserve `8510_reward_voided_employment_reads`, journal index `11910`, timestamp `1795495008510`, SQL SHA-256
`506fef689285c4051f53fc05674c37f4f77261d7fc6c527ea2c68360e635bd0f`. Built on `8490_reward_voided_employment` (branch `claude/reward-voided-employment-8490`, PR 450), whose journal
ends at `8490` on top of main `b4a4b40702` (with `8430`). Same reservation scan as 8490 (8430, 8450 and 8470 held; nothing at or above `8480` besides 8490).
Applies as the restricted owner. **Release order: after 8430 and 8490 on every installation.**

Function bodies and one policy predicate; no table, column, view, grant, owner, signature or data change, no backfill.
42 Rewards functions (lists, pickers, seats, grants, access projection, notification recipients, readiness and upload
checks) get `voided_at IS NULL` at 47 exact anchors inserted into their installed definitions, each guarded by the
exact installed body (SHA-256 of prosrc, read from staging on 8 December 2026) and an exact anchor count, and checked
after. `app.reward_review_cancel_recipients` is 8430's: patched where 8430 is installed, skipped where it is not. The
`reward_upload_notice_employment` policy (2208) adds `voided_at IS NULL` for the upload reader's two definers; guarded
by the exact 2208 expression. 16 functions that start from a stored row by id, or are fingerprints, are left unchanged
with the reason recorded in the migration and in `test/reward-voided-employment-inventory-db.test.ts`, which fails any
future Rewards function that reads employment without deciding. This entry carries no deployment authority.

# Voided employments kept out of Rewards reviews and IR / ER cases, 8 December 2026

Reserve `8490_reward_voided_employment`, journal index `11890`, timestamp `1795495008490`, SQL SHA-256
`9753485438c66d0beae24a27cad15e2c55980082e4072a655c477b9a2fbccebb`. First built on main `9cb44fe8be` (journal ending at `8410`), rebased onto main `b4a4b40702`, whose journal ends at `8430` (index `11830`). A scan of every origin branch and
the local builder worktrees on 8 December 2026 found `8430` (PR 446, `claude/review-cancel-6ea6a6fc`), `8450` (PR 443,
`claude/group-structure-restore-bdaae643`) and `8470` (`claude/admin-company-scope-3a58ec92`) reserved and nothing at
or above `8480`. Staging's ledger then held 1,219 rows ending at `8430` (applied from the PR 446 candidate). Applies as
the restricted owner.

**Release order: after 8430 on every installation.** 8490 sorts above 8430; an installation that applied 8490 first
would then skip 8430 (a lower timestamp below an applied watermark). Staging already has 8430, and main now carries it
(PR 446). The creator guard accepts both its 8170 body and its 8430 body.

Function bodies and one policy predicate; no table, column, view, grant, owner, signature or data change, no backfill.
`app.reward_source_roster` (8270) is restated with `voided_at IS NULL` on its three employment references (guarded by the
exact 8270 body). `app.reward_config_create_planned_unit` (8170 or 8430), `app.reward_er_case_save` and
`app.reward_er_case_employees` (8410) get the same predicate inserted at exact, counted anchors in their installed
definitions, each guarded by the exact installed body. The `reward_setup_employment_source` policy on employment (2205)
adds `voided_at IS NULL`, so the two ai_hr_reward_setup_reader definers (uploaded-awards roster, bound creator) stop
seeing voided rows with no function change; guarded by the exact 2205 expression. ALTER POLICY takes the table's
catalogue lock for the statement only. Read-only audit on staging (8 December 2026): 1,985 voided employments, all with
a live assignment and pay, none yet in a review. About 50 further Rewards definers that list, seat, grant or notify are
left to a separate change (no money row). This entry carries no deployment authority.

# Gate timeout reliability: the run register's native payslip filter, 5 December 2026

Reserve `8370_payroll_native_artifact_effective_inline`, journal index `11770`, timestamp `1795495008370`, SQL SHA-256
`e6875fd817d0a7dcdacd01dc60a3319016012fe61f18dfba53a52c48daf0050a`. Built on main `15cab8837a`, whose journal ends at
`8270` (index `11670`). The coordinator's brief for this work names `8280` (BOARD 1, branch `claude/period-unlock-02e2e6f6`)
and `8290`/`8310`/`8330` (branches `claude/branch-ratings-36a2e10b`, `claude/ir-er-cases-5932fc04`,
`claude/payroll-exclusion-revoke-delete`) as reserved and asks for a number above `8350`; a scan of every origin branch and
the sibling builder worktrees on 5 December 2026 found nothing at or above `8340`. Depends on 6695
(`app.payroll_history_effective_ids`), 7010 (`app.payroll_history_effective`) and 7870 (the restated body), each guarded by
its exact source. Applies as the restricted owner. Admission must recheck both installations' watermarks, ordered applied
hashes and every competing reservation.

One function body: `app.payroll_history_native_artifact_allowed` writes the effective term as the inlinable set owner
instead of the nested scalar definer, so it is planned once per statement instead of once per payslip (measured
19.7 s of 22.5 s in focused run 47530330981). No table, column, view, policy, grant, owner, signature or data change, and
no lock beyond the catalogue lock of CREATE OR REPLACE. This entry carries no deployment authority.

Releases 6 December 2026 on main after 8330 (staging ledger then 1,216 rows, max `8330`): 8370 sorts above every applied
migration; 8310 (PR 428) renumbers above it (to 8410). SQL bytes and SHA-256 unchanged.

# Board 6c833a14 follow-up: payroll_exclusion has no application DELETE, 5 December 2026

Reserve `8330_payroll_exclusion_revoke_delete`, journal index `11730`, timestamp `1795495008330`, SQL SHA-256
`c7b9cba8710df2f558463bbc90d6d6e776b0de946db4e6609fe3c76bce863b34`. Slot assigned by the board-round coordinator
(5 December 2026). Built on main `1f07f55517`, whose journal ends at `8210` (index `11610`); a scan of the origin branches
on 5 December 2026 found 8230, 8250, 8270, 8290 and 8310 held by open branches and nothing at `8330`. Admission must
recheck both installations' watermarks, ordered applied hashes and every competing reservation: a lower number arriving
after 8330 is applied would be silently skipped.

One statement, `REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.payroll_exclusion FROM ai_hr_app`. Staging's
read-only acceptance found `ai_hr_app` holding DELETE on the 8210 table, given by the installation's
`ALTER DEFAULT PRIVILEGES FOR ROLE ai_hr_owner` (deploy/bootstrap-db.sql), although 8210 grants only SELECT, INSERT and
UPDATE. Revoking a privilege that is not held is a no-op. No row, column, policy, function or other grant changes, no
Access-exclusive lock. The 8170 tables (`reward_year_cycle`, `reward_org_seen`, `reward_org_change`) already run
`REVOKE ALL ... FROM PUBLIC,ai_hr_app` and 8190 creates no table, so nothing else from this round needs the same fix.
This entry carries no deployment authority.

Releases alone 6 December 2026 on main `1cf69e8601` (staging ledger 1,215 rows, max `8300`): 8330 sorts above every
applied migration. 8310 (PR 428) is not on main and renumbers above 8330 (to 8410), so no later entry sits below this
watermark. SQL bytes and SHA-256 unchanged.

# Board 02e2e6f6: Payroll Process Unlock, closed-run change log, By Import rows, scoped Revert, 5 December 2026

Reserve `8300_payroll_closed_run_change`, journal index `11700`, timestamp `1795495008300`, SQL SHA-256
`8ca55e1c589111f865bd3c40f660d02678a3dbd02112cda8239b775a930c67af`. Built on main `4ab68541e1`, whose journal ends at
`8170` (index `11570`, `1795495008170`). The coordinator reported `8170` (applied), `8190`, `8210` and `8230` used or
reserved by branches not yet on main; a scan of every origin branch on 5 December 2026 found `8190_reward_cycle_readiness_year`,
`8210_payroll_exclusion` and `8230_company_business_unit_owner` and nothing above `8230`, so this takes the next slot
above every reservation. Admission must recheck both installations' watermarks, ordered applied hashes and every
competing reservation.

New: `app.payroll_closed_run_change` (append and consume only; RLS enabled and forced; `ai_hr_app` SELECT, INSERT and
UPDATE of `consumed_at` and `consumed_by_history_id` only; read where the run is visible, insert only for a closed
native run the caller administers payroll for, consume only an unconsumed row of such a run), its partial unique index
on unconsumed (batch, employment, source) and an employment index. No existing table, row or policy changes; no
backfill; no Access-exclusive lock. This entry carries no deployment authority.

Amended 5 December 2026, owner approval ("Yes, widen it"), before 8250 was applied anywhere (staging was at main
`17175126a2`, which does not contain it): the SQL bytes and SHA-256 above changed (previously
`31448d745ef4b4c03d485b971c5b935d3090d868872ea132601d6ea78336263e`). Appended statements: `CREATE OR REPLACE` of the
6690 trigger function `app.payroll_history_maintenance_state_bind()` (owner, SECURITY DEFINER, search path, ACL and
trigger unchanged), which now accepts a `remove_batch` removal of `attemptId` plus `alsoAttemptIds` (every one
confirmed and not the removal itself, the record holding a revision of at least one, the new state the old minus every
one of them); and a new private overload `app.payroll_history_maintenance_legacy_proven(uuid,uuid,jsonb,uuid,uuid[])`
(SECURITY DEFINER, STABLE, pinned search path, no EXECUTE to PUBLIC or `ai_hr_app`). The 6690 single-import
`legacy_proven(uuid,uuid,jsonb,uuid,uuid)` is unchanged. No table, row or policy changes.

Amended again 5 December 2026, before 8250 was applied anywhere (staging ledger at 1,212 rows, max `8230`): the
`payroll_closed_run_change_source` check widened from `^[a-z_]{1,40}$` to `^[a-z0-9_]{1,40}$`. The source of a
change is a recalc change category, and `cp38` (a category since the CP38 build) has digits: full gate 47467998886
refused a CP38 correction on a closed run (23514, test/cp38-corrections-bc6b5490.test.ts). The SQL SHA-256 above
changed again (previously `d169ae9b4dfff2626685607bc17c6cebcf2cc06bdb5bc1fdb947e557e811a976`). No other statement changed.

Renumbered 5 December 2026 from `8250` (journal index `11650`, timestamp `1795495008250`) to `8350`, before it was
applied anywhere (staging ledger at 1,212 rows, max `8230`), at the coordinator's request: the ready chain
`8270`, `8290`, `8310` and `8330` (PR 431) can then release ahead of this item without a timestamp below an applied
watermark. The SQL bytes and SHA-256 above are unchanged; only the file name, journal entry and pins moved. The
amendment notes above that say `8250` describe this same migration. `8250` is released and must not be reused
without a fresh allocation check.

Renumbered again 5 December 2026, `8350` (index `11750`, `1795495008350`) to `8280`, agreed with the coordinator before
it was applied anywhere: staging, main and alpha at `15cab8837a` (ledger 1,213 rows, max `8270`), and the 8290, 8310 and
8330 chain held for fixes. 8280 sorts above every applied migration and below that chain, so this item can release first
without any later migration sitting below an applied watermark. A scan of every origin branch found nothing at 8271-8289;
8280 restates no object 8290, 8310 or 8330 touches. SQL bytes and SHA-256 unchanged. `8350` is released.

Renumbered a third time 5 December 2026, `8280` (index `11680`, `1795495008280`) to `8390`, at the coordinator's request
and never applied anywhere (staging at `15cab8837a`, ledger 1,213 rows, max `8270`): the 8280 release gates failed on
measurement tests, so the coordinator's 8290, 8310, 8330 and 8370 (PR 438) release first. 8390 is the next free slot above
8370 (scan of every origin branch). SQL bytes and SHA-256 unchanged. `8280` is released.

Renumbered a fourth time 6 December 2026, `8390` (index `11790`, `1795495008390`) to `8300`, never applied anywhere, on
the owner's instruction to release this item straight after the coordinator's 8290 ("Yes, do both") and with the
coordinator's agreement: 8300 sits above 8290 and below 8310, 8330 and 8370; a scan of every origin branch found nothing
at 8291-8309. SQL bytes and SHA-256 unchanged. `8390` is released.

# Board bdaae643: Business Unit owned by the Organization page, 4 December 2026

Reserve `8230_company_business_unit_owner`, journal index `11630`, timestamp `1795495008230`, SQL SHA-256
`50c532f2b11a7d608af5a13f14bd27cec98532102ae3039ecaf4a8b55e2c00cb`. Built on main `fabaa5f372`, whose journal ends at
`8170` (index `11570`). Allocated by the coordinator above the unapplied reservations `8190` (Cycle readiness, c0d8f827)
and `8210` (6c833a14, other branches); its timestamp is above 8210's. Depends on 2126 (the organisation run, mapping,
`company_org_mapping_at`, `company_org_resolve`, `company_org_hr`, `company_org_bu_usable`, `company_org_append_event`
and its audit permit), 3701 (run access), 5121, the bulk-job kernel tables and 8170 (`company_business_unit_facts`,
the Review Plans outbox on `organisation-tag-run.published`). Applies as the restricted owner. Admission must recheck
both installations' watermarks, ordered applied hashes and every competing reservation.

Hash change before first application (5 December 2026, release controller, gate 47445168099): `app.company_bu_doer_authorised` copied 2126's `company_org_hr` body from before 5071, so it read the stored `access_capability` catalogue; it now reads `app.access_capability_effective(app.current_tenant_id())` as 5071 made `company_org_hr` do (test/workforce-capability-publication.test.ts). The earlier SHA-256 `3c9312e9…` was never applied on any installation (staging's ledger ended at 8210) and no other branch carried it.

No new table. New columns on the existing RLS-forced, owner-only `company_organisation_run` (`batch_id`, `company_id`,
`request_reason`, `closed_reason`, `closed_at`, `retag_job_id`) and `company_organisation_mapping`
(`before_business_unit_id`); the kind and state CHECKs are dropped and re-added with `business_unit` and `closed` after
a review of every writer (only the 2126 definers and the new 8230 definers write these tables). New bulk-job kind
`company_business_unit_retag`. New definers: request / decide / withdraw a Business Unit change, the re-tag plan and
start (refused while a job of the batch is queued or running), the Group Rewards confirmation's same-transaction
admission under the doer (`company_business_unit_retag_admit`: the doer's real current grants, set only around the
kernel enqueue and restored), the job's once-per-job authority re-check that releases the lines to owed
(`company_business_unit_retag_authorised`), the list, choices, waiting-for-me, batch and history reads, and the owner-only data step
`app.company_organisation_close_open_runs` (run separately by `scripts/company-organisation-close-open-runs.ts`, dry run
first; deployment does not run it). Revokes the application EXECUTE on the old run workflow functions. Adds one typed
branch to `app.guard_letter_notification` (the 6300 needle-replace pattern) for the checker notice of a Business Unit
change (`app.company_bu_notice_valid`), and widens the `notification_audience_xor` CHECK by that one kind (NOT VALID, then VALIDATE).

# Boards 36a2e10b + a40dcebd: Branch performance rating table and YER Branch in Data Centre, 5 December 2026

Reserve `8290_reward_branch_ratings`, journal index `11690`, timestamp `1795495008290`, SQL SHA-256
`46a894b759b8178e7b2fcd30900028e778e856d1df905ffe1a19d59dabfcff93`. Slot assigned by the coordinator (8230, 8250, 8270 and 8310 belong to parallel builders). Built
on main `17175126a2`, whose journal ends at `8190` (index `11590`); main `1f07f55517` (8210 at index `11610`) merged in, so 8290 follows 8210. Depends on 7970 and 8130 (`app.reward_merit_matrix_manage`,
the Matrices viewers, `app.reward_unit_merit`, whose 8130 body it restates adding `branch`), 8010 and 8050 (the
Activity log and its area list), 8170 (the year cycle) and 8190 (`app.reward_cycle_readiness`, restated from its body
with only D05 and M05 changed). Admission must recheck both installations' watermarks, ordered applied hashes and every
competing reservation.

New: three tables (`reward_branch_rating`, `reward_yer_branch`, `reward_branch_legacy`; RLS on, no policy, no application
grant), the `reward_config_change` area check widened with `branch_rating` and `yer_branch`, one `bulk_job_kind` row
(`reward_branch_recalc`; the worker must be upgraded, ADR 0185), the rating-table and YER Branch definers (reads, saves,
copy, upload facts, the recalculation mark), the company-deletion check `app.reward_branch_rating_company_in_use` and
internal helpers. A one-off backfill (with `reward_governance` row security lifted for the statement, the 8020 pattern)
copies the open years' branch-factor reviews into the two tables and records approved or posted ones as legacy; it
raises a NOTICE with the counts. No Access-exclusive lock. This entry carries no deployment authority.

Hash change before first application (5 December 2026, gate-fix builder, full gate 47515606485): `reward_branch_rating` had only the plain `company_id` key, so ADR-0174's catalogue guard (test/tenant-company-fk.test.ts) refused it. The table now also carries the validated NO ACTION `reward_branch_rating_company_tenant_fk` (`company_id`, `tenant_id`) → `company(id, tenant_id)`, the 8210 pattern, named in test/tenant-company-fk-upgrade.test.ts's board release keys. `reward_yer_branch` and `reward_branch_legacy` have no company column. Nothing 8310 restates changed. The earlier SHA-256 `ca20ea0bacf6702f6db3fe61a751fe5ca1c2bf72f7abddd621adfa1767a38dbb` was applied nowhere (staging ledger max `8270`, no 8290 row); the new one is `46a894b759b8178e7b2fcd30900028e778e856d1df905ffe1a19d59dabfcff93`.

# Boards 5932fc04 + 8144aa3b: IR / ER cases applied automatically in Team Review, 5 December 2026 (now 8410)

Reserve `8310_reward_er_cases`, journal index `11710`, timestamp `1795495008310`, SQL SHA-256
`6e89e2324f332e946a00478b9d13cf087c9fa73cbfc85972bcc5a1ad653046e8`. Built on main `17175126a2`, whose journal ends at `8190` (index `11590`); merged with main `1f07f55517`, whose journal
ends at `8210` (index `11610`), with 8310 after it; the
board batch of 4 December 2026 took `8230`, `8250`, `8270` and `8290`, and a scan of the pushed builder branches on
5 December 2026 found `8210`, `8230`, `8250` and `8270` and nothing at `8310`. None of those restates a function 8310
restates. Depends on 5400, 5580, 7710, 7970, 8070, 8080, 8120 and 8190 (the installed bodies it restates with marked changes).
Admission must recheck both installations' watermarks, ordered applied hashes and every competing reservation.

Hash change before first application (5 December 2026, release controller, approved by the coordinator the same day): 8290 (boards 36a2e10b + a40dcebd), released to staging before 8310, also restates `app.reward_cycle_readiness` from the 8190 body (D05 and M05 read the YER Branch values and the rating table) and re-adds `reward_config_change_area_check` with `branch_rating` and `yer_branch`. Applied after it, the original 8310 bytes would have put the 8190 D05 / M05 back and dropped both areas. 8310 now restates the 8290 body with only its own marked D04 / D07 changes (a three-way merge whose diff against 8290 is exactly 8310's change and whose diff against the earlier 8310 body is exactly 8290's), and its area list is the 5540 list plus `branch_rating`, `yer_branch` and `er_case`. Nothing else in 8310 restates an object 8230, 8270 or 8290 changed (functions, constraints, policies, triggers and grants checked). The earlier SHA-256 `484271e7e6b585896ac422616874cf96c5c252cc7d4a6e1b4ea6c1a61d4dabb7` was applied nowhere (staging ledger max `8270`, no 8310 row); the new one is `cf07c9329d9374d348008b324508ff02a72da5c73c9c4adbbcfc99224bd66959`.

Second hash change before first application (5 December 2026, gate-fix builder, focused run 47515754748): the Group ER contact's `select count(*) from reward_config_change` took 1,553 ms against the 1,500 ms ceiling. The cost was not the er_case rows (already one InitPlan) but `app.reward_config_change_visible` on every other row: about 4 ms a row for any principal who edits nothing there (a Group ER contact, a plain employee, a company administrator reading other companies' rows; measured alike on a diagnostic run), because each row re-asked `app.reward_config_editor` and `app.reward_config_library_viewer`. The 5400 read rule now asks those once per statement for every area: `app.reward_config_editor(NULL)`, `app.reward_config_library_viewer()` and the new owner-defined `app.reward_config_editor_companies()` (the tenant's companies `app.reward_config_editor` admits; EXECUTE to `ai_hr_app`, the rule's role) are InitPlans, and each row compares its `company_ids` with them. Same population as the unchanged function: an empty list needs the group editor, otherwise every listed company must be edited (a NULL entry needs the group editor), or a `salary` / `bonus` row and a library viewer. The restated `reward_cycle_readiness` body and the area list are unchanged. The earlier SHA-256 `cf07c9329d9374d348008b324508ff02a72da5c73c9c4adbbcfc99224bd66959` was applied nowhere (staging ledger max `8270`, no 8310 row); the new one is `986d0e33d572da6f5c5d1b755fcf8c0a3b961abba146fb0cfa49b7a1a94d6651`.

Third hash change before first application (5 December 2026, gate-fix builder): `app.reward_config_editor_companies()` asked `app.reward_config_editor(company)` (8070 body) once for every company of the tenant, a per-company function loop inside the change-log read rule's InitPlan (scale rule 2). It is now one set-based statement over the same company set: the principal's own questions once (live login, not viewing as, `app.reward_full_config_admin()`, the Group Rewards / CTRO group roles, the login and resignation-notice facts `app.reward_member_state` reads for a seat), then `reward_setup_grant`, `reward_member` / `reward_unit`, `role_assignment` with the session's hr_admin grants, and the company tree (the latest published mapping in effect, else `company.parent_company_id`, walked once for every company) joined once. `app.reward_member_people_fingerprint` is asked only for a restored CTRO / Group Rewards seat while its holder is under notice. SECURITY DEFINER, the fixed search path, the tenant guard and the grants (REVOKE ALL FROM PUBLIC, EXECUTE to `ai_hr_app`) are unchanged; `app.reward_config_editor`, the read rule and everything else in 8310 are unchanged. Equivalence: test/reward-config-editor-companies-8310-equivalence.test.ts (71-company scale fixture, 19 personas, the new array equals `array_agg(c.id ORDER BY c.id) WHERE app.reward_config_editor(c.id)` and an independent expected set). The earlier SHA-256 `986d0e33d572da6f5c5d1b755fcf8c0a3b961abba146fb0cfa49b7a1a94d6651` was applied nowhere (staging ledger max `8270`, no 8310 row); the new one is `6e89e2324f332e946a00478b9d13cf087c9fa73cbfc85972bcc5a1ad653046e8`.

Renumbered 6 December 2026, `8310` (index `11710`, `1795495008310`) to `8410_reward_er_cases`, journal index `11810`, timestamp `1795495008410`, at the coordinator's request and never applied anywhere (staging and main at `1cf69e8601`, ledger max `8300`): 8330 (PR 431's `8330_payroll_exclusion_revoke_delete`) and 8370 (PR 438's `8370_payroll_native_artifact_effective_inline`, index `11770`) release first, and 8410 sorts after both. A scan of every origin branch on 6 December 2026 found no migration file at 8371-8499 and no journal or allocation entry naming `8410_` or `1795495008410`. Neither 8330 (a `payroll_exclusion` privilege revoke) nor 8370 (`app.payroll_history_native_artifact_allowed`) restates an object 8410 creates or restates. `8310` is released and must not be reused without a fresh allocation check; the entries above that say `8310` describe this same migration.

Fourth hash change before first application (6 December 2026, gate-fix builder, full gate 47560311541): `test/rewards-config-grants-lock.test.ts` (5620) refused the read rule because it called `app.reward_config_library_viewer()` directly as an InitPlan, and that predicate is an application call only, in no policy (EXECUTE to `ai_hr_app` alone). The rule now asks the same question through the new owner-defined `app.reward_config_change_library_reader()` (SECURITY DEFINER, fixed search path, STABLE; `SELECT coalesce(app.reward_config_library_viewer(),false)`; REVOKE ALL FROM PUBLIC, EXECUTE to `ai_hr_app`, the rule's role, which every role reaching the rule holds). Still one InitPlan per statement; the population, every other statement and `app.reward_config_library_viewer()` itself are unchanged. Checked by the 8410 policy-timing test (the rule depends on the helper and not on the predicate; the helper's grants against every role the rule reaches; helper equals predicate for four personas). The earlier SHA-256 `6e89e2324f332e946a00478b9d13cf087c9fa73cbfc85972bcc5a1ad653046e8` was applied nowhere (staging ledger max `8300`, no 8310 row); the new one, of `8410_reward_er_cases.sql`, is `90068dfa98cec8e540829881d7ab061b437ac37ff09adbbb07fba062aa4ff135`.

New: table `reward_er_case` (RLS on, no policy, no application grant; keys `(company_id,tenant_id)` and
`(employment_id,tenant_id)`), the nullable column `reward_entry.case_effects` (no default; NULL on every existing row
unless the backfill projects it), the BEFORE INSERT stamp trigger on `reward_entry`, the `er_contact` whole-group role
(grant CHECK widened) and the change-log area `er_case`, the case-list definers (`app.reward_er_case_allowed`,
`app.reward_er_contact_current`, list, employee picker, save, close, upload check, chunk apply and the upload's
change-log row, and the company-delete in-use boolean) and the owner-only projection, log and backfill; the
`bulk_job_kind` row `reward_er_case_upload` (tenant-exclusive, default lane). Restated with only marked changes: `app.reward_current_group_roles` (skips `er_contact`),
`app.reward_actor_holds_role`, `app.reward_config_change_visible`, `app.reward_group_grant_save`,
`app.reward_role_default_level`, `app.reward_role_level_options`, `app.reward_actor_page_level`, `app.reward_data_issues`,
`app.reward_data_check`, `app.reward_cycle_readiness` (8290 body, see the hash change above: D04 becomes a live count) and
`app.reward_config_created_unit_source` (7710 body: each entry also returns its projection). The 5400 read rule `reward_config_change_read` is
restated in the ADR 0181 per-statement form for the area `er_case` only (one `app.reward_er_case_allowed()` InitPlan per
statement; same population; a brief Access-exclusive lock on `reward_config_change` while the migration runs). The one-off backfill
(`app.reward_er_case_backfill`, run once by the migration with `reward_config_change` row security relaxed inside it)
turns Data check ER marks into cases and reports its counts by NOTICE and one system change-log row per tenant with
marks. No Access-exclusive lock on a read path. This entry carries no deployment authority.

# Board 6c833a14: Payroll Exclusion, 4 December 2026

Reserve `8210_payroll_exclusion`, journal index `11610`, timestamp `1795495008210`, SQL SHA-256
`28725656e8a122a9b3e25acd90cd12bf112c00ff630bfcd39fe71497a99705d5`. Slot assigned by the board-round coordinator
(4 December 2026); built on main `5e5f479a6f`, whose journal ended at `8160` (index `11560`); merged with main `fabaa5f372`, whose journal
ends at `8170` (index `11570`). `8190` stays reserved for c0d8f827 (not on main); 8210 sorts after both. A survey of main
found no 8200-8219 migration or journal entry. Admission must recheck both installations' watermarks, ordered applied hashes and
every competing reservation (the same round reserves neighbouring slots for other board items).

Adds one table, `public.payroll_exclusion` (employment + company keyed, effective-dated, inclusive `effective_to`, soft
remove), a gist exclusion constraint refusing overlapping live rows of one employment and company, two partial/list
indexes, ENABLE + FORCE row security, `SELECT, INSERT, UPDATE` to `ai_hr_app` (no DELETE), three policies in the ADR 0181
per-statement form, and one SECURITY DEFINER helper `app.payroll_admin_company_ids()` (EXECUTE to `ai_hr_app` only). The
table starts empty: no existing table, row, policy, function or grant changes, no Access-exclusive lock on an existing
relation, no backfill. Timing evidence: `test/payroll-exclusion-8210-policy-timing.test.ts`. This entry carries no
deployment authority.

# Boards 182c7136 + 88e26a6f: the Rewards nightly employee-data sync and the reward year's data, 5 December 2026

Reserve `8270_reward_year_data_sync`, journal index `11670`, timestamp `1795495008270`, SQL SHA-256
`316e93ebad0ec8fb21dfe27b6d17e830a4834caa2bbb07bda555568cb56242a7`. Built on main `17175126a2`, whose journal ends at
`8190` (index `11590`); merged with main `1f07f55517`, whose journal ends at `8210` (index `11610`), so the order is
8170 -> 8190 -> 8210 -> 8270 (8230 for bdaae643 sorts between 8210 and 8270 when it lands). The coordinator allocated 8270
on 4 December 2026 with `8230` (bdaae643), `8250` (another session) and `8290`/`8310` reserved; the timestamp sorts above
8250's slot. Depends on 6380 (the native system-kind kernel: `app.bulk_job_admit`, seals, held proofs), 7710 (the
creator's OneHR, architecture and floor sources), 7960/8190 (`app.reward_cycle_setting_valid`), 7970/8010 (the Data check
and readiness permission), 8170 (`reward_year_cycle`) and the reward tables it reads.

New: four tables (`reward_year_data`, `reward_data_sync_run`, `reward_unit_data_update`, `reward_entry_source_prior`;
RLS on, no application grant), the `reward_data_sync` bulk-job kind (the second native worker system kind, owner decision
4 December 2026), `app.bulk_job_admit()` restated from 6380 with one marked reward branch, the sync's owner-only functions
and the application's authorize-first readers and commands (status, year states, update flags / view / accept, What
changed, the late correction's opening, notice audiences), eight owner-only policies (`TO ai_hr_owner`; timing evidence
`test/reward-data-sync-8270-policy-timing.test.ts`), `app.reward_cycle_setting_valid` restated from 8190 (snapshot date a
31 December) and one owner-only trigger on `reward_cycle_setting` (that 31 December is the cycle's year). Backfills:
one `legacy` row per tenant for each reward year before the Kuala Lumpur install year minus one that has a year cycle,
and one appended revision (with a system change-log row) for saved cycle settings with another snapshot date
(`reward_config_change` FORCE row security lifted for that insert only, as 8120). No review changes, no Access-exclusive
lock on a request path. Admission must recheck both installations' watermarks, ordered applied hashes and every
competing reservation. This entry carries no deployment authority.

# Board 3ce28eef: Organisation & route keeps companies and Business Units in sync, 4 December 2026

Reserve `8170_reward_org_structure_sync`, journal index `11570`, timestamp `1795495008170`, SQL SHA-256
`e539f3a567bd560df0bb6f08f0c4befd0328674e81878f33c14a2b6955f1208a`. Built on main `5e5f479a6f`, whose journal ends at
`8160` (index `11560`); a scan of every origin branch and the sibling builder worktrees on 4 December 2026 found `8190`
reserved by the Cycle readiness builder (c0d8f827) and nothing at `8170`. Depends on 2126 (company_org_mapping_at,
company_org_resolve, company_org_bu_usable), 6100 (the Review Plans company outbox and tick), 7630, 7710, 7960, 8060,
8070, 8090/8100 and 8120 (the installed bodies it restates). Admission must recheck both installations' watermarks,
ordered applied hashes and every competing reservation.

New: `app.company_business_unit_facts(date)` (the organisation-domain company → Business Unit reader), three tables
(`reward_year_cycle`, `reward_org_seen`, `reward_org_change`; RLS on, no policy, no application grant), the year-cycle
functions, the year list `app.reward_year_companies`, the organisation sync (run by the Review Plans company tick), two
Group Rewards commands, the company-deletion remover `app.reward_org_delete_company` and the owner-only data step `app.reward_year_cycle_merge` (run separately, dry run first, through
`scripts/rewards-year-cycle-merge.ts`). Restated with only marked changes: `app.reward_review_plan_members`,
`app.reward_config_create_planned_unit`, `app.reward_policy_binding_guard`, `app.reward_org_route`,
`app.reward_org_readiness_facts`, `app.reward_org_seat_set`, `app.reward_config_change_recipients`,
`app.reward_review_plan_company_enqueue` and `app.reward_review_plan_company_tick`. The backfill records each open reward
year's cycle and its first list (no review moves; no Access-exclusive lock). This entry carries no deployment authority.

# Board c0d8f827: Cycle readiness live checks cover the reward year, 4 December 2026

Reserve `8190_reward_cycle_readiness_year`, journal index `11590`, timestamp `1795495008190`, SQL SHA-256
`06c813198707dab31873a665a69669928f8c15d082e913ab332ae9dc76a6ad0b`. Reserved on main `5e5f479a6f` and rebuilt on main
`fabaa5f372` (main and alpha identical), whose journal ends at `8170` (index `11570`, board 3ce28eef, installed on
staging); 8190 sorts after it, and `8180` stays free. Not applied anywhere before this rebuild. Depends on 7960 (cycle
settings), 8010 (per-company readiness), 8060 (the Review Plans day) and 8170 (`app.reward_year_cycle_of`,
`app.reward_year_companies`); 8170 replaces none of the functions 8190 restates.

Functions only: `app.reward_cycle_setting_valid(jsonb)` gains an optional `windowOpens` date before the Company CEO due
date (absent stays valid; existing rows are not rechecked); new internal definer `app.reward_readiness_cycles(uuid)`
(the year picker over 8170's year cycle; no application grant); `app.reward_cycle_company_facts(uuid,date,uuid[],boolean)`
(now reading 8170's year list directly), `app.reward_cycle_readiness(uuid,date)` and `app.reward_cycle_companies(uuid,date)`
are replaced in place with their signatures, owners and grants. No table, column, constraint, policy, grant or row
change, no Access-exclusive lock, no backfill. Admission must recheck both installations' watermarks, ordered applied
hashes and every competing reservation. This entry carries no deployment authority.

# Boards 43b22d5e + 63a82cd0: deleted Information corrected records decide nothing, 3 December 2026

Reserve `8160_movement_withdrawn_corrections`, journal index `11560`, timestamp `1795495008160`, SQL SHA-256
`278c286d6f4ef66b286ccca12ec1cb9e80ebf32bbde0e4692d38dc5d99dd5890`. Slot assigned by the coordinator (8050-8150 belong to the Rewards release). Built on main `07a3626615`
(Rewards approved items merged over staging candidate `94df278051`), whose journal ends at `8140` (index `11540`); the
branch was first cut from `94df278051` and fast-forwarded before any commit. Depends on 2126, 5010/5012, 5696 and 7770
(the installed reader bodies it rewrites) and on the f3d30999 withdrawal event (`employment.information.correction-withdrawn`,
payload `withdrawnEventIds`). Admission must recheck both installations' watermarks, ordered applied hashes and every
competing reservation, and compare the six installed definitions with the reviewed shape below.

Re-creates six SQL owners from their installed definitions (pg_get_functiondef), each after an owner check
(migration owner, 42501) and an exact count of 5696's bounded correction reads (55000), skipping a reader that already
carries the exclusion: `app.company_org_employment_company(uuid,date)` (1 read), `app._personnel_employment_tags(uuid[],date)`
(1), `app.personnel_overview_facts(date,uuid[])` (1), `app.personnel_overview_filter_fields(date,uuid[])` (1),
`app.personnel_overview_narrow_rows(date,uuid[])` (1) and `app.information_report_records(text,uuid,text)` (3). Each
bounded read and its in-force subquery gain only `NOT EXISTS` a withdrawal event of the same tenant and subject whose
`withdrawnEventIds` names the correction. Reviewed and unchanged: `app.reward_review_plan_population` (8060; reads only
corrections dated after today, never written), `app.preserve_payroll_metadata_owner` and the Contract posting owners
(6421/6431; save-time replay or original evidence). Functions only: no table, column, constraint, policy, grant or row
change, no Access-exclusive lock, no backfill. This entry carries no deployment authority.

# Approved Rewards board items (seven), 2 December 2026

Reserved by the approved-items coordinator after a scan of main `51563060fc` (journal ends at `8040`, index `11440`) and
every origin branch on 2 December 2026, which found no migration numbered above 8040. Journal index = number + 3,400;
`when` = 179549500 followed by the number. Each builder records its SQL SHA-256 here when its bytes are final. Admission
must recheck both installations' watermarks, ordered applied hashes and every competing reservation.

| Slot | Owner | Purpose |
| --- | --- | --- |
| `8050_reward_full_config_admin` | coordinator (shared base) | `app.reward_full_config_admin()` predicate only; no existing object changes |
| `8060_reward_review_plan_members` | board 347ff415 | Review Plans: every active company in the grid or "Companies left out"; idx 11460, when 1795495008060, SQL SHA-256 `51b06ad9a9bfabebc5a66721e8042d114571b32a93bf8a08ea05c24d08153c77` |
| `8070_reward_full_config_rights`, `8080_reward_config_item_removal` | board 44c00a5d | Full set-up rights: predicate wiring, grid lock, delete/archive/restore, last-holder guard; idx 11470/11480, SQL SHA-256 `23128a27fb6280d803e4801d04a61bb360f56a5cff36d391c5eba995edf164b2` / `e6a5c03db1b7a80e2a38f549e92b03956bf41dc6be34471dc7c821cd09707fa7` |
| `8090`, `8100`, `8110` | boards 5785648f + b47378d2 | Access › Users: whole-group counting, one user table, org-route seats, scope grants |
| `8120` | board df0567ea | One grant store for Group Rewards / HR Admin / CTRO; setup-access page removed |
| `8130` | board e87723c4 | Merit matrix versions, review binding, catch-up flag. `8130_reward_merit_matrix_versions`, idx 11530, when 1795495008130, SQL SHA-256 `5485c859c076bb96d2705f21280bb952dd6e2fafaefe68f5e8af1ccdb497c1e6` |
| `8140_reward_offcycle_configuration` | board c0085e6b | Off-cycle section in Eligibility & dates, Company CEO notice; journal index `11540`, timestamp `1795495008140`, SQL SHA-256 `91a1b5609f86b94afa436b80074774ccd334a435996d7dd4d2aa5a6a66e30409`. New: `app.reward_offcycle_config_allowed()`, `app.reward_offcycle_rules(uuid,date)`, `app.reward_offcycle_section(uuid)`, `app.reward_offcycle_opened_recipients(uuid)` (all EXECUTE to `ai_hr_app`); restates 5540's `app.reward_offcycle_year_save`, `app.reward_offcycle_cycle_readiness`, `app.reward_offcycle_balances` (grants kept). No table, policy or row change |

Unused slots in a range are released when the owning branch merges.

Boards 5785648f + b47378d2 (lane L3, branch `claude/rewards-access-users-5785648f`): `8090_reward_access_whole_group_users`
(index 11490, `1795495008090`, SQL SHA-256 `789382103571ffcec2706f46c6668ff8d2eff7f6c63af04fe6cdfb43a0e69381`),
`8100_reward_access_scope_grants` (index 11500, `1795495008100`, SHA-256 `b495b6863cd5c5d74fdae638664bb92e18e79e91ed3608aca30049aa2469207b`) and
`8110_reward_access_backfill` (index 11510, `1795495008110`, SHA-256 `970255d22c3f296f52ac5a73311f0e022999d228df7d9d0480e2ab72354be9c5`).

Board df0567ea (lane L3, same branch, after merging lane L2 `claude/rewards-full-rights-44c00a5d` at `0656e95cc1`):
`8120_reward_group_grant_store` (index 11520, `1795495008120`, SQL SHA-256 `6420db75fb49754b8b69b4108ac7a7145d3186dc9df168e51dd33b7072e8cc79`).
The branch also carries lane L2's `8070_reward_full_config_rights` (index 11470, `1795495008070`, SHA-256
`23128a27fb6280d803e4801d04a61bb360f56a5cff36d391c5eba995edf164b2`) and `8080_reward_config_item_removal` (index 11480,
`1795495008080`, SHA-256 `e6a5c03db1b7a80e2a38f549e92b03956bf41dc6be34471dc7c821cd09707fa7`). 8150 (second df0567ea slot) is
unused.

# ADR 0181 Audit Trail filter reads from the scope anchors, 1 December 2026

Reserve `8040_audit_filter_anchors`, journal index `11440`, timestamp `1795495008040`, SQL SHA-256
`d3a7bf506829a8b23b9e6c5cddfc41768510817ff2c1719b4cadd56a7a05a1b8`. First reserved as 7940 by the coordinator after fix D 7910 and company readiness 7920/7930; renumbered to 8040 on 2 December 2026 when Rewards stages 2-5 (7950-8020) moved ahead of it in the queue.
Built on main `5db1156bde`, whose journal ends at `7870` (index `11270`). Admission must recheck both installations'
ledgers and every competing reservation.

Adds the read-switch step `audit_filter_anchors` (7460 machinery, installed legacy) for the Audit Trail's record-type
and user dropdowns: the 27 November statements move into the database unchanged (`app.audit_filter_types_legacy`,
`app.audit_filter_actors_legacy`), and precomputed mode reads the viewer's scope anchors as SECURITY INVOKER under
row security, plus one SECURITY DEFINER (`app.audit_filter_anchor_set`) that returns only (record type, user) keys of
the caller's own companies' events that every domain_event SELECT policy admits for the caller. Three new domain_event
indexes go through `online_migration.index_or_defer` (CONCURRENTLY in the post-migration step where domain_event is
8 MB or more); `domain_event_subject_idx` is kept. No policy, existing function, table grant or row changes. Pins the
nine domain_event SELECT/ALL policies (permissive and restrictive), thirteen function bodies and the three indexes,
and serves legacy at run time if any differs. Operator comparison: `app.audit_filter_compare(tenant)` /
`app.audit_filter_retrust(tenant)` (not the payroll compare, which has no pieces for this step). Per-read cost of the run-time
pins while the step serves (every Audit filter read): warm about 61 buffers and 0.45 ms; cold, once per new database
backend, about 480 buffers plus about 250 planning buffers (staging, read-only, 1 December 2026); the 8040 test guards
the warm figure at 100 buffers. Carries no deployment or switch authority.

# Board 6a93d02e: Import Payroll History over closed months keeps the issued payslip on the run (provisional), 1 December 2026
# Boards 3d3b46d4 + 7662ab33: Cycle readiness Companies tab and the 7662ab33 review correction, 1 December 2026

Reserve `8010_reward_company_readiness`, journal index `11410`, timestamp `1795495008010`, SQL SHA-256 `3bf001052904faef68e58fd8f3cd7b7b41e9e6caf88c2248891bf942b3927f48`, and
`8020_reward_review_7662ab33_correction`, journal index `11420`, timestamp `1795495008020`, SQL SHA-256 `83e72191bde2a48e81197cd0469919ca977af8714209cb957e7dd2c2662a7350`.
Ships with the Reward Desk stages 2-5 candidate as one combined release (coordinator, 2 December 2026): merged on its
renumbered head `e6c1762057` (stages 2-5 at 7950-8000 on main 6821026ed3, with 7870 and 7900). First allocated as 7880 and
7890 by the builder of `claude/rewards-company-readiness-3d3b46d4`, then 7920 and 7930, and renumbered for the combined
release so they follow stages 2-5's 8000. Depends on 7630, 7970 and 8000 (stages 2-5's Data Centre and role-grid
migrations; restates 7630's `app.reward_cycle_readiness` and `app.reward_cycle_release_admitted` and 5400's
`app.reward_preparation_check_guard`). Recheck both installations' watermarks and every competing reservation at
admission.

8010 creates `public.reward_company_opening` (one row per opening to a Company CEO; FKs to the cycle, review and company;
one index) with ENABLE ROW LEVEL SECURITY, no policy and REVOKE ALL FROM PUBLIC and `ai_hr_app` (the 7630 pattern); adds
the internal `app.reward_company_failing_checks`, `app.reward_cycle_company_facts` and `app.reward_cycle_opening_admitted`
(no application grant), the company-deletion in-use check `app.reward_company_opening_company_in_use(uuid)` and the
SECURITY DEFINER `app.reward_cycle_companies(uuid,date)` and
`app.reward_companies_open(uuid,uuid[],text,date)` (EXECUTE to `ai_hr_app` only, pinned search paths); and restates three
functions with CREATE OR REPLACE (owners and grants kept). No CREATE POLICY, so no access-rule text changes; no existing
table, column, row, policy or grant changes; no backfill. 8020 is data only: a guarded correction of one staging review
that changes nothing elsewhere; it lifts and restores forced row security on three tables only when that review exists.
This entry carries no deployment authority.
# Reward Desk v42 stages 2-5 (PR 374): renumbered again to 7950-8000, 2 December 2026

The staging coordinator moved PR 374 behind the releases that apply 7870 (PR 403), 7900, 7910, 7920 and 7940 and
assigned 7950-8000, order kept (the earlier 7780-7830 reservation below is released). PR 404 (boards 3d3b46d4 + 7662ab33)
joins this release with 8010 and 8020 (its own entry). Recheck staging's applied top and ordered hashes at admission.

| Was | Now | Journal idx | when | SQL SHA-256 |
| --- | --- | --- | --- | --- |
| `7780_reward_desk_team_review` | `7950_reward_desk_team_review` | 11350 | 1795495007950 | `f693511cdd65cda62ee10bec7feca9a92e3c0b8f86f652aacd12bafa07c72b3f` |
| `7790_reward_organisation_eligibility` | `7960_reward_organisation_eligibility` | 11360 | 1795495007960 | `ad81858f3c00ee0b374971a05e29a753ec56bdde983764b244bdc79f13ca9e70` |
| `7800_reward_data_centre_matrices` | `7970_reward_data_centre_matrices` | 11370 | 1795495007970 | `c7f3f3b8b508397047c45260bad3cf0bb1b343a9771cb45f04e3e9b3d889d2c1` |
| `7810_reward_budget_exemption` | `7980_reward_budget_exemption` | 11380 | 1795495007980 | `67e571e85a4d541f78ffb33865a8bfbfda0fefafef8a91ef243f0aac1387b28d` |
| `7820_reward_midyear_set` | `7990_reward_midyear_set` | 11390 | 1795495007990 | `e748daaeb4eb4f54e1fc77b59b1f267135449022552d9fadac8671312b505eb5` |
| `7830_reward_role_grid_v42_rows` | `8000_reward_role_grid_v42_rows` | 11400 | 1795495008000 | `76023c6351ccd28c920bb711dc49fc51c620c47adbb0fcc264233a01e6e62f64` |

Only `8000_reward_role_grid_v42_rows` changes bytes (its comments named its own number); none of the six is applied
anywhere. `7980_reward_budget_exemption` keeps its advisory lock key 7670.

# company_organisation_mapping (tenant_id, company_id): the organisation lookup by index, 2 December 2026

Reserve `7920_company_organisation_mapping_tenant_company`, journal index `11320`, timestamp `1795495007920`, SQL SHA-256
`3321fbbae91a9908e2cbda8c08e5cff361b6efe94985ed1bfce7336cb9cb7fbd`. Owner "Yes, build it" (2 December 2026, relayed by the
coordinator through the Release B integrator) for the finding made while measuring Release B fix D. First reserved as
`8030` (index `11430`, after Reward Desk stages 2-5 and PR 404); the coordinator moved it up the same day to `7920`, free
again once PR 404 moved to 8010/8020, so it installs right after fix D (7910). The SQL bytes are unchanged by the
renumber. Built on main `6821026ed3` merged with the f3d30999 candidate `3f85276a8c` (which carries fix D 7910), whose
journal ends at `7910` (index `11310`). Recheck both installations' watermarks, ordered applied hashes and competing
reservations at admission.

Adds `company_organisation_mapping_tenant_company_idx` on `company_organisation_mapping (tenant_id, company_id)` through
`online_migration.index_or_defer` (2103), with ANALYZE: built inline under 8 MB (staging on 2 December 2026: one row,
8 KB), otherwise CONCURRENTLY by `scripts/post-migrate-online.ts` after the migration. `app.company_org_parent_for_tenant`
(and through it the legacy administration functions and 7760's per-statement map) then reads a company's mapping rows by
index instead of the whole table across tenants. No row, policy, function, grant or answer changes. This entry carries
no deployment authority.

# Release B fix D: person_rls administration arm once per statement, 1 December 2026

Reserve `7910_person_admin_companies`, journal index `11310`, timestamp `1795495007910`, SQL SHA-256
`34dc304a41e80ee1bd93af1b5e7d29826cf2d05101126edfb96dfdc7cd5b0dcb`. Reserved by the coordinator through the Release B integrator on 1 December 2026 (owner
"Yes, after Release B"); first reserved as `7840` (index `11240`), renumbered because `7870` (board 6a93d02e, PR 403)
merged to main first and reaches staging with Reward Desk stages 2-5, so a 7840 arriving after it would be skipped by
the timestamp watermark. The SQL bytes are unchanged by the renumber. Queue order: Reward Desk stages 2-5 (7780-7830)
with 7870, the board follow-up (7900), then this step. The index follows this base's convention (migration number
+ 3,400). Admission must recheck competing reservations and that 7910 sits above both installations' applied top.
Built on main `bdf1e5bdb8` (Release B with 7760, which this step reuses, plus 7765, 7770, 7775 and 7870, none of which
touches person_rls or 7760's functions).

Adds the read switch step `person_admin_companies` (7460 machinery, starts `legacy`), the plain PL/pgSQL arm
`app.person_admin_arm(uuid, jsonb)` (7760's arm body, COST 100) and `app.person_admin_estimate(uuid, integer)` (always
false, IMMUTABLE, COST 100, reads nothing), and records `person_rls` USING as three pieces, the step's piece being the EXISTS over the person's
employments whose `app.can_admin_payroll_for(e.company_id) OR app.can_admin_perfcomp_for(e.company_id)` it restates as
the arm (through 7760's per-statement `app.employment_admin_maps`) OR the estimate function twice, so the planner sees
the predecessor's three opaque COST 100 calls and keeps its estimates. person_rls applies to PUBLIC, so both functions,
the maps and
`app.payroll_read_access_on(text)` are granted EXECUTE to every role holding a privilege on person (today `ai_hr_app`
and `ai_hr_reward_setup_reader`). No policy, trigger, or row outside the switch tables changes on install; an
installation adopts it with `app.payroll_read_access_set_mode('person_admin_companies','precomputed')` under its own
owner go. This entry carries no deployment authority.

# Board 6a93d02e: Import Payroll History over closed months keeps the issued payslip on the run (provisional), 1 December 2026
# Board 6a93d02e: Import Payroll History over closed months keeps the issued payslip on the run, 1 December 2026

Reserve `7870_payroll_history_closed_issued_artifact`, journal index `11270`, timestamp `1795495007870`, SQL SHA-256
`80911a394fac2910e4a1ddf96d9034412514a380f50168d57b6073a33e00931c`. Chosen by the 6a93d02e builder as the next number
unused on main and every open branch; confirmed by the staging coordinator on 1 December 2026 (its scan of 7840-7899:
7840 fix D, this 7870, 7880/7890 on claude/rewards-company-readiness-3d3b46d4; 7850 and 7860 unused). Queue order:
Reward Desk stages 2-5 (7780-7830), board follow-up 400/401/402 (7835), fix D (7840), then this 7870. Recheck both
installations' watermarks and ordered applied hashes at admission. Built on main `523f4e481b`; main since carries 7765
(PR 399), 7770 (board 02b53b36) and 7775 (removal tax corrections), so this branch's journal order is 7760, 7765, 7770,
7775, 7870.

Restates `app.payroll_history_native_artifact_allowed(uuid,uuid,uuid)` and `app.payroll_history_native_batch_override(uuid)`
(6693) with one extra branch each, so a CLOSED native run whose payslip Import Payroll History adopted (0660) keeps showing
the payslip as issued (register, payslip print, header totals) to its payroll administrators. CREATE OR REPLACE keeps
OIDs, owners, ACLs and search paths. No table, row, policy, grant or signature changes (the bulk-job kind rows stay
as installed); effective reads are unchanged. See
ADR-0186. Owner approval of the board plan (1 December 2026) carries no deployment authority.

# Board 02b53b36: Personnel Management shows a resigned employee's last job details, 1 December 2026

Reserve `7770_personnel_leaver_display_day`, journal index `11170`, timestamp `1795495007770`, SQL SHA-256
`4faa0e4798b94be1f98d75d1a1e9a0ceb1cd2bb776e03ececed972b190086df9`. Assigned by the 1 December board batch coordinator
after a scan of every origin branch on 1 December 2026, which found 7630-7760 in use (7630 and 7640-7680 Reward Desk
v42, 7690-7710 board release 2, 7730 the Reward Desk limits branch, 7740-7760 release B); 7630 and 7690-7710 have since
merged, and 7640-7680, 7730 and 7740-7760 are still held by other open branches. Built on main 4afcf2a1fb, whose journal
ends at `7710` (index `11110`); the combined staging candidate also carries Release B (7740-7760) and PR 399 (7765), so
the journal order there is 7740, 7750, 7760, 7765, 7770. Depends on none of 7640-7760. Admission must recheck both installations'
watermarks and ordered applied hashes: a lower number arriving after a higher one is applied would be silently skipped.
Staging queue order (coordinator, 1 December 2026): this combined board release (PRs 394, 395, 397) follows DB revamp
Release B (7740-7760) and precedes Reward Desk stages 2-5, renumbered to 7780-7830. 7720 is unaccounted for; leave it
unused.

Adds the owner-only IMMUTABLE SQL helper `app.personnel_display_day(date,date,date)` (invoker, no SET clause so the
planner inlines it; REVOKE ALL FROM PUBLIC and `ai_hr_app`). Replaces eight owner-owned SECURITY DEFINER readers, each
restated from its installed body (checked by md5 before replacement) with only the dated assignment and
reporting-line predicates changed, and the same signature, owner, search path, planner settings and grants:
`app._personnel_employment_tags`, `app.personnel_overview_facts`, `app.personnel_overview_filter_fields` and
`app.personnel_list_rows` / `_for_ids` (5121, with 5696's in-force bound where it applies), `app.personnel_filter_rows`
and `app.personnel_overview_page_rows_typed` (5020), and `app.personnel_overview_page_rows` (5010 with 5012's rewrite).
No table, column, constraint, policy, grant or row changes; no backfill or data script. This entry carries no
deployment authority.

# Release B fix A: payroll original-employer map asks the permission only where it can hold, 1 December 2026

Reserve `7740_payroll_original_employer_set_by_company`, journal index `11140`, timestamp `1795495007740`, SQL SHA-256
`fc328b0d8941b096fa5196d392c270a16a7551e376e481f43bf7b657c20a3987`. Confirmed provisionally by the coordinator through the integrator (database revamp session); 7720 is held and
7760 is fix C. Built on main `12f23ae80`. Reconcile with the installed ledgers before freezing.

Replaces the body of `app.payroll_original_employer_set()` (7470, P2's once-per-statement map for
`payslip_original_employer_read`), guarded by its 7470 body and by `app.payroll_tax_basis_permission` still requiring
`app.can_admin_payroll_for`: the permission is asked only for companies the caller administers (it is false elsewhere),
then those companies' runs are mapped. The function, like the legacy reader, runs as the owner of `payroll_batch` and
`company` (no forced row security), so no run is filtered by visibility in either. An absent run answers false, as
legacy. No policy, grant or other function changes. Measured cause: on staging (fictional data, ~74 companies) a
company-scoped administrator's map cost 52,575 buffers per statement in the permission, asked once per company. Owner:
"Yes, build them" (1 December 2026). This entry carries no deployment authority.

# Release B fix B: P3 own-payslip arm as a once-per-statement set (provisional), 1 December 2026

Provisional `7750_payroll_own_payslip_employment_set`, journal index `11150`, timestamp `1795495007750`, SQL SHA-256 `73ce5e4a63673305aa82c27083fb0a6534183d31e49b3e31b52f8fdda7d6e3f0`.
Number given by the integrator pending the coordinator's confirmation; reconcile before freezing. Requires 7740 and
7480.

Adds the SECURITY INVOKER `app.payroll_self_employment_ids()` (the caller's own employments, under employment's row
security, read once per statement; NULL only for a session with no signed-in user, the agent case, which keeps the legacy per-row check; a signed-in user without a person gets an empty set) and
`app.payroll_self_employment_arm(uuid, uuid[])` (COST 4000, the planner cost of the sub-plan it replaces), and replaces P3's restated piece
of `payslip_rls` with a membership test against that set. Where P3 is `precomputed` the migration moves `payslip_rls` to
the new text in its transaction, guarded by the deparse of the previous composition; elsewhere no policy changes.
Measured cause: on staging a company-scoped administrator's payslip read spent 638,817 of 699,111 buffers in the
correlated employment lookup. Owner: "Yes, build them" (1 December 2026). This entry carries no deployment authority.

# Release B fix C: employment_rls administration arm once per statement, 1 December 2026

Reserve `7760_employment_admin_companies`, journal index `11160`, timestamp `1795495007760`, SQL SHA-256
`40c6c8702bc3b6c49424e89a9f8dabaecf4a212c81324eb5c7590860f308c558`. Provisionally confirmed by the coordinator through the Release B integrator on 1 December 2026
(fixes A 7740 / idx 11140 and B 7750 / idx 11150 are built in the payroll session; 7720 is held and not used). The
index follows this base's convention (migration number + 3,400). Recheck competing reservations above 7620 and both
installations' ledger maximum before admission. Built on main 12f23ae80.

Adds the read switch step `employment_admin_companies` (7460 machinery, starts `legacy`), the definer
`app.employment_admin_maps(boolean)` (once per statement: complete company maps for the payroll, administrator and
performance-partner grants, built downwards from the granted companies over each tenant company's parent as
`app.company_org_parent_for_tenant` reads it; no table read for group-wide grants) and the plain PL/pgSQL arm
`app.employment_admin_arm(uuid, jsonb)`, EXECUTE to `ai_hr_app` only, and records `employment_rls` USING as three
pieces, the step's piece being the normal branch's `app.can_admin_payroll_for(company_id) OR
app.can_admin_perfcomp_for(company_id)`. The point-read branch, WITH CHECK and `person_rls` stay as they are. No
policy, trigger, or row outside the switch tables changes on install; an installation adopts it with
`app.payroll_read_access_set_mode('employment_admin_companies','precomputed')` under its own owner go.
# Owner 1 December 2026: removing an employee from a processed run removes that employee's income-tax corrections

Reserve `7775_payroll_removal_tax_corrections`, journal index `11175`, timestamp `1795495007775`, SQL SHA-256
`c3d8b5e9f3bd222dbe34ba72281f8be72761f49ed4aa69d4f3ba4333f5d4d779`. Assigned by the staging coordinator: built on the board release candidate 1ec87aac2 (board 394/395/397,
7770, itself on the 7765 candidate c3cf393b0), so it installs after 7770 and below Reward Desk v42 stages 2-5 (7780-7830)
and fix D (7910, first reserved as 7840). Recheck both installations' watermarks at admission.

Adds the SECURITY DEFINER `app.payroll_removal_remove_tax_corrections(uuid,uuid[])` with a pinned search path, EXECUTE to
`ai_hr_app` only, and a column comment on `payroll_tax_basis_reset_removal.reset_event_id` (now the reset or removal
event). Reuses 7765's custody table and scoped trigger, with 7765's exclusion of captured native history sources. No
CREATE POLICY, no table, column, row, trigger or grant change, no backfill. Owner "Yes, extend it" (1 December 2026);
ADR-0167 amendment. This entry carries no deployment authority.

# Production 1 December 2026: Reset Payroll Process removes the run's income-tax corrections

Reserve `7765_payroll_reset_tax_corrections`, journal index `11165`, timestamp `1795495007765`, SQL SHA-256
`87147c9baa75bba46887fad54416bd1189f3d8ac570454cf289df8a60618a2a2`. Built on Release B 523f4e481 (queue ticket 411:
7740, 7750, 7760 on PR 393 and the EA fix), so it installs after them. It sits above 7760 and below 7770-7840, which
remote branches hold (board 394-397 and Reward Desk v42 stages 2-5), so none of those can be skipped behind it.
Production's ledger ends at `7620`. Depends on none of 7630-7760's objects.
Recheck both installations' watermarks and any competing reservation at admission.

Creates the append-only `public.payroll_tax_basis_reset_removal` (tenant FK; plain uuid company, batch, payslip,
employment and actor columns so the copy outlives the draft run; one row per removed revision or replacement), with ENABLE
ROW LEVEL SECURITY, no policy, REVOKE ALL FROM PUBLIC and `ai_hr_app`, one index and the shared immutability trigger.
Adds the trigger function `app.payroll_tax_basis_immutable()` (no EXECUTE to PUBLIC) and re-creates the existing
`tax_basis_immutable` trigger on `payroll_tax_basis_revision` and `replacement_immutable` on
`payroll_tax_basis_replacement` with it; `app.payroll_history_immutable` and its other triggers are unchanged. Adds the
SECURITY DEFINER `app.payroll_reset_remove_tax_corrections(uuid)` with a pinned search path, EXECUTE to `ai_hr_app`
only. No CREATE POLICY, so no access-rule text changes. No existing row, column, policy or grant changes; no backfill.
ADR-0167 amendment of 1 December 2026. This entry carries no deployment authority.
# Reward Desk v42 stages 2–5 (PR 374): renumbered above staging's applied top, 1 December 2026

PR 374's six migrations have not been applied on any installation. Staging now applies up to `7710`, the combined release of 1 December 2026 (lease 212). The old numbers would have been silently skipped there, so they move above every reservation held on 1 December 2026.
- Already held: `7720` is unaccounted for, `7740`–`7760` belong to Release B, and `7770` is PR 395 (board 02b53b36), which ships first.
- The release coordinator assigned the numbers on 1 December 2026, after a scan of every origin branch. Their order is unchanged.
- Only `7830`'s bytes change, because its comments name its own number. The other five keep their SQL hashes; `7810` keeps its advisory-lock key, `7670`.
- Admission must recheck that all six sit above both installations' applied tops, and check the ordered applied hashes.
- This entry carries no deployment authority.

| Old | New | Journal index | Timestamp | SQL SHA-256 |
|---|---|---|---|---|
| `7640_reward_desk_team_review` | `7780_reward_desk_team_review` | 11180 | 1795495007780 | `f693511cdd65cda62ee10bec7feca9a92e3c0b8f86f652aacd12bafa07c72b3f` |
| `7650_reward_organisation_eligibility` | `7790_reward_organisation_eligibility` | 11190 | 1795495007790 | `ad81858f3c00ee0b374971a05e29a753ec56bdde983764b244bdc79f13ca9e70` |
| `7660_reward_data_centre_matrices` | `7800_reward_data_centre_matrices` | 11200 | 1795495007800 | `c7f3f3b8b508397047c45260bad3cf0bb1b343a9771cb45f04e3e9b3d889d2c1` |
| `7670_reward_budget_exemption` | `7810_reward_budget_exemption` | 11210 | 1795495007810 | `67e571e85a4d541f78ffb33865a8bfbfda0fefafef8a91ef243f0aac1387b28d` |
| `7680_reward_midyear_set` | `7820_reward_midyear_set` | 11220 | 1795495007820 | `e748daaeb4eb4f54e1fc77b59b1f267135449022552d9fadac8671312b505eb5` |
| `7730_reward_role_grid_v42_rows` | `7830_reward_role_grid_v42_rows` | 11230 | 1795495007830 | `776da649d606caf8c386cb9c4972b18038c0e7702a6dcca4ba81aaf647404caf` |

# Board 179689a3: First-time login temporary password for Pending Activation accounts, 1 December 2026

Reserve `7900_first_login_temporary_password`, journal index `11300`, timestamp `1795495007900`, SQL SHA-256
`003f4ac1faff7a24f08e24b458270ee4dc78c16e1f0ddbdfa4a0c032846e1d45`. First granted as 7840, then 7835, by the 1 December board batch
coordinator; renumbered to 7900 on 1 December 2026 by the staging queue coordinator because PR 403 merged
`7870_payroll_history_closed_issued_artifact` to main, which rides into staging with Reward Desk stages 2-5 (`7780`-`7830`).
7900 sits above every slot held or merged on 1 December 2026: `7770` (board combined release, on staging), `7775` (removal
fix, on main), stages 2-5 `7780`-`7830`, `7870` (PR 403), and the reallocated fix D `7910` and Rewards company readiness
`7920`/`7930`. `7720` is unaccounted for (not used); `7835`, `7840` and `7850` are no longer held by this entry. This release
follows stages 2-5 in the staging queue; built on main bdf1e5bdb8 (journal ends `7870`, index `11270`). Depends on 7700 (`released_at`,
`app.external_login_rank`, deletion and merge facts). Admission must recheck both installations' watermarks and
ordered applied hashes; a lower timestamp applied after a higher one can be silently skipped.

Adds the nullable `app_manual_identity_enrollment.awaiting_first_login_since` (NULL on every existing row) with the
CHECK `manual_identity_awaiting_first_login_active` (only an active enrollment awaits a first sign-in; every existing
writer leaves it NULL). Adds SECURITY DEFINER functions with pinned search paths, EXECUTE to `ai_hr_app` only:
`app.first_login_role_admitted(text,text,uuid)`, `app.manual_identity_await_first_login(uuid)`,
`app.first_login_password_admit(uuid,text,text,boolean)`, `app.manual_identity_first_login_complete(text,text)` and
`app.identity_invitation_replaceable_subject(text,text)`. Re-creates `app.consume_identity_invitation` (latest body
0526) with the same signature, owner, SECURITY DEFINER, search path and grants; the only change withdraws a never-used
first-time login of the invited person (binding revoked, its private auth records deleted, username released) and
refuses when that login carries a grant the invitation does not confer. No CREATE POLICY, no table grant, no backfill.
If PR 240 (`5128_account_action_authority`) lands first, its `app.account_action_subject` action list needs no new
entry: this command has its own admission. This entry carries no deployment authority.

# Board 9f987772: CTRO and HR Admin create unit reviews from an active plan, 30 November 2026

Reserve `7710_reward_unit_creation_by_config_editors`, journal index `11110`, timestamp `1795495007710`, SQL SHA-256
`44ff49fdeac31bdd30c568f24be136901a6661b9994c8b7eb05998a791e08a6a`. Assigned by the 30 November board batch coordinator (7630 and 7640-7680 are held by the
Rewards v42 session, 7690 and 7700 by sibling builders). Built on main 414bf08 plus the grid completion fix
(`claude/rewards-grid-review-completion`, no migration). Recheck both installations' watermarks and any competing
reservation at admission.

Creates the owner-only `app.reward_config_creation_lease` (FORCE row security, policy `reward_config_creation_lease_owner`
to `ai_hr_owner` with `app.acting_as_owner()`, no grants) and its readers `app.reward_config_creation_company()`,
`_creation_group()` and `_created_unit(uuid)`. It adds owner policies `reward_config_creation_cycle_read` / `_insert`
(`reward_setup_cycle`), `reward_config_creation_year_insert` (`reward_company_year_review`) and
`reward_config_creator_governance_read` / `_history_read` (`reward_governance`, `reward_governance_history`), all to
`ai_hr_owner` with once-per-statement answers. It adds the definers `app.reward_config_group_rewards_reachable()`,
`_review_creation_allowed(uuid)`, `_onehr_source(uuid,uuid,integer)`, `_created_unit_source(uuid)`,
`_created_unit_complete(...)`, `_creator_unit_ids()` and `_creator_setup_rows()`. It replaces only owner-owned
functions, each restated from its latest body: `app.reward_config_create_planned_unit` and
`app.reward_policy_binding_guard` (6100), `app.reward_config_architecture_for_source` (5600), and
`app.reward_review_plan_activate`, `_metadata` and `_rows` (6100, same signatures). EXECUTE goes only to `ai_hr_app` on
its five entry points and never to PUBLIC. No existing row, column, table or purpose-owned object changes. This entry
carries no deployment authority.

# Board 15c75a96: External User sign-in details and Delete account, 30 November 2026

Reserve `7700_external_login_deletion`, journal index `11100`, timestamp `1795495007700`, SQL SHA-256
`ce0a8afcbb6e4bf8d2c5f371f2b3c7807197e96bc0900442ae237c8b19ec5200`. Assigned by the 30 November board batch coordinator (7630-7680 are held by the
Rewards session; 7690 and 7710 by sibling builders). Built on main 414bf08ca, whose journal ends at `7620` (index
`11020`). Depends on none of 7630-7710. Recheck both installations' watermarks and any competing reservation at
admission.

Creates the append-only `public.app_user_deletion` (tenant, deleted login, who, when, reason 5-500; foreign keys to
tenant and app_user; one row per login; never the actor's own login). Row security is enabled with no policy and
neither PUBLIC nor `ai_hr_app` holds a table privilege. Adds the nullable `app_manual_identity_enrollment.released_at`
(NULL on every existing row) and recreates `manual_identity_username_uq` with the same columns plus
`released_at IS NULL`, so a deleted login's username is free again; every existing row keeps its uniqueness. Adds
SECURITY DEFINER functions with pinned search paths, EXECUTE to `ai_hr_app` only: `app.external_login_admit`,
`app.external_login_contact_email`, `app.external_login_change_details`, `app.external_login_delete`,
`app.internal_auth_forget` (only for a revoked, deleted subject), `app.deleted_login_ids()`,
`app.released_login_person_ids()` (any tenant administrator, ids only) and `app.login_deletion_fact(uuid)`; and the
private `app.external_login_rank` and `app.login_email_held` (no application EXECUTE). Re-creates
`app.create_login_person` (latest body 0676) so a person whose every login is deleted and who holds no employment no
longer blocks the address; nothing else in it changes. No CREATE POLICY, so no access-rule text changes. No backfill;
the new table starts empty. This entry carries no deployment authority.

# Board e742b5d2: EPF Contribution Rounding Method for Manual, Top-up and Semi-Auto EPF, 30 November 2026

Reserve `7690_company_epf_rate_rounding`, journal index `11090`, timestamp `1795495007690`, SQL SHA-256
`25b8a0df33a9bee3d0b76efa3588e6e9bdd886a5a08df7f8494fc57572213bda`. Assigned by the 30 November board batch
coordinator (7630 is PR 366 and 7640-7680 are held by the Rewards session; 7700 and 7710 are sibling builders of this
batch). Built on main 414bf08ca, whose journal ends at `7620` (index `11020`). Depends on none of 7630-7680 or 7700-7710.
Recheck both installations' watermarks and any competing reservation at admission.

Adds the nullable `company_statutory_my.epf_rate_rounding` text column and the CHECK
`company_statutory_my_epf_rate_rounding_ck` (NULL, `table` or `next_ringgit`). NULL means Round by Table, so every
existing and new company starts on Round by Table with no backfill and no data script. The writers reviewed before the
CHECK are `setCompanyStatutoryMY` and `initializeCompanyStatutoryMY` (neither writes the column before this migration);
7550 and 7590 only read the table. Covered by the table's existing row security (0016) and grants (0015): no table,
policy, grant, function or row changes. This entry carries no deployment authority.
# Board f156ce40: Reward Desk v42 Role permissions rows, 30 November 2026

Reserve `7830_reward_role_grid_v42_rows` (renumbered on 1 December 2026 from `7730_reward_role_grid_v42_rows`, index `11130`; see the renumbering entry at the top), journal index `11230`, timestamp `1795495007830`, SQL SHA-256
`776da649d606caf8c386cb9c4972b18038c0e7702a6dcca4ba81aaf647404caf`. Number assigned by the Reward Desk v42 stage 2 integration owner (session
xenodochial-poitras-abbb33) to the limits lane (`claude/rd42-limits`), on top of `7670_reward_budget_exemption` (index
`11070`). Coordinated with the other session's `7710`, which does not redefine any function below; recheck both
installations' watermarks and every competing reservation at admission.

Owner-owned `CREATE OR REPLACE` of four functions, each restated from its latest definition on this base with only the
marked lines changed: `app.reward_role_default_level(text,text)` (from 6100; branches for offcycle.view, budget.view,
activity.view, datacentre.view, readiness.manage, eligibility.manage, approvalmatrix.view, override.annual,
override.midyear), `app.reward_role_level_options(text,text)` (from 6100; offcycle.view and budget.view offer View only),
`app.reward_role_permission_locked(text,text)` (from 5520; the new rows are editable) and
`app.reward_cycle_readiness_allowed()` (from 7630; also requires the Cycle readiness row at Full). None is called in a
policy's text. No table, row, policy or grant changes (CREATE OR REPLACE keeps owner and EXECUTE grants); no data. This
entry carries no deployment authority.

# Boards ce856fee + efe64e48: Reward Desk Exemptions owner and Rules read, 30 November 2026

Reserve `7810_reward_budget_exemption` (renumbered on 1 December 2026 from `7670_reward_budget_exemption`, index `11070`; see the renumbering entry at the top), journal index `11210`, timestamp `1795495007810`, SQL SHA-256
`67e571e85a4d541f78ffb33865a8bfbfda0fefafef8a91ef243f0aac1387b28d`. Number assigned by the Reward Desk v42 stage 2 integration owner
(session xenodochial-poitras-abbb33) to the limits lane (`claude/rd42-limits`), built on the stage 1 head 92ed7f9d7f whose
ledger ends at `7630` (index `11030`); the stage 2 brief reserves 7670 for this lane. Recheck both installations'
watermarks and every competing reservation at admission.

Creates `public.reward_budget_exemption` (one row per tenant, year-end cycle and company: active, reason 10-2,000
characters, revision, changed by/person/at; PK tenant/cycle/company; FK to the cycle; no company foreign key, the save
admits only a company with an annual review in the cycle) with ENABLE ROW LEVEL SECURITY, no policy and REVOKE ALL FROM
PUBLIC and `ai_hr_app` (the 7600/7630 pattern). Adds four SECURITY DEFINER functions, EXECUTE to `ai_hr_app` only, with
pinned search paths: `app.reward_budget_exemption_page(uuid)`, `app.reward_save_budget_exemption(uuid,uuid,boolean,text,integer)`,
`app.reward_unit_budget_exemption(uuid)` and `app.reward_rules_page(uuid)`. No CREATE POLICY, so no access-rule text
changes; no existing table, row, policy, function or grant changes; no backfill (earlier review-level exemptions keep
applying until a row exists). This entry carries no deployment authority.

# Boards ae15b9d4 and 08405a0f: Reward Desk Organisation & route and Eligibility & dates, 30 November 2026

Reserve `7790_reward_organisation_eligibility` (renumbered on 1 December 2026 from `7650_reward_organisation_eligibility`, index `11050`; see the renumbering entry at the top), journal index `11190`, timestamp `1795495007790`, SQL SHA-256
`ad81858f3c00ee0b374971a05e29a753ec56bdde983764b244bdc79f13ca9e70`. Number assigned by the Reward Desk v42 stage 2 integrator to the builder of
`claude/rd42-orgdates`, built on stage 1 head 92ed7f9d7f (ledger ends at `7630`, index `11030`). Depends on 7630
(`app.reward_cycle_readiness_allowed`, `reward_cycle(tenant_id,id)`). Recheck both installations' watermarks and the other
stage 2 lanes' reservations at admission.

Creates `public.reward_org_seat` (named Company CEO, BU CEO and PBP per cycle; PK tenant/cycle/seat/scope, FKs to the
cycle and the employment, one index) and `public.reward_cycle_setting` (one revisioned settings row per cycle with a CHECK
through the new IMMUTABLE `app.reward_cycle_setting_valid(jsonb)`), each with ENABLE ROW LEVEL SECURITY, no policy and
REVOKE ALL FROM PUBLIC and `ai_hr_app` (the 7600/7630 pattern). Adds the security invoker predicates
`app.reward_org_view_allowed()` and `app.reward_org_edit_allowed()` and the SECURITY DEFINER functions
`app.reward_org_readiness_facts(uuid,date)` (no grant), `app.reward_org_route(uuid,date)`,
`app.reward_org_employee_search(text,date)`, `app.reward_org_seat_set(uuid,text,uuid,uuid,date)`,
`app.reward_cycle_setting_save(uuid,integer,jsonb,date)` and `app.reward_route_company_due_save(uuid,uuid,integer,jsonb)`,
EXECUTE to `ai_hr_app` only, owned by the migration owner with pinned search paths. The save definers write existing
rows only through their owners' columns: `reward_calendar` due and case dates, and the date keys of open reviews'
`reward_unit.policy` (draft to EC; approved, posted, withdrawn and rejected untouched). No CREATE POLICY, so no
access-rule text changes; no existing table, column, row, policy, function or grant changes; no backfill. This entry
carries no deployment authority.

# Boards 6cf6ad1c / efe64e48 / f156ce40: Reward Desk Team Review, Approvals and Activity, 30 November 2026

Reserve `7780_reward_desk_team_review` (renumbered on 1 December 2026 from `7640_reward_desk_team_review`, index `11040`; see the renumbering entry at the top), journal index `11180`, timestamp `1795495007780`, SQL SHA-256
`f693511cdd65cda62ee10bec7feca9a92e3c0b8f86f652aacd12bafa07c72b3f`. Assigned to the Reward Desk v42 stage 2 Team Review builder (`claude/rd42-team`) by the
stage 2 integration owner (session xenodochial-poitras-abbb33), built on stage 1 head 92ed7f9d7f, whose ledger ends at
`7630` (index `11030`). origin/main and origin/alpha end at `7620` on 30 November 2026. Depends on 7630 only through
ordering. Recheck both installations' watermarks and any competing reservation (other v42 stage 2 lanes) at admission.

Creates the append-only `public.reward_decision_override` (one row per CTRO override decision: the review, the entry and
the changed fields with their values before and after; FK to reward_decision, reward_entry and reward_unit), with
ENABLE ROW LEVEL SECURITY, no policy, REVOKE ALL FROM PUBLIC and `ai_hr_app`, one index, and a BEFORE UPDATE OR DELETE
trigger (`app.reward_decision_override_append_only`) that refuses every change for every role. Adds four functions,
EXECUTE to `ai_hr_app` only, owned by the migration owner with pinned search paths: the SECURITY DEFINER writer
`app.reward_override_record(uuid,uuid,jsonb)` (the caller's own 'override' decision of this transaction at the CTRO step),
and the SECURITY DEFINER readers `app.reward_team_people(uuid)`, `app.reward_successor_candidates(uuid,uuid,text,uuid,integer)`
and `app.reward_activity_page(...)`. No CREATE POLICY, so no access-rule text changes; no existing table, column, row,
policy, function or grant changes; no backfill. This entry carries no deployment authority.

# Board 606b13aa: Reward Desk Off-Cycle mid-year set, 30 November 2026

Reserve `7820_reward_midyear_set` (renumbered on 1 December 2026 from `7680_reward_midyear_set`, index `11080`; see the renumbering entry at the top), journal index `11220`, timestamp `1795495007820`, SQL SHA-256
`e748daaeb4eb4f54e1fc77b59b1f267135449022552d9fadac8671312b505eb5`. Reserved for the Reward Desk v42 stage 3 builder (`claude/rd42-offcycle`) by the v42 integration owner, built on
stage 1 head 92ed7f9d7f, whose ledger ends at `7630` (index `11030`). Numbers 7640-7670 are held by the other v42 stage
2-5 lanes; this file depends on none of them. Recheck both installations' watermarks and every competing reservation at
admission.

Adds the SECURITY DEFINER trigger function `app.reward_midyear_set_single()` and the BEFORE INSERT trigger
`reward_unit_midyear_set_single` on `public.reward_unit` (only for `kind='midyear'`): a new mid-year set is refused while
the company has one in the cycle that is not withdrawn or rejected, serialized by a transaction advisory lock. Existing
rows are never checked, so companies that already hold more than one set keep them. Adds the SECURITY DEFINER
`app.reward_midyear_remove_entry(uuid,uuid)` (EXECUTE to `ai_hr_app` only) that removes one not-yet-enacted
recommendation from a mid-year set being prepared, for a Company CEO or Group Rewards seat with `offcycle.raise`. Adds
the nullable `reward_decision.role_summary_confirmed` boolean (NULL on every existing decision; only decideRewardUnitTx
names it; the table keeps its SELECT, INSERT grants). No table, policy, grant or existing function changes; no backfill.
This entry carries no deployment authority.

# Boards e19d105a / 112d05a0 / 5cbc73b6: Reward Desk Data Centre and Matrices, 30 November 2026

Reserve `7800_reward_data_centre_matrices` (renumbered on 1 December 2026 from `7660_reward_data_centre_matrices`, index `11060`; see the renumbering entry at the top), journal index `11200`, timestamp `1795495007800`, SQL SHA-256
`c7f3f3b8b508397047c45260bad3cf0bb1b343a9771cb45f04e3e9b3d889d2c1`. Allocated by the Reward Desk v42 stage 2 builder (`claude/rd42-datacentre`), built on stage 1 head 92ed7f9d7f,
whose ledger ends at `7630` (index `11030`). The number was reserved for this lane by the stage 2 integration owner.
Recheck both installations' watermarks and competing reservations at admission.

Creates `public.reward_data_certification` (Data check certifications, append-only apart from the one-time clearing
stamp; FK to the cycle) and `public.reward_matrix_version` (group merit matrix and company / business-unit salary
structure revisions, append-only), each with ENABLE ROW LEVEL SECURITY, no policy and REVOKE ALL FROM PUBLIC and
`ai_hr_app` (the 7630 pattern), with one index each. Inserts one `bulk_job_kind` row, `reward_cycle_refresh` (tenant
exclusive, default worker lane). Adds nine functions owned by the migration owner with pinned search paths: the internal
SECURITY DEFINER helpers `app.reward_data_issues(uuid[])` and `app.reward_data_digest(uuid)` (no application grant), and,
EXECUTE to `ai_hr_app` only, `app.reward_data_check(uuid,uuid,uuid,text,text,integer,integer)`,
`app.reward_data_certification_state(uuid)`, `app.reward_data_certify(uuid,text)`, `app.reward_data_certification_clear(uuid)`,
`app.reward_unit_data_blockers(uuid)`, `app.reward_matrices(integer)` and
`app.reward_matrix_save(integer,text,text,uuid,jsonb,text,text)`, each checking the tenant and its own authority. No CREATE
POLICY, so no access-rule text changes; no existing table, column, row, policy, function or grant changes; no backfill.
This entry carries no deployment authority.

# Board 343ae9cf: Reward Desk Cycle readiness, 30 November 2026

Reserve `7630_reward_cycle_readiness`, journal index `11030`, timestamp `1795495007630`, SQL SHA-256
`313f53a6e813bfda5976dc46ed8464987f3653e86f5bf84b1f9e42cde4d30143`. Allocated by the Reward Desk v42 stage 1 builder (`claude/rd42-readiness`), built on main
1f36b25548, whose ledger ends at `7620` (index `11020`, timestamp `1795495007620`). A fresh fetch of every remote branch
(30 November 2026) found no branch holding 7630-8999 (the 9001-9995 files on 10-11 November branches are numbers
renumbered before merge). Depends on none of 7580-7620. Recheck both installations' watermarks and any competing
reservation (other v42 stage 1 lanes) at admission.

Adds three nullable columns to the populated `public.reward_cycle` (`opened_at`, `opened_by` FK app_user, `open_reason`)
with the check `reward_cycle_open_stamp` (all three NULL on every existing cycle, so it validates without a rewrite; no
existing writer names them). Creates `public.reward_cycle_readiness_signoff` (one row per signed-off item code, PK
tenant/cycle/code, FK to the cycle) and the append-only `public.reward_cycle_readiness_history` (tick, untick and opening,
with actor, time, reason and open items), each with ENABLE ROW LEVEL SECURITY, no policy and REVOKE ALL FROM PUBLIC and
`ai_hr_app` (the 7600 pattern), and one history index. Adds five functions, EXECUTE to `ai_hr_app` only: the security
invoker predicate `app.reward_cycle_readiness_allowed()` and the SECURITY DEFINER `app.reward_cycle_readiness(uuid,date)`
(the page read), `app.reward_cycle_readiness_sign(uuid,text,boolean)`, `app.reward_cycle_open(uuid,text[],text)` and
`app.reward_cycle_release_admitted(uuid)` (the release gate), all owned by the migration owner with pinned search paths.
No CREATE POLICY, so no access-rule text changes; no existing table, row, policy, function or grant changes; no
backfill. This entry carries no deployment authority.

# Board 4197534a: Overtime Patterns planned Eligibility, 27 November 2026

Reserve `7620_overtime_pattern_planned_eligibility`, journal index `11020`, timestamp `1795495007620`, SQL SHA-256
`6faf85476c67e873dfabde8a28130eab8be54ed3d5ae5fdaf579cebfe514356d`. Allocated by the board batch coordinator (slots 7590-7620 for the 27 November board
batch; 7580 is reserved ahead of it for `claude/prod-slow-pages`). Built on main 240adad5c. Recheck both installations'
watermarks and any competing reservation at admission (staging's ledger maximum observed 7570 on 27 November 2026).

Adds the nullable `overtime_pattern_version.planned_eligibility` jsonb (a draft's Eligibility step until activation turns
it into assignment rows), a CHECK (object, at most 262,144 bytes, `criteria` an object and `employmentIds` an array),
and the trigger `overtime_pattern_version_planned_eligibility_refs` with its function
`app.check_overtime_planned_eligibility()`, which validates the ids inside it through the existing
`app.check_overtime_references`. No table, policy, grant, existing function or row changes; every existing version reads
NULL. Depends on none of 7580-7610. This entry carries no deployment authority.

# Board 2c1b2fba: Draft Employee page photo side table, 28 November 2026

Reserve `7610_employee_draft_photo`, journal index `11010`, timestamp `1795495007610`, SQL SHA-256
`d4bcb4fd840325c924d88353d1149ce347630df56c02ab69950ebe29f6ebffb3`. Assigned by the 27 November board batch coordinator
(slots 7590-7620 are allocated to this batch; 7580 `claude/prod-slow-pages` is reserved ahead of it). Built on main
240adad5c. A fresh fetch of every remote branch (28 November 2026) found 7580 and 7590 held by other branches and no
branch holding 7600-7620. Recheck both installations' watermarks and any competing reservation at admission.

Creates `public.employee_draft_photo` (one row per draft, `draft_id` unique, FK to `employee_draft` ON DELETE CASCADE,
bytea content, PNG/JPEG and 1 B to 2 MB checks), its `(tenant_id, draft_id)` index, ENABLE and FORCE row security, one
policy `employee_draft_photo_rls` (FOR ALL TO ai_hr_app: the tenant and an EXISTS over `employee_draft` under the
caller's own draft policies), REVOKE ALL FROM PUBLIC and SELECT, INSERT, UPDATE, DELETE to `ai_hr_app`. No existing
table, row, policy or function changes; the table starts empty. Policy timing evidence:
`test/employee-draft-photo-7610.test.ts`. This entry carries no deployment authority.

# Board 0735d1b7: Security Center > Users batch invitation kind and login merge facts, 27 November 2026

Reserve `7600_app_user_merge`, journal index `11000`, timestamp `1795495007600`, SQL SHA-256
`4590b9eb51f0ff91cfba0b7ad9761d0f67e965980494beb52b7e5cfdfcbb2321`. Allocated by the board coordinator from the
7590-7620 block for this batch (7580 `claude/prod-slow-pages` is reserved ahead of it; 7590 and 7620 are other lanes of
the batch). Built on main 240adad5c, whose ledger ends at `7570` (index `10970`). Depends on none of 7580-7620. Recheck
both installations' watermarks and any competing reservation at admission.

Inserts the `account_invitation_batch` bulk-job kind (tenant-exclusive; input
`{"mode":"string","personIds":"array?","deliveryIds":"array?","role":"string?","companyId":"string?","emailLocale":"string?"}`,
at most 262,144 bytes). Creates the append-only `public.app_user_merge` (master and merged login, match basis `ic`,
`passport` or `email`, the group's SHA-256 digest (never a raw IC, passport or email), the merged login's previous
`archived_at`, the grants HR ticked to carry, who/when/why for the merge and its undo; foreign keys to tenant and
app_user; one active merge per merged login). Row security is enabled with no policy and neither PUBLIC nor `ai_hr_app`
holds a table privilege: `ai_hr_app` reaches it only through four SECURITY DEFINER functions with pinned search paths,
EXECUTE to `ai_hr_app` only (`app.login_merge_record`, `app.login_merge_undo_record`, `app.login_merge_active()`,
`app.login_merge_facts(uuid)`), each checking tenant, current principal and group administration (`login_merge_active`:
any tenant administrator, ids only). No CREATE POLICY, so no access-rule text changes. No existing table, row, column,
policy, function or grant changes; no backfill. This entry carries no deployment authority.

# Board d9ded29c: group tax opening counts a saved basis's taxable benefits, 27 November 2026

Reserve `7590_payroll_group_tax_opening_noncash_base`, journal index `10990`, timestamp `1795495007590`, SQL SHA-256
`19f3b55593a3d14a05c8f4bfeead2bea07ae273c5b8e00790b250b332b2fad85`. Assigned by the board batch coordinator (slots 7590-7620 for the 27 November board batch; `7580` is reserved
ahead of it by `claude/prod-slow-pages`). Built on main 240adad5c, whose journal ends at `7570` (index `10970`). Recheck both
installations' watermarks and any competing reservation at admission: an applied 7580 or later number does not block
this entry, but a lower-numbered entry arriving after 7590 is applied would be skipped.

Replaces only the body of the SECURITY DEFINER `app.payroll_group_tax_opening(uuid,text,uuid[])` (7550), guarded by the
md5 of the 7550 body: a saved correction or accepted import basis (version 1, cash-only `pcb`) with its own noncash
snapshot adds that snapshot's cumulative taxable BIK + VOLA to its base, so the month's Y carries its own taxable
benefits once; `noncash_complete` is true for a month read through such a saved basis without a snapshot. Signature,
returned columns, volatility, owner, search_path, the payroll-administration gate, the 2,000 bound and the grants
(EXECUTE to `ai_hr_app` only, restated identically) are unchanged. No table, column, policy, constraint or stored row
changes. Depends on 7550. This entry carries no deployment authority.

# Slow-page indexes: Audit Trail filter lists and payment method projection, 27 November 2026

Reserve `7580_slow_page_indexes`, journal index `10980`, timestamp `1795495007580`, SQL SHA-256
`18930d7742e81adbede8cbcce550c8048280e0a30eb2712245a02ee067c83ff3`. Next free slot after `7570_tp3_import_job` (main). Built on main `240adad5c`.
Recheck both installations' watermarks and any competing reservation at admission.

Adds `domain_event_actor_idx (tenant_id, actor_id)` and `employment_payment_method_history_employment_idx
(tenant_id, employment_id)` only (the existing history index is partial, current rows). core/employment-payment-method.ts
answers each employment's method in one aggregate over its own history rows by the second. core/read.ts `auditActors` walks the distinct actors by it
(recursive skip scan) and `auditAggregateTypes` walks the distinct types by the existing `domain_event_aggregate_idx`,
each keeping a value only when one of its events passes the caller's audit scope, instead of `select distinct` over
every visible event. Same rows, same row security.

# Board 5084d02e: Form TP3 Excel import job and Import Log, 26 November 2026

Reserve `7570_tp3_import_job`, journal index `10970`, timestamp `1795495007570`, SQL SHA-256
`3a1388043be5589123fd925c5bae120d933a7dd23e3f8d0747cd4b083692ef79`. Taken on 26 November 2026 after a fresh fetch of
every remote branch (6,287 refs): main and alpha end at `7500` (index `10900`); `7530`
(`claude/search-visible-set-cost`, also in `claude/board-int-20261126`) and `7540`, `7550`, `7560`
(`claude/board-int-20261126`, renumbered from the released 7510/7520) are taken; no branch holds or reserves a number
above 7560. Staging's ledger watermark was 7500 on 26 November 2026 (recorded by the 7560 entry). Next free slot after
the board lanes. Recheck both installations' watermarks and any competing reservation at admission. Releases in
staging slot 9 (coordinator, 26 November 2026), after slot 7's 7540-7560.

Inserts the `tp3_import` bulk-job kind (creator-exclusive; input `{"mode":"string","checkJobId":"string?"}`), a partial
index `bulk_job_tp3_import_log` on `bulk_job(tenant_id, created_at DESC, id DESC) WHERE kind='tp3_import'`, and the
SECURITY DEFINER read `app.tp3_import_log(uuid[], uuid, timestamptz, uuid, integer)` (EXECUTE to `ai_hr_app` only)
that lists Form TP3 imports whose companies the caller administers (`app.is_admin_for`, computed once per call):
totals, row outcomes and the uploader's name, never an uploaded file, input or amount. No table, column, policy or
grant on an existing object changes; `bulk_job` row security stays creator-only. Depends on none of 7530-7560. This
entry carries no deployment authority.

# Board lanes renumbered after DB revamp's 7530, 26 November 2026

The staging coordinator asked (26 Nov 2026) that the board lanes land after the DB revamp search fix
`7530` (branch claude/search-visible-set-cost), which installs on staging before them: an applied 7530 would make Drizzle
skip any lower, later-arriving entry. The earlier reservations 7510 and 7520 (and 7530, briefly given to the
change-detection lane) were never applied anywhere and are released. In order:

- `7540_employee_cp38_history_last_month`, journal index `10940`, timestamp `1795495007540`, SQL SHA-256 `3dc10e2b149d1896d5c3bee787f29a51d0fb91c6a6c7783b42249754404b8589`: CP38
  lane (038c304b + bc6b5490). Adds the nullable `employee_cp38.last_month_amount` and the append-only, row-secured
  `employee_cp38_revision`.
- `7550_payroll_group_tax_opening`, journal index `10950`, timestamp `1795495007550`, SQL SHA-256 `a1b8c2d3e074f5a67943c13b0d999f285ba42377bbcc5e5245897dba5409d491`: group tax lane (4ce2c481). Adds the
  security-definer `app.payroll_group_tax_opening` (per company and month totals only, gated by payroll administration of
  the run's company).
- `7560_payroll_recalc_pending`, journal index `10960`, timestamp `1795495007560`: change-detection lane (124a979e). Adds
  the pending recalculation flags recorded when the saver cannot administer payroll for the run's company.

None depends on another. Recheck both installations' watermarks and any competing reservation at admission. These
entries carry no deployment authority.

# Board change-detection lane (124a979e, plan item 9): pending recalculation marks, 26 November 2026

Reserve `7560_payroll_recalc_pending`, journal index `10960`, timestamp `1795495007560`, SQL SHA-256
`2ed8d79355ad5b105f33f06f61952bc3aa0b5b4fd2e600034bfd0482ff94b94f`. Allocated by the integrator; renumbered from an earlier slot that the staging
coordinator's database revamp search fix took (it installs first). It follows the
other lanes' 7540 (CP38) and 7550 (group tax) and depends on neither. Staging's ledger watermark was 7500 (26 Nov 2026).
Recheck both installations' watermarks and any competing reservation at admission.

Creates `public.payroll_recalc_pending` (append and consume: employment, pay months reached, change categories, who and
when), RLS forced: inserted by a principal for an employment it can see, as itself, never requiring payroll
administration; read and deleted only where `app.can_admin_payroll_for` the employee's current company. SELECT, INSERT and
DELETE to `ai_hr_app`, no UPDATE. FKs to tenant and employment (cascade); no company FK. No existing table, row, policy
or function changes; the new table starts empty. This entry carries no deployment authority.

# ADR 0181 search follow-up: employee search visible-set cost, 26 November 2026

Reserve `7530_employment_search_visible_set`, journal index `10930`, timestamp `1795495007530`, SQL SHA-256
`3a5e0426ed5ad68013240199417b701c9ff7b41ae4ca967685957cd892bff974`. Assigned by the coordinator. 7510 and 7520 stay permanently unused; the board session moved its items to 7540, 7550
and 7560, which install after this. Built on slot 5 `c0f6cf5b9` (alpha after release 4). Recheck both installations'
watermarks and any competing reservation at admission.

Replaces only the body of `app.employment_search_candidates` (7320), guarded by the 7320 body's md5. Same signature,
grants and answer set when it narrows. It asks the caller's administrator and partner companies only among the
companies in scope, and answers NULL (the caller reads as before 7320) when at most 1,000 employments in scope lie
outside them (named companies holding at most 1,000 in all are answered by one bounded count first). Otherwise it
narrows by trigram and asks `app.access_visible_employment_ids()` only for matches outside those companies. The
application skips the call for a group-wide administrator or a caller whose grants name every company asked, and
asks at most once per search (core/employment-search.ts). The owner held the production release for this on 26 November 2026.

# ADR 0181 payroll read addendum, F: imported-history run summary, 25 November 2026

Reserve `7500_payroll_read_history_summary`, journal index `10900`, timestamp `1795495007500`, SQL SHA-256 `5526740b3133f61d1431b9f44e7a1b4f2812bc7f425638f4bc5ab59ef8342f1f`. Next free
slot after this session's `7490_payroll_read_history_filter`, which it requires. Recheck both installations'
watermarks and any competing reservation at admission.

Registers step `f_history_summary` (legacy). Adds owner-only `payroll_batch_summary` (per imported run: totals of its
effective payslips, employer companies, the tenant summary version it was projected at), `payroll_batch_summary_state`
(per-tenant version and projected version; moved once per history-writing transaction by 7490's commit-time step,
which 7500 replaces guarded by its 7490 body, and by an `UPDATE OF company_id` row trigger on employment that probes for
imported payslips) and `payroll_read_access_view`
(the effective-run view's legacy and restated text). Adds the worker projection, the per-statement state, the served
check (version current, no stage, P2 and P4 on, viewer administers every employer company), verify, a guarded view
swap, and replaces `app.payroll_read_access_set_mode` (guarded by its 7460 body) to swap a step's views after its
policies. The view itself is unchanged on install. A singleton worker tick (core/payroll-batch-summary.ts) projects
while the step is not `legacy`. No existing policy, column or business row changes. Design: PR 308, sections 7 and
11.5. This entry carries no deployment authority.

# ADR 0181 payroll read addendum, P4: stored payroll history barrier, 25 November 2026

Reserve `7490_payroll_read_history_filter`, journal index `10890`, timestamp `1795495007490`, SQL SHA-256 `c70cfbe6ddbd2c754548060f22fd635e02385c9d7437fd8f0220224deaa01b97`. Next free
slot after this session's `7480_payroll_read_own_payslips`, which it requires. Recheck both installations' watermarks
and any competing reservation at admission.

Registers step `p4_history_filter` (legacy) and the pieces of `payroll_history_effective_only`. Adds the index
`payroll_history_import_snapshot_record_idx` on `payroll_history_import_snapshot(tenant_id, record_id)` (the lookup by
record had none; a SHARE lock on that table while it builds inside the migration). Adds
`payroll_history_ineffective_payslip` (the payslips the barrier hides with no stage in flight; owner only, ON DELETE CASCADE from payslip), the owner-only `payroll_history_ineffective_state`
(per-tenant lock and version) and `payroll_history_ineffective_commit` (one row per writing transaction, whose deferred
constraint trigger recomputes the noted payslips once at commit), the set-wise recompute, triggers on payslip (insert statement; `UPDATE OF batch_id, employment_id`
row trigger with WHEN), payroll_batch (`UPDATE OF company_id, pay_period, payroll_cycle_id` with WHEN) and the four
history tables (statement, transition tables), the once-per-statement touched set of an in-flight stage, the arm, and
operator verify and rebuild. Builds every existing tenant's set in the migration transaction (one set-wise statement
per tenant). The migration refuses unless the barrier functions' bodies and the policy are exactly the reviewed ones.
No existing policy, column or business row changes. Save cost is measured by test/payroll-read-save-cost.test.ts
against the owner's 2% limit. Design: PR 308, sections 5, 8.3 and 11.4–11.7. This entry carries no deployment
authority.

# ADR 0181 payroll read addendum, P3: own payslips once per statement, 25 November 2026

Reserve `7480_payroll_read_own_payslips`, journal index `10880`, timestamp `1795495007480`, SQL SHA-256 `d446b58e65b6241da5def8c0454eece8c8b5c4a55daca7ee53e97bf8c0bc2e82`. Next free
slot after this session's `7470_payroll_read_admin_companies`, which it requires (same scan as 7470; recheck at
admission). Recheck both installations' watermarks and any competing reservation at admission.

Registers step `p3_own_payslips` (legacy), splits 7470's constant `payslip_rls` piece around the own-payslip arm (the
joined text is unchanged and checked against the installed policy), and adds `app.payroll_self_person_ids` (a definer
reading what `app.is_self_person` reads, once per statement) and `app.payroll_self_person_arm`, which replaces only the
`is_self_person` call inside the unchanged EXISTS over employment (so the planner's cost and plan stay), executable by
every role that evaluates `payslip_rls`. No
policy, trigger, column or business row changes. Design: PR 308, sections 4, 6 and 11. This entry carries no
deployment authority.

# ADR 0181 payroll read addendum, P2: payroll administration once per statement, 25 November 2026

Reserve `7470_payroll_read_admin_companies`, journal index `10870`, timestamp `1795495007470`, SQL SHA-256 `0ee21a3c7598c50e14284635910b4d29a469c0d1bf35e3dea5ba8a4633fdb1e9`. Taken
from `node .github/ci/check-migration-collisions.mjs --local --next` on 25 November 2026 (main and 398 recent branch
journals; next free slot after this session's `7460_payroll_read_access_switch`, which it requires). Recheck both
installations' watermarks and any competing reservation at admission.

Registers step `p2_admin_companies` (legacy) and the pieces of `payroll_batch_rls`, `payslip_rls` and
`payslip_original_employer_read`, and adds the once-per-statement maps (`app.payroll_admin_company_set`,
`app.payroll_admin_employment_set`, `app.payroll_original_employer_set`) and their plain PL/pgSQL arms, executable by
every role that evaluates those policies. The admin arm stays on the employment's current company (owner decision, 25
November 2026). The migration refuses unless the three legacy functions' bodies and the three policies are exactly
the reviewed ones. No policy, trigger, column or business row changes. Design: PR 308, sections 4, 6 and 11. This
entry carries no deployment authority.

# ADR 0181 payroll read addendum, P1: payroll read switch and reader guards, 25 November 2026

Reserve `7460_payroll_read_access_switch`, journal index `10860`, timestamp `1795495007460`, SQL SHA-256
`cc8bdfb8ec9a19d26c1e5fa5d37ca3ee1aafea4ff665f8f1c9c19775698ca55b`. First reserved as 7400 (next free after
`7390_custom_pcb_selection`); renumbered the same day because board batch 20261125b took `7450_payroll_run_outstanding`
and installs first, and an applied 7450 would make Drizzle skip anything below it. `node
.github/ci/check-migration-collisions.mjs --local --next` (PR 307's script) then named 7460 as the next free slot after
7450, and the database revamp session (integrator) gave the same map. P1–F take 7460, 7470, 7480, 7490 and 7500 in
order; 7400–7440 are permanently unused. Built on alpha `60189ca03` (release 9). Recheck both installations' watermarks
and any competing reservation at admission.

Installs, inert, the switch every payroll read step uses: owner-only `payroll_read_access_control` (one mode per step,
all `legacy`), `payroll_read_access_fragment` (each restated policy's USING as ordered pieces) and
`payroll_read_access_tenant` (per-tenant trust), the operator-only mode setter (swaps a step's policies in one
transaction, each guarded by PostgreSQL's deparse of its recorded text), the every-user comparison and re-trust, and
P1's two plain PL/pgSQL guard arms with the step check they read once per statement (EXECUTE to `ai_hr_app`). The
migration refuses unless both guard functions' bodies and the two guard policies are exactly the reviewed ones. No
policy, trigger, column or business row changes. Design: `docs/adr/0181-addendum-payroll-read-access-and-read-model.md`
(PR 308), sections 9 and 11. This entry carries no deployment authority.

# Payroll Process outstanding employees (board a1a80747, plan r2), 25 November 2026

Reserve `7450_payroll_run_outstanding`, journal index `10850`, timestamp `1795495007450`, SQL SHA-256
`da307ecf6fd170778c9b760cd8adac44b09fb58cecf69d32fcc4ada204d7cb13`. Taken from
`node .github/ci/check-migration-collisions.mjs --local --next` (the script from `claude/migration-collision-check`, run
from this branch) on 25 November 2026, which checked main and 397 recent branch journals and named 7450 as the next free
slot, after `7440_payroll_read_history_summary`. Built on alpha `f34f6ff976` (ledger ending `7360`) and merged with alpha `143bde4d5` (ledger ending `7390_custom_pcb_selection`), which 7450 stays above. Neither installation's
watermark was read from this session; recheck both, and any competing reservation, before admission.

Creates `public.payroll_run_outstanding` (one row per processed run: the close-pending employment ids, when they were
worked out and when a refresh was asked for), with RLS forced: read where the run is visible, written only by a payroll
administrator of the run's company (`app.can_admin_payroll_for`); SELECT, INSERT, UPDATE and DELETE to `ai_hr_app`. Adds
the `payroll_run_outstanding_refresh` bulk-job kind (default lane, no exclusivity). No existing table, row, policy or
function changes; the new table starts empty. This entry carries no deployment authority.

# Custom PCB on the Income Tax Resident selection (ADR 0183, board d8dc0a8c), 25 November 2026

Reserve `7390_custom_pcb_selection`, journal index `10790`, timestamp `1795495007390`,
SQL SHA-256 `a840b463c061f47cf7245b393258db8fff8bb2623fb90adc44770d4db4ede175`.

**Renumbered from `7370_custom_pcb_selection` (idx `10770`, when `1795495007370`).** The 7370 slot is abandoned: it
was never applied on any installation. The owner chose to release PR 326 (`7360_audit_trail_company_scope`) first
("PR 326 first", confirmed in the board session). During that change PR 326 briefly renumbered to 7380 and withdrew it;
the staging coordinator reconciled PR 326 at 7360 (f3894d18a) and kept this migration at 7390, above both.
`check-migration-collisions.mjs --local --next` (from PR 307's commit bbab49168) checked main and 398 recent branch
journals and named 7390 as free; the coordinator recorded it in the shared map. The SQL bytes are unchanged. Install
order on staging: release 9 (7330, 7340), then 7360, then 7390; 7370 and 7380 are unused.
Recheck both installations' watermarks, and any competing reservation, before admission.

Adds nullable `custom_pcb_amount numeric(12,2)` and `custom_pcb_rate numeric(5,2)` to `employment_tax_selection_my`
(every existing row NULL), widens `employment_tax_selection_my_scheme_check` with `custom_fixed` and `custom_rate`,
adds `employment_tax_selection_my_custom_pcb_check` (a custom scheme has exactly its own number; other schemes none)
and grants `ai_hr_app` UPDATE on the two columns. The checks scan the table once under the migration's lock; no
policy, function or other object changes.
# Audit Trail company scope (ADR 0182 Phase 1), 25 November 2026

Reserve `7360_audit_trail_company_scope`, journal index `10760`, timestamp `1795495007360`,
SQL SHA-256 `9208657d57e69b13a9a4bea1058dc4f66798b943ee21875eeadb74669c88b02b`. Rebased onto the release 9 staging head
`60189ca03` (1,156 entries through `7340_queue_read_contract_navigation`, `1795495007340`), so the ledger becomes 1,157
entries ending `7360`. The original reservation scan covered the 500 most recently committed branch heads and every
registered worktree journal; a fresh scan of 700 heads on 25 November found only `7370_custom_pcb_selection` above it.
The owner decided on 25 November 2026 that this releases before `7370` (board d8dc0a8c), so `7370` installs after
`7360` and keeps its higher timestamp; `7350` stays unused. A short-lived renumbering to `7380` (commit `032c75a47`)
was withdrawn before merge and never applied. Recheck both installation watermarks before admission.

Adds `app.admin_company_ids()` and `app.audit_admin_aggregates()` (SECURITY DEFINER, STABLE, search_path pinned,
EXECUTE to `ai_hr_app` only), read once per statement by the Audit Trail company scope in core/read.ts. No table,
row, policy, grant on a table or existing function changes.

# ADR 0181 live work queues, Q1: Contract navigation access, 25 November 2026

Reserve `7340_queue_read_contract_navigation`, journal index `10740`, timestamp `1795495007340`, SQL SHA-256
`675007a187d548b3a387483502f6cece7241f293cad6eeecc38d4b739727c56b`. Taken from `node .github/ci/check-migration-collisions.mjs --local --next` on 25 November
2026 (main and 399 recent branch journals; next free slot after `7330_queue_read_offboarding_access`, which it must follow:
it adds a `queue_read_control` row). Recheck the installed ledgers and watermarks at admission.

It renames the 6432 function to `contract_shared_navigation_access_legacy` (guarded by its exact body and 6435's
`automation_can_configure` body), adds `contract_staff_automation_v2` and `contract_shared_navigation_access_v2` (the 6432
statement word for word with only its automation arm restated once per statement), and a PL/pgSQL dispatcher at the
original name and grant. Inert on install (`legacy`). No policy, trigger, column or business row changes. Design:
`docs/adr/0181-addendum-live-work-queues-and-approvals.md` (PR 319). This entry carries no deployment authority.

# ADR 0181 live work queues, Q1: offboarding posting queue access, 25 November 2026

Reserve `7330_queue_read_offboarding_access`, journal index `10730`, timestamp `1795495007330`, SQL SHA-256
`6313303feb1ff5a25f959ae2b99987a5aba2ab2b44ec4bfe29f8fe5cb39044a3`. Taken from `node .github/ci/check-migration-collisions.mjs --local --next` (PR 307's
script, run from its branch) on 25 November 2026, which checked main and 398 recent branch journals and reported the
next free slot after `7320_employment_search_trigram`. Its timestamp is above every reservation it saw. Staging's ledger
reached 7250 at the time; production is below it. Recheck the installed ledgers and watermarks at admission.

It installs the per-reader switch `queue_read_control` (owner only, every mode `legacy`), renames the 6302 function to
`offboarding_posting_queue_access_legacy` (guarded by its exact body), adds the once-per-statement
`offboarding_posting_queue_access_v2`, a PL/pgSQL dispatcher at the original name and grant, and two operator-only
functions (mode setter, every-user comparison of any registered reader). Inert on install. No policy, trigger, column or row of business data
changes. Design: `docs/adr/0181-addendum-live-work-queues-and-approvals.md` (PR 319). This entry carries no deployment
authority.

# Employee search trigram indexes and candidates (ADR 0181 Phase 4), 25 November 2026

Reserve `7320_employment_search_trigram`, journal index `10720`, timestamp `1795495007320` (SQL SHA-256 recorded in
`test/helpers/approved-upgrade.ts`). `node .github/ci/check-migration-collisions.mjs --local --next` (PR 307) checked
main and 398 recent branch journals, found no collision and named 7320 as the next free slot, after
`7310_payroll_tax_import_source_revisions`. The database revamp session named 7320 as the next free slot the same
day. Built on alpha's 7245, because the candidate function reads 7240's `app.visible_employment_ids()` body and
`app.employment_read_companies()`. Neither installation's watermark was read from this session; recheck both, and any
competing reservation, before admission. Staging order follows the coordinator's queue, after 7290, 7300 and 7310.

Creates schema `extensions` (no PUBLIC privilege) with the trusted `pg_trgm` and `btree_gin` extensions, created by
the database owner. Adds tenant-led GIN trigram indexes on `person` (lower full name, lower primary e-mail) and
`employment` (lower employee code), each led by `tenant_id`, plus three small partial indexes for non-ASCII values.
Adds the SECURITY DEFINER `app.employment_search_candidates(text, uuid[], boolean)` (EXECUTE to `ai_hr_app`), which
returns the ids of employments in the caller's visible set whose name, code or e-mail matches, or that are non-ASCII.
No table, column, policy or existing object changes. The index builds take a SHARE lock on `person` and `employment`
for their duration inside the migration transaction.

# Reprocess tax review import revisions, asked only for imported payslips (ADR 0181 write side), 25 November 2026

Reserve `7310_payroll_tax_import_source_revisions`, journal index `10710`, timestamp `1795495007310`,
SQL SHA-256 `a1b6a4708f8596d4801f88980ccca2a838ea6c2ce36477b8299a42e1a7ad18c0`. Same scan as `7300_pay_component_itemised_payslips` (claude/write-path-save-cost), the
entry just below this one in allocation order: the highest held were 7260, 7270/7290 and 7280. Recheck both installations'
watermarks and any competing reservation before admission.

Adds the definer `app.payroll_tax_import_source_revisions(uuid[])` (EXECUTE to `ai_hr_app` only): the 6660/7051
`app.payroll_tax_import_source_revision` answer for a set of payslips in one statement, non-null answers only. Its body
is restated set-wise (principal once, payroll administration per company, the effective rule through
`app.payroll_history_effective_ids`), and the migration refuses unless that function's and `app.payroll_history_effective`'s
installed bodies are exactly the restated ones. `taxBasisSourceRowsTx` joins it instead of calling the per-row function for every payslip.
Measured cause: production reprocess tax review 18.9 s (24 November 2026); focused diagnostic: the per-row column was
5.6 s of a 6.4 s read of 1,800 payslips for a group administrator (17 s of 24 s for one holding 70 company grants).

# Pay Item stale-run marker, containment before authority (ADR 0181 write side), 25 November 2026

Reserve `7300_pay_component_itemised_payslips`, journal index `10700`, timestamp `1795495007300`,
SQL SHA-256 `b078a1a609def1043736cdd4f27e165aa7fc62720f0ec71fe3dee441fb91e9cf`. The reservation scan covered the 500 most recently committed remote and local
branch heads, every registered worktree's migration folder and journal, and every branch's copy of this file: the
highest entries held were `7260_viewer_access_version`, `7270`/`7290_approval_history_keyset` (Phase 4 lists) and
`7280_leave_delegated_decision_set`. Main ends at `7220`; staging runs J2 `3fe15c9cc` (ledger ending `7220`). Neither
installation's watermark was read from this session beyond that; recheck both and any competing reservation before admission.

Adds the definer `app.pay_component_itemised_payslips(uuid[],jsonb)` (EXECUTE to `ai_hr_app` only): the tenant's payslips
in the given runs whose `statutory->'componentLines'` contain the given element, admitted by the same
`app.payroll_history_native_artifact_allowed` call the 6693 `payroll_history_native_payslip` view makes, applied after the
containment instead of before it. The view, its function and every grant are unchanged. Measured cause: production Pay
Item saves up to 27.2 s (24 November 2026 request timing); the view ran the authority function for every slip of every
open run because the containment test is not leakproof.

# Approval History keyset page and capped count (ADR 0181 Phase 4), 25 November 2026

Reserve `7290_approval_history_keyset`, journal index `10690`, timestamp `1795495007290`,
SQL SHA-256 `c29c31fda4ed91e258c9b07884ddab16e8db040a3118d3d0adace495722122f8` (unchanged from 7270).

**Renumbered from `7270_approval_history_keyset` (idx `10670`, when `1795495007270`).** The 7270 slot is abandoned:
it was never applied on any installation. The staging coordinator moved `7280_leave_delegated_decision_set` ahead of
this release, and a lower timestamp than an applied one would be silently skipped, so this migration takes `7290`.
The database revamp session confirmed 7290 free on 25 November 2026, after a scan of the 400 most recent remote
branches. This session's scan found nothing above 7280 among the 300 most recent remote heads and every registered
worktree's migration folder. Neither installation's watermark was read from this session; recheck both, and any
competing reservation, before admission.

Staging order (coordinator, 25 November 2026): R6 (7230 + 7240), 7250, 7260, 7280, then this one (7290). Deploy the
web app and the migration only, without a worker restart, and coordinate the ticket with the ORCHESTRATOR session.

Adds three SECURITY DEFINER functions beside the unchanged `app.approval_history` (0818) and
`app.approval_history_count` (0320), which keep serving the bell's History tab:
- `app.approval_history_events`: the 0818 visibility and filter predicates as a keyset slice, owner-only.
- `app.approval_history_page`: that slice with the 0818 names and "on behalf of" projection. EXECUTE to `ai_hr_app`.
- `app.approval_history_count_capped`: counts up to cap + 1 matching decisions, with no projection. EXECUTE to `ai_hr_app`.

The functions add no table, column, policy or grant on existing objects and replace no object.

# Leave delegated decisions once per statement, 25 November 2026 (7280)

Reserve `7280_leave_delegated_decision_set`, journal index `10680`, timestamp `1795495007280`,
SQL SHA-256 `a41cb49410cef8b80c0443939367de24d8959e0ee2a6e20faa77c626f477d8b3`. Renumbered from 7260 on 25 November 2026: Phase 3's `7260_viewer_access_version`
(branch `claude/db-read-cost-phase-3`) reserved 7260 first, and Phase 4 holds `7270_approval_history_keyset`. A scan of
the 400 most recent remote heads and every registered worktree journal found nothing above 7270. Install order stays
ascending: release 6 (7230, 7240), 7250 (PR 299), 7260 (Phase 3), 7270 (Phase 4), then this. Neither installation's
watermark was read from this session; recheck both and any competing reservation before admission.

Step (d) of the approved employment-visibility addendum. Adds `app.delegated_decision_employment_ids()` (EXECUTE to
`ai_hr_app`), the 0109 `can_decide_via_delegation` predicate as one set per statement, and
`app.delegated_decision_includes(uuid, uuid[])` (PL/pgSQL membership check, EXECUTE to `ai_hr_app`), and replaces only
the per-row delegation term in the USING of `leave_request_rls`, `leave_approval_step_rls`, `leave_request_date_rls`,
`replacement_leave_request_rls` and `replacement_leave_request_date_rls` (each guarded by its exact installed text).
WITH CHECK, roles and commands are unchanged. No table or row changes.
Rewritten before any installation (25 November 2026, previous SHA-256 `7793e230…`, never applied): release 8's gate
showed the bare `= ANY ((SELECT set)::uuid[])` arm lowered the planner's row estimate for these tables, turning the
Leave approvals candidate query's CTE join into a nested loop. The membership check keeps the predecessor's estimate.

# Cached viewer menu profile (ADR 0181 Phase 3), 25 November 2026

Reserve `7260_viewer_access_version`, journal index `10660`, timestamp `1795495007260`,
SQL SHA-256 `ebc0519c213da029769b94e88156cb26f9d9cff8540b1cc6fed85744fb657be0`. The reservation scan covered every remote branch head's journal and every registered worktree:
the highest entries found were `7220_movement_system_payroll_snapshot_insert` (10620), `7230_assignment_current_department_index`
(10630), `7240_access_visible_employment` (10640) and `7250_replacement_holiday_queue_voided` (10650, `1795495007250`), all
on unmerged branches when reserved (7220 has since merged to main with release 3); this entry installs after 7250 and before 7270 (staging coordinator's order). Neither installation's watermark was read from this
session; recheck both and any competing reservation before admission.

Adds `app.viewer_access_version()` only: a STABLE SECURITY DEFINER SQL function returning the caller's own tenant's
`access_company_state.access_version` (0 before the tenant's first maintenance), EXECUTE to `ai_hr_app`. No table,
policy, trigger or grant on data changes.

# Replacement-holiday queue skips voided employments, 25 November 2026

Reserve `7250_replacement_holiday_queue_voided`, journal index `10650`, timestamp `1795495007250`,
SQL SHA-256 `9562ead496a248b27dc6484541071272db724cf3d099070a20932d63005fdb0a`. Main ends at `7210` (`1795495007210`). The
reservation scan covered the 400 most recently committed remote and local branch heads and every registered worktree
journal; the highest entries found were `7220_movement_system_payroll_snapshot_insert` (`claude/j2-staging-on-release4`)
and `7230`/`7240` (`claude/employment-visibility-reach`), so this entry takes `7250` above them. The production
watermark was not read from this session; recheck both installations and competing reservations before admission.

Replaces the body of `app.enqueue_replacement_holidays()` only: an employment's own void deletes its
`replacement_holiday_queue` row in the void's transaction, and no change queues a voided employment again. Signature,
owner, SECURITY DEFINER, search_path, the 0547 triggers and REVOKE are unchanged; guarded by the exact 5010 body and its
owner. Then one set-based DELETE removes the queue rows of already-voided employments (queue rows only; allocations and
revisions stay). Measured cause: on staging the minute sweep failed 10 such rows a minute from 24 November 2026 19:53,
after an employee import was reverted. Staging had applied 1,144 entries through `1795495007220` (25 November).

# Restore the pre-7240 employment and person policies, 25 November 2026

Reserve `7245_access_visible_employment_policy_restore`, journal index `10645`, timestamp `1795495007245`, SQL SHA-256 `a6c56530bedd086ccaa8e3287d2e00180307b12509ed376e8e92ff042a56160a`.
Between the applied `7240_access_visible_employment` (staging release 6, `fbcb4128c`) and
`7250_replacement_holiday_queue_voided` (`1795495007250`, not yet applied anywhere), reserved by the database revamp
session; a scan of the 400 most recent remote heads found nothing else between them. It rides inside 7250's release,
installed before 7250, or Drizzle would skip it.

Puts `employment_rls` and `person_rls` USING back to their exact pre-7240 text (as 7240's own guard recorded it),
guarded by the installed 7240 text. Found by release 6's gate (`test/transaction-view-history-scale-db.test.ts` History
rows 23 s -> 169 s) and isolated by a diagnostic to these two restatements (History reads 2,309 / 404 / 290 ms with the
7240 text against 330 / 168 / 110 ms with the pre-7240 text, group administrator / Payroll partner / employee). Everything
else of 7240 is unchanged. WITH CHECK, roles and commands are unchanged.

# Precomputed employment visibility, 24 November 2026

Reserve `7240_access_visible_employment`, journal index `10640`, timestamp `1795495007240`,
SQL SHA-256 `dbece9c5d10ca36cfc4bdd2a8c3aad1df6feaa1843eb38892889170f9a9cee74`. It follows `7230_assignment_current_department_index` (index `10630`), on which its
department-head read relies; the reservation scan for 7230 found nothing above `7220_movement_system_payroll_snapshot_insert`
(release 3 candidate `41482ceb0`). Neither installation's watermark was read from this session; recheck both and any
competing reservation before admission.

Step (c) of the approved employment-visibility addendum (docs/adr/0181-addendum-precomputed-employment-visibility.md).
Adds `access_reporting_reach`, `access_department_closure`, `access_employment_state` and
`access_employment_precompute_control` (owner-only: RLS forced with the `app.acting_as_owner()` policy, no `ai_hr_app`
privilege), statement triggers on `reporting_line`, `employment` (update, delete), `department` and
`access_company_closure` (insert), the compute, maintenance, verify, re-trust and mode functions, and the readers
`app.access_visible_employment_ids()`, `app.access_visible_person_ids()`, `app.employment_read_companies()` and
`app.employment_partner_companies()` (never PUBLIC: EXECUTE to exactly the roles that evaluate the policies calling
them, derived from the catalogue as 5070 does). Replaces the body of `app.visible_employment_ids()`
(guarded by the exact 5144 body) and the USING of `employment_rls` and `person_rls` (guarded by their deparsed
predecessors); WITH CHECK, roles and commands are unchanged. Installation mode starts as `legacy`. Builds every tenant
in the migration transaction (rows bounded by employments x reporting depth).

# Current assignments by department index, 24 November 2026

Reserve `7230_assignment_current_department_index`, journal index `10630`, timestamp `1795495007230`,
SQL SHA-256 `09cfad9849af9981f5be010625aecaba17c667c791eed79e57ea59238f7e39d9`. The reservation scan covered the 400 most
recently committed remote branch heads and every registered worktree journal: the highest entry found was
`7220_movement_system_payroll_snapshot_insert` (index `10620`, when `1795495007220`, staging release 3 candidate
`41482ceb0`, not yet on main). This entry is above it. Neither installation's watermark was read from this session;
recheck both and any competing reservation before admission.

Adds the partial index `assignment_current_department_idx` on `assignment (department_id) INCLUDE
(employment_id) WHERE valid_to IS NULL AND superseded_at IS NULL AND department_id IS NOT NULL`, step (b) of the
approved employment-visibility addendum (docs/adr/0181-addendum-precomputed-employment-visibility.md). No rows,
policies, grants or functions change. The build holds a SHARE lock on `assignment` (writes wait) with `lock_timeout` 5 s.

# Movement sweep system payroll snapshot policies, 24 November 2026

Reserve `7220_movement_system_payroll_snapshot_insert`, journal index `10620`, timestamp `1795495007220`,
SQL SHA-256 `544c15edadb827658cb8d182a7dc6ae4c1872992d199ef8c72bd6bc311123470`. Re-allocated from `7210` / `10610` / `1795495007210`, which collided with
`7210_access_effective_company` (PR 280, merged to main 24 November 2026 at 85fb894a0, same index and timestamp);
this entry was never applied anywhere under its old tuple. A fresh scan of the 400 most recently committed remote and
local branch heads and every registered worktree journal found nothing above `1795495007210`. Production reported
1,140 applied entries through `1795280007150`; staging runs `1e3388f25` (ledger ending `7200`). This entry must be
installed after `7210_access_effective_company` on every installation, or that lower timestamp is skipped. Recheck
both watermarks and competing reservations before admission.

Adds two policies on `information_payslip_snapshot`, both `TO ai_hr_owner`, for the system path that 5777 introduced
(nightly movement sweep: storage-owner session, no user, workforce maintain): `information_snapshot_system_preserve_read`
(SELECT) and `information_snapshot_system_preserve_insert` (INSERT of an unattributed system row for a closed payslip
paid by a company the sweep administers). Without them a restricted owner refuses every due movement for an employee
with closed payroll (staging sweep, 24 November 2026). Rows, grants, functions and the user and Contract policies are
unchanged.

# Precomputed company access pilot (ADR 0181 Phase 2), 24 November 2026

Reserve `7210_access_effective_company`, journal index `10610`, timestamp `1795495007210`,
SQL SHA-256 `b69dafe700e795d50f7d664ac17dfef6d7daffa7f0966ad8ef9c71d5a886eb9a`. The reservation scan covered the 300 most recently committed remote branch heads
and every registered worktree journal: the highest entry found was `7200_information_documents_planned_with_values`
(index `10600`, when `1795495007200`, branch `claude/txn-view-slow-load-af9f97`), and `7160`–`7190` are held by the
import and tax-basis branches. This entry is above all of them. Neither installation's watermark was read from this
session; recheck both and any competing reservation before admission.

Adds `access_company_closure`, `access_effective_company`, `access_company_state` and `access_precompute_control`
(owner-only: RLS forced with the `app.acting_as_owner()` policy, no `ai_hr_app` privilege), statement triggers on
`role_assignment`, `access_membership`, `access_user_override`, `access_group`, `access_group_grant`,
`access_configuration`, `access_capability`, `company`, `company_organisation_run` and `company_organisation_mapping`,
the maintenance, verify, re-trust and mode functions, and `app.access_workforce_companies(text)` (EXECUTE to
`ai_hr_app`). Replaces the `job_document_read`, `job_document_revision_read` and (FOR ALL, so it also governs reads)
`job_document_revision_write` policies with once-per-statement forms of the same predicates; the `job_document`
insert, update and delete policies are unchanged. Installation mode starts as `legacy`. Builds every existing tenant in the
migration transaction (rows bounded by admin role holders × companies × 2).
# Retained payroll documents planned with their values, 24 November 2026

Reserve `7200_information_documents_planned_with_values`, journal index `10600`, timestamp `1795495007200`,
SQL SHA-256 `1346b1797640e36cb3c9af83aaa96b39bdd5a4b91b99411778e606128680c01e`. Staging had applied 1,140 entries
through `1795280007150`. The reservation scan covered the 400 most recently committed remote branch heads, every local
branch and every registered worktree journal; the highest entry found above `7150` was `7190_bank_import_worksheet_reservation`
(`1795494980900`), with `7160` to `7180` reserved on other branches. The production watermark was not read from this
session; recheck it and competing reservations before admission.

Replaces the body of `app.information_payslip_documents(uuid[],integer,integer,text,uuid,boolean)` only: the 5129
statement runs through `RETURN QUERY EXECUTE ... USING`, so it is planned with its argument values. Signature, owner,
SECURITY DEFINER, search_path, the 0698 EXECUTE grant, rows and order are unchanged; it is guarded by the exact 5129 body.
Measured cause (staging, 2,010 retained documents): one month's call took 441 ms against 15 ms for the same statement
planned with its values, and Transaction View's History tab makes it on every load.

# Recalculation opening source digest without per-row policies, 24 November 2026
Reserve `7170_payroll_tax_basis_source_digest`, journal index `10570`, timestamp `1795488671170`,
SQL SHA-256 `cdc4bbc16f68ff86c0964e3b480dd183c5c1fb98ab5847135dde158cf356b1a9`. Main had 1,140 entries through
`7150` (`1795280007150`). The reservation scan of the 300 most recently committed remote branch heads found
`7160_import_source_worksheet` (idx `10560`, timestamp `1795488671000`) on unmerged Codex branches, so this entry takes
`7170` with a timestamp above it and cannot be skipped whichever lands first. The production watermark was not read
from this session; recheck both installations and competing reservations before admission.
Adds the definer `app.payroll_tax_basis_source_digest(uuid,integer)` (EXECUTE to `ai_hr_app` only), used by the locked
income-tax recalculation opening. It returns the same md5 over the same rows the reader's row security admitted, after
requiring the same authority, and is guarded by the exact SELECT/ALL policy list of the six relations it reads.
Measured cause: production openings held the payroll-history and Access locks for 18-37 s per company in this digest
(20 ms without row security); focused diagnostic run 45320620220.

# Contract list company rights once per company, 23 November 2026

Reserve `7150_contract_list_company_rights_once`, journal index `10550`, timestamp `1795280007150`,
SQL SHA-256 `780626af53f87077421ff3ba94c174239c52fd4ab3ab9368243027a3edf10e3c`. Staging had applied 1,139 entries through `1795280007140` (release be980b458, which installed
`7140_payroll_individual_import_steps`); this entry follows it. The reservation scan covered the 300 most recently committed
remote branch heads and every registered worktree journal, and none held an entry above `7140`.
The production watermark was not read from this session; recheck it and competing reservations before admission.

Replaces the body of `app.contract_shared_page(text,integer,integer)` only. The company-level Contract grant is evaluated
once per company, and the per-employment check runs only for cases the company grant does not already permit. Rows,
order, signature, owner and the 6314 EXECUTE grant are unchanged; it is guarded by the exact 6314 list body and the
exact 6308 permission body. Measured cause: with 1,000 cases in 70 companies one list call took about 1.6 s, nearly
all of it in the per-case permission check (focused diagnostic runs 45192349790 and 45192363574).

# Individual Transaction import written in steps (board 0ec0ee00, stage 2), 23 November 2026

Reserve `7140_payroll_individual_import_steps`, journal index `10540`, timestamp `1795280007140`,
SQL SHA-256 `c2f75af90ad00c779e3447311ba8efb25ad06066ab46dc744810fba720223d5f`. `7120` and `7130` (idx `10520`–`10530`) are
installed on staging with release 13877b505 (board a16382b4); this entry follows them and was reconciled with them
when combined into the 016276b7 + 0ec0ee00 release on 23 November 2026. The timestamp is above every entry on this branch's journal
(`1795280007110`). Recheck both installations' watermarks and competing reservations before admission.

Raises the Individual Transaction attempt and queue limits from 2,000 to 10,000 rows, adds the importing, stopped,
reverting and reverted states with a replacement transition trigger, summary and revert-progress columns, the
append-only `payroll_txn_import_outcome` table (RLS forced, `ai_hr_app` SELECT and INSERT only; the default UPDATE, DELETE and TRUNCATE are revoked), the step-scoped
`app.payroll_txn_import_lock_step_bindings` and the bounded `app.payroll_individual_import_request_revert`. Existing
rows are not rewritten; the looser records CHECK is added NOT VALID and validated separately. The Fixed Transaction
import does not use these tables.

# Contract account lookup, Person first, 23 November 2026

Reserve `7130_contract_users_person_first`, journal index `10530`, timestamp `1795280007130`,
SQL SHA-256 `f365166f4b483dbeaacc03552e97d022c4ede42b35f6b66babbda1f1fdac71e8`. Staging had applied 1,136 entries
through `1795280007110`, and `7120` is reserved above it for the same combined candidate. The reservation scan
covered the 300 most recently committed remote branch heads and every registered worktree journal; none held an
entry above `7120`. The production watermark was not read from this session; recheck it before admission.

Replaces the body of `app.contract_users_for_employment(uuid)` only: the Person's accounts are matched before the
per-account active and verified checks run. The signature, owner, the 0950 EXECUTE grant to `ai_hr_app`, and the
returned accounts are unchanged; it is guarded by the exact original body hash. Measured cause: one Contract decision
preview made about 35,000 per-account checks when a tenant held 5,000 unrelated accounts.

# Recalculation history run link, 23 November 2026

Reserve `7120_payroll_tax_basis_run`, journal index `10520`, timestamp `1795280007120`,
SQL SHA-256 `e5aab381a4d81892cdf95d32d6cd9c857976662135c5f6bb188aec7876c8cc2a`. Staging reported 1,136 applied
entries through `1795280007110` before allocation. The production watermark was not read from this session; recheck
it and competing reservations before admission. The reservation scan covered the 300 most recently committed remote
and local branch heads and every registered worktree journal; none held an entry above `7110`.

Adds a nullable `run_id` to `payroll_tax_basis_batch` and a partial index on it (board a16382b4). The grouped
confirmation worker step is the only writer. Existing batches keep NULL; rows, triggers, grants and row policies are
unchanged.

# Draft payroll historical tax readiness, 22 November 2026

Reserve `7110_payroll_draft_tax_readiness`, journal index `10510`, timestamp `1795280007110`,
SQL SHA-256 `e4dd705e57e86344325f407fdf5f73e7d50838bc24475f5317e25afc088cb439`. Both installations reported 1,135 applied entries
through `1795280007100` before allocation.

Registers the read-only draft tax check with the existing bulk worker and lets
authorized payroll viewers distinguish worker-owned tax batches from interrupted ones.

# Company-scoped payroll run review, 22 November 2026

Reserve `7100_payroll_run_company_review`, journal index `10500`, timestamp `1795280007100`,
SQL SHA-256 `558adf2530aa3961163841b6df000b3dbcc9af30d21e309258e3b2a72f2b5ec6`. Both staging and production reported 1,134 applied entries
through `1795028007090` before allocation. Recheck both watermarks and competing
reservations before installation.

The migration adds a read-only function that returns the authorized companies
of one sealed run. The raw group, job, cancellation and settlement policies keep
their existing ownership and grants.

# Report delivery history ordering, 21 November 2026

Reserve `7090_report_delivery_history_order`, journal index `10490`, timestamp `1795028007090`,
SQL SHA-256 `f185674e4bbc196afed478ad0941425cc994cdfed329de5f2bfb629cda20c356`.
The staging ledger had 1,133 rows through `1795028007080`. The read-only production
watermark was `1795028007070`. The reservation scan covered 5,665 distinct ref
heads, 800 distinct committed journals and 687 readable worktrees.

The index supports the existing report delivery query filtered by report ID and
ordered by scheduled time and stable ID. RLS, prior indexes and rows are preserved.

# Scheduled Actions ordering index, 21 November 2026

Reserve `7080_job_run_deterministic_order`, index `10480`, timestamp `1795028007080`.
SQL SHA-256 `7f7b01ba1053bd6a39e8c5f04f50ae429e6553c04fb420d79318b0ba80bad736`. Both installations reported 1,132 migration entries with a
high watermark of `1795028007070`. The source survey covered 9,923 refs, 799 distinct
journals and 679 readable worktrees. The index supports the existing Scheduled Actions
query order `job_key, ran_at DESC, id DESC`. The existing index, rows and permission
policies are retained. The index is managed by this handwritten migration. The
declarative table and older migration snapshots continue to describe the existing
application contract. Recheck the exact live prefix before admission.

# Grouped income-tax recalculation candidate, 20 November 2026

Candidate `7070_payroll_tax_basis_group_job`, journal index `10470`, timestamp
`1795028007070`, SQL SHA-256 `12f23a15b7786a8d347bafdb0965a00a3cbf5ea8f9e04d320480df0a6d0d509b`. The staging ledger
had 1,127 entries through `1795028007040`. The highest timestamp observed in
registered worktree journal tails was `1795028007060`. Recheck target ledgers
and competing allocations before staging admission. This registration inserts
one bulk job kind without new grants or changes to payroll history.

# Open payroll reprocessing tax-source custody — 20 November 2026

Candidate migration `7060_payroll_reprocess_tax_source`, journal index `10460`, timestamp `1795028007060`.
SQL SHA-256 `7c7aa0905b7b9b6444c5597d3e8bde9e51ac5582ab8e7d02661450b0c3c83781`. The staging watermark checked during development was
`1795028007040`. The combined order preserves `7050` through `7052`.
Recheck installed ledgers and competing reservations before admission.

The existing append-only replacement table records whether reprocessing
calculated a fresh result after a correction. Existing links default to false.
The binding trigger retains its owner and checks the actual payroll history
checkpoint, actor, open period, payslip identity and before/after version.

# Contract replay reporting end date — 20 November 2026

Candidate reservation `7052_contract_posting_reporting_end_date`, journal index `10452`, timestamp
`1795028007052`, SQL SHA-256 `b878e9a1355f48088c8b80ed5a1b1cd93bc5ef59a1be125dc77d001d974e37c3`.
The private Contract date projection accepts tagged administrative reporting ends and keeps its owner and
existing privileges. Migration `6431` remains byte-for-byte intact. Recheck reservations and ledgers at admission.

# Payroll restricted-owner read authorization — 20 November 2026

Candidate reservation `7051_payroll_read_authorization`, journal index `10451`, timestamp
`1795028007051`, SQL SHA-256 `de2c9597fbf2dfa341270b00d05b0b7336a6ea56700fd5800f2b281b361f983a`.
Migrations `7040` and `7050` precede this reservation. The unchanged SQL moves from the
unreleased `7041` slot so Drizzle will apply it after the Payroll History workbook migration. It adds the other six function settings and two read policies, with an employee-only
exception for access to a former employee’s own payslips and their batches.
Recheck competing reservations and installed ledgers at release admission.

# Payroll History workbook company — 20 November 2026

Reserve `7050_payroll_history_workbook_company`, journal idx 10450, timestamp 1795028007050.
SQL SHA-256 `cd945c7e0f7c85a15853219b3f191ba2aa14e0a565508b8220dea556d9cc8af6`. The existing record binding keeps its owner and grants.
A new workbook attribution outside dated company coverage requires payroll authority over the
employee and import permission for the workbook company.

The read-only staging query returned 1,127 migrations through 1795028007040.
Recheck both installation ledgers and competing reservations at release admission.

# Payroll Process company access — 20 November 2026

Reserve `7040_payroll_original_employer_row_security`, journal idx 10440, timestamp 1795028007040.
SQL SHA-256 `c74f60e1f0a25c721c6b4a1b03b73cc001acd33eed980e89060f9d745cf53115`. The function retains its owner, grant checks and
execute privileges. This migration allows its nested company hierarchy read
to use the existing row-level security policy.

# Payroll income-tax recalculation loading repair, 20 November 2026

Reserve `7011_payroll_tax_basis_picker_set`, journal index `10411`, timestamp
`1795028007011`. SQL SHA-256
`55dc3af4efef833fc6d1208557b48219d0e0c534144a868ec72450ce7ed48d08`.

This follows the Transaction View repair in 7010 and precedes the separate
7020 reservation. The picker resolves permissions per company and evaluates
effective payslips as a set. The original function owner, ACL, company scope,
visibility rules, ordering and pagination bounds are retained.

# Payroll Transaction View loading repair, 20 November 2026

Reserve `7010_payroll_history_point_read_plan`, journal index `10410`, timestamp
`1795028007010`. SQL SHA-256
`aab79f0fad212e57e740e38f1667c2b811889287a409fb2a95adc69676e4eebc`.

Production and staging source was `d6bfd00891e4db5d25d5f0027d0b14b0383ef6fd`.
The production ledger held 1,124 entries through `1795028007000`. The survey
found no competing tag, journal index or timestamp in 786 distinct tracked
journals, 523 tracked allocation documents and the readable registered
worktrees. Recheck target ledgers and competing reservations at admission.

The migration makes the existing point visibility predicate call the set-based
visibility function. Its SQL body and the existing predicate's body and owner
are checked before replacement. Existing migration files are immutable.

# Approved board candidates — 19 November 2026 (draft allocation)

| Candidate migration | Journal index | Timestamp | SQL SHA-256 |
| --- | ---: | ---: | --- |
| `6970_fixed_transaction_import_job` | 10370 | 1795028006970 | `92209b2a6ef6e821f6310a14980b63bc13921580e6e791223b9edd2f9200f2ed` |
| `6980_payroll_transaction_export` | 10380 | 1795028006980 | `517cc9deb9eb5d764d0ccc30d88b0bfdde80c8f8ff3d2deafc8c05583a751e88` |
| `6990_individual_import_template_version` | 10390 | 1795028006990 | `1272094b42c8c60031aa49a99290ed149011f57ae9aab97e58fac0222fc6411d` |
| `7000_movement_history_pay_evidence` | 10400 | 1795028007000 | `4156a103b335c9078dfc4840ffd1dd5db644a53f7c14d82e5fcd3c1f74abda2c` |

The source survey covered 8,573 local and cached origin refs, 778 distinct journals and 580 registered worktrees before the candidates were created. The largest timestamp was `1794998006701`. The read-only staging ledger had 924 migrations and a watermark of `1794841006104`.

These four unapplied migrations were renumbered after the preceding board release reserved 6960. A fresh survey of 8,628 refs, 785 distinct journal blobs, 522 allocation blobs and 598 worktrees found no collisions with these four slots. The preceding candidate has 1,120 entries through 1795028006960. Confirm the installed ordered ledger and current reservations before staging admission.

# Contract company scope and private digest retention — 18 November 2026 (registered, unapplied)

Reserve `6501_contract_company_scope_retention`, idx `5901`, when `1794988006501`.
The source-reviewed SQL body is registered with SHA-256 `3790725363457523357f24369be874a54440bb14d63c1ba1abeed30666a3bdfd`.
This grants no installation, acceptance or provider authority. It repairs the three actual company/tenant key gaps
on `app.contract_system_digest`, `public.contract_access_member` and `public.contract_shared_settings`,
and declares private digest retention through the existing scoped company-deletion owner.
A matching private digest `(tenant_id,company_id)` index supports the retained-company lookup.
Existing applied SQL, single-column foreign keys, object owners, ACLs, principals and tenant scope stay intact.
The exact old 144-entry tail vector remains `1fad77ff8ff4ac272b07146c3ed4805dadaf190e7ad7e1c7794cfa115f468e77`; the 145-entry vector is
`63c7c63e258e3a05b2e75b964e0a00b7858638c63a7a524beef60a73077a6277`. The 924-row baseline is unchanged; the journal now contains 1,069 entries.
Native source-derived tests include atomic named-constraint refusals, genuine scheduler/case/digest provenance,
full function identity/ACL preservation and 70-company/1,000-employment role/scope equivalence. Runtime checks
are still pending; no test result is inferred from source review.

A fresh source survey covered 4,834 local/origin ref commits, 772 distinct journals, 516 allocation
blobs and 529 registered worktrees (eight conflict-marked journals). It found no tag, idx, time,
exact filename, readable-worktree or allocation-document claim for this reservation. The maximum
foreign pending timestamp was `1794998006699`; foreign 6600–6699 claims are preserved and excluded.
This aggregate's existing coordinated serial order remains before those foreign candidates.

Fresh official read-only staging probes at 14:14:54–14:15:12 UTC verified unchanged accepted source
`f8c90ebcd3c0d4bd8310d9fb1cbab645b2ad108e`, build `MIdgSb_9kQdck-DwAgKj-`, healthy deployment
state with no stale build, the complete ordered 924-row baseline and maximum installed timestamp
`1794841006104`, below the proposed timestamp. The queue lease was free at epoch126. This is an
off-lease reservation, not release evidence; requery exact installed hashes/watermark and ownership
at admission. Any intervening higher installation requires stopping and explicit reallocation.

# Contract/Probation native Business Partner compatibility — 18 November 2026

Reserve `6442_contract_probation_business_partner_owner`, idx `5842`, when
`1794988006442`, SQL SHA-256 `056eb347fbd5aef43d86ff55b8968d1ab4144436c3ac5baa7e8d21efaaf37c99`.
The exact frozen source is `f6f7da9158e0082c6eb0a14a1b1520232de2c177`;
independent coordinator review found no material source issue. This source registration is not
runtime verification. Preserve all 139 original pending bodies and the three prior additive repairs.

The fresh post-fetch read-only survey covered 4,776 ref heads, 1,241 distinct journal/allocation
blobs and 471 worktree journals (eight conflict-marked). No actual tag/index/time/filename collision
was found. Allocation-document `5842_probation_shared_email_asset_proof` is the historical source
name already renamed to 6347/idx5747, not a competing idx5842 reservation. Actual accepted F8 has
924 ledger rows through `1794841006104`; its full ordered digests were reverified at handback.

The authorized serial release order is this combined 6300–6442 plus selected 6500 before foreign
6600/6610/6611/6620/6630/6640 candidates (maximum pending when1794998006640). Those foreign
claims are preserved and excluded. This does not grant a lease. Requery actual ordered installation
hashes and watermark at admission; any intervening higher installation requires explicit reallocation.

The new native owner starts empty, retains the prior tenant-wide group-admin/Lifecycle writer
predicate, immutable actor/reason/revision history and exact case-resolution semantics. No historical
routing/grants are restored; removed On/Off PBP controls remain removed. Six closed native functions,
two forced-RLS owner-only tables and two owner policies have a separate source-derived ACL intent.
The five existing consumer functions retain their identities and ACLs. Direct app-role permission,
70-company/1,000-employment equivalence, populated restricted-owner, compiler/build and rendered
journey checks remain mandatory. The full pending tail is now 144 entries; no installation has run.

# AI provider candidate display — 18 November 2026 (unapplied)

`codex/ai-provider-candidate-display-20261118` reserves
`6500_ai_provider_candidate_presentation_rls`, idx `5900`, when `1794988006500`.
A fresh main/alpha fetch and survey of 4,723 local/origin heads, 738 distinct
committed journals and 457 registered worktree journals found no tag/index/time
collision; the highest observed timestamp was `1794988006441`. Read-only live
checks found staging at 924 migrations / `1794841006104`, production at 883 /
`1793330005471`. Recheck claims and exact ledgers at integration/admission.

Adds only a SELECT policy for the existing current group-admin presentation proof
and current tenant, through the restricted table owner. No table grants, ciphertext
access, command authority, stored credentials or active provider changes.
SQL SHA-256 `ded682ab21306480e2ea982b7bcb48337983b50086569268f52e5045bc7beaea`.
No installation or activation authority is conferred by this reservation.

# Combined email constraint forward repair — 18 November 2026

Reserve `6441_contract_resignation_email_modules`, idx5841, when1794988006441,
SQL SHA-256 `6d9821ab2bfde4e13da07a8ad648b47f09e27805e993dd367b0badc36816d995` after the unchanged141-body combined allocation below.
The first frozen8af qualification44263612590 failed two real native Offboarding email cases:
original Contract6321 replaced the delivery CHECK and removed the `off` module introduced by
Resignation6303. The new body restores only the closed `probation,contract_staff,off` union,
pins the validated original expression, and preserves table owner/ACL/RLS/policies/triggers.
Queue, lease, recipient, subject and native target functions remain unchanged. No module other
than those three is admitted; no grants or role changes are introduced.

The fresh post-fetch survey covers4708ref commits/737journal blobs/450registered worktrees,
with no6441tag/5841idx/timestamp/filename/allocation-document claim; maximum known timestamp
was1794988006440. All139original bodies and both previous repair bodies remain byte-identical.
This is source registration, not a database application. The failed run remains failed;
new three-lane queue/claim/target, outsider/invalid-module, restricted-owner/populated upgrade
and affected compiler checks must pass. Revalidate the accepted Board ledger at handback.

---

# Combined staging session source allocation — 18 November 2026

The owner explicitly requested one combined staging release of STAGING, PRODUCTION,
RESIGNATION, CONTRACT MANAGEMENT / HR Automation, Audit system conventions screen by
screen, Redesign table layouts, and Identify the production error. This is an isolated
integrated release, with all member histories retained. It is not an ordinary migration-free
queue batch. Production installation and package publication are outside this instruction.

The release coordinator reserves **6300–6440**, idx **5700–5840**, when
**1794988006300–1794988006440** for the exact sequence below under the owner's recorded
approval of coordinated AI binding and migration ordering. The fresh read-only native staging
ledger captured at 2026-11-18T07:42:14.646Z contains 924 entries through
`6104_lifecycle_recipient_fanout` / `1794841006104`. Its expected vector digest is
`0e1f7143cbab0dbb283626cc4996322bafeddaf6f3364f36e32ed52e9af61f61`; actual digest is
`034f60e87d36df50d19535105548d51e355c4b7218c34427aa44b3481283107d`.
These distinct retained vectors include historical installation provenance; neither is relabeled.
Every one of the 139 original pending body hashes is absent from that actual ledger.

A fresh source survey covered 4,704 unique ref commits, all readable committed journals,
440 readable worktree journals and eight conflict-marked journals, plus registered migration
filenames and allocation documents. There were no observed 6300–6440 tag or 5700–5840 idx
claims. Foreign `6200_feedback_automation` / idx5600 / when1794974006200 remains reserved
and excluded. The new timestamps exceed the maximum observed foreign timestamp.

Preserve the frozen Board journal's first 924 entries and all applied SQL. All 139 original
pending SQL bodies remain byte-identical; only filenames, journal allocation and source/test
pins change. The two additive bodies are the exact independently reviewed directory bridge
and final authority/email repair retained under `docs/reviews/`. The bridge follows the seven
Resignation originals and precedes the Contract originals, which otherwise duplicate the
native directory CREATE. The final repair preserves original signatures/OIDs/ACLs while
composing Resignation and Contract guards. Audit follows these dependencies.

**Source allocation only.** Board still holds its recovery lease. Revalidate the actual accepted
source/build, complete ordered ledger and foreign claims at official handback before final
admission. Restricted-owner populated upgrade, native actor/ACL/refusal checks, exact source
binding, authenticated aggregate gate, worker package, arrival and changed journeys remain
required. No database was migrated and no staging lease was claimed by this allocation.

| Original source / repair | Forward tag | idx | when | Unchanged SQL SHA-256 |
| --- | --- | --- | --- | --- |
| `5881_resignation_journey` | `6300_resignation_journey` | 5700 | 1794988006300 | `130c0b99586bc316ac5203d27a65bfc0a565c4f608b8ab1ac336a8e8d41d1216` |
| `5882_resignation_configuration` | `6301_resignation_configuration` | 5701 | 1794988006301 | `6e064c336c441fbbf01017debe9e1a748957976d3d6b2b96470747d07d7dacb5` |
| `5883_resignation_postings` | `6302_resignation_postings` | 5702 | 1794988006302 | `5d26a0f446c3e72ed01861544af395690b08cdce47b9fc739f0b0d7d1b22a4f5` |
| `5884_resignation_email_delivery` | `6303_resignation_email_delivery` | 5703 | 1794988006303 | `52bf3fa8f4430d37fd4dabd2164f00764e73245b38ee6520d2816dca7e03459b` |
| `5885_resignation_letter_teams` | `6304_resignation_letter_teams` | 5704 | 1794988006304 | `b7769b4044d013cfb630d532d8cc5b7fd2c8635662cf05663a4dcf6746eae4f3` |
| `5886_resignation_letter_fields` | `6305_resignation_letter_fields` | 5705 | 1794988006305 | `4bc7b4108976fe43d7909b6c4f7b8fa20076ff9aef6e3b4be34d24c0110e6025` |
| `5887_resignation_case_communications` | `6306_resignation_case_communications` | 5706 | 1794988006306 | `3ddeecf73214d333678979e29d63a445b3841377e4e1f06d4f0a8d51aa001f65` |
| `docs/reviews/contract-resignation-directory-bridge.sql` | `6307_contract_resignation_directory_bridge` | 5707 | 1794988006307 | `3d9aee1476b60dac984bd763be78af4c6fd4fd9f2962ae19e61961e659d19150` |
| `5800_contract_shared_access` | `6308_contract_shared_access` | 5708 | 1794988006308 | `08671eb8f4654fb52af284d4202fc56f98befc38bca4bcab5b279cdb531dc756` |
| `5801_contract_shared_flows` | `6309_contract_shared_flows` | 5709 | 1794988006309 | `12ff6216ebe82fcc0456ade8cf6a6f40d4daaf101782aa94136927e2f4f54382` |
| `5802_contract_shared_builders` | `6310_contract_shared_builders` | 5710 | 1794988006310 | `c0fda7bf21a7d01dd214b7527736910eff7e0260962e1f67efda36ab2ffa97d0` |
| `5803_shared_document_templates` | `6311_shared_document_templates` | 5711 | 1794988006311 | `adce2251c00b32bb1913ef5c385f40782fdbb2c28274d3cc611c4305f77c0e12` |
| `5804_shared_email_rich_body` | `6312_shared_email_rich_body` | 5712 | 1794988006312 | `96dd54e4b9bd66c015296ec0874b32c6de2af9af7c40b6f5812eaa7d3e408754` |
| `5805_native_contract_counter_and_cutover` | `6313_native_contract_counter_and_cutover` | 5713 | 1794988006313 | `caf0bdc349aa0f84c0edfeaeddff55f15318d235ba100c450062e497b929a9ac` |
| `5806_contract_shared_projections` | `6314_contract_shared_projections` | 5714 | 1794988006314 | `02834a55469bd12ba44b5e6e299cda8f9374f4c22451b69958fac65e32344b25` |
| `5807_contract_shared_commands` | `6315_contract_shared_commands` | 5715 | 1794988006315 | `e8c5737b8b0757fd2e3ce5c84b572a0933770fac76c6774d799eabcee91699d2` |
| `5808_contract_shared_signing` | `6316_contract_shared_signing` | 5716 | 1794988006316 | `580fb0f986a84218b127dad7276954331eba90e1398b3b46a4ba4f2b47a68c9d` |
| `5809_contract_shared_decision_identity` | `6317_contract_shared_decision_identity` | 5717 | 1794988006317 | `5e83fffd290b7cdbceb5d01b17c1b64241228dd905ac4738a721f3798787772b` |
| `5810_contract_shared_execution_adapters` | `6318_contract_shared_execution_adapters` | 5718 | 1794988006318 | `f166257ff49068e15adda1a78a3070df1661fb65fd67e08e76d1b65643fd10f9` |
| `5811_contract_shared_worker_binding` | `6319_contract_shared_worker_binding` | 5719 | 1794988006319 | `06f410b065580e27f79add6d988e0b3aaacb81ef786416ed395417860885d1e4` |
| `5812_contract_shared_identity_context` | `6320_contract_shared_identity_context` | 5720 | 1794988006320 | `52297a99fc31f991954be72225bd15b1929de02fe0c798558498fb873f511345` |
| `5813_contract_shared_email_notifications` | `6321_contract_shared_email_notifications` | 5721 | 1794988006321 | `dffc41e7da79471a45e00cf2fc8914107ac94978e856d40b863eef510f0a58eb` |
| `5814_contract_shared_personnel_postings` | `6322_contract_shared_personnel_postings` | 5722 | 1794988006322 | `54a543202440caccc4e32f50eab39eecf76ae2497f2df850b6d6f8af02f793e3` |
| `5815_contract_posting_movement_authority` | `6323_contract_posting_movement_authority` | 5723 | 1794988006323 | `3d77156d9159d3c6a972a1bb6369daa057d72d5536f201c377a55ee1364449a8` |
| `5816_contract_posting_projections` | `6324_contract_posting_projections` | 5724 | 1794988006324 | `81a74ca3dbe2554756574c7684273a5ff7be69c615846482e794408459ed79da` |
| `5817_contract_posting_receipts_and_tasks` | `6325_contract_posting_receipts_and_tasks` | 5725 | 1794988006325 | `97f25f6436ae0dc36e62eaba6cc9432b5a71d4ad47774b70aa916c430f58c6a4` |
| `5818_contract_shared_tracker` | `6326_contract_shared_tracker` | 5726 | 1794988006326 | `b20ac0a47fb09b78bb02f71566726d0c3b09bb4f574d0e492c85cec4730a0daa` |
| `5819_contract_shared_period_open` | `6327_contract_shared_period_open` | 5727 | 1794988006327 | `ca6b1667583d3b8544f1a6d8b4eb3168140d67a9fc4c916b9fa98b03f2c49c3c` |
| `5820_contract_shared_case_workspace` | `6328_contract_shared_case_workspace` | 5728 | 1794988006328 | `d463af063a32e5abbba0485bac85c2eade319e1363d40df6ccb4c11c688e4eba` |
| `5821_contract_shared_assigned_work` | `6329_contract_shared_assigned_work` | 5729 | 1794988006329 | `8880d4a73eb8b577e06ba4aec4d139b1bd0c693b8997e900b4d7dc1946c07d30` |
| `5822_contract_shared_ending_handoff` | `6330_contract_shared_ending_handoff` | 5730 | 1794988006330 | `93453d2576f82d89f1007e0d558d55ca4cd4c8de7175059ccb8faca66390d6dc` |
| `5823_contract_shared_decline` | `6331_contract_shared_decline` | 5731 | 1794988006331 | `f8c314de620cdc82f282d35908b70677fabcd2c9ad81cd2753d5a27aa80adaef` |
| `5824_contract_shared_offboarding` | `6332_contract_shared_offboarding` | 5732 | 1794988006332 | `cbd497768b3ea5731c999dda3cf9ac3389fefd8612352186e4eb3620ca69617f` |
| `5825_contract_shared_email_document_lifecycle` | `6333_contract_shared_email_document_lifecycle` | 5733 | 1794988006333 | `0e53c15e1a2f4d8be4095f1fa4e3baebbde9007bb5b9ccc63f41b8b2baa78cc7` |
| `5826_automation_shared_assignment_groups` | `6334_automation_shared_assignment_groups` | 5734 | 1794988006334 | `4b112e626b80a509c6687fbfd3153bd56bd4ddfdda5cf1fb5c236f8bb9ff86f8` |
| `5827_shared_automation_email_assets` | `6335_shared_automation_email_assets` | 5735 | 1794988006335 | `35f2cf530e008e6c47bc48f36640cc3f328a072ee29f73bb6523c41295485d66` |
| `5828_automation_email_test_self` | `6336_automation_email_test_self` | 5736 | 1794988006336 | `2f14899f4fffb1c84cf20d6ba60b282b8f443a53471342611648583663a8afcc` |
| `5829_shared_automation_email_asset_delivery` | `6337_shared_automation_email_asset_delivery` | 5737 | 1794988006337 | `96c9f4fdbb02063c6335c1d7f83dd5273d94a33515159a883712f7b30a68c925` |
| `5830_contract_shared_tracker_choices` | `6338_contract_shared_tracker_choices` | 5738 | 1794988006338 | `ffe03a1ed05a62c27ec5fc554c50f0fc1cff854e2dc21ff2428c7db49a77a65a` |
| `5832_contract_shared_starting_setup` | `6339_contract_shared_starting_setup` | 5739 | 1794988006339 | `115b3dcb22d478e7e106a3bac40c8210ca925cf71bcfa726fea975090a42c2ee` |
| `5833_contract_shared_tracker_retained_cases` | `6340_contract_shared_tracker_retained_cases` | 5740 | 1794988006340 | `3d9992098d14c60bd6464b58b9a95a631238feb0bf09b0f4de019ac521934ca5` |
| `5835_contract_shared_review_wording` | `6341_contract_shared_review_wording` | 5741 | 1794988006341 | `557fbe13eab31a62eda92dce6e6bb33b0c82139ac3d1d547e4e5366bd41197aa` |
| `5836_contract_shared_ending_actions` | `6342_contract_shared_ending_actions` | 5742 | 1794988006342 | `26b4dd8d55fda25ea1f97f8e950243834555a4bc87a0110361a30d4d97c9cad9` |
| `5837_contract_shared_email_self_binding` | `6343_contract_shared_email_self_binding` | 5743 | 1794988006343 | `d00b83a2300a3e26a25b79150d084d61fa224b688a43ccc4475b4e854d74c6d4` |
| `5838_contract_shared_email_task_projection` | `6344_contract_shared_email_task_projection` | 5744 | 1794988006344 | `6796ee897abfa5c088b1f215afc5889cc6d1d2b3557d0f0deaac710fb23c4214` |
| `5840_shared_email_test_asset_source` | `6345_shared_email_test_asset_source` | 5745 | 1794988006345 | `18e936754a6784f14911a82ea9654c2f3d8d2e9278d1d45c6663ce9c4e81a883` |
| `5841_shared_email_case_file_pages` | `6346_shared_email_case_file_pages` | 5746 | 1794988006346 | `374d4ac7f8b47ebbd07bbf05374ad89b72cb4eab88e122d34e6a7f6301068c3a` |
| `5842_probation_shared_email_asset_proof` | `6347_probation_shared_email_asset_proof` | 5747 | 1794988006347 | `b0deeef4ccebf79b41f57c8f44753c67a8039b50eea5414541ab87f81050bb15` |
| `5844_shared_groups_preserve_members` | `6348_shared_groups_preserve_members` | 5748 | 1794988006348 | `3d5b0933efdee689848653da194bda914e93e7a94246c3b1345ad684e9e7ad9a` |
| `5845_shared_groups_member_identity` | `6349_shared_groups_member_identity` | 5749 | 1794988006349 | `970591319022c650ce991c1ff6be1ad6ed7718fd8e7679f0dd88b7cb92fc4873` |
| `5846_email_test_current_human` | `6350_email_test_current_human` | 5750 | 1794988006350 | `a3cd7270229682b341c50f05a7ef50fda655dcbc76d4deda66bc82b414318b0c` |
| `5847_email_test_authority_utf8` | `6351_email_test_authority_utf8` | 5751 | 1794988006351 | `3ba274eada4346d5cfea1ac8dbb154e2f01374dab24325e45c9fabdd176a8186` |
| `5848_contract_shared_virtual_period` | `6352_contract_shared_virtual_period` | 5752 | 1794988006352 | `d8686bc5d8eb4b862790f32b8a1e088aecf12d69f9a52a0ce0c077b7c2349018` |
| `5849_contract_shared_case_references` | `6353_contract_shared_case_references` | 5753 | 1794988006353 | `420746f8e5fc37017e9a87c125cbd457b67e4f99e35bad4ab058c5f66b450319` |
| `5896_contract_shared_directory_and_signer_caption` | `6354_contract_shared_directory_and_signer_caption` | 5754 | 1794988006354 | `b76119936a00827c77ec3de038bf3fa3bb61d439559257b4795b7e83e885a0cf` |
| `5897_contract_shared_period_history` | `6355_contract_shared_period_history` | 5755 | 1794988006355 | `df2f4fd1dea25a1461fcb9e83bcdc21fc5d5658e6b9cb9618fb0f4f0807bbecc` |
| `5898_contract_shared_work_page` | `6356_contract_shared_work_page` | 5756 | 1794988006356 | `f18a09d0a09539f502171b5d8e201298c75e627869c613f5cc90c9c0b71c0dca` |
| `5899_contract_shared_legacy_inbox_cutover` | `6357_contract_shared_legacy_inbox_cutover` | 5757 | 1794988006357 | `7e03b54bd2375278e32aef835d2e88bf6fb017145bb3bf488ebffdd0a6dcc32e` |
| `5900_contract_shared_manual_workflows` | `6358_contract_shared_manual_workflows` | 5758 | 1794988006358 | `4d3e71335e2cfa3864b7b0980cf7fe2d174608717adb1cd8944d2d089575e9c2` |
| `5901_contract_shared_release_evidence` | `6359_contract_shared_release_evidence` | 5759 | 1794988006359 | `8fc880c2d4d671a3b92190a5a933814db0dbce7b725244872466acfa00089111` |
| `5904_contract_shared_native_intake_guard` | `6360_contract_shared_native_intake_guard` | 5760 | 1794988006360 | `2e3725db72f7f2a080a2a6d0db9fcd748e800ab2700e65616681c951732419c8` |
| `5905_contract_shared_body_identity` | `6361_contract_shared_body_identity` | 5761 | 1794988006361 | `12d630f93077d139a26a52c4a227d49edb2879e0d382f3abff8a89aacc468314` |
| `5910_contract_shared_work_page_null_guards` | `6362_contract_shared_work_page_null_guards` | 5762 | 1794988006362 | `51ecf59479ae4516b699ef3020b08bd1ea4aa6eaf9d4b7ac67ff80c1120a547d` |
| `5911_contract_posting_canonical_assignment_receipt` | `6363_contract_posting_canonical_assignment_receipt` | 5763 | 1794988006363 | `86d530dec94eb6cce45039e05adfba1a3b671764e5b8e687f1e5a64747f0b977` |
| `5912_contract_posting_source_projection` | `6364_contract_posting_source_projection` | 5764 | 1794988006364 | `c4b3003dfd78efecdf4e1f9674769dcb8aee9701593bc327cdba24cdb28e746e` |
| `5913_contract_posting_native_completion` | `6365_contract_posting_native_completion` | 5765 | 1794988006365 | `b267d52c086b6dabda037ada30eb5902144a236f873916cd82829dc9e7036e26` |
| `5915_contract_posting_durable_job_readiness` | `6366_contract_posting_durable_job_readiness` | 5766 | 1794988006366 | `d6d2471e14534c8b8e68aa0fba0d0d4e3a2341db2f027cd88320884787359171` |
| `5916_contract_ordinary_signing_company_gate` | `6367_contract_ordinary_signing_company_gate` | 5767 | 1794988006367 | `cd7f5ad4d52dede9a0210796a92c10ed9721fa8ba7fcd37e68e8ea1519db13f0` |
| `5917_contract_work_exact_document_join` | `6368_contract_work_exact_document_join` | 5768 | 1794988006368 | `d8b115ca57db54c5c7b87ee92dae948af13b557a1e385f073d9695d0413a7855` |
| `5918_contract_tracker_scheduled_period` | `6369_contract_tracker_scheduled_period` | 5769 | 1794988006369 | `28fa547dc48d49d488328cd6fb71229ab4368596b15d5702cc5c6f221a266d46` |
| `5919_contract_work_case_source_anchor` | `6370_contract_work_case_source_anchor` | 5770 | 1794988006370 | `14e0235cbff2a0cd6fe97acf26a47b32b46899a485efe6c7a440ef9a1df75a6b` |
| `5920_contract_case_progress_explanations` | `6371_contract_case_progress_explanations` | 5771 | 1794988006371 | `6fb83e2629a5fc599e51f253d3cbae894f0273fc6cbfd0955c798d8f05ddcac8` |
| `5921_contract_case_fallback_receipts` | `6372_contract_case_fallback_receipts` | 5772 | 1794988006372 | `5a4a0c1c3d3aa5694ae47a8c7f31ed6e7d9eb2022316f1ff4c80886c3e152b5a` |
| `5922_contract_email_assigned_work` | `6373_contract_email_assigned_work` | 5773 | 1794988006373 | `6a6ef5108fa9473f70dcb2e539447d945a1432b45d9512f705196cdc0c782d1a` |
| `5923_contract_letter_purpose_guidance` | `6374_contract_letter_purpose_guidance` | 5774 | 1794988006374 | `d33fdacdaec8347bbd30d9cd27cfba9b7bbb289650440815f7bf8658a3ff1595` |
| `5925_contract_template_lifecycle` | `6375_contract_template_lifecycle` | 5775 | 1794988006375 | `57bd8be55c0c646ac8b541b1e5e2b796e82072cc9c0564b7d31af2c08630dfe0` |
| `5926_contract_template_draft_publication` | `6376_contract_template_draft_publication` | 5776 | 1794988006376 | `5add71cdc647ff5ee6200ed435a2d75429c5e86b5158a3cadb70761349e2398f` |
| `5927_contract_routing_check_names` | `6377_contract_routing_check_names` | 5777 | 1794988006377 | `1e73ccf6a9d4d28aa1c206211dc9d53d92068c5b0c18756f86c63d6861055fa3` |
| `5930_contract_tracker_attention_summary` | `6378_contract_tracker_attention_summary` | 5778 | 1794988006378 | `9446565465c8c8f1ec25cbef7f93df6672a03437a7b123b0237f7356e8cfa4a1` |
| `5931_contract_starting_setup_completion` | `6379_contract_starting_setup_completion` | 5779 | 1794988006379 | `05ffef386dcc1c2f7612c700ce2d3be58185525f730659f4f507fbc29a78ce80` |
| `5932_contract_native_system_kernel` | `6380_contract_native_system_kernel` | 5780 | 1794988006380 | `28983d2af360ba36f4587506df918cc471b338ea0f520db990b2a8e8641c6753` |
| `5933_contract_system_period_events` | `6381_contract_system_period_events` | 5781 | 1794988006381 | `df371a0e3532dc25c4f4f69b3e8f5ea96388382abfae891d73d187de550d1921` |
| `5934_contract_system_mail_digest` | `6382_contract_system_mail_digest` | 5782 | 1794988006382 | `f0352956ff1a038a3fda77ee27c596e9047af5f480815e478f0b31fff2741be8` |
| `5935_contract_system_provenance_rechecks` | `6383_contract_system_provenance_rechecks` | 5783 | 1794988006383 | `2e0c3fc8e1e1952db417de76c3e1a61243155b94d940f7f389ec2ec748f8d2aa` |
| `5936_contract_accept_no_matching_workflow` | `6384_contract_accept_no_matching_workflow` | 5784 | 1794988006384 | `f21e2a3ee02e2f17673dce57f3320e614236c17e8efc31e32284ecdf6d007767` |
| `5937_contract_digest_queue_capability` | `6385_contract_digest_queue_capability` | 5785 | 1794988006385 | `b352d4968c10b3ecb8595a6a0f9828ce242e162c4a5f8566b02126aa174787ef` |
| `5938_contract_system_private_row_security` | `6386_contract_system_private_row_security` | 5786 | 1794988006386 | `fd4816c1a9660558a966755e4b2dfd9bd5f72780bf4d546a3c900fdbf896b3b2` |
| `5940_contract_form_response_owner` | `6387_contract_form_response_owner` | 5787 | 1794988006387 | `dd0d8981476f558821116f5ced16586994934c0aad1f709dbca2294f4470065f` |
| `5941_country_owned_document_sources` | `6388_country_owned_document_sources` | 5788 | 1794988006388 | `e15604398e043678562179c08a53c8a534164b121fb1b2c89fce6e2a80bcfe00` |
| `5942_contract_form_response_actions` | `6389_contract_form_response_actions` | 5789 | 1794988006389 | `e66c1c391bd35cb673e6e5fbaa40af3d9238a5a2e367530c17f56e6d215f1ca8` |
| `5943_contract_email_document_readiness` | `6390_contract_email_document_readiness` | 5790 | 1794988006390 | `56510e47526ce0ab815044d283ff31ed1af1f8631af10f306a0c720bd2f2047b` |
| `5944_contract_letterhead_fallback_evidence` | `6391_contract_letterhead_fallback_evidence` | 5791 | 1794988006391 | `2f041a122bb5090369d27e59559c5f0d6342d90917a900cc3300837558c9888a` |
| `5945_contract_retrospective_ending_legacy_owner` | `6392_contract_retrospective_ending_legacy_owner` | 5792 | 1794988006392 | `d34c7ba568e69bab197b1cdbe3112d24386b5e26eed5775d21566dbeedc6e681` |
| `5946_contract_snapshot_native_binding` | `6393_contract_snapshot_native_binding` | 5793 | 1794988006393 | `aa5900c654a63ad8607084c7245f7cc4d2536ff4ec00402190fa5c88430ed708` |
| `5947_contract_email_document_identity` | `6394_contract_email_document_identity` | 5794 | 1794988006394 | `595f8d9c1078dffb16a2aff0524420c10f702b9f4fd02e885f07a60a3e56b435` |
| `5948_contract_form_current_proof` | `6395_contract_form_current_proof` | 5795 | 1794988006395 | `44643617420c889b1f18743b99e3432a800020e8fc70db0b414b1599464532b1` |
| `5949_contract_published_form_email_source` | `6396_contract_published_form_email_source` | 5796 | 1794988006396 | `d658a65e037260f1864ede14b7c048ee93f7250b888524d593e89bd9346ab0d6` |
| `5955_shared_email_materialization_start` | `6397_shared_email_materialization_start` | 5797 | 1794988006397 | `156a7948da7836d8e9e9bbfe9aff3063be26586c726b142d5f3836ce390ddc7b` |
| `5957_shared_email_explicit_tenant_start` | `6398_shared_email_explicit_tenant_start` | 5798 | 1794988006398 | `9a03a79f90973cb51eb7e7b02e0d5dcf3ea91f38afa7063c4c67ff3a053fb30c` |
| `5960_contract_email_prerequisite_recovery` | `6399_contract_email_prerequisite_recovery` | 5799 | 1794988006399 | `f6c20bbdc4e28a5cb31036ac376e7587bd7b77ca7952d397a1bc7f04f57a4f36` |
| `5961_contract_manual_attention_reconciliation` | `6400_contract_manual_attention_reconciliation` | 5800 | 1794988006400 | `567a501c1dec9dedfd69132626f645e5a0fe489ec09998c981972f22e0bd0975` |
| `5962_contract_email_required_files` | `6401_contract_email_required_files` | 5801 | 1794988006401 | `a429585538814d9751a6a7a86fe23c433682a54d773c612ece427217c1093b25` |
| `5964_shared_email_guard_preservation` | `6402_shared_email_guard_preservation` | 5802 | 1794988006402 | `3d7f565347886acfe1ebeff78f1206a1d2bc61387de4e873bf7d86d05bf0cdfa` |
| `5966_contract_canonical_form_readiness` | `6403_contract_canonical_form_readiness` | 5803 | 1794988006403 | `199588e0599c3478027e43f59c40a7606671bb30fe8245fff60652f6551c039f` |
| `5967_contract_intake_paged_read` | `6404_contract_intake_paged_read` | 5804 | 1794988006404 | `d69268f3cc938840b6984cfdb60315e9d670ff76338ddeb8e30c31428730eb17` |
| `5968_contract_email_recovery_guard_identity` | `6405_contract_email_recovery_guard_identity` | 5805 | 1794988006405 | `fad87425ec2e8719eaf3f4ffcd92a586ff14dbc82c3e338bc73f0d134baf5c4e` |
| `5969_contract_email_recovery_callback_identity` | `6406_contract_email_recovery_callback_identity` | 5806 | 1794988006406 | `4d7e95c4d9a6e01e4e1867c9d2c99a2e080abc3108ccb539750d9266cf025534` |
| `5970_contract_live_form_source_owner` | `6407_contract_live_form_source_owner` | 5807 | 1794988006407 | `b42fc02e1df81cae00d8c73e8fcef98d0814d3d4f3ca3abece3fc9d38a3373bd` |
| `5971_contract_email_prerequisite_state_binding` | `6408_contract_email_prerequisite_state_binding` | 5808 | 1794988006408 | `727905457b70345256b57e0322bbc55a0426a61f1c3b347d6140da0d579eca7f` |
| `5972_contract_unsigned_email_form_sources` | `6409_contract_unsigned_email_form_sources` | 5809 | 1794988006409 | `023348f52876533cb0e773211b08e271959368d898a3b7edf572d62c8924794c` |
| `5973_contract_original_email_readiness_recheck` | `6410_contract_original_email_readiness_recheck` | 5810 | 1794988006410 | `17ac1a87cb677263918a7dbaa5b08e14573d2bdbd62530a0692851c3f4967fb1` |
| `5974_contract_form_native_field_parity` | `6411_contract_form_native_field_parity` | 5811 | 1794988006411 | `695077fddbcb4163712b8c49fb6d34eeddba1cb194394c5b43c220471b485d24` |
| `5975_contract_setup_ending_email_readiness` | `6412_contract_setup_ending_email_readiness` | 5812 | 1794988006412 | `6e5c07eaff52a882a8c6342d0ceb8a9e58be6c74042b05533fdc95dc609cd804` |
| `5976_contract_setup_preserved_definition_review` | `6413_contract_setup_preserved_definition_review` | 5813 | 1794988006413 | `e0e1e6ba6d0ebba90b9b78f7a789a5d67c7f4d84f9a80dbdeaf3767a20f08e66` |
| `5977_contract_email_current_set_source` | `6414_contract_email_current_set_source` | 5814 | 1794988006414 | `1d743062638fa9184c8afba5fbd3d9a4992fb1026ca2a3b5de2d3feebe2a2ae8` |
| `5978_contract_email_work_archived_company` | `6415_contract_email_work_archived_company` | 5815 | 1794988006415 | `6e0c37f61c66feb80f95a312a23d4f3910a2d7c91f79a0047acaebcdb6914523` |
| `5979_contract_email_current_explicit_tenant` | `6416_contract_email_current_explicit_tenant` | 5816 | 1794988006416 | `5203f577fa7642f3fb140f30ffbccf45673a49382dc7b2f781963e96fa0770f5` |
| `5989_contract_email_actual_upload_signal_identity` | `6417_contract_email_actual_upload_signal_identity` | 5817 | 1794988006417 | `ee2455c7f875d16ea99eec561e98e3b79456d1e1dfcb9acf1a3fda755d2e4076` |
| `5990_contract_shared_mail_native_compatibility` | `6418_contract_shared_mail_native_compatibility` | 5818 | 1794988006418 | `392408cf03500a1ad8dd2d574ce36c6e09a08996aaaabb2eb82d0f6ff1f4f1e3` |
| `5991_contract_configuration_directory` | `6419_contract_configuration_directory` | 5819 | 1794988006419 | `974118bc835a2ac0508bbe4156436c1f4a462268f828a572c6a1449a7bdaf72c` |
| `6000_contract_historical_email_recovery` | `6420_contract_historical_email_recovery` | 5820 | 1794988006420 | `cbfb44f6df287476b7e42c93c69f2276f701808ce9cc429adcaa425db8fb09f2` |
| `6001_contract_posting_protected_job_foundation` | `6421_contract_posting_protected_job_foundation` | 5821 | 1794988006421 | `11855741c65e76f5025dc6ecf5f398ec11ca32da465da8017483ad2d71e25bfd` |
| `6002_contract_posting_recorded_replay_frames` | `6422_contract_posting_recorded_replay_frames` | 5822 | 1794988006422 | `1d31a6d7c8ff3b1c60866eacaf20100ae9d228a6318c0e3b1d8ee1e221c5485f` |
| `6003_contract_posting_prepared_target_source` | `6423_contract_posting_prepared_target_source` | 5823 | 1794988006423 | `745bff94b485f6eab07068fa37c8af84730761fe474d112a8f3e2879e9ce3e92` |
| `6004_contract_posting_bound_target_completion` | `6424_contract_posting_bound_target_completion` | 5824 | 1794988006424 | `bfcc647be0dc06ac1658b52abdb26dc87a7cac5ac2bec4e8e229aee0820286fe` |
| `6005_contract_posting_finish_and_commit_guard` | `6425_contract_posting_finish_and_commit_guard` | 5825 | 1794988006425 | `836bb4381d471e5744e8477574a99b221adcddd066e8cc571b908ceb5bc2be5e` |
| `6006_contract_posting_first_producer_readiness` | `6426_contract_posting_first_producer_readiness` | 5826 | 1794988006426 | `d9b5e3625c2d569a099805c369eb721d0c0ef1a04a79a4aac8ef3e53055a2295` |
| `6007_contract_posting_admission_and_status_ports` | `6427_contract_posting_admission_and_status_ports` | 5827 | 1794988006427 | `f94fd9292674b0084aa5331eeb5b5be45d6417c47ff707df520937b7c9aac57b` |
| `6008_contract_posting_application_metadata` | `6428_contract_posting_application_metadata` | 5828 | 1794988006428 | `9477f8b0f029ba475830d8174353b77e47ced60d0b7393a8d11d8df82092f422` |
| `6009_contract_posting_reconciliation_and_authority` | `6429_contract_posting_reconciliation_and_authority` | 5829 | 1794988006429 | `d0ce6a32a101e8da9f87dc85da2a64158b720505cc36504a090cb9faf340b472` |
| `6010_contract_email_document_hr_notices` | `6430_contract_email_document_hr_notices` | 5830 | 1794988006430 | `71afc04f48fda2449becba50bd156b698a0f5ce5d2f0f4765c4211904d9389c4` |
| `6011_contract_posting_org_snapshot_owner` | `6431_contract_posting_org_snapshot_owner` | 5831 | 1794988006431 | `ba157898e5a35bfa08931aba91362ac43d985ef6e4c2293cd2cf9f49eeefabc2` |
| `6012_contract_shared_navigation_access` | `6432_contract_shared_navigation_access` | 5832 | 1794988006432 | `8da44c0a2a09dd09681ce5b839f3ed1b4c46f218e1ad76ef432d9fa6c98aa146` |
| `6013_contract_email_form_binding_order` | `6433_contract_email_form_binding_order` | 5833 | 1794988006433 | `a693631009b659dcabc5654eb205e65df9a05585fed617362488303a9df4d364` |
| `6014_contract_empty_opening_technical_finish` | `6434_contract_empty_opening_technical_finish` | 5834 | 1794988006434 | `4c121b4f3d8e35a1573aba4cb1a858492f6a035ec2b0981f31502e816841091d` |
| `6015_automation_offboarding_configuration_compatibility` | `6435_automation_offboarding_configuration_compatibility` | 5835 | 1794988006435 | `e0c866f621440434fd45ba1c847b28c8defdf0d7cca57420295d36c1b18282c5` |
| `6016_contract_setup_fingerprint_setwise` | `6436_contract_setup_fingerprint_setwise` | 5836 | 1794988006436 | `0b51b7a40c7f76e2d23ca8f9d0c29be655e01fe52763f4b7c2c57dc0eded8dca` |
| `6017_contract_completed_email_child_context` | `6437_contract_completed_email_child_context` | 5837 | 1794988006437 | `5248b84495325150a4fd07ba578b6398da937290cbc755e18fdd8cff3a380452` |
| `6018_contract_setup_membership_fold` | `6438_contract_setup_membership_fold` | 5838 | 1794988006438 | `c62d082c718aa7944883ef5beba674bdfe52c3c130673e764f231df8af2f2d65` |
| `docs/reviews/contract-resignation-shared-compatibility.sql` | `6439_contract_resignation_shared_compatibility` | 5839 | 1794988006439 | `be68596bde8fb8e26b0db3973e9f04100212b6c9694d27b03624404684ab76c8` |
| `5787_own_leave_shared_access` | `6440_own_leave_shared_access` | 5840 | 1794988006440 | `843ded0c0542c47360989ef70f54dd6eed10c1d9aa5abe7cfa3b191e6e5d1f0c` |

---

## Remaining approved board source reservations — 18 November 2026

The coordinator reserves these append-only source blocks for the remaining approved items. A fresh survey read 482 working-tree journals; the only claim in these ranges was this session's assigned RVK owner at 6670–6671. The inspected staging ledger is below these ranges. Re-survey committed peers and the actual installation before release admission; these are source reservations, not installation authority.

| Owner / item | Tags | Journal indices | Timestamps |
| --- | --- | --- | --- |
| Imported PCB history, 3c93ac46 | 6660–6669 | 10060–10069 | 1794998006660–1794998006669 |
| Offboarding requisition, b472a445 | 6670–6679 | 10070–10079 | 1794998006670–1794998006679 |
| Missing Personnel completion, fb99243c | 6680–6689 | 10080–10089 | 1794998006680–1794998006689 |

The communications layout (88328f42) and email-image save acknowledgement (692520d1) require no migration at current design. Preserve prior allocation records and applied SQL bytes. Each used entry requires exact SQL hash, grants/RLS review and restricted-owner populated upgrade evidence.

## Probation queue and employment rollback — 18 November 2026

The reserved source slot 6601 uses idx 10001 / when 1794998006601. It excludes only the automatic
reconciliation intent from the existing rehire/import-void activity scanners, preserving their
permissions, all business-activity blockers, queue FK/RLS and applied SQL. The hosted rehire
regression at c777d4475 showed an untouched new employment was blocked by this technical queue.
This is uninstalled source and grants no deployment authority.

# Approved board build — 18 November 2026 (source reservations only)

Coordinator `codex/approved-board-build-20261118` reserves the following disjoint blocks.
Each numbered tag uses the stated index and timestamp, with a descriptive suffix chosen by its owner.

| Tags | idx | when | Owner |
| --- | --- | --- | --- |
| 6600–6609 | 10000–10009 | 1794998006600–1794998006609 | Probation reconciliation |
| 6610–6619 | 10010–10019 | 1794998006610–1794998006619 | Probation email builder |
| 6620–6629 | 10020–10029 | 1794998006620–1794998006629 | Probation letters and signing |
| 6630–6639 | 10030–10039 | 1794998006630–1794998006639 | My tasks document projection |
| 6640–6649 | 10040–10049 | 1794998006640–1794998006649 | Personnel manager email recipients |
| 6650–6659 | 10050–10059 | 1794998006650–1794998006659 | Pay formula business-code sources |

Fresh main/alpha refs were fetched before choosing main `5f29160ef`. A read of every
readable Git-registered worktree journal found no tag in 6600–6659 and no index in
10000–10059. The highest observed competing timestamp was 1794988006500 and index
9934. Staging independently reported source `f8c90ebcd3c0d4bd8310d9fb1cbab645b2ad108e`,
build `MIdgSb_9kQdck-DwAgKj-`, and 924 applied migrations through 1794841006104.
Production and all committed peer journals still require a fresh ordered-ledger and
claim survey at integration/admission. These are source reservations for isolated
builds, not approval to install, alter applied SQL or bypass release evidence.
# Formula business codes — 18 November 2026 (unapplied candidate)

Coordinator reserves `6650_pay_formula_business_code_registration`, idx `10050`, when `1794998006650` in the 6650–6659 block for approved board item 8fe17e53. It adds only the reviewed metadata-registration keys to the existing owner-owned function; no formula, payroll or employee rows are converted. Preserve existing applied SQL bytes. Target ledger/peer claims must be refreshed before admission; this reservation grants no installation authority.

# Approved board items — 17 November 2026 (source reservations; installation held)

Coordinator `codex/approved-board-controller-20261117` reserves:

| Tag | idx | when | Owner |
| --- | --- | --- | --- |
| `6100_rewards_review_plans` | 5500 | 1794841006100 | Review Plans backend |
| `6101_reward_person_history` | 5501 | 1794841006101 | Rewards person history |
| `6102_lifecycle_recipient_directory` | 5502 | 1794841006102 | Bounded authenticated recipient directory |
| `6103_lifecycle_pbp_removal` | 5503 | 1794841006103 | PBP removal |
| `6104_lifecycle_recipient_fanout` | 5504 | 1794841006104 | Full group delivery; eight choices does not limit expanded members |

Fresh origin fetch and read-only survey covered 4,583 distinct local/origin ref heads,
721 distinct committed journals and 380 readable registered worktree journals. The
highest observed competing timestamp was 1794841006029. Existing historical high
numbered files remain reserved; these five tags, indexes and timestamps have no
observed collision. Staging independently reported source `fc092e1adbe5f8f1cbfe730a17d1317f08625a7c`,
build `DZ2pCq8fJrQO8QOlmFL-K`, and 919 applied rows through 1793330005577.
Production was subsequently reached after the owner connected the VPN. Its installed
manifest identifies `prod-2026-11-17.1`, source `9bdfb45969c4bff81a9b9830b52403a95e82bdc6`,
build `E5aGh2w5q52mdv9ieVWAY`; its ledger has 883 rows through 1793330005471.
These are source allocations only: refresh exact ordered target ledgers and competing
claims before integration/admission. Preserve the canonical journal prefix and applied SQL
bytes. The production PBP report was independently checked with unrestricted row visibility
and attached to the approved board plan without changing its revision. Demo Group has
no remaining PBP recipients. The owner explicitly allowed the fictional staging tenant
to retain its five legacy uses, knowing those emails will be held; that exception
satisfies the remaining Stage 2 prerequisite without rewriting those saved recipients. No installation, acceptance or deployment authority is granted.
# Approved Board release precedes Resignation — 17 November 2026

The owner now directs the approved Board-items session to release first. Its five
unapplied migrations are 6100–6104, idx 5500–5504, with `when`
1794841006100–1794841006104. None was installed when this priority was confirmed.
After their accepted handback, Resignation must integrate that actual source and
ordered ledger, obtain a fresh seven-slot forward allocation and update filenames,
journal identities and upgrade pins together. The still-unapplied 5881–5887 positions
below will lie below that future watermark and are not an installation-ready suffix.
Preserve all seven current SQL bytes, including the first four original identities;
no lower-gap or prematurely assumed watermark is permitted. Foreign claims must be
surveyed again. No lease, shared-ref advancement or installation is authorized before
the Board handback and Resignation's completed verification.

The reservation and accepted-hotfix observations below retain their original context.

# Resignation forward reservation — 17 November 2026 (unapplied)

The coordinator confirmed **5881–5887**, idx **5281–5287**, `when`
**1793330005581–1793330005587**, for the seven unapplied Resignation migrations.
This supersedes only Resignation's old 5783–5786 and 5788–5790 positions.
The latest human queue direction puts the staging-investigation hotfix first, then Resignation when verified, and Audit last;
Audit's still-unapplied 5880 timestamp must be reconciled before its later installation.
This reservation does not claim a lease, install SQL, advance main/alpha or grant production authority.

Latest source composition: the staging-investigation hotfix was handed back as accepted
at `12098e9c56c95bf2d9441ad74e81ae04f2d2980a`, build `gC3FFxt6m-WhRuTTJNCm9`,
and freshly fetched main/alpha agree at that source. Its source delta contains no migration
change. Resignation integrates it through a normal merge; current target ledger, queue vacancy
and foreign claims still require independent admission checks. No lease or installation is
claimed by this source composition.

At reservation creation, freshly fetched main and alpha both resolved to Recruitment source
`fc092e1adbe5f8f1cbfe730a17d1317f08625a7c`. The coordinator's read-only ordered-ledger
receipt checked at `2026-11-17T08:26:24.159Z` records 919 rows and maximum
`1793330005577`; receipt SHA-256
`f97f7433ef332be9e6d0d453f7aa94ef94c40d2d0f2f41c881791a5b0f5ca557`.
The reported original-version exceptions remain part of canonical applied identity.
Signed-in Recruitment screens were not independently verified in that handback; no such claim is made here.
Recheck the actual ordered native prefix and fresh foreign claims at admission.

Dependency order and current unapplied SQL byte identities (the initial reservation used source `9d8a9a760`):

| Unapplied old tag | Reserved final tag | idx | when | Byte status | Current SQL SHA-256 |
| --- | --- | --- | --- | --- | --- |
| `5783_resignation_journey` | `5881_resignation_journey` | 5281 | 1793330005581 | preserve original bytes | `130c0b99586bc316ac5203d27a65bfc0a565c4f608b8ab1ac336a8e8d41d1216` |
| `5784_resignation_configuration` | `5882_resignation_configuration` | 5282 | 1793330005582 | preserve original bytes | `6e064c336c441fbbf01017debe9e1a748957976d3d6b2b96470747d07d7dacb5` |
| `5785_resignation_postings` | `5883_resignation_postings` | 5283 | 1793330005583 | preserve original bytes | `5d26a0f446c3e72ed01861544af395690b08cdce47b9fc739f0b0d7d1b22a4f5` |
| `5786_resignation_email_delivery` | `5884_resignation_email_delivery` | 5284 | 1793330005584 | preserve original bytes | `52bf3fa8f4430d37fd4dabd2164f00764e73245b38ee6520d2816dca7e03459b` |
| `5788_resignation_letter_teams` | `5885_resignation_letter_teams` | 5285 | 1793330005585 | reviewed draft; final freeze pending | `b7769b4044d013cfb630d532d8cc5b7fd2c8635662cf05663a4dcf6746eae4f3` |
| `5789_resignation_letter_fields` | `5886_resignation_letter_fields` | 5286 | 1793330005586 | reviewed draft; final freeze pending | `4bc7b4108976fe43d7909b6c4f7b8fa20076ff9aef6e3b4be34d24c0110e6025` |
| `5790_resignation_case_communications` | `5887_resignation_case_communications` | 5287 | 1793330005587 | reviewed draft; final freeze pending | `3ddeecf73214d333678979e29d63a445b3841377e4e1f06d4f0a8d51aa001f65` |

The still-unapplied 5886/5887 drafts were corrected after the f766 actual browser run
found a native returned-owner admission mismatch. Their current hashes above include
the reviewed exact content-round locking rule for recalled owner blocks and held-email drafts.
No new slot, function identity or ACL is added; the accepted prefix and first four original
Resignation SQL byte identities remain unchanged. Hosted verification of these corrections
is required before final admission. Earlier draft hashes remain in Git history.

The first four SQL files retain their original bytes, including historical header comments.
The last three remain reviewed drafts until their final freeze; this record is not a claim that
their pending source has been installed. Preserve every applied SQL byte and the accepted prefix.
Journal entries, filenames and upgrade pins are composed together on the final integration candidate
after the earlier frozen verification runs finished. All seven SQL byte hashes above remain unchanged.
Hosted verification of the composed candidate and fresh admission checks remain required.

Preserve foreign Contract reservations, including 5990–5991 and 6000–6029
(idx 5400–5429 / when 1794841006000–1794841006029 for the latter). Contract remains held.
No peer range is taken here, and fresh claim verification remains mandatory.

## Historical Resignation allocations (superseded above)

# Resignation handoff-audit correction reservation — 17 November 2026 (unapplied)

The release coordinator confirmed, after a fresh registered-worktree journal and allocation-document survey,
that Resignation reserves **5788–5790**, journal idx **5188–5190**, with `when` values
**1793330005488–1793330005490**. These slots cover the additional native team-letter guards,
authorized document fields/configured workflow details, and per-case communications corrections found
in the renewed handoff audit. SQL drafts receive final tags only at their reviewed checkpoint; a reservation
is not an applied migration or a verification result. Root owns journal entries and upgrade pins.

Preserve the SQL bytes of 5783–5786 and foreign Audit 5787. Movement owns 5772–5782 and releases first;
Resignation must integrate Movement's actual accepted source and recheck the ordered installed ledger
before final release evidence and admission. No main/alpha advancement is authorized during Movement's
frozen gate. This supersedes any older conditional suggestion that Resignation might release first.

Foreign reservations: Recruitment **5850–5877**, idx5250–5277, `when`1793330005550–1793330005577;
Contract **5800–5849,5890–5909 and5920–5959**, including5900–5909/idx5300–5309/
`when`1794841005900–1794841005909 and the later confirmed5920–5959/idx5320–5359/
`when`1794841005920–1794841005959. Preserve these ranges. Recruitment's lower timestamps must be
reconciled before any higher-timestamp Contract installation; tag order alone does not establish ordering.
Contract also reserves **5960–5969**, idx5360–5369, `when`1794841005960–1794841005969,
after a later coordinator-confirmed 288-worktree survey. Preserve this block as well.
Refresh remote claims and both target installation watermarks at admission. No lease or release readiness
is claimed, and no production installation or package publication is authorized by this reservation.

# Resignation final source allocation — 17 November 2026 (unapplied)

The cross-session release coordinator reserves `5783_resignation_journey` (idx 5183 / when 1793330005483),
`5784_resignation_configuration` (idx 5184 / when 1793330005484), `5785_resignation_postings` (idx 5185 / when 1793330005485),
and `5786_resignation_email_delivery` (idx 5186 / when 1793330005486) for `codex/resignation-journey-20261116`.
These replace the unapplied draft tags 9991, 9992, 9993 and 9995 respectively. All four SQL byte hashes are unchanged;
draft identifiers in SQL header comments remain historical. Journal, upgrade pins and source references use the final tags.

Applied `5771_assistant_legacy_index_shared_access` is preserved verbatim. Movement owns 5772–5782; none is taken
or silently considered applied here. If Resignation is released first, the coordinator requires Movement to reallocate
its still-unapplied block above the actual installed watermark before its later release. Both installed ordered ledgers,
remote refs and peer claims must be checked again at admission. This allocation grants no deployment or production authority.
The owner's newer COORDINATOR instruction authorizes staging only after complete verification and guarded queue admission.

Earlier draft reservations below are superseded by this final source allocation.
## Completed email context and setup membership — 17 November 2026 (provisional source only)

Registered `6017_contract_completed_email_child_context`, idx5417/when1794841006017,
SQL SHA-256 `5248b84495325150a4fd07ba578b6398da937290cbc755e18fdd8cff3a380452`, and
`6018_contract_setup_membership_fold`, idx5418/when1794841006018, SQL SHA-256
`c62d082c718aa7944883ef5beba674bdfe52c3c130673e764f231df8af2f2d65`.
Fresh raw source/journal survey covered all423 Git-discovered migration directories, with no
prefix/index/timestamp collision or unreadable source. All131 pending Contract entries remain
provisional until actual prior accepted releases and the ordered installation ledger determine
final forward allocation. Earlier1048 SQL and journal entries are preserved.

6017 retains the strict current worker/cursor gate and all historical recovery/executor guards.
Only genuinely completed, successful email origins with canonical source proof, the actual consumed
immutable workflow step and exact email version may be ignored when selecting historical recovery.
A same-cohort reconciliation marker veto remains. No new context fallback, role, helper, grant or
business authority is added. Pin immutability stays enabled in native negative tests.

6018 preserves every existing setup fingerprint input, account payload and UUID ordering. Grouped
account/membership contributions replace the actual rescan-prone membership semi join under bad
row estimates. No planner setting or execution budget is changed. Source review passed; exact
parity, measured5001-member preview, historical refusal and native restricted-owner proofs remain
required. No runtime PASS, installation, merge or release is claimed.

## Set-based Contract setup fingerprint — 17 November 2026 (provisional source only)

Registered `6016_contract_setup_fingerprint_setwise`, idx `5416`, when `1794841006016`,
SQL SHA-256 `0b51b7a40c7f76e2d23ca8f9d0c29be655e01fe52763f4b7c2c57dc0eded8dca`.
Fresh source-only survey read all420 Git-discovered migration directories and raw journal text,
with no6016/5416/timestamp collision. One pre-existing conflicted journal was read as text and
left untouched. All129 pending Contract entries still require final forward allocation from the
actual accepted prior sources and ordered installation ledger before the final gate.

The existing private fingerprint retains all original source, settings, configuration, workflow,
routing, document, email, account and reason inputs and their ordering. Account activity,
verification and participants are calculated as sets instead of repeated per-member functions.
Canonical predecessor body hashes are guarded. OID, owner, security mode and private ACL remain;
there is no grant, object, data write or new authority. Independent source review found no semantic
blocker. Exact original/new hash comparisons and the unchanged5001-member preview remain unrun;
the ordinary postgres fixture oracle is not restricted-owner evidence. Separate native restricted
owner runtime/upgrade verification remains required. Earlier1047 SQL/journal entries are preserved.
No passing check, installation, merge or release is claimed.

## Shared Offboarding configure compatibility — 17 November 2026 (provisional source only)

Registered `6015_automation_offboarding_configuration_compatibility`, idx `5415`, when
`1794841006015`, SQL SHA-256 `e0c866f621440434fd45ba1c847b28c8defdf0d7cca57420295d36c1b18282c5`.
Fresh source-only survey read all 419 Git-discovered migration trees/journals, with no collision
or unreadable journal. All 128 pending Contract entries await final forward allocation from the
actual accepted prior sources and ordered installation ledger; this grants no installation position.

This restores only the previously user-approved Offboarding configuration conjunction omitted
from the assembled candidate: actual current user, group administrator and native Offboarding
access. Existing Contract/Probation branches are byte-identical. The earlier archived5902 is not
restored wholesale; later execution owners and Resignation branches stay unchanged. Function OID,
owner and ACL are preserved, with no new object or grant. Independent source review passed;
native grant/revocation and restricted upgrade checks remain required. Prior1046 SQL/journal
entries remain unchanged. Source-selection metadata now also includes registered6013 and6014.
No passing gate, merge or release is claimed.

## Contract empty opening technical completion — 17 November 2026 (provisional source only)

Registered `6014_contract_empty_opening_technical_finish`, idx `5414`, when `1794841006014`,
SQL SHA-256 `4c121b4f3d8e35a1573aba4cb1a858492f6a035ec2b0981f31502e816841091d`, from the owned
6000–6029 development block. Fresh static survey: all 416 Git-discovered worktrees/journals read,
no 6014/5414/1794841006014 collision or unreadable journal. This is a provisional development
identity; all 127 pending Contract entries still await forward allocation from the actual accepted
earlier releases and ordered ledger before the final gate. No forecast position or installation.

The owner directly approved exact empty-opening recovery SQL `4c121b4f3d8e` and handler patch
`7fd8a9788895`. One private worker function can only mark an authentic, untouched, empty human
caseOpened event processed after a newer current decision overtakes it. Existing worker/effect/
finish guards remain unchanged; no context hydration, workflow step, case/pay/signing/access effect
or app/PUBLIC grant is added. Independent source review found no blocker. Runtime tests remain
required; no merge/release permission. All prior 1045 SQL bytes and journal entries are preserved.

## Contract Form employee binding order — 17 November 2026 (provisional source only)

Registered `6013_contract_email_form_binding_order`, idx `5413`, when `1794841006013`,
SQL SHA-256 `a693631009b659dcabc5654eb205e65df9a05585fed617362488303a9df4d364`, from the owned
6000–6029 development block. A fresh static survey covered all 410 Git-discovered worktrees and
journals, including raw conflict-marked journals: no 6013/5413/1794841006013 claim or unreadable
journal was found. This is a development source identity, not a final installation allocation.
All 126 pending Contract migrations must be allocated forward from the actual accepted earlier
Board/Resignation source and ordered ledger before the final gate. No forecast watermark is used.

Two existing Contract functions are replaced under unchanged OIDs, owners and ACLs. The existing
exact employee/email-pin proof binds the actual unique account before permitted Form reads;
the nested Signing metadata check verifies the retained hash without reading hidden Form values.
No helper, grant, policy, table, column, provider use or business-effect authority is added.
The original proposal header is retained with the reviewed SQL bytes. Independent source review
found no blocker; native checks remain required. Earlier SQL bytes and journal entries are preserved.

## Contract completion forward source block — 17 November 2026 (installation held)

Root reserves **6000–6029**, idx **5400–5429**, when **1794841006000–1794841006029**, after a fresh read-only survey of all 333 Git-discovered migration trees and journal text, including conflict-marked journals; no collisions were found. `6000` belongs to canonical Contract email recovery and passive applied-period provenance; `6001–6008` belong to the protected human Contract posting owner, in dependency order; `6009` adds the reviewed forward reconciliation-readiness and explicit approver projection safeguards. `6010` is approved for the exact internal emailDocumentHRNotice boundary: fixed OneHR links only to the actual pending HR reviewer, BP signer or send-back owner, with account/Person/company/step proof; no authored workflow or business effects. Source6010 is registered with SQL SHA-256 71afc04f48fda2449becba50bd156b698a0f5ce5d2f0f4765c4211904d9389c4; independent native evidence remains required before any separately approved admission. Other slots are held and unused. A renewed source-only survey covered all 356 Git-discovered worktrees before6010 registration; nine owned Contract trees carried6000–6029 source claims, with no foreign claims or unreadable journals.

These source allocations follow the selected pending `5990` private mail compatibility and `5991` guarded Contract directory prerequisites. Earlier unregistered proposal labels 5980/5981–5988 and all original bytes/history remain preserved; they are not installation positions. The accepted Recruitment baseline `fc092e1adbe5f8f1cbfe730a17d1317f08625a7c` retains all 919 ordered journal entries and SQL bytes, including the original 891-entry Movement prefix. Contract source timestamps remain strictly above that accepted watermark. Slots 5880–5887 remain reserved to the Audit/Resignation owners. This is a source reservation, not a live-ledger query, passing check, migration application or merge/release approval. Recheck installed watermarks, accepted Recruitment integration and foreign claims before any separately approved admission.

## Movement staging handback and unused slots — 17 November 2026 MYT

Movement completed its three-stage candidate at source `65ab4e868d43efe08e046c666051c13ccb61c76d`,
staging build `PJOMTJWE2tL_LIrXN3qu0`. The exact installed ledger contains 891 entries, ending with
`5779_hire_company_allocation_review` / when `1793330005479`; migrations 5772–5779 keep their original bytes.

The Movement owner releases its unused reservations **5780–5782** (idx 5180–5182,
when 1793330005480–5482). This supersedes the earlier held-and-unused statements below. No SQL files or
journal entries were created for those slots, and no further Movement migration is planned for this completed
release. The coordinator may allocate them through the normal fresh-ledger and peer-claim admission procedure;
this does not allocate a peer migration or authorize installation. Keep later Resignation and other peer
reservations intact. Production installation and package publication were not requested or performed.

## Movement hire-company allocation reconciliation — 17 November 2026

Reserved `5779_hire_company_allocation_review`, idx `5179`, when `1793330005479`, from the
already held Movement 5772–5782 block. SQL SHA-256 `8a157b18ea8fe5ebaf5d86046f7ba03dd41e6532c03ef2cb7799beafeb4fc8dd`.
This new allocation-owner command retains prior percentage rows and creates an explicit empty
replacement for review after a proven original-hire company correction. The existing company-history
constraint remains unchanged. Applied SQL is unchanged; 5780–5782 remain held and unused. Native
permissions, populated/restricted-owner rehearsals, exact source binding and release admission remain
required. Movement is first in the owner's 17 November coordinated staging release order.

# Bounded Movement payroll windows — 17 November 2026 MYT (unapplied candidate)

Reserved 5778, idx 5178, when 1793330005478. SHA256 `789c93999e156c08f6cfac5a79f5f58071cd1f834778454238146809e1b55106`.
The same limited invalidation owner now accepts a bounded union of intervals in one set-wise update.
The existing date-window signature delegates to it; all Access, input-lock and maintenance proofs remain.
No financial computation or closed-run writes. Admission checks still required.

# Closed Movement payroll metadata — 17 November 2026 MYT (unapplied candidate)

Reserved 5777, idx 5177, when 1793330005477. SHA256 `bb1ed221d194021c059392f21ad7c01c99cf9c0b05f6698b4ffff6579c2707f4`.
One private reconstruction implementation serves the unchanged Information-Only Correction wrapper and a
closed-only Movement wrapper. System snapshots record a null human actor and explicit system metadata,
authorized through the actual storage-owner predicate. No payroll money changes. Admission checks still required.

# Subject-specific open payroll invalidation — 17 November 2026 MYT (unapplied candidate)

Integrated candidate uses reserved 5776, idx 5176, when 1793330005476, SHA256 `28624ba957c14e02dfb7305c5d94b5627be11d4cc66f65e8903e5a921436589f`.
Adds a limited Workforce invalidation function, checking current maintenance rights and held Access/payroll-input
locks before marking only open runs with a payslip for that employment within the supplied date window.
Returns a count, reads no amounts, appends native recalc audit and grants no processing/closing authority.
Recheck admission watermarks and peer claims; no installation authority.

# Movement payment method field — 17 November 2026 MYT (unapplied candidate)

Integrated candidate uses reserved 5775, idx 5175, when 1793330005475, SHA256 `3841610ec8f01675b16ad51b9c9523d77146f8c048790565d9862510909d3155`.
Widens the existing comparison-field and attachment vocabularies and applies existing salary-document
RLS to payment-method documents. No data rows or grants change. Recheck admission watermarks; no installation authority.

# Dated payment method — 17 November 2026 MYT (unapplied candidate)

`codex/personnel-movement-comprehensive-20261117` uses reserved 5774, idx 5174, when 1793330005474,
SHA256 `4e68e7aa1c2e66f605938fef0e59ce86a137ecdbd061c0f3e5a3e5a48ff6c5d8`. Adds one effective-dated employment payment-method owner with RLS,
app SELECT/INSERT/UPDATE grants, tenant-linked employment FK, and an invoker dated reader.
Existing undated non-null methods are recorded as known on installation day, without inventing prior dates.
No payroll rows change. Recheck peer claims and installed ledgers before admission; no installation authority.

# Comprehensive movement workflow — 17 November 2026 MYT (unapplied candidate)

Branch `codex/personnel-movement-comprehensive-20261117` claims 5773–5782 for the integrated candidate.
`5773_movement_payroll_protection_and_delete`, idx 5173, when 1793330005473, SHA256 `3f54dd21490e301f4c52131d449d32c883f482d67025df610fe5b84c83be1897`,
extends the existing payroll-input lock-key resolver to former dated employers and issued-payroll owners,
and introduces the separate company-scoped Movement Delete capability with an actual-principal predicate.
Only existing System Administrator groups receive its default grant. No payroll money or employment rows change.
Git-discovered peer worktrees had no 5773–5779 files at allocation; staging watermark was rechecked at
1793330005470 on 16 November. Recheck peer claims and installation watermarks before admission.
This claim grants no installation authority.

# Movement employment-period fields — 16 November 2026 MYT (unapplied candidate)

Branch `codex/personnel-movement-stage1-20261116` claims `5772_movement_employment_periods`, idx 5172,
when 1793330005472. SHA256 `9a66595ca046bdf0bdaaf0b51e1b87cfd8811156093d37464ef854d36b7d4ef3`. It widens the existing field-name checks on
`movement_type_field_rule` and `movement_attachment` to retain all existing names and admit the four
probation/notice value-unit pairs plus Confirmation Date. No table, column, data, grant, policy or purpose-owned object changes.
Fresh main/alpha and staging's migration ledger were checked on 16 November; their watermark was
1793330005466. Git-discovered peer worktrees already claimed 5767, 5770 and 5771, so this candidate
uses 5772. Production's watermark was not queried. Recheck both installed ledgers and peer claims
before integration/admission; this claim grants no installation authority.
<!-- 5850_recruiting_partner_role -->
> **Update 17 November 2026:** Movement `5772`–`5779` (when up to 1793330005479) installed on staging first; this block's
> `when` values (1793330005550+) still sort above that watermark, so no renumbering is needed. The Contract reservation
> order risk below still applies.
# Recruitment block renumbered 5700–5727 → 5850–5877 — 17 November 2026 MYT (unapplied, re-allocated)

Branch `claude/rea-web-app-reconstruction-2c12ee` merged `origin/main` at `f0443eaf2` (the Combined Irwin staging release:
staging, main and alpha at that commit, `5770` applied on staging per the release session's report; the staging ledger was not
read by this session). Main now carries `5740`–`5766` and `5770` (when up to 1793330005470), so the unapplied recruitment block
`5700`–`5727` (when 1793330005400–1793330005427) would sort below the installed watermark and be silently skipped. It is
re-allocated, order unchanged, as **`5850`–`5877`, idx 5250–5277, when 1793330005550–1793330005577** (tag T, idx T − 600,
when 1793330000000 + (T − 300)). None of the 28 files was applied outside throwaway and CI databases.

Claims checked on 17 November 2026 across the committed journals of 3,048 distinct origin head commits and the migration
folders and journals of 242 local worktrees: `5771` (assistant legacy index, architecture lane), `5772`–`5776` (movement
stage 1), `5800`–`5809` (Contract shared automation reservation, when 1794841005800–1794841005809) and a local draft
`5810_contract_shared_execution_adapters` are taken; nothing claims 5850–5877 or when 1793330005550–1793330005577.
5811–5849 are left for the Contract lane.

ORDER RISKS. The Contract reservation's `when` values (1794841005800+) sort above this block: if Contract installs first, this
block must be renumbered again above its watermark. If this block installs before `5771`–`5776`, those must move above
1793330005577. Recheck the installed watermark and peer claims at admission.

No main migration from `5696` or `5740`–`5770` replaces a function, trigger, policy or constraint that the block replaces
(checked by name: `app.consume_invitation`, `app.access_legacy_role_authority`, `app.manual_identity_reserve`, the
`app_invitation` and `app_manual_identity_enrollment` role constraints, and every `recruitment_*` object), so applying the block
after them restates nothing they changed. SQL bytes changed only where comments, test pins and file names named the old
numbers; every file's hash differs from its earlier allocation entry below.

| Was | Now | idx | when |
|---|---|---|---|
| `5700_recruiting_partner_role` | `5850_recruiting_partner_role` | idx 5250 | when 1793330005550 |
| `5701_recruitment_core` | `5851_recruitment_core` | idx 5251 | when 1793330005551 |
| `5702_recruitment_team_interviews` | `5852_recruitment_team_interviews` | idx 5252 | when 1793330005552 |
| `5703_recruitment_offers_hire_handoff` | `5853_recruitment_offers_hire_handoff` | idx 5253 | when 1793330005553 |
| `5704_recruitment_requisitions` | `5854_recruitment_requisitions` | idx 5254 | when 1793330005554 |
| `5705_recruitment_candidate_privacy` | `5855_recruitment_candidate_privacy` | idx 5255 | when 1793330005555 |
| `5706_recruitment_report_indexes` | `5856_recruitment_report_indexes` | idx 5256 | when 1793330005556 |
| `5707_recruitment_referrals` | `5857_recruitment_referrals` | idx 5257 | when 1793330005557 |
| `5708_recruitment_careers_page` | `5858_recruitment_careers_page` | idx 5258 | when 1793330005558 |
| `5709_recruitment_tasks` | `5859_recruitment_tasks` | idx 5259 | when 1793330005559 |
| `5710_recruitment_agencies` | `5860_recruitment_agencies` | idx 5260 | when 1793330005560 |
| `5711_recruitment_screening` | `5861_recruitment_screening` | idx 5261 | when 1793330005561 |
| `5712_recruitment_background_checks` | `5862_recruitment_background_checks` | idx 5262 | when 1793330005562 |
| `5713_recruitment_talent_pools_blocked_list` | `5863_recruitment_talent_pools_blocked_list` | idx 5263 | when 1793330005563 |
| `5714_recruitment_consume_invitation_access_lock` | `5864_recruitment_consume_invitation_access_lock` | idx 5264 | when 1793330005564 |
| `5715_recruitment_custom_fields` | `5865_recruitment_custom_fields` | idx 5265 | when 1793330005565 |
| `5716_recruitment_position_templates` | `5866_recruitment_position_templates` | idx 5266 | when 1793330005566 |
| `5717_recruitment_import_export` | `5867_recruitment_import_export` | idx 5267 | when 1793330005567 |
| `5718_recruitment_waiting_limits` | `5868_recruitment_waiting_limits` | idx 5268 | when 1793330005568 |
| `5719_recruitment_interview_setup` | `5869_recruitment_interview_setup` | idx 5269 | when 1793330005569 |
| `5720_recruitment_candidate_email` | `5870_recruitment_candidate_email` | idx 5270 | when 1793330005570 |
| `5721_recruitment_candidate_email_interviews_offers` | `5871_recruitment_candidate_email_interviews_offers` | idx 5271 | when 1793330005571 |
| `5722_recruitment_careers_verified_applicants` | `5872_recruitment_careers_verified_applicants` | idx 5272 | when 1793330005572 |
| `5723_recruitment_candidate_response_links` | `5873_recruitment_candidate_response_links` | idx 5273 | when 1793330005573 |
| `5724_recruitment_candidate_survey` | `5874_recruitment_candidate_survey` | idx 5274 | when 1793330005574 |
| `5725_recruitment_referral_rewards_agency_fees` | `5875_recruitment_referral_rewards_agency_fees` | idx 5275 | when 1793330005575 |
| `5726_recruitment_ai_match_summary` | `5876_recruitment_ai_match_summary` | idx 5276 | when 1793330005576 |
| `5727_recruitment_agency_portal` | `5877_recruitment_agency_portal` | idx 5277 | when 1793330005577 |

This allocation grants no installation authority.

# Recruitment slice 25: agency portal — 16 November 2026 MYT (unapplied, allocated)

Branch `claude/rea-web-app-reconstruction-2c12ee` appends `5727_recruitment_agency_portal` at idx 5127 / when 1793330005427, the next slot of
the recruitment block directly after `5726`, after merging `origin/main` at `9d32dfab1` (no new migrations). SHA256 `2d505281bfddf04850541d8ac4333e704f9eec4c634e805c913b5af51cd94fc2` at
allocation (the file may still change before it is applied anywhere). A scan of the committed journals on the 3,002 distinct origin head
commits on 16 November 2026 found no claim on 5727 or when 1793330005427. The block still stops at 5739 (`claude/probation-*` claims
5740–5750); the renumbering note under slice 23 applies to 5720–5727. The installed ledgers were not read. No installation authority.

# Recruitment slice 24: AI match summary suggestions — 16 November 2026 MYT (unapplied, allocated)

Branch `claude/rea-web-app-reconstruction-2c12ee` appends `5726_recruitment_ai_match_summary` at idx 5126 / when 1793330005426, the next
slot of the recruitment block directly after `5725`; `origin/main` had no new entries since the slice 23 merge (`8244cfa81`). SHA256
`d23289bec17b303e15f1ea36c2e4f0b72b14fd3d6580885485b167ba00dd8c47` at allocation (the file may still change before it is applied anywhere). A scan of the committed journals on the 3,000
distinct origin head commits on 16 November 2026 found no claim on 5726 or when 1793330005426. The block still stops at 5739 because
`claude/probation-*` heads claim 5740–5750; the renumbering note under slice 23 applies to 5720–5726 alike. The installed ledgers were
not read. This allocation grants no installation authority.

# Recruitment slice 23: referral rewards and agency fees — 16 November 2026 MYT (unapplied, allocated)

Branch `claude/rea-web-app-reconstruction-2c12ee` appends `5725_recruitment_referral_rewards_agency_fees` at idx 5125 / when 1793330005425,
the next slot of the recruitment block directly after `5724`, after merging `origin/main` at `8244cfa81` (whose newest entry, `5695`, sorts
below the block). SHA256 `6764cf20878b526b95626fdf6287b81b459662f0cd4c71450452d7b1f098c603` at allocation (the file may still change before it is applied anywhere). A scan of every committed
journal on the 4,237 origin heads on 16 November 2026 found no claim on 5725–5739 or when 1793330005425–1793330005439, but six
`claude/probation-*` heads now claim 5740–5750 (when 1793330005440–1793330005450). The recruitment block therefore stops at 5739. If those
probation migrations reach an installation before this block, 5720–5725 sort below that installation's watermark and must be renumbered
above it at admission rather than applied as they are. The installed ledgers were not read by this session. Recheck the installed
watermarks and peer claims at admission; this allocation grants no installation authority.

# Recruitment slice 22: anonymous candidate survey — 15 November 2026 MYT (unapplied, allocated)

Branch `claude/rea-web-app-reconstruction-2c12ee` appends `5724_recruitment_candidate_survey` at idx 5124 / when 1793330005424, the next slot
of the recruitment block (tag T, idx T − 600, when 1793330000000 + (T − 300)) directly after `5723` (when 1793330005423), after merging
`origin/main` at `e55138825` (whose newest entry, `5680`, sorts below the block). SHA256 `bdee5cec1396feb76b4ca4c5c6d8995714349c599b93421c3d78601ea99670e1` at allocation (the file may still change
before it is applied anywhere). A scan of every committed journal on the 4,222 origin heads on 15 November 2026 found no claim on tags
5724–5799 or when 1793330005424–1793330005499. The installed ledgers were not read by this session. Recheck the installed watermarks
and peer claims at admission; this allocation grants no installation authority.

# Recruitment slice 21b — 15 November 2026 MYT (unapplied)

Branch `claude/rea-web-app-reconstruction-2c12ee` appends `5723_recruitment_candidate_response_links` at idx 5123 / when
1793330005423, directly after `5722`. Owner-only `app.recruitment_response_link` and `app.recruitment_response_attempt`; a frozen
`response_url` on `recruitment_candidate_email` (invitations and offer e-mails) with the body-text and content CHECKs restated; the
issue, view, answer and HR-reply definers; owner-only policies (UPDATE on `recruitment_interview`, SELECT on `recruitment_job_opening`)
keyed by 5720's context; 5721's placeholders, guard, statement check and purge and 5719's interview place guard restated.
PRECONDITION: applies after `5722`. Unapplied outside throwaway and CI databases. This allocation grants no installation authority.

# Recruitment slice 21a — 15 November 2026 MYT (unapplied)

Branch `claude/rea-web-app-reconstruction-2c12ee` appends `5722_recruitment_careers_verified_applicants` at idx 5122 / when
1793330005422, directly after `5721` (when 1793330005421), the journal's maximum; no peer claim on tags 5722–5799 (rechecked the
same day). New owner-only `app` tables for careers codes, checks and verifications; `queued_by_user_id` on
`recruitment_candidate_email` may be empty for an application receipt; new careers definers; 5708's submission restated (its result
also names the application) and its EXECUTE revoked from the app role; 5708's prune and 5720's candidate removal restated with added
steps; one owner-only read policy on `recruitment_candidate_email_template`. PRECONDITION: applies after `5721`. Unapplied outside
throwaway and CI databases. This allocation grants no installation authority.

# Recruitment slice 20 — 15 November 2026 MYT (unapplied)

Branch `claude/rea-web-app-reconstruction-2c12ee` (merged with `origin/main` at `1299e6724`, whose journal ends at
`5660_pay_component_bonus_epf_bonus_2012`, idx 5060 / when 1793330005360) appends
`5721_recruitment_candidate_email_interviews_offers` at idx 5121 / when 1793330005421, directly after `5720` (when 1793330005420),
the journal's maximum. A scan of every committed journal on the origin heads that day found no claim on tags 5721–5799 or when
1793330005421–1793330005499. It alters 5720's tables (new kinds, columns, constraints, the 'withdrawn' state, reminder settings),
adds `include_in_email` to `recruitment_offer_field`, restates five 5720 functions, adds three owner-only read policies and one
statement trigger on `recruitment_interview`. PRECONDITION: applies after `5720` (and so after `5640` and `5660`). Unapplied outside
throwaway and CI databases. Recheck the installed ledgers and peer claims at admission; this allocation grants no installation
authority.
<!-- 5787_own_leave_shared_access -->
# Own Leave shared discovery and privacy expiry — 17 November 2026 MYT (unapplied)

Branch `codex/performance-ownleave-payroll-20261117` reserves `5787_own_leave_shared_access` at idx 5187 / when 1793330005487.
SHA256 `843ded0c0542c47360989ef70f54dd6eed10c1d9aa5abe7cfa3b191e6e5d1f0c`, unchanged from the retired, never-applied
provisional 5880 / idx 5280 / when 1794841005880. The release coordinator freshly checked registered worktree journals
and origin claims before assigning this free standard-offset position, after Resignation 5783–5786 and below
Contract 5800+. Main/alpha remain 9bdfb4596. Last verified read-only watermarks: staging883 /1793330005471,
production853 /1793330005395. Refresh exact ordered ledgers and peer claims before admission.

The owner approved AI binding and migration ordering in the coordination chat on 17 November; the owner's subsequent
instruction is that Movement releases first. Readiness and that ordering do not waive native rehearsal, the full gate,
authenticated evidence or the guarded staging lease. If lower never-applied blocks remain, coordinate their safe
reallocation before installing any higher watermark; never silently skip them or edit applied SQL.

The three ai_hr_owner functions retain exact custody, principal freshness, expiry limits/row locks and body deletion.
A predecessor body/owner guard refuses unreviewed replacements. Metadata admission permits read-only carriers;
its Access lock and the two privacy-only expiry owners share Access. Prepare/reopen/confirm/retire authority is unchanged.

<!-- 5771_assistant_legacy_index_shared_access -->
# Assistant metadata discovery shares Access — 16 November 2026 MYT (source allocation; installation held)

Branch `codex/architecture-performance-review-index-20261116` allocates `5771_assistant_legacy_index_shared_access` at idx 5171 /
when 1793330005471, above main/alpha's 5766 and the freshly read staging watermark (881 entries,
1793330005466). SHA256 `433dfd7549b496b034bdeaa2c06484b700b5dd5647213106d68487f0b485c7c0`. The installed function is owned by ai_hr_owner.
Only `app.assistant_legacy_reviews_index(text)` changes: its advisory Access acquisition becomes shared.
Principal freshness, current-person binding, allowed kinds, history windows, deterministic ordering, 25-row cap,
owner, grants and every command owner remain unchanged. Applied SQL is untouched.

This allocation is not installation authority. After the owner connected the production VPN on 16 November,
a restricted-owner READ ONLY aggregate verified production at 853 entries / maximum 1793330005395.
The new when is above both fresh installation maxima. Recheck peer source allocations and both installed ledgers
at release admission; renumber this unapplied source if a higher watermark or conflicting claim appears.
Restricted-owner and native concurrency/equivalence checks are required before release.

Owner direction: merge Irwin f0443eaf27d3584f55b6a2e7d48558bd553d4149 and allocate after its 5770 (idx 5170 / when 1793330005470). Stop before release and wait for owner approval; Claude releases first. SQL bytes are unchanged by this source-only renumbering.

<!-- 5770_attendance_workflow_approver_codes -->
# Board 237c31e6: approver Employee ID readers for Attendance approval progress — 16 November 2026 MYT (unapplied, re-allocated as 5770)

Branch `claude/fb-237c31e6-approval-progress-20261116` first drafted `5697_attendance_workflow_approver_codes` at idx 5097 /
when 1793330005397. Before it was applied anywhere, the Probation Confirmation release installed 5740–5766 on staging
(installed watermark when 1793330005466, ledger 881 rows), so a 5697 at when …5397 would sit below the watermark and
could be silently skipped. It is therefore re-allocated, on the combined release branch
`claude/release-combined-irwin-20261116-r2`, as **`5770_attendance_workflow_approver_codes`, idx 5170 / when 1793330005470**
(the shared offset tag T, idx T − 600, when 1793330004800 + (T − 5100)), after `5766` and leaving 5767–5769 for Probation
repairs. A scan of the 400 most recently active origin heads on 16 November 2026 found no claim above 5766 other than the
Probation release's own. The SQL bytes are unchanged; the file's header comment still records its draft number:
SHA256 `f71cf33a9ced5f4e1007de02388a858bd31c64006a422352193bd7c14e367ec0`.

It adds two SECURITY DEFINER readers with EXECUTE for `ai_hr_app` only: `app.attendance_workflow_approver_codes(uuid[])`
(codes of the identities frozen on the requests the caller can already read, the attendance_workflow_request SELECT
predicates) and `app.attendance_workflow_route_approver_codes(uuid,uuid)` (codes of the route the existing resolver
produces for a subject and a current template, for the subject, the company's HR or a reporting-line superior). No table,
policy, existing function or row changes. The approved upgrade tail pin and hash (`test/helpers/approved-upgrade.ts`,
`test/tenant-company-fk-upgrade.test.ts`) carry the tag. Recheck the installed watermark and peer claims at admission;
this allocation grants no installation authority.


<!-- 5766_probation_reshape_company_in_use -->
# Company deletion sees the Probation reshape's owner-only referrers — 16 November 2026 MYT (unapplied, allocated)

Branch `claude/probation-confirmation-aihr-b81c70` (the Probation Confirmation integration branch; found by the release
gate's company-referrer inventory) appends `5766_probation_reshape_company_in_use` at idx 5166 / when 1793330005466.
SHA256 `5f47f0f77e115d29927b9c227b03ec79c5b726c051e31303f14cdb1ab70751dd`. It adds one read-only owner function granted
to `ai_hr_app`, `app.probation_reshape_company_in_use(uuid)`, built like `app.replan_retained_company_in_use` (0953): a
current administrator of the company learns only whether `probation_access_member` (company or business group),
`probation_form_import` or `probation_settings_scope_member` still names it, so `core/company-refs.ts` can refuse a
company delete before the foreign key does. No table, row, policy or existing grant changes. The installed ledgers
were not read; recheck watermarks and peer claims at admission. This allocation grants no installation authority.

<!-- 5765_probation_letter_signers -->
# Probation letter signers — 16 November 2026 MYT (unapplied, allocated)

Branch `claude/probation-lane-ui-20261116` (lane L of the Probation Confirmation build) appends
`5765_probation_letter_signers` at idx 5165 / when 1793330005465 (assigned by the build coordinator; 5763/5764 belong to
lane K, 5766 is reserved for lane L and unused). SHA256 `989f12a1f048f924609e6c881c476bb272f256695e8595f7436f1c3f65adfcd5`. It adds one owner-owned
function granted to `ai_hr_app`, `app.probation_letter_signers(uuid)`: for a generated Probation letter the caller may
open (`app.probation_part_access`), each step of the letter's frozen, stored and currently resolved route with the
holder's name and current job title and the routing or group the step was routed to, bounded to 50 rows, so unsigned
signature blocks and "Required signers" name the signer instead of "[Signatory]". No table, column, row, grant, policy
or purpose-owned object changes. The installed ledgers were not read; recheck watermarks and peer claims at admission.
This allocation grants no installation authority.

<!-- 5764_probation_routed_holders -->
# One owner for a Probation case's PBP and Head of Department — 16 November 2026 MYT (unapplied, allocated)

Branch `claude/probation-lane-access-20261116` (lane K of the Probation Confirmation build) appends
`5764_probation_routed_holders` at idx 5164 / when 1793330005464 (assigned by the build coordinator). SHA256 `30f0d7b6c019127bbce33b44061a88c092ba12c803d307cd19d828bdcba9826a`.
It adds three owner-only functions: `app.probation_routed_holders` (the single resolver of a case's holders: PBP and
Head of Department from the shared routings "BP by business group" and "HOD by business group and department" with
the shared routing rule and fallback group; while a routing has no rows its adapter answers as today, the V9 bpRules
list with the PBP opt-in and the department head) and the two routing-rule helpers `app.probation_routing_dimension`
and `app.probation_routing_weight`. It replaces, with unchanged signatures and grants, `app.probation_holders_set`
(now answering from the resolver), `app.probation_role` and `app.probation_visible_among`. No table, row, grant,
policy or purpose-owned object changes. The installed ledgers were not read; recheck watermarks and peer claims at
admission. This allocation grants no installation authority.

<!-- 5763_probation_access_roles -->
# Probation access roles and the Direct Superiors rule — 16 November 2026 MYT (unapplied, allocated)

Branch `claude/probation-lane-access-20261116` (lane K of the Probation Confirmation build) appends
`5763_probation_access_roles` at idx 5163 / when 1793330005463 (assigned by the build coordinator; 5765/5766 belong to
lane L). SHA256 `3a0bae544f30907238605bbf59f79816a130b08b886a2c9904d9ae137d8f9e40`. It adds three owner-only tables (forced row security, owner policy, no application grant):
`probation_access_role` (named role, permissions from the Cases and Settings families), `probation_access_member`
(person, optional business group and company, valid from/to, revocation recorded; the ADR-0174
`probation_access_member_company_tenant_fk` key and a `(business_group_id, tenant_id)` company key) and
`probation_access_rule` (the Direct Superiors rule; no row keeps today's behaviour). Writes go only through the
`app.probation_access_*` commands (write lock, System Administrator or `access.configure`, one `domain_event` each).
It replaces, with unchanged signatures and grants, the existing Probation authority owners so the new permissions are
enforced additively: `app.probation_visible_among`, `app.probation_role`, `app.probation_signing_access`,
`app.probation_config_admin`, `app.probation_settings_scope_admin`, `app.automation_can_configure`,
`app.probation_settings_scope_save`, `app.probation_config_write`, `app.probation_navigation_access`, the intake and
activation owners (`probation_intake_companies`, `_intake_workspace`, `_personnel_source`, `_cutover_snapshot`,
`_reactivation_cases`, `_prepare_cutover_plan`, `_approve_cutover`, `_request_activation`, `_activate_cutover`), the
letter owners (`probation_letter_template_choices`, `_letter_preview`, `_prepare_letter`, `_letter_freeze_route`,
`_letter_routing_context`, `_letter_release`, `_release_signed_letter`, `_letter_transition`, `_part_access`),
`app.probation_record_low_result_action`, `app.probation_route_override` and `app.probation_delegate_add`. No existing
table, row, policy or purpose-owned object changes. The installed ledgers were not read; recheck watermarks and peer
claims at admission. This allocation grants no installation authority.

# Imported saved Probation evaluation forms — 16 November 2026 MYT (unapplied, allocated)

Branch `claude/probation-lane-import-20261116` (lane J of the Probation Confirmation build) appends
`5762_probation_form_import` at idx 5162 / when 1793330005462 (assigned by the build coordinator; 5760/5761 belong to
lane I). SHA256 `7accc885810776b61d2b4b5c292798f62aad1f2434280d80cc787d2946e8215d`. It adds one owner-only table,
`probation_form_import` (forced row security, owner policy, no application grant, the ADR-0174
`probation_form_import_company_tenant_fk` key), holding the original saved v22.9.26 form bytes with their SHA-256, the
validated values and what the import did; and three functions granted to `ai_hr_app`: `app.probation_form_import`
(one file per transaction under `app.probation_write_lock`, authorised by the employment's actual PBP/GBS reviewer;
merges blank drafts into a matching open case with a `probation.html_form_imported` history event, stages an eligible
employee without a case for the reviewed cut-over, or refuses with a code and writes nothing),
`app.probation_form_imports` (bounded reviewer list) and `app.probation_form_import_read` (original bytes for download).
No existing table, row, function, grant or purpose-owned object changes. The installed ledgers were not read; recheck
watermarks and peer claims at admission. This allocation grants no installation authority.

<!-- 5761_probation_automation_recipients_and_tracker_steps -->
# Probation workflow recipients, readiness and routed tracker steps — 16 November 2026 MYT (unapplied, allocated)

Branch `claude/probation-lane-gaps-20261116` (lane I of the Probation Confirmation build) appends
`5761_probation_automation_recipients_and_tracker_steps` at idx 5161 / when 1793330005461 (assigned by the build
coordinator). SHA256 `c39e471adb80e51b56466c264bc6546dc6ce48a354e30d8e9ef3629a82b2184b`. It adds two owner-owned functions
granted to `ai_hr_app`: `app.probation_automation_active_users(uuid,uuid[])` (the case's workflow runner only; which
named people are active users, bounded to 500) and `app.probation_shared_workflow_triggers()` (an active Probation
user; the triggers of Live or moved shared Probation workflows, bounded). It re-creates in place, with the same
signature, owner and grants, `app.probation_tracker_page` (5746) so a part waiting on a routed approver step also
returns the step's label and the person holding it. No table, column, row, grant, policy or purpose-owned object
changes. The installed ledgers were not read; recheck watermarks and peer claims at admission. This allocation grants
no installation authority.

<!-- 5760_probation_queue_kinds_and_pbp_tasks -->
# Probation queues by step kind and the PBP's low-result and Other tasks — 16 November 2026 MYT (unapplied, allocated)

Branch `claude/probation-lane-gaps-20261116` (lane I of the Probation Confirmation build) appends
`5760_probation_queue_kinds_and_pbp_tasks` at idx 5160 / when 1793330005460 (assigned by the build coordinator). SHA256
`c3ab5ddf4c702dd1ca947b3a350c7e852ab8699524c9da7fcad11f19887cdb59`. It adds the nullable column `probation_outcome.extension_months` (3 or 6; null on
every existing row), widens the `probation_followup.kind` check with `low_result_action` and `other_decided` (every
existing row passes; added NOT VALID, then validated), and adds three owner-owned functions:
`app.probation_record_low_result_action(uuid,text)` and `app.probation_decide_other(uuid,integer,text,integer,text)`
(granted to `ai_hr_app`; the case's PBP or GBS, under the probation write lock, audited) and
`app.probation_pending_signer_kinds(uuid)` (owner only). It re-creates in place, with the same signatures, owners and
grants, `app.probation_task_list` (5756: letter Review/Approve steps reach Approval Items, Sign steps the tasks; the PBP's
low-result and Other-outcome tasks; the KPI-gate exception only once the gate holds a review back),
`app.probation_evaluation_decision` (0949) and `app.probation_letter_values` (2111) so a PBP-decided Other outcome answers
with its choice and length. No table, grant, policy or purpose-owned object changes otherwise. The installed ledgers
were not read; recheck watermarks and peer claims at admission. This allocation grants no installation authority.

# The Probation employee holds only their own steps — 16 November 2026 MYT (unapplied, allocated)

Branch `claude/probation-lane-overrides-20261116` (lane H2 of the Probation Confirmation build) appends
`5759_probation_employee_own_steps_only` at idx 5159 / when 1793330005459 (assigned by the build coordinator). SHA256
`df0d15c2435048949c6436329d19db429696906dc2a8760086d9e8688af440f2`. It adds no table, column, function or grant. It re-creates in place, with
the same signatures, owners and grants, `app.probation_signer_candidate` (0949), `app.probation_general_delegate`
(5749), `app.probation_assignment_facts` (5755), `app.probation_letter_freeze_route` (5752),
`app.probation_form_freeze_approvers` and `app.probation_resolve_route_unchecked` (5756), and
`app.probation_delegate_add` and `app.probation_route_override` (5758), so that the case's own employee is never the
holder, replacement, delegate or chosen member of a Review, Approve, Approve-and-sign or another person's Sign step on
their own case (routed choices skip them and fall back to the next member, then the fallback group with "meant for"
recorded). No existing table, row, grant or purpose-owned object changes. The installed ledgers were not read; recheck
watermarks and peer claims at admission. This allocation grants no installation authority.

# PBP route overrides and delegation for routed Probation approver steps — 16 November 2026 MYT (unapplied, allocated)

Branch `claude/probation-lane-overrides-20261116` (lane H of the Probation Confirmation build) appends
`5758_probation_routed_overrides` at idx 5158 / when 1793330005458 (assigned by the build coordinator). SHA256
`824f6d210d6d9361bf4132246ea40b4662c7e48cee8a67a4af269cca6740ec35`. It adds no table, column, function or grant. It re-creates in place, with
the same signatures, owners and grants, `app.probation_route_override` (0949) so the case's PBP may override an
unsubmitted Part route that contains routed form approver steps (Direct Superior, routing, group, named people; 5756),
checked by `app.probation_validate_form_route` and kept to the routings of the case's pinned form version, and
`app.probation_delegate_add` (0949) so a PBP/GBS may record a dated, reasoned delegation for such a step (the represented
holder is the step's current person on the Part; the case's employee is refused for a routed step). Routes and steps
without routed approvers take the 0949 bodies unchanged. No existing table, row, grant or purpose-owned object changes.
The installed ledgers were not read; recheck watermarks and peer claims at admission. This allocation grants no
installation authority.

# Legacy Probation workflows move to the shared engine — 16 November 2026 MYT (unapplied, allocated)

Branch `claude/probation-lane-last-20261116` (lane G2 of the Probation Confirmation build) appends
`5757_probation_legacy_workflow_move` at idx 5157 / when 1793330005457 (assigned by the build coordinator). SHA256
`16519f586b1f89c69f3758ac41cf5456cf4ae91bdd768bfe973e638982e86d21`. It adds the owner-only table
`probation_workflow_move` (forced row security, owner policy, no application grant, no company column; written only
through the move function) and four functions granted to `ai_hr_app`: `app.probation_workflow_move(jsonb,text)` and
`app.probation_workflow_moves()` (authorized by `app.automation_can_configure('probation')`; the move runs under the
shared workforce barrier and a per-tenant lock, saves the converted shared workflows, marks every version of each moved
definition and audits both, set-based and idempotent), `app.probation_legacy_audience(uuid,uuid)` (authorized by
`app.automation_can_run('probation', case)`) and `app.probation_overdue_summary_cases(uuid,date)` (storage runner only).
It re-creates in place, with the same signatures and grants, `app.probation_workflow_run` (2111),
`app.probation_review_transition` (0949) and `app.probation_letter_transition` (5752) so a moved definition no longer
sends (and still counts as configured). No existing table, row, grant or purpose-owned object changes. The installed
ledgers were not read; recheck watermarks and peer claims at admission. This allocation grants no installation authority.

# Approver choices on Probation form approval rows — 16 November 2026 MYT (unapplied, allocated)

Branch `claude/probation-lane-last-20261116` (lane G1 of the Probation Confirmation build) appends
`5756_probation_form_approver_choices` at idx 5156 / when 1793330005456 (assigned by the build coordinator). SHA256
`58c393bf5583abeb5a46bc6078ad756aee0691f24b3d68f80fec169218fe996e`. It adds two functions granted to `ai_hr_app`, both
authorized for the submitting Line Manager of the Part (`app.probation_form_routing_context(uuid)`,
`app.probation_form_freeze_approvers(uuid,jsonb)`, the latter under the Probation write lock and audited), and four
owner-only helpers (`app.probation_form_approver_role(text)`, `app.probation_v9_group_member(text,uuid)`,
`app.probation_form_approver_label(text)`, `app.probation_validate_form_route(jsonb,integer)`). It re-creates in place,
with the same signatures, owners and grants, `app.probation_prepare_signing` and `app.probation_task_list` (5751 bodies),
`app.probation_resolve_route_unchecked` (5755), `app.probation_commands` and `app.probation_part_command` (5746),
`app.probation_signing_access` and `app.probation_signatures_complete` (5752), `app.probation_actor_just_signed` (0949)
and `app.document_signing_act` (5747), each keeping its previous behaviour for Head of Department / PBP rows, default
rows and existing parts. Inserts `probation_delegate` rows (kind `missing_holder`) at run time only; no table, row,
grant or purpose-owned object changes. The installed ledgers were not read; recheck watermarks and peer claims at
admission. This allocation grants no installation authority.

# Routed Probation steps: assignment, delegation, form approval choices — 16 November 2026 MYT (unapplied, allocated)

Branch `claude/probation-lane-finish-20261116` (lane F) appends `5755_probation_routed_assignment` at idx 5155 / when
1793330005455 (assigned by the build coordinator). SHA256 `f1c0d942e5649071ff20eafab362dbaf363f2c1dc461684444d00480a3a81ac4`. It adds `app.probation_assignment_facts(uuid,text[],uuid[])`, granted to `ai_hr_app` and authorized by
`app.automation_can_run('probation', case)`: group limits and active members, open load, last routed assignment and
leave today for the V9 assignment owner's choice of one person per routed step. It re-creates in place, with the same
signatures and grants, the owner-owned `app.probation_resolve_route_unchecked` (5752 body; a routed letter's Head of
Department, PBP or GBS Review, Approve or Sign step moves to the holder's general Probation delegate, per-part
replacements first), `app.probation_visible_among` (5751 body; that delegate sees the case while the letter is open) and
`app.probation_part_access` (5752 body; a routed letter is readable by whoever's turn it is on the current resolution).
No table, row, grant or purpose-owned object changes. The installed ledgers were not read; recheck watermarks and peer claims at admission. This allocation
grants no installation authority.

# Real email for shared workflow steps — 16 November 2026 MYT (unapplied, allocated)

Branch `claude/probation-lane-finish-20261116` (lane F of the Probation Confirmation build) appends
`5754_automation_email_delivery` at idx 5154 / when 1793330005454 (assigned by the build coordinator). SHA256
`bd1dc53c5461299006b240e7fb3fd25801a5aaaa3b6807be8995f858ffe57c05`. It adds the owner-only table
`automation_email_delivery` (forced row security, no application grant, no company column), the owner-only trigger
function `app.automation_email_immutable()` and four functions granted to `ai_hr_app`: `app.automation_email_queue`
(authorized by `app.automation_can_run(module, subject)`, under the shared workforce barrier) and the private sender's
`app.automation_email_target`, `app.automation_email_start` and `app.automation_email_finish` (the 0714 lease, start and
receipt contract). No existing table, row, grant or purpose-owned object changes. The installed ledgers were not read;
recheck watermarks and peer claims at admission. This allocation grants no installation authority.

# Probation outcomes on the shared workflow runner — 16 November 2026 MYT (unapplied, allocated)

Branch `claude/probation-lane-runtime-wiring-20261116` (lane D2) appends `5753_probation_outcome_automation` at idx 5153 / when
1793330005453 (assigned by the build coordinator). SHA256 `764d407852799a3f0722417f062a602e996ba7907fd2e88d1005c563d748df93`. It adds four functions granted to
`ai_hr_app`, each authorized by `app.automation_can_run('probation', case)` or the Probation owner path
(`app.probation_automation_context`, `app.probation_automation_notify`, `app.probation_outcome_automation`,
`app.probation_record_posting_effect`), re-creates `app.probation_notification_recipients` (5752 body plus the
`automation` occurrence kind) and adds the owner-only trigger function `app.probation_posting_approved()` with the trigger
`probation_posting_approved` on `personnel_posting` (clears a Probation case's pending posting when its posting is
approved). No table, row or grant changes. The installed ledgers were not read; recheck watermarks and peer claims at
admission. This allocation grants no installation authority.

# Probation letters with signing and review routing — 16 November 2026 MYT (unapplied, allocated)

Branch `claude/probation-lane-runtime-wiring-20261116` (lane D2 of the Probation Confirmation build, from the integration
branch at `79d307613`) appends `5752_probation_letter_routing` at idx 5152 / when 1793330005452 (assigned by the build
coordinator). SHA256 `c8fa1384eb8fc2eb4111a00ae1210fff9f01ac5cc1687ae22ba635b0f86bb819`. It adds two functions granted to `ai_hr_app`
(`app.probation_letter_routing_context(uuid)`, `app.probation_letter_freeze_route(uuid,jsonb,jsonb)`) and three owner-only
template checks (`app.probation_letter_routed`, `_routing_valid`, `_routing_signatures_ok`), and re-creates in place, with
the same signatures and grants, the owner-owned `app.probation_definition_save_legacy_organisation`,
`app.probation_prepare_letter`, `app.probation_resolve_route_unchecked`, `app.probation_signing_action_allowed`,
`app.probation_signing_access`, `app.probation_letter_transition`, `app.probation_signatures_complete`,
`app.probation_pending_signers`, `app.probation_letter_tasks`, `app.probation_notification_recipients` and
`app.probation_part_access`, each keeping
its previous body for letters and templates without routing. No table, row, grant or purpose-owned object changes. The
installed ledgers were not read; recheck watermarks and peer claims at admission. This allocation grants no installation
authority.

# Document signing review routing and shared workflow runs — 16 November 2026 MYT (unapplied, allocated)

Branch `claude/probation-lane-signing-runtime-20261116` (lane D1 of the Probation Confirmation build, from
`claude/probation-confirmation-aihr-b81c70` at `bf4b9c315`) appends `5747_document_signing_review_routing` at idx 5147 /
when 1793330005447 and `5748_automation_runs` at idx 5148 / when 1793330005448 on the board block's offset (tag T, idx
T − 600, when 1793330004800 + (T − 5100)), above `5743_automation_email_templates` (when 1793330005443). SHA256
`7fef112b3edec88c5ac54c7a17d8fa8354a96d618e353fa7b24894c925fc20dd` (5747) and
`06de500ccad8a64f68b37b7bd211404f2f717837b511949cc75aa16c8d733065` (5748). 5747 replaces four ai_hr_owner functions of 0948
(`app.document_signing_step_fulfilled`, `_validate`, `_store`, `_act`) in place with the same signatures and grants and
adds eight read-only `app.document_signing_*` helpers; no table, row or grant changes and existing documents keep their
behaviour. 5748 creates one new, empty table (`automation_run`) with forced row security, a SELECT-only grant to
`ai_hr_app`, an owner policy, and seven `app.automation_run*` / `app.automation_can_run` / `app.automation_runner_*`
functions; no existing object, row, grant or purpose-owned object changes (ADR
`docs/adr/2026-11-15-probation-shared-automation.md`). The tags, idx and when were assigned by the Probation build
coordinator. The installed ledgers were not read by this session; recheck
installed watermarks and peer claims at admission. This allocation grants no installation authority.

# Probation work queues and form approval routing — 16 November 2026 MYT (unapplied, allocated)

Branch `claude/probation-lane-queues-routing-20261116` (lane E) appends `5751_probation_queues_and_form_routing` at idx
5151 / when 1793330005451 (assigned by the build coordinator). SHA256 `378318141f25744883a7be53c5435f12acec38c60558bf24eff550d234809134`.
It adds `app.probation_task_list(category, limit)` (granted to `ai_hr_app`): the caller's current Probation work,
bounded (at most 200 candidates confirmed per read) and set-based, each candidate confirmed by the case view's own
`app.probation_commands`; re-creates `app.probation_inbox()` (same shape) to answer from it; and re-creates the
owner-owned `app.probation_prepare_signing` (2111 body) and `app.probation_resolve_route_unchecked` (5749 body) so a
Part's route is frozen from its pinned form version's approval rows when the version has them (older versions keep
the route configuration), and so a GBS step held by the group, once assigned to a person on a Part, follows that
person's general Probation delegation (with `app.probation_visible_among` from 5749 and `app.probation_signing_access`
from 5746 re-created with the matching additions). No table, row, grant or purpose-owned object changes. The file is extended within lane E (form approval routing) before integration; this
paragraph carries the current bytes' hash. The installed ledgers were not read; recheck watermarks and peer claims at
admission. No installation authority.

# Probation tracker plan robustness — 16 November 2026 MYT (unapplied, allocated)

Branch `claude/probation-lane-queues-routing-20261116` (lane E) appends `5750_probation_tracker_plan_robustness` at idx
5150 / when 1793330005450 (assigned by the build coordinator). SHA256 `5acc2142a000baade0f4e01c5345fbc1114e9cc980f3a62689004cdfc9851123`.
It re-creates the owner-owned internal `app.probation_holders_set(uuid[])` (5746) with the same rule and output and an
evaluation shape that needs no table statistics (jsonb maps instead of joins between materialised sets). No table, row,
grant or purpose-owned object changes. The installed ledgers were not read; recheck watermarks and peer claims at
admission. No installation authority.

# Probation delegation (decision 7) — 16 November 2026 MYT (unapplied, allocated)

Branch `claude/probation-lane-probation-core-20261116` (lane C, round E) appends `5749_probation_delegation` at idx 5149 /
when 1793330005449 (assigned by the build coordinator; 5747/5748 belong to the signing-runtime lane). SHA256 `a57888eba4421d3ca4b2a3fdbe55065196005cfdffa7ed011615c6cef93e9dfd`.
It adds the internal `app.probation_general_delegate(holder, subject employment, task)` and re-creates the owner-owned
`app.probation_resolve_route_unchecked` (0949 body plus one branch) and `app.probation_visible_among` (5746 body plus the
delegate branch): a general delegation with Probation explicitly ticked moves a Head of Department, PBP or GBS Review,
Approve or letter Sign step to the delegate on behalf of the holder; whole-scope delegations do not include Probation;
Line Manager and employee steps never move. No table, row, grant or purpose-owned object changes. The installed
ledgers were not read; recheck watermarks and peer claims at admission. No installation authority.

# Shared HR automation email templates — 16 November 2026 MYT (unapplied, allocated)

Branch `claude/probation-lane-screens-20261116` (lane A of the Probation Confirmation build, from
`claude/probation-confirmation-aihr-b81c70` at `faf21b686`) appends `5743_automation_email_templates` at idx 5143 /
when 1793330005443 on the board block's offset (tag T, idx T − 600, when 1793330004800 + (T − 5100)), directly above
`5740_automation_shared_definitions` (when 1793330005440). SHA256
`5b82f328178b8bc5357acb830eceffd89337e13dd563eaec8f931f1f29bce3cd`. It creates one new, empty, append-only table
(`automation_email_template_version`) with forced row security, a SELECT-only grant to `ai_hr_app` read under
`app.automation_can_configure(module)`, an owner policy, and one SECURITY DEFINER writer
`app.automation_email_template_save`; no existing object, row, grant or purpose-owned object changes (ADR
`docs/adr/2026-11-15-probation-shared-automation.md`). The tag, idx and when were assigned by the Probation build
coordinator; the installed ledgers were not read by this session. Recheck installed watermarks and peer
claims at admission; this allocation grants no installation authority.

# Personnel postings — 16 November 2026 MYT (unapplied, allocated)

Branch `claude/probation-lane-postings-20261116` (from `faf21b686` on `claude/probation-confirmation-aihr-b81c70`) appends
`5741_personnel_postings` at idx 5141 / when 1793330005441, the next slot of the board block's offset (tag T, idx T − 600,
when 1793330004800 + (T − 5100)) directly after `5740` (when 1793330005440). SHA256
`bac24f1f803408ee29db5915e69d47a72f981c45b5b6c5fee469831dcb800cb5`. It creates one new, empty table (`personnel_posting`) with the ADR-0174 company/tenant key, forced
row security, a SELECT-only grant to `ai_hr_app`, an owner policy, a deferred constraint trigger, and eleven
`app.personnel_posting_*` functions (create, edit, approve, record_movement and their authority, value and label helpers);
no existing object, row, grant or purpose-owned object changes (ADR `docs/adr/2026-11-15-probation-shared-automation.md`,
decision 4). Allocated by the Probation Confirmation build lead for lane B; peer lanes of the same build hold no claim on
5741. The installed ledgers were not read by this session; recheck installed watermarks and peer claims at admission. This
allocation grants no installation authority.

# Probation tracker at group scale, configurable maximum extensions, declined signature order — 16 November 2026 MYT (unapplied, allocated)

Branch `claude/probation-lane-probation-core-20261116` appends `5746_probation_tracker_scale_and_extensions` at idx
5146 / when 1793330005446 (assigned by the build coordinator, directly above `5745`). SHA256 `6de6b3a28d10dd05bbb6dd37a84d6a30e42e67748636514ff94c4d04330b6432`.
It gives the probation case access rule one set-based owner, `app.probation_visible_among(cases)` over
`app.probation_holders_set(employments)` and `app.probation_company_ancestors(companies)`, and re-creates the
owner-owned `app.probation_case_access` (membership of that set) and `app.probation_holders` (answered from the holder
set); it adds `app.probation_visible_case_ids()`, the tracker readers `app.probation_tracker_cases()` /
`app.probation_tracker_page(cases)`, and `app.probation_max_extensions`.
It re-creates, as `CREATE OR REPLACE` of their 0949 bodies with one comparison each changed, the owner-owned
`probation_submission_ready`, `probation_part_command`, `probation_record_effect`, `probation_commands`,
`probation_personnel_intent`, `probation_adjudicate_offline_final` and `probation_config_write_legacy_organisation` so the
maximum number of extensions is the case's pinned setting (0-2, default 2), and `probation_signing_access`,
`probation_part_command` and `probation_commands` for the owner's declined-signature order (the Line Manager's recorded
decline moves the part on; the PBP confirmation no longer gates it). Row security, grants, tables and purpose-owned
objects are unchanged. 5742 (unapplied) was edited in place to allow the maximum-extensions field; its SHA above is
updated. The installed ledgers were not read; recheck watermarks and peer claims at admission. No installation authority.

# Probation suggestion-overridden event — 16 November 2026 MYT (unapplied, allocated)

Branch `claude/probation-lane-probation-core-20261116` appends `5745_probation_outcome_override_event` at idx 5145 /
when 1793330005445 (lane C's reserved slot, directly above `5744`). SHA256 `450ad5d958411186348239940f3f16302bc17f7642a6e2e6bb3a63212a41a3ed`. It adds
`app.probation_record_override(uuid)` (SECURITY DEFINER, EXECUTE to `ai_hr_app`): in the Line Manager's submitting
transaction it records one `probation.outcome_overridden` domain_event per submission when the existing
`data.override` flag is set, with no rater text, for the shared engine's outcomeOverridden trigger. No table, row,
existing function, grant or purpose-owned object changes. The installed ledgers were not read; recheck watermarks and
peer claims at admission. No installation authority.

# Probation case at activation and Did not join — 16 November 2026 MYT (unapplied, allocated)

Branch `claude/probation-lane-probation-core-20261116` appends `5744_probation_case_at_activation` at idx 5144 / when
1793330005444 (lane C's reserved slot, directly above `5742` at when 1793330005442). SHA256 `bade792a24fe3f31bc5c8afc1a40404d8919313711a2a050b1c6083b2095494a`.
It adds the internal `app.probation_source_from_start` (a future starter's Personnel source reads the assignment that
takes effect on the start date when none is in effect today; started employments read exactly as before) and
`app.probation_did_not_join`, and replaces the owner-owned `app.probation_personnel_source_unchecked` (2111),
`app.probation_issue` and `app.probation_withdraw` (0949): nothing is issued before the start date, and a hire voided,
ended on or before its start date, or exited before it started closes as withdrawn with `closure` 'did_not_join'
(ADR `docs/adr/2026-11-15-probation-shared-automation.md`, decision 6). No table, row, grant or purpose-owned object
changes. The installed ledgers were not read; recheck watermarks and peer claims at admission. No installation authority.

# Probation settings scope: group standard and company overrides — 16 November 2026 MYT (unapplied, allocated)

Branch `claude/probation-lane-probation-core-20261116` (lane C of the Probation Confirmation build, from
`claude/probation-confirmation-aihr-b81c70` at `faf21b686`) appends `5742_probation_settings_scope` at idx 5142 / when
1793330005442 on the board block's offset (tag T, idx T − 600, when 1793330004800 + (T − 5100)), directly above
`5740` (when 1793330005440), the journal's maximum. SHA256 `5b21bd348acedd68cd3267a973a8a62ec9c4f953ff7230e078db6ce50037655c`.
It creates two new, empty tables (`probation_settings_scope_version`, append-only; `probation_settings_scope_member`,
whose (tenant_id, company_id) key keeps a company in at most one company setting) with forced row security, owner
policies, SELECT-only grants to `ai_hr_app` and the ADR-0174 composite company key; adds `app.probation_settings_*`
SECURITY DEFINER functions (authority, save, retire, refresh, internal resolution); and renames the owner-owned
`app.probation_config_write` (2111) to `app.probation_config_write_company` behind a new wrapper that refuses a direct
company settings version once a group standard is published. No existing row is rewritten: the group standard starts
absent and every company keeps its published version until an administrator publishes one (ADR
`docs/adr/2026-11-15-probation-shared-automation.md`, decision 3). No purpose-owned object changes. Lane C also holds
5744/5745 (idx 5144/5145, when 1793330005444/…445) if needed. The installed ledgers were not read by this session;
recheck installed watermarks and peer claims at admission. This allocation grants no installation authority.

# Shared HR automation definitions — 16 November 2026 MYT (unapplied, allocated)

Branch `claude/probation-confirmation-aihr-b81c70` (from local main, merged with `origin/main` at `94d2f5bbe`) appends
`5740_automation_shared_definitions` at idx 5140 / when 1793330005440 on the board block's offset (tag T, idx T − 600,
when 1793330004800 + (T − 5100)), above the journal's maximum `5680` (when 1793330005380). SHA256
`72baaa106846be4ede55607235a4555a0a0f38f6f0958183077c9e9f6dca0569`. It creates two new, empty, append-only tables
(`automation_workflow_version`, `automation_routing_version`) with forced row security, SELECT-only grants to `ai_hr_app`,
owner policies, and six `app.automation_*` SECURITY DEFINER functions (authority, two saves, two reference reads); no
existing object, row, grant or purpose-owned object changes (ADR `docs/adr/2026-11-15-probation-shared-automation.md`).
A scan of the 600 most recently committed origin heads on 16 November 2026 found claims on tags 5690
(`claude/fb-4604dccc-r3`), 5695 (`claude/fb-511aa74a-rehired`) and 5700–5724 (`claude/rea-web-app-reconstruction-2c12ee`,
when up to 1793330005424), none on 5725–5799 or when 1793330005425–1793330005499; older 9xxx draft numbers on stale
`claude/bulkjob-*` heads are already integrated under 50xx/51xx tags. If the recruitment lane is installed first this
entry still sorts above it. The installed ledgers were not read by this session; recheck installed watermarks and peer
claims at admission. This allocation grants no installation authority.

# Board 4604dccc revision 4: the latest saved correction controls the SQL readers — 16 November 2026 MYT (unapplied, allocated)

Branch `claude/fb-4604dccc-r4-latest-correction` (from `origin/main` = `origin/alpha` at `9d32dfab1`) appends
`5696_information_correction_latest_saved` at idx 5096 / when 1793330005396, the board block's offset (tag T, idx
T − 600, when 1793330004800 + (T − 5100)) directly after `5695` (when 1793330005395). The coordinator read the installed
ledgers on staging and production on 16 November 2026 (853 rows each, maximum when 1793330005395) and found no origin
claim on tags 5696–5699; the recruitment lane holds 5700 and above at when 1793330005400 and above. SHA256
`235b556dd8c67cdecc2b5bda3859a627ef9a6f719766e36ca97b041fe1258f3e`. It re-creates, from each installed definition (owner, signature, SECURITY DEFINER, SET options, grants
and earlier rewrites kept), the owner-owned readers `app.company_org_employment_company(uuid,date)` (2126),
`app._personnel_employment_tags(uuid[],date)`, `app.personnel_overview_facts(date,uuid[])`,
`app.personnel_overview_filter_fields(date,uuid[])` (5121), `app.personnel_overview_narrow_rows(date,uuid[])` (5010,
rewritten by 5012) and `app.information_report_records(text,uuid,text)` (0698): a correction's before-image is read
only from a correction saved after the one in force on the day. Each is checked for the migration owner and the exact
reviewed before-image read first; no table, grant, policy, purpose-owned object or row changes. The approved upgrade tail
pin and hash (`test/helpers/approved-upgrade.ts`, `test/tenant-company-fk-upgrade.test.ts`) carry the tag. Recheck the
installed watermarks and peer claims at admission; this allocation grants no installation authority.

# Board 4604dccc revision 3: payslip snapshots from recorded history — 15 November 2026 MYT (unapplied, allocated)

Branch `claude/fb-4604dccc-r3` (from `origin/main` = `origin/alpha` at `94d2f5bbe`) appends
`5690_information_payslip_snapshot_from_history` at idx 5090 / when 1793330005390, the board block's offset (tag T, idx
T − 600, when 1793330004800 + (T − 5100)) above `5680` (when 1793330005380), the journal's maximum and the staging
watermark read on 15 November 2026 (851 ledger rows). SHA256 `c0ea9c5f84f2dca7466aabdffb2d47d8af6ebd671add371ee49f00d93aedb892`. It replaces the owner-owned functions
`app.preserve_information_payroll(uuid)` and `app.information_payroll_ready(uuid)` (0698, 0873, rewritten by 5055); no
table, grant, policy or row changes. `5695` is reserved for board 511aa74a (Rehired) and must install after this entry.
A scan of the 500 most recently active origin heads on 15 November 2026 found no claim on tags 5681–5699; the
recruitment lane holds 5700–5721 at when 1793330005400 and above. Recheck the installed watermarks and peer claims at
admission; this allocation grants no installation authority.

# Board 511aa74a: Rehired links a new employment period to the previous one — 15 November 2026 MYT (unapplied, allocated)

Branch `claude/fb-511aa74a-rehired` (from `origin/main` at `94d2f5bbe`, equal to `origin/alpha`) appends
`5695_employment_rehire_link` at idx 5095 / when 1793330005395, the coordinator-reserved slot of the board block's offset
(tag T, idx T − 600, when 1793330004800 + (T − 5100)) above `5680` (when 1793330005380), the journal's maximum on main;
5690 is reserved for board 4604dccc. SHA256 `58e9b0b1f01d0f03e2815ee43152e0bd0137114f7cdf1d79ace22ccb899407d6`. It adds the nullable
`employment.rehired_from_employment_id` (no default, no backfill; composite same-tenant foreign key, not-self CHECK and the
partial unique index `employment_rehired_from_uq` on live rows), the owner-owned guard `app.employment_rehire_link_guard()`
on two `employment` triggers (only the rehire command writes the column, once), widens `employment_void_complete_ck` so a
void may name the rehire link instead of an import attempt, replaces the owner-owned 0676 trigger function
`app.employment_void_guard()` with one added branch for the rehire Roll Back, and adds three SECURITY DEFINER functions
with EXECUTE for `ai_hr_app` only: `app.employment_rehire_rollback_blockers(uuid)`, `app.employment_rehire_rollback(uuid,text)`
and `app.employment_rehire_person_state(uuid,date)`. `employment` keeps its row security and table-level grants (0001),
which cover the new column. No purpose-owned object, policy or existing row changes. The approved upgrade tail pin, its hash
and the populated null-column proof (`test/helpers/approved-upgrade.ts`, `test/tenant-company-fk-upgrade.test.ts`) carry
the tag. Tags 5681–5699 were unclaimed on the 500 most recently active origin heads on 15 November 2026 (coordinator scan);
the installed ledgers were not read by this session. Recheck the installed watermarks and peer claims at admission; this
allocation grants no installation authority.

# Board 4604dccc: payroll history binds to the company of its month — 15 November 2026 MYT (unapplied, allocated)

Branch `claude/board-4604dccc-effective-date-20261115` (from `origin/alpha` at `1299e6724`, equal to `origin/main`) appends
`5680_payroll_history_dated_company` at idx 5080 / when 1793330005380, the next slot of the board block's offset (tag T,
idx T − 600, when 1793330004800 + (T − 5100)) directly after `5660` (when 1793330005360), the journal's maximum. SHA256
`664b422a2a2128357932b0e0b036fa69ad731eb6c31aa6c4a8ce2a5b6e080faf`. It replaces only the owner-owned trigger function `app.payroll_history_bind_record()` (0602) so a payroll history
record binds when the employment is in that company today or a live dated assignment places it there during the
record's month; no table, grant, policy, purpose-owned object or row changes. A scan of the 500 most recently updated
origin heads on 15 November 2026 found no claim on tags 5661–5699 or when 1793330005361–1793330005399; the recruitment
lane on `claude/rea-web-app-reconstruction-2c12ee` holds tags 5700–5721 at when 1793330005400 and above, so if it is
installed first this entry must move above it. The installed ledgers were not read by this session. Recheck the
installed watermarks and peer claims at admission; this allocation grants no installation authority.

# Statutory follow-ups: EPF Bonus 2012 on the default BONUS pay item — 14 November 2026 MYT (unapplied, allocated)

Branch `claude/statutory-followups-20261114` (from `origin/main` at `e197b8c07`, merged with `origin/main` at `9b4f22c09`) appends
`5660_pay_component_bonus_epf_bonus_2012` at idx 5060 / when 1793330005360, the next slot of the board block's offset
(tag T, idx T − 600, when 1793330004800 + (T − 5100)) directly after `5640` (when 1793330005340), which is the
journal's maximum `when`. SHA256 `b61c1f10cf2016da97ad257cdbd7b6f8ad8daf261a322fa5260dc0c54f6b6ddf`. It is one
`UPDATE public.pay_component SET epf_bonus_2012 = true` on rows with code `BONUS` still in the seeded shape
(allowance; EPF, PCB yes; SOCSO/EIS, non-payable no; no PCB remuneration type or exemption code; not yet ticked),
plus a NOTICE count; no DDL, function, grant or policy change. A scan of every committed journal on the 4,211
origin heads that day (469 distinct journals) found no claim on tags 5641–5999 or when 1793330005341–1793330009819
(the only higher entries are 10 November drafts with tags 9xxx). The live staging ledger was not read by this
session (operator access was not granted to it); `test/migration-installed-watermark.test.ts` records staging at
when 1793330004790 and production at 1793330001700, both below this entry. Recheck the installed ledgers and peer
claims at admission; this allocation grants no installation authority.

# Recruitment block renumbered above main's 5400–5640 block — 14 November 2026 MYT (unapplied)

Branch `claude/rea-web-app-reconstruction-2c12ee` merged `origin/main` (`9b4f22c09`), whose journal now ends at
idx 5040 / when 1793330005340 (`5640_lifecycle_v9_email_hold_company_tenant`; the 5400–5640 rewards and lifecycle block).
That block sorts ABOVE the Recruitment block reserved below (`5200`–`5220` at idx 4600–4620 / when
1793330004900–1793330004920): an installation that applies main's block first would hold an applied watermark above every
Recruitment timestamp, and drizzle silently skips an entry whose `when` is not greater than the latest applied
`created_at`. The block is renumbered above main's maximum, in its original order, keeping main's offset convention (tag T,
idx T−600, when 1793330000000+(T−300)): `52NN_<name>` → `57NN_<name>`, idx 4600+NN → 5100+NN, when 1793330004900+NN →
1793330005400+NN (NN = 00–20). Files moved with `git mv`; the journal keeps main's entries byte-for-byte and appends the
block after `5640`. `5700`–`5713` keep their SQL bytes; in `5714`–`5720` only comments that name sibling migrations, and
`5719`'s precondition exception text, now name the new numbers. The earlier entries below (including the 12 November
renumber and the slice 14–19 reservations) are history and are not rewritten.

| Old file | Old idx | Old when | New file | New idx | New when |
| --- | --- | --- | --- | --- | --- |
| `5200_recruiting_partner_role` | idx 4600 | when 1793330004900 | `5700_recruiting_partner_role` | idx 5100 | when 1793330005400 |
| `5201_recruitment_core` | idx 4601 | when 1793330004901 | `5701_recruitment_core` | idx 5101 | when 1793330005401 |
| `5202_recruitment_team_interviews` | idx 4602 | when 1793330004902 | `5702_recruitment_team_interviews` | idx 5102 | when 1793330005402 |
| `5203_recruitment_offers_hire_handoff` | idx 4603 | when 1793330004903 | `5703_recruitment_offers_hire_handoff` | idx 5103 | when 1793330005403 |
| `5204_recruitment_requisitions` | idx 4604 | when 1793330004904 | `5704_recruitment_requisitions` | idx 5104 | when 1793330005404 |
| `5205_recruitment_candidate_privacy` | idx 4605 | when 1793330004905 | `5705_recruitment_candidate_privacy` | idx 5105 | when 1793330005405 |
| `5206_recruitment_report_indexes` | idx 4606 | when 1793330004906 | `5706_recruitment_report_indexes` | idx 5106 | when 1793330005406 |
| `5207_recruitment_referrals` | idx 4607 | when 1793330004907 | `5707_recruitment_referrals` | idx 5107 | when 1793330005407 |
| `5208_recruitment_careers_page` | idx 4608 | when 1793330004908 | `5708_recruitment_careers_page` | idx 5108 | when 1793330005408 |
| `5209_recruitment_tasks` | idx 4609 | when 1793330004909 | `5709_recruitment_tasks` | idx 5109 | when 1793330005409 |
| `5210_recruitment_agencies` | idx 4610 | when 1793330004910 | `5710_recruitment_agencies` | idx 5110 | when 1793330005410 |
| `5211_recruitment_screening` | idx 4611 | when 1793330004911 | `5711_recruitment_screening` | idx 5111 | when 1793330005411 |
| `5212_recruitment_background_checks` | idx 4612 | when 1793330004912 | `5712_recruitment_background_checks` | idx 5112 | when 1793330005412 |
| `5213_recruitment_talent_pools_blocked_list` | idx 4613 | when 1793330004913 | `5713_recruitment_talent_pools_blocked_list` | idx 5113 | when 1793330005413 |
| `5214_recruitment_consume_invitation_access_lock` | idx 4614 | when 1793330004914 | `5714_recruitment_consume_invitation_access_lock` | idx 5114 | when 1793330005414 |
| `5215_recruitment_custom_fields` | idx 4615 | when 1793330004915 | `5715_recruitment_custom_fields` | idx 5115 | when 1793330005415 |
| `5216_recruitment_position_templates` | idx 4616 | when 1793330004916 | `5716_recruitment_position_templates` | idx 5116 | when 1793330005416 |
| `5217_recruitment_import_export` | idx 4617 | when 1793330004917 | `5717_recruitment_import_export` | idx 5117 | when 1793330005417 |
| `5218_recruitment_waiting_limits` | idx 4618 | when 1793330004918 | `5718_recruitment_waiting_limits` | idx 5118 | when 1793330005418 |
| `5219_recruitment_interview_setup` | idx 4619 | when 1793330004919 | `5719_recruitment_interview_setup` | idx 5119 | when 1793330005419 |
| `5220_recruitment_candidate_email` | idx 4620 | when 1793330004920 | `5720_recruitment_candidate_email` | idx 5120 | when 1793330005420 |

Survey (read-only): 7,589 refs, 596 distinct committed journal blobs and the working trees of all 214 registered worktrees
found no claim on tags 5650–5899, idx 5050–5300 or when 1793330005350–1793330005600. A recheck while renumbering (7,675 refs,
217 worktree journals) found one later claim in that range, below this block: `5660_pay_component_bonus_epf_bonus_2012` at
idx 5060 / when 1793330005360 (branches `claude/statutory-followups-20261114` and `claude/board-trio-rc-20261114`, committed
14 November). Nothing claims 5700–5720, idx 5100–5120 or when 1793330005400–1793330005420; the block sorts above 5660 whichever
merges first (if this block reached an installation before 5660, 5660 would then sit below that watermark: release
coordination must keep 5660 first or renumber it). `test/migration-installed-watermark.test.ts`
lists no pending blocks; its rules hold: every pending entry is above staging's watermark 1793330004790 and the reserved 5100–5112
and 5122 (when up to 1793330004822), with strictly increasing `when` in journal order. PRECONDITION: `5700`–`5720` apply after
`5640` (and after every entry of main's block, and after `5660` where it ships) wherever they are installed. The block is unapplied outside throwaway and CI
databases and the branch author's local render database (which must be rebuilt, not upgraded: its ledger holds the 52NN
timestamps). Recheck peer claims, the published baseline and the target's ordered applied ledger before admission. The
renumber grants no installation authority.

# Recruitment slice 19 — 14 November 2026 MYT (unapplied)

Branch `claude/rea-web-app-reconstruction-2c12ee` reserves, after the slice 18 entry, `5220_recruitment_candidate_email` at
idx 4620 / when 1793330004920. A read-only survey of the already-fetched refs (7,673 refs, 4,225 distinct tips; no commit touches a
`5220_` file and no committed journal adds idx 4620 or this timestamp; no new fetch) and the working trees of all 214 registered
worktrees (all journals readable) found no `5220_` migration file and no claim of this name, position or timestamp. WATERMARK RISK:
`origin/main` and `origin/alpha` now end at idx 5040 / when 1793330005340 (5400–5640, rewards and lifecycle), ABOVE this whole
recruitment block (5200–5220 at 4600–4620): an installation that applies those first would see every recruitment timestamp as lower
than its applied watermark, which can be silently skipped. Re-allocate or confirm the block against the target's ordered applied
ledger before admission. 5220 adds three tables (`recruitment_candidate_email_setting`, `recruitment_candidate_email_template`:
administrator-only writes, job-team read; `recruitment_candidate_email`: frozen per-e-mail delivery rows queued by the service or the
careers definers), the app-schema `recruitment_candidate_email_receipt_pending` with a deferred settle check, guard triggers, an
AFTER INSERT trigger on `recruitment_careers_application`, owner-only sweep functions (claim, target, start, finish, purge), the
hourly-cap count, the careers receipt source and queue definers, and restates `app.recruitment_destroy_candidate` (5217 body byte for
byte) and `app.recruitment_delete_company_setup` (5219 body byte for byte) with added steps only. No index or constraint is added to an
existing table. 5200–5219 are unapplied outside throwaway databases, CI and the branch author's local render database. Recheck peer
claims, the published baseline and the ordered applied ledger before admission. The reservation grants no installation authority.

# Recruitment slice 18 — 12 November 2026 MYT (unapplied)

Branch `claude/rea-web-app-reconstruction-2c12ee` reserves, after the slice 17 entry, `5219_recruitment_interview_setup` at
idx 4619 / when 1793330004919. A read-only survey of the already-fetched refs (7,576 refs, 4,176 distinct tips; no commit touches a
`5219_` file; 1,195 distinct committed journal blobs and 768 committed allocation-document blobs; no new fetch) and the working trees of
all 210 registered worktrees (all journals readable) found no `5219_` migration file and no claim of this name, position or timestamp.
`origin/main` and `origin/alpha` end at idx 4530 / when 1793330004830, below this block; recheck the target's applied watermark before
admission (a lower timestamp can be silently skipped). 5219 adds six tables (`recruitment_interviewer_group`,
`recruitment_interviewer_group_member`, `recruitment_interview_question`, `recruitment_interview_question_link`,
`recruitment_interview_address`, `recruitment_interview_room`: administrator-only writes), `recruitment_interview.address_id` and
`.room_id` with composite keys, a CHECK and a btree_gist exclusion constraint (`recruitment_interview_room_no_overlap`: a room is never
booked for two overlapping, non-cancelled interviews), two partial indexes on `recruitment_interview`, the immutable
`app.recruitment_interview_period`, `app.recruitment_user_in_company`, four guard functions, and restates
`app.recruitment_delete_company_setup` (5218 body byte for byte) with one added block; `app.recruitment_destroy_candidate` is unchanged
(the set-up holds no personal data). PRECONDITION: `recruitment_interview` is empty wherever 5219 applies; 5200–5218 are unapplied
outside throwaway databases, CI and the branch author's local render database. Recheck peer claims, the published baseline and the
ordered applied ledger before admission. The reservation grants no installation authority.

# Recruitment slice 17 — 12 November 2026 MYT (unapplied)

Branch `claude/rea-web-app-reconstruction-2c12ee` reserves, after the slice 16 entry, `5218_recruitment_waiting_limits` at
idx 4618 / when 1793330004918. A read-only survey of the already-fetched refs (7,561 refs; no commit touches a `5218_` file; no new
fetch) and the working trees of all 204 registered worktrees (all journals readable) found no `5218_` migration file and no claim of
this name, position or timestamp. `origin/main` and `origin/alpha` end at idx 4530 / when 1793330004830, below this block; recheck the
target's applied watermark before admission (a lower timestamp can be silently skipped). 5218 adds one table
(`recruitment_stage_waiting_rule`: per-stage reminder and suggest-archiving thresholds, administrator-only writes, team read), its guard
trigger, one partial index on `recruitment_application_event` (application, stage entered, time) and restates
`app.recruitment_delete_company_setup` (5217 body byte for byte) with one added step; `app.recruitment_destroy_candidate` is unchanged
(the rules hold no personal data). 5200–5217 are unapplied outside throwaway databases, CI and the branch author's local render
database. Recheck peer claims, the published baseline and the ordered applied ledger before admission. The reservation grants no
installation authority.

# Recruitment slice 16 — 12 November 2026 MYT (unapplied)

Branch `claude/rea-web-app-reconstruction-2c12ee` reserves, after the slice 15 entry, `5217_recruitment_import_export` at
idx 4617 / when 1793330004917. A read-only survey of the already-fetched refs (4,156 distinct ref tips, 577 distinct committed
journal blobs; no new fetch), the working trees of all 190 registered worktrees (all journals readable) and 399 committed
allocation-document blobs found no `5217_` migration file and no claim of this name, position or timestamp. `origin/main` and
`origin/alpha` end at idx 4527 / when 1793330004827, below this block; recheck the target's applied watermark before admission (a
lower timestamp can be silently skipped). 5217 adds the bulk-job kind `recruitment_candidate_import`, six tables
(`recruitment_candidate_import`, `recruitment_candidate_import_row`, `recruitment_to_assign`, `recruitment_candidate_import_note`,
`recruitment_export_template`, `recruitment_import_preview_quota`), one SELECT policy on `recruitment_candidate` (To assign candidates
for the company's operators) and an owner-bound probe policy on `recruitment_application`, an AFTER INSERT trigger on
`recruitment_application` that clears the To assign marker, guard triggers, `app.recruitment_candidate_duplicate_flags` and
`app.recruitment_settle_candidate_import`, and restates
`app.recruitment_destroy_candidate` (5215 body byte for byte) and `app.recruitment_delete_company_setup` (5216 body byte for byte)
with added steps only. 5200–5216 are unapplied outside throwaway databases, CI and the branch author's local render database.
Recheck peer claims, the published baseline and the ordered applied ledger before admission. The reservation grants no
installation authority.

# Recruitment slice 15 — 12 November 2026 MYT (unapplied)

Branch `claude/rea-web-app-reconstruction-2c12ee` reserves, after the slice 14 entry, `5216_recruitment_position_templates` at
idx 4616 / when 1793330004916. A read-only survey of the already-fetched refs (7,532 refs, 4,153 distinct commits, 576 distinct
committed journal blobs; no new fetch), the working trees of all 189 registered worktrees (all journals readable) and 398
committed allocation-document blobs found no `5216_` migration file and no claim of this name, position or timestamp.
`origin/main` and `origin/alpha` end at idx 4527 / when 1793330004827, below this block; recheck the target's applied watermark
before admission (a lower timestamp can be silently skipped). 5216 adds two tables (`recruitment_position_template` and
`recruitment_position_template_value`), `recruitment_company_setting.position_templates_enabled`,
`recruitment_job_opening.created_from_template_id` (foreign key setting only that column to NULL on a template delete) and
`recruitment_job_opening.interview_plan_form_ids`, three guard triggers, and restates `app.recruitment_delete_company_setup`
(5215 body byte for byte) with added steps only; `app.recruitment_destroy_candidate` is unchanged (templates hold no personal
data). 5200–5215 are unapplied outside throwaway databases, CI and the branch author's local render database. Recheck peer
claims, the published baseline and the ordered applied ledger before admission. The reservation grants no installation authority.

# Recruitment slice 14 — 12 November 2026 MYT (unapplied)

Branch `claude/rea-web-app-reconstruction-2c12ee` reserves, after the renumbered block's `5214` entry,
`5215_recruitment_custom_fields` at idx 4615 / when 1793330004915. A read-only survey of the already-fetched refs (7,525 refs,
4,150 distinct commits, 575 distinct committed journal blobs; no new fetch), the working trees of all 187 registered worktrees
(all journals readable) and 397 committed allocation-document blobs found no `5215_` migration file and no claim of this name,
position or timestamp. `origin/main` and `origin/alpha` end at idx 4527 / when 1793330004827, below this block; recheck the
target's applied watermark before admission (a lower timestamp can be silently skipped). 5215 adds five tables
(`recruitment_custom_field`, `recruitment_custom_field_option`, `recruitment_candidate_custom_value`, the operator-only
`recruitment_candidate_custom_restricted` and `recruitment_job_custom_value`), their guards and owner-bound removal and
company-delete policies, and restates `app.recruitment_destroy_candidate` and `app.recruitment_delete_company_setup` (5213
bodies byte for byte) with added steps only. 5200–5214 are unapplied outside throwaway databases, CI and the branch author's
local render database. Recheck peer claims, the published baseline and the ordered applied ledger before admission. The
reservation grants no installation authority.

# Recruitment block renumbered — 12 November 2026 MYT (unapplied)

Branch `claude/rea-web-app-reconstruction-2c12ee` merged `origin/main` at `2a2495919` (`origin/alpha` was the same
commit at fetch). Main's journal ends at idx 4527 / when 1793330004827 (`5127_import_log_actor_labels`), so the
Recruitment block's earlier reservations below (`4400`–`4413` at idx 3800–3813 / when 1793330004100–1793330004113)
sat below the applied watermark of every installation that has main's later entries: drizzle compares each entry's
`when` with the latest applied `created_at` and silently skips a lower one. The block is renumbered above main's
maximum, in its original order, with every SQL file's bytes unchanged (`git mv` only); the journal keeps main's
entries byte-for-byte and appends the block after them. The earlier entries below are history and are not rewritten.

| Old file | Old idx | Old when | New file | New idx | New when |
| --- | --- | --- | --- | --- | --- |
| `4400_recruiting_partner_role` | idx 3800 | when 1793330004100 | `5200_recruiting_partner_role` | idx 4600 | when 1793330004900 |
| `4401_recruitment_core` | idx 3801 | when 1793330004101 | `5201_recruitment_core` | idx 4601 | when 1793330004901 |
| `4402_recruitment_team_interviews` | idx 3802 | when 1793330004102 | `5202_recruitment_team_interviews` | idx 4602 | when 1793330004902 |
| `4403_recruitment_offers_hire_handoff` | idx 3803 | when 1793330004103 | `5203_recruitment_offers_hire_handoff` | idx 4603 | when 1793330004903 |
| `4404_recruitment_requisitions` | idx 3804 | when 1793330004104 | `5204_recruitment_requisitions` | idx 4604 | when 1793330004904 |
| `4405_recruitment_candidate_privacy` | idx 3805 | when 1793330004105 | `5205_recruitment_candidate_privacy` | idx 4605 | when 1793330004905 |
| `4406_recruitment_report_indexes` | idx 3806 | when 1793330004106 | `5206_recruitment_report_indexes` | idx 4606 | when 1793330004906 |
| `4407_recruitment_referrals` | idx 3807 | when 1793330004107 | `5207_recruitment_referrals` | idx 4607 | when 1793330004907 |
| `4408_recruitment_careers_page` | idx 3808 | when 1793330004108 | `5208_recruitment_careers_page` | idx 4608 | when 1793330004908 |
| `4409_recruitment_tasks` | idx 3809 | when 1793330004109 | `5209_recruitment_tasks` | idx 4609 | when 1793330004909 |
| `4410_recruitment_agencies` | idx 3810 | when 1793330004110 | `5210_recruitment_agencies` | idx 4610 | when 1793330004910 |
| `4411_recruitment_screening` | idx 3811 | when 1793330004111 | `5211_recruitment_screening` | idx 4611 | when 1793330004911 |
| `4412_recruitment_background_checks` | idx 3812 | when 1793330004112 | `5212_recruitment_background_checks` | idx 4612 | when 1793330004912 |
| `4413_recruitment_talent_pools_blocked_list` | idx 3813 | when 1793330004113 | `5213_recruitment_talent_pools_blocked_list` | idx 4613 | when 1793330004913 |
| (new) | | | `5214_recruitment_consume_invitation_access_lock` | idx 4614 | when 1793330004914 |

`5214` is new: `5201` restates `app.consume_invitation` from its 0611 body (adding `recruiting_partner` to guard
A), and main's `5000_access_reader_writer_core` has since restated the same function with the exclusive Access lock.
Now that `5201` applies after `5000` it would drop that lock, so `5214` restates `5000`'s definition byte-for-byte
except guard A's role list. No other function, constraint or table the block restates was changed by main's
migrations after the branch's base `f07f32dcd`.

Survey (read-only, after `git fetch origin main alpha`): 4,140 remote refs (2,904 distinct commits, 449 distinct
committed journal blobs, 365 distinct committed allocation-document blobs) and the working trees of all 289 registered
worktrees. No ref or worktree has a `52NN_` migration file, a journal entry at idx 4600–4699 or when
1793330004900–1793330004999, or an allocation claim on them; allocation documents mention 1793330004999 only as the
upper end of a free range. `test/migration-installed-watermark.test.ts` reserves 5100–5112 and 5122 (when up to
1793330004822) above staging's watermark 1793330004790; this block sits above those and above main's maximum. The
block is unapplied outside throwaway and CI databases and the branch author's local render database (which must be
rebuilt, not upgraded: its ledger holds the old timestamps). Recheck peer claims and the ordered applied ledger of the
target before admission. The renumber grants no installation authority.

# Recruitment slice 13 — 12 November 2026 MYT (unapplied)

Branch `claude/rea-web-app-reconstruction-2c12ee` reserves, after its slice 12 entry,
`4413_recruitment_talent_pools_blocked_list` at idx 3813 / when 1793330004113. A read-only survey of the
already-fetched refs (7,520 refs, 575 distinct committed journal blobs; no new fetch), 286 registered
worktrees (all journals readable) and 397 committed allocation-document blobs found no claim of this
name, position or timestamp and no `4413_` migration file. `origin/main` and `origin/alpha` both end at
idx 4527 / when 1793330004827, above this block, so whichever lands later must be checked against the
applied watermark; a lower timestamp can be silently skipped. 4413 adds seven tables
(`recruitment_talent_pool`, `recruitment_talent_pool_share`, `recruitment_talent_pool_member`,
`recruitment_blocked_entry`, the administrator-only `recruitment_blocked_entry_restricted`,
`recruitment_blocked_history` and `recruitment_application_review_mark`), the owner-only context marker
`app.recruitment_blocked_context`, marker-bound owner policies (including SELECT on
`recruitment_application`, `recruitment_candidate` and `recruitment_candidate_restricted`), a deferred
matching trigger and an `applied_at` stamp trigger on `recruitment_application`, added review-mark
triggers on `recruitment_application`, `recruitment_offer` and `recruitment_hire_handoff` (the earlier
guards are untouched), restates `app.recruitment_destroying` (4405, reading the marker with
`txid_current_if_assigned()`), and restates `app.recruitment_destroy_candidate` and
`app.recruitment_delete_company_setup` (4412 bodies) with added steps only; 4400–4412 are unapplied outside throwaway databases and CI. Recheck peer claims, the
published baseline and the ordered applied ledger before admission. The reservation grants no
installation authority.

# Recruitment slice 12 — 12 November 2026 MYT (unapplied)

Branch `claude/rea-web-app-reconstruction-2c12ee` reserves, after its slice 11 entry,
`4412_recruitment_background_checks` at idx 3812 / when 1793330004112. A read-only survey of the
already-fetched refs (7,516 refs, 575 distinct committed journal blobs; no new fetch), 315 registered
worktrees (298 readable journals) and 397 committed allocation-document blobs found no claim of this
name, position or timestamp and no `4412_` migration file. Peers above this block still exist (the
peer timestamp maximum is 1793330099990; `origin/main` ends at when 1793330004790 and `origin/alpha`
at 1793330004827), so whichever lands later must be checked against the applied watermark; a lower
timestamp can be silently skipped. 4412 adds five tables (`recruitment_background_check_type`,
`recruitment_background_check`, `recruitment_background_check_type_link`, and the operator-only
`recruitment_background_check_detail` and `recruitment_background_check_file`), their guards, the
invoker stage-rule and candidate-lock helpers, owner-bound removal and company-delete policies on the
new tables, and restates `app.recruitment_destroy_candidate` and `app.recruitment_delete_company_setup`
(4411 bodies) with added steps only; 4400–4411 are unapplied outside throwaway databases and CI.
Recheck peer claims, the published baseline and the ordered applied ledger before admission. The
reservation grants no installation authority.

# Recruitment slice 11 — 11 November 2026 MYT (unapplied)

Branch `claude/rea-web-app-reconstruction-2c12ee` reserves, after its slice 10 entry,
`4411_recruitment_screening` at idx 3811 / when 1793330004111. A fresh read-only survey after
`git fetch origin` of 7,437 refs (564 distinct committed journal blobs), 296 registered worktrees
(279 readable journals) and 386 committed allocation-document blobs found no claim of this name,
position or timestamp and no `4411_` migration file. Peers above this block still exist (the peer
timestamp maximum is 1793330099990; `origin/main` ends at when 1793330004500 and `origin/alpha` at
1793330004790), so whichever lands later must be checked against the applied watermark; a lower
timestamp can be silently skipped. 4411 adds two tables (`recruitment_screening_request`,
`recruitment_screening_answer`), their guards, owner-bound removal, company-delete and automatic-closing
policies on the new tables, an owner-only read policy on `recruitment_job_member` bound to a
transaction-local setting, the write-free `app.recruitment_job_hiring_managers` definer, two owner-run
closing triggers (on `recruitment_application` state and on `recruitment_job_member`), and restates
`app.recruitment_destroy_candidate` and `app.recruitment_delete_company_setup` (4410 bodies) with
added steps only; 4400–4410 are unapplied outside throwaway databases and CI. Recheck peer claims,
the published baseline and the ordered applied ledger before admission. The reservation grants no
installation authority.

# Recruitment slice 10 — 11 November 2026 MYT (unapplied)

Branch `claude/rea-web-app-reconstruction-2c12ee` reserves, after its slice 9 entry,
`4410_recruitment_agencies` at idx 3810 / when 1793330004110. A fresh read-only survey after
`git fetch --prune origin` of 4,076 remote refs (435 distinct committed journal blobs), 283
registered worktrees (264 readable journals) and 352 committed allocation-document blobs found no
claim of this name, position or timestamp and no `4410_` migration file (the combined-release
block's allocation documents name idx 4410 / when 1793330004710 for `5010_employee_import_staged_job`,
a different position and timestamp). Peers above this block still exist (the peer timestamp maximum
is 1793330099956, and `origin/main` ends at when 1793330004500), so whichever lands later must be
checked against the applied watermark; a lower timestamp can be silently skipped. 4410 adds nine
tables (`recruitment_agency_tag`, `recruitment_agency`, `recruitment_agency_tag_link`,
`recruitment_agency_contract`, `recruitment_agency_contract_terms` — the fee rate and contract file,
administrators only — `recruitment_agency_contract_user`, `recruitment_agency_consultant`,
`recruitment_job_agency_contract`, `recruitment_agency_submission`), three private owner-only tables
(`app.recruitment_agency_submission_match`, `app.recruitment_agency_attempt`,
`app.recruitment_agency_clear_marker`), their guards, owner-only context-marker read policies on four
of them, the internal check (owner-only) with its always-counting entry point, an owner-run submission guard,
the link, clearing and application-agency definer functions, and restates `app.recruitment_destroy_candidate` (4408 body) and
`app.recruitment_delete_company_setup` (4409 body) with added steps only; 4400–4409 are unapplied
outside throwaway databases and CI. Recheck peer claims, the published baseline and the ordered
applied ledger before admission. The reservation grants no installation authority.

# Recruitment slice 9 — 11 November 2026 MYT (unapplied)

Branch `claude/rea-web-app-reconstruction-2c12ee` reserves, after its slice 8 entry,
`4409_recruitment_tasks` at idx 3809 / when 1793330004109. A fresh read-only survey after
`git fetch --prune origin` of 4,069 remote refs (435 distinct committed journal blobs), 283
registered worktrees (265 readable journals) and 351 committed allocation-document blobs found no
claim of this name, position or timestamp and no `4409_` migration file. Peers above this block
still exist (the peer timestamp maximum is 1793330099956), so whichever lands later must be
checked against the applied watermark; a lower timestamp can be silently skipped. 4409 adds one
table (`recruitment_task_read_marker`: a user's own "read up to" time per company and update
category, forced row security, no DELETE grant), its guard, ten indexes on earlier recruitment
tables for the live task and update reads, and restates `app.recruitment_delete_company_setup`
(4408 body) with one added step; 4400–4408 are unapplied outside throwaway databases and CI.
Recheck peer claims, the published baseline and the ordered applied ledger before admission. The
reservation grants no installation authority.

# Recruitment slice 8 — 11 November 2026 MYT (unapplied)

Branch `claude/rea-web-app-reconstruction-2c12ee` reserves, after its slice 7 entry,
`4408_recruitment_careers_page` at idx 3808 / when 1793330004108. A fresh read-only survey
after `git fetch --prune origin` of 4,063 remote refs (436 distinct committed journal blobs),
283 registered worktrees (266 readable journals) and 351 committed allocation-document blobs
found no claim of this name, position or timestamp. Peers above this block still exist (the
peer timestamp maximum is 1793330099956), so whichever lands later must be checked against
the applied watermark; a lower timestamp can be silently skipped. 4408 adds three tables
(`recruitment_careers_site`, `recruitment_careers_notice`, `recruitment_careers_application`),
two private tables (`app.recruitment_careers_context`, `app.recruitment_careers_attempt`), two
job columns and one consent column, drops NOT NULL from five author columns of earlier
recruitment tables (guarded so only the careers submission writes a NULL author), adds
owner-only marker-bound policies on nine earlier recruitment tables (plus owner-only
public-row read policies on job openings and notices), the careers definer functions and an
owner-only scheduled prune, and restates `app.recruitment_destroy_candidate` (4407 body) and
`app.recruitment_delete_company_setup` (4405 body) with one added step each; 4400–4407 are
unapplied outside throwaway databases and CI. Recheck peer claims, the published baseline and
the ordered applied ledger before admission. The reservation grants no installation authority.

# Recruitment slice 7 — 11 November 2026 MYT (unapplied)

Branch `claude/rea-web-app-reconstruction-2c12ee` reserves, after its slice 6 entry,
`4407_recruitment_referrals` at idx 3807 / when 1793330004107. A fresh read-only survey
after `git fetch --prune origin` of 4,035 remote refs (436 distinct committed journal blobs),
277 registered worktrees (264 readable journals; the only match is this branch's own) and
350 committed allocation-document blobs found no claim of this name, position or timestamp
(four allocation blobs match the digits only inside SHA-256 hashes). Peers above this block
still exist (the peer timestamp maximum is 1793330099956; one peer renumbering proposes
`5055_payroll_history_staged_job` at idx 4455 / when 1793330004755), so whichever lands later
must be checked against the applied watermark; a lower timestamp can be silently skipped.
4407 adds one table (`recruitment_referral`), two private tables
(`app.recruitment_referral_context`, `app.recruitment_referral_attempt`), two columns, owner-only marker-bound policies on eight
earlier recruitment tables, the referral definer functions, and restates 4405's
`app.recruitment_destroy_candidate` with one added step; 4400–4406 are unapplied outside
throwaway databases and CI. Recheck peer claims, the published baseline and the ordered
applied ledger before admission. The reservation grants no installation authority.

# Recruitment slice 6 — 10 November 2026 MYT (unapplied)

Branch `claude/rea-web-app-reconstruction-2c12ee` reserves, after its slice 5 entry,
`4406_recruitment_report_indexes` at idx 3806 / when 1793330004106. A fresh read-only
survey after `git fetch --prune origin` of 3,986 remote refs (421 distinct committed journal
blobs), 1,264 registered worktrees (249 readable journals) and 343 committed
allocation-document blobs found no claim of this name, position or timestamp. Peers above
this block still exist (4500–4501, 4600–4601, 4700–4703, 4800, 4900–4902 and the 9xxx
bulk-job and access series; the peer timestamp maximum is 1793330099951), so whichever lands
later must be checked against the applied watermark; a lower timestamp can be silently
skipped. 4406 adds four plain (tenant, company, date) indexes on recruitment tables created
by 4401–4403 and changes nothing else; 4400–4405 are unapplied outside throwaway databases
and CI. Recheck peer claims, the published baseline and the ordered applied ledger before
admission. The reservation grants no installation authority.

# Recruitment slice 5 — 10 November 2026 MYT (unapplied)

Branch `claude/rea-web-app-reconstruction-2c12ee` reserves, after its slices 2–4 block,
`4405_recruitment_candidate_privacy` at idx 3805 / when 1793330004105. A fresh read-only
survey after `git fetch --prune origin` of 3,918 remote refs (412 distinct committed journal
blobs), 1,251 registered worktrees (252 readable journals) and every committed
allocation-document blob found no claim of this name, position or timestamp. Peers above
this block still exist (4500–4502, 4600–4601, 4700–4701, 4800; the peer timestamp maximum
is 1793330090001), so whichever lands later must be checked against the applied watermark;
a lower timestamp can be silently skipped. 4405 drops 4401's
`recruitment_application_once_uq` (replaced by a repeated-application guard) and restates
five 4401–4403 guard functions with one destroy-only branch each; 4400–4404 are unapplied
outside throwaway databases and CI. Recheck peer claims, the published baseline and the
ordered applied ledger before admission. The reservation grants no installation authority.

# Recruitment slices 2–4 — 10 November 2026 MYT (unapplied)

Branch `claude/rea-web-app-reconstruction-2c12ee` reserves, after its slice 1 pair,
`4402_recruitment_team_interviews` at idx 3802 / when 1793330004102,
`4403_recruitment_offers_hire_handoff` at idx 3803 / when 1793330004103 and
`4404_recruitment_requisitions` at idx 3804 / when 1793330004104, in that order. A fresh
read-only survey of 7,035 refs (526 distinct committed journal blobs), 1,232 registered
worktrees (233 readable journals) and 359 committed allocation-document blobs found no
claim of these names, positions or timestamps. Peers above this block exist:
`4500_import_history_kind` (idx 3900), `4501_attendance_workflow_skipped_levels` (idx 3901)
and `4502_account_action_authority` (idx 3902 / when 1793330004202, the peer maximum,
branch claude/fix-account-action-privilege). Their timestamps are higher than this block's,
so whichever lands later must be checked against the applied watermark; a lower timestamp
can be silently skipped. Recheck peer claims, the published baseline and the ordered applied
ledger before admission. The reservation grants no installation authority.

# Recruitment slice 1 — 10 November 2026 MYT (unapplied)

Branch `claude/rea-web-app-reconstruction-2c12ee` reserves `4400_recruiting_partner_role`
at idx 3800 / when 1793330004100 and `4401_recruitment_core` at idx 3801 / when
1793330004101, in that order (the enum label first, its authority second, as 0610/0611).
A fresh read-only survey of 7,038 refs (522 distinct committed journal blobs), 1,224
registered worktrees (290 readable journals) and 355 committed allocation-document blobs
found the peer maximum `4342_attendance_clock_policy_audit_scope` at idx 3742 / when
1793330004042 (origin/codex/architecture-2ab9-build-custody-proof-20261110); this block
sits above it. The source base is origin/main `f07f32dcd`, ending at 4202 / idx 3602.
Recheck peer claims, the published baseline and the ordered applied ledger before
admission. The reservation grants no installation authority.

# Board release 12 November 2026 — Rewards, dashboard and On/Off Boarding block (unapplied, allocated)

Branch `claude/board-release-20261112` (from `claude/board-rewards-offcycle-20261112` at `f4bcb5de7`, merged with
`claude/board-rewards-role-permissions-20261112` at `460308486`, `origin/alpha` at `987fe3d10` and, on 13 November,
`claude/board-rewards-governance-owner-fns-20261112` at `c174bd5da`) allocates the board lanes' migrations as one
block, tags `5400`–`5640`, using the lanes' draft offset (tag T, idx T − 600, when
1793330004800 + (T − 5100)). Alpha's newest entries are `5129_payroll_history_effective_reads` and
`5130_pay_formula_ai_draft_job` (when 1793330004829 / …830), so the block sits strictly above them. On
13 November 2026 the branch merged `origin/alpha` at `65e23a1e7`, whose Irwin attendance entries `5140`–`5150`
(when 1793330004840–1793330004850) also sort below the block; the journal keeps alpha's entries as an exact prefix.
The same day it merged `origin/alpha` at `de15677b0`, whose `5160`–`5162` (when 1793330004860–1793330004862) sort below
the block as well. `5560` is new at
this integration: it replaces the owner-owned `app.reward_limit_controls_access()` (from `5500`) so Limit Controls
follows its Rewards Access Role permissions row; no purpose-owned object is replaced. A scan of every origin head's
journal on 12 November 2026 found no other claim on tags 5400–5579 or on when 1793330005100–1793330005279; the only
holders are this block's own lane branches, with the same tag, idx and when (the recruitment branch's 5200–5215 sit
below it).

| Tag | idx / when | Board items | SHA256 |
| --- | ---: | --- | --- |
| `5400_rewards_direct_configuration` | 4800 / 1793330005100 | 60f1fdcd | `0e55f9de5d62ef07719a876ae208d9206ebc43d716c3bbdba02094a3cb997c6e` |
| `5420_rewards_dashboard_preparation_notices` | 4820 / 1793330005120 | 4de410ed, 356ae8c1 | `b0882911ef0802d34e67408810dfb455e935f25de54ac563460cd4b4755bef96` |
| `5460_lifecycle_v9_email_recipients` | 4860 / 1793330005160 | 5a8c382c, 4a60b3ec, 6bdda222 | `117d86c07c68c2bc658b4a33e26797bf23b040ad998fa948dbae1ad1307ef3d0` |
| `5480_offboarding_items_assignment_load` | 4880 / 1793330005180 | d1e26f81 | `d5dc8975f26a9091f1bafd089aa36619b30eaa222b02ab09538ec63397d22ed3` |
| `5500_rewards_limit_controls` | 4900 / 1793330005200 | fc804e8c | `3a710dc0103dd39b50c734243fd7f2691d6f08dbfb5d94d388d7664eb7ef93b0` |
| `5520_rewards_role_permission_grid` | 4920 / 1793330005220 | db14e49c | `e603208c9cb9ada2e35a7338ede22637dcf886c5763912e5273adce0fd7ce172` |
| `5540_rewards_offcycle_company_balance` | 4940 / 1793330005240 | b945f0cc | `25bd51577444f2cea0a0c53a231156f591c6c2f0f0ce56e293aeae9d054850aa` |
| `5560_rewards_limit_controls_role_level` | 4960 / 1793330005260 | fc804e8c + db14e49c | `04d12b358fb70088e9bd9be95b64aa5014068a80035bafc5a2b605f5a308c619` |
| `5580_rewards_config_owner_paths` | 4980 / 1793330005280 | 60f1fdcd | `cf51650518408e4c4e5cc22823924b6fbcff130820be63887ba951f5520e60cd` |
| `5600_rewards_config_editor_role_levels` | 5000 / 1793330005300 | 60f1fdcd + db14e49c | `06a383842db72810be80aa8b276fe10e66236328afe8d4c28651b3d147792aff` |
| `5620_rewards_config_grants_creator_lock` | 5020 / 1793330005320 | 60f1fdcd | `8e322e3dd748f0295456595001e28b418e87a810a80577c821056abd1528538a` |
| `5640_lifecycle_v9_email_hold_company_tenant` | 5040 / 1793330005340 | 4a60b3ec, 6bdda222 (gate repair) | `66d191aaee14e910480bd7ce7240bd23a76f02e57c66f1c129f40b2562e7d6c7` |

`5520` replaces `app.reward_config_change_record` (owner function from `5400`) and `5540` then widens the
`reward_config_change` area CHECK to include `offcycle`; the widened CHECK keeps `role_permission` and `limit`, so both
compose in journal order. `5580` (board 60f1fdcd owner paths, built on the off-cycle lane without `5520`/`5560`) replaces
the same writer again and keeps the `role_permission` branch behind `to_regprocedure`. `5600` is new at this
integration: it replaces only owner-owned functions (`app.reward_role_default_level` and `app.reward_actor_page_level`
from `5520`, `app.reward_config_create_planned_unit` from `5580`) so the Role permissions grid admits CTRO and HR Admin
as configuration editors, and adds owner copies and owner policies for the restricted-owner gaps (see
`docs/adr/2026-11-12-rewards-direct-configuration.md`). The drafts' own block 5580–5599 held no other entry; a scan of
origin heads on 13 November 2026 found no other claim on tags 5580–5619 or when 1793330005280–1793330005319. `5620`
(13 November 2026) replaces only the owner-owned `app.reward_config_create_planned_unit` again (its company-year lock
reads the plan year itself and refuses an invisible plan first) and moves EXECUTE on the five 5580 configuration
predicates from PUBLIC to the roles that evaluate them; a scan of the 400 most recently updated origin heads that day
found no other claim on tags 5600–5639 or when 1793330005300–1793330005339. `5640` (13 November 2026, repair after the
failed full gate 43447570857) adds only the ADR-0174 composite `(company_id, tenant_id)` key, NO ACTION like its
single-column key, to `lc_v9_email_hold` from `5460`; it replaces no function and changes no grant or policy. A scan of
the 400 most recently updated origin heads that day found no other claim on tags 5640–5659 or when
1793330005340–1793330005399. None of these migrations has been applied to any installation. If another migration is
installed first with a when at or above 1793330005100, this block must move above it before installation. Recheck peer
claims and the installed ledger at admission; this allocation grants no installation authority.

# Attendance on-behalf AI read controls — 12 November 2026 MYT (unapplied, allocated)

Branch `claude/irwin-batch-b2-20261112` uses `5145_ai_attendance_on_behalf_reads` at idx 4545 / when 1793330004845,
allocated by the release coordinator from the Irwin block 5140–5159 it holds for this release. Its journal entry sits
between `5144_attendance_lane_security_review` (when 1793330004844) and `5150_attendance_policy_dated_rounding` (when
1793330004850), in ascending `when`. One INSERT registering the AI Centre controls `read:attendance_on_behalf_subjects`
and `read:attendance_on_behalf_approvers` (owner decision of 12 November 2026); no table, privilege or write. Recheck
the installed watermarks and peer claims at admission; this grants no installation authority.

# Irwin attendance approval-workflow lane (daa76ed4, 96a54ed2) — 12 November 2026 MYT (draft, unapplied)

Branch `claude/irwin-attendance-workflow-20261112` (base `origin/alpha` `f84f4c567`) uses its reserved draft block
5140–5149 (idx 4540–4549, when 1793330004840–1793330004849, shared offset). `5140_attendance_workflow_cross_company_pending`
and `5141_attendance_workflow_escalation` (daa76ed4); the on-behalf migration of 96a54ed2 is 5142, the owner-decided final-decision window 5143 and its security-review follow-up 5144. The
coordinator reconciles final numbering, above every installed watermark, at integration. Never applied anywhere.

# Background AI Formula Generator — 12 November 2026 MYT (unapplied, allocated)

Branch `claude/formula-ai-background-20261112` (base `claude/payroll-ai-rc-20261112` at `e636e8f96`, which journals
`5129_payroll_history_effective_reads` at idx 4529 / when 1793330004829) allocates `5130_pay_formula_ai_draft_job` at
idx 4530 / when 1793330004830, keeping the shared offset (tag 51NN, idx 45NN, when …48NN). PR 240 still holds `5128`.
A survey of every origin head and local worktree on 12 November 2026 found no other claim between 5130 and 5199 (the
recruitment branch `claude/rea-web-app-reconstruction-2c12ee` holds 5200–5215). One new table with its index, row
security and grants; no existing object changes. Recheck peer claims and the installed ledger at admission; this
grants no installation authority.

# Payroll history effective reads — 12 November 2026 MYT (unapplied, allocated)

Branch `claude/payroll-batch-totals-20261112` (base `origin/main` at `2a2495919`, the build installed on production)
allocates `5129_payroll_history_effective_reads` at idx 4529 / when 1793330004829, keeping the shared offset (tag 51NN,
idx 45NN, when …48NN). Production's installed watermark is `5127_import_log_actor_labels` (when 1793330004827) and PR
240 holds `5128_account_action_authority` (when 1793330004828, branch `claude/fix-account-action-privilege`); a survey of
every origin head and local worktree on 12 November 2026 found no other claim above 5127 (the 9730/9740/9750 drafts are
the renumbered 5125–5127). Functions and one view only (no table, column, index, policy or data change); every replaced
object is checked against its reviewed predecessor. If PR 240's 5128 is installed after this entry it would sit below
this watermark and must move above it first. Recheck peer claims and the installed ledger at admission; this grants no
installation authority.

# Irwin board items combined release rebased onto release candidate 3 — 12 November 2026 MYT (unapplied, renumbered)

Branch `claude/irwin-board-combined-20261112` merges `origin/alpha` at `05c4aa0348700a08de6723e88a67f2cbd43689d4`
(release candidate 3, now on staging), which journals `5120_access_review_custody_held_mode` (idx 4520 / when
1793330004820) and `5121_personnel_search_set_mapping` (idx 4521 / when 1793330004821). Staging's applied watermark is
therefore when 1793330004821, and the release's five unapplied migrations, journalled below it at 5100–5112, would be
skipped there silently (docs/SCALE-AND-RELEASE-RULES.md rule 11). PR 240 holds `5122` (when 1793330004822). The five
move above both, keeping the shared offset (tag 51NN, idx 45NN, when …48NN), in their previous journal order. The SQL
bytes are unchanged (none names its own tag) and were never applied anywhere.

| Previous tag | Previous idx / when | Allocated tag | idx / when | SHA256 (unchanged) |
| --- | ---: | --- | ---: | --- |
| `5100_import_history_kind` | 4500 / 1793330004800 | `5123_import_history_kind` | 4523 / 1793330004823 | `2da28686e0f48790491ed9677813be1fae9a71f1e9fbbe1c9b51786f401420e7` |
| `5101_attendance_workflow_skipped_levels` | 4501 / 1793330004801 | `5124_attendance_workflow_skipped_levels` | 4524 / 1793330004824 | `849dba4bf7c3aa39e45eb7f463ef24301a2eea3b10a781cf39858aa218635c6d` |
| `5110_individual_txn_pricing_marker` | 4510 / 1793330004810 | `5125_individual_txn_pricing_marker` | 4525 / 1793330004825 | `d48a8a3e394da801bbb0e9917d74d934ab51a3470bdea1bc8d8be1b110a24837` |
| `5111_contract_internship_end_dates` | 4511 / 1793330004811 | `5126_contract_internship_end_dates` | 4526 / 1793330004826 | `cbc405c4dde11abbe8f298feaf4af0795c8cf742701f62565547eb9ec9d10796` |
| `5112_import_log_actor_labels` | 4512 / 1793330004812 | `5127_import_log_actor_labels` | 4527 / 1793330004827 | `1f90bf32091400f2ec667a8538802248a90bb1336c869a8b8faad349b2530ce2` |

The 5100–5112 numbers this release previously held are not reused by it. If PR 240's `5122` is installed after this
release, it would sit below this release's watermark (when 1793330004827) and must be journalled above it first.
Recheck peer claims and the installed ledger at admission; this grants no installation authority.

# Import History section type (ccd3a65c) — 11 November 2026 MYT (unapplied, renumbered)

Board staging window 3 now follows the combined release block (`5000`–`5090`, idx 4400–4490, when
1793330004700–1793330004790), so the unapplied `4900_import_history_kind` (idx 4300 / when 1793330004600) would be
silently skipped after it. It moves to `5100_import_history_kind` at idx 4500 / when 1793330004800 (renumbered `5123` on 12 November 2026, above), keeping the
block's shared offset (tag 51NN, idx 45NN, when …48NN). Board window 4's `4901_attendance_workflow_skipped_levels`
follows as `5101` (idx 4501 / when 1793330004801) with one change: its request-links trigger keeps the shared submission lock that
`3210_attendance_shared_workflow_submission_lock` installs (the draft re-created the exclusive 3101 lock) and PR 240's `4902_account_action_authority` as `5102`
(idx 4502 / when 1793330004802). The SQL bytes are unchanged and were never applied anywhere. A survey of origin
branches found no other claim above 5090. Recheck peer claims and the installed ledger at admission; this grants no
installation authority.

# Combined release block — 11 November 2026 MYT (unapplied allocation, one block)

Branch `claude/combined-release-20261111` (base `claude/architecture-release-20261110` @ `6e4a883c2`) merges every
accepted branch of the combined release and moves all of their draft migrations into one block (46 migrations; 5120 and 5121 are appended above 5090 and the 5100–5112 reservations later): tags `5000`–`5090`,
idx 4400–4490, when 1793330004700–1793330004790. Tag number, idx and when share one offset (tag 50NN, idx 44NN, when
…47NN). The 772-entry journal of the base keeps its entries, order and SQL bytes; the 818-entry journal passes
`node .github/ci/check-migration-order.mjs origin/main` (main `9cf69292a`, 729 entries ending at
`4800_ai_shared_leave_groups_read`, idx 4200 / when 1793330004500).

| Draft tag (branch) | Draft idx / when | Allocated tag | idx / when | SHA256 at allocation |
| --- | ---: | --- | ---: | --- |
| `4700_access_reader_writer_core` | 4100 / 1793330004400 | `5000_access_reader_writer_core` | 4400 / 1793330004700 | `fead3e8f0d90a199119cf0578e2cab387f4a4d9a2e56cb4ab96de792d4040527` |
| `4701_access_reader_writer_serialisers` | 4101 / 1793330004401 | `5001_access_reader_writer_serialisers` | 4401 / 1793330004701 | `6665dac2d56dd325b0495fbf1e1215326071b7a23043d5c546155abae971c104` |
| `4702_access_reader_writer_profile_values` | 4102 / 1793330004402 | `5002_access_reader_writer_profile_values` | 4402 / 1793330004702 | `c976c1b3852df4a7715047912ead0fc53a50492ca9a59c7e72490c8fff4598f1` |
| `4703_access_reader_writer_owner_writers` | 4103 / 1793330004403 | `5003_access_reader_writer_owner_writers` | 4403 / 1793330004703 | `07f7c70515033c682a9dadd5031c68df282ad56b9eb984423fd2ee807de019cf` |
| `9830_access_reader_writer_payroll_inputs` | 4104 / 1793330009830 | `5004_access_reader_writer_payroll_inputs` | 4404 / 1793330004704 | `5f6cf69f2c1c6b1285536727df0bb43d6459a4bbec013e4ea2c0628ab80d4bd0` |
| `9840_access_reader_writer_people_values` | 9840 / 1793330009840 | `5005_access_reader_writer_people_values` | 4405 / 1793330004705 | `4e00488e5571f4d7e17e4f90fa8445150c848fb4159bd50d76f986f1e6354025` |
| `9820_access_wave4_admin_fair_exclusive` | 9820 / 1793330009820 | `5006_access_wave4_admin_fair_exclusive` | 4406 / 1793330004706 | `3a8ef207e6235548a53d2d49993c81404a097a6dc503eb77e1e5a7115abe8445` |
| `9001_employee_import_staged_job` | 9001 / 1793330090001 | `5010_employee_import_staged_job` | 4410 / 1793330004710 | `75b8691265788892e2bf3cc885280a804e4528730fb9c461e77a4a6426670ff6` |
| `9003_bulk_job_kernel` | 9003 / 1793330090003 | `5011_bulk_job_kernel` | 4411 / 1793330004711 | `50af4670d06419c82ec7495827cf14db2905fda780b21ee58f17ae2f1df7af58` |
| `9004_import_release_visibility` | 9004 / 1793330090004 | `5012_import_release_visibility` | 4412 / 1793330004712 | `f0ac24138bdfecb5c2eea63a724808c119db86cc1719936b7f839473c7396ac8` |
| `9005_bulk_job_least_privilege` | 9005 / 1793330090005 | `5013_bulk_job_least_privilege` | 4413 / 1793330004713 | `14ced1c75079a4b5846cbb2c267671cbdbcb77e5810aeb43f73909e3b5a3cde6` |
| `9006_bulk_job_owner_attribution` | 9006 / 1793330090006 | `5014_bulk_job_owner_attribution` | 4414 / 1793330004714 | `204bdda42c5a3bbde262c07698d25d34071056b45cf3068189c1cb8c2bb7bdfe` |
| `9880_personnel_overview_facts` | 3743 / 1793330004043 | `5020_personnel_overview_facts` | 4420 / 1793330004720 | `e45555e45eee6f644abf2cd2665b9ac7c3c4adad5b46874fc8b1296f648d350f` |
| `9900_leave_bulk_jobs` | 9900 / 1793330099900 | `5030_leave_bulk_jobs` | 4430 / 1793330004730 | `63cf77be718402bc8cf27653ea4fab7cf08f6ace92a08751597fff8dae4b2b9a` |
| `9901_leave_ledger_stage` | 9901 / 1793330099901 | `5031_leave_ledger_stage` | 4431 / 1793330004731 | `89b37fb2f07bd3d12214ddbab3ec681a029d539a1312adcd611f29ff7580b484` |
| `9902_bulk_job_unbounded_kind` | 9902 / 1793330099902 | `5032_bulk_job_unbounded_kind` | 4432 / 1793330004732 | `87546b29bea2e2103bf6261fef63d04d068906cba48555def165f53e2fd83df4` |
| `9903_leave_follow_up_jobs` | 9903 / 1793330099903 | `5033_leave_follow_up_jobs` | 4433 / 1793330004733 | `d948a22f42e1a65ee259782d0d4856e5e3ba5d069ec344d9f39175f87ce47d42` |
| `9905_leave_stage_digests` | 9905 / 1793330099905 | `5035_leave_stage_digests` | 4435 / 1793330004735 | `494012354aa83806eee58e6c4476016cc2534ec255b58feacd523b0f784638d1` |
| `9906_leave_type_pending_year_cycle` | 9906 / 1793330099906 | `5036_leave_type_pending_year_cycle` | 4436 / 1793330004736 | `451ac2eefb07ca27865ea92f60bd7819f9882156c7dda88b1686ef4eace69324` |
| `9920_roster_bulk_jobs` | 9920 / 1793330099920 | `5040_roster_bulk_jobs` | 4440 / 1793330004740 | `c8aada50a9e2fb4a9fc938334fc1e7e0412e9afbb155e108296c2516e6fc3d73` |
| `9921_bulk_job_queue_and_watch` | 9921 / 1793330099921 | `5041_bulk_job_queue_and_watch` | 4441 / 1793330004741 | `2597d98df5afbbcb1d7dea7a31c1d09c5902753ebc04a40003992dbc8b9d4e2d` |
| `9940_attendance_bulk_jobs` | 9940 / 1793330099400 | `5045_attendance_bulk_jobs` | 4445 / 1793330004745 | `deb95193c213c2d400d5e2d798c3bcf376d07f9635d635be42b663ee1fef4e1c` |
| `9950_payroll_processing_status` | 9950 / 1793330099950 | `5050_payroll_processing_status` | 4450 / 1793330004750 | `1e9ca4115879eff695e815bc7e83ce18eef78ce0982da05a8d292eb5a08bc7d1` |
| `9951_payroll_processing_job` | 9951 / 1793330099951 | `5051_payroll_processing_job` | 4451 / 1793330004751 | `37caaa2ba6bc6ea90552cf3da0a933c9972cc9aff3d56c98c567b28e6891be16` |
| `9952_payroll_run_group` | 9952 / 1793330099952 | `5052_payroll_run_group` | 4452 / 1793330004752 | `f420568a0612c6da490ea7330d36b464bedad8fc5e25663d268e9750b1886901` |
| `9953_bulk_job_settle` | 9953 / 1793330099953 | `5053_bulk_job_settle` | 4453 / 1793330004753 | `a0edd7cf60bd4cb3dc5c52a924abc749b5af3dde9c53a22034673e2ba78d3f6e` |
| `9954_payroll_partner_point_read` | 9954 / 1793330099954 | `5054_payroll_partner_point_read` | 4454 / 1793330004754 | `628f65f096449ddfca7075e1fc75e6e727f1e5ea566d83b3610b2924378a5d45` |
| `9955_payroll_history_staged_job` | 9955 / 1793330099955 | `5055_payroll_history_staged_job` | 4455 / 1793330004755 | `52b094d559f748ff638bdaff0575ad97bce1a1312a719ed1508e25b90333e69b` |
| `9956_payroll_reprocess_job` | 9956 / 1793330099956 | `5056_payroll_reprocess_job` | 4456 / 1793330004756 | `9c060255355bcb74569ffde8d8974ab433cfaa4a319c837b874abd1a33bcb57c` |
| `9930_register_section_import_jobs` | 9930 / 1793330099300 | `5060_register_section_import_jobs` | 4460 / 1793330004760 | `208d2d40dd1c9b6a5c3cc061ac6a9f282e8f20eb1309c69aeb0e15c2a5088346` |
| `9931_register_import_set_release` | 9931 / 1793330099310 | `5061_register_import_set_release` | 4461 / 1793330004761 | `2e58415bc1ba2925268df41bf07d3b9cf802f274e01476b336b7dd207b843efe` |
| `9932_employee_import_revert_job` | 9932 / 1793330099320 | `5062_employee_import_revert_job` | 4462 / 1793330004762 | `1e48068ba30160e2a94e5e511a5dd68bf23f5f968f5fd675da39cc11599d8d43` |
| `9933_register_import_release_key_authority` | 9933 / 1793330099330 | `5063_register_import_release_key_authority` | 4463 / 1793330004763 | `ae0827b9a2cc63fdc9a2485d4e2762f34800c070da43e2e5b4b2bb2567316f40` |
| `9934_employee_import_revert_release_hash` | 9934 / 1793330099340 | `5064_employee_import_revert_release_hash` | 4464 / 1793330004764 | `8862489275a2132ff64547b7e1641afd43c57a2cc4f1660ff9a3a8464d2ff568` |
| `9961_system_label_import_staged_job` | 9961 / 1793330090961 | `5070_system_label_import_staged_job` | 4470 / 1793330004770 | `9d30e4768feb5b5c0de4bbbe40ec149d746216efdabfa55a9dea3327b93b3270` |
| `9962_workforce_capability_tenant_publication` | 9962 / 1793330090962 | `5071_workforce_capability_tenant_publication` | 4471 / 1793330004771 | `4d22cd648ea0698c5ce230461862fc4c93e61cbc9196800e0317b680d694a311` |
| `9910_bulk_job_movement_import` | 9910 / 1793330099910 | `5075_bulk_job_movement_import` | 4475 / 1793330004775 | `11a734038c4f7d7dd31e3f342a1d85103365f7b13f2936bd6c1348f7f30ce190` |
| `9911_workforce_employment_access_set` | 9911 / 1793330099911 | `5076_workforce_employment_access_set` | 4476 / 1793330004776 | `0e1c2bce56e6ee1380bae2451d2d7ab83b6fff9b33a5eddba2d247595fbc995f` |
| `9912_bulk_job_movement_check` | 9912 / 1793330099912 | `5077_bulk_job_movement_check` | 4477 / 1793330004777 | `3abc199fe1d6602b771e9c205d5b4f1be15133b10f9deec2f4b33e50d26a4dc1` |
| `9913_bulk_job_movement_import_revert` | 9913 / 1793330099913 | `5078_bulk_job_movement_import_revert` | 4478 / 1793330004778 | `de9210cf356101a69c19ea695bdc6b7ccc6ec9e0667e19b82e4b1d20dda98f5d` |
| `9914_movement_revert_capture` | 9914 / 1793330099914 | `5079_movement_revert_capture` | 4479 / 1793330004779 | `0e334a7236ee9a2ae433b28bce3e7e011aa8cee9407bea46ca4a225cf6f2d47c` |
| `9990_access_administrator_coalesced_assert` | 9990 / 1793330099990 | `5080_access_administrator_coalesced_assert` | 4480 / 1793330004780 | `721af90b5e4554c36ce39ee8e8db2ae6b53bdfa2cabc0029b990bd0f78cfd1f2` |
| `9850_reward_access_observation_due` | 3743 / 1793330009850 | `5081_reward_access_observation_due` | 4481 / 1793330004781 | `f55738cd1422d1c955c722869e0328f9dcafafeb0042fd2b137165606663460a` |
| `9870_home_own_clock_day` | 3744 / 1793330009870 | `5082_home_own_clock_day` | 4482 / 1793330004782 | `345c604cebcc58946865d6cc93cd248ad693165063a67648d6781243ec652c58` |
| `9873_home_own_schedule_range` | 3745 / 1793330009873 | `5083_home_own_schedule_range` | 4483 / 1793330004783 | `75045a4ec8c176c55ddc51ddba0b079e6ca8c5662b004a345945ee335efce70a` |
| `4700_audit_chain_commit_seal` | 4100 / 1793330004400 | `5090_audit_chain_commit_seal` | 4490 / 1793330004790 | `6ce9bebe8c8de296b3b4a03b1d5d52c90c7df79fbdb0b8f8e0617616001e263e` |
| (allocated directly, branch `claude/personnel-search-scan-20261111`; drafted 5086, then 5092 at 4492 / 1793330004792, SHA256 `977040da60dcf94f9ef2650dceec76192ea53c23b163cc00d6bfd484d760bf0f`) | — | `5121_personnel_search_set_mapping` | 4521 / 1793330004821 | `3d9b5a53b963a0f01843d090a96662da3e9f7b5c5bb0650e3064d237a3c60d54` |

Order and why:

- **Reader/writer Access lock first (5000–5006).** Its migrations re-create existing functions from their reviewed
  bodies. Everything that rewrites an installed definition in place runs after them.
- **Staged employee import and kernel (5010–5012), then Personnel typed facts (5020).** 5010 re-creates three
  Personnel readers with the staged-row filter and 5012 rewrites that filter in place. 5020 replaces the same three
  readers, so it now expects those bodies as its predecessors and keeps `app.import_marker_visible` in every
  employment reader it creates or replaces. Its bytes changed for that (was
  `ebe4e9de76f137a577aaa555b22ec5afedaa8f06922860e03a5dbaacaba8302d` on its branch).
- **Bulk conversions (5030–5071).** One kernel: `5032_bulk_job_unbounded_kind` introduces exclusivity `none`,
  `5041_bulk_job_queue_and_watch` adds `tenant_queue` and `watched_at` and carries all four modes in its constraint
  and in `app.bulk_job_admit`, and `5051_payroll_processing_job` no longer redefines either (its bytes changed).
  `5064_employee_import_revert_release_hash` takes a short queued wait for the exclusive Access lock and then the
  editor barrier, as the synchronous revert does under the reader/writer lock (its bytes changed).
- **Audit-chain commit seal last (5090).** It asks to be the last migration of its batch: its final statement takes
  the only lock on a populated table, it rewrites one function the Access-lock migrations re-create
  (`app.contract_lock_authority_sources`), and it refuses unless the UPDATE triggers on `domain_event` are exactly
  its reviewed set.
- **Hardened kernel (5013, 5014).** Accepted after the first allocation and placed in the slots kept for it, directly
  after the kernel and before any kind row, so every kind declares its `input_shape` when it is inserted.
  `5041_bulk_job_queue_and_watch` stamps `watched_at` through the definer `app.bulk_job_mark_watched` instead of a
  column grant.
- **Movement import jobs (5075–5079) and the coalesced last-administrator assertion (5080).** Accepted after the
  first allocation. The movement kinds follow the kernel (5011, 5013) and the employee import Revert (5062–5064)
  whose screens they share. 5080 replaces `app.access_administrator_constraint()` from its 5000 body, so it runs
  after the reader/writer Access lock migrations; it adds one private queue table and its deferred trigger and no
  trigger on `domain_event`, so 5090's reviewed trigger set is unchanged.
- **Home reads (5081–5083).** Accepted after the first allocation: one read-only probe for the Rewards access
  observation and two SECURITY INVOKER readers of one employment's own clock day and schedule range. They create
  functions only and change no existing definition.
<!-- combined-release-fixes:begin -->
- **Integration fixes (branch `claude/combined-release-fixes-20261111`, 11 November 2026).** Six of these unapplied
  migrations changed in place; the table above holds their new SHA256, and `test/helpers/approved-upgrade.ts` the same.
  `5012_import_release_visibility`: `app.import_released_attempt_ids()` is no longer executable by PUBLIC; it is granted to the roles its policies reach (was `c9317842654b48046d93ca842cf5fbb99db42324bca02858fcea4759a0d90801`).
  Gate repair (branch `claude/gate-repair-permissions-20261111`): `5012` also re-creates `app._bank_event_scope` with `import_pending_attempt_id` = NULL, because the reviewed Bank completion (0863) commits to every business column of its native event and the new staged marker made every Assistant Bank confirmation refuse (was `215ea68a36df931277a14a4a5fcdc7ab213da17c39e68d83def21c1209a9e5b9`).
  `5055_payroll_history_staged_job`: `app.payroll_history_hidden_rows(text)` likewise (was `0484c6569d846c4ae89afaaac6acd8617380764df3e8d9d35b05fb9d6403dc47`).
  `5070_system_label_import_staged_job`: the same grant for the nine catalogue tables' policies that also call `app.import_released_attempt_ids()` (was `ba9f29643d13bbe4e69f169d004c698a393af6b639edf97f1d7dd835347e61ba`).
  `5078_bulk_job_movement_import_revert`: adds `app.movement_revert_job_outcome`, the synchronous fallback's durable completion (row security, a policy-checked insert by the job's creator) (was `7c9cc1e2564400925acece3c05644e62eb87b31315cbc7b43d28eab9c0d7489f`).
  `5079_movement_revert_capture`: the capture table gains tenant and transaction columns, row security limiting the application role to its own transaction's rows of its own tenant, and a deferred trigger refusing any commit that holds a capture row (was `e5f5a468d2087067101ab6df786e682023952ab75251efdcb0799f2957b77139`).
  `5090_audit_chain_commit_seal`: `app.domain_event_chain_sealing()` is granted to the roles that write `domain_event` instead of PUBLIC (was `f6bf0e0f80ca6cb222c8ec10996d55e1bafdbe436809987d9d7b7cf9c11485f1`).
  Restricted-owner repair (branch `claude/combined-release-rc2-20261111`, after the staging `db:migrate` as `ai_hr_owner` refused `5010` with "must be owner of function reward_uploaded_snapshot_roster" and rolled back): the release no longer re-creates the four definers owned by purpose roles the migration owner is not a member of — `app.reward_uploaded_snapshot_roster(uuid,date)` and `app.reward_create_planned_unit_bound(uuid,uuid,uuid)` (`ai_hr_reward_setup_reader`), `app.reward_setup_grade_choices()` (`ai_hr_reward_setup_reader`) and `app.reward_uploaded_validation(uuid)` (`ai_hr_reward_upload_reader`). Their owners are neither the table owner nor BYPASSRLS, so the restrictive staged-row policies already govern their reads; each migration now verifies that instead, and the definer rewrite loops refuse a reader the migration owner does not own. Owners, grants, REVOKEs and bodies of those four stay exactly as installed, and the purpose roles no longer receive the predicate and release-table grants they only needed for the removed rewrites.
  `5010_employee_import_staged_job`: the two Rewards setup readers are verified instead of re-created (was `c71e21ef9571ebd015bcff95b87da46fbedb098b66f0b8edfbb10d4b16fe9e65`).
  `5012_import_release_visibility`: the same two leave its release-aware rewrite list (was `3885cb0c5eb07a9c09eca297a4bcb18e1253e2fa5269b9d6c3dc1de8005ac190`).
  `5070_system_label_import_staged_job`: the grade choice list and the uploaded-award validation leave its rewrite list and are verified instead (was `6ed0f9b6bf699fb05d21c920ef2a11f7fedb03308dac3a166b7031dbd2ab7ffb`).
  `test/restricted-owner-release-upgrade.test.ts` applies every migration above main as the literal `ai_hr_owner` login on the installed role topology.
- **5120 (Access lock restart fix, 12 November 2026; drafted as 5088, first allocated 5091).** Branch
  `claude/access-lock-restart-20261111` took `5091_access_review_custody_held_mode` at idx 4491 / when 1793330004791,
  appended after 5090 because staging has already applied 5090 (watermark 1793330004790) and Drizzle skips a migration
  whose `when` is at or below the applied watermark. Release candidate 3 (`claude/combined-release-rc3-20261112`)
  renumbers it `5120_access_review_custody_held_mode` at idx 4520 / when 1793330004820, above the numbers other
  sessions have reserved (below), any of which may reach staging first. Only the header comment changed: SHA256
  `f99d6938631f4ae17dea7af03b56d5dad4830ef5402b206b097e25ea4854c2a0` (was `32e2a479db86feaa32b2bd9ed9e34c127f4269498ef9d58f8da60ded98ef37c9` as 5091). It re-creates six
  review-custody functions owned by the migration owner (`app._assistant_own_leave_review_identity`,
  `app.assistant_own_leave_review_subject`, `app.assistant_own_leave_review_read` from 0622,
  `app.assistant_generic_review_subject`, `app.assistant_generic_review_read` from 0670 and
  `app._assistant_leave_decision_login` from 0622) with one change each: the Access lock is taken in the mode the
  transaction already holds (shared when it holds shared, exclusive otherwise). No purpose-owned object is replaced.
  Where 5090 is still unapplied (production), 5120 runs in the same batch after it; it only replaces function bodies.
  `test/migration-installed-watermark.test.ts` records staging's installed ledger and fails when any other entry sits
  at or below its watermark.
- **Other sessions' reservations (release coordinator, 12 November 2026).** These numbers belong to other sessions;
  they are not free and are not allocated by this release:
  - `5100`, `5101`, `5102` and `5110`–`5112` (when 1793330004800–1793330004812; tag 51NN, when …48NN): the Irwin
    release, which may deploy to staging before release candidate 3;
  - `5122` (when 1793330004822): PR 240.
  Release candidate 3 journals its own migrations above the Irwin release: `5120` (above) and the Personnel search set
  mapping `5121` (below). `test/migration-installed-watermark.test.ts` records the reservations and fails when any other
  pending entry sits at or below when 1793330004812, uses a reserved number or `when`, or a reserved number arrives at
  another `when`.
<!-- combined-release-fixes:end -->
- **Personnel search set mapping (5121, 12 November 2026; drafted 5086, then 5092).** Branch
  `claude/personnel-search-scan-20261111` took `5092_personnel_search_set_mapping` at idx 4492 / when 1793330004792,
  journalled after 5090 and above the then `5091_access_review_custody_held_mode`, because staging has applied 5090 and
  drizzle skips an entry whose `when` is below the applied watermark (docs/SCALE-AND-RELEASE-RULES.md rule 11). Release
  candidate 3 (`claude/combined-release-rc3-20261112`) renumbers it `5121_personnel_search_set_mapping` at idx 4521 /
  when 1793330004821, journalled after `5120_access_review_custody_held_mode` and above the Irwin release's 5100–5112;
  only its header comment changed (SHA256 `3d9b5a53b963a0f01843d090a96662da3e9f7b5c5bb0650e3064d237a3c60d54`). 5120
  replaces none of the functions whose predecessor digests 5121 checks, and reads none of them, so applying 5120 first
  leaves every checked body as installed. The 5086 number is released. A survey of every origin ref's journal on 12 November 2026 found 5091 and
  then 5100–5112 (`5100_import_history_kind`, `5101_attendance_workflow_skipped_levels`, `5102_account_action_authority`,
  `5110`–`5112`), nothing at 5092–5099. Functions only: it replaces `app.company_org_mapping_at`,
  `app._personnel_employment_tags`, `app.personnel_overview_facts`, `app.personnel_overview_filter_fields`,
  `app.personnel_filter_companies`, `app.personnel_list_rows`, `app.personnel_list_rows_for_ids` and
  `app.personnel_private_search_bind()` in place (each checked against its installed body digest, owner and settings)
  and adds `app._personnel_company_tags` and `app.personnel_search_candidates`; it creates no trigger. Where 5090 and
  5120 are still unapplied (production), it runs in the same batch after them; it only replaces function bodies. Until
  it is installed, core/personnel-private-search.ts keeps the previous search reader.
- **Gaps are deliberate.** 5015–5019, 5034 and 5037–5039, 5057–5059, 5065–5069, 5072–5074 and 5084–5089 are
  left for branches accepted later; they are inserted before 5090 in journal order while the block is unapplied.
  Staging has now applied the block through 5090, so a gap number journalled before 5090 would be skipped there: a
  branch that ships to staging takes a number above every installed and reserved number (5112 on 12 November 2026)
  and is journalled after it (`test/migration-installed-watermark.test.ts` fails otherwise).

Retired: `9002_leave_import_job` (phase 3's leave import proof). The leave ledger import runs on the shared kernel
(kind `leave_ledger`, 5030), so the proof's table, runner and systemd unit were removed with it; it was never applied.

Phase 0 and phase 2 both claimed `4700` at idx 4100 / when 1793330004400; they are now 5090 and 5000.

Read-only survey, 11 November 2026: 7,316 refs (4,055 distinct heads, 556 distinct committed journal blobs, all
parseable, one ref without a journal) and 250 readable journals among 265 registered worktrees (one unparseable:
feedback-menu-operator-toggle-616263). Above idx 4243 / when 1793330004543 the peers hold `4900`–`4902` at idx
4300–4302 / when 1793330004600–1793330004602 (staging board window 4 and the account-action fix), and the drafts now allocated here: Home's `9850`, `9870`, `9873` and this programme's `9910`–`9914`, `9990`.
Nothing occupies tags 5000–5099, idx 4303–4600 or when 1793330004603–1793330004999. This block sits above
4900–4902 on purpose. **The architecture block of this same release (idx 4201–4243 / when …4501–…4543) sits below
them:** if 4900–4902 are installed anywhere before this release, those 43 entries would be skipped there and must
move above when 1793330004602 first. Refresh the peer survey and the installed ordered ledger before release
admission. This allocation grants no installation authority.

# Reader/writer Access lock — 10 November 2026 (provisional, unapplied)

Branch `claude/access-reader-writer-20261110` provisionally claims `4700_access_reader_writer_core`
at idx 4100 / when 1793330004400 and `4701_access_reader_writer_serialisers` at idx 4101 / when
1793330004401 and `4702_access_reader_writer_profile_values` at idx 4102 / when 1793330004402 and
`4703_access_reader_writer_owner_writers` at idx 4103 / when 1793330004403, with `4704`+ held for the
same branch's later waves. A read-only
survey of 7,145 refs (3,979 distinct heads), 529 distinct committed journal blobs and 247 readable
worktree journals found highest claim 4601 / idx 4001 / when 1793330004301 (`4601_last_login_event_index`).
The candidate base `7b585515d` ends at idx 3742 / when 1793330004042. Phase 0 and phase 1 of the same
Access-lock programme were in progress when this survey ran and may claim overlapping numbers; the
integration owner must reconcile them. The claim sits above every surveyed peer, so a lower peer that
lands later must move above it rather than be silently skipped. Applied SQL and the journal prefix
are unchanged. This grants no deployment authority; confirm peers and the installed ledger at admission.

# Audit chain commit seal — 10 November 2026 (provisional, unapplied)

Branch `claude/audit-commit-seal-20261110`, based on candidate
`7b585515d67885045d79ebb3dce4ef6c5e7b1bd8`, proposes
`4700_audit_chain_commit_seal` at idx 4100 and when 1793330004400, after that
candidate's 769-entry journal ending at `4342_attendance_clock_policy_audit_scope`
(idx 3742 / when 1793330004042). All 769 preceding entries and their SQL bytes are
unchanged.

The read-only peer survey on 10 November 2026 covered 7,141 refs, 529 distinct
committed journal blobs, 589 allocation documents and 244 readable journals among
1,243 registered worktrees. One ref has no journal and one journal needed a raw
tuple scan. The peer maximum was tag `4601_last_login_event_index`, idx 4001 and
when 1793330004301. No peer claimed 4700, idx 4100 or when 1793330004400. Unreadable
worktrees and any reservation made after the survey are not covered, and the
integration owner has not confirmed the pending union.

This is a provisional source proposal. Refresh peer allocations, the accepted source
and the installed ordered ledger before release admission. It carries no reservation
authority beyond this branch, and no deployment authority.

**Collision, for the integration owner:** the phase 2 branch
`claude/access-reader-writer-20261110` also claims 4700–4703 (idx 4100 onwards). As
instructed, this branch keeps 4700 and the integration step renumbers all new migrations
in one pass. Nothing in the migration, its tests or the code depends on the number: the
test finds the entry by its `_audit_chain_commit_seal` suffix.

Ordering: apply it last in its batch. Its only lock on a populated table is the SHARE ROW
EXCLUSIVE that `CREATE OR REPLACE TRIGGER` takes on `public.domain_event` (blocking event
writes, not reads). That is its final statement, acquired under a statement-scoped 5-second
`lock_timeout` and held until the batch commits. It follows the online-migration rules on
`claude/candidate-migrations-online-20261110`: no scan, rewrite or index build on a populated
table, and a bounded, scoped lock wait.

# Personnel overview typed facts — 10 November 2026 (unallocated draft number)

Branch `claude/personnel-speed-20261110` journals `9880_personnel_overview_facts` at idx 3743 and when
1793330004043, directly after `4342_attendance_clock_policy_audit_scope`, so the branch's journal stays
strictly monotonic. **9880 is a draft number, not a reservation**: reallocate the tag, idx and when
through this file (peer survey, installed ordered ledger) before release; the SQL bytes may then be
reviewed again. The migration creates and replaces SECURITY DEFINER Personnel readers only (typed facts,
private-search entries, a set-wise organisation-tag resolver, typed page rows, the exact owner, search
rows, the bind trigger function and the company filter choices). It adds no table, column, index,
constraint or trigger and writes no row, so it needs no `online_migration` deferral or backfill. It
refuses to run unless the five replaced bodies are exactly those 2210, 2450, 4001, 2451 and 2701 installed.

# 4342 All Companies clock-policy audit reads — 11 November 2026 MYT (unapplied, edited in place)

Owner decision, 11 November 2026: HR administrators who may make group-wide ("All Companies")
clock-policy changes may read their audit history, read-only. `4342_attendance_clock_policy_audit_scope`
has never been applied, so it is edited in place; its tag, idx 4243 and when 1793330004543 are unchanged.
`app.attendance_clock_policy_history(NULL, rule)` now returns the group-wide chain, and
`attendance_clock_policy_audit_read` now shows a group-wide revision's
`attendance-rule.clock-policy.scheduled` event (payload `companyId` JSON null and `scope` `group`).
Both use the group-wide writer's own check from 4600: a current principal and `app.is_group_admin()`.
Company rows keep their `app.is_admin_for(company)` check. Grants, the insert policy and the guard are
unchanged. SHA256 `e517de07fd7f1d536374ade1a23895b5064e459dcf3af30652b23c85554fe303` becomes
`bc83887d91db94c2199d600a4ca5293d43d14662fb08c85818d35455ac28f67f` (also pinned in
`test/helpers/approved-upgrade.ts`). This grants no installation authority.

# Architecture candidate above released 8d5254eb — 10 November 2026 MYT (unapplied reallocation)

Main, alpha and staging carry `8d5254eb286b3dd1815253435001c02d01888856`, whose
729-entry journal ends with `4800_ai_shared_leave_groups_read` at idx 4200 / when
1793330004500. Branch `claude/architecture-release-20261110` keeps that prefix and
every applied SQL byte unchanged. It moves only its own 43 unapplied entries above
that watermark, in their existing dependency order. Every tag is unchanged: no tag
number collides with main or a surveyed peer, so no file is renamed. The 772-entry
journal passes `node .github/ci/check-migration-order.mjs 8d5254eb`.

| Candidate entries | Was idx / when | Now idx / when |
| --- | ---: | ---: |
| `2103_system_performance_read_guards` … `3211_access_editor_native_owner_presentation` (36, `test/performance-migration-identities.ts`) | 3700–3735 / 1793330004000–1793330004035 | 4201–4236 / 1793330004501–1793330004536 |
| `3500_ai_centre_architecture_compatibility`, `3501_ai_centre_mandate_write_order` | 3736–3737 / 1793330004036–1793330004037 | 4237–4238 / 1793330004537–1793330004538 |
| `4338`–`4341` presentation snapshots | 3738–3741 / 1793330004038–1793330004041 | 4239–4242 / 1793330004539–1793330004542 |
| `4342_attendance_clock_policy_audit_scope` | 3742 / 1793330004042 | 4243 / 1793330004543 |

`4600_attendance_clock_policy_group_scope` now applies before `4342`. So 4342 no
longer re-creates `app.guard_attendance_clock_policy_revision()`: its company-only
body would have replaced 4600's guard and refused every group-wide revision. 4600's
guard already reads only the prior ordinal and effective_from, which is all 4342
needed. 4342 has never been applied, so only its bytes change: SHA256
`be818457c18cd823f0cae24c5d8eeb3e51923ed16a7451c76cb6fcb18da8fe2a` becomes
`e517de07fd7f1d536374ade1a23895b5064e459dcf3af30652b23c85554fe303`. Its history
function and restrictive audit-read policy still match company rows only, as the
4600 reservation recorded. `ai_hr_app` therefore cannot read group-wide
`attendance-rule.clock-policy.scheduled` events; that remains an owner decision.
Main adds no `app` function, so the notification helper contract pin stays 2399.
The AI Centre upgrade fixture now binds incoming `8d5254eb` (729 ledger rows).

The read-only survey covered 7,256 refs: 545 distinct committed journal blobs, all
parseable, plus one ref without a journal. It also covered 247 readable worktree
journals among 1,264 registered worktrees. Above idx 4100 / when 1793330004400 it
found the peer claims 4700–4703 (idx 4100–4103), main's 4800, 4900–4902 (idx
4300–4302 / when 1793330004600–1793330004602), 9001–9004, and the 98xx/99xx
bulk-job, Access and Home claims with timestamps from 1793330009820. None occupies
idx 4201–4243 or when 1793330004501–1793330004543. A raw tuple scan of the one
unparseable peer worktree journal (feedback-menu-operator-toggle-616263) found no
occupant either. Refresh the peer survey and the installed ordered ledger before
release admission. This reallocation grants no installation authority.
# Attendance workflow skipped levels and preview history (4452ba3c) — 10 November 2026 MYT (unapplied)

The board staging release moves the unapplied reservation `4501_attendance_workflow_skipped_levels` to `4901_attendance_workflow_skipped_levels`
at idx 4301 / when 1793330004601, because main now ends at 4800 (idx 4200 / when
1793330004500) and a lower timestamp would be silently skipped after it. The SQL bytes
are unchanged and were never applied anywhere. A survey of main and the 150 most recently
updated origin heads found no other claim between when 1793330004500 and 1793330009820;
4902 (idx 4302) is PR 240's. Recheck peer claims and the installed ledger at admission;
this grants no installation authority.

# Import History section type (ccd3a65c) — 10 November 2026 MYT (unapplied)

The board staging release moves the unapplied reservation `4500_import_history_kind` to `4900_import_history_kind`
at idx 4300 / when 1793330004600, because main now ends at 4800 (idx 4200 / when
1793330004500) and a lower timestamp would be silently skipped after it. The SQL bytes
are unchanged and were never applied anywhere. A survey of main and the 150 most recently
updated origin heads found no other claim between when 1793330004500 and 1793330009820;
4902 (idx 4302) is PR 240's. Recheck peer claims and the installed ledger at admission;
this grants no installation authority.

# Shared Leave Groups AI read control — 10 November 2026 MYT (unapplied)

Branch claude/fb-50d9b809-shared-leave-groups reserves `4800_ai_shared_leave_groups_read`
at idx 4200 / when 1793330004500, one INSERT registering the AI Centre control
`read:shared_leave_groups`. A read-only survey of 7,071 refs (531 committed journal
blobs) found committed peers through `4601_last_login_event_index` (idx 4001 /
when 1793330004301); 250 readable worktree journals added two uncommitted, mutually
conflicting `4700_*` claims at idx 4100 / when 1793330004400, so this reservation
sits above them. The source base f07f32dcd ends at `4202` (idx 3602). Recheck the
published baseline, ordered ledger and peer claims before admission. The reservation
grants no installation authority.

# Security Center Last Login index — 10 November 2026 MYT (unapplied)

Branch claude/fb-07c98c36-users-account-actions holds the coordinator's
reservation `4601_last_login_event_index` at idx 4001 / when 1793330004301,
above the peer reservations through 4502 (idx 3902 / when 1793330004202) and
the Schedule Group builder's 4600. The SQL adds one partial index on
domain_event for app-user.logged-in reads; no data changes. Recheck peer claims,
the published baseline and the ordered applied ledger at admission; this
reservation grants no installation authority.

# Schedule Group configuration (c03670cc) — 10 November 2026 MYT (unapplied)

Branch claude/fb-c03670cc-schedule-group-tabs reserves
`4600_attendance_clock_policy_group_scope` at idx 4000 / when 1793330004300, above
the peer reservations through 4502 (idx 3902 / when 1793330004202) and below 4601,
which is reserved for the Users builder. It lets `attendance_clock_policy_revision`
hold group-wide (company_id NULL) revisions with their own ordinal/date chain and
group-administrator write check. It adds no column to any table. It re-creates the 4202 guard function reading only
ordinal/effective_from, so it stays compatible with the peer
`4342_attendance_clock_policy_audit_scope` (when 1793330004042) on
codex/architecture-leave-withdraw-snapshot-test-20261110; that peer's audit-read
policy and history function match company rows only. Recheck peer claims and the
installed ledger before admission; this reservation grants no installation authority.

# Schedule Group clock policy — 10 November 2026 MYT (unapplied)

Reserve `4202_attendance_clock_policy_revisions` at idx 3602 and when
1793330003902, after the joint candidate's 4200 employee digest and 4201
Attendance Formula retirement. The allocation survey found no competing claim
across 3,813 distinct Git heads, 516 committed journal blobs and 348 readable
worktree journals. The staging source `5c990a639` was observed healthy with an
exact 723-entry applied ledger ending at 4101. Recheck the published baseline,
ordered ledger and peer claims before admission. The reservation grants no
installation authority.

# Joint AI Functions, Attendance and architecture candidate — 10 November 2026 (private proposal)

The exact Streamline AI Functions and Schedule Group candidate
`f07f32dcd0ccaeb6b49d40f2b6c64307b9bf80fc` supplies the unchanged
726-entry journal prefix. Its three migrations follow the 723-entry
observed Board 2 staging ledger on `5c990a639607b404a6d8fc7f78ca4752d2461476`.
The employee digest, Attendance Formula Builder retirement and Schedule Group
clock policy migrations retain their original identities and SQL bytes.

Reallocate only the 42 unapplied migrations from architecture candidate
`41accb95fd4408817a541736ffc11760f25b185a`. Keep their dependency order
and all SQL payload bytes. The proposed architecture allocation is idx
3700–3741 with timestamps 1793330004000–1793330004041, after the three
Streamline and Schedule Group entries. This yields 768 active migrations
before any later independently reviewed append. The first 38 architecture
tags are unchanged. The final four names use the later reservation:

| Superseded architecture tag | Candidate tag | idx | when |
| --- | --- | ---: | ---: |
| `4200_assistant_rewards_return_presentation_snapshot` | `4338_assistant_rewards_return_presentation_snapshot` | 3738 | 1793330004038 |
| `4201_assistant_rewards_calendar_cancel_presentation_snapshot` | `4339_assistant_rewards_calendar_cancel_presentation_snapshot` | 3739 | 1793330004039 |
| `4202_ai_management_presentation_snapshot` | `4340_ai_management_presentation_snapshot` | 3740 | 1793330004040 |
| `4203_home_leave_presentation_snapshot` | `4341_home_leave_presentation_snapshot` | 3741 | 1793330004041 |

The local read-only peer scan covered 6,826 refs, 517 distinct readable
committed journal blobs and 606 readable worktree journals. It found no
claim in this block. The only local referenced tree without a migration
journal contains release evidence alone. The architecture candidate journal
was verified directly from its own checkout. Raw tuple scans of five
unparseable worktree journals also found no occupant. Refresh the complete
peer survey and installed ordered ledger
before reservation or release admission. This proposal carries no deployment
authority.

The current AI Centre owner fixture uses the exact 726-entry incoming
checkpoint and applies the following 38 architecture migrations through the
mandate write-order migration. The broader populated upgrade must also apply
the final four presentation migrations and check the full 768-entry ledger.
Rehearse the actual direct 723-entry staging transition if staging still uses
Board 2, and separately rehearse the 726-entry transition to cover both
migration transaction boundaries.

Append `4342_attendance_clock_policy_audit_scope` at idx 3742 and when
1793330004042. This adds company-scoped audit reads and keeps operational
dated reads and inserts available. The original Streamline clock-policy
migration remains byte-identical. The combined journal now has 769 entries.
The populated upgrade rehearsals must include the final audit scope migration.
The refreshed survey covered 3,762 public heads and 519 locally readable
committed journal blobs. It resolved the other 58 public heads separately,
including one without a migration journal. No peer claimed this position.


# Home leave review presentation — 10 November 2026 (provisional)

The architecture qualification candidate proposes `4203_home_leave_presentation_snapshot`
at idx 3641 and when 1793330003941 after the 764-entry journal ending in 4202
on `ba0d89d9e53bfe6663affe3e0ea3fff5fff20f47`. The append gives Home one native
metadata projection for its three leave review lists. Existing custody,
confirmation and retention routines keep their existing permissions and bytes.

The read-only peer survey checked 3,757 public heads, 517 distinct locally
readable committed journals and 348 readable journals among 1,625 registered
or discovered worktree paths. Exact public reads resolved another 56 journals
and confirmed the remaining evidence-only ref has no journal. The observed
maximum was idx 3640 and when 1793330003940. Preserve all 764 preceding entries
and their SQL bytes. Refresh peer allocations, accepted source and the actual
installed ledger before release admission.

# AI management presentation snapshot — 9 November 2026 (unapplied)

Reserve `4202_ai_management_presentation_snapshot` at idx 3640 and when 1793330003940
after the 763-entry architecture journal ending in 4201. The append enables
provider metadata and spend status reads inside the same read-only snapshot.
Preserve all 763 earlier entries and their SQL bytes. Refresh peer allocations
and verify the installed ledger before release admission.

# Assistant Annual Rewards Return snapshot — 9 November 2026 (unapplied)

Reserve `4200_assistant_rewards_return_presentation_snapshot` at idx 3638 and
when 1793330003938 after the 761-entry architecture journal. It appends an
Assistant chooser that reads the existing policy and Rewards facts from one
read-only snapshot. The allocation survey found no competing claim above idx
3637 / when 1793330003937. Verify the accepted source and installed ledger
before release admission.

Reserve `4201_assistant_rewards_calendar_cancel_presentation_snapshot` at idx
3639 and when 1793330003939. It extends the same presentation policy to Calendar
and Cancel choices. The 4200 migration bytes and earlier journal entries stay
as recorded.

# Architecture after the five approved board items — 9 November 2026 (provisional)

The private release-first preview uses the exact `8527509182bf5f0a63bd31b2e863ee74090933d5`
candidate as its prospective base. Staging adoption and the handback are pending.
The preview preserves that candidate's complete 723-entry journal prefix and all
corresponding SQL. It reassigns only the 38 unapplied architecture entries to
idx 3600–3637 and timestamps 1793330003900–1793330003937. The original tag names,
SQL bytes and dependency order stay intact.

The read-only survey observed a maximum idx 3501 and timestamp 1793330003801 across
3,711 public heads, 513 distinct committed journals, and 505 readable registered
worktree journals. The one public evidence-only branch has no migrations. Recheck
the actual accepted source, complete applied ledger, and current peer allocations
before freezing a release candidate.

# Approved Rewards and Attendance follow-ups — 9 November 2026 (unapplied)

The approved-item coordinator reserves `4100_rewards_review_creator_independence`
at idx 3500 / when 1793330003800 and `4101_attendance_formula_company_scope`
at idx 3501 / when 1793330003801, in that order in the combined source.
 The staging release merge preserves the 721 installed entries through
`4002_attendance_prepare_review_only` (1793330003602) on `7f3230330`. The
refreshed audit found no competing reservation at either position across 6,891
refs, 1,076 committed journal blobs, and 920 readable worktree journals.
Preserve the complete source prefix and all applied SQL bytes. Recheck peer
claims and the exact installed ledger before release admission.

# Board 3 after payroll — 9 November 2026 (unapplied reallocation)

The agreed release order is the six-item Board batch, payroll PR236, then Board 3 PR238.
Payroll reserves3900 at idx3200 / when1793330003500, above Board 3's former
3800–3802 timestamps. To prevent those still-unapplied additions being skipped,
branch codex/board3-staging-20261109 supersedes only its own reservations:

| Former tag | New tag | idx | when |
| --- | --- | ---: | ---: |
|3800_attendance_workflow_lifecycle_scope|4000_attendance_workflow_lifecycle_scope|3300|1793330003600|
|3801_personnel_employment_filter_projection|4001_personnel_employment_filter_projection|3301|1793330003601|
|3802_attendance_prepare_review_only|4002_attendance_prepare_review_only|3302|1793330003602|

All three SQL payloads remain byte-identical; only filenames, journal allocations and
one test's file reference change. The fresh read-only audit covered6645refs,
1067committed journal blobs and811readable worktree journals, finding peer maximum
3900 / idx3200 / when1793330003500. The last independent installation observation
was healthy4ae7953 with710rows through1793330003000; earlier releases are still
qualifying, not accepted here. Preserve every incoming applied SQL/hash/journal row.
Refresh the actual accepted source, complete ledger and peer reservations at admission;
this allocation grants no lease, installation or acceptance authority.

# Missed clock-out Prepare/review-only — 9 November 2026 (unapplied reservation)

Branch codex/board3-loop-review-20261109 reserves 3802_attendance_prepare_review_only,
idx3102 / when1793330003402. The refreshed read-only audit scanned 6615 refs,
1063 committed journal blobs and 1086 worktrees (801 parseable plus two conflicted
WIP journals), with peer maximum3801. The installed ledger contains710 entries
through watermark1793330003000. Preserve the full current source prefix through
3800/3801 and all applied SQL bytes. This is a source reservation; recheck peer
claims and the installed ledger before admission. It grants no deployment authority.

# Attendance workflow lifecycle and scope — 9 November 2026 (unapplied reservation)

Branch codex/board3-workflow-20261109 reserves 3800_attendance_workflow_lifecycle_scope,
idx3100 / when1793330003400. The coordinating Board 3 controller refreshed main/alpha,
all committed ref journals and readable registered worktree journals, and the read-only
staging ledger. The peer six-item source reserves through3706 / idx3006 /
when1793330003306; the live ledger has710 entries with watermark1793330003000.
Preserve the complete integration and installed SQL/hash prefixes. Recheck peer claims
and installed ledger before admission. This reservation grants no deployment authority.

## Personnel list Employment filters — 9 November 2026 (unapplied reservation)

Branch codex/board3-personnel-20261109 reserves 3801_personnel_employment_filter_projection, idx3101 / when1793330003401, after the coordinated refs/WIP survey found peers through3706 / idx3006 / when1793330003306. The read-only live survey had710 applied rows through1793330003000. Preserve the full original journal prefix and every applied SQL byte. Workflow setup owns3800 / idx3100 / when1793330003400. Recheck peer claims and installed ledger at admission; this reservation is not deployment authority.

# System Labels company scope — 8 November 2026 (unapplied reservation)

Branch codex/board1-system-labels-plan-20261108 reserves 3400_system_label_company_scope, idx2700 / when1793330003000. A fresh scan of 495 distinct committed journals and readable registered worktree journals found maximum idx2603 / when1793330002903 through3303. A read-only live survey matched 709 applied entries with watermark1793330002801, below this reservation. Preserve the full current main/alpha prefix and the then-installed prefix. Recheck live ledger and peer claims before admission; this is source allocation only.

# Coordinated migration reservations

## Architecture38 after selected alpha717 — 9 November 2026 (owned uninstalled reallocation)

This amendment supersedes ONLY the38 owned, independently proven uninstalled
architecture reservation tuples listed below. Preserve their tags, filenames,
whole SQL bytes and dependency order. The complete selected alpha
e70686353134de3471f08fe7a27e937f14fdcc95 717-entry prefix remains whole;
append this38-entry suffix at idx3400–3437 / when1793330003700–1793330003737.
The canonical result has755 rows and755 active SQL files. The superseded2301
and3103 payloads remain whole historical fixture inputs outside the active
migration directory; they are not extra canonical migrations.

Root's fresh successful origin fetch retained main00a27edbe and alphae7068635.
The subsequent stable source-only namespace survey captured6683refs,
1117registered worktrees,3626root trees,724migration trees,507committed journal
blobs and345allocation document blobs. Prior maxima were tag4002,idx3302 and
when1793330003602. Malformed/foreign WIP and all readable literal claims were
preserved and included; no foreign reservation is rewritten or cancelled here.
Actual read-only staging evidence records the whole710 ordered-id ledger through
1793330003000, the two retained0180/0212 applied-hash identities and absence of
all38 owned SQL hashes. This source amendment does not refresh that installation
claim or grant an installation lease. Recheck actual full prefix/roles/reservations
and native compatibility at release admission; production remains held.

Foreign payroll3900 and Board34000–4002 are NOT selected. If this higher timestamp
suffix is installed first, their owners must reallocate/rebase any still-pending
lower-watermark release under their own authority. If a foreign release lands
first, refreeze the actual ledger/source and re-evaluate our native preimages
before admission. No automatic queue priority or deployment is granted.
The later common read-only append is unallocated and excluded from this755.

| Owned tag | Superseded idx / when | Current idx / when |
| --- | --- | --- |
| 2103_system_performance_read_guards | 2510 / 1793330002810 | 3400 / 1793330003700 |
| 2104_contract_navigation_role_guards | 2511 / 1793330002811 | 3401 / 1793330003701 |
| 2105_authorization_navigation_plans | 2512 / 1793330002812 | 3402 / 1793330003702 |
| 2124_ai_control_navigation_candidates | 2513 / 1793330002813 | 3403 / 1793330003703 |
| 2125_approval_subject_batch | 2514 / 1793330002814 | 3404 / 1793330003704 |
| 2129_personnel_native_paging | 2515 / 1793330002815 | 3405 / 1793330003705 |
| 2131_ai_read_only_metadata_locks | 2516 / 1793330002816 | 3406 / 1793330003706 |
| 2132_ai_metadata_claim_preview_index | 2517 / 1793330002817 | 3407 / 1793330003707 |
| 2133_ai_action_read_only_lock | 2518 / 1793330002818 | 3408 / 1793330003708 |
| 2134_claim_visibility_set_membership | 2519 / 1793330002819 | 3409 / 1793330003709 |
| 2135_profile_presentation_read_lock | 2520 / 1793330002820 | 3410 / 1793330003710 |
| 2136_grant_admin_role_precheck | 2521 / 1793330002821 | 3411 / 1793330003711 |
| 2137_home_peer_cohort_batch | 2522 / 1793330002822 | 3412 / 1793330003712 |
| 2138_ai_pause_company_discovery | 2523 / 1793330002823 | 3413 / 1793330003713 |
| 2139_workforce_bounded_read_plan | 2524 / 1793330002824 | 3414 / 1793330003714 |
| 2252_probation_navigation_capability_probe | 2525 / 1793330002825 | 3415 / 1793330003715 |
| 2141_approval_nonadmin_visibility_batch | 2526 / 1793330002826 | 3416 / 1793330003716 |
| 2212_payroll_audit_claim_lookup_indexes | 2527 / 1793330002827 | 3417 / 1793330003717 |
| 3210_attendance_shared_workflow_submission_lock | 2528 / 1793330002828 | 3418 / 1793330003718 |
| 2302_company_ancestry_early_exit | 2529 / 1793330002829 | 3419 / 1793330003719 |
| 2303_admin_grant_direct_scan | 2530 / 1793330002830 | 3420 / 1793330003720 |
| 2304_payroll_grant_direct_scan | 2531 / 1793330002831 | 3421 / 1793330003721 |
| 2403_personnel_bounded_overview | 2532 / 1793330002832 | 3422 / 1793330003722 |
| 2503_attendance_pending_visible_headers | 2533 / 1793330002833 | 3423 / 1793330003723 |
| 2504_notification_event_processing | 2534 / 1793330002834 | 3424 / 1793330003724 |
| 2505_workforce_picker_facts | 2535 / 1793330002835 | 3425 / 1793330003725 |
| 2506_notification_receipt_retention | 2536 / 1793330002836 | 3426 / 1793330003726 |
| 2507_attendance_header_column_grants | 2537 / 1793330002837 | 3427 / 1793330003727 |
| 2508_notification_receipt_grants | 2538 / 1793330002838 | 3428 / 1793330003728 |
| 2509_principal_statement_plan_reuse | 2539 / 1793330002839 | 3429 / 1793330003729 |
| 2510_capability_statement_plan_reuse | 2540 / 1793330002840 | 3430 / 1793330003730 |
| 2701_personnel_typed_overview_filter_fields | 2541 / 1793330002841 | 3431 / 1793330003731 |
| 2903_notification_receipt_cycle_authority | 2542 / 1793330002842 | 3432 / 1793330003732 |
| 3001_employment_membership_initplan | 2543 / 1793330002843 | 3433 / 1793330003733 |
| 3102_assignment_membership_initplan | 2544 / 1793330002844 | 3434 / 1793330003734 |
| 3211_access_editor_native_owner_presentation | 2545 / 1793330002845 | 3435 / 1793330003735 |
| 3500_ai_centre_architecture_compatibility | 2800 / 1793330003100 | 3436 / 1793330003736 |
| 3501_ai_centre_mandate_write_order | 2801 / 1793330003101 | 3437 / 1793330003737 |

All earlier sections below remain historical reservation records. Only these38
owned uninstalled tuples are superseded by this amendment.

## Architecture / AI Centre compatibility — 8 November 2026 (reserved, uninstalled)

Reserve `3500_ai_centre_architecture_compatibility`, idx2800 / when1793330003100,
and `3501_ai_centre_mandate_write_order`, idx2801 / when1793330003101.
These are append-only source reservations; their SQL, exact guarded preimages
and populated upgrade/native concurrency qualification are still pending.
Preserve the complete canonical709 prefix, architecture36 suffix, all existing
SQL bytes and journal tuples. No installed migration is rewritten.

A fresh full-origin fetch and stable read-only survey covered6460refs,
3495root trees,708migration trees,496committed journals and752readable worktrees.
Prior maxima were3400 / idx2700 / when1793330003000; two foreign malformed
journals were preserved and their literal claims included. A subsequent stable
document-reservation scan covered6462refs,336distinct allocation documents and
726worktree documents; neither new tag, index nor timestamp was claimed.
The read-only staging catalogue observed709applied rows through1793330002801,
with the same complete row set as the earlier audit. The two documented
historical source/ledger hash exceptions remain unchanged; this is not a new
identity waiver. Recheck actual refs, competing WIP and the target ledger before
admission. Source reservation grants no installation or deployment authority.
Production remains held.

## Six board items after System Labels — 9 November 2026 (unapplied reallocation)

The qualified, published System Labels source4ae7953eb owns incoming release
lease67 and migration3400 (idx2700 / when1793330003000). Preserve its710-row
source prefix; actual installed arrival and complete ordered hashes still require
independent confirmation before admission. No incoming acceptance is inferred here.

This coordinator moves only its seven still-unapplied migrations3300–3303 and
3600–3602 to3700–3706, idx3000–3006 / when1793330003300–1793330003306, preserving
their dependency order and every SQL payload byte. This supersedes those earlier
source reservations below. The717-row candidate retains the incoming prefix;
no applied file, journal row, hash or pending foreign reservation is rewritten.
A refreshed read-only survey found1057 distinct journals and781 readable worktree
journals, with maxima3602/2902/1793330003202, all owned here; peer3500/3501 remain
reserved to their owner and are not silently included. Refresh peers, refs and the
actual live ledger before release. This reservation grants no lease or deployment.


## Attendance Formula overtime binding — 8 November 2026 (unapplied)

Reserve3602_attendance_formula_overtime_binding, idx2902 / when1793330003202.
A fresh full origin fetch and survey found1056 journal blobs and809 readable
worktrees, with maxima3601/2901/1793330003201, all owned by this coordinator.
The new evidence remains below the existing overtime parent and settlement.
No current assignment/version UUID is substituted. Refresh the live ledger and
peer claims at release admission; this reservation grants no staging lease.


## Attendance Formula calculation evidence — 8 November 2026 (unapplied)

The board coordinator reserves3600_attendance_formula_results at idx2900 /
when1793330003200, plus3601_attendance_formula_payroll_source at idx2901 /
when1793330003201. Both extend the existing Attendance/Payroll owners. Fresh main/alpha82859db9a preserve the709-row installed prefix.
A read-only survey found1054 distinct journals,805 readable worktrees and
maxima3501 / idx2801 / when1793330003101. An independent live comparison
matched all709 ordered hashes through1793330002801. This is a reservation
only; refresh peer claims and live ledger at release admission.


## Attendance Formula Builder — 8 November 2026 (unapplied source reservation)

Branch `codex/board-staging-integration-20261108` reserves
`3303_attendance_formula_versions`, idx2603 / when1793330002903, after its existing
3300–3302 reservations. A refreshed read-only survey found1049 distinct journal blobs,
725 readable worktree journals and maxima3302 / idx2602 / when1793330002902.
Freshly fetched main and alpha remain29d9edcbc; the integrated incoming9dd3847b4
prefix is preserved. An independent read-only staging ledger comparison matched all709
ordered rows against9dd3847b4, through1793330002801. The foreign release lease remains
owned by its controller; this reservation neither installs SQL nor authorizes deployment.
Recheck peers, refs and the complete live ledger at admission. These new tables hold
formula configuration and testing/audit evidence, not another payroll or OT settlement ledger.

## AI centre after accepted PR233 — 8 November 2026 (unapplied reallocation)

The installed PR233 source `29d9edcbc4368be871688e9fdf35347676a7841c`
ends with 707 ordered migrations through `3110_attendance_workflow_owner_rls`,
idx 2410 / timestamp 1793330002710. Preserve that complete applied prefix
and every SQL byte. The owner-authorized PR233-first release order moves only
PR230's still-unapplied source reservations: `2700_ai_centre_controls` becomes
`3200_ai_centre_controls` (idx 2500 / when 1793330002800), and
`3000_ai_centre_function_coverage` becomes `3201_ai_centre_function_coverage`
(idx 2501 / when 1793330002801). Both SQL payloads remain byte-identical.
The old 2700/3000 reservations below are superseded and were never installed.
A refreshed survey found pending journals through tag 3103 / idx 2403 /
when 1793330002703; the separately checked 3110 reservation was free and is
now applied. The peer owner acknowledged that 3200/3201 remain reserved here.
Recheck actual refs, peer claims and installed ledger at admission. This is
source allocation, not deployment authority.

## Closed staging architecture reconciliation — 8 November 2026 (draft, uninstalled)

Root reserves36 suffix entries at idx2510–2545 / when1793330002810–1793330002845,
following the exact707-entry reviewed staging feature/owner-repair prefix.
The old36 architecture reservations retain their original source history;34 SQL
files stay byte-identical. Superseding drafts3210 (idx2528/when1793330002828)
and3211 (idx2545/when1793330002845) require separately reviewed native guards,
respectively preserving3101 shared-company trigger behavior and the real Access
native owner. Their source hashes and actual qualification remain pending.
Do not install this draft or treat unfilled identities as accepted migrations.

The fresh ref/WIP survey observed6061 refs,3232 root trees,681 migration trees,
487 committed journals and516 readable worktrees, with stable captured claims.
File/journal maxima were3111 /2411 /1793330002711; additionally retain the explicit
PR230 documented3200/3201 reservations at2500/2501 and1793330002800/2801.
One preserved foreign malformed journal and this then-unresolved merge journal
contributed their literal claims. Recheck fresh competing claims at admission.

Read-only staging retained706 exact applied rows and both architecture-superseded
drafts absent. This reservation supports ONLY the reviewed staging lineage;
production's current applied history is unverified and production remains held.
No universal never-applied claim, replay waiver or ledger update is authorized.
See [the explicit mapping](qualification/architecture-staging-lineage-reservations-20261108.json)
and [the native-owner/history decision](adr/2026-11-08-staging-architecture-history-and-native-owners.md).


## Access editor presentation — 8 November 2026 (uninstalled)

Reserve `3103_access_editor_presentation`, idx2403 / when1793330002703.
SQL SHA-256 `bb171333ef940c173ac9ca0a647398116dfd8ee8dd87d77c8f59e92b0281fe47`.
Fresh main/alpha both identify109a046ef38f90514f1da458056aa09e015a47a4.
An all-ref/tag/root-tree and captured-WIP scan covered5898 refs,3151 root trees,
678 migration trees,484 committed journals and439 readable worktrees. All captured
migration WIP remained stable. Previous maxima were3102 /2402 /1793330002702;
one malformed foreign journal was preserved and its literal claims included.
All739 predecessor entries and historical SQL bytes remain unchanged.

The exact predecessor native bootstrap body/identity/ACL must match before one
canonical eligibility predicate is factored privately. Original locking,
initialization effects, grants, recovery invariant and audit remain. A new narrow
native projection enforces RR/RO, current principal/login and current configure
authority; only a legitimate uninitialized bootstrap actor receives an explicit
status. The isolated prototype42392922965 passed43 tests, including held Access/
History and retained command correctness. This is component evidence, not actual
append, populated upgrade or installed-application acceptance. The guarded append,
application adoption, complete upgrade identities and actual target ordered ledger
still require qualification. Recheck reservations and installed watermark before
integration/installation. Production remains on hold.

## Typed Personnel overview filters — 7 November 2026 (uninstalled)

`2701_personnel_typed_overview_filter_fields`, idx2001 / when1793330002301,
SQL SHA-256 `87b1b0a0dd532eda1211dddcd5af2a8b14013a66615527cffa3c1be449d0daf8`.
A fresh full origin fetch and scan covered3005 distinct heads,669 migration trees,
476 journals and344 readable worktrees. Competing maxima were2700 /2000 /
1793330002300, including literal bounds from one preserved malformed foreign journal.
The append guards the exact narrow projection body/security and immediate assignment
exclusion, retains native scope/date owners and the full page DTO, and returns typed
filter facts without per-row JSON construction. The isolated50k experiment42345694089
measured603/625/783ms for initial/search/deep pages; production append and populated
upgrade qualification remain required. Reconcile the installed ledger before staging.
Production remains held.

## Capability statement planning — 7 November 2026 (uninstalled)

`2510_capability_statement_plan_reuse`, idx1830 / when1793330002130,
SQL SHA-256 `e5689d9c6a71e21176506a0576bd635e7c8d05c63dc76c8c492a41e2e7086f9f`.
Fresh origin refs and2991 distinct heads covered665 migration trees,473 journals
and341 readable worktrees. Maxima were2509 /1829 /1793330002129, including
literal claims from one malformed foreign journal, preserved unchanged.
The guarded replacement preserves the exact capability query and security
attributes while reusing its statement plan. Reversible native experiment
42341955362 retained live scope/deny/archive/group/support boundaries and
application-role refusal to call the private helper. Recheck current claims,
installed ledger and populated upgrade before release. Production remains held.

## Architecture correctness repairs — 7 November 2026 (uninstalled)

- `2506_notification_receipt_retention`, idx 1826, when 1793330002126, SQL SHA-256 `764bd405d99e398e35f2282202f07daf9c5f732cdbd67d19b35862849bfc88cf`.
- `2507_attendance_header_column_grants`, idx 1827, when 1793330002127, SQL SHA-256 `66f567a34ad2fd9cf17f181d7ec15b6b19f435890c0a55e6be219ddb3c28f8aa`.

Fresh main/alpha and local claims covered 2,962 distinct heads, 663 migration trees,
471 journals and 333 readable worktrees. The prior maxima were 2505 / 1825 /
1793330002125, including literal claims from one malformed foreign journal.
Recheck the target ledger and current reservations before installation.

A subsequent fresh scan (334 readable worktrees) found maxima 2507 / 1827 /
1793330002127. Append `2508_notification_receipt_grants`, idx 1828, when 1793330002128,
SQL SHA-256 `07eeadfb1db236283f2bcb7206e8a8274cfb637a3d1b53ddac75d40879ad6d3b` to remove inherited broad table grants.


The next candidate appends `2509_principal_statement_plan_reuse`, idx 1829, when
1793330002129, SQL SHA-256 `09135ed32933b61236c2dee1c05e39824155cedf8089364ef970755ca198bb88`.
It preserves both principal queries and their grants. PostgreSQL reuses statement
plans while evaluating identity and permissions on every call. The fresh scan
included 2,977 distinct heads, 665 migration trees, 473 journals and 339 readable
worktrees. Reconcile with the current installed ledger before any release.

## Minimal Workforce picker projection — 6 November 2026 (uninstalled candidate)

`codex/personnel-snapshot-reads-20261106` reserves `2505_workforce_picker_facts`,
idx 1825 / when 1793330002125 / SQL SHA-256 `af1fa920e5ded85fbb0c5f4aa5d016d341a519d38e461e5926301780a0ee49d4`.
Fresh main/alpha refs plus all available refs/worktrees covered 5415 refs, 468 journals,
660 migration trees and 330 readable worktrees. Observed maxima 2504 / 1824 /
1793330002124; one invalid foreign journal was preserved and literal claims included.
This projection preserves the full authorized picker population with seven existing fields;
it avoids building unused full-profile JSON. Recheck installed ledger and reservations before
integration or installation. Production deployment is held.

## Complete notification consumption — 6 November 2026 (uninstalled candidate)

`codex/architecture-correctness-20261106` reserves `2504_notification_event_processing`,
idx 1824 / when 1793330002124 / SQL SHA-256 `a473a533cd967d7ad2ac971e24b5141af87d25967b84b3ca491e42fa9f1d81ce`.
Freshly fetched refs and local worktrees covered 5412 refs, 467 distinct journals,
659 migration trees and 329 readable worktrees. Observed maxima: tag 2503, idx 1823,
when 1793330002123. One foreign invalid journal was preserved; literal claims were included.
This preserves the candidate's existing journal prefix and appends above all observed claims.
Recheck reservations and the installed ledger before integration; no installation or deployment
is authorized. Cutover preserves legacy cursor history without automatically replaying it.


## Pending Attendance headers — 6 November 2026 (provisional source reservation)

`codex/performance-staging-integration-20261105` reserves
`2503_attendance_pending_visible_headers`, idx 1703, when 1793330001903.
SQL SHA-256 `fca8d6436f259f4955e78da75155836083f5f970d9f5640377ffb89ce7ca7718`.
The remote/local tip and 325 readable worktree scan observed maxima 2502,
idx 1702, and when 1793330001902. The previously missing staging release
tip was fetched and has a lower journal index. Recheck remote reservations
and the installed ledger after the independent staging release settles.

The new reader returns only pending request headers and checks the reviewed
policy predicates before installation. Subject projection and actual
decision authorization remain with their existing owners. Application
role tests and populated upgrade rehearsal are required. No deployment is
authorized by this reservation.

## Bounded Personnel overview — 6 November 2026 (provisional source reservation)

`codex/personnel-narrow-production-20261106` reserves `2403_personnel_bounded_overview`,
idx 1603, when 1793330001803. SQL SHA-256 `1eac5d0a075e4505f69ac75f19e99e19f24fd189c93f82fd35b1c49f97ba228f`.
The local ref and worktree scan found claims through tag 2402, idx 1602 and
when 1793330001802. One foreign worktree has an invalid journal. Its literal
index and timestamp claims and SQL filenames were included, and its files
were preserved. Reconcile competing remote reservations and the actual
installed ledger before staging admission. The change has not been applied.

The append installs the guarded summary and bounded DTO functions. The
Personnel overview uses them for the qualified filters and retains the
existing query for other filters and scopes. Hosted parity and the 50,000
employee benchmark are component evidence. Populated upgrade, integrated
browser and concurrency verification remain required.

## Shared Attendance workflow submission lock — 6 November 2026 (unapplied)

`codex/performance-staging-integration-20261105` reserves
`2301_attendance_workflow_submission_shared_lock`, idx 1501, when 1793330001701,
above the observed `2300` reservation. The isolated candidate retains its
existing journal prefix and appends this migration without importing 2300.
The migration preserves the trigger owner, grants, and checks and changes only
the lock mode for workflow request insertion. Configuration writers retain the
exclusive lock on the same key. Recheck the integrated journal and installed
watermark before deployment.

## Combined performance integration — 5 November 2026 (unapplied)

`codex/performance-staging-integration-20261105` preserves the 694-entry main/alpha
journal prefix and appends 18 performance migrations at idx 1452–1469 and timestamps
1793330001652–1793330001669, retaining performance dependency order. The ref and
worktree scan found maximum tag 2251, idx 1451 and timestamp 1793330001651.
`2252_probation_navigation_capability_probe` replaces the standalone, unapplied
2140 mapping probe for this lineage because 2107 changes the authority to the
tenant capability. The other performance SQL files retain their reviewed bytes.
Recheck competing claims and the installed ledger before release. The combined
tail requires an ordinary populated upgrade rehearsal and does not authorize deployment.

## Non-admin approval subject visibility batch — 5 November 2026 (unapplied)

`codex/performance-nonadmin-batch-migration-20261105` reserves
`2141_approval_nonadmin_visibility_batch`, idx1394 / when1793330001541 /
SHA256 `d25a2cc9c4c30e6941b15a203fdf869f60e2a7cc34853b0fb40007d5fbd309a1`.
Fresh claims cover2430 heads,442 committed journals,605 migration trees and243 readable
worktrees through2140 / idx1393 / when1793330001540. Foreign malformed WIP and literal
claims remain untouched. Read-only staging matches all671 ordered canonical identities
through1793330001502 on74db3bb7621c33de256372162a1961ee320baf6e.

Guarded reversible native experiment41956573325 retained500 actual fixture principals,
scalar owner/DTO equality, live scope/delegation/revocation controls and exact owner/ACL
restoration. Ten49-subject manager reads measured1112ms original,44/47ms candidate and
1104ms restored. Eleven source/privilege/configuration/dependency drifts refuse55000
and roll back. These are component measurements, not500-user or million-row acceptance.

The exact tested append reuses the existing native visible-employment set once per
nonempty non-admin batch; unseen subjects keep the unchanged scalar purpose/delegation
reader. Administrator arm,1000-input limit, tenant joins, five fields, signature, owner,
ACL and all decision/writer locks remain unchanged. The predecessor and the qualified
set/scalar dependency bodies and security metadata are guarded. No authorization cache.
Installed purpose/visibility tests, four populated upgrades and compiler qualification
remain required. Complete BOARD roles stays excluded. No deployment is authorized.

## Probation navigation mapping probe — 5 November 2026 (unapplied)

`codex/performance-probation-navigation-migration-20261105` reserves
`2140_probation_navigation_mapping_probe`, idx1393 / when1793330001540 /
SHA256 `45c65af3ce13c35d8adaa1f4cb0caf55b92268d6b03be3af46b78bc88c922a83`.
Fresh claims cover2407 heads,441 committed journals,604 migration trees and234 readable
worktrees through2139 / idx1392 / when1793330001539. Foreign malformed WIP and its
literal claims remain untouched. Read-only staging matches all671 ordered canonical
identities through1793330001502 on74db3bb7621c33de256372162a1961ee320baf6e. Its native
Probation navigation body matches8ca468e565496b3845dca9a10beed985 and retains ai_hr_owner
ownership and application-only nonowner EXECUTE.

Guarded reversible native experiment41942549866 compared50 calls over five companies:
260ms original,58ms candidate,58ms warm,270ms restored. Actual employee, group and
named admin, expired/nonadmin mapping, foreign principal, archived/forged user and
module-disabled outcomes match. Seven source/security/privilege drifts refuse55000
and roll back; original function and owner/ACL are restored. These are component
measurements, not500-user acceptance.

The exact tested SQL preserves the first current-user check, all group bootstrap,
participant and PBP/GBS paths. Only absence of a native tenant/user admin mapping
skips two canonical configuration-admin calls; positives retain those exact owners.
No permission cache, writer lock or grant changes. Installed native, populated upgrade,
full compiler and combined browser/load checks remain required. Complete BOARD roles
stays excluded. No deployment is authorized.

## Bounded Workforce access plan — 5 November 2026 (unapplied)

`codex/performance-workforce-bounded-migration-20261105` reserves
`2139_workforce_bounded_read_plan`, idx1392 / when1793330001539 /
SHA256 `da60091cd9f282910810fc493c3edc5fb124819899d3e91f1d2376f704f0ac75`.
Fresh claims cover2403 heads,440 committed journals,603 migration trees and234 readable
worktrees through2138 / idx1391 / when1793330001538. Foreign malformed WIP and literal
bounds remain untouched. Fresh read-only staging inspection matches all671 ordered
canonical identities through1793330001502 on74db3bb7621c33de256372162a1961ee320baf6e.

Guarded native experiment41933862555 used50000 employments and retained every native
trigger. Twenty-five selected-person reads measured491ms original,154ms candidate,
152ms warm and475ms after exact restoration. Selected DTO/order, the complete full-list
digest, archived/forged refusals and private owner/ACL matched. Five predecessor/body,
volatility, application/public EXECUTE and configuration drifts refused with55000 and
rolled back. These are component measurements, not million-row page or500-user acceptance.

The exact tested append changes only the private helper's employment access plan into
mutually exclusive full-list/selected-ID branches. JSON projection, purpose/tenant guards,
NULL semantics, public wrappers and limits, owner and private ACL remain unchanged.
Installed native and populated-upgrade checks remain required. Earlier SQL bytes are
unchanged. Complete BOARD roles is excluded; no deployment is authorized.

## Necessary AI pause company discovery — 5 November 2026 (unapplied)

`codex/performance-ai-pause-purpose-context-20261105` reserves
`2138_ai_pause_company_discovery`, idx1391 / when1793330001538 /
SHA256 `bc44d218c30fcaa1db8a2f92e661be228cc4638fdfeb4280be0cacef388e5574`.
Fresh scan covers2396 heads,439 committed journals,602 migration trees and231 readable
worktrees through2137 / idx1390 / when1793330001537. Foreign malformed WIP and literal
claims remain untouched. Fresh read-only staging inspection matches671 ordered canonical
identities through1793330001502 on74db3bb7621c33de256372162a1961ee320baf6e. Both existing
control routines retain the same ai_hr_owner definer owner; the append preserves that owner.

Native reversible experiment41921332862 preserved150 company-pause audience outcomes,
live grant/reporting/archive/foreign-principal controls, omitted-default semantics and
a company pause published while a reader waited on the native barrier. All originals were
restored and the temporary helper removed; zero model runs occurred. For150 unpaused
checks,2137ms became393ms (warm361ms), returning2112ms after restoration. Disabled-company
checks retained the full original discovery and similar timing. These are component
measurements, not500-user capacity. The new private helper is the single control-context
owner: ordinary context/admission calls request full scope; Boolean pause checks skip
company discovery only when no company policy can deny them, decided under the unchanged
lock. Predecessor/default/owner drift refuses; no permissions, provider access or writer
locks expand. Installed native, ownership, populated-upgrade and browser/load qualification
remain required. Complete BOARD roles is excluded; no deployment is authorized.

## Home peer proof batching — 5 November 2026 (unapplied)

`codex/performance-home-cohort-batch-migration-20261105` reserves
`2137_home_peer_cohort_batch`, idx1390 / when1793330001537 /
SHA256 `25b659236aa53f5dfd268eef64dfbda0315bfdc84aca122463d37cb943555597`.
Fresh source scan covers2382 heads,438 committed journals,601 migration trees and231
readable worktrees through2136 / idx1389 / when1793330001536. Foreign malformed WIP
and literal claims remain untouched. Fresh read-only staging inspection matches all671
ordered canonical identities through1793330001502 on74db3bb7621c33de256372162a1961ee320baf6e.

Native reversible experiment41913005395 measured1541ms original,201ms candidate,
201ms warm and1524ms after exact restoration over1005 peers/1006 employments.
Public Team and Celebrations JSON matched exactly, including person deduplication and
birthday opt-out. The same dated-company proof now receives at most1000 points per call;
policy, caller, effective-date checks, ordering, owner, signature and private ACL remain unchanged.
The append refuses an unexpected predecessor. Installed migration, privacy/revocation,
populated upgrade and combined browser/load checks remain required. Complete BOARD roles
is excluded; no deployment is authorized. This is component evidence, not500-user acceptance.

## Administrator-role necessary precheck — 5 November 2026 (unapplied)

`codex/performance-grant-admin-negative-precheck-20261105` reserves
`2136_grant_admin_role_precheck`, idx1389 / when1793330001536 /
SHA256 `c2c67726492e0aa45bb601fe6f0c0e61c54ca39bbfb2658cad476958ced6a027`.
Fresh source scan covers2376 heads,437 committed journals,600 migration trees and231
readable worktrees through2135 / idx1388 / when1793330001535. Foreign malformed WIP
and its literal claims remain untouched. Main/alpha remain74db3bb7621c33de256372162a1961ee320baf6e.
Fresh read-only staging inspection again matches all671 ordered canonical identities
through1793330001502. No applied or committed SQL is rewritten.

Native experiment41905978845 preserved96 provided-grant/scope/error cases and all
function ACL/security/configuration metadata. The positive branch still calls the exact
canonical role/scope owner. A25,000-call mixed synthetic-grant component measured187ms
original,113ms candidate,114ms warm and189ms after independent exact restoration.
This is not500 concurrent users or a whole-system speed claim. The append refuses an
unexpected predecessor and changes only the existing helper body, retaining its signature,
owner, grants, stability and invoker mode. Populated upgrades and real permission/read/write
consumers require qualification. Complete BOARD roles is excluded; no deployment is authorized.

## Profile display read barrier — 5 November 2026 (unapplied)

`codex/performance-profile-display-read-lock-20261105` reserves
`2135_profile_presentation_read_lock`, idx1388 / when1793330001535 /
SHA256 `b05f44a52bce44559088003111d1cc36e734ed01971a3042766909128b2d82fd`.
Fresh source scan covers2366 heads,436 committed journals,599 migration trees and231
readable worktrees through2134 / idx1387 / when1793330001534. Foreign malformed WIP
and literal reservation bounds are preserved. Fresh main/alpha remain74db3bb7621c33de256372162a1961ee320baf6e.
Read-only staging inspection matches all671 ordered canonical identities through1793330001502.

Native regression41895432699 reproduced55P03 for both actual profile presentation and
Home photo reads behind a shared Access reader. The new function admits only native
read-only Read Committed transactions, takes shared Access then profile-policy locks,
and retains the required private generation-anchor existence check. Pure display readers
use it; all existing mutation helpers, physical generation locks, grants and policy owners
remain unchanged. Native concurrency/privacy/upgrade and browser/load qualification are
required. Complete BOARD roles is excluded; no deployment is authorized.

## Claims visibility membership plan — 5 November 2026 (unapplied)

`codex/performance-claims-set-membership-20261105` reserves
`2134_claim_visibility_set_membership`, idx1387 / when1793330001534 /
SHA256 `a489a4293bc835003a0c6ee3f77f68d3847c618827949b54d541290563d3f2f6`.
Fresh claims cover2363 heads,435 committed journals,598 migration trees and231 readable
worktrees through2133 / idx1386 / when1793330001533. Foreign malformed WIP and its literal bounds
remain untouched. Freshly fetched main/alpha are74db3bb7621c33de256372162a1961ee320baf6e.
The read-only staging ledger matches all671 ordered canonical identities through1793330001502;
its current Claim policy also matches the exact reviewed array-membership baseline.

Native experiment41889955844 used one million all-pending Claims, two tenants, ten companies and
500 employments. Actual group-HR preview852ms became329ms (warm304ms); restoring the original
policy returned794ms. Other-tenant group806ms became335ms and restored808ms. Exact counts,
ordered IDs and full metadata matched independent fixture oracles. Raw RLS scope checks,
SELECT FOR UPDATE, actual own draft create/edit/delete and admin/foreign refusals passed in all
phases. All native routines, grants, triggers, other policies and WITH CHECK stayed unchanged;
the original policy was independently verified restored. This is component evidence, not500-user
acceptance or deployment authority.

The append changes only the existing Claim policy's USING membership representation. The native
visibility function still executes per statement; tenant filtering, all other policies, write checks
and command/decision owners remain. A precondition refuses unexpected existing policy text. No
prior migration is edited. Upgrade and broader Claims/delegation verification remain required.
Complete BOARD roles is excluded. No deployment is authorized.

## Composed read-only action pause barrier — 5 November 2026 (unapplied)

`codex/performance-ai-action-read-lock-fix-20261105` appends
`2133_ai_action_read_only_lock`, idx1386 / when1793330001533 /
SHA256 `d22cc6aa2e0995a4b7368127ac4d0a2d0c8f18e4bc44a5ca31480ab5d144ea8f`.
Fresh source claims covered2351 heads,434 committed journals,597 migration trees and231 readable
worktrees through2132 / idx1385 / when1793330001532. Foreign malformed WIP and its literal bounds
were preserved. Main/alpha remain74db3bb7621c33de256372162a1961ee320baf6e; read-only staging
inspection matched all671 ordered canonical identities through1793330001502. Earlier SQL bytes,
including2131/2132, are unchanged.

Both frozen b3f500-user runs reached500 but failed. Their retained database logs identify32 and22
deadlocks, all in `app.ai_agent_action_unpaused(text)`: read-only feature checks held a shared
`ai-control` lock, then the individual-action check tried to upgrade it to exclusive. Native
regression41877288302 reproduced the same two-reader deadlock;13 existing tests passed and the new
composed guard failed. Preserve these failures as evidence; they are not accepted load results.

This append changes only the existing individual-action pause function. After its unchanged
Read Committed and known-action checks, native read-only transactions take the matching shared lock.
Every read/write call, pause writer and budget admission remains exclusive. Owners, signatures,
ACLs, pause values, command authority and provider gates stay unchanged. Concurrent complete action
guards, individual writer exclusion, native effects, populated upgrades and both load scenarios must
pass before acceptance. Complete BOARD roles remains excluded; no deployment is authorized.


## Assigned/Rewards read metadata and Claims preview index — 5 November 2026 (unapplied)

`codex/performance-ai-metadata-claims-index-20261105` appends
`2132_ai_metadata_claim_preview_index`, idx1385 / when1793330001532 /
SHA256 `ea9d1a6ee283b0586a835d98ee4c5e75196615a5f51d22d643966fc519c97508`.
Freshly fetched main/alpha remain74db3bb7621c33de256372162a1961ee320baf6e. The scan covered2343
heads,432 committed journals,595 migration trees and230 readable worktrees, through2131 / idx1384 /
when1793330001531. Foreign malformed WIP was preserved and its literal bounds included.
Read-only staging inspection matched all671 ordered canonical applied identities through
1793330001502. No applied SQL bytes changed;2131 is retained unchanged.

Native qualification41866680656 passed38 assigned-review tests; the original write-login helper
remained byte-identical while the metadata index used a separate private read-only helper.
Rewards qualification41868731475 passed11 tests, including read overlap, the same native busy
refusal, exact metadata/choices and actual annual return. Its original failed run41867307931 is
retained: function-default parser offsets moved during normalized DDL replay; the repaired assertion
normalizes only those source offsets and separately compares rendered default expressions.

Claims qualification41866667526 retained one million pending requests across500 employments,
ten companies and two tenants with every row trigger/constraint enabled. The covering index kept
all RLS/grants, exact counts and preview DTO/order unchanged for group HR, company HR, employees
and a foreign group. Group reads improved from1.11–1.17s to0.75–0.80s at one reader; index size
was86269952 bytes. This is component evidence, not500-user capacity. The existing employment/status
index remains because the new tenant-first index does not cover every existing access path.

The application opts in its default assigned metadata adapter and the separately qualified Rewards
choices/index only. All command intervals retain their write guards. Installed native checks,
populated upgrades, compiler and both500-user/browser scenarios remain required. Recheck allocation
before release admission. Complete BOARD roles stays excluded; no deployment or human approval
binding refresh is authorized.


## Read-only AI metadata locks — 5 November 2026 (unapplied)

`codex/performance-ai-shared-native-reads-20261105` appends
`2131_ai_read_only_metadata_locks`, idx1384 / when1793330001531 /
SHA256 `409262dd7b958eb8c2633556f9dba13ad637042efcb07b632a5bcea5c8131077`.
Freshly fetched main/alpha remain74db3bb7621c33de256372162a1961ee320baf6e.
The claim scan covered2337 heads,431 committed journals,593 migration trees and226 readable
worktrees, through2130 / idx1383 / when1793330001530. Foreign malformed WIP and its literal
bounds were preserved. Read-only staging inspection matched all671 ordered canonical applied
identities through1793330001502 on the same main source; no applied bytes were changed.

Reversible native runs41866642441 and41866654616 passed26 tests. Read-only policy reads and
own-review metadata overlap independent readers. Policy writers and actual AI admission remain
exclusive; read-only transactions cannot upgrade into effects. Company/feature decisions,
current actor binding, metadata fields and native confirmation remain authoritative.

This append changes only the two existing function bodies. Their owners, signatures and ACLs,
all raw-table grants and policies remain unchanged. The application opts in only its default generic
own-review metadata adapter; custom persistence and other review protocols retain their previous
transaction mode. Installed native checks, populated upgrades, browser and both500-user scenarios
remain required. Recheck claims before release admission. Complete BOARD roles stays excluded;
no deployment or human provider-approval binding refresh is authorized.


This record owns **unapplied reservations**, not the deployed database. Refresh canonical branch
journals and the actual staging watermark before journal integration or application. Preserve every
applied SQL/hash and exact journal prefix. Reservations do not authorize deployment or skipping the
owning release gate.

## AI centre function coverage — 7 November 2026 (unapplied source reservation)

Branch `codex/ai-centre-staging-integration-20261107` reserves
`3000_ai_centre_function_coverage`, idx 2300, when 1793330002600.
A fresh read-only scan of 3023 distinct ref heads, 480 distinct committed
journals and 355 readable worktree journals found maximum tag 2902,
idx 2234 and timestamp 1793330002534. One conflicted foreign worktree
journal was scanned conservatively for both sides' reservations and preserved.
The earlier proposed 2701 allocation is already used elsewhere and is not used here.
Preserve the exact approved PR229 prefix through 2600, then the existing
unapplied 2700 reservation. No installed SQL bytes are changed. Recheck the
actual installed watermark and peer claims at admission; this is source allocation only.

## AI centre controls — 7 November 2026 (unapplied source reservation)

Branch `codex/ai-centre-controls-stop-all-20261107` reserves
`2700_ai_centre_controls`, idx 2000, when 1793330002300. A read-only scan
of 5520 refs, 474 distinct journals and registered worktree journals found
maximum tag 2600, idx 1900 and when 1793330002200. Preserve the current
alpha journal prefix through 2406. Recheck peer claims and the actual installed
watermark before integration or application. This is source allocation only.

## Payroll reconciliation remarks — 6 November 2026 (provisional)

The feedback candidate reserves `2404_payroll_reconciliation_remark`, idx `1654`,
when `1793330001854`, SQL SHA-256
`a0b5e3df73af733fd19ec72c1333cbdf21e9a932123be476ea86b4bfafda3974`, and
`2405_rewards_review_activity`, idx `1655`, when `1793330001855`, SHA-256
`fb8f6d1be9e24589969329324174f74a2c3516dedf041ae8dad37f60d19afc20`, and
`2406_payroll_reconciliation_generation`, idx `1656`, when `1793330001856`, SHA-256
`38979689c8df2b486fdd1c104de7dd94e872ba8e0838e1d51cc8be119fa99113`.
The prior staging ledger matched all 697 entries through `1793330001700`.
The new installed source `dc36b7f0278001e1f57754f66ea5ce4ca24971ea` appends
`2450_personnel_search_projection` at idx 1550 / timestamp `1793330001850`.
The next installed source `b29d13e4c5a36062158db5cf2582bbc15eea1e49` appends
`2451_personnel_company_filter_choices` at idx 1551 / timestamp `1793330001851`.
The read-only staging ledger matches all 699 entries. The feedback candidate
preserves both Personnel migrations and keeps its three unapplied files above
the installed watermark. Recheck the installed ledger at release admission.

## Rewards whole-group grant foundation — 5 November 2026 (unapplied)

Branch codex/movement-organization-feedback-20261105 provisionally reserves
2250_rewards_whole_group_grants and 2251_company_display_group, journal
idx1450–1451 and when1793330001650–1793330001651.
The fetched main journal ends at 2211, and readable worktree journals include
peer claims through 2242 / idx1442 / when1793330001642. Recheck peer journals,
current integration refs and the installed watermark before integration.

## Approved expansion — 5 November 2026 (unapplied source reservation)

Branch codex/approved-expansion-20261105 reserves 2200–2209, journal idx1400–1409,
when1793330001600–1793330001609 for the approved Job Architecture, Rewards libraries/PAT/plan,
and statutory-readiness work. The initial read-only audit found 2437 distinct branch heads,
443 journal blobs and maximum file2141/idx1394/when1793330001541; registered worktree
journals were checked separately. No 2200-or-higher source claim was observed.
The complete main prefix through 2102 is preserved. These are source reservations only:
recheck current main/alpha, worktree WIP, peer claims and the actual installed ledger before
integration or installation. No live re-tag, future grade-track activation or deployment is authorized.

## Personnel typed paging and navigation — 4 November 2026 (unapplied)

The candidate preserves main/alpha `74db3bb7621c33de256372162a1961ee320baf6e` and its671 applied
identities, plus the five already pinned performance appends. A read-only staging check observed the same
source,671 rows and watermark1793330001502; all ordered hashes match under the existing historical SQL
identity owner. No applied SQL changes. Fresh all-ref/worktree scans covered2315 heads,429 committed
journals,585 migration trees and216 readable worktrees. The highest SQL claim was2128, journal index1372,
and timestamp1793330001525. Foreign malformed WIP was preserved and its literal bounds checked.

| Tag | idx | when | SQL SHA256 |
| --- | ---: | ---: | --- |
|2129_personnel_native_paging|1373|1793330001529|877fb32d3e85cd3c3476038b7d1787877a27f7633bdc5308d6c660e669dc1255|

Typed Workforce facts use the existing company-purpose owner. Bounded point projection supports the
existing2000-row ceiling; the original full-list API and bounded API share one private JSON owner.
Table/column grants and policies stay unchanged. The two navigation witnesses first select necessary
company candidates and retain their complete canonical subject checks. Existing function attributes,
owners and ACLs remain unchanged; new facts/point APIs are app-only, and the shared JSON helper is private.

Qualification41847785388 compared50000 native employments/assignments and every typed fact against the
original projection with zero mismatches, exact rows/counts/facets and fresh permission revocation.
Qualification41850084378 retained all15 navigation contracts and compared501-record denied navigation:
original calls around2.4s versus10–14ms for the candidate. Both are component evidence, not500-user or
million-Personnel acceptance. The combined app, populated upgrades and both500-user/browser scenarios
still require verification. Allocation must be checked again before release admission. Complete BOARD
roles remains excluded; no deployment or human provider-approval binding update is authorized.

## System performance native reads — 4 November 2026 (unapplied provisional)

`codex/performance-staging-native-20261104` preserves the accepted staging source
`3b3f94ccdc7bc6e3396caf0db2d103244413b291` and its complete656-entry journal/SQL prefix.
A fresh read-only ledger check observed656 applied rows through1793330000353. All ordered
identities match the existing `.github/ci/migration-history.mjs` authority, including its two
explicit original historical SQL archives; no source or ledger hash is rewritten.

| Tag | idx | when | SQL SHA256 |
| --- | ---: | ---: | --- |
|2103_system_performance_read_guards|1350|1793330001503|0f9ec0dfac05dfd46db765cdc868b0dfc14637e4c6266d229dea12f3691f8111|

The fresh source claim scan covered2206 heads/413 unique committed journals and
184 parsed worktree journals; maximum observed filename/index/timestamp was
2102/1349/1793330001502. One foreign WIP journal was not valid JSON; its literal
index/timestamp bounds and SQL filenames were also scanned, remained below those maxima, and
were preserved. Re-fetch claims and the live ledger before admission; this provisional reservation
claims no installation priority over other pending work, including main's later AI migrations.

This append owns the qualified Home role reporting-edge precheck, company-grouped visible employment
query with statement-plan reuse, and indexed necessary-only Attendance task discovery. The Attendance
keys/indexes derive from the earlier unapplied0887 prototype; its precheck retains all historical
reporting-line kinds conservatively. The later narrowing0892 prototype is excluded. Future composition
must reuse this installation rather than replay those old identities. A positive precheck always uses
the complete existing RLS/decision reader; no permission or result is cached.

The runtime load runner now uses normal journal migration rather than post-migration experimental
SQL installation. Existing applied SQL bytes remain unchanged. Complete BOARD roles0936–0945 remain
excluded. Native concurrency/security, populated-upgrade, browser and both500-user checks are still
required for this new aggregate. No deployment or provider-approval-binding update is authorized.

## Contract navigation performance — 4 November 2026 (unapplied provisional)

Fresh main/alpha refs were inspected; staging remains `3b3f94ccdc7bc6e3396caf0db2d103244413b291`.
A new read-only ledger check matched all656 ordered identities through1793330000353 under the
existing historical-identity authority. A fresh claim scan covered2218 heads/414 committed journals
and187 parsed worktrees; maximum filename/index/timestamp was2103/1350/1793330001503. The same
foreign malformed WIP journal was preserved and its literal bounds remained below these maxima.

| Tag | idx | when | SQL SHA256 |
| --- | ---: | ---: | --- |
|2104_contract_navigation_role_guards|1351|1793330001504|6aa941d06156cd4112ed9bd5ee6974323e96dc57b000e67f4ab21776f4459fcc|

This provisional append follows2103 and preserves the entire accepted staging prefix. Four existing
Contract role owners gain necessary native assignment checks before their complete original expressions.
Historical/revoked/out-of-company assignments deliberately remain positive candidates; they still pass
through the original entitlement, identity, dates, canonical GBS/PBP and company/workflow checks.
Function signatures, language, volatility, definer, owner, ACL and configuration remain unchanged.
Native comparison41786794833 measured100 active navigation probes over500 principals, with exact
original/candidate/restored outcomes and live authority controls. Positive populated workflow suites,
aggregate compiler/browser/load and populated upgrade checks remain required. Re-freeze allocation
before eventual admission. Complete BOARD roles remains excluded; no deployment is authorized.

## Tenant-isolation hardening (ADR-0174) — 4 November 2026 (provisional source claim)

`claude/wonderful-mccarthy-2fb38f` appends three migrations above the 668-entry main journal (`aa260e8d0`,
ending at 2011 / idx 811 / when 1793330001411 after the AI v2 release). Earlier claims (0968–0970, 1000–1002,
1500–1502) were overtaken in turn by the permissions series and then by that release; as agreed with the AI
Centre coordinator, the block that reached main second moves above the first. A read-only scan of 3879 local
and remote heads, 413 journal blobs and every registered worktree on 4 November 2026 found no `when` above
1793330001411, no file from 1016 to 1999 or from 2012 upward, and the permissions series at 1012–1015. These
take 2100–2102 with `when` = 1793330000000 + (file − 600), clear of the AI Centre's reserved 2012–2019
(`when` up to 1793330001419). The SQL changed only in its cross-references and the two 2003 letter tables.

| Tag | idx | when | SQL SHA256 |
| --- | ---: | ---: | --- |
|2100_employment_helper_tenant_pin|1347|1793330001500|f492c0306ec81e4fd8d976aeab82b23defa099093b31f360e7e02ebdf5d45b9a|
|2101_company_tenant_fk_not_valid|1348|1793330001501|5aaf9b7e1f06514771e46ae3303e2e375eb461ba3acf0f8bb21af510bf49eb18|
|2102_company_tenant_fk_validate|1349|1793330001502|b2a6af380bb89765c2b32b6edaf8b5c7707ca23901f22806cd9f8888856983b4|

2100 pins the employment helpers and `app.company_subtree` to the session tenant; 2101 adds 148 composite
company/tenant keys NOT VALID; 2102 checks the data and validates them. Unapplied source only: re-check main's
highest file, idx and `when` immediately before merge, keep each timestamp above every earlier-applied
migration, and relocate the idx with competing claims.

## Nine-item BOARD split: post-Noveri refresh — 3 November 2026 (unapplied)

The nine-item candidate preserves the complete648-entry journal from aligned main/alpha
`dfbcf85b1f03e6e3266df6244694079a98e17dc9`, including all0924–0929 applied SQL bytes.
An independent read-only live comparison matched all ordered timestamps/hashes through
1793330000329; the restricted0859 source function still has its original prosrc SHA256
`c3a2744b7924ff9e4313c579dc9d831c5101a5d2b265dcad380cbab63b645ca9`, restricted child owner,
SECURITY DEFINER and no child schema CREATE. Full ledger/custody evidence is retained privately.

| Tag | idx | when | SQL SHA256 |
| --- | ---: | ---: | --- |
|0935_password_account_unlock|763|1793330000335|3933f36ffe4ea3d4c0d47a2e0c27f6cf514dc8ba48942af7e241c60e829bafaa|
|0946_draft_creation_cohort_custody|793|1793330000346|cf06975c936963a98af73b2c602a32d599557a5791f461794564c03af066d390|

0935's old provisional idx757 is superseded by763 because Noveri's applied prefix now ends at762.
Its filename, timestamp and SQL bytes remain unchanged.0946 retains its prior reservation and
strictly increasing index gap; the existing validator permits gaps. A fresh read-only audit of1910
heads,331journal blobs and325worktrees found maximum filename946/idx793/when1793330000346 and no
parse errors. This is source coordination, not installation or lease admission.

0946 changes only the exact0859 restricted function's root-literal1 numeric exception, preserving
applied0859 bytes, OID, child ownership, ACL, function configuration, SECURITY DEFINER, compression,
size and all other numeric refusals. It is independently necessary for genuinely new SKBBK drafts.

The unfinished permissions0936–0945 remain excluded and unapplied. Their later owning release must
relocate entries above the then-installed accepted journal tail, and recognize/reuse0946's compatible
function body instead of requiring the obsolete0859 prosrc. Preserve every then-applied prefix and
SQL byte. The continuation owner has the original reservation handoff. Both LOGIN items and System
Optimization remain outside this nine-item scope. Recheck source claims and live ledger at admission.

## Idle sign-out policy — 2 November 2026 (provisional source claim)

`claude/idle-session-timeout` appends `0898_session_idle_timeout` (ADR-0171) as journal idx755 /
when1793330000298 on its own branch. Claims observed on 2 November 2026 ran to file0897, idx770 and
when1793330000297 across remote branches and registered worktrees, so the timestamp sits above all of them.
This is unapplied source only: re-freeze above the then-live ordered ledger, relocate the idx with the
competing claims and keep the timestamp above every earlier-applied migration before integration.

## V9 coordinated staging successor — 30 October 2026

The owner explicitly resumed this session, authorized merging V9 and deploying to staging, and appointed a release orchestrator. V9 is the next authorized application release after Board handback and the separate queue-guard verification window. No AI, MOBILE, performance or Bank feature payload is included. Production remains unauthorized.

The fresh canonical/accepted baseline is `2ab4f6c120a28692857e93adeed072d463713ab6`: preserve its complete571-entry journal and every applied SQL byte, including0721/0722 atidx684–685/when1793330000050–51. V9's earlier verification-only0713–0720/idx694–701/when42–49 positions were never installed and are superseded: those lower timestamps would now be skipped.

The freeze audit inspected1887 refs/237 unique journals plus476 registered worktree journals. Known unapplied AI personnel claims end at54 and performance0726 at55; none of the inspected worktrees claimed56 or later. The release orchestrator and the AI, parity, performance, MOBILE and Bank owners were notified. Lower provisional AI0703–0712 and other uninstalled claims must be reallocated above the actual installed watermark before their later owning release; they are not silently included or replayed here. Bank's proposed successor64/idx694 remains provisional until this release's actual handback.

V9 appends immediately after the installed prefix atidx686–693/when1793330000056–63. Six SQL bodies remain byte-identical to verified435d6f7a7. The still-unapplied0714/0719 bodies now implement the HTML’s explicit self-test behavior for pending/closed cases: the frozen recipient must equal the initiating actor, CC must be empty and no onboarding contact is permitted; real delivery remains restricted to submitted cases. The installed571-entry prefix and these eight allocated positions are unchanged. Revalidate the current source/ledger and peer claims before admission. This allocation does not waive authenticated aggregate verification, migration rehearsals, scoped rendered acceptance, the shared lease or exact staging arrival.

| Index | Timestamp | Filename | SQL SHA256 |
| ---: | ---: | --- | --- |
|686|1793330000056|0713_lifecycle_v9|7cd451abc6b6fd5a2a7bd46aae2078e6d7b33d795f07e2c132d42637a44aeb3f|
|687|1793330000057|0714_lifecycle_v9_email|6e2a5914825c1b89a73ba02c0da88f24c63c641ea6eab73280197b564387271b|
|688|1793330000058|0715_lifecycle_v9_email_assets|7cce0a32d622fa500692deee33d1dc2738009fdddb3c9a7500c627cd50ede0ce|
|689|1793330000059|0716_lifecycle_v9_events|98f23c7f62f93508f7da8eb4d51c891467ee87ec6d090cae2c64e1e111b51a1b|
|690|1793330000060|0717_lifecycle_v9_delivery_review|a2a29747b6fcfea39dfc2e54f554f2f44fc9d365c911796066de1a4c36d2979f|
|691|1793330000061|0718_lifecycle_v9_employment_class|8fcdc41c6db137aa69e29c5dab44a8788b7c3c30620b97d215d7bbbb65f34dd2|
|692|1793330000062|0719_lifecycle_v9_business_recipients|4547c284bbacdf709cd5a5c66b1f7458a981cc2dec40825ead194081ab9f2f22|
|693|1793330000063|0720_lifecycle_v9_self_equipment|3e7f1b5fe1b08e33d9424ef8262649c4c9ca22356a893987aeaa1d81f391846b|


## Personnel compensation parity — 30 October 2026 (provisional source claim)

`codex/ai-user-parity-personnel-comp-20261030` reserves
`0715_assistant_compensation_maintenance`, idx696 / when1793330000044. Position695/0714
is another personnel package's provisional claim; composition must preserve both claims.
This is unapplied source only, with no installation priority or deployment authority.
Re-freeze above the then-live ordered ledger and coordinate competing allocations before integration.
All previously applied SQL bytes and journal identities remain immutable.

## Personnel qualification parity — 30 October 2026 (provisional source claim)

`codex/ai-user-parity-personnel-custody-20261030` appends
`0713_assistant_qualification_maintenance`, idx694 / when1793330000042, after the ten
unapplied AI reservations 0703–0712. This is a **provisional source claim only**. It does
not establish installation priority, authorize a deployment, or override a later accepted
ledger watermark. At integration freeze re-fetch the ordered accepted journal and live
ledger, coordinate competing claims, and relocate this unapplied migration above that tail.
All applied SQL bytes and journal identities must remain unchanged.

## AI architecture review WP6–WP14 reservations — 29 October 2026

Reserved for the AI architecture review packages (handoff `docs/reviews/ai-architecture-handoff-2026-10.md`).
Only a package that truly needs a migration uses its number.

| Package | Migration file | Journal `when` | Final journal idx |
| --- | ---: | ---: | ---: |
| WP6 | 0692 | 1793330000018 | 682 |
| WP7 | 0693 | 1793330000019 | 683 |
| WP14 | 0694 | 1793330000020 | 684 |
| WP11 | 0695 | 1793330000021 | 685 |
| WP12 | 0696 | 1793330000022 | 686 |
| WP13 | 0697 | 1793330000023 | 687 |
| WP9 store 1 | 0698 | 1793330000024 | 688 |

These follow Board 0688–0690 (idx 678–680, `when` 1793330000014–16) and Bank 0691 (idx 681, `when`
1793330000017), which are unapplied reservations owned by others. The final idx values assume those land
first. The live staging ledger watermark was **not** freshly queried for this reservation (last verified:
563 rows through 0687); it must be re-read, together with canonical branch journals, before integration or
application. These reservations grant no deployment.
## Feedback menu operator switch — 30 October 2026 (unapplied successor)

Branch `claude/feedback-menu-operator-toggle-616263` includes verified staging source
`f752ac7f5d0323c5eae2280c3830af05b6da465f`. Its complete568-entry applied journal ends at
`0698_information_only_corrections`, idx682 / when1793330000030. The existing credential-free
ordered ledger export was independently compared to every applied source identity.
The owner explicitly approved appending Feedback at **idx683 / when1793330000031**,
preserving its `0696` filename and SQL bytes. This supersedes earlier idx681/…022 and
idx682/…024 reservations, which would be skipped after Board's applied watermark.
The complete installed prefix and applied SQL bytes are unchanged. AI migration allocations
remain provisional until their own freeze above the actual accepted ledger.

Source/CI preparation does not release Board's exclusive acceptance window. Staging installation
still requires the verified complete exact-SHA gate, final canonical handback and deployment scope.
Recheck live source/build/ledger and branch alignment before installation; no server rehearsal
or protected-ref update is authorized by this source allocation.

| Owner | Index | Sequence | Filename | Purpose |
| --- | ---: | ---: | --- | --- |
| Feedback menu switch | 683 | 1793330000031 | 0696_feedback_menu_operator_switch | Platform setting `feedback.menu_enabled` and operator-only read/write functions |

## Board item 1d58019a (Movement Settings Steps 1 and 2): renumbered on 30 October 2026

Both 1d58019a migrations are unapplied anywhere. Staging runs c4fad43c1, whose journal ends at 0698. Both are
renumbered so that they append after every competing claim. The reason is that Step 1's original allocation,
`0713_movement_settings_catalog` at sequence 1793330000042, collided with:

- `codex/v9-lifecycle-alignment-20261029`: `0713_lifecycle_v9` at …042, then 0714–0720 at …043–…049;
- `codex/ai-user-parity-personnel-check2-20261030` and `check3-20261030`: both also claim …042.

Immediately before this commit, a fresh fetch and check of every local and `origin/*` ref, every registered
worktree and every builder checkout found these maxima:

- filenames: through `0720_lifecycle_v9_self_equipment` (plus `0716_assistant_emergency_contact_maintenance`);
- journal sequences: through 1793330000049, other than this branch's own.

Step 1 stays before Step 2. The SQL bytes of Step 1 are identical to the original 0713 file. Only the filename,
the journal tag and the `when` value changed.

| Owner | Index (on this branch) | Sequence | Filename | SQL SHA256 |
| --- | ---: | ---: | --- | --- |
| Board 1d58019a Step 1 | 684 | 1793330000050 | 0721_movement_settings_catalog | 7e0f83300471d5297a0345a16ed8e156fd3fbd7ed8fc5a521577173c1c0c1246 |
| Board 1d58019a Step 2 | 685 | 1793330000051 | 0722_movement_type_controls | f05714a30e9d833ad6a6495546a1f5f41dabffbce88035e69cc98d2529fd9ec5 |

Integrated after `main`'s Feedback switch (idx683 / …031) on 30 October 2026: indexes shift to 684 and 685; filenames, sequences and SQL bytes are unchanged.

About the Step 2 entry:

- It was first recorded as `0721_movement_type_controls` at …050 with SHA256 a0496be7…451cb.
- Its body was then corrected before any application. It now explicitly revokes the UPDATE, DELETE and TRUNCATE
  privileges that deploy/bootstrap-db.sql's default privileges would otherwise grant ai_hr_app.
- That earlier hash identifies no file that exists now.

The index is this branch's journal position only. At integration, recheck competing claims and the installed
ledger. Never reuse 0713 or …042 for this item.

## Board item 1d58019a (Movement Settings Enhancement, Step 1) — 30 October 2026

Unapplied source reservation on `claude/fb-1d58019a` (base origin/main `f752ac7f5`, whose journal ends at
idx682 / 0698_information_only_corrections / sequence1793330000030). A fresh check of every local and
`origin/*` ref plus every registered worktree found migration filenames claimed through
`0712_delegated_leave_review_receipts` and journal sequences through 1793330000041 (AI allocation branches,
e.g. `codex/ai-dev-integration-work-20261030`). This item therefore takes the next free filename and sequence
rather than any lower gap:

| Owner | Index (on this branch) | Sequence | Filename | SQL SHA256 |
| --- | ---: | ---: | --- | --- |
| Board 1d58019a | 683 | 1793330000042 | 0713_movement_settings_catalog | 7e0f83300471d5297a0345a16ed8e156fd3fbd7ed8fc5a521577173c1c0c1246 |

Superseded on 30 October 2026, before any application. The same SQL bytes are now
`0721_movement_settings_catalog` at sequence 1793330000050 (see the renumbering section above).

The index is this branch's journal position only. Integration with the AI 0699–0712 allocations must
re-position the entry after them (index changes, filename/sequence/SQL bytes do not). Nothing is applied
anywhere; recheck competing claims and the installed ledger before integration.

## Owner-approved combined board allocation — 29 October 2026

### Successor work in progress after the installed expanded release

The approved-board implementation session read staging at source/build
968354c00a71df7baccd499eb60757a3307ed61e with 562 applied rows and maximum sequence
1793330000012. Reachable AI commit dcea0fa560092c0940cf7872d5b4685093abac35 already
reserves 0687_assistant_question_budget at index677/sequence1793330000013. Preserve
that competing claim; it is not part of this session's current main/alpha baseline.

The first combined development run exposed that the typed payroll provenance column needs the
complete executable schema in every worker, rather than a draft applied only by selected tests.
A fresh ref/worktree-claim check found only the two identical AI 0687 claims, and staging remained
at 562 rows / sequence1793330000012. The candidate therefore carries that exact reserved predecessor
from dcea0fa56 (SQL SHA256 ade48bffee0a5d6ebf72cdd61de36323f3650b81c805cd186701c5d8105e86c4)
and its matching schema declaration, then appends the board successors below. This includes the
schema prerequisite; the independent AI application delivery keeps its own owner and evidence.

| Owner | Index | Sequence | Filename | Purpose |
| --- | ---: | ---: | --- | --- |
| Existing AI prerequisite | 677 | 1793330000013 | 0687_assistant_question_budget | Preserve the already claimed predecessor unchanged |
| Approved transaction import | 678 | 1793330000014 | 0688_payroll_txn_import_attempts | Durable import outcomes, transaction ownership and safe batch revert |
| Approved Rewards domain | 679 | 1793330000015 | 0689_rewards_unit_governance | Private unit inputs, independent confirmation and Senior plan decisions |
| Approved Rewards configuration | 680 | 1793330000016 | 0690_rewards_policy_pair_membership | Enforce authoritative company/business-unit membership |

The original 562-entry prefix is unchanged; this candidate has 566 entries. Board SQL remains
unapplied and under review. The journaled SQL is the sole executable source; obsolete draft copies
and fixture-side schema installation have been removed.
Freeze and record final SQL hashes after repairs, rehearse the ordinary populated upgrade, and
recheck the actual installed prefix before application. No database or deployment acceptance is
implied by this source allocation.

Final source SQL hashes for the review candidate (not an application receipt):

| Migration | SHA256 |
| --- | --- |
| 0687_assistant_question_budget | ade48bffee0a5d6ebf72cdd61de36323f3650b81c805cd186701c5d8105e86c4 |
| 0688_payroll_txn_import_attempts | d8cd57bbd6e0f73deab48353a527782750a5e5f040e945bb4020eace58b8348c |
| 0689_rewards_unit_governance | b9ee4db5644da405b58f83303d8096c9a186b4808b5e943859759785536c68c3 |
| 0690_rewards_policy_pair_membership | 9489f45cbf7ade53d2729d577d8da9045966f02954126fb72e14bc3fc7d4fd44 |

Refresh canonical refs, competing reservations and the actual ledger before journal append.
Do not skip the occupied 0687 predecessor, rewrite applied SQL or infer deployment authority.

The owner subsequently expanded the same release to include Assistant file import and durable Bank & Statutory import. Both source owners agreed, and the owner explicitly approved this revised order while the central coordinator remained unavailable:

| Index | Sequence | Migration | Exact SQL SHA256 |
| ---: | ---: | --- | --- |
| 675 | 1793330000011 | 0685_bank_import_jobs | 62ee5d8d7dedf892be25463edd4f47a6e729c03cc68c7024cdde4956c2d86021 |
| 676 | 1793330000012 | 0686_ai_provider_custody_owner_rls | 571fe5c0865f1419cf500d3ce90f82fea8b80145dec8a48e0c75a0aa3d31555d |

These entries follow the unchanged 560-entry board source prefix below. Staging subsequently received the code-only Mobile release `d35bcb00ca2209a3eaccad92177ce69d50667bbc`, also published on main and alpha. Its 554 applied rows through 0678 / sequence1793330000004 were independently compared in full and remain unchanged. The expanded candidate must preserve that entire applied journal and every applied SQL byte, rehearse the populated upgrade, and verify all 562 ordered rows after one installation. No artificial intermediate 560-row installation is required. The old unapplied Bank 0678 draft was renamed without changing its SQL bytes and its obsolete journal position was removed before integration. Earlier CI witnesses against the FA baseline retain their original identities; the new release witness must bind the actual D35 baseline.

AI Enhancement relinquished its unwritten 0686 reservation. Its question-budget work is outside this release; any later 0687 / index677 / sequence1793330000013 allocation remains conditional on the expanded release's actual 562-row handoff and a fresh competing-claim check. It must not be inserted implicitly into this release. The provider correction preserves FORCE RLS and existing direct-table revocations; it adds only tenant- and fresh-human-bound access for the physical custody-table owner.

The owner explicitly approved combining both board batches into one ten-item staging release,
and approved the exact successor allocations below after both source owners agreed. The central
register was freshly fetched at `439587ea07912ef2254bf9774b16b792d643b300`; no later claim
was recorded, and reachable migration history contained no 0682–0684 filenames. Both the register
coordinator and prerequisite release owner were notified of this combined allocation.

Fresh canonical main/alpha and verified staging are
`57b3c9fd232618c4ac62eed60fd92388c6606119`, with the exact 554-entry applied prefix through
0678 / idx668 / sequence1793330000004. Every prior journal entry and SQL byte is preserved.
The existing register allocations for 0679–0681 remain unchanged. The three original-five drafts
are renamed without modifying their SQL bodies; their obsolete filenames/positions below cannot
be used as an executable alternative.

| Index | Sequence | Migration | Exact SQL SHA256 |
| ---: | ---: | --- | --- |
| 669 | 1793330000005 | 0679_email_templates_r2 | 07cb3af8566b1c9be162f88e5b16d912471cb1eb9ec2582ef7f9224620cdb622 |
| 670 | 1793330000006 | 0680_rewards_exclusions_history | 8497edb87cbc4d4929700f3a8ba8abe3519cd2ce13c50f5f16a522a56093c344 |
| 671 | 1793330000007 | 0681_rewards_approval_participation | 2600e08cde3498f3ce5f2c1fbd4fb1418ab22b7e87db3852768a1b932baa9cdc |
| 672 | 1793330000008 | 0682_epf_manual_percentage | afe1902eef73ba0489c5690155c069a9eec1a0fb2758dcc94cb3451f03a6ea36 |
| 673 | 1793330000009 | 0683_profile_field_approvals | 3bbc6af156e7440477c182b5a8cda9d64700d31cc91f584d2f63a9537ca81f97 |
| 674 | 1793330000010 | 0684_ocbc_bank_payment_exports | f59a9a34b95b66c929ebe0385d048927eab791835f78e98c696930d4472eaeb6 |

The unapplied 0679 body now includes a bounded, read-only recipient-locale accessor for Group HR reminder previews. It returns no template, identity, address or preference-enabled state, grants no table access, and changes no stored records. Its source hash above supersedes the earlier b259d07e4964830eb6781a5efdeaf0c64bc5278a6efefb7883fd8e93bc38ddfe draft after the full-gate renderer/locale defect was diagnosed. The original failed candidate and historical allocation notes retain that older hash. Filenames, indices and sequences are unchanged; no applied migration was modified.

These six entries are an unapplied source allocation. The combined candidate requires a fresh
complete GitHub Actions witness, populated ordinary-journal upgrade proof, a current private
restore point and independently verified staging arrival. No production deployment or human
staging acceptance is implied. Recheck source, full applied ledger and competing claims before
integration/application; reconcile an intervening append rather than overwriting any position.

## Definitive coordinated source allocation — 27 October 2026

The CI/efficiency coordinator reconciled the Board, AI and Mobile reservations and issued the
following ordered **unapplied source allocation**. This supersedes the deferred positions below.
The canonical `alpha@9541b1686d7941f89e564723271e48bf85a21a89` prefix retains all501 entries through
index615/timestamp1793025815551. Allocation manifest SHA256:
`703407b13d5170c9aafdd16b97528ec3dd32389caa85a71a44b65fa4c17523f0`.

| Owner | Index | Timestamp | Filename tag |
|---|---:|---:|---|
|Board|616|1793025815552|0602_payroll_history_revisions|
|Board|617|1793025815553|0603_letter_lifecycle|
|AI|618|1793025815554|0621_ai_action_controls|
|AI|619|1793025815555|0629_lifecycle_acknowledgement_source|
|AI|620|1793025815556|0630_testing_execution_source|
|AI|621|1793025815557|0631_payroll_close_source|
|AI|622|1793025815558|0632_statutory_source_ownership|
|AI|623|1793025815559|0622_own_leave_review_store|
|AI|624|1793025815560|0623_openrouter_provider_options|
|AI|625|1793025815561|0624_assistant_disclosure|
|AI|626|1793025815562|0625_provider_readiness|
|AI|627|1793025815563|0626_module_agent_feedback|
|AI|628|1793025815564|0627_module_agent_improvement|
|AI|629|1793025815565|0628_employee_import_ai_evaluation|
|Mobile|630|1793039596595|0613_request_abuse_budgets|
|Mobile|631|1793047796775|0633_geofence_reported_uncertainty|
|Mobile|632|1793054626620|0634_mobile_integrity_challenges|
|Mobile|633|1793055753390|0635_mobile_integrity_keys|

This AI source integrates the two preceding Board SQL files from
`b1103131ba3e54181cdcbacda85b47e5639f88fe`, then its twelve exact frozen `96c2c9cc9` draft bodies.
All fourteen SQL files match the coordinator's source SHA256 values. Original drafts and historical
candidates remain unchanged; header comments describing their original draft status remain part of
those exact bytes. The journal, rather than the filename number or historical header, owns execution.
The resulting AI journal has515 entries. Mobile rows are reserved successors, not applied here.

Lifecycle, Testing and Payroll source functions precede shared review custody; OpenRouter options
precede provider readiness. Any later release must include all earlier allocated prerequisites;
shipping a later timestamp while omitting earlier allocated rows would silently skip migrations.
An intervening canonical append requires reconciliation, never overwriting an occupied row.

This is source integration only. No database was migrated, no gate/build/deployment receipt was
issued, and neither alpha/main advancement nor a staging operation follows from allocation.
The coordinator observed498 staging ledger rows with two historical source/hash differences;
preserve the actual ledger and resolve installer acceptance through its owner rather than editing
historical SQL or claiming the deployed prefix is hash-exact. Actual shadow, populated-upgrade,
native security/concurrency and application experience checks remain required.

## Historical filename reservations; journal positions were deferred

The coordinator confirmed on 27 October 2026 (Asia/Kuala_Lumpur) that AI dev2 retains only the eight
filename tags0621–0628 below. Journal indices and timestamps will be allocated centrally from the
actual canonical journal at the release source freeze. They are not fixed while human changes
continue advancing `alpha`.

Human PR12 introduced `0620_onehr_panel_manager_anonymity`, index613,
timestamp1793023949843. Human PR13 then advanced published `alpha` to
`491b0a2a79e04775dd46271ff8531f53175c21dd`, preserving that prefix and appending
`0610_performance_partner_role`, index614, timestamp1793025815550, and
`0611_performance_partner_access`, index615, timestamp1793025815551. The coordinator inspected 501
published journal entries while main67be and observed live2127 remained 498. These are historical
observations, not proof of the future deployed watermark. Preserve all human SQL filenames, bytes,
hashes and append order even when filename numbers differ from journal indices.

The provisional AI indices614–621 and timestamps1793023949844–1793023949851 recorded in commit
622c6ebb8 are **superseded and must not be used**. Earlier AI0613–0620 reservations remain surrendered.
At the observation above the earliest possible next index was616 and timestamp1793025815552;
**neither is allocated or guaranteed**. Recheck all competing owners and actual journal state at freeze.

| Reserved filename tag | Dependency purpose | Journal index / timestamp |
|---|---|---|
|0621_ai_action_controls|Action controls|Deferred|
|0622_own_leave_review_store|Shared review custody|Deferred|
|0623_openrouter_provider_options|Provider options|Deferred|
|0624_assistant_disclosure|Disclosure|Deferred|
|0625_provider_readiness|Provider readiness|Deferred|
|0626_module_agent_feedback|Module feedback|Deferred|
|0627_module_agent_improvement|Module improvement|Deferred|
|0628_employee_import_ai_evaluation|Employee Master preparation/evaluation metadata|Deferred|

All eight remain drafts outside the parent journal and unapplied. The journal-position deferral only
changes allocation/header comments, not SQL statements. Future development overlays and release
integration must include the actual verified human prerequisites, including0620,0610 and0611, in their
true append order. No application or release permission follows from a filename reservation.

Preserve prior disposable overlays and test evidence at their true commits and original numbering;
do not rewrite a frozen candidate, interrupt its checks or retroactively relabel passes. Retain valid
coverage and execute only failed, changed-input or genuinely unrun checks under the authorised process.

Routine coordinator: CI/efficiency `01a16cee-9004-72c2-aaf0-932d4d0a1582`; AI dev2
`01a16f03-759a-7630-ab49-3fe0c7d69699`. Allocation decisions remain in that coordinating chat. Before
any future journal append, obtain the final coordinated index/timestamp set from the actual source
freeze and preserve the exact applied prefix. No human migration or deployed record is changed here.


## Board approved items — isolated CI prerequisites, 29 October 2026

The owner's current handoff requires all new migration sequences above `1793330000000`.
Canonical main, alpha and verified staging were `46049dead200d6f436d10f5984c06634502a6286`,
with all 553 applied entries matching the exact source prefix. Shared register commit
`439587ea0` on `claude/migration-inventory-20261027` supersedes the still-unapplied allocations
in `3060942cb` and `8167a9d85` after both source owners agreed the probe release should precede
the database-dependent Board release.

| Index | Sequence | Migration | Exact SQL SHA256 |
| ---: | ---: | --- | --- |
| 668 | 1793330000004 | 0678_ai_connection_probe_ledger | e96851f0b09ba117f9cec03852b9c270da456c36b69a5199a588f483e1a9772a |
| 669 | 1793330000005 | 0679_email_templates_r2 | b259d07e4964830eb6781a5efdeaf0c64bc5278a6efefb7883fd8e93bc38ddfe |
| 670 | 1793330000006 | 0680_rewards_exclusions_history | 8497edb87cbc4d4929700f3a8ba8abe3519cd2ce13c50f5f16a522a56093c344 |
| 671 | 1793330000007 | 0681_rewards_approval_participation | 2600e08cde3498f3ce5f2c1fbd4fb1418ab22b7e87db3852768a1b932baa9cdc |

The probe owner expressly permits only its exact public SQL from
`7bcbe939c4423884d9209a4c098128754835d2b7:db/migrations/0678_ai_connection_probe_ledger.sql`
as an isolated disposable-CI journal prerequisite. This does not integrate its unmerged application
changes or grant this task authority to apply or deploy its migration. Its owner releases that
source separately after the UI handoff. The final Board whole-gate candidate must merge the actual
canonical/applied handoff and verify the real source again; earlier targeted evidence remains
attributed to its own exact CI source.

All four SQL bodies preserve their frozen hashes. Original draft comments are historical
provenance; journal metadata owns execution order. No applied SQL or journal prefix is changed.
Temporary duplicate Board draft installers are removed, and their original native assertions stay
in the ordinary suites. Unique legacy-email conversion assertions use an ordinary Drizzle prefix,
fictional populated baseline and full-journal upgrade.

This records isolated source/CI preparation only. No migration application, staging acceptance or
production deployment is claimed. Recheck canonical, the actual ledger and competing allocations
before final integration. The unmerged named-approver 0669 retains no stale executable position.
## WP4 probe ledger reservation — 29 October 2026

Owner: `codex/ai-review-wp4-gateway-20261029`. Claim **0678_ai_connection_probe_ledger**;
0677 remains reserved for the HR-admin action owner. Refetched matching alpha/main at `b5758c54c`;
alpha journal ends at index 654 / `when` 1793190000000. Read-only staging watermark query returned
540 rows / max(created_at) 1793190000000. Active worktree journals were inspected; largest observed
unmerged `when` is 1793280000000 (agent principal). This branch appends index 655 with
`when` **1793300000000**, above all those observations. Reconcile append indices/order against any
intervening merged migrations before integration; never deploy a higher watermark while omitting
allocated predecessors. This reservation authorizes no migration application or deployment.

## WP4 probe ledger integration allocation — 29 October 2026

The coordinated source register at `439587ea07912ef2254bf9774b16b792d643b300` supersedes
the provisional WP4 journal position above. `0678_ai_connection_probe_ledger` appends at
**idx668 / when1793330000004**, followed by the reserved Board entries0679–0681 at
idx669–671 / when1793330000005–7. The old WP4 idx655/when1793300000000 and later
idx671 proposal are superseded; they are not additional migrations.

Fresh canonical main/alpha at `2c15395691c584b6c82904bb15c732e3686b984b` retain the
553-entry prefix through idx667/when1793330000000. The full ordered live prefix was
independently checked before this append. Every existing journal entry and applied SQL byte
is preserved. The0678 SQL SHA256 remains
`e96851f0b09ba117f9cec03852b9c270da456c36b69a5199a588f483e1a9772a`.
This source allocation does not itself establish migration application or release acceptance.
## Historical original-five candidate — superseded 29 October 2026

The old filenames and three positions below were never applied and are superseded by the owner-approved combined allocation at the top of this file.

The approved-board candidate preserves the exact `main`/`alpha` journal prefix at
`46049dead200d6f436d10f5984c06634502a6286`. Both refs were freshly fetched before this append;
the staging ledger still contained553 rows with maximum timestamp1793330000000.
These three successor entries are source allocations, not a deployment record:

| Owner | Index | Timestamp | Filename tag |
| --- | ---: | ---: | --- |
| Approved board: EPF |668|1793330000001|0678_epf_manual_percentage|
| Approved board: profile approvals |669|1793330000002|0679_profile_field_approvals|
| Approved board: OCBC files |670|1793330000003|0680_ocbc_bank_payment_exports|

The candidate must rehearse these together against the preserved prefix. Refresh refs and the target
ledger again before any installation; reconcile an intervening append rather than overwriting it.

## Owner-approved WP5 Assistant quota allocation — 29 October 2026

Claim `0687_assistant_question_budget`, **idx677 / when1793330000013**. The owner approved this
conditional successor in AI Enhancement, after the expanded release's actual562-row handoff.
Fresh main/alpha `968354c00a71df7baccd499eb60757a3307ed61e` match healthy staging source/build.
The complete ordered live ledger was independently compared using the repository's historical-byte
identity verifier: all562 entries match, max1793330000012, tail0686. Both audited historical applied
versions remain unchanged. Fresh published register439587e and reachable worktree journals had no
competing0687 or when>=1793330000013. Board and the migration coordinator were notified before SQL.

The existing562-entry journal prefix and all applied SQL bytes are preserved. The appended SQL SHA256
is `ade48bffee0a5d6ebf72cdd61de36323f3650b81c805cd186701c5d8105e86c4`. This reserves source only; it authorizes no staging migration
without the exact-candidate gate, populated upgrade proof, restore readiness and exclusive handoff.


### AI review allocation status — provisional until integration freeze

The AI review numbers and timestamps above are historical provisional reservations, not allocation authority or evidence of installation. In-flight Board/FEEDBACK migrations supersede those slots. All AI review SQL remains unapplied in this work: final names, journal indices and `when` values must be assigned together above the freshly verified live ledger at integration freeze. Additional AI follow-up drafts currently use provisional0700 automatic follow-ups,0701 template switch references and0702 delegated Leave receipts; these also require final allocation. No protected branch movement, migration application or deployment is authorized by this table.
## Information-only correction development candidate — 30 October 2026

Feedback 8550b282 owns source filename 0698_information_only_corrections. Fresh main/alpha a3eb1eb0f
and staging retain the 566-row prefix through 0690 / 1793330000016. Reachable sources already claim
0691 (Bank), 0692–0697 (AI) and other 0696/0697 candidates; those claims remain untouched.
This isolated development journal uses idx681 / sequence1793330000030 solely to build and test the
candidate against the current canonical prefix. It is NOT an installation allocation. Before branch
integration or installation, obtain the coordinated source freeze, include every required allocated
predecessor in its real order and reassign this unapplied journal entry. Never deploy this isolated
journal beyond reserved predecessors. No applied SQL byte or canonical journal entry is changed.

## Board-first staging allocation — 30 October 2026

The owner explicitly instructed the Board chat to complete its full gate and deploy FIRST to staging.
FEEDBACK, ENHANCEMENT, MOBILE and Onboarding were notified and hold staging mutations until verified
Board handback. Fresh canonical main/alpha are 4f66743d56f34755bb662824e163bfbef5f6ff17; live staging
reports the same healthy source/build and no stale build. The existing canonical prefix ends in
0697_epf_topup_percentage, idx681 / sequence1793330000023. Preserve the complete567-entry prefix and
every applied SQL hash.

The development-only0698 reservation above is superseded for this authorized first release:

| Owner | Index | Timestamp | Filename tag |
| --- | ---: | ---: | --- |
| Board information-only corrections,8550b282 |682|1793330000030|0698_information_only_corrections|

The unapplied journal position is682. The0698 SQL remains a development candidate until its final
exact-SHA gate, including the retained statutory-report projections; no applied SQL bytes change.
Ordinary populated upgrade, whole gate, restore readiness
and exact staging arrival are required before completion. No Bank, Feedback, Enhancement, Mobile or
V9 feature source is implicitly included. Previously reviewed#62 fixture bytes remain included.

Feedback's earlier approved idx682/sequence1793330000024 must NOT be installed after this release,
because it would be skipped. Its owner reports superseding user approval for idx683/1793330000031,
with its filename and SQL unchanged, only after merging the verified Board baseline and obtaining a
fresh exact-SHA full gate. Its older focused/full-gate evidence stays tied to the older candidate.
Other unapplied lower-timestamp claims likewise require a fresh coordinated append above the actual
installed watermark before their own release. V9's eight drafts remain unallocated. This allocation
grants no production deployment or human staging acceptance.

## Feedback Kanban and release evidence — isolated development, 30 October 2026

`codex/feedback-kanban-release-status-20261030` starts at freshly fetched matching main/alpha
`2ab4f6c120a28692857e93adeed072d463713ab6`. Registered worktree inspection found filenames through
0726 and sequences through 1793330000064. This development candidate reserves
`0727_feedback_release_evidence`, idx686 / sequence1793330000065, after its unchanged canonical prefix.
It adds nullable feedback release evidence without guessing environments for existing records.
The standard private `aihr-staging` alias was unavailable in this session, so the installed watermark
has **not** been verified. This is a provisional development/CI position, not an installation allocation.
Before integration/application, reconcile competing source claims, actual ordered ledger and current
canonical journal with the release owner. No applied SQL bytes, installation or acceptance are changed.

## Feedback Kanban staging reconciliation — 30 October 2026

The owner explicitly requested reconciliation, required release checks and staging deployment of
PR114. Fresh main/alpha and healthy staging source are2ab4f6c12; staging build
IlVluYN1mVKchUHs5im0D has571 applied entries, through0722 / sequence1793330000051.
The repository's ordered exact-ledger verifier matched the entire prefix, including the two audited
historical-byte identities. The prefix and every applied SQL byte remain unchanged.

The earlier0727 filename is superseded by **0728_feedback_release_evidence**, idx686 /
sequence**1793330000065**, because an unmerged Assistant draft also claims the0727 number.
The SQL body is unchanged (SHA256 `d0914e5ec06a1f78b5e081164ab46330f37c29c8c3b2d0d6c592b205cee374c7`). A fresh inspection of1,928 local/origin refs
and488 registered worktrees found no other claim at or above…065. The…052–064 claims remain
unmerged development drafts, with collisions already present at…055 and…064; none is a prerequisite
of this feedback change or included implicitly. Their owners must reallocate those unapplied entries
above the actual installed watermark before their later integration/application. No foreign SQL,
reservation or branch is edited. This owner-authorized migration-bearing release runs alone in the
shared queue, against the complete unchanged canonical prefix. Installation still requires the frozen
candidate's authenticated full release witness, populated-baseline upgrade proof and exclusive lease.


## Feedback preparation after V9 publication — 30 October 2026

The earlier Feedback gate passed at d82ff8bee against baseline2ab4f6c12. Its installation
preflight refused when alpha advanced to V9 d6cb83d62; no Feedback source, packet, migration
or service mutation occurred. The claimed-only Feedback lease was safely aborted. The owner’s
later release order places Onboarding/V9 first, then the combined MOBILE, ENHANCEMENT,
BREADCRUMB and PR115 release, before this Feedback release can claim the window.

This separate preparation branch preserves d6cb83d62’s entire journal prefix and moves the
still-unapplied0728 entry to provisional idx694 / sequence1793330000065. Its SQL SHA256 remains
`d0914e5ec06a1f78b5e081164ab46330f37c29c8c3b2d0d6c592b205cee374c7`. This is source
compatibility preparation only. Reconcile index, sequence and competing claims again against
the actual accepted combined baseline and complete ordered staging ledger before freezing
the next candidate. The earlier gate is preserved for its original source and baseline; it
does not authorize installation of this merged preparation source. No staging claim, application,
acceptance or production authority is implied.

## Five-scope MOBILE successor — compatibility preparation, 30 October 2026

The owner authorized Feedback PR114 to join MOBILE, ENHANCEMENT, BREADCRUMB and PR115 source
in one isolated successor release. MOBILE remains the aggregate integration and installation owner.
The prepared source normally merges Feedback member12893f30d8a5d739ed6ec196a727c4ca30d6d90b
with the preserved four-scope checkpoint898b2e53b3649c1ad4e68b6917763fcbb0ad9e28.
It retains V9d6cb83d620d8d4380c981a72fc41628780840b4e's exact579-entry journal prefix and
existing SQL bytes, then appends only0728_feedback_release_evidence at provisional idx694 /
sequence1793330000065. Its SQL SHA256 remains
`d0914e5ec06a1f78b5e081164ab46330f37c29c8c3b2d0d6c592b205cee374c7`.

This is compatibility preparation, not a final installation allocation or accepted baseline.
Unmerged drafts now claim filenames through0737 and sequences through1793330000074, with
collisions among those drafts. Do not silently advance Feedback over foreign claims, import
unrelated payloads or infer that unmerged draft positions are installation reservations.
Before final freeze, coordinate canonical claims against V9's actual accepted ordered ledger and
watermark. Preserve the original member witnesses at their original candidates and baselines.
The migration-bearing aggregate needs its own authenticated complete witness, populated-baseline
upgrade and restore-readiness evidence, web/native/controller checks, one truthful isolated ticket
and explicit combined human acceptance. PR115 source inclusion does not enable recovery-v2
installation adoption. No staging claim, migration application or production authority follows here.

## Six-scope MOBILE successor — coordinated source reservation, 30 October 2026

The owner authorized Bank to join the isolated MOBILE, ENHANCEMENT, BREADCRUMB,
PR115-source and Feedback candidate for source preparation and combined checks only.
The Bank-containing candidate remains under an explicit protected-branch/PR merge,
staging deployment and independent worker activation hold until concrete readiness is reviewed.
The earlier five-scope deployment authorization does not lift this hold.

The release orchestrator ratified the following source-only order after V9 human acceptance
and completed lease handback. The accepted V9 baseline is
`d6cb83d620d8d4380c981a72fc41628780840b4e`, build `2a2TlmC0dUsC0GcmbIAXZ`,
with579 ordered applied rows through idx693 / sequence1793330000063.
All579 source journal entries and existing SQL bytes remain unchanged.

| Owner | Index | Sequence | Filename | SQL SHA256 |
| --- | ---: | ---: | --- | --- |
| Feedback PR114 | 694 | 1793330000065 | 0728_feedback_release_evidence | d0914e5ec06a1f78b5e081164ab46330f37c29c8c3b2d0d6c592b205cee374c7 |
| Bank | 695 | 1793330000075 | 0691_bank_import_point_read | be6f8d38850fadd9151d58ea7476d8f60e09a0bf2b2b078e0196f4cb90c5bfe9 |

Immediately before writing this reservation and journal, a fresh fetch and source audit covered
2037 local/origin refs and506 registered worktrees. Existing parsed claims ended at…074.
The two conflicted journals were accounted for by parsing both complete variants without
editing foreign files: the owned preparation merge ended at…065/…064, and the old unrelated
Feedback-menu merge ended at…022/…023. There was no…075-or-later claim at that observation.
Unrelated draft payloads at…064 and…066–074 remain excluded and their reservations/history
remain untouched; their owners must reconcile unapplied positions before later integration.
The old Bank idx686/…064 position was an isolated development fixture, never an installation
reservation, and is not copied into this aggregate journal.

The pre-Bank580-entry source prefix is exactly accepted V9579 followed by Feedback…065.
The aggregate appends only the unchanged Bank SQL at…075, for581 source journal entries.
This freezes a finite source contract for the Bank successor proof controllers; old producer/
consumer contracts pinned to earlier prefixes must refuse this candidate. Preserve historical
refusal coverage and require a reviewed explicit new prefix/slot/SQL contract, fresh exact-source
packet, short401 and full100001 native-save proof with independent cleanup verification.
A complete aggregate witness, populated upgrade, restore readiness, web/native/controller
journeys and independent review are still required. No protected-ref move, staging claim,
installation, worker activation, human acceptance or production authority follows from this record.

## Pay Formula Builder — 30 October 2026 (unapplied, review branch)

Feedback `02472802-f445-40b8-b1a3-5defc7c69b59` uses an isolated review branch based on fetched aligned
`origin/main` and `origin/alpha` `d6cb83d620d8d4380c981a72fc41628780840b4e`. The read-only staging
source/build and migration ledger were verified at this same revision: 579 installed receipts,
maximum sequence1793330000063. None of this feature's SQL has been applied.

The initial provisional0741 / sequence1793330000078 collided with another unapplied Rewards owner.
A fresh scan of1494 distinct local ref heads and307 registered worktrees found external reservations
through0743 / sequence1793330000080. Formula Builder therefore moves to **0744_pay_formula_builder**,
**idx694 / sequence1793330000081**, preserving the canonical installed journal prefix exactly.
The abandoned0741 name is not a migration installed by this feature. Prior Movement0729/…066 and
Tax0737/…074 remain separate, unapplied review branches and are not included here.

This reserves source only. Recheck competing claims and the live ledger before integration/application;
no staging/production deployment or protected-branch integration is authorized. Clean and populated
ordinary journal rehearsals are in `test/pay-formula-upgrade.test.ts` and run in standard Actions.

### Formula reservation superseded again before application

Immediately before the second hosted verification freeze, a fresh fetch still aligned main/alpha at
`d6cb83d620d8d4380c981a72fc41628780840b4e`; staging still has579 receipts through1793330000063.
A fresh scan of1501 distinct ref heads and310 registered worktrees discovered a concurrent external
Payroll reset reservation0744/…081 and newer external0745/…082 claims. Formula Builder therefore
supersedes its never-applied0744/…081 reservation with **0746_pay_formula_builder / idx694 /
1793330000083**. No lower reserved/applied migration is changed or included. The migration also keeps
an immutable durable batch UUID in private evaluation history without a live-batch FK: canonical
processed→reset→delete-draft cleanup must retain formula evidence without mutating/deleting it.
The insert binding still verifies a real matching payroll batch/company/period. Native Pay Item deletion
now uses its existing in-use refusal for a retained formula link instead of exposing a foreign-key error.

These remain source reservations. All future integration/application gates must repeat collision and
watermark checks; concurrent external branches have twice selected an already-pushed provisional claim.

### Final Formula source reservation with allocation headroom

Before the third hosted freeze, a fresh fetch and scan of1511 distinct ref heads and313 registered
worktrees found concurrent external reservations through0747 / sequence1793330000084. Main/alpha
remain aligned at`d6cb83d620d8d4380c981a72fc41628780840b4e`; the last independently read live watermark
is579 installed receipts through1793330000063. No Formula SQL has been applied. To avoid repeated
max+1 races, the coordinator authorized a unique higher source reservation with headroom:
**0800_pay_formula_builder / idx694 / sequence1793330000200**. A complete ref/worktree scan and explicit
0800/…200 collision check found no prior owner. Noncontiguous filenames/timestamps are permitted by
the append-only journal: this adds exactly one entry after the unchanged canonical prefix and does not
create placeholder migrations, fill gaps, or change any applied SQL bytes.

This supersedes every provisional Formula0741/0744/0746 reservation above, all never applied.
Current SQL SHA256: `f8ba2919eb59346bc86453667cc7952a5671db88b740fcab3c41b4530802c322`.
Tenant-binding checks include optional event component/test references. Migration and normal populated
upgrade witnesses will be rerun on this exact reservation. Final integration/application still requires
fresh competing-claim, canonical-prefix and live ordered-ledger verification; this is not deployment authority.

The still-unapplied0800 body now distinguishes Native financial subject authority from explicit
Workforce-purpose source provenance and intersects private-category rights with the current company.
This changes no default grants and adds no schema columns; immutable requirements JSON carries the
optional provenance flag. Clean and populated ordinary upgrades are rerun after this final SQL change.

Before the sixth focused verification freeze, a fresh canonical fetch and complete scan of1536 distinct
ref heads and324 registered worktrees found only Formula-owned claims for0800 /1793330000200.
Concurrent external source reservations extend through0810 /1793330000210 and remain separate;
main/alpha still resolve to`d6cb83d620d8d4380c981a72fc41628780840b4e`. A fresh read-only staging ledger
query still returns579 installed receipts through1793330000063. The0800 SQL hash above is unchanged;
fifth verification run41047504952 passed both clean and populated ordinary upgrades on these bytes.
No deployment/application authority is implied by this source-reservation audit.


## Next isolated aggregate — source-only provisional draft, 30 October 2026

The release coordinator authorized reversible source-only integration of Onboarding HTML PR138,
AI DEV PR107, Security Center PR135 and Formula Builder PR140 from exact provisional predecessor
6bdddf4f84b3ecb693d8fbf29409373e49c73ac9. That predecessor has not been declared accepted by this
draft. Its complete581-entry journal prefix and all SQL bytes remain unchanged. Formula0800
retains SQL SHA256 f8ba2919eb59346bc86453667cc7952a5671db88b740fcab3c41b4530802c322 and when1793330000200;
the draft appends it at idx696 solely to make the cumulative source reviewable. This is not a
reservation, installation allocation, live-ledger verification or release qualification. Before final
freeze, refresh actual accepted source/build/ordered ledger, competing claims and the central allocation;
stop if this provisional slot or watermark is no longer valid. No applied SQL may change.


## Formula company retention repair — centrally ratified source append, 31 October 2026

The release coordinator ratified this append after the original combined gate completed.
Fresh staging metadata at 2026-10-30T17:14:16Z reports healthy source/build
`f2ca511f4ded441399fd30437bb75553bb92efbb` / `7N7c7Fk5tpJmI7C-5QGwf`,
no active lease or prepared batch, and all 581 ordered applied hashes/timestamps matching
that canonical baseline, through1793330000075. Preserve every 581 prefix entry and SQL byte.
The existing pending 0800 remains idx696 /1793330000200 with unchanged SQL SHA256
`f8ba2919eb59346bc86453667cc7952a5671db88b740fcab3c41b4530802c322`.

The fresh claims audit covered 1537 distinct heads, 283 journal blobs and 340 worktrees,
including both conflicted journal variants without editing them. External 0810 /1793330000210
remains excluded. No 0811 filename or sequence 211 collision was found. Append exactly:

| Index | Timestamp | Filename | SQL SHA256 |
| ---: | ---: | --- | --- |
|697|1793330000211|0811_pay_formula_company_retention|b3bea8f1c646e0989ac1cf161cc4950e4956439693961c2d8c00aba1c21aae5b|

This read-only boolean helper supplies the existing native company deletion guard with
retention evidence even after private trace permission is revoked. It requires a current
validated human company administrator and returns no receipt payload, count or identifier.
It widens no receipt RLS, table grants, financial effect or real account authority.
The ordinary owner must own both helper and non-FORCE-RLS receipt tables; verify actual
ownership, ACLs, principal negatives, hidden receipt behavior and clean/populated upgrades
on the frozen repaired source. The source journal now has 583 entries. Bank's separate
scoped 580-to581 proof still executes only its immutable 581 prefix.

This allocation authorizes source repair only. No SQL has been applied by this reservation;
backup/restore, authenticated affected qualification, exact release admission, protected
integration and the exclusive staging window remain required. Production is untouched.


## AI review source freeze above verified Board arrival — 30 October 2026

This table supersedes ALL earlier provisional AI review filenames/idx/when reservations. The existing credential-free Board post-install export at `information-correction-release-controller-20261030/scratchpad/board-40951321829-ordered-ledger.json` captured568 ordered applied rows at2026-10-29T21:09:26.134Z, source `f752ac7f5d0323c5eae2280c3830af05b6da465f`, build `Cvj9_lgd4fATCyUYRwWz_`. A subsequent read-only deploy-state check matched source/build, stale_build0 and exit0. All568 applied source SQL files and journal records are preserved exactly, including the canonical historical0180/0212 applied-identity mapping. The applied watermark is1793330000030.

FEEDBACK independently verified the export and retains its separately approved idx683 / when1793330000031. No confirmed competing0703–0712 reservation was reported; V9's eight drafts remain unallocated and are not included here. The unused idx683 in this AI-only journal is deliberate; do not invent or include Feedback source.

Only unapplied AI files are renamed below; their complete SQL bytes, including historical comments/exception labels, remain unchanged. These are source-freeze allocations, not permission to install. Before installation, re-read the actual ledger and reconcile intervening appends without changing applied identities.

| Previous draft | Allocated tag | idx | when | Unchanged SQL SHA256 |
| --- | --- | ---: | ---: | --- |
| 0692_ai_feature_switch_owner | 0703_ai_feature_switch_owner | 684 | 1793330000032 | 6fefed6eef2105dfc19a818a5c387dfbea10de014a732c1839d5921db02da78f |
| 0693_assistant_action_kind | 0704_assistant_action_kind | 685 | 1793330000033 | 65b9aeb05a6980f6af46452307514af536da48df95b50d34d5cae0607cd21b8c |
| 0694_ai_provider_change_gate | 0705_ai_provider_change_gate | 686 | 1793330000034 | acd288d90f61190327a327defd4671cea63f255f307a6ac73bee93b20c717441 |
| 0695_assistant_learning_loop_scope | 0706_assistant_learning_loop_scope | 687 | 1793330000035 | 07da7779b5e3fe1fa6165c53827a478e15443f9fdd5928b209121db5d53ba4f1 |
| 0696_ai_agent_action_pause | 0707_ai_agent_action_pause | 688 | 1793330000036 | 65865529b3d79342e6091437f0b99b92fdcb8e2e96f096a929c34b11bad54913 |
| 0697_automatic_chasers | 0708_automatic_chasers | 689 | 1793330000037 | d8293d81627932b19028854328eab8d734b1eeca756a411f1aca438813d0f65a |
| 0699_delegated_approvals | 0709_delegated_approvals | 690 | 1793330000038 | 11e6111da5fc22c1163004b995f7d0ec7a45126504b8939e3d1ddc3b45587732 |
| 0700_automatic_followups | 0710_automatic_followups | 691 | 1793330000039 | 4759e4b988988220a0374ce0db644b4182b0005e3fe9b4e09cfe27f52e5b183c |
| 0701_template_feature_switch_owner | 0711_template_feature_switch_owner | 692 | 1793330000040 | b351155710806e9e78656ed172ebb8ca2135284fe55298b38ed75f3679809d8b |
| 0702_delegated_leave_review_receipts | 0712_delegated_leave_review_receipts | 693 | 1793330000041 | f3c8b4704c1100bc2449b753b470605826e01687a16ac1223dc8115f5b3b25b9 |

The isolated candidate must pass exact-SHA focused ordering and populated568→578 upgrade checks, plus affected source/control/parity checks. Full release gates, deployments, protected-ref movement, GitHub PR merges and Bank/Board releases remain separately authorized actions.

## Emergency contact maintenance parity — provisional 30 October 2026

Source-only claim `0716_assistant_emergency_contact_maintenance`, idx697 / when1793330000045.
This follows the parent-reserved sibling claims0714–0715; those packages are not silently included here.
Every number/index/timestamp remains PROVISIONAL until integration freezes above the then-live ordered ledger.
No installation priority, migration application, protected-ref move or deployment is authorized.
The action uses the existing encrypted assigned ledger with person-keyed receipts and retains its selected employment binding.
## Personnel saved-draft activation — provisional source reservation

0714_assistant_employee_draft_activation, idx695 / when1793330000043, is UNAPPLIED and provisional. It follows qualification source0713 only in this isolated branch. Reallocate above the then-live accepted ordered ledger at integration freeze; source reservation is not deployment authority or installation priority. Historical SQL bytes are untouched.

## Positive Workforce profile parity — provisional 30 October 2026

Source-only claim0717_assistant_workforce_profile_maintenance / idx698 / when1793330000046.
Every number/index/timestamp is PROVISIONAL until integration freeze above the then-live ordered ledger.
Preserve0713–0716 sibling kinds and all applied SQL bytes. This claims no installation priority, protected-ref move or deployment.

## Family maintenance parity — provisional 30 October 2026

Source-only claim `0718_assistant_family_maintenance`, idx699 / when1793330000047.
The parent reserved0717/idx698 for a separately reviewed creation package; this checkout does not include it.
All numbers remain PROVISIONAL until integration freezes above the then-live ordered ledger.
No installation priority, migration application, protected-ref movement or deployment is authorized.
This appends one shared-person Approve action to the existing encrypted assigned ledger and preserves
all predecessor checks, index predicates, verifier branches and dynamic outcome bounds.

## Personnel Bank Information parity — provisional 30 October 2026

Source-only claim `0719_assistant_bank_maintenance`, idx700 / when1793330000048.
Sibling0714/0717/0718 claims are not included in this isolated package. Reconcile all reservations
at integration freeze above the then-live ordered ledger. This is unapplied source, with no installation
priority, deployment, protected-ref movement or release authority. Historical SQL/journal bytes remain unchanged.

## Ordinary document metadata parity — provisional 30 October 2026

Source-only claim `0720_assistant_document_metadata`, idx701 / when1793330000049, above frozen
wave3 source1f5eab65a1cff89acb5409bfa5e451e7b6d03c58. Sibling code maintenance owns0721 separately.
All numbers remain PROVISIONAL until integration reconciles the then-live ordered ledger. No installation
priority, migration application, protected-ref movement or deployment is authorized. This adds only one
ordinary-document metadata action to the existing encrypted assigned ledger; every prior kind remains
under its prior owner/constraints and the same dynamic outcome bounds.

0721 / idx702 / when1793330000050: employee-code Assistant maintenance, PROVISIONAL SOURCE CLAIM ONLY. Sibling0720 is separately owned; integration must reconcile the actual ordered ledger above the live watermark. No installation priority or deployment authority.

## Existing-profile MY passport review — provisional 30 October 2026

0722_assistant_passport_maintenance / idx703 / when1793330000051 is UNAPPLIED provisional source only.
0720–0721 sibling packages are not included in this tree. Reconcile all claims above the then-live ordered
ledger at integration freeze; no installation priority or deployment authority is granted.

### Personnel current payment method — provisional source claim

0723_assistant_payment_method_maintenance / idx704 / when1793330000052 is a PROVISIONAL
append-only source allocation above frozen wave4 eabfe797. No installation priority or release
authority; reconcile against the accepted migration ledger at integration freeze. Historical SQL
is unchanged. Only the new kind gains its nullable actor scope; every predecessor rule is retained.

### Existing recurring fixed-item archive — provisional source claim

0724_assistant_fixed_item_archive / idx705 / when1793330000053 is UNAPPLIED PROVISIONAL
source only over frozen47797e5. It adds one archive-only kind to the existing encrypted assigned
ledger, retaining every predecessor scope/receipt/native-outcome branch and dynamic bounds.
Reconcile against the actual accepted ordered installation ledger at integration freeze. No
installation priority, protected-ref movement or deployment is authorized.

### Personnel TP3 hand opening balances — provisional source claim

0725_assistant_tp3_opening_maintenance / idx706 / when1793330000054 is a PROVISIONAL source
claim above47797e588.0724/idx705 belongs to the independent archive worker and is absent from this
isolated tree. Reconcile both at integration freeze; no installation priority or release authority.
No historical migration bytes are edited.

### Personnel Wave 5 composition — no installation priority

The archive, MY TP3 opening and cost allocation source reservations 0724/0725/0726 (idx705/706/707, when1793330000053/54/55) remain UNAPPLIED and PROVISIONAL. Incoming unverified coordination reports a competing performance 0726/when55 claim and V9 append proposals at when56–63. These are leads, not verified installed history or authority. Before integration freeze, reconcile and reallocate **all our unapplied 0713–0726** above the actual then-installed ordered ledger and timestamp watermark. No exclusive reservation, applied SQL rename, silent amendment of other claims, protected-ref movement or release action is authorized by this composition.


## Personnel action navigation — 30 October 2026 (provisional source claim only)

`codex/ai-user-parity-personnel-navigation-20261030` proposes
`0727_assistant_personnel_review_navigation`, idx708 / when1793330000064, for two boolean native
navigation witnesses only. This is UNAPPLIED and is not a canonical reservation or installation
priority. Incoming V9 source reportedly proposes56–63, and performance0726/55 is a collision lead;
no sibling package or applied SQL is edited. At integration freeze reallocate the complete unapplied
Personnel tail above the actual accepted ordered ledger after coordinating all source claims.

## Parity staging aggregate — 31 October 2026, provisional append reconciliation

The root release coordinator reserved 0812–0860 / idx698–746 / sequence1793330000212–260
for the 49 frozen parity purposes after reconciling current main `b0907303caf7fcb75fdce7194a327d10ae209ba2`.
The approved private allocation map is `/private/tmp/parity-staging-migration-map-20261031/proposed-map.json`
(SHA256 recorded by the coordinator in the phase monitor). These are source append reservations,
not installation or acceptance claims. The exact current-main 583-entry prefix and every historical
SQL byte remain unchanged. The human explicitly confirmed 0717–0725 were never applied development
drafts; the coordinator separately verified the actual installed prefix. Superseded held numeric
filenames and lower timestamps are not alternate installation paths. Function names containing
historical numbers remain unchanged; this allocation renames migration files and journal tags only.


## Personnel saved-draft discard — provisional development only

Coordinator assigned `0752_assistant_employee_draft_discard_custody`, idx731/version7/when1793330000089/breakpoints:true, for the closed native discard port, six private proof/admission fields, pending activation/discard cleanup and protected privacy hook. This is UNAPPLIED PROVISIONAL DEVELOPMENT identity only. Preserve all historical SQL; reconcile against the actual accepted ordered installation ledger before any future installation. The verified Lifecycle0746 remains separately owned. No live operator role provisioning, bootstrap change, protected merge or deployment is authorized.

## Performance check-in completion — provisional source reservation

Coordinator allocated `0740_assistant_performance_checkin_complete_custody`, idx719 / version7 / when1793330000077 / breakpoints:true on 30 October 2026. Development only, above the owned cancellation slice. The accepted installation ledger must be refreshed before integration/application. Same physical custody ledger, native same-transaction completion and exact captured native timestamp proof; ordinary native audit remains unchanged. No release or installation authorization.

## Performance mounted check-in scheduling — provisional source reservation

Coordinator allocated `0747_assistant_performance_checkin_schedule_custody`, idx726 / version7 / when1793330000084 / breakpoints:true on 30 October 2026. Unapplied provisional development source only. The same ledger binds an employment creation intent and private prospective UUID; a protected physical INSERT witness records the actual created result. Refresh accepted journal/ledger ordering before integration or application. No installation, release or deployment authority.


## Shared prepared review body parent — 31 October source reservation

Root coordinator reserved `0861_assistant_review_body_pending_parent`, idx747 / version7 / when1793330000261 / breakpoints:true, after0860 in the reconciled aggregate. Unapplied development source only; no installed-history priority or runtime-success claim. The exact independently reviewed SQL adds the same physical ledger body's pending-parent write invariant with sorted NOWAIT locks; existing native proof, expiry, cleanup, grants and RLS remain authoritative. Actual installed ledger and source hashes require root verification before any staging action.


## Reviewed Bank and Organisation effect closure — 31 October source allocations

Root coordinator reserved these append-only DEVELOPMENT source identities after fresh main/alpha
`7c57d5f64cf81f60573ede28183803ff069b475a`, the refreshed actual installed581-row ledger/watermark75
(`/private/tmp/parity-staging-ledger-refresh-20261031.json`), and reachable Git/worktree claim audit
(`/private/tmp/parity-0863-0864-claim-audit-20261031.json`). These records establish source allocation,
not installation, acceptance or runtime qualification.

| Purpose | Tag | idx | version | when | breakpoints |
| --- | --- | --- | --- | --- | --- |
| Bank retained effect closure |0863_assistant_bank_effect_closure |748 |7 |1793330000263 |true |
| Organisation catalogue effect closure |0864_assistant_catalogue_effect_closure |749 |7 |1793330000264 |true |

Both append strictly after0861. Foreign0862/when1793330000262 remains preserved and excluded
from this candidate; a numeric gap is intentional. Existing SQL bytes and the full journal prefix
are immutable. Root must verify the then-current installation ledger and release evidence before
any installation; neither source allocation nor focused development checks authorizes deployment.

## Tax recalculation and movement corrections bundle — 1 November 2026

Owner-assigned next release after V9 (Claude release owner). Integrated onto V9 candidate
`49c3d960da266b62b4f5f8f90b7f80afab6dc9ac`, whose journal is the installed 636-entry prefix through
`0865_assistant_company_retention_references`, idx750 / when1793330000265. A fresh scan of every local
and origin ref plus registered worktrees found unapplied foreign claims 0866–0872 (idx751–757,
when1793330000266–272, performance work) and nothing above.

| Index | Timestamp | Filename | SQL SHA256 | Former unapplied identity |
| ---: | ---: | --- | --- | --- |
|751|1793330000273|0873_movement_exit_payroll_preservation|39b6020262382d7c68dab60135837b6fc8b132f6b94afecd3892ba87cdbad440|0729 / when…066|
|752|1793330000274|0874_payroll_tax_basis_corrections|9177fcd20fa1706ccc8077f50083270b9f03acb126b729e6af725082ed5d5745|0737 / when…074|

The former identities sit below the installed watermark and would be silently skipped, so both bodies
are renamed byte-identical and appended above every known claim. If this bundle installs first, the
performance owner's 0866–0872 fall below the new watermark and must be reallocated above when…274
before their own release. Re-verify the accepted V9 ledger at handback before installation. This
reservation grants no deployment or acceptance.

## Rewards access-request read policy fix — 1 November 2026

Claude release owner, owner-accepted follow-up to the tax/movement bundle. The installed staging ledger is
638 rows through `0874_payroll_tax_basis_corrections` (idx752 / when1793330000274). This fix appends
`0875_reward_access_request_read_role` at idx753 / when1793330000275 (SQL SHA256
`06190afbe171fffa7baa1c27b6fc6417499c50f1e8a7ec9a702a536e5acb41a1`). Performance's unapplied 0866–0872
claims are below the watermark and must be reallocated above the next accepted watermark. Re-verify the
live ledger before installation; this reservation grants no deployment.

## EPF Manual (by percentage) 0% floor — 1 November 2026

Approved board item 1058ced1 (PR #175). Integrated onto alpha `1a74336e6`, whose journal ends at the
Rewards fix `0875_reward_access_request_read_role` (idx753 / when1793330000275, in its staging window).
A scan of every local and origin ref plus registered worktrees found no claim above when…275.

| Index | Timestamp | Filename | SQL SHA256 |
| ---: | ---: | --- | --- |
|754|1793330000276|0876_epf_manual_percentage_zero|e09b59c1b79628d8701bee3864ac2421bdbd1b7e4162a696dbc273e97fdca430|

The source branch first appended it at idx753 on main; integration renumbers only the index above
Rewards. Timestamp and SQL bytes are unchanged. The SQL only replaces 0682's CHECK with a looser one
(0–1 instead of 0.01–1, both rates still NOT NULL), so every existing row satisfies it and no data
script is needed. No table, grant or RLS change. Grants no installation or acceptance.

## ADR-0170 step 5a (Teras outcome record and work-job mandates) — 1 November 2026 (provisional source claim)

Branch `claude/teras-step5a-outcome-mandates` (cut from `claude/teras-step1-harness` a87dc418, journal ending
`0874_payroll_tax_basis_corrections` idx752 / when1793330000274). A scan of every local and origin ref plus
registered worktree journals found the highest claim at `0887_attendance_task_candidate_access`
(when1793330000287, performance work) and no Teras sibling migration; this claim starts above it with a
small gap. Development source only: no installation priority, no deployment. The idx values below are this
branch's own journal positions and must be re-frozen above the then-installed ledger at integration.

| idx (branch) | when | Tag | SQL SHA256 |
| ---: | ---: | --- | --- |
|753|1793330000290|0890_teras_outcome_record_mandates|f60531e8dcc633857fc5bb18f7cf886a75b1767374956e30a2b49d6a962627c4|
|754|1793330000291|0891_teras_rule_version_labels|2d779ba3d268fcc68a1cf2e2d1ffde50e72ade996daa02ff4ec4e345203d531b|

Existing populated-upgrade tests pin their own tails (`test/payroll-tax-basis-upgrade.test.ts` and peers) and
will need the integrator's usual tail update when these entries land.

## ADR-0170 step 5 (Teras recommendations, digest and agent registry) — 1 November 2026 (provisional source claim)

Branch `claude/teras-step5-recommend-digest-registry` (cut from `claude/teras-integration` a2a39018, journal
ending `0891_teras_rule_version_labels` idx754 / when1793330000291). A scan of every origin ref found the highest
claim at `0892_attendance_legacy_candidate_gate` (`codex/performance-attendance-candidate-profile-20261101`);
0893–0894 are left for the parallel step 5c. Development source only: no installation priority, no deployment.
The idx is this branch's own journal position and must be re-frozen above the then-installed ledger at integration.

| idx (branch) | when | Tag | SQL SHA256 |
| ---: | ---: | --- | --- |
|755|1793330000295|0895_teras_worker_registry|60108e148ce2f7c0c178d4a678217a565c2f2d0f1b6988752ffc61f1f1d3c259|

## AI centre step 5 UI integration — 2 November 2026 (development source only)

Branch `claude/ai-centre-step5-ui-20261102` (cut from `claude/teras-privacy-fixes` da4743404, normal merge of
`claude/ai-centre-revamp-20261101`, which carries main through `0876_epf_manual_percentage_zero`). The journal
union orders the Teras claims above main's 0875/0876 by timestamp: 0890 idx755, 0891 idx756, 0895 idx757
(timestamps …290/…291/…295 and SQL bytes unchanged). No migration is added by the UI work. Re-freeze above
the then-installed ledger at integration; this grants no installation.

## Entra workforce connector — 2 November 2026 (provisional)

`codex/entra-integration-design-20261102` appends `0899_entra_workforce` at
when1793330000299, with the next index on its own source journal. A scan of all local/origin
committed journals (306 unique contents) found claims through0897/…297; registered worktree
journals additionally include foreign0898/…298 (auto-logout). Those foreign claims remain excluded.
Recheck competing reservations, the accepted journal and the live installation watermark before
integration; adjust the unapplied index to the aggregate journal. This is source allocation only,
not installation or release evidence.


## PR #194 / PR #196 authentication integration — 2 November 2026

The Entra candidate integrates the frozen idle-session contract from PR #196 at
`2dd7fc4d7152e3f91a99b3586be3593edd41136c`. Its uninstalled `0898` body and timestamp `1793330000298`
remain unchanged. The uninstalled `0899` Entra migration follows at timestamp `1793330000299` and journal
index 756, after `0898` at 755. The complete main/alpha prefix through `0876` / index 754 is preserved.
This is an owned aggregate source reservation, not adoption of either member's gate evidence.
Recheck the then-live watermark and release order before integration or installation; later accepted
migrations can require reallocation of both uninstalled identities. No lease or staging operation is claimed.

## Approved Password Policy manual unlock — 2 November 2026 (provisional)

`codex/approved-board-security-20261102` appends `0935_password_account_unlock` at
when1793330000335, index757 on its own main0899 source journal. Parent coordination scanned
local/origin journals and found claims through0934 / when1793330000334; no other approved-item
worker is allocating migrations. SQL SHA256 `3933f36ffe4ea3d4c0d47a2e0c27f6cf514dc8ba48942af7e241c60e829bafaa`.
This helper preserves revoked raw identity access and checks current tenant/group-administration
authority under the canonical access lock. Recheck all claims, aggregate journal and live watermark
before integration/installation; adjust the unapplied index on aggregation. This is source allocation,
with no deployment or installation authorization.

## Teras re-allocation above the Entra watermark — 2 November 2026 (provisional source claim)

Branch `claude/teras-review-fixes`, after the normal merge of released main 50ea2471 (642 journal entries; the live
ledger reported by the Entra hand-back has 642 applied rows, watermark when1793330000299, with 0898
`0f7204555b6aad9819a43e9a00b04530593e1d137afa7941603ac02e8ecc8729` and 0899
`c70afe9dac5c37ebd471230df02f9d824184affc5db50ab7d8c6163c0adf842b` verified byte-identical here). None of the Teras
migrations is applied anywhere. A scan of every origin ref and open PR found claims through
`0923_overtime_formula_candidate_plan` (when1793330000323, performance work), so the Teras claims move above it.
SQL bytes are unchanged; only file names and journal positions move. The earlier entries for 0890/0891/0895 above
are superseded by this table. Development source only: no installation priority, no deployment; re-freeze above
the then-installed ledger at integration.

| idx (branch) | when | Tag | Was | SQL SHA256 |
| ---: | ---: | --- | --- | --- |
|757|1793330000324|0924_teras_outcome_record_mandates|0890|f60531e8dcc633857fc5bb18f7cf886a75b1767374956e30a2b49d6a962627c4|
|758|1793330000325|0925_teras_rule_version_labels|0891|2d779ba3d268fcc68a1cf2e2d1ffde50e72ade996daa02ff4ec4e345203d531b|
|759|1793330000326|0926_teras_worker_registry|0895|60108e148ce2f7c0c178d4a678217a565c2f2d0f1b6988752ffc61f1f1d3c259|
|760|1793330000327|0927_teras_conversation_switch|0901|ac5475982a99c2b387bc5f34e9af6f69cb5bbe3aac156bdd8aa906e17579c968|
|761|1793330000328|0928_teras_outcome_private_turns|0905|17a50608b153559bfa06cf49f2b2efb526c85f2cbf0ce1de16a78fa4a0df8fa9|
|762|1793330000329|0929_teras_review_services|0906|765ca87aebc30ae1aaf46ec4eb8cfb3d36466f1401dcbe2bbe092fec60358bc0|

The SQL comments inside these files still name their original provisional numbers; the bodies are kept byte for byte.

## Approved feedback implementation — 3 November 2026 (provisional source only)

Fresh main/alpha baseline dfbcf85b1, journal through0929 idx762/when1793330000329. A full local/origin ref and registered worktree journal scan found competing claims through0946/when1793330000346. Rewards owns0947/when347 on its independent branch. This lifecycle branch reserves0948_document_signing atidx763/when1793330000348. Probation0949/when349 and Contract Management0950/when350 are coordinated subsequent independent builds; Payroll reserves0951/when351 only if needed. Aggregate integration must reindex the union and recheck current refs/live ordered ledger; none is applied by this reservation. Existing applied bytes and prefix remain unchanged.

- 2026-11-03: Contract Management source reserves `0950_contract_management`, `when=1793330000350`, provisional branch journal idx764 after0948. Parent scanned registered and origin journals before reservation;0947 Rewards and0949 probation are separately owned. Reindex only journal positions at aggregate integration; recheck live ledger before any installation. No SQL applied by this branch.

## Approved Lifecycle effect boundary — 3 November 2026 (provisional source)

A fresh scan of336 unique committed journals plus registered worktree journals found foreign
0952_teras_chats/when1793330000352 after the coordinated0947–0951 claims. This owned aggregate
reserves0953_lifecycle_service_info_intents/when1793330000353 for the fixed optional Probation/Contract
service-info intent dispatcher. Module owners define private exact-transaction predicates; the ordinary
0579 workforce path remains intact. This is uninstalled source, not ledger or release evidence.
Reindex the final union and check freshly accepted refs plus the ordered live ledger before installation.

## Rewards access approval exemptions — 3 November 2026 (provisional)

codex/approved-rewards-20261103 reserves 0947_rewards_access_approval_exemptions at idx763 / when1793330000347, after the parent scan found all local/origin and registered-worktree claims through0946 / when346. Parent coordinates0948 signing,0949 probation and0950 contracts. Source reservation only; no installation priority or permission. Re-freeze the canonical journal and live applied ledger before integration/application; preserve applied bytes, reindex only this unapplied successor in the aggregate.

## AI Centre stored chats (issue 8) — 3 November 2026 (provisional source claim)

Branch `claude/noveri-chats` (cut from `claude/noveri-staging-fix` 858c1d25b, journal ending
`0929_teras_review_services` idx762 / when1793330000329) appends `0952_teras_chats` as idx763 / when1793330000352.
The handoff's earlier number 0936 is taken (`0936_data_permission_profiles`). A fresh fetch on 3 November 2026 and a
scan of every origin ref (1459 refs, 442 distinct migration trees) and every registered worktree (348, including their
uncommitted files) found file claims through `0951_payroll_reprocess_correction_lineage` (with 0949 and 0950 present
only as uncommitted files in `/private/tmp/aihr-approved-*` worktrees) and journal `when` values through
1793330000351; no allocation document on any origin ref reserves a higher number. This claim therefore takes the next
file number and the next `when` above every claimed one. Development source only: no installation priority, no
deployment; the idx is this branch's own journal position and must be re-frozen above the then-installed ledger at
integration. Sibling AI Centre round branches cut from the same base may claim the same next number; reconcile at
integration.

| idx (branch) | when | Tag | SQL SHA256 |
| ---: | ---: | --- | --- |
|763|1793330000352|0952_teras_chats|e320362770eedfafd2e9260d82713b1c669f056a296db979a1f5295e785b401b|

Superseded on 3 November 2026, before any application: renumbered to `2000_teras_chats` / when1793330001400 in the AI Centre block
2000–2019 (see that entry below). This identity is not an alternative installation path.

## AI v2 W11 protected case route — 3 November 2026 (provisional source claim)

Branch `claude/aiv2-s2-case-route` (cut from `2702348f3`, journal ending `0952_teras_chats` idx763 / when1793330000352)
appends `0959_private_cases` as idx764 / when1793330000359. A fresh fetch on 3 November 2026 and a scan of every origin
ref (1586 refs, 337 distinct migration trees), every local branch (1897) and every registered worktree (401, including
their uncommitted files) found file claims through `0958_qualification_import_preview` (Codex branches hold 0948–0958;
the Teras chats migration 0952 collides with `0952_financial_letter_actions` and is renumbered at integration) and
journal `when` values through 1793330000358; no allocation document on any ref or worktree reserves a higher number.
This claim therefore takes the next file number and the next `when` above every claimed one. Development source only:
no installation priority, no deployment; the idx is this branch's own journal position and must be re-frozen above the
then-installed ledger at integration. Sibling AI v2 slice branches cut from the same base may claim the same next
number; reconcile at integration. The unapplied SQL was revised on this branch after review (fallback exclusions, notices,
no self-designation); a re-scan the same day (1594 origin refs, every local branch and 401 worktrees) still found claims
ending at 0958 / when1793330000358, so the number and `when` stand. The hash below is the revised body's.

| idx (branch) | when | Tag | SQL SHA256 |
| ---: | ---: | --- | --- |
|764|1793330000359|0959_private_cases|3016959b49532efbd6da16be168ad6ef764c66f5a0af35f50b9de40112ccf55f|

Superseded on 3 November 2026, before any application: renumbered to `2001_private_cases` / when1793330001401 in the AI Centre block
2000–2019 (see that entry below). This identity is not an alternative installation path.

## AI v2 W8 loops at the Prepare level — 3 November 2026 (provisional source claim)

Branch `claude/aiv2-s3-loops` (cut from `32816437f`, journal ending `0959_private_cases` idx764 / when1793330000359)
appends `0960_teras_loops` as idx765 / when1793330000360, the number and `when` the AI v2 coordinator assigned for this
task. A fresh fetch on 3 November 2026 and a scan of every ref's migration files and journals and every registered
worktree (including uncommitted files) found claims ending at 0959 / when1793330000359. The coordinator holds `0961` for
a parallel employee letter-request task. Development source only: no installation priority, no deployment; the idx is
this branch's own journal position and must be re-frozen above the then-installed ledger at integration. Sibling AI v2
slice branches cut from the same base may claim the same next number; reconcile at integration.

| idx (branch) | when | Tag | SQL SHA256 |
| ---: | ---: | --- | --- |
|765|1793330000360|0960_teras_loops|addec336da5a82869ab05d79c45bc9d884e92c3d877af6b073f3e892fdfda11d|

Superseded on 3 November 2026, before any application: renumbered to `2002_teras_loops` / when1793330001402 in the AI Centre block
2000–2019 (see that entry below). This identity is not an alternative installation path.

## AI v2 Phase 1 slice 3 employee letter requests — 3 November 2026 (provisional source claim)

Branch `claude/aiv2-s3-letter-request` (cut from `32816437f`, journal ending `0959_private_cases` idx764 / when1793330000359)
appends `0961_letter_requests` as idx765 / when1793330000361 on its branch; at the Phase 1 final integration
(`claude/aiv2-phase1-final`, coordinator, 3 November 2026) it is re-frozen as **idx766** after `0960_teras_loops` idx765, the
SQL unchanged. 0960 / when1793330000360 is reserved by the coordinator for
the parallel loops branch (`0960_teras_loops`, present only in the `aiv2-s3-loops-20261103` worktree). A fresh fetch on
3 November 2026 and a scan of every origin ref, every local branch and every registered worktree (407, including their
uncommitted files and allocation documents) found file claims through 0960 and journal `when` values through
1793330000360; nothing claims 0961 or when1793330000361. This claim therefore takes 0961 with the `when` the coordinator
assigned. Development source only: no installation priority, no deployment; the idx is this branch's own journal position
and must be re-frozen above the then-installed ledger at integration. Sibling AI v2 slice branches cut from the same base
may claim the same idx; reconcile at integration. The SQL was revised in place on `claude/aiv2-phase1-final` (coordinator,
3 November 2026: the optional `employee_message` column, its checks, column grant and guard), while it was still
unapplied source; no installation applied the earlier body
(`fac033d489f171da966f620f058f8f688c21e691786b2700bd9fe0876495eb5e`, kept only as the slice branch's history). The hash
below is the revised body's.

| idx (branch) | when | Tag | SQL SHA256 |
| ---: | ---: | --- | --- |
|766|1793330000361|0961_letter_requests|86b91182f7f686d32fb37d5ab117198440aee24bad0abe029f5266cef1cbafc7|

Superseded on 3 November 2026, before any application: renumbered to `2003_letter_requests` / when1793330001403 in the AI Centre block
2000–2019 (see that entry below). This identity is not an alternative installation path.

## AI v2 Phase 2 P2-4 HR capacity ledger baseline — 3 November 2026 (provisional source claim)

Branch `claude/aiv2-p2-capacity-ledger` (cut from `360e7f065` on `claude/aiv2-phase1-final`, journal ending
`0961_letter_requests` idx766 / when1793330000361) appends `0966_teras_capacity_baseline` as idx767 / when1793330000366, the
number and `when` the AI v2 coordinator reserved for P2-4 ("only if needed"). It is needed: the baseline (each company's own
manual minutes per item and the period they describe) must be recorded, attributed and kept as history, and no existing
store is per company and writable by that company's HR administrators. A fresh fetch on 3 November 2026 and a scan of every
origin ref, every local branch and the registered Phase 2 worktrees (including uncommitted files) found no claim on 0962 to
0966 or on when1793330000362 to when1793330000366; 0962 to 0965 stay reserved for the coordinator, P2-1, P2-2a and P2-2b.
Development source only: no installation priority, no deployment; the idx is this branch's own journal position and must be
re-frozen above the then-installed ledger at integration. Sibling Phase 2 branches cut from the same base claim idx767 for
their own numbers; reconcile at integration, ordered by number.

| idx (branch) | when | Tag | SQL SHA256 |
| ---: | ---: | --- | --- |
|767|1793330000366|0966_teras_capacity_baseline|0b2f62d07b398bc837909c31b27f2dcd5ee30276f5c84937d8d57440a4b5a67c|

Superseded on 4 November 2026, before any application: renumbered to `2007_teras_capacity_baseline` / when1793330001407 in the AI Centre block
2000–2019 (see the AI v2 Phase 2 integration entry below). This identity is not an alternative installation path.

## AI v2 Phase 2 P2-3, own payroll cut-off — 3 November 2026 (provisional source claim)

Branch `claude/aiv2-p2-payroll-checklist` (cut from `360e7f065`, journal ending `0961_letter_requests` idx766 /
when1793330000361) appends `0967_own_payroll_cut_off` as idx767 / when1793330000367, the number and `when` the AI v2
coordinator assigned for "P2-3, own payroll cut-off". A fresh fetch on 3 November 2026 and a scan of every origin ref and
every registered AI v2 worktree found Phase 2 claims 0963 (autonomy ladder), 0964 (payroll cycle loops), 0965 (audit loop)
and 0966 (capacity baseline), each on its own branch and each the next journal idx after the same base, and nothing
claiming 0967 or when1793330000367. The migration adds one STABLE SECURITY DEFINER function,
`app.own_payroll_cut_off_day(uuid)`, returning only the calling login's own current employment's company cut-off day; no
table, column, constraint or policy changes. Development source only: no installation priority, no deployment; idx767 is
this branch's own journal position and is re-frozen with the sibling Phase 2 claims at integration.

| idx (branch) | when | Tag | SQL SHA256 |
| ---: | ---: | --- | --- |
|767|1793330000367|0967_own_payroll_cut_off|b75a5bcd7c339cb2c9a2921bf7e4074b2908fe2f6f665e5ba3f77ea3520c3dca|

Superseded on 4 November 2026, before any application: renumbered to `2008_own_payroll_cut_off` / when1793330001408 in the AI Centre block
2000–2019 (see the AI v2 Phase 2 integration entry below). This identity is not an alternative installation path.

## AI v2 Phase 2 P2-2b payroll Audit loop — 3 November 2026 (provisional source claim)

Branch `claude/aiv2-p2-audit-loop` (cut from `360e7f065`, journal ending `0961_letter_requests` idx766 / when1793330000361)
appends `0965_payroll_audit_loop` as idx767 / when1793330000365, the number and `when` the Phase 2 coordinator reserved for this
task (0962 renumbering reserve, 0963 P2-1, 0964 P2-2a, 0965 P2-2b, 0966 P2-4). A fresh fetch on 3 November 2026, a scan of
every ref's history for `db/migrations/096[2-6]*` and of the registered Phase 2 worktrees (`aiv2-p2-autonomy-ladder`,
`aiv2-p2-payroll-loops`, `aiv2-p2-capacity-ledger`, `aiv2-p2-payroll-checklist`, including uncommitted files) found no claim of
0962–0966. Development source only: no installation priority, no deployment. The idx is this branch's own journal position:
0963 and 0964, when merged, sit before it, so it must be re-frozen after them at integration (by number). It widens the
`teras_worker_control`, `teras_loop_pause` and `teras_loop_run` worker CHECKs of 0960 by one value; a sibling branch that
widens the same CHECKs must be merged as the union of both lists.

| idx (branch) | when | Tag | SQL SHA256 |
| ---: | ---: | --- | --- |
|767|1793330000365|0965_payroll_audit_loop|f7c68fa2a062470880715d70781a6c2c998de8afb821e580dca17b057f4f925e|

Superseded on 4 November 2026, before any application: renumbered to `2006_payroll_audit_loop` / when1793330001406 in the AI Centre block
2000–2019 (see the AI v2 Phase 2 integration entry below). This identity is not an alternative installation path.

## AI v2 Phase 2 P2-2a payroll-cycle loops — 3 November 2026 (provisional source claim)

Branch `claude/aiv2-p2-payroll-loops` (cut from `360e7f065`, journal ending `0961_letter_requests` idx766 / when1793330000361)
appends `0964_teras_payroll_cycle_loops` as idx767 / when1793330000364, the number and `when` the AI v2 coordinator reserved
for this task (0962 is reserved for renumbering `0952_teras_chats`, 0963 for P2-1, 0965 for P2-2b and 0966 for P2-4). A
fresh fetch on 3 November 2026 found no origin ref claiming 0962 or above; the parallel Phase 2 worktrees hold 0963, 0965
and 0966 only. Development source only: no installation priority, no deployment; the idx is this branch's own journal
position (0962 and 0963 sort before it and are not on this branch) and must be re-frozen above the then-installed ledger at
integration. 0964 and 0965 both widen the 0960 loop-list CHECK constraints (teras_worker_control, teras_loop_pause,
teras_loop_run and, here, teras_loop_case): whichever is applied second must list both `loop_salary_payroll` and
`loop_payroll_audit`, or it would drop the other's value.

| idx (branch) | when | Tag | SQL SHA256 |
| ---: | ---: | --- | --- |
|767|1793330000364|0964_teras_payroll_cycle_loops|0a38a5628362ac03b6eb4afe67c3b3d3e632be6e7e9bff6eec9f8a0f828407f3|

Superseded on 4 November 2026, before any application: renumbered to `2005_teras_payroll_cycle_loops` / when1793330001405 in the AI Centre block
2000–2019 (see the AI v2 Phase 2 integration entry below). This identity is not an alternative installation path.


## AI v2 Phase 2 P2-1 autonomy ladder — 3 November 2026 (provisional source claim)

Branch `claude/aiv2-p2-autonomy-ladder` (cut from `360e7f065` on `claude/aiv2-phase1-final`, journal ending
`0961_letter_requests` idx766 / when1793330000361) appends `0963_teras_loop_autonomy` as idx767 / when1793330000363, the
number and `when` the AI v2 coordinator reserved for P2-1 (Phase 2 common rules: 0962 is held for renumbering
`0952_teras_chats` at release, 0964–0966 for P2-2a, P2-2b and P2-4). A fresh fetch on 3 November 2026 and a scan of every
origin ref's migration files and journals (1618 refs) and every registered worktree found file claims through 0961 and
journal `when` values through 1793330000361 on origin, and only the reserved `0966_teras_capacity_baseline` in the P2-4
worktree; nothing claims 0963 or when1793330000363. Development source only: no installation priority, no deployment; the
idx is this branch's own journal position and must be re-frozen above the then-installed ledger at integration (after
0962 if the renumbered chats migration is placed first). Sibling Phase 2 branches cut from the same base may claim the
same idx; reconcile at integration.

| idx (branch) | when | Tag | SQL SHA256 |
| ---: | ---: | --- | --- |
|767|1793330000363|0963_teras_loop_autonomy|d093765e06101882dbb2b17df70fc070363b0939a1aa97e55b9059d35666f655|

Superseded on 4 November 2026, before any application: renumbered to `2004_teras_loop_autonomy` / when1793330001404 in the AI Centre block
2000–2019 (see the AI v2 Phase 2 integration entry below). This identity is not an alternative installation path.

## AI v2 Phase 2 wave 1 integration re-freeze — 3 November 2026 (provisional source claim)

Branch `claude/aiv2-phase2-wave1` (cut from `ec2beecc0` on `claude/aiv2-phase1-final`, journal ending `0961_letter_requests`
idx766 / when1793330000361) merges P2-4, P2-3, P2-2b and P2-2a, then P2-1, each of which claimed idx767 on its own branch. The journal is re-frozen by
number: a Phase 2 migration `09NN` takes **idx = 767 + (NN − 63)** and **when = 1793330000300 + NN**. idx767 / when1793330000363
was first left free for `0963_teras_loop_autonomy` (P2-1 arrived last), so when it was merged it took idx767 and nothing
shifted; the journal tests require only a strictly ascending idx and `when`, so the interim gap was allowed (the journal holds
42 older gaps). 0963 is byte-identical to its branch (`e44303b90`). The four upgrade tests that pin the journal tail (`ai-dev-populated-upgrade`,
`bank-import-point-read-upgrade`, `lifecycle-v9-populated-upgrade`, `payroll-tax-basis-upgrade`) pin these positions.

One unapplied body changed at integration. 0964 runs before 0965 and adds `loop_salary_payroll` to the worker lists of
`teras_worker_control`, `teras_loop_pause`, `teras_loop_case` and `teras_loop_run`; 0965 then drops and rebuilds three of those
lists (not `teras_loop_case`) to add `loop_payroll_audit`. Left as written, 0965 would have dropped `loop_salary_payroll` again,
so every Salary payroll loop switch, pause and run record would have been refused. 0965's three rebuilt lists now carry
`loop_salary_payroll` before `loop_payroll_audit` (the only change, with a comment saying so); 0964's `teras_loop_case` list,
which 0965 does not touch, stands. The change is made in 0965 rather than in a new migration because 0965 is the last
migration to rebuild those lists and it is applied nowhere. 0965's branch body
(`f7c68fa2a062470880715d70781a6c2c998de8afb821e580dca17b057f4f925e`) was never installed. 0964, 0966 and 0967 are byte-identical to
their branches.

A fresh fetch on 3 November 2026 found competing **file numbers and `when` values** on other workstreams' origin branches:
`codex/permissions-*-20261103` claim `0962_workforce_draft_binding_readiness` to `0966_profile_maintenance_binding_readiness` at
when1793330000362–366 (their idx809–813), and `claude/wonderful-mccarthy-2fb38f` claims 0968–0970 at when1793330000368–370. The
AI v2 coordinator's Phase 2 reservations (0962–0967) were assigned before this scan; the overlap is reported to the
coordinator and must be reconciled before either set integrates with the other (identical `when` values cannot both stand in
one journal). Development source only: no installation priority, no deployment; re-freeze above the then-installed ledger at
integration.

| idx (wave 1) | when | Tag | SQL SHA256 |
| ---: | ---: | --- | --- |
|767|1793330000363|0963_teras_loop_autonomy|d093765e06101882dbb2b17df70fc070363b0939a1aa97e55b9059d35666f655|
|768|1793330000364|0964_teras_payroll_cycle_loops|0a38a5628362ac03b6eb4afe67c3b3d3e632be6e7e9bff6eec9f8a0f828407f3|
|769|1793330000365|0965_payroll_audit_loop|d370a0dba6fb8b04ae6c1686572dd116f300ff440b37cc43c6944c7b4fac8c41|
|770|1793330000366|0966_teras_capacity_baseline|0b2f62d07b398bc837909c31b27f2dcd5ee30276f5c84937d8d57440a4b5a67c|
|771|1793330000367|0967_own_payroll_cut_off|b75a5bcd7c339cb2c9a2921bf7e4074b2908fe2f6f665e5ba3f77ea3520c3dca|

Superseded on 4 November 2026, before any application: these five positions are renumbered to 2004–2008 in the AI Centre block
2000–2019, idx804–808 (see the AI v2 Phase 2 integration entry below). They are not alternative installation paths.

## AI v2 Phase 2 P2-5 Living Handbook — 3 November 2026 (provisional source claim)

Branch `claude/aiv2-p2-living-handbook` (cut from `9492a6b43` on `claude/aiv2-phase2-wave1`, journal ending `0967_own_payroll_cut_off`
idx771 / when1793330000367) appends `0971_teras_living_handbook` as idx775 / when1793330000371: the number the AI v2 coordinator
reserved for P2-5 (wave 2: 0968–0970 for the tenant-isolation hardening PR, 0972 learning loops, 0973 letters chat custody), placed
by the wave 1 rule (idx = 767 + (NN − 63), when = 1793330000300 + NN), so idx772–774 stay free for 0968–0970. A fresh fetch on
3 November 2026 found competing **file numbers** on other workstreams' origin branches: `codex/permissions-*-20261103` claim
0968 and 0970–0986 (among them `0971_leave_configuration_binding_readiness`), and `claude/wonderful-mccarthy-2fb38f` claims 0969–0970.
The coordinator's reservation is kept, as for 0962–0967; the overlap is reported and must be reconciled before these sets integrate
(identical file numbers or `when` values cannot both stand in one journal). Development source only: no installation priority, no
deployment; re-freeze above the then-installed ledger at integration. All eight tables are new; `core/handbook/policies.ts` is their
only writer.

| idx (branch) | when | Tag | SQL SHA256 |
| ---: | ---: | --- | --- |
|775|1793330000371|0971_teras_living_handbook|7abaf32815d657b559e6550acf50ecde543bd99f857538889ec48a82920048f0|

Superseded on 4 November 2026, before any application: renumbered to `2009_teras_living_handbook` / when1793330001409 in the AI Centre block
2000–2019 (see the AI v2 Phase 2 integration entry below). This identity is not an alternative installation path.

## AI v2 Phase 2 wave 2 P2-6 learning loops — 3 November 2026 (provisional source claim)

Branch `claude/aiv2-p2-learning-loops` (cut from `9492a6b43` on `claude/aiv2-phase2-wave1`, journal ending
`0967_own_payroll_cut_off` idx771 / when1793330000367) appends `0972_teras_learning_loops` at the place the wave 1 re-freeze
rule gives its number: idx = 767 + (72 − 63) = 776, when = 1793330000300 + 72 = 1793330000372. 0972 is the number the AI v2
coordinator reserved for the learning loops (wave 2: 0971 Living Handbook, 0972 learning loops, 0973 letters chat custody;
0968–0970 are taken by `claude/wonderful-mccarthy-2fb38f`). The idx773–775 gap is left for 0968–0971; the journal tests
require only a strictly ascending idx and `when`.

A fresh fetch on 3 November 2026 found competing claims on other workstreams' origin branches: the `codex/permissions-*-20261103`
series claims `0972_attendance_schedule_binding_readiness` at when1793330000372 (its idx819), as part of its 0962–0978 run already
reported at wave 1 integration. Identical `when` values cannot both stand in one journal: reconcile before either set integrates
with the other. Development source only: no installation priority, no deployment; re-freeze above the then-installed ledger at
integration.

0972 creates six FORCE row-level-security tables: `teras_learning_signal`, `teras_learning_signal_review`,
`teras_gap_occurrence`, `teras_gap_example`, `teras_gap_status` and `teras_eval_candidate`, with the functions
`app.teras_learning_append_only`, `app.teras_learning_signal_guard`, `app.teras_learning_own_record`, `app.teras_learning_admin`,
`app.teras_gap_example_stamp`, `app.teras_gap_example_kept` and `app.teras_eval_candidate_guard`. Every table is new; it alters
no existing object. A gap example references `teras_chat(id)` ON DELETE CASCADE (it goes with the asker's chat), and the signal
table grants UPDATE on its `reason` column only. Writers reviewed: `core/learning/*` only.

| idx (branch) | when | Tag | SQL SHA256 |
| ---: | ---: | --- | --- |
|776|1793330000372|0972_teras_learning_loops|f4b3574ce920a1e4336e105d0122e779c99a054b1e3db9b452d5d52dfc98294a|

Superseded on 4 November 2026, before any application: renumbered to `2010_teras_learning_loops` / when1793330001410 in the AI Centre block
2000–2019 (see the AI v2 Phase 2 integration entry below). This identity is not an alternative installation path.

## AI Centre block 2000–2019: AI v2 Phase 1 release — 3 November 2026 (unapplied source reservation)

Branch `claude/aiv2-phase1-release` merges `origin/main` `848c7be36414a1a5216bb33d0ecd49429fcdd60f` (aligned with alpha; the
AI v2 coordinator reports it as staging's `STAGING_DEPLOYED_SHA`; this session did not query the staging ledger). Main's
journal has 656 entries ending idx799 / `0953_lifecycle_service_info_intents` / when1793330000353, after main's 0950, 0951
and 0953.

The four AI v2 Phase 1 migrations move because `0952_teras_chats` (when…352) sits below main's 0953 (when…353), so the
ordinary migrator would silently skip it on staging, and because 0959–0961 collide with other claims: the
`codex/permissions-*` branches claim 0950 upwards and PR #218 claims 1000–1002.

This reserves the block 2000–2019 for the AI Centre: AI v2 Phase 1 takes 2000–2003; AI v2 Phase 2 waves 1 and 2 take 2004
onward, in number order, each recorded here when written. The coordinator chose this conservative block on 3 November
2026 after the first choice, 1010–1029, was taken during this integration: the Codex claims moved from 1007 to 1015 within
about 30 minutes (roughly 30 numbers an hour), and the owner holds this release until the Codex releases finish, so these
values must stay above their final watermark. A block rather than the next number, because parallel sessions keep taking
the next number (see the Formula entries above).

`when` scheme: the convention every claim since 0800/…200 follows, including all claims in the 1000-range:
when = 1793330000000 + (file number − 600). The block's values are 1793330001400–1793330001419, strictly above main's
1793330000353 and above every claim found.

A fresh fetch and scan at 14:27 UTC on 3 November 2026 covered every local and origin ref (3681 refs, 554 distinct
migration trees) and all 423 registered worktrees, including their uncommitted files. Claims run to
`1015_rewards_command_port_status` / when1793330000415 (Codex, uncommitted worktree); nothing claims a file at or above
1990 or a `when` at or above 1793330001390.

| Was | idx (branch) | when | Tag | SQL SHA256 |
| --- | ---: | ---: | --- | --- |
|0952|800|1793330001400|2000_teras_chats|8cd50320de942af9aa59e515c5e39e78f6027325da86264dd8e772bff1c802b7|
|0959|801|1793330001401|2001_private_cases|bcfb193a8f6e59c7fec485291bf94cf460f89f44d5abc5bb9ef80cdb6f802acc|
|0960|802|1793330001402|2002_teras_loops|9614f0d8aa6855d24fe0b7ee1e75c46f80f89e19ec43161825e4bf357eefb908|
|0961|803|1793330001403|2003_letter_requests|86648ce2dc7af62b92091a5ec195877c68a511f6272dd9681781cedf85900041|

The SQL statements are unchanged; only the header comment lines that named the provisional number changed (the files
were never applied), hence the new hashes.

Amended in place on 4 November 2026, still before any application, for the independent pre-release review of the
Phase 1 candidate (the SHAs in the table above are the amended files'): `2001_private_cases` (a handler is eligible only
while their login is current, and each case's handlers are frozen at filing: `handler_user_ids`, the eligibility and
route functions, the guard, the notices and every policy call; findings 1 and 5); `2002_teras_loops` (the
`out_of_scope` close reason, written when the runner retires a case of a company the loop no longer covers; finding 8);
`2003_letter_requests` (no employee SELECT policy, the column-safe `app.letter_requests_own` lookup with its owner-side
policy, and person erasure of the free text through `app.letter_requests_redact`, with `text_erased_at` and the
decline-reason checks it needs; findings 6 and 7). `2000_teras_chats` is unchanged. The numbers, idx and `when` values
are unchanged. Code comments that still cite 0952, 0959, 0960 or 0961 (for example
`core/teras-chats.ts`, `core/private-cases.ts`, `core/loops/*`, `db/teras-schema.ts`) mean these migrations; they are left
unchanged so that no provider-closure file changes for a number.

Development source only: no installation priority, no deployment. At installation the numbers and `when` values are
re-checked against staging's applied watermark (the ordered live ledger) and re-frozen above it if it has reached them;
the owner holds this release until the Codex releases finish.

Release-merge follow-up (no migration; coordinator, 3 November 2026): main's lifecycle pages need semantic, guide and
corpus entries before they become linkable. Main's Probation Confirmation (`/lifecycle/probation…`) and Contract
Management (`/lifecycle/contracts…`) pages stay unlinkable, as before the merge, and
`test/capability-catalogue-drift.test.ts` holds them as NOT_YET_LINKABLE; the definition-of-done baseline is not grown.

## AI Centre block 2000–2019: AI v2 Phase 2 integration — 4 November 2026 (unapplied source reservation)

Branch `claude/aiv2-phase2-integration` (cut from `claude/aiv2-phase1-release` `2cee0e8b5`, whose journal has 660 entries
ending idx803 / `2003_letter_requests` / when1793330001403) merges, in order, `claude/aiv2-phase2-wave1` `2a036b43a`,
`claude/aiv2-p2-living-handbook` `b87335ba8`, `claude/aiv2-p2-learning-loops` `8e444bb9d` and `claude/aiv2-p2-letters-chat`
`df3cbc08e` (which dropped its 0973 and adds no migration). Their seven migrations take 2004–2010, the next numbers of the
block this record reserved for AI v2 Phase 2, in number order after Phase 1's 2000–2003: idx follows 803 and `when` follows
the block convention 1793330000000 + (file number − 600).

They move because their provisional `when` values (1793330000363–…372) sit below Phase 1's 1793330001400–…403, which come
before them in this journal: once staging has applied 2000–2003, the ordinary migrator would silently skip them. Their file
numbers and `when` values also collide with the `codex/permissions-*` claims recorded in the wave 1, Living Handbook and
learning loops entries above.

A fresh fetch and scan at about 18:40 UTC on 4 November 2026 covered every origin ref (1815 refs, 296 distinct journals) and
the migration folders of all 420 registered worktrees, including their uncommitted files. File claims at or above 1000 run
to `1015_rewards_command_port_status` (Codex) and `1500`–`1502` (`claude/wonderful-mccarthy-2fb38f`, when1793330000900–…902),
plus this block's 2000–2003; nothing claims a file from 2004 to 2019 or a `when` at or above 1793330001404.

| Was | idx (branch) | when | Tag | SQL SHA256 |
| --- | ---: | ---: | --- | --- |
|0963|804|1793330001404|2004_teras_loop_autonomy|b6bdeac1995dad6df759ce9a537c98e9a3666bf01aef716a7f6cac9a9134b132|
|0964|805|1793330001405|2005_teras_payroll_cycle_loops|31234dca83bad7cc1bb4dc82f04f9743cb6cb690a1352149acd7d4f3b613f887|
|0965|806|1793330001406|2006_payroll_audit_loop|e0ed1ea1b561cedf2f4d2bba37853e781a23c370ba12cf7b4f220a5d002cffce|
|0966|807|1793330001407|2007_teras_capacity_baseline|8b2bb6e38d76c7bf6643e45c62c11ed89e71d954615438d527adf1b4593f22ad|
|0967|808|1793330001408|2008_own_payroll_cut_off|9c5f91f7380568067fbea128768a412f200ef58676d9541bb891f3539cb18c02|
|0971|809|1793330001409|2009_teras_living_handbook|2ffa6731bc3e8cfbc0586875ba9c33d0db2c67104376dc99e35ba181214ccae0|
|0972|810|1793330001410|2010_teras_learning_loops|316ce555983b42a896fbba7d7f75c73d4037b75ab60f41da6df611d8e0e2c3c0|

The SQL statements are unchanged; only the header comment lines that named the provisional number (and, in 2006, the
comment naming 0964's provisional idx) changed, because the files were never applied: hence the new hashes. 2006's three
rebuilt worker CHECK lists are the wave 1 integration's and list every loop id, `loop_salary_payroll` and
`loop_payroll_audit` among them; 2005's `teras_loop_case` list, which 2006 does not rebuild, stands. Code comments that still
cite 0963–0967, 0971 or 0972 mean these migrations; they are left unchanged so that no provider-closure file changes for a
number. The four tail-pinning upgrade tests pin these positions, and `test/board-nine-populated-upgrade.test.ts` applies
staging's 656-entry ledger, then 2000–2003, then 2004–2010 on a populated database and logs the applied ledger.

Development source only: no installation priority, no deployment. At installation the numbers and `when` values are
re-checked against staging's applied watermark (the ordered live ledger) and re-frozen above it if it has reached them.

### 2010 edited in place before application: no gap examples (AI v2 Phase 2 hardening, 4 November 2026)

Branch `claude/aiv2-p2h-tools-privacy` (from `claude/aiv2-phase2-integration` `3a5273a02`) edits the never-applied
`2010_teras_learning_loops` in place under the coordinator's decision on Phase 2 review finding 8 (ADR-0169 §9: chat words
are readable only by the asker). Its number, idx 810 and `when` 1793330001410 are unchanged; only its bytes, so its hash:

| idx | when | Tag | Was SHA256 | Now SHA256 |
| ---: | ---: | --- | --- | --- |
|810|1793330001410|2010_teras_learning_loops|316ce555983b42a896fbba7d7f75c73d4037b75ab60f41da6df611d8e0e2c3c0|da7d358eb43c1a3437a6d0d722593640d68d4f0f532097fb1df3e9c059dc8303|

- `teras_gap_example` (the redacted free-text gap questions), with `app.teras_gap_example_stamp` and
  `app.teras_gap_example_kept`, its policies and grants, is removed: no table stores words from anyone's chat.
- `teras_gap_occurrence` loses `record_id` (and its unique key and foreign key to `teras_outcome_record`) and `at`; it gains
  `seen_on date`, the Malaysian day, stamped by `app.teras_gap_occurrence_stamp`. Nothing an administrator reads names the
  turn, so a gap cannot be joined to a signal or to an outcome record a group administrator may read (0928).
- New `teras_gap_turn` (FORCE RLS; `REVOKE ALL`, then `GRANT SELECT, INSERT`; append-only; `app.teras_gap_turn_stamp`): the
  asker's private note that a turn was counted, keyed by tenant and record so a turn counts once, readable only by the
  login that wrote it. An occurrence is admitted only beside its writer's own note from the same transaction and company.
- Writers reviewed: `core/learning/signals.ts` `recordGapFromTurn` is the only writer of both tables.

The two tail-pinning tests that carry 2010's hash (`test/lifecycle-v9-populated-upgrade.test.ts`,
`test/board-nine-populated-upgrade.test.ts`) pin the new one. The handbook hardening branch edits 2009 in parallel; the
coordinator merges both pins.

## AI Centre block 2000–2019: AI v2 Phase 2 hardening, payroll loops — 4 November 2026 (unapplied source reservation)

Branch `claude/aiv2-p2h-loops-hardening` (cut from `claude/aiv2-phase2-integration` `3a5273a02`, whose journal ends idx810 /
`2010_teras_learning_loops` / when1793330001410). Two kinds of change, both on files no installation has applied:

- **Edited in place** (allowed while unapplied, coordinator note of 4 November 2026): `2005_teras_payroll_cycle_loops` (a
  threshold never above 5000 bp; a `reminders_enabled` setting column; a proposal approved only by a group administrator who
  disposed of none of its flags), `2006_payroll_audit_loop` (a capture deduplicated only against the latest capture of its
  source key, the unique `(source_key, content_hash)` index replaced by an ordinary latest-of-key index; findings record
  their subject logins and nobody disposes of a finding about themselves; control-setting bounds, a `preparer_closed_mode`
  setting and a group administrator for any loosening) and `2008_own_payroll_cut_off` (the caller's own company's per-type
  cut-off days, nothing more). Every writer of the changed tables was reviewed: `core/loops/payroll-loop-settings.ts`,
  `core/payroll-audit/append.ts`, `core/payroll-audit/controls.ts` and `core/payroll-audit/settings.ts` are the only ones.
- **New: `2011_payroll_loops_hardening`**, the next number of the block (idx 811, when 1793330001411 = 1793330000000 +
  (2011 − 600)), taken as the brief allowed: the payroll close circuit's prior cycle by run type (`CREATE OR REPLACE` of
  `app.payroll_close_circuit_inputs` and `app.payroll_close_source_people`, owner and grants unchanged), the standing
  acknowledgements (`payroll_check_acknowledgement`) and their learned-rule decisions (`payroll_check_rule_decision`), and the
  Pre-salary loop's cut-off reminder ledger (`teras_cut_off_reminder`, whose insert appends the reminder event through a
  SECURITY DEFINER trigger), and (coordinator review, 4 November 2026) a new joiner's own answer to "Did you work for another
  employer earlier this year?" (`payroll_tp3_previous_employer_answer`, append-only, the person and HR only, never pay
  data). FORCE row-level security and exact grants on all four tables.

A fresh fetch at the start of this work showed no other claim on 2011 or on a `when` at or above 1793330001411; the
coordinator re-checks before merging (the parallel `claude/aiv2-p2h-handbook-hardening` branch edits 2009 in place only).

| Number | idx | when | Tag | SQL SHA256 |
| --- | ---: | ---: | --- | --- |
|2005|805|1793330001405|2005_teras_payroll_cycle_loops|d211dd97ebdeb673998d29a2a9b3b8d8597c39a5646259ac0c855d46eca49fbc|
|2006|806|1793330001406|2006_payroll_audit_loop|05bc9e35367093ae4c6aec877a7ca7ec171387cb84b28940e0db0e190fcf7723|
|2008|808|1793330001408|2008_own_payroll_cut_off|c068fa72631c648453117fdf73cc81e6ffbbb4cc94d55d82397e40ac4e4291f8|
|2011|811|1793330001411|2011_payroll_loops_hardening|d42cceaf96f728c8682b73c40c33b5d3066de40f1d5484100dff3686c811d909|

The four tail-pinning upgrade tests and `test/lifecycle-v9-populated-upgrade.test.ts` pin these hashes and the 2011
position; `test/board-nine-populated-upgrade.test.ts` applies 2004–2011 on a populated database.

Development source only: no installation priority, no deployment. At installation the numbers and `when` values are
re-checked against staging's applied watermark and re-frozen above it if it has reached them.

Phase 2 hardening, 4 November 2026 (`claude/aiv2-p2h-handbook-hardening`, still unapplied, so edited in place): 2009's
statements changed, not only its comments. It adds `teras_policy_contribution` and `teras_policy_text_only` (FORCE RLS,
SELECT and INSERT only, append-only triggers), the contribution-recording triggers, and guard changes: the second approver
of a settings change contributed nothing to it, `changes_settings` is derived from the confirmed values when a version is
sent, and a rejected value's setting must be confirmed or marked text only. Its SHA256 in the Phase 2 integration table
above (the idx809 row), the `lifecycle-v9` journal pin and the `board-nine` applied-ledger pin are the new file's. Same number, idx and `when`.

## AI Centre block 2000–2019: AI v2 Phase 2 final integration — 4 November 2026 (unapplied source reservation)

Branch `claude/aiv2-phase2-integration` (from `3a5273a02`) merges, in order and `--no-ff`, `claude/aiv2-phase1-release`
`d895f80b9` (Phase 1's review fixes: 2001, 2002 and 2003 amended), `claude/aiv2-p2h-tools-privacy` `07c395db3` (2010
edited), `claude/aiv2-p2h-loops-hardening` `8af205b3d` (2005, 2006 and 2008 edited; new 2011) and
`claude/aiv2-p2h-handbook-hardening` `7046bf928` (2009 edited). None of these files has been applied anywhere.

One more in-place edit, of the never-applied 2010 (integration fix, small groups): a gap occurrence keeps a role band,
a locale and a day, which can single a person out in a small company. `teras_gap_turn` (the asker's own private note)
gains `intent_key`, the occurrence's insert policy requires the note's intent to match, and the new SECURITY DEFINER
`app.teras_gap_detailed_intents(uuid[],date,date)` counts distinct askers over the notes (an owner-only policy,
`teras_gap_turn_definer_count_read`, admits it under a restricted NOBYPASSRLS owner, as 2003's lookups do) and returns
only the intent keys at least five distinct logins asked, in companies the caller administers: never a count of askers
and never a login. Writers reviewed: `core/learning/signals.ts` `recordGapFromTurn` remains the only writer of both gap
tables. Same number, idx and `when`.

A fresh fetch and scan on 4 November 2026 of every origin ref's `db/migrations` (1238 distinct commits) found file claims
at or above 1500 only in `1500`–`1502` (`claude/wonderful-mccarthy-2fb38f`) and this block; 2011 only on the loops
hardening branch and its CI branches; nothing at 2012 or above, and no `when` at or above 1793330001412.

The journal ends with the block, ascending: idx800–811, `when` 1793330001400–1793330001411, all above main's applied
1793330000353. Final identities:

| idx | when | Tag | SQL SHA256 |
| ---: | ---: | --- | --- |
|800|1793330001400|2000_teras_chats|8cd50320de942af9aa59e515c5e39e78f6027325da86264dd8e772bff1c802b7|
|801|1793330001401|2001_private_cases|bcfb193a8f6e59c7fec485291bf94cf460f89f44d5abc5bb9ef80cdb6f802acc|
|802|1793330001402|2002_teras_loops|9614f0d8aa6855d24fe0b7ee1e75c46f80f89e19ec43161825e4bf357eefb908|
|803|1793330001403|2003_letter_requests|86648ce2dc7af62b92091a5ec195877c68a511f6272dd9681781cedf85900041|
|804|1793330001404|2004_teras_loop_autonomy|b6bdeac1995dad6df759ce9a537c98e9a3666bf01aef716a7f6cac9a9134b132|
|805|1793330001405|2005_teras_payroll_cycle_loops|d211dd97ebdeb673998d29a2a9b3b8d8597c39a5646259ac0c855d46eca49fbc|
|806|1793330001406|2006_payroll_audit_loop|05bc9e35367093ae4c6aec877a7ca7ec171387cb84b28940e0db0e190fcf7723|
|807|1793330001407|2007_teras_capacity_baseline|8b2bb6e38d76c7bf6643e45c62c11ed89e71d954615438d527adf1b4593f22ad|
|808|1793330001408|2008_own_payroll_cut_off|c068fa72631c648453117fdf73cc81e6ffbbb4cc94d55d82397e40ac4e4291f8|
|809|1793330001409|2009_teras_living_handbook|2ffa6731bc3e8cfbc0586875ba9c33d0db2c67104376dc99e35ba181214ccae0|
|810|1793330001410|2010_teras_learning_loops|2cabdaa5975db8ef1d91f6027bb38b4b7ca1f7ce3c17561b9961926f2e02c201|
|811|1793330001411|2011_payroll_loops_hardening|d42cceaf96f728c8682b73c40c33b5d3066de40f1d5484100dff3686c811d909|

`test/lifecycle-v9-populated-upgrade.test.ts` pins these identities; `test/board-nine-populated-upgrade.test.ts` applies
staging's 656-entry ledger, then 2000–2003, then 2004–2011 on a populated database and logs the applied ledger
(`[populated-upgrade-ledger]`). This table supersedes the per-branch hash rows above for 2001–2003, 2005, 2006 and
2008–2010. Development source only: no installation priority, no deployment; at installation the numbers and `when`
values are re-checked against staging's applied watermark and re-frozen above it if it has reached them.

One more in-place edit, of the never-applied 2011 (design review, 4 November 2026): the close circuit's prior cycle is
the latest **closed** run of the same run type (`payroll_status` is exactly draft, processed and closed), in
`app.payroll_close_circuit_inputs`, in `app.payroll_close_source_people` (the prior and the "no newer prior" check) and in
`core/payroll-anomaly.ts`; and every payslip either SECURITY DEFINER function reads passes `app.payroll_history_effective`
(0602), so a payslip a payroll-history import superseded is no longer summed or listed. Both defects were already in
main's 0631 versions of these functions. No statement added or removed; owner and grants unchanged. The idx811 row's
SHA256 above, the `lifecycle-v9` journal pin and the `board-nine` applied-ledger pin are the new file's. Same number, idx
and `when`.

## Approved feedback candidate reservations — 4 November 2026

2107_probation_module_permission: idx1354, timestamp1793330001507, owned by codex/approved-ui-20261104. Checked main/alpha b6077019 and staging watermark1793330001502; discovered competing source claims through2105/1352/1505. Keep preceding journal bytes; gaps are intentional. Source reservation only, unapplied. Security2106, Rewards2108, Org Chart2109 and Personnel registry2110 are coordinated separately. Reconcile ledger/source divergence before release.

## Approved Personnel formula registry — 4 November 2026 (unapplied)

Coordinator reserved `2110_pay_formula_personnel_registry`, idx1357 / when1793330001510,
after sibling Rewards2108/1355/1508 and Organization2109/1356/1509. This source branch preserves
the complete b6077019c journal prefix through2011/811/1411. Registration metadata selects only
closed typed source keys: it cannot supply executable SQL, table names, columns or source code.
No production registration or migration has been applied. Reconcile all then-applied prefixes
and concurrent allocations before release admission.

## 2026-11-04 Probation organisation mapping source reservation

`2111_probation_personnel_mapping`, idx `1358`, when `1793330001511`, reserved by the root approved-item coordinator. No tenant mapping enabled, no live migration applied. This source creates a dormant owner-only reviewed mapping register; release and any per-tenant switch require reporter inventory review. Existing journal prefix remains unchanged.

## Approved Rewards entity picker — 4 November 2026 (unapplied)

Coordinator reserved `2108_rewards_entity_classification`, idx1355 / when1793330001508, above
the audited staging watermark1502 and sibling provisional claims through2105/idx1352/1505.
The Rewards branch preserves the complete main/alpha b6077019c journal prefix through2011/idx811/1411.
This additive Rewards-only designation stores explicitly reviewed company UUIDs and canonical alias
UUIDs; no name inference, backfill, company merge, saved-policy rewrite or production data action.
Recheck every then-applied prefix and competing claim at integration/release admission.

### Approved Org Chart roots (4 November2026)

Parent allocation reserves2109_org_chart_roots / idx1356 / when1793330001509 above discovered main/live claims. This adds explicit effective-dated roots and guards their reporting-line consistency; no roots are inferred or backfilled. Source allocation grants no deployment or live application authority. SQL SHA256: `244664d78a5d54017e7c28b063bc627cc0af7d9a524ba6fc2d710d70d845dfdd`.

## 2026-11-04 approved Security Center reservation

`2106_account_management_subject`, journal idx `1353`, when `1793330001506`, reserved by root delivery coordinator after read-only ref/live-ledger audit. Canonical prefix is unchanged. Recent source tail2105/idx1352/when1793330001505 and staging max1793330001502 precede this claim. No migration deployed. Live-ahead reconciliation remains a release prerequisite.

## Approved Personnel organisation tagging and filters — 4 November 2026 (unapplied)

Coordinator `codex/approved-ui-20261104` reserves `2126_company_organisation_tagging`, idx1373 /
when1793330001526, for the shared explicit dated mapping, independent structure/re-tag review and
published classification owner; and `2127_personnel_filter_search`, idx1374 / when1793330001527,
for the authorised Personnel projection and private sensitive-search state. The implementation worktrees
are `codex/approved-organisation-owner-20261104`, `codex/approved-organisation-writers-20261104` and
`codex/approved-personnel-filters-20261104`.

A fresh read-only audit covered 4,256 local/remote heads, 429 distinct journals and every registered
worktree, including uncommitted migration filenames. Competing source claims end at2125/idx1372/
when1793330001525. Main/alpha and the independently observed healthy staging source are
74db3bb7621c33de256372162a1961ee320baf6e; its canonical journal ends at2102/idx1349/when1793330001502.
The candidate already preserves this complete prefix and reserves2106–2111. Gaps remain intentional;
no competing unapplied branch is silently included. Recheck the actual ordered installation ledger,
canonical refs and competing reservations at release admission. These reservations apply no live data
or schema and do not execute the separately reviewed employee re-tag operation.

The same coordinator additionally reserves `2128_organisation_account_admission`, idx1375 /
when1793330001528, for native account-availability reproof of the reviewed organisation operation.
A refreshed 4,264-ref / 429-journal plus registered-worktree audit found no competing claim at2128
or higher (2126/2127 are this coordinated source). This introduces no plaintext credential or
employee re-tag. Its purpose-derived verifier requires explicit private technical provisioning;
the server authentication master key is neither moved nor rotated. Installation ledger remains
independently verified at671rows / max1793330001502. Revalidate all identities at release admission.

Final index reconciliation for this still-unapplied source: a later concurrent source claim
`2129_personnel_native_paging` uses idx1373 / when1793330001529. The approved Personnel coordinator
therefore reserves idx1380–1383 for2126,2127,2128 and new2130_approved_company_retention respectively,
with timestamps1793330001526,1527,1528 and1530. These supersede the earlier provisional1373–1375
indices above; no applied row changes. 2129 is not silently included. The2130 helper declares retention
for the new company/Business Unit references and keeps deletion/status authority on the reviewed
current parent. Refresh the actual installation prefix/watermark again before application; lower
unapplied timestamps must be reallocated if a competing release reaches staging first.

Focused-development repair checkpoint5ea39a20d changes only still-unapplied2126/2127 bytes. Reserved indices/timestamps remain1380/1526 and1381/1527. Source SQL SHA256s: 2126_company_organisation_tagging `180d9ae5e937ecd6dc1f92505097f7c6bc72a7f20756660229586948624b794e`, 2127_personnel_filter_search `ea5f6a7ae8b84116e143ffa0849712f78f4f93dae18548a1239e5cac6bbafa2b`. No installation ledger byte is rewritten; release preflight must verify the actual then-applied prefix.

The still-unapplied2127 grant correction explicitly revokes bootstrap default table privileges before the declared column-specific SELECT/INSERT/DELETE grants. Its final SQL SHA256 is `ce56780cd696e805c4a217316b9d36bc411cfa0f8a5015c53a46e7ff9b606283`; allocation1381/1793330001527 is unchanged. No applied migration is edited. Native denial checks cover matches reads, membership updates and expiry extension.

## Personnel projection availability repair

Staging was verified at b84f6e269 with a 681-row ledger ending at 1793330001530. Reserve `2210_personnel_projection_reuse` at index 1410 and timestamp 1793330001610, above the previously surveyed claims. SQL SHA-256 is `84665a381ed31061437c601197d9a9f8da5f8a5573abef5c09c0603b4546d613`. The existing entries and SQL are preserved. Other pending branches must reconcile their reservations against the actual ledger before installation. The unrelated payroll learning relocation remains a draft.

## AI Centre block 2000–2019: payroll history learning, P1 — 4 November 2026 (unapplied source reservation)

Branch `claude/payroll-history-learning` (from main `b6077019c`, the AI v2 release, whose journal has 668 entries ending idx811
/ `2011_payroll_loops_hardening` / when1793330001411) appends **`2012_payroll_learned_baseline`**, the next number of the block:
idx 812, when 1793330001412 = 1793330000000 + (2012 − 600). The 2000–2011 files are left byte for byte as main has them.

A fresh fetch at the start of this work covered every origin ref (2017 refs; `git log --all` over `db/migrations/2012*`,
`2013*` and `2014*` found nothing) and the migration folders of every registered worktree, including uncommitted files:
nothing claims a file from 2012 to 2019 or a `when` at or above 1793330001412.

| Number | idx | when | Tag | SQL SHA256 |
| --- | ---: | ---: | --- | --- |
|2012|812|1793330001412|2012_payroll_learned_baseline|54865eb46777c2cd68d0f9fbdd8894594262c8047675608c2348f1c28599bdba|

Three new tables, FORCE row-level security and exact grants (SELECT and INSERT only, everything else revoked) on each:
`payroll_learning_mode` (the company's learning mode, off by default, append-only and versioned; classify only through an
approved proposal), `payroll_learned_baseline` (per employment, basis, as-of month and version, integer-sen statistics from
closed runs only; payroll administrators of the company read, never the agent principal or the person; append-only; cascades
with the employment; deleted only by person erasure, `app.payroll_learned_baseline_redact`, and the leaver retention purge,
`app.payroll_learned_baseline_purge`, 3 months after the final pay closed) and `payroll_learning_run` (counts only; the agent
principal writes). Writers reviewed: the tables are new; `core/payroll-learning/mode.ts` and `core/payroll-learning/recompute.ts`
are their only writers, `core/pdpa.ts` and `core/payroll-learning/recompute.ts` the only callers of the deleting functions.
`test/lifecycle-v9-populated-upgrade.test.ts` pins the identity; `test/board-nine-populated-upgrade.test.ts` and
`test/payroll-tax-basis-upgrade.test.ts` apply it on a populated database.

Development source only: no installation priority, no deployment. At installation the number and `when` value are re-checked
against staging's applied watermark and re-frozen above it if it has reached them.

2012 edited in place before any application (coordinator review, 4 November 2026); same number, idx 812 and `when`
1793330001412, and the table above carries the new SHA256 (was `f16e72833390f08b84c7bf427c0303068c1c3e8076a10eb7a27b9142f4622e64`):
the learning mode's insert policy admits evidence only from a group administrator (off from any payroll administrator of
the company), and the baseline insert policy refuses while the tenant's stop switch (`teras_mandate_control.stopped`) is on.
Writers reviewed: unchanged (`core/payroll-learning/mode.ts`, `core/payroll-learning/recompute.ts`). The two populated-upgrade
pins carry the new hash.

Superseded on 4 November 2026, before any application: renumbered to `2013_payroll_learned_baseline` / idx1350 /
when1793330001503 (see the next entry). This identity is not an alternative installation path.

## AI Centre block 2000–2019: payroll history learning renumbered after PR #218 — 4 November 2026 (unapplied source reservation)

Branch `claude/aiv2-centre-restructure` merges `claude/payroll-history-learning` `7a6772d79` and then main
`dc1c70debfce0314aac909202369584e3528c04c` (PR #218, which staging runs): main's journal has 671 entries ending
`2102_company_tenant_fk_validate` / idx1349 / when1793330001502, after 2100–2102 at idx1347–1349 / when1793330001500–…502.
Left as 2012 / when1793330001412, the learning migration would sit below 2100–2102's `when` values in an installation that
applied them first, and the ordinary migrator would silently skip it. The AI v2 coordinator assigns it **2013**, idx **1350**
(the next after main's highest), when **1793330001503** (above main's 1793330001502), a number of the block this record
reserved for the AI Centre.

Only the header comment changed (the new number and the old one); the SQL statements are byte for byte the edited 2012's, so
the SHA256 is new. Code comments that cite "migration 2012" (`core/payroll-learning/*`, `core/company-refs.ts`, `core/pdpa.ts`,
`core/loops/tick.ts`, `core/payroll-audit/capture.ts`, `db/payroll-learning-schema.ts`, `app/control-tower/loops/payroll-cycle/*`,
`scripts/review-sweep.ts`) mean this file; they are left unchanged so that no provider-closure file changes for a number.
The three tables carry only the composite `(company_id, tenant_id) -> company(id, tenant_id)` key (no single-column company
key), the shape ADR-0174's catalogue guard (`test/tenant-company-fk.test.ts`) accepts.

| Was | idx | when | Tag | SQL SHA256 |
| --- | ---: | ---: | --- | --- |
|2012 / 812 / 1793330001412|1350|1793330001503|2013_payroll_learned_baseline|bd490fda5f21c713262ecc6c8a29e8ed5dc88e0c963e201be7745bdc5a351da3|

**Competing claim, to reconcile before either integrates with the other.** A fresh fetch and scan of every origin ref (2142
refs) on 4 November 2026 found, besides this block and main's 2100–2102, file claims 2103–2110 on `codex/performance-*`,
`codex/approved-*` and related branches, and `2103_system_performance_read_guards` claims the **same idx 1350 and `when`
1793330001503** (`codex/performance-ai-centre-*-20261104`, provisional, recorded on that branch as claiming no installation
priority over main's later AI migrations); 2104–2110 take idx1351–1357 and when1793330001504–…510. Identical `when` values
cannot both stand in one journal. The coordinator's assignment is kept here and the overlap is reported. No other claim on a
file 2012–2019.

`test/lifecycle-v9-populated-upgrade.test.ts` pins the identity; `test/board-nine-populated-upgrade.test.ts`,
`test/ai-dev-populated-upgrade.test.ts`, `test/bank-import-point-read-upgrade.test.ts` and
`test/payroll-tax-basis-upgrade.test.ts` pin the journal tail; `test/payroll-learning-math.test.ts` pins it as the last entry.
Development source only: no installation priority, no deployment. At installation the number and `when` value are re-checked
against staging's applied watermark and re-frozen above it if it has reached them.


## Combined EPF and approved feedback staging candidate

The installed staging baseline `1aeed6fbcb7d2d73c390a6abb014d7d62151252b` has an
authenticated ordered ledger of 682 entries ending at `2210_personnel_projection_reuse`
(idx 1410, timestamp 1793330001610). Keep that prefix and its SQL bytes intact.
The unapplied learning and approved expansion SQL files retain their names and bytes.
Reassign their journal positions above that watermark: `2013_payroll_learned_baseline`
at idx 1411 / 1793330001611, then `2200`–`2209` at idx 1412–1421 /
1793330001612–1793330001621 in dependency order. Verify the installed ledger again at
admission. Production requires a separate exact-ledger check and release decision.

The release gate found additional company retention references from the approved expansion.
Append `2211_company_retention_approved_expansion` at idx 1422 / timestamp 1793330001622.
SHA256 `5e336a948b9490d9355eba65d6f341618334a031c7bdc66562ed9139b7c5f0c4`. The migration adds scoped retention checks and validated tenant keys for the new owners.
It preserves earlier SQL and the original staging ledger.

## Performance authorization navigation plans — 4 November 2026 (uninstalled candidate)

`codex/performance-authorization-navigation-20261104` reserves
`2105_authorization_navigation_plans`, idx1352 / when1793330001505.
The fresh scan covered2240 heads,416 committed journals and194 readable worktrees,
with competing bounds through2104 / idx1351 / when1793330001504. One foreign malformed
worktree journal was preserved and its literal bounds included. Read-only staging
inspection found668 applied rows through1793330001411 on b6077019c; the canonical
historical identities match every ordered row. This appends above all observed bounds;
no applied SQL is rewritten. Recheck current claims and target ledger at integration.
No installation or deployment is authorized.

## AI control navigation candidates — 4 November 2026 (uninstalled candidate)

`codex/performance-ai-control-navigation-20261104` reserves `2124_ai_control_navigation_candidates`,
idx1371 / when1793330001524 / SQL SHA256 `ed8666bfc29767ce266c362f07046dcd6b5b65b8434738bb9257daf5e328292c`.
A fresh fetch and source scan covered2291 distinct heads,427 committed journals,579
committed migration trees and208 readable worktrees. The highest observed reservation
was2123 / idx1370 / when1793330001523, including uncommitted SQL filenames and literal
bounds from one foreign malformed worktree journal, which was preserved. Read-only
staging inspection found671 applied rows through1793330001502 on dc1c70deb, build
I-W31qYlpals6qfOyV0p1. All671 canonical ordered identities matched. No applied SQL changes.

The original private control function keeps its exclusive transaction lock, native
final visibility checks, switch owner, signatures, configuration and existing ACL.
Native reversible experiment41832085030 passed11 live scope-change controls and
150-reader original/candidate/restored matrices over500 principals. This is component
evidence only; installed migration, quota/concurrency and combined browser/load checks
remain required. Recheck competing claims and the live watermark before installation.
Complete BOARD roles remains excluded. No deployment or provider approval is authorized.

## Bounded native approval-subject projection — 4 November 2026 (uninstalled candidate)

`codex/performance-claims-native-batch-20261104` reserves `2125_approval_subject_batch`,
idx1372 / when1793330001525 / SQL SHA256 `46573298e6faa5545dccf3c7ac5fda930ac48860636630dc4d3bd14e546a5461`.
A fresh fetch and scan covered2300 distinct heads,428 committed journals,
580 committed migration trees and211 readable worktrees, through
2124 / idx1371 / when1793330001524. The foreign malformed journal and its literal
bounds were preserved and included. Read-only staging inspection again matched all671
ordered canonical applied identities through1793330001502 on dc1c70deb, build
I-W31qYlpals6qfOyV0p1. All previously applied SQL bytes remain unchanged.

Reversible native comparison41837291100 preserved every scalar subject field and
audience over500 fictional principals, with delegation module/expiry controls,
reporting/grant/archive revocation, foreign/unknown/duplicate IDs, ended own employment,
the1000-subject bound and application-only EXECUTE. Five501-subject reads took
1339.95ms original-warm and114.67ms candidate-warm. Component evidence only.

The new reader groups actual native administrator checks by company and retains the
unchanged scalar purpose reader for all non-admin candidates. Claim RLS, native self
exclusion, company/org filters and read/write decision owners remain authoritative.
Installed migration, populated upgrades, native scope, browser and both500-user checks
remain required. Recheck claims/watermark before installation. Complete BOARD roles
remains excluded; no deployment or human provider approval is authorized.
## Open onboarding Personnel projection — 7 November 2026 (unapplied)

Branch `codex/board-approved-20261107` reserves `2600_onboarding_current_personnel`,
idx 1900 / when 1793330002200. A read-only scan of 3010 local/remote ref heads
(474 distinct journal blobs) found the previous highest timestamp 1793330002130
at `2510_capability_statement_plan_reuse`. All 342 readable registered worktree
journals were also checked; none had a higher competing claim. The original
alpha journal prefix and SQL bytes are preserved. This is an unapplied source
reservation: recheck freshly fetched integration journals, peer WIP and the exact
installed ordered ledger before integration or release admission.


## Combined correctness and performance release after PR 229 — 7 November 2026

The owner recombined Phases 1 and 2; the isolated Phase 1-only staging ticket was cancelled.
Fresh main/alpha both identify `2b90f2e45ecafd732e9e772d8edc243ee98b09bc`, whose 704-entry
journal appends `2600_onboarding_current_personnel` at idx1900 / when1793330002200.
The previous architecture candidate's 32 unapplied entries included timestamps below that
watermark. Installing them after PR 229 without reallocation would silently skip them.

A fresh all-ref/WIP scan found 3,023 distinct local/remote heads, 673 committed migration
trees, 479 committed journals and 353 readable registered working trees. Maximum claims
were tag2902 / idx2202 / timestamp1793330002502. The foreign malformed journal was preserved;
literal bounds were included. This merge's temporary conflict journal was also reported
and its literal bounds included before constructing the final valid journal.

Keep the entire 704-entry upstream prefix and every SQL file from both histories byte-for-byte.
Append the same 32 architecture SQL files in their existing dependency order with these
unapplied identities, all above the new watermark and competing claims. Historical test
reports retain their actual earlier identities; they are not relabelled after this change.

| Tag | Prior idx / timestamp | Re-frozen idx / timestamp |
| --- | --- | --- |
| `2103_system_performance_read_guards` | 1800 / 1793330002100 | 2203 / 1793330002503 |
| `2104_contract_navigation_role_guards` | 1801 / 1793330002101 | 2204 / 1793330002504 |
| `2105_authorization_navigation_plans` | 1802 / 1793330002102 | 2205 / 1793330002505 |
| `2124_ai_control_navigation_candidates` | 1803 / 1793330002103 | 2206 / 1793330002506 |
| `2125_approval_subject_batch` | 1804 / 1793330002104 | 2207 / 1793330002507 |
| `2129_personnel_native_paging` | 1805 / 1793330002105 | 2208 / 1793330002508 |
| `2131_ai_read_only_metadata_locks` | 1806 / 1793330002106 | 2209 / 1793330002509 |
| `2132_ai_metadata_claim_preview_index` | 1807 / 1793330002107 | 2210 / 1793330002510 |
| `2133_ai_action_read_only_lock` | 1808 / 1793330002108 | 2211 / 1793330002511 |
| `2134_claim_visibility_set_membership` | 1809 / 1793330002109 | 2212 / 1793330002512 |
| `2135_profile_presentation_read_lock` | 1810 / 1793330002110 | 2213 / 1793330002513 |
| `2136_grant_admin_role_precheck` | 1811 / 1793330002111 | 2214 / 1793330002514 |
| `2137_home_peer_cohort_batch` | 1812 / 1793330002112 | 2215 / 1793330002515 |
| `2138_ai_pause_company_discovery` | 1813 / 1793330002113 | 2216 / 1793330002516 |
| `2139_workforce_bounded_read_plan` | 1814 / 1793330002114 | 2217 / 1793330002517 |
| `2252_probation_navigation_capability_probe` | 1815 / 1793330002115 | 2218 / 1793330002518 |
| `2141_approval_nonadmin_visibility_batch` | 1816 / 1793330002116 | 2219 / 1793330002519 |
| `2212_payroll_audit_claim_lookup_indexes` | 1817 / 1793330002117 | 2220 / 1793330002520 |
| `2301_attendance_workflow_submission_shared_lock` | 1818 / 1793330002118 | 2221 / 1793330002521 |
| `2302_company_ancestry_early_exit` | 1819 / 1793330002119 | 2222 / 1793330002522 |
| `2303_admin_grant_direct_scan` | 1820 / 1793330002120 | 2223 / 1793330002523 |
| `2304_payroll_grant_direct_scan` | 1821 / 1793330002121 | 2224 / 1793330002524 |
| `2403_personnel_bounded_overview` | 1822 / 1793330002122 | 2225 / 1793330002525 |
| `2503_attendance_pending_visible_headers` | 1823 / 1793330002123 | 2226 / 1793330002526 |
| `2504_notification_event_processing` | 1824 / 1793330002124 | 2227 / 1793330002527 |
| `2505_workforce_picker_facts` | 1825 / 1793330002125 | 2228 / 1793330002528 |
| `2506_notification_receipt_retention` | 1826 / 1793330002126 | 2229 / 1793330002529 |
| `2507_attendance_header_column_grants` | 1827 / 1793330002127 | 2230 / 1793330002530 |
| `2508_notification_receipt_grants` | 1828 / 1793330002128 | 2231 / 1793330002531 |
| `2509_principal_statement_plan_reuse` | 1829 / 1793330002129 | 2232 / 1793330002532 |
| `2510_capability_statement_plan_reuse` | 1830 / 1793330002130 | 2233 / 1793330002533 |
| `2701_personnel_typed_overview_filter_fields` | 2001 / 1793330002301 | 2234 / 1793330002534 |

The independent performance migration identity fixture is updated to these exact tuples.
Its previous missing pin for typed Personnel filters2701 is now explicit, retaining its
already verified SHA256 `87b1b0a0dd532eda1211dddcd5af2a8b14013a66615527cffa3c1be449d0daf8`.
No applied SQL or existing main/alpha journal tuple changed. Recheck the actual installed
ordered ledger, newest refs and competing claims before admission. This source merge is
not a test PASS or deployment; production remains on hold.


## Combined scoped notification receipt authority — 7 November 2026

Freshly fetched all-ref/WIP scan: 3,025 heads, 675 committed migration trees, 481
committed journals and 354 readable worktrees. Maximum prior tag2902 / idx2234 /
when1793330002534; the unrelated malformed WIP journal remains untouched and its
literal bounds are included. Reserve `2903_notification_receipt_cycle_authority`
at idx2235 / when1793330002535, SHA256 `82711cacac3c69fc217fb9038ccc6a6000dc41c746e3751d8584499698471e22`.

This appends the independently reviewed native event→recipient→run/cycle authority
correction found during isolated correctness review. It changes no historical SQL
or native notification content, action or recipient rule. Earlier receipt identity,
retention and least-privilege grants stay intact. Recheck the installed ledger and
all allocations at admission. No installation or production authority is claimed.

## Statement-local Employment membership — 7 November 2026 (uninstalled candidate)

Reserve `3001_employment_membership_initplan`, idx2301 / when1793330002601,
SQL SHA-256 `cd25b675ca404c364d4aef1f436f2e8a89ddeff8d4c63c355cd1fb28dc1507d0`.
Fresh origin fetch including tags and the all-ref/root-tree/captured-WIP scan covered
5,778 refs, 3,085 distinct root trees, 675 migration trees, 481 committed journals and
388 readable worktrees. Maximum prior claims were3000 /2300 /1793330002600.
The unrelated malformed foreign journal remains untouched; its literal bounds were
included. All737 predecessor journal entries and historical SQL bytes are preserved.

The append guards the complete native Employment policy predecessor and visibility
function identity before replacing exactly two positive membership terms. It retains
the scalar InitPlan around the same visibility function. No function, grant, WITH CHECK,
tenant/void/bank/partner authority or database setting changes. Actual appended-policy
authority, populated replay and representative performance qualification remain required;
the diagnostic alone is not deployment authority. Reconcile current reservations and the
actual ordered installed ledger/watermark before staging. Production remains on hold.


## Statement-local Assignment membership — 7 November 2026 (uninstalled candidate)

Reserve `3102_assignment_membership_initplan`, idx2402 / when1793330002702,
SQL SHA-256 `5cb2e363d5fb27d7de67c8317d1d0c59a5545d86dc835e0d4d1c4cfaa126c2d6`.
Fresh main/alpha identify109a046ef38f90514f1da458056aa09e015a47a4. The all-ref
and captured-WIP scan covered5826 refs,3112 distinct root trees,677 migration
trees,483 committed journals and406 readable worktrees. Previous maxima were
3101 /2401 /1793330002701. One malformed foreign journal remains untouched;
its literal claims are included. All738 predecessor tuples and SQL bytes remain
unchanged. Recheck current claims and the actual ordered installation ledger
before release admission.

The controlled50k experiment42383332942 compared both native authorities,
all eight full ports and actual plans on the same application backend. It changed
only this positive membership representation and restored exact original security
and settings. Initial warm reads measured6915ms to1270ms, department+unit13383ms
to3489ms, empty-unit24878ms to8898ms. All result/count/selection/facet and
authority checks passed. Residual40000/50000 lateral probes remain and require
a separate query/index correction; these are component measurements only.
The real append requires independent review, native populated replay, drift
refusal and integration qualification. It is not installed and grants no staging
or production authority. Production remains on hold.
## Four approved feedback items — 7 November 2026 (unapplied)

Branch codex/approved-four-20261107 reserves 3100_pay_formula_saved_availability at idx2400 / when1793330002700 and 3101_attendance_shared_workflow at idx2401 / when1793330002701. Fresh main/alpha are 4a5a9de8c. A scan of local/remote ref journals and readable registered worktree journals found highest competing timestamp1793330002601 (3001_employment_membership_initplan). Read-only staging reports704 applied entries through1793330002200. Preserve all existing SQL bytes and the canonical journal prefix; recheck the exact ordered installation ledger and peer reservations at integration/admission. Neither reservation grants installation priority or deployment authority.


## PR233 real-owner RLS forward repair — 8 November 2026 (unapplied)

PR233 reserves `3110_attendance_workflow_owner_rls`, idx `2410`, when
`1793330002710`. A fresh coordinated survey found no collision for this file,
index or timestamp. PR230's next reservations remain `3200`/`3201`, idx
`2500`/`2501`, when `1793330002800`/`1793330002801`.

Staging has already applied the exact `3100`/`3101` bytes from `d4536294f`;
all 706 ordered hashes and the original 704-entry prefix matched. Its live
workflow lookup exposed a forced-RLS error under the non-superuser migration
owner that superuser-owned test functions had hidden. This forward tail enables
row-security evaluation on five existing security-definer functions, preserving
their bodies, permission/tenant checks, policies, grants and original records.
The non-superuser owner regression and hosted requalification remain required.

Unapplied peer `3102`/`3103` drafts must reallocate above the actually installed
prefix when integrating; no lower timestamp may be silently skipped. This is a
source reservation, not evidence that the repair is applied or accepted.

## Approved payroll input methods — 9 November 2026 (unapplied)

Branch codex/open-feedback-20261108 reserves 3700_individual_transaction_calculation_method, idx 3000 / when 1793330003300. A read-only survey of 3,593 distinct ref heads, 500 distinct journals and 777 readable worktree journals found maximum tag 3602 / idx 2902 / when 1793330003202. Fresh main and alpha are 82859db9a; staging independently reports that same source/build, 709 applied rows and watermark 1793330002801. Preserve the canonical journal prefix and all applied SQL bytes. The new nullable column has no backfill: all existing rows keep legacy interpretation. Recheck peer reservations and the exact ordered installed ledger at release admission. This reservation grants no deployment authority.


## Payroll entry methods after coordinated six-item release — 9 November 2026 (unapplied reallocation)

The earlier `3700_individual_transaction_calculation_method` reservation above is superseded and was never installed. OPEN BOARD and OPEN BOARD 2 coordinated six-item-first release order under the owner's explicit coordination approval. Preserve that owner's seven pending 3700–3706 receipts at timestamps 1793330003300–3306, plus peer OPEN BOARD 3 reservations 3800/3801 at 1793330003400–3401.

A fresh full public-ref fetch followed by a read-only survey of 3,561 and 3,619 distinct repository heads, 504 unique committed journal blobs and 804 readable registered worktree journals found maximum tag3801 / idx3101 / when1793330003401. Two conflicted journals were scanned conservatively for both sides; 283 missing registered paths were recorded rather than treated as current source. Independently, the live ledger still matches all710 ordered receipts of installed4ae7953eb, watermark1793330003000. Actual survey details and ledger proof are retained privately.

This branch reserves **3900_individual_transaction_calculation_method**, **idx3200 / when1793330003500**. The four-line SQL payload is byte-identical to the prior unapplied file, SHA256 `f6f4a31109f66bc5c9038315e249829c2655b870db98a9cbb1ede9cfdab958d4`; only its path and owning journal/test pins move. The current710-entry applied prefix is unchanged. Recheck the actual accepted six-item source, newer peer claims and complete ordered live ledger before integration/admission. This is source allocation only; no migration or staging deployment has occurred.
## Six approved board items — 8 November 2026 (unapplied)

Branch codex/board-open-items-20261108 reserves 3300_pay_item_company_applicability
at idx2600 / when1793330002900. Fresh origin main/alpha remain 29d9edcbc.
A full origin fetch and read-only survey of 1043 distinct historical journal blobs
and 671 readable registered worktrees found highest competing file3211,
idx2545 and when1793330002845. Read-only staging had 706 applied migrations
through1793330002701. The canonical journal prefix and applied SQL bytes remain
unchanged. Refresh the exact ordered target ledger and peer reservations before
integration or release; this reservation grants no installation priority.

The same approved-item coordinator reserves 3301_rewards_unit_preparation at
idx2601 / when1793330002901, immediately after its owned 3300. Preparation
extends the existing governance history. Existing reviews retain explicitly
legacy visibility; no doer/checker history is manufactured. New annual review
creation requires the preparation release. No live migration has been applied.

The same coordinator reserves 3302_maybank_payment_arrangement at idx2602 /
when1793330002902. A fresh full fetch and survey of 1046 journals and 686
readable registered worktrees found no higher competing reservation than its
owned 3301/2601/1793330002901. This adds explicit Maybank arrangement metadata
and a separate, nullable payee banking-residency fact; no tax residency is copied.

## Online upgrade rework of the unapplied candidate set (10 November 2026)

Branch `claude/candidate-migrations-online-20261110` edits these never-applied files in place so the set can be
applied to a populated production database without holding locks across the single Drizzle transaction. Numbers,
indexes and `when` values are unchanged; only their bytes, so their hashes:

| Tag | Was SHA256 | Now SHA256 |
| --- | --- | --- |
| `2103_system_performance_read_guards` | 0f9ec0dfac05dfd46db765cdc868b0dfc14637e4c6266d229dea12f3691f8111 | fa2c3b276ee87843773d2f90c645d2af2ac9edeeab9c8ee7990da2f93fc9dcdc |
| `2124_ai_control_navigation_candidates` | ed8666bfc29767ce266c362f07046dcd6b5b65b8434738bb9257daf5e328292c | 1fec462ad6033c782152938e523195190f8603d64a09e8b1c89f1f3f2d0b83c7 |
| `2131_ai_read_only_metadata_locks` | 409262dd7b958eb8c2633556f9dba13ad637042efcb07b632a5bcea5c8131077 | 7fc2ba831335cb8cd1a4907eb6291f4508e7355dd1c02324392a8c6b70011268 |
| `2132_ai_metadata_claim_preview_index` | ea9d1a6ee283b0586a835d98ee4c5e75196615a5f51d22d643966fc519c97508 | b50f22b90580b0ec5fcce8fdc915094d7b119cd1df5547918779ce7aa8029bd7 |
| `2133_ai_action_read_only_lock` | d22cc6aa2e0995a4b7368127ac4d0a2d0c8f18e4bc44a5ca31480ab5d144ea8f | 92b37840b1465bd5be55bf31049db491de861f71d6b5e4a47e892afa1e8df167 |
| `2134_claim_visibility_set_membership` | a489a4293bc835003a0c6ee3f77f68d3847c618827949b54d541290563d3f2f6 | 3aac721aa0f291127c3718f4379007eec1240a6900182c84ecf7f82e24c004ca |
| `2138_ai_pause_company_discovery` | bc44d218c30fcaa1db8a2f92e661be228cc4638fdfeb4280be0cacef388e5574 | 074304d629b363cc1317fb1da1e06749ab4dd4102acbd1a0005b169b5ec835b7 |
| `2212_payroll_audit_claim_lookup_indexes` | ba7080ebfe158a3e2c339552de3a4c9c5adc2ae63dd5e32ec846671e647f37e2 | 4e9b9b975ba6c22ee0c8e89b0d5e6ea5303812358a1cdab1344d08531ba1a9ef |
| `2504_notification_event_processing` | a473a533cd967d7ad2ac971e24b5141af87d25967b84b3ca491e42fa9f1d81ce | 84ea1697e55e7df6dba1458912ab0e8a56330e2fd12c7c2a253b0f6af9e82e62 |
| `2506_notification_receipt_retention` | 764bd405d99e398e35f2282202f07daf9c5f732cdbd67d19b35862849bfc88cf | 9094888120376fbc21a9f56eca8b7dcc6bb2774bbc6bf380a24c488cb6ceaf8d |
| `2903_notification_receipt_cycle_authority` | 82711cacac3c69fc217fb9038ccc6a6000dc41c746e3751d8584499698471e22 | d6aae2dcc297c146afb6584701159cc09a0f65592dd4e779a83cd7782a1279ff |
| `3001_employment_membership_initplan` | cd25b675ca404c364d4aef1f436f2e8a89ddeff8d4c63c355cd1fb28dc1507d0 | 9a7a4d8019b34041b4a7eb7c09fb44932c3e93d22a5b55000e2247da9dd8d8c7 |
| `3102_assignment_membership_initplan` | 5cb2e363d5fb27d7de67c8317d1d0c59a5545d86dc835e0d4d1c4cfaa126c2d6 | 21a7750a316cc8a0025e8d5c51e77cd06491ce8b1fea50d8414267e9c0cc6ab0 |
| `3500_ai_centre_architecture_compatibility` | 3286f17e76b8d997c46b22019df613b9eef1d1b82c85c125cdb57b80392884ca | c264d042ea39709e2bcc3b7f9b33b83715a30f05b98437e60b1c1910b1e3bbf3 |
| `4342_attendance_clock_policy_audit_scope` | 611b96c0f6d47709a1f77dcf62d84c952752150b8571de2839d39d7c6e8b109d | be818457c18cd823f0cae24c5d8eeb3e51923ed16a7451c76cb6fcb18da8fe2a |

- `2504` no longer locks `domain_event` or copies history inside the batch; it records the cursor cutover and
  `scripts/post-migrate-online.ts` writes historical receipts in small resumable transactions. `2506` is a no-op
  because `ON DELETE CASCADE` now ships on the original foreign key.
- `2103`, `2132`, `2212` and `2504` build hot-table indexes through `online_migration.index_or_defer`: inside the migration
  below 8 MB, otherwise `CREATE INDEX CONCURRENTLY` in the post-migration step (`online_migration.deferred_index`).
- Lock timeouts are scoped to the statements that need them (`2134`, `2504`, `3001`, `3102`, `4342`) and restored.
- `2124`, `2131`, `2133` and `2138` edit the inner AI control owners; the 3200 wrappers and the tenant stop check stay
  live at every prefix. `3500` re-asserts the same final bodies.
- `4342` keeps `SELECT(reason)` on `attendance_clock_policy_revision` for the previous application version. **Follow-up
  required:** the first release after this one, once no old build can run, must revoke that column grant.

## Home round trips — 10 November 2026 (unallocated draft)

Branch `claude/home-round-trips-20261110` journals `9850_reward_access_observation_due` at idx 3743 and when
1793330009850 as an UNALLOCATED DRAFT from the owner-provided 9850–9859 block, so the focused suite applies it. It adds
one read-only STABLE SECURITY DEFINER probe, `app.reward_access_observation_due(uuid)`, with EXECUTE for `ai_hr_app`
only; no table, index, grant on data or existing function changes. Final tag, idx and `when` must be assigned above the
freshly verified ledger at integration, and the approved upgrade tail pins (`test/helpers/approved-upgrade.ts`) updated
then. This entry carries no allocation or deployment authority.

## Individual transaction pricing marker — 11 November 2026 (unallocated draft)

Branch `claude/fb-792053e5-reprocess-formula-20261111` (board item 792053e5) journals
`9730_individual_txn_pricing_marker` at idx 9730 and when 1793330099730 as an UNALLOCATED DRAFT from the owner-provided
9730–9739 block. It adds three nullable columns to `payroll_individual_txn` (`pricing_source`, `pricing_ref`,
`priced_at`) and one CHECK tying them to `calculation_method`; no default, no backfill, no new table, grant or function.
The approved upgrade tail pin and its populated null-column proof (`test/helpers/approved-upgrade.ts`) carry the draft;
reassign the final tag, idx and `when` above the freshly verified ledger at integration. The marking of rows already on
open months is the separate report-first script `scripts/mark-individual-txn-pricing-792053e5.ts`, not part of the
migration. This entry carries no allocation or deployment authority.

## Contract and internship end dates — 11 November 2026 (unallocated draft)

Branch `claude/fb-2260a06b-contract-end-dates-20261111` journals `9750_contract_internship_end_dates` at idx 9750 and when
1793330099750 as an UNALLOCATED DRAFT from the coordinator-provided 9750–9759 block. It widens the
`movement_type_field_rule_field_check` vocabulary with `contractEndDate` and `internshipEndDate` and adds one read-only
STABLE SECURITY DEFINER probe, `app.contract_renewal_open(uuid)`, with EXECUTE for `ai_hr_app` only. No table, column,
grant on data or data change. ALLOCATED at the Irwin board integration on 12 November 2026 as `5111_contract_internship_end_dates`, idx 4511, when
1793330004811 (after `5110_individual_txn_pricing_marker`); SQL bytes unchanged. Renumbered the same day to
`5126_contract_internship_end_dates`, idx 4526, when 1793330004826 (see the release candidate 3 rebase at the top). This entry carries no deployment authority.
## Import log references — 11 November 2026, allocated 12 November 2026

Branch `claude/fb-8d02748a-import-log-refs-20261111` (board item 8d02748a) drafted `9740_import_log_actor_labels`
(idx 9740, when 1793330099740) from the coordinator's 9740–9749 block. At the Irwin board integration on 12 November
2026 it is allocated as `5112_import_log_actor_labels`, idx 4512, when 1793330004812, after `5110` (5111 is reserved for
another builder's branch); renumbered the same day to `5127_import_log_actor_labels`, idx 4527, when 1793330004827. SQL bytes are unchanged (SHA-256 `1f90bf32091400f2ec667a8538802248a90bb1336c869a8b8faad349b2530ce2`).
It adds one read-only STABLE SECURITY DEFINER function, `app.import_log_actor_facts(text, uuid[])`, with EXECUTE for
`ai_hr_app` only; no table, column, policy, grant on data or existing function changes. This entry carries no
deployment authority.

## Sweep net-swing thresholds — 13 November 2026, allocated 13 November 2026

Branch `claude/sweep-threshold-20261113` (base `origin/alpha` at `3a11d916e`) drafted `9760_sweep_swing_thresholds`
(idx 9760, when 1793330099760) from the coordinator-provided 9760–9769 block. Allocated 13 Nov 2026 as
`5160_sweep_swing_thresholds`, idx 4560, when 1793330004860, keeping the shared offset (tag 51NN, idx 45NN, when …48NN)
and sitting above the Irwin branches' 5140–5150 holds. 5161–5169 are reserved for the other two ainative follow-ons.
SQL bytes are unchanged from the draft (SHA-256 `5217e41181c030728ee879b45cc683c39bc9d7b9c7aed44c4c4abe88a230ee48`; the
file's own header still reads "DRAFT, UNALLOCATED", kept so the bytes do not move). It adds one read-only STABLE SECURITY
DEFINER function, `app.sweep_swing_thresholds(uuid[])`, with EXECUTE for `ai_hr_app` only: for the requested companies
(1–500) of the session's own tenant, and only to a system session (no login, no agent principal), the net-swing
threshold of each company's latest Salary payroll loop setting version, and nothing else. No table, column, policy,
grant on data, existing function or data change. The approved upgrade tail pin (`test/helpers/approved-upgrade.ts`)
and `test/tenant-company-fk-upgrade.test.ts` carry the allocated tag. Recheck peer claims and the installed ledger at
admission; this entry carries no deployment authority.

## Manager Today team minimum — 13 November 2026 (allocated 13 Nov 2026 as 5161)

Branch `claude/team-minimum-20261113` (base `origin/alpha` at `3a11d916e`, owner decision 12 November 2026, HANDOFF §5 item 4)
journals `9770_leave_team_minimum_present` at idx 9770 and when 1793330099770 as an UNALLOCATED DRAFT from the
coordinator-provided 9770–9779 block (9760–9769 belong to another builder's sweep-threshold draft). It adds one nullable
integer column to `company`, `leave_team_minimum_present`, and one CHECK (`company_leave_team_minimum_present_check`: NULL
or >= 0); no default, no backfill, no new table, policy, grant or function (`company` keeps its row security,
admin-for-company update policy and table-level app grant from 0324). SHA-256
`fa4c016e8aa6d259e8ec31bec4809c88b46f50dfd157d9ddaf251568623a4660`. The approved upgrade tail pin, its hash and the
populated null-column proof (`test/helpers/approved-upgrade.ts`, `test/tenant-company-fk-upgrade.test.ts`) carry the draft;
ALLOCATED by the coordinator on 13 November 2026 as `5161_leave_team_minimum_present`, idx 4561, when 1793330004861 (after the
sweep-threshold batch's 5160); SQL bytes unchanged (the header comment still records its draft number). This entry carries no
deployment authority.

## Probation and passport loop request acts — 13 November 2026 (allocated 13 Nov 2026 as 5162)

Branch `claude/probation-passport-acts-20261113` (base `origin/alpha` at `3a11d916e`, which journals
`5130_pay_formula_ai_draft_job` at idx 4530 / when 1793330004830) drafted `9780_teras_loop_request_acts` (idx 9780 / when 1793330099780, from the coordinator-provided 9780–9789 block);
it was allocated 13 Nov 2026 as `5162_teras_loop_request_acts`, idx 4562, when 1793330004862, with the SQL bytes unchanged. It widens exactly four
CHECKs from migration 2004 (`teras_loop_level_cap`, `teras_loop_level_change_cap`, `teras_loop_action_worker_id_check`,
`teras_loop_sample_review_worker_id_check`) to add `loop_probation_ending` and `loop_document_expiry`, so the owner's
11 November 2026 request-only acts can be promoted, recorded, undone and counted for demotion. No policy, trigger,
grant, function, column or row changes; existing rows already satisfy the wider checks. SQL SHA-256
`1b92edf3fe85d66954e50f5677bc1cf5122f8fe92faf22db636181c5ed8503f8`. The approved upgrade tail pin
(`test/helpers/approved-upgrade.ts`) and `test/tenant-company-fk-upgrade.test.ts` carry `5162`. Recheck peer claims and
the installed ledger at admission. This entry carries no deployment authority.


2026-11-18 — coordinator reservation for `codex/v9-document-routing-20261118`: tags 6656–6657, idx 10056–10057, when 1794998006656–1794998006657. Additive saved-document signing subject guard and narrow authorized action custodian; no historical document rewrite. Parent survey: staging 924 receipts, max 1794841006104 at f8c90ebc; production and committed peer survey must be refreshed before admission. No installation or deployment authority.

The same coordinator-owned block also allocates 6658 / idx 10058 / when 1794998006658 for shared returned-content custody, and 6659 / idx 10059 / when 1794998006659 for canonical V9 source-event dispatch. These are uninstalled candidate migrations; final hashes and ledger admission remain required.
- 18 November 2026 approved PCB history lane: 6660–6669 / idx10060–10069 / when1794998006660–6669 reserved by release coordinator. 6660 adds the noncash import vocabulary and additive imported-tax compatible-reader guard; no existing data rewrite. Final integration re-surveys all registered worktrees and installed journals.

- PCB lane6661 / idx10061 / when1794998006661: set-paged canonical historical subjects and recursion-safe read-only original payroll employer audience. Existing restrictive reader/effective-source guards and all write policies remain in force.

2026-11-18 — coordinator source reservation: `codex/pm-recovery-sql-20261118` owns 6688–6689 / idx 10088–10089 / when 1794998006688–1794998006689 for explicit Personnel completion recovery review/adoption and bulk-job kinds. One target per worker checkpoint; no email replay. Source reservation only; final ordered ledger/hash and installation authority remain with the coordinator.

2026-11-18 — approved imported-history maintenance 5b47be17 source reservation: CORE 6690–6709 / idx10090–10109 / when1794998006690–1794998006709; any separately leased UI/read support must coordinate before consuming a slot. Existing import record/snapshot/revision/event and staged bulk owners remain canonical. A fresh survey of 511 registered worktrees found no idx/when collision in 6690–6719; fetched main remains5f29160ef and alpha12098e9c5. The previously observed installation watermark is1794841006104; fresh installation and peer admission proofs remain required before release. This reservation authorises no live maintenance, installation or deployment.


## Board public page-guidance control kinds — 19 November 2026

Reserve `6960_board_public_guidance_function_kinds`, idx `10360`, when `1795028006960`,
SQL SHA-256 `c1b4926b4d1860e6a4a79019685c39ba0988af3a97f30dbdebf2365565c0972b`. The coordinator's fresh
read-only source survey covered 8,623 refs and 597 registered worktrees and found no
exact or inclusive reservation-range claim. Its maximum foreign pending timestamp
was `1795028006950`; the new reservation is above it. Private coordinator proof
SHA-256: `adb6cbbdc2dc4c02f714bf781b410d618543abb6a197d0339b804b25b1fe232f`.

This appends three literal public guidance read keys to the existing AI function
control catalogue. It adds no function, schema, policy, grant, native action or
business-data reader; stop and per-function controls remain canonical. All 1,119
prior journal entries and existing SQL bodies are preserved. The observed staging
baseline contains 1,069 ordered entries, maximum `1794988006501`; this
reservation is not installation or acceptance evidence. Recheck the actual target's
ordered ledger, watermarks and ownership at final admission. No live seed, registry
update, deployment or provider approval is authorised by this source reservation.

`12700_onehr_yearend_calibration_writes` is reserved provisionally at journal
timestamp `1795495012700` for the Year-End calibration stream, which holds
12700-12790. It adds seven nullable columns to the calibration adjustment table
and the functions that move, reset, lock, unlock and read remarks for one
calibration scope; the application login keeps read access only to the tables.
The number is renamed at the join if the shared list says so. It has not been run
against any database: this reservation is not installation or acceptance evidence.
No live seed, registry update, deployment or provider approval is authorised by
this source reservation.

`12710_onehr_yearend_dept_review` (journal timestamp `1795495012710`, inside the 12700-12790 hold): two nullable columns on the cycle participant table and one read function for the department review.

`12820_onehr_yearend_leader_reads` and `12830_onehr_yearend_calc_leader_release` (journal timestamps `1795495012820` and `1795495012830`): read policies for leaders on the Year-End tables, and one more column grant for the calculation login. After 12830 runs, the installation DBA runs `deploy/runner-control/yearend-calc-role.sql` again.

# Performance: access, Year-End calibration and release, 31 December 2026

Access settings and the seat directory, Year-End calibration, Talent Box and release steps, and the late pass reopen.

| Tag | Index | Timestamp | SQL SHA-256 |
|---|---|---|---|
| `12500_onehr_access_settings` | `15900` | `1795495012500` | `91447033cf200664d15468d5e0e9f3f90f0df47eb1944b0601e4871d6ba8677c` |
| `12510_onehr_my_access` | `15910` | `1795495012510` | `267d5e8a8829054484425c546da02d59e27c2a829a0e3509c83f32d92168f276` |
| `12520_onehr_seat_directory` | `15920` | `1795495012520` | `bd98a191dfc0a596ccc411f5ac139d649bd3c326de3f7dfdda74b43a7d08caa0` |
| `12700_onehr_yearend_calibration_writes` | `16100` | `1795495012700` | `0fb1746a4e995255c5cfa07208d1c64ddabcea2370f8f47f55f7779a083dbfdb` |
| `12710_onehr_yearend_dept_review` | `16110` | `1795495012710` | `e62110ff55bea2a60696971670b8bebd6e90a4c74fe325d139af2ca5b9e73a3d` |
| `12750_onehr_yearend_curve_pass` | `16150` | `1795495012750` | `1d8d203fa4945e3fb1847df27168769aa76d6ad0524edd195f867bd4886d5354` |
| `12760_onehr_yearend_pbt_achievement` | `16160` | `1795495012760` | `391f705362f66c621040dfef920bd6b95c30693c06babb316318c60240ea7b58` |
| `12770_onehr_yearend_cycle_module` | `16170` | `1795495012770` | `4418c9350f7b33c369e78c03a186ba3b5cce4611f669b7a0ac1bc3ef3a98cf26` |
| `12773_onehr_yearend_group_lock_people` | `16173` | `1795495012773` | `06cf4017d3e773dc22294831d21f1ac3796fe28a910d019ad9d33ade3074893f` |
| `12780_onehr_yearend_tbox_lock` | `16180` | `1795495012780` | `9dc61f15418d2ffb38e915aff760af965b0007ff92130164157ec0d9b39986ea` |
| `12785_onehr_yearend_tbox_step` | `16185` | `1795495012785` | `d8fae57dfb4a517bad3652ff1c73dfb12cdd5d2330d05967be6ff1cc797ba364` |
| `12790_onehr_yearend_unit_lock_group` | `16190` | `1795495012790` | `1a6184ae1f14e3c9539065ddb5a60ff4f6cf80867ae21f2578e54346fea615fb` |
| `12791_onehr_yearend_tbox_round2_writes` | `16191` | `1795495012791` | `5c1435340dd331fcaf243d3a78cd990439d8de621d5bf2f45ad5c8c94498266d` |
| `12800_onehr_yearend_final_band` | `16200` | `1795495012800` | `2576ea589911a378e16f58b0b4a0cfa1ea5d79431b379141f9780d16706eff84` |
| `12810_onehr_yearend_release_account` | `16210` | `1795495012810` | `befa9d95a305705306f6d4dc5cfaf9007f5594f0576b4b5135ba2a18e5c11f3b` |
| `12811_onehr_yearend_final_band_remark` | `16211` | `1795495012811` | `e96db02b09dc0856de1d108982c5d90299b486e76ea4be768e2df33492d03651` |
| `12820_onehr_yearend_leader_reads` | `16220` | `1795495012820` | `a8a6bbaa9731eeffc28489d6a0706714dc2c21b1f4f0bac4ba9359c216d631f4` |
| `12830_onehr_yearend_calc_leader_release` | `16230` | `1795495012830` | `ca0732cf3d677266616297d67e65a234c2d32ead52f4560fd0b78ca9943da9de` |
| `13200_onehr_late_pass_reopen` | `16600` | `1795495013200` | `8ec33cf77ce5ad2103c1512424bcc892ff4bb73f71bc2fb34dc10df30d67ad21` |

# Performance: unit KPIs, early year and split-year cycles, 31 December 2026

Setting remarks, Year-End Talent Box rounds, unit KPIs, the early year, reopening, rater forms, release facts, the notice bar and split-year cycles.

| Tag | Index | Timestamp | SQL SHA-256 |
|---|---|---|---|
| `13201_onehr_setting_remark` | `16601` | `1795495013201` | `62314e3c72ea905c3172f681e1a87bed69b7a352aed824678b8bfa16b013fd62` |
| `13202_onehr_yearend_tbox_round2_bg_reads` | `16602` | `1795495013202` | `c9ec3947d844036f6ea0f26d8c9bd031da904ff3be591a00fec78af822e36468` |
| `13203_onehr_yearend_bg_tbox_locked` | `16603` | `1795495013203` | `b75aa584c891edd6bd0b3da095d9f9ab95986499681cd395db399957b1cf89a2` |
| `13204_onehr_yearend_bg_tbox_lock` | `16604` | `1795495013204` | `fc29a3cb059e9e381bf8e1ed0926d1bd0bbed2b42de4f1409d02180f9c7bf5af` |
| `13205_onehr_bu_kpis` | `16605` | `1795495013205` | `17feb0c1d3417cf50048e332dc4d17a2f50e4635f3e092c26a48b5a8b87a4c8b` |
| `13206_onehr_bu_kpi_write` | `16606` | `1795495013206` | `a6b62d6d1f732da58fe14ea4b6aa7805244d622ba7fe52b86e068f4c05a2213c` |
| `13207_onehr_early_year` | `16607` | `1795495013207` | `c3c4ef54756a44ab01c5d5ee499d47f1fec44ba4091439e35d7a62521a8846a8` |
| `13208_onehr_early_year_release` | `16608` | `1795495013208` | `d6649053ffb586f02a6e8d85d9a071930469b6c899858546cd615b9c71f6c1e1` |
| `13210_onehr_late_pass_scope` | `16610` | `1795495013210` | `0be8d5eaae8a843abdb537735c6fba7969aeda153afd678f289391629aa05607` |
| `13220_onehr_team_reopen` | `16620` | `1795495013220` | `1102a76303c42718fe21ff979d80ec3dbf9781060cf199b601b69f6682bd54a6` |
| `13221_onehr_rater_forms` | `16621` | `1795495013221` | `463ef8bde50721f0d980b2a833a7c0a3370f81a75febcfad4572a61025da22ab` |
| `17100_onehr_release_facts` | `20500` | `1795495017100` | `91d99489dcbf5b52baa4a95a08a182f1706776ae8cb6345e42b49a63f62f375d` |
| `17200_onehr_notice_bar` | `20600` | `1795495017200` | `e1e6a72b1e436ff2ffb6e0ea829b65711dcaf9996c5df3a099cae78f2161c1ff` |
| `17400_onehr_split_year` | `20800` | `1795495017400` | `c9864e362dea2796b1f1044f99cf0d0215f33e8125c38f7165afc85d31d55d7f` |

# Performance: email, 360 and development plans, 31 December 2026

Email, 360 rating and report steps, the 2027 development plan and reminder openings.

| Tag | Index | Timestamp | SQL SHA-256 |
|---|---|---|---|
| `17401_onehr_email` | `20801` | `1795495017401` | `74372ea48aaf1b3ec16c3935014841c4314e64406c8517db90b78036ed21d9d4` |
| `17402_onehr_360_rater_load` | `20802` | `1795495017402` | `6c3942143cc91edaedbf119b276041a20ea90e2ef59516b4825addccc0111728` |
| `17403_onehr_360_open_cycle_limits` | `20803` | `1795495017403` | `a3a7048eb558ea090956bd7b51e68cab58adf5b63f6f43e0c4fb45bfd3923b1f` |
| `17404_onehr_360_rater_notes` | `20804` | `1795495017404` | `82b68f956d34ecbd26f9dd3d08f39ee5e809eec0165a53119620d2796014bfb8` |
| `17405_onehr_360_rater_rank` | `20805` | `1795495017405` | `46ae8a9b182141f49c591877e3d359d675576f3181a42bef17b4835bc596de21` |
| `17406_onehr_360_results_guard` | `20806` | `1795495017406` | `f64586062dd3374eb6245c9f818c98d502cf10c06cb0783c3d13a098af7aa250` |
| `17407_onehr_360_report_release_admin` | `20807` | `1795495017407` | `567dd122fd91b3c813b24723151bfb60044c68dd299b9ee7ff4f85022ddc1a1a` |
| `17408_onehr_360_release_anyway` | `20808` | `1795495017408` | `8fdf39c6476fd90332f489468ec82a1e05262febbe4caee125ee1c2058478bac` |
| `17409_onehr_idp27_plan` | `20809` | `1795495017409` | `1f74fac507784525b77cb250d3f409fd164c67daffd2908be40a711dbcb4e4c2` |
| `17410_onehr_idp27_checkin` | `20810` | `1795495017410` | `e64e06b2a9be525463f555733bf2c00808995a61e722d534e95e7340c21af4e7` |
| `17411_onehr_idp27_feedback` | `20811` | `1795495017411` | `89373879e6acc8a7053d4068a3d0b233cc1deb2151ce2cc6c7579818abe9f01e` |
| `17500_onehr_reminder_openings` | `20900` | `1795495017500` | `a37af55fe60e2a054993cfe187ebd19c81981b24142e5289761e5ea4aa804ead` |

# Performance: roles, imports and profile changes, 31 December 2026

Admin roles, user roles, leader switches, leavers, imports, profile changes, panel rules and the chair calculation.

| Tag | Index | Timestamp | SQL SHA-256 |
|---|---|---|---|
| `17501_onehr_admin_role_writes` | `20901` | `1795495017501` | `3f3e1a0bfc16d0b8afa51a8bcebfdfb2b45cc49fbc99234d88098fcb437dc143` |
| `17502_onehr_admin_role_holders` | `20902` | `1795495017502` | `8f8500a60c6a9188d5e26bccab708f86b5fe8410ebe73ff8895a6920cda5efbb` |
| `17503_onehr_admin_role_scope` | `20903` | `1795495017503` | `2b005f6a3e3f2386042f0624cc7c9213680eae334d65bd62937bf7070237df93` |
| `17504_onehr_user_roles` | `20904` | `1795495017504` | `6363dc09c371b6a48ea5414297a99fbade4343658280320df806d261ff0d3617` |
| `17505_onehr_person_user_role` | `20905` | `1795495017505` | `d556f39b5ce4f126866ac352317f8d61095a29a02f052f5aced25aa92b8e3306` |
| `17506_onehr_hod_any_group` | `20906` | `1795495017506` | `4cf33db3561a5fe341f87513a08ff90c047805e0bd768f5b9c03b867c9865336` |
| `17507_onehr_chair_box` | `20907` | `1795495017507` | `50744506cc0c3b8cd4981005223e95766eb789548efa34f22fa0c830ff573c58` |
| `17508_onehr_leader_switches` | `20908` | `1795495017508` | `c40b37b6c6362e10fdc27325725570391aa71818083492601cb3b99779d5ef3c` |
| `17509_onehr_leaver` | `20909` | `1795495017509` | `87715bfb1e77cd02076b4b719d96e5c5168366ab2989ccf4a72e897959662b2d` |
| `17510_onehr_import_run` | `20910` | `1795495017510` | `f0856c38f6044962a4e99b309b5e0010e304d18d85aa07412a12041c622e3cea` |
| `17511_onehr_pbt_achievement_import` | `20911` | `1795495017511` | `5ea3880946f8670f21498677ec89cf62ca90ed692a1963cff3b6ac29d3e064ee` |
| `17600_onehr_participation_floor_live` | `21000` | `1795495017600` | `6b7f8374106238a4ace70b7be51d0bd45476587dc237665b6d8dc33a3be529d8` |
| `17700_onehr_profile_change` | `21100` | `1795495017700` | `e18011c48672620c6ec2d75166276d7201c7d2f15226e0fed126d3d70ccc4d02` |
| `17750_onehr_profile_catch_up` | `21150` | `1795495017750` | `d647282dbda4e1d680b19a59690832a8c6e56dddafc9d771a7b7fa7bcbb9be52` |
| `17800_onehr_panel_rules` | `21200` | `1795495017800` | `10cce4e0a48e43561c409d892a3e9c9afe953199f694b0b751564a155fd8f9eb` |
| `17900_onehr_chair_calc` | `21300` | `1795495017900` | `4605c16aa2c06c902aa5c5a6fd0bbeb9e9621b85106295d7cf9594cbac6e346c` |

# Performance: calibration groups and admin notices, 31 December 2026

Calibration groups and joined units, leaver seats, held lines, development plan mail, admin notices and scope.

| Tag | Index | Timestamp | SQL SHA-256 |
|---|---|---|---|
| `17901_onehr_calibration_group_rules` | `21301` | `1795495017901` | `49c3d329d0d7a58012f542b66350c697313ba2659d24dd93cfad4e265426a73c` |
| `17902_onehr_calibration_unit_join` | `21302` | `1795495017902` | `2cc43ba287fa83593d014489602b2cf70c157abb7aedc6da990fb6dac174432d` |
| `17903_onehr_joined_unit_readers` | `21303` | `1795495017903` | `db9fcf41c7d8e4eeb92b8aee63419d08d127ac584b06709009a933c23d283ceb` |
| `17904_onehr_bu_groups` | `21304` | `1795495017904` | `aace278fb92c579327c8b33e009b17471dc7a81f248011af3acb38dc6369fb42` |
| `17905_onehr_joined_status_card` | `21305` | `1795495017905` | `cc0297a1d9433d23259e34da1ff8d6ded65a2a0ce446c9b5042503db8fb2ef4d` |
| `17906_onehr_bu_group_rules` | `21306` | `1795495017906` | `ae951cb3e9de56c7dfb78688bd626abdd1457bb2dc71d4468c1247177517c6c7` |
| `18150_onehr_leaver_seats` | `21550` | `1795495018150` | `4b215a4f8a7970bf122b230e1bd742cd089e0d1b03fcf96ea0c094aaeb086439` |
| `18151_onehr_ye_confirmed` | `21551` | `1795495018151` | `301a2bd23aa0ddf29f50bc56e1dee29be72afba8d7c93f1e341a59373121ae21` |
| `18152_onehr_held_line` | `21552` | `1795495018152` | `952adaee204552b556ee785b41dca06126e9cd2893087cea6f84d6cba0787a08` |
| `18500_onehr_record_made` | `21900` | `1795495018500` | `cf040e8d591ead1f97025e2beb8901a0e1718de08195cbd7f18d43169fc23e7f` |
| `18501_onehr_blank_panel_places` | `21901` | `1795495018501` | `ea2a2d9fe1fc70bb88f8e6abf8b0ba557da9365963ab5c3a81fc337fc03615c0` |
| `18600_onehr_idp27_mail` | `22000` | `1795495018600` | `d806232e62a8b5d4baf5933a6c7599f7f3b5a97a991d21ee7e9bc56831858598` |
| `18601_onehr_idp27_module_rule` | `22001` | `1795495018601` | `183aea591d69d38fe2aa3cba0451cdcff366c529856ff299dc455b371146e9c3` |
| `18602_onehr_idp27_checkin_card` | `22002` | `1795495018602` | `a80afc6350dec54957e3eddb8dfed0ef2e8eaa549506f0202c3e4ab41c6f2643` |
| `18603_onehr_idp27_active_cycle` | `22003` | `1795495018603` | `7b47746bf78a317bc20f83683a74eb0cc0433d49b4fa89e1fa72fbd74b9f8288` |
| `18604_onehr_admin_notify` | `22004` | `1795495018604` | `c71c98eba9913598a98f7d6da5a3f7ee7c37467ba4ef9ec1e195a142921c4f6c` |
| `18605_onehr_admin_joiners` | `22005` | `1795495018605` | `7acc89ddc4e0ff2d1706326cf0f42194b77b3fc150251c89dd6f840776d83822` |
| `18900_onehr_admin_scope` | `22300` | `1795495018900` | `fc68456858213d5a85740683e0b2c5a6bc3630208457aaedcef62913db158656` |
| `19000_onehr_join_12_functions` | `22400` | `1795495019000` | `fefa785c1c6bfb236e2f7758e91a0e2ec785bffb1aed40edd5f5742e2cbd384b` |
| `19001_onehr_group_admin_finish` | `22401` | `1795495019001` | `74bf1e9b246d8fbf456079fa6b5302a6ddd876db8885fe0c5c06861fbcb0da71` |

# Performance: Grade H, added items and journey feedback, 31 December 2026

Grade H appraisal, profile and added item steps, event records, journey feedback, the ask log and past Grade H records.

| Tag | Index | Timestamp | SQL SHA-256 |
|---|---|---|---|
| `19010_onehr_gradeh_person` | `22410` | `1795495019010` | `71caabc6e8aa95364b3f5a366af0905fa21e82024655f238fe797971bc9a7b10` |
| `19011_onehr_gradeh_cut_override` | `22411` | `1795495019011` | `7a20999decd2b60f6313cf0d76962b632336a1f282d9ec003da5b3a1e2a728c8` |
| `19012_onehr_gradeh_appraisal` | `22412` | `1795495019012` | `e1313d9df425e796d67c63065c0e4f1c5f318e6f1aa1026f79cf6429dcdecc96` |
| `19013_onehr_gradeh_submit` | `22413` | `1795495019013` | `65a1859985a7c8ae8c02b6355c16ca8175588fa2ff7d97d852a7398f208f7c64` |
| `19014_onehr_gradeh_held` | `22414` | `1795495019014` | `0a0cff4f62462339d2ad4bb04b176ac06d3b2400e414a7cf032c89fcf43cae5a` |
| `19015_onehr_gradeh_ack` | `22415` | `1795495019015` | `9f1f80e6257754d03c91cd28c4901abeae3f8416e913a81f3937d4c4307dfeac` |
| `19016_onehr_form_text` | `22416` | `1795495019016` | `085a14c65919472ba806ac44aab7319ceb0998efeb4338908a63f183f701f1cf` |
| `19017_onehr_gradeh_setting` | `22417` | `1795495019017` | `9eae376f4e266b5386a51aec2a3a8910d6d9e2ffd91932be5f4618f3e7d04947` |
| `19018_onehr_gradeh_self` | `22418` | `1795495019018` | `a34a735b38469e2a775ad762e73aa0fd6a8de3ffa532d730472f2395213ef47e` |
| `19019_onehr_gradeh_hod` | `22419` | `1795495019019` | `ad7b3860340ed30e4037d38b8020a97d67ae8685ca5c78931879fd65a3de709a` |
| `19020_onehr_gradeh_hod_change` | `22420` | `1795495019020` | `583555ea1f81f678391cf9e8505127fc7de9c4f37fbe26e66c05adfc81181f5d` |
| `19021_onehr_gradeh_bu` | `22421` | `1795495019021` | `5d2dfb2669731ab7f0f67b1d0fcf5a4cd26e57015a2881ab61163d462caf95d4` |
| `19022_onehr_gradeh_bu_open` | `22422` | `1795495019022` | `ee05f6f64a8340e8d04dbee950fc61e0fe38b6d921cffebafbfe557c00452460` |
| `19023_onehr_gradeh_rework` | `22423` | `1795495019023` | `faa42ad86c530685ff774e4134e3a2fc71b720c74536021062599d1179ae747f` |
| `19024_onehr_gradeh_reopen` | `22424` | `1795495019024` | `c58054b89537af093fa424f3f0029216105b5fc9f7af1f5fff64f0fe74a89c5f` |
| `19025_onehr_gradeh_pass_unit` | `22425` | `1795495019025` | `ac2a647087aac4dc512d52a237cb0e2c99c3f450a80bf7e31de0670792b3638f` |
| `19026_onehr_gradeh_release` | `22426` | `1795495019026` | `8085262159b95b4aef61abbf12c018a4d49dcb41d0ba8acc95f204b04a96a626` |
| `19027_onehr_profile_kpi_lines` | `22427` | `1795495019027` | `2197dc275f2364bbf36ac21e8beaadf4583bd2162cb2bf7a414f48da05ff835a` |
| `19028_onehr_profile_review` | `22428` | `1795495019028` | `f4c29d146249c1cc4cd6c063b2fd7970313ebf5e3ffcbf54ff0e372cb3612e7c` |
| `19029_onehr_profile_bu_kpis` | `22429` | `1795495019029` | `a68a69e283784784cb15d3c95c748e499e2ba3a609ee84a00db06308707079e0` |
| `19030_onehr_profile_state` | `22430` | `1795495019030` | `a8426ac7ead6f70e2ab2b6f260af22bd33be0a834f5c16ebc9f5d141a1ccefec` |
| `19031_onehr_added_items` | `22431` | `1795495019031` | `1b3d6f1005a66add9a9beec9166c9f5640cd3a044c36daa519f9ec2ac3306116` |
| `19032_onehr_added_unit_kpi` | `22432` | `1795495019032` | `547981c0a6ed3f9387b0ce3f9bd3b347fe7269ffa3d7de0ebd7e36bb980be1d4` |
| `19033_onehr_add_competency` | `22433` | `1795495019033` | `b2011d700e286a4ae22887a7ba61c474335a286ef23246fc87b7b62bd4db73be` |
| `19034_onehr_add_competency_until_release` | `22434` | `1795495019034` | `b6c877e9f0a735652e4cdd20c7e7e056fd7d29463e32d6a485d77df3122b31de` |
| `19035_onehr_unfilled_unit_kpi` | `22435` | `1795495019035` | `905fc452deb381be2963615b77151d1a2661378114ba212b076e6aa7540729b6` |
| `19036_onehr_redo_email` | `22436` | `1795495019036` | `ad5bf4fa5f04c74a2d4fc2a774f8da99c31f19be078cf15389d3d6b3d8dc70c3` |
| `19037_onehr_competency_until_release` | `22437` | `1795495019037` | `24da809e83b1ff2c33c02f671ad492aaf75394a3f644d2d05edca2b48f7cd036` |
| `19038_onehr_redo_email_own_part` | `22438` | `1795495019038` | `6e1106c2bae482e0592fac6a3c3a8f9fc3e84fb1e22b619d5faba078f45f827d` |
| `19039_onehr_unit_kpi_answered_line` | `22439` | `1795495019039` | `0f20632115e2d5ebd5ac28e4b3104c541c04a474e4ec501132c2c906674fe300` |
| `19040_onehr_person_kpi` | `22440` | `1795495019040` | `4ba6cea48ada7a096fcc98d6e7352bf43e10d8500432c74cbcb6d6286e4b58c8` |
| `19041_onehr_named_reviewer_lock` | `22441` | `1795495019041` | `de85098522bc41302959552572a5259a0ac26775780d8791ff1ec5796c81324d` |
| `19042_onehr_reminder_competency_open` | `22442` | `1795495019042` | `843d143f69c54718b1bc5de8b8c28815357132eda73def066e85a7aef8d2cec7` |
| `19043_onehr_audit_event_read` | `22443` | `1795495019043` | `5bd9616e1ed9521e2269cb1096a9655a63ba55af68ca2a8502be4653485504d8` |
| `19044_onehr_written_event_read` | `22444` | `1795495019044` | `375ff64176285d5f2f99d07a8a9c566bff63b7b9d5014768c86041db0007f477` |
| `19045_onehr_notice_bar_event_read` | `22445` | `1795495019045` | `112cf6daa2bde4e74c4a0a2ea995514843292326f0f6eda196035bb1021dd243` |
| `19046_onehr_journey_feedback` | `22446` | `1795495019046` | `cb1b2fd83456114d423a7e5cc22b6f36169010f197b2f6d77d73977db217becd` |
| `19047_onehr_feedback_where_save` | `22447` | `1795495019047` | `eda0fdca92fb2b12464c10729d91bf9bff32c6a15bbb6c86d62f383c361c77d0` |
| `19048_onehr_ask_log` | `22448` | `1795495019048` | `6e604e0ba3a2782265b7d618b070027dd3261e5983ee0387afaea37e12b26842` |
| `19049_onehr_join_13_functions` | `22449` | `1795495019049` | `8c9a8773c2cf52f58ca1104174d33b9b9fb2a5a80da7c80215337d33bc16f389` |
| `19050_onehr_admin_360_open` | `22450` | `1795495019050` | `9c30c9e32e2ae8b95aad3cdeca596d020e7fef62c4f2e864bf0b35e3f761cc5f` |
| `19051_onehr_profile_state_permission` | `22451` | `1795495019051` | `cfbbc5053aba369ed671cf008d7908fc9259e725b2fd9d9dbf1e783084569372` |
| `19052_onehr_bar_next` | `22452` | `1795495019052` | `91beb5afc1126a8b4e899d3921931d0d82860371e2e10ddf8d56d9cb0b9726c8` |
| `19053_onehr_gradeh_past` | `22453` | `1795495019053` | `6cfc5f0927d3f56b3b858f840b12dbff6d0af1030202bf357c77e8fe4749d01d` |

# Performance: email sender, 31 December 2026

| Tag | Index | Timestamp | SQL SHA-256 |
|---|---|---|---|
| `19960_onehr_email_sender` | `23360` | `1795495019960` | `f10550f0ed0d8b49a7887497b8ab40bd397b561174de303ac81eb12de3d395eb` |
| `19961_onehr_email_reminder_once` | `23361` | `1795495019961` | `f7a052458f601564d4c7c94d6f8d945ef14c3fa851e64d395f1c71dc1bd9c2c0` |
| `19962_onehr_email_optout` | `23362` | `1795495019962` | `a093aa804351bd37ebe3a9a3a9fa1cc6d83e3ff0fcfd9ac9d251dfb240edc209` |
| `19963_onehr_email_optout_no_delete` | `23363` | `1795495019963` | `d5ad1a964e5894e79f80664df4dd4cbd1ee2027b89f79a1cc4c096d0d71de977` |
| `19964_onehr_email_skip` | `23364` | `1795495019964` | `82036330987b3c93f4f12e741104536bf4d7cdc234292325ae9462c16746ac0a` |
| `19965_onehr_gradeh_reminder` | `23365` | `1795495019965` | `66e9cb5c7d5b50362c3689e2ba59b18f373ef075398a0426ece6df02d321aabc` |
| `19966_onehr_gradeh_reminder_as_live` | `23366` | `1795495019966` | `ecae073f1f03f49b89865da0064d4febfd97ef48e1594e63f707053305c62bc9` |
| `19967_onehr_gradeh_progress` | `23367` | `1795495019967` | `961d562d1ea422066733cc22bd20be0739ae7876dded866c011a78d28d0ecd52` |
| `19968_onehr_gradeh_hod_list` | `23368` | `1795495019968` | `e08e2deed92671f0a861a31623c1a79f0c31b246264a8e19be43d0aeee2b11b0` |

# Performance: Grade H results and paper forms, 1 January 2027

| Tag | Index | Timestamp | SQL SHA-256 |
|---|---|---|---|
| `19510_onehr_gradeh_release_kept` | `22910` | `1795495019510` | `76218bd25b0450f7f5f56a7d5f109a37e3f0b0bf7ab7edb44f94c206fb7bb605` |
| `19511_onehr_gradeh_results` | `22911` | `1795495019511` | `02290deba79f53e37ef1c2a2ba1f9b3a15e271279adb229086f734d2aefbdac7` |
| `19900_onehr_gradeh_offline` | `23300` | `1795495019900` | `753d116bb42134fc798efeb2aa5d6e97c2543870951b62142085cadfd3fa14b0` |
| `19901_onehr_gradeh_list_set` | `23301` | `1795495019901` | `3ba7ae1657f2c815cc771de3f652d53064375ba193f1268a0291463a7921b9da` |
| `19902_onehr_gradeh_kpi_lines_set` | `23302` | `1795495019902` | `51bf9105c791d463abd2b46261dc423fe7ae7212d354a58c5a50f431a5d1cb86` |
| `19903_onehr_gradeh_kpi_lines_after_submit` | `23303` | `1795495019903` | `9798e02eb68d8395305731cb7c00b8c113f478a84d3e6769ace3635755c4f376` |
| `19904_onehr_gradeh_missing` | `23304` | `1795495019904` | `3df6a8d18533bf6196bac7149139f687026a5d7cefec1bd9e060740a9b4b7b1c` |
| `19905_onehr_gradeh_second_hod` | `23305` | `1795495019905` | `ab99f723fa92df1d9d2f847decf37421ab3ee1534fe53387480d049e9b144852` |
| `19906_onehr_gradeh_hod_level` | `23306` | `1795495019906` | `5450507964a8c5d80bfe8427f8fbd6289de5a7ca3afd6b896bc4098288e68234` |
| `19907_onehr_gradeh_bu_hod_shares` | `23307` | `1795495019907` | `68ae078dd02bf82234f43153cdbf6b00f06154441af770fdf382b3491466e573` |
| `19908_onehr_gradeh_hod_follow` | `23308` | `1795495019908` | `ff5b119c51f278bbc62360ed012096fe354a14b69b34abe3f058280f27768f79` |
| `19909_onehr_gradeh_hod_dated` | `23309` | `1795495019909` | `2b6067ea55cb8b7a49d24671efcee6880fbf840687d1cf6918a601c31552fd17` |
| `19910_onehr_gradeh_self_pin` | `23310` | `1795495019910` | `b2f1fe95895c5d2bccb690efdcc3f080f64f1d88d0a5c7b4f3af1b66f0bd2e39` |
| `19911_onehr_gradeh_list_progress` | `23311` | `1795495019911` | `f2fb6d2f45a295d3b6fb4c963d8101f53911348122095f8896bca6c11fbd4b8d` |
| `19912_onehr_gradeh_offline_take_back` | `23312` | `1795495019912` | `d01c9cd599d5d26a5e113be5804a099b8d1dd0b2f7c93f5be61a6eecc329692d` |
| `19913_onehr_gradeh_bu_offline` | `23313` | `1795495019913` | `ebec9b97d413f86475294e84a0ee3ee4bf45bd692388639fd57eb79cefcc383e` |
| `19914_onehr_gradeh_offline_release` | `23314` | `1795495019914` | `2891053e7d9bb9cbe6b417a06e1d554fe74b967356238b4d52a4452e2e012f22` |
| `19915_onehr_gradeh_offline_moves` | `23315` | `1795495019915` | `e78117c735d4d50e39ab7d7a15147700b952bcea6d9204605fedae803c54b188` |
| `19916_onehr_gradeh_bu_offline_unit` | `23316` | `1795495019916` | `abc13de305526e6013a9ff5d543fcd61fcb0df5080dbbdb0a14ccf458971a935` |
| `19917_onehr_gradeh_offline_release_unit` | `23317` | `1795495019917` | `8661fe28f1493b8dacd642553df4be406cb3214fd54dad2400908e76ec3b27aa` |
| `19918_onehr_gradeh_offline_people` | `23318` | `1795495019918` | `04cb154a5396aed12be461731a818849c1251b1b5c2318f082f7074146e2c3aa` |
| `19919_onehr_cutoff_on_open_cycle` | `23319` | `1795495019919` | `a584b96b2321892965c7957fef7048c7139270029b9b5a8e16a03c13ce16839a` |
| `19920_onehr_gradeh_final_holds` | `23320` | `1795495019920` | `82e712aa71484697d5fad1b28ea8fd92df934a7763433bacd903adeb0fefd0b0` |
| `19921_onehr_gradeh_offline_kept` | `23321` | `1795495019921` | `faad19a570117588fa3ecd7e22d72e53012727bc33019011204a707951da67b7` |
| `19922_onehr_gradeh_move_for_ceo` | `23322` | `1795495019922` | `56854e02b5714e5629175f06ae969ec3dc2d3b594af57bc1bcb41401388da008` |
| `19923_onehr_gradeh_results_for_ceo` | `23323` | `1795495019923` | `4bfaeef4fd8f2cb2b4dd9d3c6f0c3976277d8a0629c00fa1a912679dc6e214fe` |
| `19924_onehr_gradeh_one_list` | `23324` | `1795495019924` | `78fa54f8b18ad186a39599b1c0cf806e8d229961b755053713be787d14a00638` |
| `19925_onehr_gradeh_hod_who_left` | `23325` | `1795495019925` | `32bda7582b47d811de64d65af69faa02dd7f1c05fec4a83ca4d0ed6771a33f57` |
| `19926_onehr_gradeh_paper_first` | `23326` | `1795495019926` | `7a8174c7a645c49b287daabef03e7488ee278234c06b829e78f3b927a3955487` |

# Strategy scorecard: plans, signing and budget files, 1 January 2027

| Tag | Index | Timestamp | SQL SHA-256 |
|---|---|---|---|
| `19800_onehr_csf_plan` | `23200` | `1795495019800` | `b7ffae67f5429b9ef4b086bcaccafad4a5a6017e0e31c6f392bb05c0230b0017` |
| `19801_onehr_csf_plan_write` | `23201` | `1795495019801` | `b8c0bb012a128642717832c390efedf30c2d1f517e36d35d7a4d22dbdcfd5851` |
| `19802_onehr_csf_signing` | `23202` | `1795495019802` | `5ccb541fee844e9b08176d41dd9663968b2fe69728a90309a0934ded4a7310a7` |
| `19803_onehr_csf_signing_read` | `23203` | `1795495019803` | `7374060b82bfd01d75dae1d0b0f9afabf846af6c0cf1582ef12c80fcf2a7ec4f` |
| `19804_onehr_csf_freeze` | `23204` | `1795495019804` | `4575377a60f204c85668fe7cfac84b8eedddd8c7218d19339636132fe8513709` |
| `19805_onehr_csf_window_admin` | `23205` | `1795495019805` | `fa63b8f52df17027ac369f6456ce1f1970fee0c09cdb79572c9fe992092abc02` |
| `19806_onehr_csf_signer` | `23206` | `1795495019806` | `bd7a9ad73c3922dcccce65a07f079bd387a32afe50a4dbe3338890aa6cd5b8e1` |
| `19807_onehr_csf_branch` | `23207` | `1795495019807` | `acc4e56d6711e2edd6d1ed0508d9118ba1d249300078bb79149577806ffe7ead` |
| `19808_onehr_csf_branch_sign` | `23208` | `1795495019808` | `41c45de4d0879a9f4ab4619edebeef8fd4a9f0579be0c8f97a489b0780964e89` |
| `19809_onehr_csf_branch_people` | `23209` | `1795495019809` | `cf33fb3d0d720c09e51aefb7058550ee1f88b5bf1a2efa7c8b02489d0bddc91a` |
| `19810_onehr_csf_branch_read` | `23210` | `1795495019810` | `3bd142b117efeead1441ee4197a4c8c2ca939d99214b33b060857e38213021c5` |
| `19811_onehr_csf_signer_read` | `23211` | `1795495019811` | `30324e7057b8e307892491f4a68544f3db85a6c5bab064aed1288e04065aa1a8` |
| `19812_onehr_csf_owed` | `23212` | `1795495019812` | `37dc48016a0a32f50f50520c216c03f8d515473e9b5a8bd3728430801c52dac1` |
| `19813_onehr_csf_reset` | `23213` | `1795495019813` | `069e75374b14a3194d3e7edcc55fd83fb57c5bb61dea3518a30f5db67c783094` |
| `19814_onehr_csf_sign_columns` | `23214` | `1795495019814` | `d43efcf8eaa70fe6786936f57fc29010073ad9d96704c9db315cdee6427fb06a` |
| `19815_onehr_csf_sign_history` | `23215` | `1795495019815` | `bf3c754622d1d7d32853d6f32ffe9dbedec9fd581112421800b8c0ea6925f281` |
| `19816_onehr_csf_settle_due` | `23216` | `1795495019816` | `1688f805df4bcaf0822085415f251d85f2cf85f7de0e9949c0b3501c1b1fe07b` |
| `19817_onehr_csf_utc_dates` | `23217` | `1795495019817` | `ee65fc4328758586f50bc20871648cf05839772ddf1331d830d37122007fbe8b` |
| `19818_onehr_csf_seat_words` | `23218` | `1795495019818` | `a0bf278e89e0c1f51817f69d92a67ea4615640120a8dd95643671e612b4ecfaf` |
| `19819_onehr_csf_change_read` | `23219` | `1795495019819` | `ee1bc8511760e21a13181f13d7b2bc28269539bbf787db2e0470190617990ba9` |
| `19820_onehr_csf_audit_rows` | `23220` | `1795495019820` | `9d4368fe8998492f4c91e7408a6c1fabb2f5a9917d6e7bf6a7bd26a5edb1071d` |
| `19821_onehr_csf_frozen_gaps` | `23221` | `1795495019821` | `28295738328481b0403b3ac5258ad169bed58e87f788555ccdb989975be79daf` |
| `19822_onehr_csf_sign_switch` | `23222` | `1795495019822` | `ceea76eccb125e6378c83ae35a23a044f5ae0c663ca881cf17c68d776e16ed9b` |
| `19823_onehr_csf_sign_years` | `23223` | `1795495019823` | `b4d45bce84e6ea1e9e547f0660b8fda71bfe68cfa2ad6647c8b8fa27475cdd53` |
| `19824_onehr_csf_learning_admin` | `23224` | `1795495019824` | `f94c09a022a7b5ccf8e9aa48a09073fd3b1e75ccb8131fd214b2c7a447cf7a04` |
| `19825_onehr_csf_budget_books` | `23225` | `1795495019825` | `6aff4a5efcf0f55f73417cbd2dc0b060722dbe5115863c3e9170edc3c6787ff8` |
| `19826_onehr_csf_budget_upload` | `23226` | `1795495019826` | `e22533f8856bf9d967f991ba4a88c35485875e3646ced8d5263b0a130392c74a` |
| `19827_onehr_csf_budget_readers` | `23227` | `1795495019827` | `ce0b72280e7c20b382edc484f5899272f8c6ab2a83aad6d853cc3699857b2c03` |
| `19828_onehr_csf_budget_review` | `23228` | `1795495019828` | `8ecf54b0d230909ec5673403fba6e9b763f9d5983a1ade14a8b88d9552dec63c` |
| `19829_onehr_csf_budget_lines` | `23229` | `1795495019829` | `f43ab81b8bdafb5afc6c6503ae65e14212f621718ddff48a8782647045dcd4ad` |
| `19830_onehr_csf_signed_copies` | `23230` | `1795495019830` | `396119ab34b1d6a620412b70294a797d43bc734a66d4dc4eab12e955a0b0f324` |
| `19831_onehr_csf_unit_doc` | `23231` | `1795495019831` | `1ef1948e7c177132625655c639eb405d3d7a9871e19512d58eeade5e37e1700d` |

# Support tickets, 1 January 2027

| Tag | Index | Timestamp | SQL SHA-256 |
|---|---|---|---|
| `20000_onehr_ticket_close` | `23400` | `1795495020000` | `c98d4c0eac93cf2aa299e54ce668adf3338eb75ad08dc5fdcdb841153f389ba0` |
| `20001_onehr_ticket_done_optional` | `23401` | `1795495020001` | `040bf76395565744e34d89f554dcca3f629029d097214da4d395d03470326b70` |
| `20002_onehr_ticket_reply_email` | `23402` | `1795495020002` | `f9af52729b8d55b0ebd0c0db386a20750a95395258fbcc0088ce791b6ac8d7e2` |
| `20003_onehr_ticket_csf_super` | `23403` | `1795495020003` | `5eccebca0e0f01bd7db61795a16f7906ab8af8a04055abfc827a2815a692053e` |
| `20004_onehr_ticket_desk_notice` | `23404` | `1795495020004` | `24ad50355ed87a2ca9360ecbd25e8c9c81084e06791766bbb0d06f1cad3b8a9b` |
| `20005_onehr_ticket_overview` | `23405` | `1795495020005` | `4c27ffffbb629405478d941aa2a369f4a0fa4d049157e56a31e90cf4bb5db1c4` |
| `20006_onehr_ticket_assign` | `23406` | `1795495020006` | `6adda3494c1f805d530d991f6fc9aebe65cfe435776670e14959fc5a625f39f0` |
| `20007_onehr_ticket_reply_frame` | `23407` | `1795495020007` | `e647821b6f2b3becd53950fc866a307604b00f827732609f1e3c47c389d18850` |
| `20008_onehr_ticket_assign_live` | `23408` | `1795495020008` | `3c8145da8d5d5f3400d9dc021970c53c985b028b0946495af4af6232db513225` |
| `20009_onehr_ticket_assign_email` | `23409` | `1795495020009` | `628c7f1d7045ee15f2f7eb9ba7d8795aa1e2b4d1f608af867a1a9d2c14381164` |

# Performance: kept results and AI conversations, 1 January 2027

| Tag | Index | Timestamp | SQL SHA-256 |
|---|---|---|---|
| `20010_onehr_kept_org_facts` | `23410` | `1795495020010` | `28f98defccd9dbe793e63ee0a63abb5e16ffc2940e893110ee9ae764fc67fbbe` |
| `20011_onehr_person_conversations` | `23411` | `1795495020011` | `bc1a2e3f222af044d7cc6cadb4b238f75b94bca026ffd223630b2c863acaf66b` |

# Performance: Leadership Principle report, 1 January 2027

| Tag | Index | Timestamp | SQL SHA-256 |
|---|---|---|---|
| `20012_onehr_job_holder_facts` | `23412` | `1795495020012` | `d61bb75ad473f065eb2508ed4ce756bef3de616fa6754da40369afaa921f7062` |
| `20013_onehr_360_late_raters` | `23413` | `1795495020013` | `17e7495bd4b9857bffd786c9bbfe5b7b70fde4212fa4071540599ff410e692e7` |

# Performance: talent pool, 1 January 2027

| Tag | Index | Timestamp | SQL SHA-256 |
|---|---|---|---|
| `20014_onehr_talent_pool` | `23414` | `1795495020014` | `410b729c22e1f0469f49964a084a28840c57e25c58a7378f2d3d32feca13510c` |
| `20015_onehr_talent_pool_person` | `23415` | `1795495020015` | `446960098f3755d74d4e6904b69146c3830bae2cb48d83d09af65406cae3a237` |
| `20016_onehr_talent_pool_year_box` | `23416` | `1795495020016` | `ce623e6c262ac4377cee1e5962ee136c59cc0dbaa8856cc7c0b00f5224f664db` |
| `20017_onehr_talent_pool_no_plan` | `23417` | `1795495020017` | `03e96dce55c97447883b28573cb66354ccd719e964ad9de16c26f57907afd859` |

# Performance: administrator reports and KPI targets, 1 January 2027

| Tag | Index | Timestamp | SQL SHA-256 |
|---|---|---|---|
| `20018_onehr_admin_role_scope` | `23418` | `1795495020018` | `1ecde53b11ffb1e24a00cd0f5d8ae99c968145d76e4ec660401ecbaa5ff545c3` |
| `20019_onehr_kpi_targets` | `23419` | `1795495020019` | `1119ca75f6a5e875d104e7e6d6dcc6b2203588b9524e631403c0235188a777da` |
| `20020_onehr_kpi_targets_own_row` | `23420` | `1795495020020` | `5e520866320e5d83df909597d5a0fb40f29afa02c3924b6cfe07b27050770655` |
| `20021_onehr_admin_report_reads` | `23421` | `1795495020021` | `384d2cbde76e00d701e6de16b761e54ad82b23faf2f83172ca7b583ccaf9820d` |
| `20022_onehr_leader_360_reading` | `23422` | `1795495020022` | `ecb17ca7f2d3a339fcdd930d7c502e7baeeebdeee2daed54475b0e2c2078c76f` |
| `20023_onehr_leader_released_band` | `23423` | `1795495020023` | `6e480938d3df6ed16ac208c210eadf4526e5f569cfdab218551fffe0430330eb` |

# Performance: Chairman review, 1 January 2027

| Tag | Index | Timestamp | SQL SHA-256 |
|---|---|---|---|
| `20024_onehr_chair_review` | `23424` | `1795495020024` | `39d7dc2e8b433ff81ef3879456aeae69dba7a388ffbd4fc8d91f4d59430b744e` |
| `20025_onehr_chair_summary` | `23425` | `1795495020025` | `ce1624bdae63dca1d552ef42b20b509ca5f03a6fd04fbb08580e28d0467062b2` |
| `20026_onehr_chair_leaders` | `23426` | `1795495020026` | `9213d06f50730d2785866e28e44a0ef3998d5a6d396e141038cfbafec857588c` |

# Performance: closed cycles for leaders, 1 January 2027

| Tag | Index | Timestamp | SQL SHA-256 |
|---|---|---|---|
| `20027_onehr_led_cycles_kept` | `23427` | `1795495020027` | `a2ede4a3b0e8c4f6bf9ad76b6c596d1d2d1fba58e087283cba4a2bf9c03c5628` |

# Performance: sign-in help, 1 January 2027

| Tag | Index | Timestamp | SQL SHA-256 |
|---|---|---|---|
| `20028_onehr_signin_help` | `23428` | `1795495020028` | `5409e7a628e5ddfbdddc785dba9df987bd6d50f44a1b8fcd3d9d401842235e67` |

# Strategy scorecard: signed copies, 1 January 2027

| Tag | Index | Timestamp | SQL SHA-256 |
|---|---|---|---|
| `20029_onehr_csf_signed_copy_making` | `23429` | `1795495020029` | `4513f618c36e6062d06e4e9b927f8a53513ecc3b6590be0fe982251a963d4fb3` |

# Strategy scorecard: set-up pages, 1 January 2027

| Tag | Index | Timestamp | SQL SHA-256 |
|---|---|---|---|
| `20030_onehr_csf_setup_pages` | `23430` | `1795495020030` | `8bfdc6fec8f345fbdfd3d933161a0e46032f3247db2b7f083827f68c115759d8` |

# Performance: the Executive Chairman's talent chat, 1 January 2027

| Tag | Index | Timestamp | SQL SHA-256 |
|---|---|---|---|
| `20031_onehr_chair_talent` | `23431` | `1795495020031` | `66c5188977c5ecf1dffae4651a79cbdca8a38f9e56ba6c546c64bc48fa2ab040` |

# Performance: who writes the overall Career Plan remark, 1 January 2027

| Tag | Index | Timestamp | SQL SHA-256 |
|---|---|---|---|
| `20032_onehr_plan_remark_line_manager` | `23432` | `1795495020032` | `b29322309c5a7653d2e7c831893cd1973da6f74960e8ddb0a0002865faab4b7b` |

# Performance: the review chats as the live system keeps them, 1 January 2027

| Tag | Index | Timestamp | SQL SHA-256 |
|---|---|---|---|
| `20033_onehr_chair_talent_past` | `23433` | `1795495020033` | `195752636c1b3fc5a1fc9683dadbcd614b740cc12e33955492521482a1105e2c` |
| `20034_onehr_chair_question_words` | `23434` | `1795495020034` | `9acba89a8bf97cd16b8b1eef11666440921628bf61301fa72d6d39130b8d46f5` |
| `20035_onehr_gradeh_conversation` | `23435` | `1795495020035` | `d66907d15f57fc3dfb2314767c90cb2a4a09b2e8808e9d2d6ce4c693fc1555ab` |
| `20036_onehr_chair_talent_last` | `23436` | `1795495020036` | `b0c8c830a8a3038117dbfd75bec9af524c7ad0e4600f02231729eb1bef970351` |

# Performance: dashboard submitted counts and cycles led, 1 January 2027

| Tag | Index | Timestamp | SQL SHA-256 |
|---|---|---|---|
| `20037_onehr_submitted_counts` | `23437` | `1795495020037` | `a8e8f90afe8a650d574b76d75649969a8c9c2554dda8579fec6b843a88c72b6b` |
| `20038_onehr_led_cycle_lines` | `23438` | `1795495020038` | `d10692490f939ac245d21f50451a4ea9823f41690552d19c4668cfd0a41b1505` |

# Performance: cycles led by today's leaders, past cycles and the Department Review seat rule, 2 January 2027

| Tag | Index | Timestamp | SQL SHA-256 |
|---|---|---|---|
| `20039_onehr_led_by_todays_leaders` | `23439` | `1795495020039` | `753be772e33b9321dcd859337fb5835e0ef195cf31f6e36845f3060d386ed019` |
| `20040_onehr_closed_cycle_history` | `23440` | `1795495020040` | `eb77314865efef349aabf8369001a8719dd95954f6ae00f1e878f93188216a68` |
| `20041_onehr_led_list_speed` | `23441` | `1795495020041` | `62019602b1c122cb8a0305c30ed5370909e45bbf7d77ec03ed10ec78773c5b07` |
| `20042_onehr_calibrator_no_hod_role` | `23442` | `1795495020042` | `aef61b4b10b5f9d361717fe4fb28ef5b8c20cc0bba901abc8188773b2e0f7dd1` |
| `20043_onehr_led_one_cycle_first` | `23443` | `1795495020043` | `5f35ac4b4bf2b7e36522e0b2afcbe3e9683360edca611f8c760ee065e915c342` |
| `20044_onehr_cycle_closed_day` | `23444` | `1795495020044` | `e06be5105718b8f03e573b2e2ff8ac4419bc83339fd1c637553588a6130d0ceb` |
| `20045_onehr_led_tabs_grade_h` | `23445` | `1795495020045` | `e1ebf1a8b0b1b5812c996e740aeb7731ace58a2c82f967467e303f5edafece5d` |
| `20046_onehr_leader_result_open` | `23446` | `1795495020046` | `5427b0e48a22287e810e5a409ae20e39614e3f8ddc2a1d86c07b5dfe65ac7b73` |
| `20047_onehr_calibrator_live_group` | `23447` | `1795495020047` | `87bb5944c3716a9b31ca54a369e1afd5a530df8717b6401bb11b8b502932a947` |
| `20048_onehr_hod_seat_readers` | `23448` | `1795495020048` | `5c936cec13c250bbe5aeb39635110c64cf3b96622c71b62641bc3f26dee39c28` |
| `20049_onehr_hod_seat_scopes` | `23449` | `1795495020049` | `a2af536f24883ee6904efcb378a2e68856829691375d128a9247266a5f8901e0` |
| `20050_onehr_led_one_person` | `23450` | `1795495020050` | `8d017c183b75edd7d113438b91e3747116fb7dc19c1c254972c4cc969235eaec` |

# Performance: the Executive Chairman's offline people, filters and Year-End steps, 2 January 2027

| Tag | Index | Timestamp | SQL SHA-256 |
|---|---|---|---|
| `20051_onehr_chair_offline_filters` | `23451` | `1795495020051` | `029c364a3227d6cebadb6f3d7429a8b79b1cf1c5a948e8404da52c5a9867f66a` |
| `20052_onehr_gradeh_owner_rules` | `23452` | `1795495020052` | `45c0d34ec56082b50068e9c905552e13d9dd95a47b4aec76c54d846e218150d6` |
| `20053_onehr_leader_owner_rules` | `23453` | `1795495020053` | `e75db9e64fc1ae13696dff0cc0a200cf370afe4bbb0ed1224e6df7d5c159a174` |
| `20054_onehr_assessment_owner_rules` | `23454` | `1795495020054` | `4bc44870fd41d5787fe6f514afd44b3cb63ce668696c4ea0c79bbaf2e390f537` |
| `20055_onehr_talent_history_and_owner_rules` | `23455` | `1795495020055` | `85c8ff46adf0b6d5520a9a1f9e891a22d3c98e35506d430a9a41c4955d974d34` |
| `20056_onehr_yes_no_checks` | `23456` | `1795495020056` | `76d5bb7d6e0e0149936fce804cefadec2a06519502e38624a02f897dad8396bb` |
| `20057_onehr_email_skip_gradeh` | `23457` | `1795495020057` | `d090d50802f27eda9a1535a33e708caea6fe3391922ea36f3befd5e289e8f94a` |
| `20058_onehr_gradeh_released_super` | `23458` | `1795495020058` | `ae6ec0ebf129ec28615277a6594c2ec1646651b8db5a489bc77550f7b5b38c68` |
| `20059_onehr_reminder_left_out` | `23459` | `1795495020059` | `778c16bb7832f44adf1cd7f2db4c6a4fedef41c05d9f71a9777507e4ed1c7b60` |
| `20060_onehr_gradeh_lm_pass_used` | `23460` | `1795495020060` | `886d3cdae243225d1802411c53fa1f3969420fdf0a604b8063bb79a63d081a5a` |
| `20061_onehr_gradeh_reminder_appraisers` | `23461` | `1795495020061` | `6f99096b4304b4d7391df008c544aa16999e8273e033b97a2cca142200f7a5e2` |
| `20062_onehr_gradeh_appraisee_names` | `23462` | `1795495020062` | `8f838ba31307cd37c6b353cd5fc2a530a04468ce7756caf2b5974652b8860de6` |
| `20063_onehr_bg_admin_email_once` | `23463` | `1795495020063` | `0c25a18f2b8fab281466a523bc8969c711d304d4d7d693f34e1202740c56e585` |
| `20740_onehr_email_skip_gradeh` | `23439` | `1795495020740` | `d090d50802f27eda9a1535a33e708caea6fe3391922ea36f3befd5e289e8f94a` |
| `20741_onehr_gradeh_released_super` | `23440` | `1795495020741` | `ae6ec0ebf129ec28615277a6594c2ec1646651b8db5a489bc77550f7b5b38c68` |
| `20742_onehr_reminder_left_out` | `23441` | `1795495020742` | `778c16bb7832f44adf1cd7f2db4c6a4fedef41c05d9f71a9777507e4ed1c7b60` |
| `20743_onehr_gradeh_lm_pass_used` | `23442` | `1795495020743` | `886d3cdae243225d1802411c53fa1f3969420fdf0a604b8063bb79a63d081a5a` |
| `20744_onehr_gradeh_reminder_appraisers` | `23443` | `1795495020744` | `6f99096b4304b4d7391df008c544aa16999e8273e033b97a2cca142200f7a5e2` |
| `20745_onehr_gradeh_appraisee_names` | `23444` | `1795495020745` | `8f838ba31307cd37c6b353cd5fc2a530a04468ce7756caf2b5974652b8860de6` |
| `20746_onehr_bg_admin_email_once` | `23445` | `1795495020746` | `0c25a18f2b8fab281466a523bc8969c711d304d4d7d693f34e1202740c56e585` |
| `20064_onehr_gradeh_progress_left_out` | `23464` | `1795495020064` | `2d8083a5c83e14555a8b8e05fe799d0acdd4ef27c740d712fe33ea37c9cba107` |
