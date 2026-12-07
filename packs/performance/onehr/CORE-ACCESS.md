# Performance Core access (slice A) and its ADR-0135 mapping

`core-permissions.ts` is the pack-local permission table for the Feb 2027 launch views. It is the only place a
Performance Core ability is granted. It is built so that moving onto ADR-0135 (configurable access) later is a
1:1 translation, not a redesign.

| Here | ADR-0135 | Notes |
|---|---|---|
| `CoreRole` with `ROLE_SOURCE = 'grant'` (super admin, BG admin, BU admin) | A default **group**; the admin's assignment is a **membership** with its company scope | BG/BU admin grants carry no write capability. |
| `CoreRole` with `ROLE_SOURCE = 'seat'` or `'hr_master'` (leaders, LM, employee) | No group. Resolved through the **relationship helpers** (reporting line, HOD, seats) | ADR-0135 keeps relationship authority out of configurable grants; a grant never manufactures a seat or a line. |
| `CoreAbility` (`performance.<thing>.<verb>`) | A **capability** published under `Performance/<thing>/<verb>` | One capability per ability; `write` abilities need fresh actor ceiling and revision CAS on the ADR-0135 side. |
| A row `[ability, scope]` in `CORE_PERMISSIONS` | A **grant** of that capability to the group, scope kind as given | `scopesFor` is the union of grants, as ADR-0135's positive grants combine. |
| (none yet) | An **individual override** (an explicit denial wins) | Not used at launch. When the table moves, a denial is added there, never here. |
| `CoreScope` | The grant's scope, intersected with the membership's company scope | `self`, `reports`, `department`, `calibration_group` are relationship scopes; `unit`, `business_group`, `tenant` are company scopes. |

**Standing rule** (Chris, 7 Dec 2026: "Yes, everything follows our setting in OneHR"): every "who sees what" in this
port mirrors OneHR's current setting, and each grant in `CORE_PERMISSIONS` carries a comment naming the OneHR code it
mirrors (app.py at `cc994df2`).

Fixed rules (held by `test/onehr-core-slice-a.test.ts`):

- Only the super admin writes; BG and BU admins are view only.
- Their people's final results (`performance.people_history.view`) go to every leader OneHR's `leader_role_of` names:
  line manager (reports), HOD (department), BU CEO (unit), calibrator (calibration group; OneHR counts them as the BU
  CEO), BG CEO (business group), Group Chief (calibration group). Each read goes through `leaderSeesFinal` (OneHR
  `leader_sees_final`): the BG CEO and Group Chief at once, the others once released to leaders. Bands and KPI totals
  only; past talent status is never shown.
- 2027 KPIs and plans (`performance.people_kpis.view`): HOD, BU CEO, BG CEO only (OneHR `hod/bu/bg.kpi_view`). Group
  Chiefs and calibrators get none: OneHR has no `gc.kpi_view` or `cg.kpi_view`.
- Every role has Help.

Where the roles come from:

- **Participation** (`core-participation.ts`): OneHR `participation()` / `idp_participation()` at `cc994df2`, held to
  `scripts/onehr-parity/fixtures/slice-a-cc994df2.json`, which `scripts/onehr-parity/slice_a.py` derives by running
  OneHR's own code on synthetic rows.
- **Seats** (`core-seats.ts`): OneHR `_hod_seat_kinds`, `hod_has_role`, `gradeh_hod_has_role`, `calibration_tier_of`,
  `_review_bg_leader`, held to the same fixture.

Decided (Chris, 7 Dec 2026, "Yes, everything follows our setting in OneHR"): a line manager reads their reports'
released results as in OneHR; Group Chiefs and calibrators get no 2027-KPI view.

## Slice B: the record and the history (core-kpi-record.ts)

- 2027 KPI record: read by the person (own_kpis, self), their line manager (team_kpis, reports), HOD / BU CEO / BG CEO
  (people_kpis) and admins in scope (admin_kpis). Written only by `performance.kpi_record.correct` (super admin), with a
  required reason of at most 300 words, screened by `storedTextRefusal`, and one `onehr_kpi_correction` row.
- 2026 history (`historyBandFor`): the person through `releasedFinalBand` only; a leader through `leaderSeesFinal`; an
  admin in scope as OneHR's 'admin' (at once, `_LEADER_SEES_AT_ONCE`). Never talent.

## Slice C: the read service (core-read-service.ts)

- My KPIs (own_kpis, self): the record, and their own 2026 bands only once released to them.
- My team (team_kpis, reports): the reports' records; their bands once released to leaders (`leaderSeesFinal` 'lm').
- Leader (people_status per seat reach): each unit's counts (people, with a 2027 record, with a plan), never a result;
  the people's records only where the seat has people_kpis (HOD, BU CEO, BG CEO); bands through people_history.
- Admin KPI list (admin_kpis, widest of tenant / business group / unit): records, and results in scope at once, as
  OneHR's 'admin' (`_LEADER_SEES_AT_ONCE`, app.py 43292). Decided by Max on 8 Dec 2026 under the 7 Dec rule; slice A's
  ability text, which said "released results only", now says this.
- Downloads: own_kpis / team_kpis / admin_kpis `.download`, each through the matching view, cells through `safeCell`.
