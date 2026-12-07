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

Fixed rules (held by `test/onehr-core-slice-a.test.ts`): only the super admin writes; BG and BU admins are view only;
leaders see status and their people's 2027 KPIs and plans, never another person's result; every role has Help.

Where the roles come from:

- **Participation** (`core-participation.ts`): OneHR `participation()` / `idp_participation()` at `cc994df2`, held to
  `scripts/onehr-parity/fixtures/slice-a-cc994df2.json`, which `scripts/onehr-parity/slice_a.py` derives by running
  OneHR's own code on synthetic rows.
- **Seats** (`core-seats.ts`): OneHR `_hod_seat_kinds`, `hod_has_role`, `gradeh_hod_has_role`, `calibration_tier_of`,
  `_review_bg_leader`, held to the same fixture.

Open for Max/Chris (not decided here): whether a line manager sees a report's released 2026 result at launch (not
granted), and whether a Group Chief or a Calibrator sees their people's 2027 KPIs (OneHR has no `gc.kpi_view` or
`cg.kpi_view`, so not granted).
