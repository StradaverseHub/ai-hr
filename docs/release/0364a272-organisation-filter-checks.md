# 0364a272 release checks: organisation filter labels (board 17f71a3a)

Board item 17f71a3a ("Customise Organisation Hierarchy Labels and Add Business Group as a System Category
Filter", plan revision 1, approved 16 Dec 2026) asks for two things: the Business Unit / Business Group
names, and a Business Group filter. Its approved plan delivers both through board item 0364a272, so there
is no separate build. This file is that plan's only deliverable.

When 0364a272 is built, its leftover scan and its rendered checks must cover every filter label below.
Then none of them can keep an old organisation name after the switch.

Status when written (16 Dec 2026):
- 0364a272 is at plan revision 2, waiting for the reporter's approval. Its build_ref is claude/0364a272-release.
- 17f71a3a stays approved on the board until 0364a272 ships. Close 17f71a3a with 0364a272's release, citing this file.

Level codes follow `lib/organisation-names.ts`:
- `legalEntity` is a company row. Today it is called "Company"; after 0364a272 it is called "Business Unit".
- `businessGroup` is a `business_unit` system label, meaning a group of companies. Today it is called
  "Business unit"; after 0364a272 it is called "Business Group".
- `groupRoot` is the top level. After 0364a272 it is called "Group".

## Filter labels to tokenise and check

The keys are in `messages/en.json`, and the same keys exist in the other five locales. Render sites were
read on 5b28bfff01. Where a site is marked "confirm", the 0364a272 builder must confirm from the code what
the control actually filters before choosing the token.

| Message key | English today | Rendered at | Lists | Token after 0364a272 |
|---|---|---|---|---|
| `personnelOrganisationFilters.businessUnit` | Business unit | `app/admin/personnel/page.tsx`, filter `bu` | business_unit labels | `[[businessGroup.one]]` |
| `personnelOrganisationFilters.missing_business_unit` | Missing Business unit | `app/admin/personnel/page.tsx`, quality filter | employments without a business_unit label | uses `[[businessGroup.one]]` |
| `leave.filters.businessUnit` | Business unit | confirm | confirm | `[[businessGroup.one]]` if it lists business_unit labels |
| `org.filters.businessUnit` | Business unit | `app/org/filters.tsx`; also the export header in `app/org/export/route.ts` | `businessUnitId` | `[[businessGroup.one]]` |
| `payroll.transactions.fixed.filterBusinessUnit` | Business unit | confirm (namespace used by `app/payroll/transactions/fixed/*`) | confirm | `[[businessGroup.one]]` if it lists business_unit labels |
| `payroll.transactions.individual.businessUnitFilter` | Business unit | `app/payroll/transactions/individual/txn-workspace.tsx` | `businessUnitId` | `[[businessGroup.one]]` |
| `employeePanel.filterBusinessUnit` | Business unit | `components/collapsible-employee-panel.tsx` | `businessUnitId` | `[[businessGroup.one]]` |
| `onehr.led.filterCompany` | Business unit | `app/performance/onehr/led-people.tsx`, Business Group leader tab | companies (`packs/performance/onehr/release-service.ts`, filter key `company` on tab `bg`) | **`[[legalEntity.one]]`**, not businessGroup |
| `rewardsConfig.filters.unit` | Business unit | confirm (namespace used by `app/rewards/review-list.tsx` and `app/rewards/approvals/page.tsx`) | confirm | `[[businessGroup.one]]` if it lists business_unit labels |
| `rewardActivity.filters.businessUnit` | Business unit | `app/rewards/activity/page.tsx` | `data.businessUnits` | `[[businessGroup.one]]` |
| `rewardDataCentre.erCases.filters.businessUnit` | Business unit | `app/admin/rewards/data-centre/er-cases-view.tsx` | confirm | `[[businessGroup.one]]` if it lists business_unit labels |
| `roster.filterBusinessGroup` | Business Group | `app/roster/page.tsx`, filter `bu` | business_unit labels | `[[businessGroup.one]]` |
| `admin.systemLabels.category.business_unit` | `[[businessGroup.other]]` | System Labels, Categories | — | already tokenised; check that it renders "Business Groups" |

Two traps to avoid:
- `onehr.led.filterCompany`: its key says company and its text says "Business unit". It filters companies,
  so today's text is wrong for today's names and only matches by accident after the switch. Tokenise it to
  the legal-entity term so it follows the catalogue.
- `roster.filterBusinessGroup` already reads "Business Group", but the text is typed in directly. It will not
  follow the catalogue unless it is tokenised.

## Rendered checks (from 17f71a3a's approved plan)

Run these on fictional data after the 0364a272 switch:
1. People > Personnel Management, filter panel:
   - "Business Group" lists the tenant's business_unit labels;
   - selecting one filters the list;
   - clearing it restores the unfiltered list;
   - the top-level filter reads "Group";
   - the other filters keep working, alone and together.
2. System Labels, Categories: the business_unit category reads "Business Groups".
3. Every row in the table above renders the new name on its screen. For an export, check the export
   header (Organisation export).

No organisation records, codes, relationships, permissions or processes change under 17f71a3a.
