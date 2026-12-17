# Entitlement tables own their selection; overlaps refused at configuration (board 16282297)

Date: 17 December 2026. Status: phase A built on branch `claude/entitlement-selection-16282297` for review; phase B (the
new-type set-up flow) is still to build. Migration: `10040_entitlement_selection_members` (journal index 13440). Not
installed. The approved plan on board item 16282297 (revision 2) is the requirement. This record grants no deployment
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

## Consequences

- The Benefit schemes list and the default-table select stay in source behind `showBenefitSchemes` (now default off)
  until phase B; delete them then. The Entitlement tables tab keeps its grid; its Covers cell says "Named employees
  only" for a named selection instead of printing the companies.
- A selection applies from today (or the table's first day, if later). A table whose first version starts in the future
  has no card until it is in force.
- An administrator whose companies do not cover a named table's employees cannot change that table.
- The Entitlement tab's Save is refused while any employee is in two of the type's tables, including overlaps that
  existed before this change; the list above the cards links to each table's selection.
