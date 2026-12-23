# Hiring Default Templates fill in a Draft Employee once, and hold nothing about one person

Date: 23 December 2026. Status: built on branch `claude/hiring-templates-85115f2d` for review. Board 85115f2d. Migration:
`10630_hiring_default_template` (journal index 14030, provisional, given by the release coordinator). Not installed. This
record grants no deployment authority.

## Context

HR types the same employment, bank, statutory and pay choices for every hire of the same kind. Hiring Defaults held only a
company's probation length and review reminders. The approved plan adds templates that HR can pick when creating an employee.

A Draft Employee is one JSON document per employment plus a reserved Employee ID, saved by `core/employee-draft.ts` and
turned into a record by activation. It holds identity numbers, bank account numbers and family members beside ordinary
choices, so a template that simply stored "a draft" would store one person's details and give them to the next.

## Decisions

1. **A template is a classified subset of a draft.** `lib/hiring-template-schema.ts` classes every draft field as `fill`,
   `company` (only on a template for one company) or `person` (never). The map is typed over the draft's own schema, so a
   new draft field does not compile until somebody classes it. The server keeps only allowed fields when a template is
   saved and again when it is applied, so a forged request or a row written another way cannot carry a person's details
   into a draft.

2. **It is copied once.** Creating the draft merges the template under what HR typed; what HR typed wins, and an empty
   template field writes nothing. The draft keeps the template's name and the fields that could not be filled in, for the
   lines at the top of the draft. Those are notes: nothing reads the template through them. `hiring_template_id` on the
   draft is emptied when the template is deleted.

3. **One form.** The template page is the Draft Employee form in a second mode. Its panels moved out of the wizard first,
   in a commit of their own with no change in behaviour. One person's fields show grey there and keep their place.

4. **A refusal happens before an Employee ID is taken.** The template is read and checked inside the transaction that
   creates the draft, before the number is reserved. Switched off, deactivated, deleted or another company's: HR gets the
   reason and nothing is created.

5. **An old choice does not block a hire.** An archived department, a position the company no longer offers, a manager who
   left or a label switched off is left out, and the draft names it. Saving a template is stricter: an unavailable choice
   is refused with its field.

6. **Access is held by the database.** A company administrator reads all-companies templates and those of the companies
   they administer, and writes only the latter. `hiring_default_template` has forced row security whose policies read one
   precomputed answer per statement, plus grants to the application role and none to PUBLIC. Who a template is for is
   fixed once it is saved.

7. **The switch is a tenant setting, Off by default** (`people.hiring_templates_enabled`). Off means the create form, the
   draft and the queries behind them are what they were. Saved templates are kept.

8. **Values stay out of the trail.** Events carry ids, the template's name and which sections changed, never a value. The
   dropdown receives the name, the company and the join date only. No AI tool reads templates.

9. **The count is of created employees**, from one `hiring-template.used` event per draft, because a deleted draft or a
   deleted template must not change history. It is read by index for the rows on the page.

## Consequences

- **A template can be deleted even after it was used, with one exception.** Emptying the link is a change to the draft, and
  the draft table (0579) refuses every change by somebody who may not maintain that company's employee records. A
  template for one company is only ever used in that company, so whoever may delete it may change its drafts. An
  all-companies template can have drafts in a company where this group administrator is refused `workforce.maintain`: by a
  refusal for that person, or because their access group does not hold it there. Then nothing is deleted or changed, and
  the page says to deactivate the template instead, or another administrator deletes it. We keep the refusal: the
  alternative is a write to a draft that the person may not change.
- Imports do not use templates. Zakat is not on a template.
- An all-companies template can hold a salary, and every company's HR administrators can see it. The form says so.
- A new field on the Draft Employee form needs a class in `lib/hiring-template-schema.ts` and, if it is a control on a tab,
  a place in the control map; tests name the one that is missing.

## Proof

`test/hiring-template-schema.test.ts`, `test/hiring-templates-service-85115f2d.test.ts`,
`test/hiring-templates-read-budget-85115f2d.test.ts`, `test/hiring-template-screens-85115f2d.dom.test.tsx`,
`test/hiring-templates-rendered-85115f2d.test.ts` (the journey in a real browser, with every control measured) and
`test/hiring-default-template-10630-policy-timing.test.ts`.
