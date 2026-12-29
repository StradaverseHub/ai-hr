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
  `lib/permissions.ts` registers them as `performanceCore` (the three pages) and `performanceCoreKpiList`, so the own-data
  sweep probes Core's own readers.
- No new ability was needed: every gate is slice A's table, applied inside slice C's service. The pages and routes re-derive
  no access. A refusal from the service shows on the page (`CoreRefusal`) in the reader's language; a download route answers
  it with a 403 in the same words. Any other error is a plain 500 ("The download is unavailable."). A missing session is a 401.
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
  - the Total KPI score. The service's `kpiTotal` is dropped by the page (OneHR rule "the page never computes the Total KPI score").
  - past talent status (OneHR `test_past_talent`; the store never reads it).
  - a band the service withholds.
  - "HR" wording; the empty state says "Group People".
- **Actions**: one `Download` link on the right of the page header (PageHeader actions slot). There are no notes
  restating the page and no browser dialogs.
- **Downloads** are Excel only, with formula-safe cells (slice B `safeCell`). This follows OneHR's admin downloads
  `/admin/export/pm-status.xlsx` (157800) and `/admin/export/no-kpi-lines.xlsx` (157976) and its rule that every download
  is Excel with no formula cells.

### Wired in slice F
- `coreViewsRuntime` now takes the viewer's roles and `peopleInReach` from slice F's intake (`core-intake-store.ts`); see
  "Slice F" below. My team, Leader and the admin list answer for the people who hold those roles.
- The year and history label are fixed in `CORE_VIEW_OPTIONS` (2027; "2026 Year-End").

### Languages
- Every word on the four pages, the correction form and Help is a `performanceCore` message in `messages/<locale>.json`
  (en, zh, ms, ta, th, vi). Companies and groups are named through the organisation tokens, following board 3c752416: a
  BU CEO heads a company (`[[role.legalEntityCeo]]`), and OneHR's business group is the group at the top (`[[groupRoot.one]]`).
- The services keep their fixed English refusals. `app/performance/core/refusal-words.ts` maps each one to its message; a
  sentence that is not listed is shown as written, and the test below fails until it is listed.
- What a person typed (KPI names, descriptions, units, plans, CSF labels) is shown as stored. The Excel files stay in English.

### Tests
- `test/onehr-core-slice-d-views.dom.test.tsx` renders each page from the real service on a synthetic store. It checks:
  - the lines are shown;
  - there is no total and no kpiTotal value (falsified: printing `kpiTotal` fails it);
  - no band appears while withheld;
  - no talent appears;
  - the wording is "Group People";
  - the Download sits in the header's right-hand slot.
- `test/onehr-core-languages.dom.test.tsx` draws every page, the correction dialog and Help in each language; a missing word
  fails, and so does an English sentence left in another language or a service refusal with no message.
- `test/onehr-core-slice-d-downloads.test.ts`, for each route, checks:
  - the route passes only its service function;
  - a 403 in the service's words without the ability (falsified: a gate-less function hands the same viewer a file);
  - the file comes through the service's store reads;
  - no formula cells, and a `=1+1` KPI name comes out inert;
  - a 401/403/500 for no session, no employment and other errors, and a safe header filename.

## Slice E: admin and help

### Admin KPI list (`app/performance/core/kpi-list/`)
- The page reads slice C's `adminKpiListPage` and nothing else, mirroring OneHR's admin people list and each person's KPI
  page (`admin_person_kpi`, app.py:141998 at cc994df2).
- It loads one page of people at a time (25, 50, 100 or 200; keyset paging, ADR 0181), in the People directory's order: name,
  then employment id. `core-kpi-list-store.ts` finds the page in SQL from the companies the admin's grant covers
  (`adminCompanyIds` in `core-intake.ts`, the same rule `peopleInReach` applies), so it never loads the HR master.
- "Search in" is a GET form (`?q=`): the database searches the whole list by name, Employee ID or department. The table scrolls inside itself (`max-h-[28rem] overflow-y-auto`).
  Download sits on the right of the header and goes to `/performance/core/kpi-list/download` (slice D's route); it always
  holds the whole list, never only the page or the search.
- It shows no Total KPI score, no past talent status and no Reopen. It reuses slice D's `PeopleTable`, so a 2026 band
  shows only where the viewer holds `admin_history.view`.
- Who can use it: the list and its Download for the super admin (tenant),
  BG admin (business group) and BU admin (unit), view only, from slice C's `admin_kpis.view` scopes. Only the super
  admin sees the correction form.

### Super admin correction (`core-admin-correction.ts`, `kpi-list/actions.ts`, `kpi-list/correction-form.tsx`)
- Only the super admin corrects another person's KPI record: `kpi_record.correct` through slice B's `correctionRefusal`
  (OneHR `_kpi_mod_edit_ok`, app.py:141956). The server action checks the ability before any read.
- The person is picked from the people on the page shown, never typed (`_admin_list_choice`, app.py:142503); the list's search
  brings anyone else, and the form says so when nobody on the page has a record. The server takes
  only an employment in that list that has a record, and refuses a line or plan that is not that person's.
- The value before is read from the database, never posted. A weight stays 0-100 (app.py:134174 / 134217), with at most
  2 decimals; a target has at most 4: what the column would round is refused, so the audit says what is stored. An order
  is a whole number from 1 to 999 not used by another line of the same year. New text is screened as the reason is. The
  record is locked while it is corrected, so two corrections at once each audit the true value before.
- A reason is required for a method or unit change (as OneHR); any reason is at most 300 words, screened by `storedTextRefusal`. Each correction writes ONE
  `onehr_kpi_correction` row (`correctionAudit`) in the same transaction as the change.
- Method is `more` or `less`; the unit comes from OneHR's list or is the line's current one, and a set unit cannot be
  cleared. A line holding a unit's KPI takes a new weight only.
- The form confirms in the app's own dialog (`ConfirmSubmit`), naming the person and the field. Its button is
  "Correct", red; where a reason is required it stays disabled until one is typed. The form redraws the page itself after a save.

### Help's fixed answers (`core-help.ts`, `core-help-panel.tsx`, `layout.tsx`)
- Help's answers are fixed words, never a model.
- **What the pages show** is `CORE_PAGE_HELP`: up to five questions a page about what that page does today (who sets the KPIs,
  who is in the list, how to search, who can correct, what the download holds). The words are the `performanceCore.help`
  messages. When a page gains or loses something, change its list in the same pull request.
- **OneHR's own lists** (`HELP_QA` / `HELP_LISTS`, `_help_items` app.py:27396, `_help_mine_kpi_keys` app.py:26321) stay ported
  in the same file as `coreHelpList`, for the check-in, moderation and admin screens. No page shows them: they answer
  about saving results, attaching files and OneHR Agent, which these pages do not have.
- `layout.tsx` wraps the Core pages in `CoreFrame`, which puts the list for the page in the left panel: My KPIs, My
  team and the admin KPI list. The Leader page has none, as OneHR has no Help list for it. No slice D page was edited.
- Staff text never mentions Reopen. `core-help.ts` has no imports.

### Tests
- `test/onehr-core-slice-e-help.test.ts` checks:
  - each page's questions have words in all six languages and name nothing the pages do not have;
  - parity with `scripts/onehr-parity/fixtures/slice-e-cc994df2.json` (OneHR's own `_help_items` /
    `_help_mine_kpi_keys`), equal words;
  - falsification of the dedupe, the cap and the swap;
  - no Reopen, HR or HRBP in the staff lists;
  - zero AI egress or `fetch` calls through spies, with a falsification showing the spies catch a call.
- `test/onehr-core-slice-e-correction.test.ts` (23) checks the writer and the server action's body. Each guard is
  falsified: no ability, no reason, over 300 words, injection text, out of reach, another person's line, a weight over
  100, and an order clash. On every refusal nothing is written; on success there is exactly one audit row.
- `test/onehr-core-slice-e-admin.dom.test.tsx` checks:
  - Search in as a GET form, the pager's place, the scroll class, and Download's place and link;
  - no total, talent or Reopen;
  - the form only for the super admin, and the person as a select limited to people with a record;
  - the dialog naming the person, with a red Confirm that is disabled until a reason is typed;
  - Help in the left panel.
- `test/onehr-core-read-budget.test.ts` runs the pages and `correctKpiRecordAction` on a real Postgres under RLS, with
  migration 10710's tables: who reads what, the write rules, and the transactions and statements of each. It walks the KPI
  list forwards and backwards for each kind of admin and compares it with the full reader, and proves the search.

### Decided (under the standing rule in `CORE-ACCESS.md`)
- The admin KPI list is for super, BG and BU admins; BG and BU admins view only; the correction is super admin only.
- A correction asks a reason only for a method or unit change (`reasonRequired`, as OneHR); any reason given is still
  capped at 300 words and screened.
- The Help hint reads "Not here? Ask Group People." on every page, since these pages have no chat.
- OneHR's lock on a person's KPI record once their result is released comes with the Year-End release slice.

## Slice F: intake, line changes and the OneHR extract

### Who a viewer reaches (`core-intake.ts`, `core-intake-store.ts`)
- One snapshot a request: seven queries (companies, employments, live departments, administrative reporting lines, HOD
  links, leader seats, calibration group members), each tenant filtered on top of RLS and live on today's MYT date.
  Every reach is then worked out in memory, never a query a person.
- Mirrors OneHR at cc994df2: `leader_role_of` (43466, order admin > bgceo > group > buceo > hod > lm, never oneself),
  `hod_has_role` (a calibrator or CEO holds no HOD role and reaches no department), `is_buceo_of`, `is_bgceo_of`,
  `calibration_group_of`, `bg_scope`. A line manager or HOD may sit in any business group.
- Admin grants come from ai-hr's `role_assignment` the way `app.onehr_admin` (0529) reads them (`hr_admin`,
  `super_admin`, `performance_comp_partner`): a tenant-wide `super_admin` = super admin; a grant on a group node = BG
  admin; a grant on a unit = BU admin of it and the units under it; a tenant-wide grant of any other role = nothing.
  Admins are view only; the correction stays super only.
- A business group is the top of the company tree (a unit under a unit still belongs to its group).
- A BG CEO seat covers the companies directly under its own (and its own, when that is a group node), exactly as `main`'s
  `app.onehr_leader_role` answers. In a deeper tree it reaches neither the group above nor the level below that. OneHR has
  no deeper tree; where it would reach a sub-unit too, Core keeps `main`'s narrower answer.
- A person with two employments never appears in their own lists under the other one, and cannot correct it.
- Identity is the exact Employee ID: case-sensitive, no trim, never a prefix; a code on two employments resolves to nobody.

- A reach is read for one basis, never both: a leader page asks for the people of the viewer's seats, the admin list for
  the people of their admin grant (`ReachBasis`). A BU CEO of one unit who is BU admin of another gets the first only on
  the Leader page and the second only on the KPI list. A band is read as an admin only for a person inside the grant.

### Deviations and open questions
- **The company tree is read from `company.parent_company_id`**, not from the published organisation mapping `main`'s admin
  functions follow. Where the two differ an admin's list can miss people, and row-level security still hides anyone `main` hides.
- **The Excel download and the correction still read the whole scope** in a fixed number of statements; the KPI list page reads
  one page. To settle for the correction, which needs one person only, before Core is switched on for a large tenant.
- **Tenant-wide `hr_admin` / `performance_comp_partner`** (no company): OneHR has no admin between the super admin and a
  BG admin, so this grant gives **no Core admin reach**: no admin role, no rows, no correction. Decided
  under the standing rule (least access where OneHR has no equivalent).
- ai-hr's admin is also an employee, so `leader_role_of` answers 'admin' only inside the admin's grant; outside it the
  leader relations apply. OneHR's admin is a separate login.
- OneHR's BU calibration groups (`bu_groups_of_person`) have no ai-hr table yet: no Calibrator (CG) role comes from the
  HR master.

### Line changes (`core-line-follow.ts`)
- Ports `_line_norm`, `_line_changed`, `_line_change_plan`, `LINE_FOLLOWERS` and `LINE_COPY_COLUMNS`. Core stores no
  relationship (line manager, HOD and seats are read live), so there is no follower today and a line change moves
  nothing stored. `lineChangesOfEvent` maps ai-hr's reporting-line, HOD and leader-seat events to OneHR change rows;
  `followLineEvents` follows each event once per tenant. ai-hr has no event subscriber yet, so nothing calls it live.
- The copy-column lint (`test/onehr-core-slice-f-line-follow.test.ts`) fails a new Core column holding an employment or
  user id until it is registered.

### The OneHR extract (`core-intake-import.ts`, `scripts/onehr-core-extract.ts`)
- Reads a OneHR SQLite COPY read only (refuses the live database file name), one query a table, never a name, email
  or remark. Writes slice B's import file: the 2026 released final bands from `result_pins` (Mid-Year and Year-End;
  never talent; no KPI total) and the 2027 KPI lines of done settings (`approved`, `plan_saved`) in `PM_LINE_ORDER`.
- The leader release date comes only from a `leader_releases` row; with none it is null, so a leader who needs that
  release never sees the result.
- A release with no pin (OneHR would work the band out live) is held and counted, never guessed.
- OneHR's times are UTC text with no zone; `onehrInstant` reads them as UTC whatever the machine's own zone.
- Loaded in batches of 1,000 rows. A second load adds nothing already held, a line the super admin has moved included
  (unique by its OneHR source as well as by its place).
- **Known gaps**: the extract does not work out which KPIs are BU-level, so every loaded line says "BU-level: No" and
  shows no BU tag; and it does not carry the 70-20-10 plan, so a loaded person shows no plan.
- Tested on synthetic SQLite files only. Running it on a copy of OneHR's data is a later step with its own approval.

### Tests
- `test/onehr-core-slice-f-intake.test.ts`, `-line-follow.test.ts`, `-import.test.ts`, `-parity.test.ts` (the parity
  cases come from OneHR's own code on synthetic rows).
- `loadIntakeSnapshot` runs on a real database in `test/onehr-core-read-budget.test.ts`. `loadCoreImport` runs
  there too, as the owner, on a file larger than one statement can take; nothing calls it live yet.

### Leader seats and row-level security (10990: written, awaiting review)
- `app.visible_employment_ids()` still has no arm for `performance_leader_seat`, `performance_calibration_group_member`
  or `performance_hod_assignment`, and no policy changes. The Leader pages that read the HR master directly are as
  narrow as before.
- `app.onehr_seat_people()` (10990) answers, for the signed-in person only, directory facts of the people their own
  seats cover. Only the people link reads it (`people-link.ts`). Do not use it elsewhere before its access review.
- It gives no line manager of a covered person, and no pay, documents or other record.
