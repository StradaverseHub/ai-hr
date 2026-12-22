# A leave type's category is set at creation only (board 030d6d8d)

Date: 17 December 2026. Status: built on branch `claude/leave-categories-030d6d8d` for review. Migration:
`10030_leave_type_category` (journal index 13430). Not installed. The approved plan on board item 030d6d8d
(revision 4) is the requirement. This record grants no deployment authority.

## Context

Leave config › Leave types listed every leave type in one A–Z rail, with an Active / Archived / All filter (a3411394)
and one Add button. The owner asked for the rail to read like the leave policy: four categories (Statutory,
Operational, Special / Event-Based, Extended), all expanded, each with its own "+ Add New Leave", and the new type
created in the category it was added from. Revision 4 settled three points: the category is set only by where a type
is added; nothing on the right-hand panel shows or edits it (step 1 keeps Icon and Colour theme); and there is no
"Not yet categorised" group and no filter.

`leave_type` had no category. Its `role` (0387, 0485) already says what a typed leave is (annual, sick, …).

## Decisions

1. **One column, four values, required.** `leave_type.category` is `text NOT NULL` with
   `CHECK (category IN ('statutory','operational','special_event','extended'))`. The list, its order on screen and the
   message keys of the names live once, in `lib/leave-category.ts`.

2. **Set at creation, never changed by the app.** `createLeaveType` (core/admin.ts) requires the category and refuses
   a missing or forged value; the Add New Leave pop-up posts the category of the button that opened it (on a phone the
   pop-up asks for the category first, and shows the form only once one is chosen). `updateLeaveType` and
   `updateLeaveTypeAction` neither read nor write it, and no screen offers to change it.

3. **A move is an operator data fix, not an app path.** If an automatic placement is wrong, or a customer asks for a
   type to move, support changes the one row through a reviewed script run by the operator, with the request
   recorded. The leave type's rule version does not move (decision 5), and nothing else about the type changes. No
   setting, button or API is added for it; adding one is a separate request.

4. **Presentation only.** The category groups the Leave types rail and nothing else. No entitlement, accrual,
   carry-forward, eligibility, approval, application, payroll, report, employee or AI reader branches on it.
   `listLeaveTypes` does not project it (it feeds employee screens, mobile, imports and the AI context);
   `listLeaveTypeCategories` (core/read.ts) is the one reader, for the rail only. `test/leave-category-readers.test.ts`
   pins who may import the rule or read the column, and `test/leave-category-db.test.ts` shows entitlement,
   eligibility and approval outputs identical under all four categories.

5. **Placing the existing types, once, by one rule.** Migration 10030 places every existing type, archived ones
   included, by the rule of `lib/leave-category.ts`, written once more in SQL as `app.leave_type_category_rule`:
   - by role: annual, sick, hospitalization, maternity, paternity → Statutory; emergency, replacement → Operational;
     marriage → Special / Event-Based (every role the database allows);
   - else by a keyword in the name, the groups tried in order (Statutory: annual, sick, medical, hospital, maternity,
     paternity; Operational: replacement, unpaid, emergency; Special / Event-Based: compassionate, marriage, exam,
     graduat, disaster; Extended: study, caregiver, special), only A–Z folded to lower case (9500's lesson);
   - else Operational.
   The deploy log's NOTICE counts the types per category and per rule and names each type placed by the fallback.
   The rule-version trigger (0925, 9500) now also skips a change to the category alone, so placing a type, now or by
   a later operator fix, never moves the rule version that outcome records cite.

6. **Old writers stay correct through the release window.** A `BEFORE INSERT` trigger,
   `leave_type_category_fill`, gives a row that names no category the rule's answer for its own role and name. The
   previous release's code (country-pack provisioning, Replacement Leave) inserts without the column during the
   window and after a code rollback (owner decision of 15 November 2026: code rollback plus fix forward). Today's
   product writers name the category themselves: `createLeaveType` from the button, `seedReferenceDataMY` and
   `ensureReplacementLeaveType` through `leaveCategoryFor`.

7. **Archived types.** They keep their category and sit together in one "Archived (n)" group at the foot of the rail,
   folded by default and hidden when there are none. Unarchiving puts a type back under the category it was created
   in. A `#type-<id>` deep link unfolds the group that holds the type. This replaces a3411394's filter and keeps what
   that item fixed: the archived list is named, counted, badged and reachable, and Unarchive is on screen once a type
   is chosen.

## Consequences

- The four names are the same for every company and translated with the screen. Adding, renaming or reordering
  categories needs a migration (the CHECK) and a change to `lib/leave-category.ts`; it is a separate request.
- A tenant with an unrecognised type name sees it under Operational until support moves it.
- The fill trigger is the one place the database decides a category. It can be dropped by a later migration once no
  supported release inserts without the column, together with any test fixture that relies on it.

## Amendment 2026-12-21 — groups removed from the screen (board a32e894e, Stage 1)

The owner-approved plan for a32e894e reverses the screen side of this decision. The plan asked the owner to confirm
that both requests come from the same customer view; this amendment records the reversal as the plan describes it.

- The Leave types rail is one A–Z list of the active types under one "+ Add New Leave". No category is asked for: the
  Add dialog posts none, `createLeaveType` accepts an omitted category, and the BEFORE INSERT trigger
  `leave_type_category_fill` gives the rule's answer (consequence 3 above becomes the normal path). A category that is
  passed is still checked and a forged value refused.
- The page no longer reads `listLeaveTypeCategories`; the function and the column stay, so nothing stored is lost and
  the grouping could return. The column is still read by nothing else (test/leave-category-readers.test.ts).
- Archived types are shown as "Removed leave types (n)" at the foot of the list (point 7 above is superseded); a removed
  type's panel offers Restore (the existing unarchive, with the one-Annual-Leave rule).
- No migration.
