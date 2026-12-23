# Joiner cases follow each person's companies, in the database too

Date: 23 December 2026. Status: built on branch `claude/joiner-case-company-scope`, migration 10520. Not installed. The owner
asked for it on 23 December 2026 ("Close both gaps"). This record grants no deployment authority.

## Context

An HR Admin role counts only in the companies it was given for (owner, 22 December 2026). The New Joiners page
(`/lifecycle/v9`) applies that rule on the server since PR 666. Two ways around it were left, because the database let
everyone in On/Off Boarding's access or a joiner viewing group read every company's joiner cases:

- **Direct links.** A person who had the link of another company's joiner case could open it.
- **The older list.** `/lifecycle/onboarding`, its menu count and its set-up counts held every company's joiners.

## Decision

`app.onboarding_company_ids()` names the companies in which a person's joiner access counts:

- an HR administrator: the companies the role covers, as `app.is_admin_for` answers. Working at or managing in another
  company adds nothing;
- anyone else: the companies they are actively employed at and the companies their grants name.

The rules of joiner cases, their history, notes, seen marks and notices ask it once per statement, and so do the functions
that return a case's names, current Personnel facts and form values. The service asks it for the case page, the older list,
the menu count, the set-up counts, tasks and requisitions.

**Work is kept.** A person with a task on another company's case, an approval or requisition team on it, or a mention in its
notes still opens that work, as that work only. They do not get the whole case, and it is not in their list.
`app.onboarding_participant` therefore loses only its first arm, On/Off Boarding's access.

**Shared settings.** Settings belong to the group, and saving them rewrites open cases. A person who is not a group
administrator can no longer reach every case, so a change that would alter open work outside their companies (a deleted
group, a retired item, a changed checklist) is refused, with a message to ask a group administrator.

## Consequences

- People in On/Off Boarding's access or a viewing group with no HR role see their own companies' joiners only. If a shared
  service team must see other companies, give each person a grant naming those companies. Count these people before
  production.
- A login with no person and no company grant sees no joiners through that access.
- Unchanged: the supervisor picker still lists supervisors of the whole group to On/Off Boarding's members, and workload
  counts still cover the group. Neither shows a joiner.

- Cost: a one-company reader who reads every case without naming a company (the task queue, requisitions) is asked, for each
  other company's case, whether they have work on it, as ordinary employees always were: about 0.4 s for 1,200 cases on the
  CI runner. The list, the menu count and the case page name the company and do not pay it.

## Evidence

`test/joiner-case-company-scope-db.test.ts` (service and SQL, both gaps, kept work, settings) and
`test/joiner-case-company-scope-10520-timing.test.ts` (old and new rules, 71 companies, 1,200 cases).
