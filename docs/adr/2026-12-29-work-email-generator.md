# A work email is formed by a company's template and is free in the whole tenant

Date: 29 December 2026. Status: built on branch `claude/work-email-generator-59c30760` for review. Board 59c30760. Migration:
`11050_work_email_generator` (journal index 14450, given by the release coordinator). Not installed. This record grants no
deployment authority.

## Context

HR types the work email of every new employee by hand and finds out that somebody has it only when a login is created, or not
at all. Shared addresses exist and must stay. The approved plan (revision 1, decisions D1 to D8) adds templates per company and
a Generate Email button.

## Decisions

1. **Off is the absence of a row.** `work_email_setting` holds one row for a tenant and none means off. It is a row of its own
   like People General, not a setting in `packs/catalog.ts`. Off, or without a template for the company, every form and every
   save is what it was: the markup is the same and one expression in a statement the save already sends answers "no template".

2. **The server chooses the template from the company, on every use.** The company's own active template comes first, then the
   active one for all companies. Nothing a browser sends names a template. "One active template for each company" is a partial
   unique index. For that the status of a template stands on its company rows as well; a composite foreign key with ON UPDATE
   CASCADE keeps the two equal, so there is still one owner of the status.

3. **The rule is one pure module** (`lib/work-email-rule.ts`): the form's address, the save's judgement of what was generated
   and the example on the settings page come from the same code. First and last name are the first and last word of the Full
   Name. The separate first and last name fields are optional, independent of it, and empty on most records.

4. **"Is it taken" is asked for the whole tenant, by a definer that names nobody.** An administrator of one company cannot read
   another company's people, and an address must still be unique. `app.work_emails_taken` takes a list, checks the caller's right
   to edit work emails, looks in the caller's tenant only and returns the taken addresses. It returns no name, no company and no
   count, and neither does any refusal built on it. People who have left count; voided imports do not; open drafts do.

5. **The lookup's indexes are not unique.** People who share an address today keep it. A save judges only an address that is
   new or changed, so their records can still be saved.

6. **A save takes the lock of `app.create_login_person`** (0676) for the address and asks again in the same transaction. Of
   two saves at one moment the second is refused before anything is written, and gets the next free address as a value.
   Nothing is changed behind HR's back. The lock is the last one a save takes, and a save takes one, so there is no waiting in
   a circle.

7. **The browser's word that an address was generated is not believed.** The template and the name have to give that address.
   Only then is the next one offered and the template's id written on the event (`workEmailTemplateId`). The event holds no
   address it did not hold before.

8. **Who.** Templates for all companies and the switch need a group administrator. A company template needs Workforce maintain
   in every company it names, before and after the change; row security holds the same rule. A template that also names somebody
   else's company can be read and duplicated, not changed. Generating needs the right that editing the work email needs.

9. **Not a login.** Generating never creates, links or changes a login. The consent rule of migration 0546 is untouched.

## Consequences

- "Allow Duplicated Work Email" (People General) keeps deciding for imports only. With a template in force, a typed address that
  somebody has is refused on the forms.
- A draft whose address was taken while it waited is refused at activation with `work_email_taken`, as any other field is.
- An import that adds employees holds the Access lock alone, so it and a save never overlap and the later one sees the earlier. An
  import that changes the address of an existing employee takes no lock for the address: at the same moment as a save it can store
  the same one. Imports keep their own rule (decision D8), and such a pair is a shared address like those that exist today.
- The question for a rule with a number is 61 addresses in one statement; a second and last one with the numbers to 999 is
  asked only when all 61 are taken.
- The AI does not read the settings page yet; it is listed as a coverage gap beside Employee ID numbering.
