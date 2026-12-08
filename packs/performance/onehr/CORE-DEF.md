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

## Slice E: admin and help

### Admin KPI list (`app/performance/core/kpi-list/`)
- The page reads slice C's `adminKpiList` and nothing else, mirroring OneHR's admin people list and each person's KPI
  page (`admin_person_kpi`, app.py:141998 at cc994df2).
- "Search in" filters the people in place. The table scrolls inside itself (`max-h-[28rem] overflow-y-auto`).
  Download sits on the right of the header and goes to `/performance/core/kpi-list/download` (slice D's route).
- It shows no Total KPI score, no past talent status and no Reopen. It reuses slice D's `PeopleTable`, so a 2026 band
  shows only where the viewer holds `admin_history.view`.
- Who can use it (assumed, to go to Chris before deploy): the list and its Download for the super admin (tenant),
  BG admin (business group) and BU admin (unit), view only, from slice C's `admin_kpis.view` scopes. Only the super
  admin sees the correction form.

### Super admin correction (`core-admin-correction.ts`, `kpi-list/actions.ts`, `kpi-list/correction-form.tsx`)
- Only the super admin corrects another person's KPI record: `kpi_record.correct` through slice B's `correctionRefusal`
  (OneHR `_kpi_mod_edit_ok`, app.py:141956). The server action checks the ability before any read.
- The person is picked from the admin's own list, never typed (`_admin_list_choice`, app.py:142503). The server takes
  only an employment in that list that has a record, and refuses a line or plan that is not that person's.
- The value before is read from the database, never posted. A weight stays 0-100 (app.py:134174 / 134217). An order is
  a whole number from 1 not used by another line of the same year.
- A reason is always required, at most 300 words, screened by `storedTextRefusal`. Each correction writes ONE
  `onehr_kpi_correction` row (`correctionAudit`) in the same transaction as the change.
- The form confirms in the app's own dialog (`ConfirmSubmit`), naming the person and the field. Its button is
  "Correct", red, and stays disabled until a reason is typed.

### Help's fixed answers (`core-help.ts`, `core-help-panel.tsx`, `layout.tsx`)
- Help's answers are fixed words, never a model, mirroring `HELP_QA` / `HELP_LISTS` and `_help_items` (app.py:27396:
  dedupe, unknown keys skipped, at most `HELP_LIST_MAX` = 5).
- `_help_mine_kpi_keys` (app.py:26321) swaps `kpi_agent` for `kpi_nr` past the KPI Not-relevant gate. The pages pass
  `nrGate: false` until the Not-relevant port lands.
- `layout.tsx` wraps the Core pages in `CoreFrame`, which puts the list for the page in the left panel: My KPIs, My
  team and the admin KPI list. The Leader page has none, as OneHR has no Help list for it. No slice D page was edited.
- Staff text never mentions Reopen. `core-help.ts` has no imports.

### Tests
- `test/onehr-core-slice-e-help.test.ts` (11) checks:
  - parity with `scripts/onehr-parity/fixtures/slice-e-cc994df2.json` (OneHR's own `_help_items` /
    `_help_mine_kpi_keys`), equal words;
  - falsification of the dedupe, the cap and the swap;
  - no Reopen, HR or HRBP in the staff lists;
  - zero AI egress or `fetch` calls through spies, with a falsification showing the spies catch a call.
- `test/onehr-core-slice-e-correction.test.ts` (16) checks the writer and the server action's body. Each guard is
  falsified: no ability, no reason, over 300 words, injection text, out of reach, another person's line, a weight over
  100, and an order clash. On every refusal nothing is written; on success there is exactly one audit row.
- `test/onehr-core-slice-e-admin.dom.test.tsx` (8) checks:
  - Search in, the scroll class, and Download's place and link;
  - no total, talent or Reopen;
  - the form only for the super admin, and the person as a select limited to people with a record;
  - the dialog naming the person, with a red Confirm that is disabled until a reason is typed;
  - Help in the left panel.
- `scripts/onehr-parity/tests/test_slice_e.py` re-derives the fixture and kills five mutants of OneHR's code.
- Needs a database, not run here: `createDrizzleCorrectionStore`. The update and audit insert run in one tenant
  transaction under RLS.

### Open questions for Chris
- Who can use the list (super, BG and BU admins, view only) and the correction (super admin only): confirm before deploy.
- OneHR locks a person's KPI record once their result is released; that lock is not ported, as the release lives in a
  later slice.
- The Help hint keeps OneHR's "Ask OneHR Agent in the chat on this page", but the Core pages have no chat yet.
- Until slice F, `coreViewsRuntime` gives only `employee`, so live admins are refused on the list.
