# Year-End: who may do what (OneHR cc994df2)

The Year-End cycle's leader actions, ported from OneHR. Every rule follows OneHR's current setting (Chris 7 Dec 2026:
"Yes, everything follows our setting in OneHR"). The grants are in `yearend-permissions.ts`; each cites the OneHR code.
One section per slice.

## Slice 1: the Talent Box move, self-moves and the super admin's band remark

Files: `yearend-permissions.ts`, `yearend-talent-move-model.ts` (pure rules and OneHR's wording),
`yearend-talent-move-service.ts` (`talentBoxApply`, `superBandRemarkGate`, the store port and an in-memory store).

| Who | May move | Where | OneHR |
|---|---|---|---|
| Super admin | anyone in any tier, with a remark | every tier | `is_super`, `_super_band_remark_gate` |
| BG CEO | anyone in their BG's Talent Box, unless `bg.move` is off | business group | `leader_tier_ability('bgceo','move')` |
| BU CEO | their unit, unless `bu.move` is off | unit | `_bu_tier_ability` (`bu.*`) |
| Calibrator | their calibration group, unless `cg.move` is off | calibration group | `_bu_tier_ability` (`cg.*`, `grp:` scope) |
| Group Chief | their group, unless `gc.move` is off; a call they locked goes to the super admin | group | `pm_group_locks` / `pot_group_locks` |
| BG / BU admin | nothing (view only on production) | - | OneHR CLAUDE.md |

Rules held to OneHR's Python, in OneHR's refusal order (`_talent_box_apply` L108375): offline-rated people are read
only; a switched-off module stops writes; a round gate; the super admin's Round 1 move after the BG CEO's lock; a locked
calibration; the owner's closed window (Group People's Set skips it); the leader's ability tick and a left-out unit;
the remark ceiling (BU CEO tiers 1,000 characters, every other tier 300 words: refused, never trimmed); **nobody moves
their own band** (`_calib_self_msg`, said in their tier's words); in scope only; a Group Chief's locked call; a locked
unit; a Group Chief group's person is read only to the BG CEO; a BG CEO's lock closes the BU CEO's box; the stored-text
screen; real bands only; the talent status ratio (super admin and the AI fit exempt); a band Group People set moves only
with the owner's own new remark; only the axis that changed is written; the audit line names the scope.

The super admin's remark (`_super_band_remark_gate` L46267): on every `SUPER_BAND_ENDPOINTS` action a super admin must
give a remark (whitespace normalised, under 1,000 characters, screened); a Round 2 action with none takes the open
round's remark; JSON callers get a 400, forms a flash and a redirect. Grade H paths skip it while Grade H is off. The
remark is written as the justification where none was given and appended to the audit line.

Not in slice 1 (hooks in `TalentMoveHooks`, each naming its OneHR function): rounds and limits (slice 3), the late pass
(slice 4), the Chairman's tick (slice 7, off by default), the calibration group's held-placement box (slice 2).

## Slice 2: BU calibration groups, the Group Chief / BG CEO split, the Group Chief

| Role | Ability | Scope | OneHR |
|---|---|---|---|
| Group Chief | `gc.view` (see the group's Talent Box) | calibration group | LEADER_ABILITIES L13698, checked L36958 |
| Group Chief | `gc.lock` (lock a batch, one by one) | calibration group | L13700, `group_lock_people` L105396 |
| Calibrator | `cg.move` (slice 1) also holds the box's moves | calibration group | `_cg_tbox_move` L41910 |
| Super admin | set the split, set the "No BG CEO" tick, reset a group | tenant | `super_required` L16594, `admin_pm_calibration_groups` L107155, `_bu_group_reset` L111943 |
| Super admin | seat a Group Chief | tenant | `_seat_scope_error` L128207 (kind `gc`: super admin only) |

Who sees what, as ported:
- A person's calibration group is found named, then by department, then by "everyone left" in their unit; people a holder
  unticked go to their BU CEO and never to a left group (`_bu_groups_of_person` L11590). A calibrator is never in their own
  group unless the group locked both axes before 23 Nov 2026 10:00 MYT (`BU_KEEP_SELF_LOCKED_BEFORE`).
- A calibrator, Group Chief, BG CEO or BU CEO holds no HOD role (`hod_has_role` L13300); Grade H loses it only to a CEO seat
  (`gradeh_hod_has_role`).
- The calibrator's Talent Box moves are held in `calib_tbox_moves`, never on the locked sessions, and only once both axes
  were locked by someone other than the calibrator, the calibrator is named, and the BG CEO has not locked the unit.
- The split (`calib_group_mode`): replace and after give the Group Chief the whole call (100); blend weights the two. With
  "No BG CEO" ticked, a blend becomes 100 : 0 for people whose business group has no other BG CEO. A person whose group gives
  the Group Chief 100 is read only to the BG CEO (`gc_reads_only`).
- A reset is `_bu_group_reset`'s own checks (who may, a released move, a closed unit, the late pass); Group People's kept rows stay unless a super admin resets.
- Ready-for-you notices are for HOD, BU CEO and calibrator only: a Group Chief gets none (L7252).

Not in slice 2: the BU group's potential lock (`calibration_bugroup_lock` L111820), unlock, the `pm_calibration_group_lock_people`
route and its `_pm_calib_resolve`, the notice generator itself, and the Talent Box ratio, rounds and limits (slice 3 hooks).

## Slice 2b (batched Group Chief lock, hand-written falsification)
- `groupLockPeople` reads for the whole id set before its loop, each in ONE call: `groupLocks('perf')`, `adjustedBands('perf', …)`,
  `incomings(…)`, then `groupLocks('pot')`, the potential session, `adjustedBands('pot', …)` and `potEffectives(…)`. The writes stay one per
  person, in OneHR's order, and the potential session is made on first use (as `_group_lock_pot` L105449 does). `test/onehr-yearend-2-batch.test.ts`
  holds the call list the same for 2 and 50 people. Store/hook names changed: `adjustedBand` -> `adjustedBands`, `incoming` -> `incomings`, `potEffective` -> `potEffectives`.
- The No BG CEO count is one shared reader (`nobgceoOn`, `nobgceoPeople`; `calib_group_nobgceo_on` / `_n`) used by the admin action and the
  mode cases, so the fixture now exercises the real code. Fixture unchanged; case tags `nb-on` and `reads-only` added to cases that exercise them.
- Every lock, unlock, reset and split tag has a hand-written TS mutant (`HAND` in `test/onehr-yearend-2.test.ts`) that must fail a case tagged with it.
- Not yet ported: `calibration_bugroup_lock` (L111820, gated by `cg.lock` L13654+), `_unlock_scope` (L101431) / `calibration_bugroup_unlock`
  (L111877), the `pm_calibration_group_lock_people` route (L105231) and `_pm_calib_resolve` (L100105). Abilities `cg.view`, `cg.fit`, `cg.progress`,
  `gc.progress` exist in LEADER_ABILITIES but no code in this slice gates them.

## Year-End slice 2c
Granted: `cg.lock` (Lock the group) and `cg.view`, in `yearend-permissions.ts`. `calibration_bugroup_lock` (L111820) is ported in
`yearend-calibration-lock-service.ts` (`groupLock`), gated by `cg.lock` (super exempt). `cg.fit`, `cg.progress` and `gc.progress` are NOT gated by
any 2c code. Still to port: `calibration_bugroup_unlock` / `_unlock_route` / `_unlock_scope` (bugrp only), `_pm_calib_resolve` (group, buceo+grp)
and `pm_calibration_group_lock_people`.

## Year-End slice 2c-2: the BU calibration group unlock
`calibration_bugroup_unlock` / `_unlock_route` / `_unlock_scope` (tier bugrp only) is ported in `yearend-calibration-unlock-service.ts`
(`unlockRoute`, `unlockBugrp`, `unlockMailWords`). Super admin only: no `cg.*` ability gates it (403 before anything else, including the
`unlockBugrp` throw). `fresh` and a non-empty `r1_undo` throw "arrives in slice 4"; a malformed `r1_undo` is refused here. Writes (unlock,
Talent Box locks and moves, writes forgotten, refresh axes, section marks, late pass) sit in one begin/commit and roll back when a late-pass check fails.
Still to port: `_pm_calib_resolve` (group, buceo+grp) and `pm_calibration_group_lock_people`.

## Slice 2c-3
`_pm_calib_resolve` (L100105) for tier "group" (a Group Chief's calibration group) and tier "buceo" with a `grp` scope (a BU calibration group)
is ported in `yearend-calibration-resolve-service.ts` (`calibResolve`), with the route gates of `pm_calibration_group_lock_people`
(L105231; `groupLockPeopleRoute`, calling the slice 2 `groupLockPeople`). `cg.view` is the resolver's view check for a calibration group
(`leaderTierAbility(tier,'view',kw)`; no new grants: `cg.fit`, `cg.progress` and `gc.progress` stay out). Order: no active period 404; the
view check, then for a classic POST (not a chat endpoint) the lock / move check; the group or BU group missing 404; not its calibrator
and not super 403; nobody in scope 403. hod, plain buceo and bgceo throw "arrives in slice 4".
Ported as-is: the `method == "POST"` test before the classic check never decides (a GET already answers "view"; tags `rs-post-only`,
`rb-post-only` are equivalent mutants); the `calib_unit_live()` branch is dead, so the business group is the first person's; the window
hook is recorded twice on a successful route (route, then `groupLockPeople`); `split` of the BU group is not ported.

## Slice 3a-i: Talent Box limit settings (OneHR cc994df2)
`yearend-tbox-limits-model.ts` (pure rules: allowance, rules norm/problem, scopes, resolve, parse, audit words) and
`yearend-tbox-limits-service.ts` (the `TbSettingsStore` port over `app_settings`, one batched read per reader, and the writers). Enforcement
and the `ratioRefusal` hook are slice 3a-ii. Held to `fixtures/yearend-3a-cc994df2.json` (293 cases from OneHR's own 27 defs).
Quirks ported as-is: `TB_RATIO_DEFAULT_ON = true` (Chris 18 Nov, default on); `tb_limit_moves_on` / `tb_limit_stars_on` are written "0" and never
read; `get_talent_move_cap()` always returns `(false, 10.0)`; only a missing tick throws (KeyError) in `set_tb_limits` / `set_tb_ratio_scope`;
`_tb_ratio_pct_ok(true)` is 1.0 while `_tb_allow_pct_ok(true)` is null; `_tb_rules_norm` takes negative ints from JSON numbers but refuses negative
strings, accepts 1-6 digit strings and refuses 7; `_tb_limit_figure(null)` says "must be a number", "NaN"/"Infinity" get the range message;
`tb_rules_allow` is 0 for headcount <= 0, falls back to the last rule when none covers it, and is 1 with no rules; a gradeh save stores no `pct`
and the gradeh kind always reads the code's default shares.
Known divergences, untested: `round(x, 9)` ties (Python half-even vs JS) are unreachable in practice; a JSON `3.0` is an integer in JS, a float in Python.
The older `talentMoveAllowance` in `talent-board-model.ts` agrees on ordinary inputs but lacks `round(..., 9)` and the `(pct or 0)` None guard; no older
settings, rules or scopes port exists; the old files are not rewritten.
Equivalent mutants (no TS mutant): `rn-row-len`, `rn-row-type`, `rs-scopes-read`, `sn-shape` (reasons in the test's `EQUIVALENT` table).

## Slice 3a-ii: Talent Box limits enforcement

`yearend-tbox-enforce-model.ts` and `yearend-tbox-enforce-service.ts` port OneHR (app.py @ cc994df2) `_tb_ratio_*`, `tb_ratio_check`, `tb_status_full`, `tb_limit_lock_refusal`, `tb_ratio_bg_lock_refusal`, `tb_limit` and `tb_ratio_move_refusal`. Limits are off until switched on and hard when on; only the `bgceo` tier is gated; the super and chair tiers are exempt. Target arithmetic is half-up (BigInt). Quirks ported as-is: a null period raises in the lock refusal; an unknown curve key raises KeyError. Reads the settings store once per refusal.

## Slice 3b-1: Talent Box Round 2 state and gates

`yearend-tbox-round2-model.ts` (pure rules) and `yearend-tbox-round2-service.ts` (the `Round2Store` port, one batched read per entry point,
`MemoryRound2Store`) port OneHR (app.py @ cc994df2) `_tb_round_*` reads (row, state, unit open, group, label, ctx, locked, released, release hold,
open note, due-on, actor), `_tb_r1_super_move_refusal`, `_tb_r1_gp_take`, `_tb_round_move_gate`, `_tb_round_bgceo_lock_refusal`,
`_tb_round_whole_lock_refusal` and the `_tb_r2_*` helpers. No new grants and no route: the writers are 3b-2, the card builders 3b-3.
Access as ported: only the `bgceo` tier is gated by a round (`round2MoveGate` is `[null, null]` for any other tier, with no read); the super admin
passes a round gate only through its remark; a BG CEO's move is refused while the unit's round is locked, unopened or released.
`round2Hooks` / `round2RemarkReader` in `yearend-talent-move-service.ts` bind the slice-1 hooks to this service.
Quirks ported as-is: `_talent_box_bu_label` joins two units with " and "; `_tb_round_rows_of` fails on an empty member list; `_tb_round_release_hold`
and `_tb_round_actor` pass the PERIOD id as the cycle id to the calibration join; `_tb_r2_cell_key` prints a missing side as "None".
`test/onehr-yearend-3b1.test.ts` holds the TS to `fixtures/yearend-3b1-cc994df2.json` (336 cases). TS mutants for the guard tags are part B.

## Slice 3b-2: Talent Box Round 2 writers

`yearend-tbox-round2-write-service.ts` ports OneHR (app.py @ cc994df2) `_tb_round_seated`, `_tb_round_actual_save`, `_tb_round_open`,
`_tb_round_remind`, `_tb_round_lock` and the helpers `_pat_figure`, `_tb_round_pct`, `_late_reason_error`, with `MemoryRound2WriteStore`.
No new ability and no new grant: every writer is for the super admin only (`isSuper`; anyone else is refused with the ported words, nothing
written). There is no route yet; the screens are 3b-3. Seat reads for the BG CEO path go through `round2Seated`. Opening in `bgceo` mode needs a
seated BG CEO and a due day; a saved actual PAT never moves a band (it only sets the curve after and opens the waiting state).
Quirks ported as-is (see the parity README, 3b-2): a reminder with nobody queued still stamps `reminded_at` but returns false; open calls
`writeSkips` after the commit; a label over 464 characters makes the late-pass reason too long.
`test/onehr-yearend-3b2.test.ts` holds the TS to `fixtures/yearend-3b2-cc994df2.json` (209 cases) and proves 202 of 204 guard tags with TS mutants;
`rm-rows` and `op-notify-fresh` are EQUIVALENT with written proofs.

## Slice 3b-3 part 1: Round 2 fit, Apply all and the Round 2 routes

`yearend-tbox-round2-fit-service.ts` ports OneHR (app.py @ cc994df2) `_tb_round_fit`, `_pat_fit_fingerprint`, `_tb_round_fit_words`,
`_tb_round_fit_apply`, `_tb_fit_apply_core`, `_tb_r1_note` and the `tb_r1_fit_done` writers, with `MemoryRound2FitStore`.
`yearend-tbox-round2-routes-service.ts` ports the eight routes (`admin_tb_round_actual|open|remind|lock`, `admin_tb_lock_for_bgceo`,
`tb_round_suggest`, `tb_round_apply`, `tb_r1_note_dismiss`) as handlers over a request shape; the HTTP binding is not here.
No new ability and no grant. Access as ported: the four `admin_tb_round_*` routes and Lock for the BG CEO need the super admin (signed out
redirects to login, anyone else is a 403); Suggest and Apply need a login only, then the actor check in the service decides (the BG CEO of that
group, or the super admin as an admin view), and the BG CEO's `fit` ability must be on (`leaderTierAbility('bgceo','fit')`, asked through the
`abilityOff` hook). Apply all is one `talentBoxApply` per move, each its own commit, so a refused move never undoes the rest.
`_pm_calib_fit_moves` is a typed hook only: Suggest with AI cannot ship until it is ported. The in-memory `apply_log` exists only in the oracle.
Slice B fix forced by the port: `round2Lock` now asks the Round 2 context after the round-state checks (as `_tb_round_lock` does), so a refused
lock makes no resolve call; `isBgceoOf` in the model is now exported.
`test/onehr-yearend-3b3.test.ts` holds the TS to `fixtures/yearend-3b3-cc994df2.json` (236 cases). TS mutants for the guard tags are part B.
