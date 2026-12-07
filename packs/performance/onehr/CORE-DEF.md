# Performance Core D-F: views, admin page and wiring

Slices A-C (abilities, bands, the 2027 KPI record, the batched read service) are described in `CORE-ACCESS.md`.
This file holds slices D-F, one section each. OneHR cites are `app.py` lines at `cc994df2`.

## Slice D: the views

### Routes
| Route | What | Service call (slice C) | Ability (slice A table) |
|---|---|---|---|
| `/performance/core/my-kpis` | My KPIs page | `myKpis` | `performance.own_kpis.view` (self) |
| `/performance/core/team` | My team page | `myTeam` | `performance.team_kpis.view` (reports) |
| `/performance/core/leader` | Leader page | `leaderView` | `performance.people_status.view` (any reach) |
| `/performance/core/my-kpis/download` | Excel, own | `myKpisDownload` | `performance.own_kpis.download` (self) |
| `/performance/core/team/download` | Excel, team | `teamKpisDownload` | `performance.team_kpis.download` (reports) |
| `/performance/core/kpi-list/download` | Excel, admin | `adminKpiListDownload` | `performance.admin_kpis.download` (widest admin scope) |

- The pages are under `/performance/core/` because `/performance/my`, `/my/kpis`, `/team` and `/leaders` are already taken.
  The three pages are appended to the performance tab's routes in `lib/permissions.ts`, which is a shared registry, appended only.
- No new ability was needed: every gate is slice A's table, applied inside slice C's service. The pages and routes re-derive
  no access. A refusal from the service shows its own words on the page (`CoreRefusal`); a download route answers it with a
  403 in the same words. Any other error is a plain 500 ("The download is unavailable."). A missing session is a 401.
- The admin KPI list **page** is slice E. Slice D gives only its download route.

### What each page shows, and never shows
- **My KPIs**: the person's 2027 lines as stored (No., KPI, description, method, unit, weight, Mid-Year and Year-End
  targets), the 70/20/10 plan, and their own 2026 Year-End band only where the service returns it (released to the person:
  `released_final_band`). The design mirrors OneHR `_s27_card` (app.py 71360) and `_s27_card_kpis` (71323); OneHR's
  `nxt["total"]` there is the sum of weights, not a score.
- **My team**: the line manager's reports with KPI and plan status, each record folded under the name (`details.fold`).
  The band columns appear only when the service returns a band for someone (released to leaders). This follows OneHR
  `leader_role_of` 'lm' (43466).
- **Leader**: one section per reach. Each has a unit table (people, with KPIs, with plan) and, where the reach may read
  records or the service returns bands, the people table. HOD, BU CEO and BG CEO get records (OneHR `kpi_view`: hod 13677,
  bu 13683, bg 13697). A calibrator or Group Chief gets counts and only the bands the service returns, never a record.
- **Never shown**:
  - the Total KPI score. The service's `kpiTotal` is dropped by the page (OneHR CLAUDE.md "the page never computes the Total KPI score").
  - past talent status (OneHR `test_past_talent`; the store never reads it).
  - a band the service withholds.
  - "HR" wording; the empty state says "Group People".
- **Actions**: one `Download` link on the right of the page header (PageHeader actions slot). There are no notes
  restating the page and no browser dialogs.
- **Downloads** are Excel only, with formula-safe cells (slice B `safeCell`). This follows OneHR's admin downloads
  `/admin/export/pm-status.xlsx` (157800) and `/admin/export/no-kpi-lines.xlsx` (157976) and its rule that every download
  is Excel with no formula cells.

### Not yet wired (slice F)
- `notYetWiredPeopleInReach` (`core-views-runtime.ts`) returns an **empty population** until slice F wires the real
  `peopleInReach`. Every signed-in person is given the `employee` role only (`NOT_YET_WIRED_ROLES`).
- So, until slice F:
  - My KPIs works.
  - My team, Leader and the admin download answer with the service's refusal.
  - A team or leader view with the role would list no one.
- The year and history label are fixed in `CORE_VIEW_OPTIONS` (2027; "2026 Year-End").
- Page labels are English constants (`CORE_VIEW_LABELS`), not i18n catalogue keys. This avoids editing six locale files
  while three other branches run in parallel. Moving them into the catalogue is a follow-up.

### Tests
- `test/onehr-core-slice-d-views.dom.test.tsx` renders each page from the real service on a synthetic store. It checks:
  - the lines are shown;
  - there is no total and no kpiTotal value (falsified: printing `kpiTotal` fails it);
  - no band appears while withheld;
  - no talent appears;
  - the wording is "Group People";
  - the Download sits in the header's right-hand slot.
- `test/onehr-core-slice-d-downloads.test.ts`, for each route, checks:
  - the route passes only its service function;
  - a 403 in the service's words without the ability (falsified: a gate-less function hands the same viewer a file);
  - the file comes through the service's store reads;
  - no formula cells, and a `=1+1` KPI name comes out inert;
  - a 401/403/500 for no session, no employment and other errors, and a safe header filename.
