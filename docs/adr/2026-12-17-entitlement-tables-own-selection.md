# Entitlement tables own their selection; overlaps refused at configuration (board 16282297)

Date: 17 December 2026. Status: phase A built on branch `claude/entitlement-selection-16282297` for review; phase B (the
new-type set-up flow, decision 8) built on `claude/entitlement-setup-16282297-b`, stacked on 030d6d8d's leave
categories. Migration: `10040_entitlement_selection_members` (journal index 13440); phase B adds none. Not installed. The approved plan on board item 16282297 (revision 2) is the requirement. This record grants no deployment
authority.

## Context

A leave type's Entitlement tab listed its entitlement tables, and under them a separate list of "benefit schemes"
(`entitlement_eligibility_rule` rows): each scheme picked employees by filters and pointed at one table. An employee two
schemes matched silently received the most specific one (`beatsEligibility`), and nothing on screen said so. The
reporter asked for each table to carry its own employees, chosen by filters or by name, and for an employee in two
tables of the same leave type to be shown and refused, never decided quietly.

## Decision

1. **One owner.** `entitlement_eligibility_rule` stays the owner of "who is in a table". A table's selection is its
   rule, named after the table. New column `selection_mode`: `'criteria'` (every existing rule, by the column default)
   matches by its criteria as before; `'named'` matches the employees listed for that rule **version** in the new table
   `entitlement_eligibility_member`. A named rule's `criteria` holds only its employees' companies, so the rule's
   existing company-scoped write policy (0409) still applies. An empty named selection is refused.
2. **Versioned like every rule edit.** A save replaces the selection in place when the rule has not started (or started
   today), and otherwise closes it today and starts a new version with its own members, so closed years keep resolving
   against the people they named. A table with several legacy rules keeps one; the others stop on the same day.
3. **The resolver is unchanged for criteria rules.** `buildTemplateEntitlementResolver` reads a named rule's members in
   one set-based statement, only when a named rule is in play, and asks each named rule the same
   `resolveOrgCriteriaTargets` question narrowed to its members. A named rule ranks above every criteria rule
   (`NAMED_SELECTION_SPECIFICITY`); since overlaps are refused, this only decides legacy overlaps. `updateEligibilityRule`
   and the approval template's rule picker refuse named rules.
4. **Overlaps are refused at configuration.** `checkEntitlementTableOverlap` reads every table's selection of a leave
   type as at a date in two statements: the configuration, then one UNION ALL (one branch per rule, the resolver's own
   predicate `orgCriteriaPredicate`) grouped by employee having more than one table. The default table is a fallback,
   never a selection and never a conflict. Saving a selection, and the Entitlement tab's Save, run it inside the saving
   transaction and refuse with `OverlappingEntitlementSelectionError`, naming the employees and the tables. Nothing
   moves anybody between tables; HR decides. This supersedes silent most-specific-wins for new writes; the ranking
   stays as the runtime fallback for configurations made before this. The check, and each table's View list, read the
   active employments of the companies the administrator may view on the directory, once per statement (the panel's
   own scope). Employment's row security asks per-row authority functions of rows outside those companies, which cost
   a one-company administrator 2.6 s on the 5,000-employment fixture when the check read employment once per branch.
5. **Drift is reported.** Leave configuration health gains `employees_in_several_tables` (warning), from the same check
   as at today, measured by the Entitlement tables loader.
6. **The Location axis returns as `workLocationIds`** (`assignment.location_id`, as at the date), because the panel
   filters by Location. This partly reverses ADR-0086 step 5: the retired key `locationIds` stays inert, so every stored
   criteria object resolves exactly as before. The approval template matrix cannot express it, so a rule using it is
   refused there (the safe direction). The field is offered where the screen passes the work locations: the
   entitlement tables, Adjust Entitlement and Generate Entitlement. Profile request routing does not offer it, because
   its decision fingerprint records the assignment without the location, so a move between locations would not be
   seen as a change; offering it there is a separate change.
7. **The screen.** On the leave type's Entitlement tab, table cards replace the Benefit schemes list: tiers, "Eligible
   employees: N", how they are chosen, Select Eligible Employees, View list, and "Use for anyone not in another table"
   (the default table, still `leave_type.default_entitlement_template_lineage_id`). The selection panel searches and
   filters on the server in keyset pages; "Select all filtered" is sent as the filter and applied in SQL, so the
   browser never holds every employee. It lists only employees of companies the administrator may view on the
   directory (`app.access_workforce_companies('workforce.view')`). Every action asks `requireAdmin()`.
8. **A new leave type is set up in three steps (phase B).** RETIRED on 26 December 2026 (board ef42c78b): a new type opens
   on the same screens as any other ([Leave Configuration](2026-12-18-leave-configuration-tabs.md), last amendment). As it was:
   "+ Add New Leave" (030d6d8d's dialog) creates the type and
   continues into 1 Basic Leave Info, 2 Entitlement Tables, 3 Review, under one step bar. The set-up is drawn by the
   leave type screen itself while its address carries `?setup=<id>&step=basic|tables|review` (lib/leave-type-setup.ts),
   so it adds no route, permission, menu row or leave-configuration map entry, and sits behind the screen's own
   `requireAdmin()`. The step lives in the address, never in browser storage. Each step saves through the type's own
   writers before it moves on: Step 1 posts the first tab's cards (identity and visual, leave cycle, visibility,
   payroll impact) through `saveLeaveTypeTabAction` after the code check; Step 2's table form posts to the Entitlement
   tables writers with `setupLeaveTypeId`, which returns there; Step 3 reads `reviewLeaveTypeSetup` (the type's open
   tables, one per lineage, and the overlap report for this type, in one transaction). So Back and Next show what was
   saved, and leaving part-way keeps the type with whatever was saved, where its notice says it has no table.
   **Complete writes nothing**: `completeLeaveTypeSetup` re-reads the Review on the server and refuses while a table has
   no name, a tier has no days, a non-default table in force holds nobody, or anybody is in two tables; the button is
   greyed out for the same reasons. The employees in no table are a warning with their own list
   (`listLeaveTypeUncoveredEmployees`, the same population and scope as the check's count); the default table takes
   them and never blocks. A type with no table yet may be completed: the plan's list does not include it, and the
   leave type's notice already says so.

## Consequences

- The Benefit schemes list and the default-table select stay in source behind `showBenefitSchemes` (now default off).
  Phase B leaves them there: r270 and r369 pin the gate, so deleting them is a separate clean-up that rewrites those
  pins. The Entitlement tables tab keeps its grid; its Covers cell says "Named employees
  only" for a named selection instead of printing the companies.
- A selection applies from today (or the table's first day, if later). A table whose first version starts in the future
  has no card until it is in force.
- An administrator whose companies do not cover a named table's employees cannot change that table.
- The Entitlement tab's Save is refused while any employee is in two of the type's tables, including overlaps that
  existed before this change; the list above the cards links to each table's selection.
- The set-up's other first-tab settings (AI sensitivity, placement and the employee self-service view) stay on the
  type's tabs, which Complete opens; Step 1 says so.
- Deleting a table from Step 2 is refused as today when anything points at it, a saved selection included (its rule).
  To remove such a table, stop it from a date instead.
- A company-scoped administrator's Review counts only the employees of their companies, like the panel: a table that
  holds only other companies' employees reads as holding nobody for them, and Complete is refused.

## Amendment 2026-12-28: the panel shows what saving would do (board 4a310717, part A)

Owner-approved plan, revision 2. Decisions 1 to 6 stand: one owner, one version chain, one overlap check. No migration, and no
stored row changes until HR saves.

- **The check read.** `searchEntitlementSelection` answers the choice HR has made but not saved: who is chosen, who is in
  another table, who joins, leaves or is left without a table, and each listed employee's table today and after
  (`core/entitlement-selection-check.ts`). It uses the rules, the order and the fallback of `core/entitlement-coverage.ts`;
  there is no second ranking. `test/entitlement-selection-check-4a310717.test.ts` compares it with the resolver before and after
  the real save, employee by employee. One transaction and five statements at 71 companies and 5,000 employments; the ceiling
  stays 8, and the save's stays 45 (`test/entitlement-selection-read-budget-16282297.test.ts`).
- **The figures are advice.** `assertNoEntitlementTableOverlapTx` inside the save still decides. The save sends the `basis` of
  the check HR saw, a digest of the configuration it was read from, and is refused as stale when that has changed under its lock;
  the panel then reads again and keeps what HR chose.
- **What a group is limited by never disappears by itself.** The panel offers ten filters, and a stored group can have others (hire
  date, years of service, gender and so on). They were dropped by a save, and more employees joined the table. They are now
  shown, sent and stored until HR removes them.
- **Everybody, and nobody, are said and not implied.** A group without a filter is refused unless "All active employees" is
  ticked. A group nobody matches on the day it would start, and a table that has stopped, are refused.
- **Who may save.** An administrator of some companies names the company, and cannot replace a selection that reaches a company
  or an employee they do not manage: their figures could not show whom they would remove. Names and numbers are of their own
  companies, and the panel says so.
- **An employee of another table** cannot be ticked, and "Tick all matching" passes over them, in the check and in the save. A
  member who already is in two tables stays ticked and counts as the conflict. The default table is never in the way.
- **A table that starts later** and would then share employees is a note with its date, not a refusal.
- **Copy from another table** fills the panel from any running table of any leave type in use. A table named by employees is
  copied on the server (`addFromTable`); the browser is given a number, never the names, and a table with employees the
  administrator does not manage cannot be copied.
- **A screen of its own.** (Since 45febbb2 it is a part of the table's own drawer: last amendment.) The panel is `entitlement-selection-drawer.tsx` beside the table cards. The shared drawer
  (`components/employee-selection-drawer.tsx`) keeps its other owners, Replacement Credit and OT Claimable, which choose inside
  one company and have no other table to compare with; what it draws for them is unchanged to the byte
  (`test/employee-selection-drawer-4a310717.dom.test.tsx`). Both keep their pending ticks in `lib/selection-ops.ts`, where
  neighbouring ticks are one change, so forty single ticks no longer reach the limit.
- **The panel holds still.** Every block has its height before the first answer
  (`test/entitlement-selection-panel-4a310717.browser.test.tsx`, six languages, 1280 and 390 wide).
- **A new table's first save** returns to that table with the panel open.

## Amendment 2026-12-31: Follow This Table, and employees taken out of a table (board 1472380d, part 1)

Owner-approved plan, revision 1. Decision 4 stands: an overlap is refused when a selection is saved, and nothing moves anybody by
itself. What is new is how HR settles one that is there: in one confirmed write, instead of by editing two selections by hand.
Migration: `11150_entitlement_selection_exclusions`, one table and nothing else.

- **One employee, one table of a leave type.** The tables that share employees carry the label "Overlapped Tables: 5 employees". It
  opens a panel where HR chooses the table to follow, ticks employees and confirms the numbers. No table is chosen and nobody is
  ticked for HR. The default table is a fallback and never an overlap.
- **Taken out, by name and from a day.** `entitlement_eligibility_exclusion` (rule version, employee, first day) says who is taken out
  of a selection. A group keeps its conditions and reads "except 5 employees"; a list of names keeps its rows as well. A move writes
  these rows only. It opens **no new rule version**: a version that started today could win employees HR did not touch, because the
  resolver orders equal rules by their start. It deletes nothing, so every earlier day resolves as it did.
- **Who is in a table on a day** is now: the rule version in force matches or names the employee, and holds no row that takes them out
  on or before that day. Every reader takes that from one owner, `core/entitlement-rule-people.ts`: the resolver, Employee Coverage
  and its reasons, the overlap check, the panel's figures, View list, the health finding and Generate Entitlement. Where no version in
  play has such a row, no statement is added and every answer is the one it was (`test/entitlement-coverage-ef42c78b.test.ts`,
  `test/entitlement-overlap-1472380d.test.ts`).
- **Out stays out.** A new Job Grade, a new version of the table and a wider group keep the employee out
  (`keepTakenOutTx` carries the rows to the version a save opens). Only HR puts somebody back, in Select Eligible Employees, by name or
  all at once, and the overlap check judges that like any other choice.
- **The days looked at** are today and the next three days on which a table or a selection of the leave type starts, so an overlap that
  begins on 1 January is settled before it. A move made for such a day takes effect on that day.
- **Refused, with nothing written:** the overlap is not the one HR was shown (a digest of the configuration, the day and every
  overlapping employee with their tables), nobody is ticked, a table they leave reaches companies the administrator does not manage, or a
  list of names would be left with nobody. "Select all" is applied in SQL from the search, never from a list sent by the browser.
- **Recorded** as one `entitlement-eligibility.employees-moved` event for each table left: who, which employees, from which table to
  which, and from which day. Generate Entitlement resolves a year's grant as at 1 January, as before, so entitlement already given for
  the year is not given again.
- **Balances.** A move that starts today starts the recalculation every selection save starts. A move for a later day starts none: a
  recalculation answers for the day it is made. Nothing recalculates on the day a table, a selection or a move arrives, so days already
  given stay as they are until a save of one of the leave type's tables (leave earned over the year is added by its accrual run, which
  takes nothing back). The panel says so and names a table that can be saved as it stands
  (`test/entitlement-later-move-1472380d.test.ts`). Repairing that for all three is a decision of its own.
- **Deleting a leave type.** `app.leave_type_reaches_unseen` (10540) answers whether a table may reach an employee of companies the
  administrator does not view. It does not read the new rows, so it can say yes for a table whose only such employees were taken out.
  The type is then made inactive before it is deleted, as that function already does for a group nobody matches. It is not changed.
- **The list of every leave type's tables** draws the same label for today, from a narrow read of its own
  (`entitlementOverlapsToday`): only the number of shared employees of each table, only for leave types with two selecting tables in
  force, in one statement for all of them, and with the answer the leave type's own page gives, a Job Grade kept until a Leave Benefit
  Date included. Where overlaps cannot be read, a list keeps its tables and says that a label may be missing.
- **The check inside a save** reads each employee's Job Grade of today, as before this item. Somebody promoted who keeps the earlier Job
  Grade's table until a Leave Benefit Date can therefore stop a wider group from being saved, while the panel lists them only from that
  date. HR can choose the employees by name, or save the group on that date after settling them.

## Amendment 2026-12-31: a table is created with its employees (board 1472380d, part 2)

Same plan, second part. No migration. Before, a table was saved without employees and its panel opened afterwards, so an overlap could
only show once the table was in force.

- **One page, one transaction.** Name and first day, tiers, employees, carry forward and maximum, then one review and one write
  (`createEntitlementTableWithSelection`, core/entitlement-table-create.ts): the table, its selection and HR's choice for every
  employee another table has too. All of it, or nothing. The page and its panels save nothing before that.
- **The table that does not exist yet** is asked about through the owners a stored one has. The configuration of the leave type is
  read with the draft added as one more table and selection (`NEW_TABLE_ID`), so the figures, the names, the overlap and the save's own
  guard answer by the same rules. The server keeps nothing of a draft: the page sends it with every read.
- **HR's choices are an ordered list**: a table to follow and the ticks, by search or by name. The first choice an employee falls
  under applies. Each keeps the number HR saw; if one of them covers another number of employees, or the digest of the configuration
  and of the figures in the review changed, nothing is written and HR looks again.
- **What a choice writes.** Employees who follow the new table are taken out of the others, as by Follow This Table. Employees who
  follow another table are taken out of a new group, and are not put on a new list of names.
- **The first day of the overlap** is the table's own first day, or today when that has passed. An overlap that starts later is left to
  the label of part 1 (D1).
- **Refused, with nothing written:** an overlap HR has not settled, a selection nobody matches, a new table or a list of names left with
  nobody, companies the administrator does not manage, and everything a table is refused for today. The refusal keeps what was typed.
- **An earlier Job Grade.** Somebody promoted who keeps an earlier Job Grade that no table has follows the table of today's. A new table
  that has the earlier one takes them, by the resolver's own order, so they leave the other table with no choice to make. The review
  counts them and says why (`byEarlierGrade`); no row is written for them.
- **A table without employees** can still be created, as the first table of a leave type reaches everybody and a default table needs no
  selection. The page says so, and counts the employees who would lose the leave type's only table.
- **The older creation form and its action are gone.** The form that remains edits a table. Without a leave type in view, the page of all
  tables asks for the leave type first, because employees and overlaps belong to one.

## Amendment 2027-01-02: a table and its employees in one drawer; an untick is an employee taken out (board 45febbb2)

Owner-approved plan, decisions D1 to D6. No migration. Who receives which table, the filters, the effective dates and the permissions do
not change, and nobody changes table on the day this is installed. The screen around it is in
[Leave Configuration](2026-12-18-leave-configuration-tabs.md), last amendment.

- **Taking somebody out is a part of the choice.** Every name of a group has a box. An employee HR unticks is written as taken out
  (`entitlement_eligibility_exclusion`, 11150) from the day the save takes effect: the row Follow This Table writes, with the same
  meaning. They stay out of a wider group, a new version of the table and after a new Job Grade, until HR ticks them again. New
  employees who match the group are added as before (D2, D3). `SelectionChoice` has `takeOut` beside `putBack`; the check, the save and
  the creation of a table read both by one owner (`core/entitlement-rule-people.ts`), so the preview names the table each of them gets
  before anything is saved. `test/entitlement-take-out-45febbb2.test.ts` compares the check with the resolver, before and after.
- **Not in the default table.** It goes to everybody without another table, so nobody can be taken out of it. The boxes are grey there
  and a posted `takeOut` is refused.
- **"Deselect All" in a group empties it** and goes on By name (D4). The drawer says that new employees are then not added automatically,
  and By group brings the group back as it was. Both buttons act on everybody the filters and the search find, in SQL from the filter as
  before, and never on a list sent by the browser. Ticks one by one are sent by name, at most 500 of them.
- **Names on request.** Opening a table reads figures only: how many are selected, and whether anybody would be in two tables or in none.
  The names are read after Preview Employees, 50 at a time. A filter, a tick or a search reads the figures again, and only the newest
  answer is shown.
- **One Save for the table and its employees (D5).** The employees are a card of their own in the leave type's one Save (`selection`), sent
  only when HR changed who is chosen, so a change of days neither waits for the figures nor writes a selection. Saved together, the days
  and the employees are one transaction. The basis of the check HR saw, the refusal of an overlap and the limit to the companies of the
  administrator are the ones of before, judged inside that Save. An administrator of some companies who posts somebody else is refused.
- **Two days, and the drawer says which.** A change of employees counts from today, also when the settings beside it start on a later day.
  For a table that has not started, it counts from its first day.
- **A move is confirmed in the same drawer.** When a save moves anybody, what changes for each table stands in the place of the form, with
  the way back to it. Nothing opens over the drawer.
- **Balances again without a change.** The panel could be saved unchanged, and the notes of 1472380d send HR there after a move for a later
  day. An unchanged card is not sent, so Employee Selection has the tick "Work out leave balances again, also without a change".
- **Kept, with no screen that calls them:** `saveEntitlementSelectionAction` and `listEntitlementTableEmployeesAction`. Both check and write
  as before, and are covered by their tests. Removing them is a clean-up of its own.
