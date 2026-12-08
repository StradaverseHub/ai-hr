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
