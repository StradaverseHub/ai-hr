# AIHR

Personnel distinguishes a person from each employment they hold. These terms distinguish identity,
access, HR classification and employee submission outcomes.

## Language

**Test record**:
An employment that authorized HR has explicitly marked for test use. The designation belongs to that
employment and does not classify the person or their other employments.
_Avoid_: Fake employee, test person, automatically detected test data

**Unmarked employment**:
An employment without the explicit Test record designation. Unmarked does not certify that the record
is real or has been reviewed.
_Avoid_: Verified real employee, production-certified employee

**User without an employee record**:
A named person who can sign in through explicitly granted access without holding an employment.
Their login does not establish employment, payroll eligibility or a reporting relationship.
_Avoid_: Dummy employee, fake employee, unlinked identity

**Internal user**:
A login linked to a Personnel Profile that holds at least one employment, current or ended. A former
employee whose Personnel Profile still exists stays an Internal user. Worked out from the records; never stored.
_Avoid_: Staff login, employee account

**External user**:
A login that is not linked to a Personnel Profile with an employment: a User without an employee record, or a
login linked to no person at all.
_Avoid_: Guest, contractor, non-employee

**Master Login Account**:
The one login that HR chooses to keep when several logins of the same person are merged. Only the master can
still sign in; it takes over another login's roles or AI assistant access only where HR ticks them.
_Avoid_: Primary user, main employee, merged person

**Merged login**:
A login that HR merged under a Master Login Account. It is switched off, keeps its own ID, grants and history,
and can be restored with Undo merge. A merge combines logins only; Personnel Profiles and employments never change.
_Avoid_: Deleted user, merged employee, merged profile

**Deleted login**:
An External user's login that a group administrator deleted for good. It can never sign in again, every way in
(credential, identity binding, sessions, roles and AI assistant access) is removed, it leaves the Users listings, and
its username and email are free for a new account. The login keeps its ID and the person keeps their name, so past
approvals and audit entries still say who did them. It cannot be restored, and a new account with the same username
or email is a different login that inherits nothing. Internal users are never deleted this way.
_Avoid_: Archived login, removed employee, deleted person, deleted profile

**First-time login temporary password**:
A password a group administrator sets for a login that is still Pending Activation, to hand to the person directly
when the invitation email does not reach them. It works once, expires after 24 hours, 72 hours or 7 days, and must be
replaced by the person's own password, followed by authenticator set-up, before any session; the login turns Active
only then. A newer one stops the previous one at once. An open invitation stays valid: whichever the person completes
first activates the login and withdraws the other. Not the same as the Reset Password temporary password of an Active
login.
_Avoid_: Default password, initial password, one-time password (OTP)

**IR / ER case**:
An industrial relations or employee relations case recorded for one employment and one reward year in Data Centre ›
IR / ER cases. While active it removes, as recorded, promotion, year-end bonus and salary increment for that year,
automatically and without a decision; the business sees only "Not eligible – IR / ER case". Closed cases stay on the
list with their reason. Not a PIP, which Group Rewards decides with the PBP.
_Avoid_: ER case (alone), IR case, disciplinary flag, ER mark

**Group ER contact**:
A Rewards role assigned at group scope on Access › Users that records IR / ER cases and sees their change log. It
reaches no review, pay figure or configuration.
_Avoid_: ER officer, IR admin, case manager

**Organisation names** (board 0364a272):
What the product calls each organisation level and its head. They are held once, on System Configuration ›
Organisation names (`organisation.names`, `lib/organisation-names.ts`), and every screen, email, export and template
reads them from there. They are words only: levels, codes, role codes, access and routes do not change with them. The
decided names: the **Group** is the top level that Rewards shows above everything else; a **Business Group (BG)** is a
group of companies, the `business_unit` system label (CHBM, CHCE, FIAMMA…); a **Business Unit (BU)** is one legal
entity, a `company` row. The **BU CEO** heads a legal entity (reward role code `bu`), the **BG CEO** heads a group of
companies (role code `bg`; proxy `proxy_bg`).
_Reading earlier records_: feedback, plans, ADRs and code comments written before this change say "Business Unit" for a
Business Group, "Company" for a Business Unit, "Company CEO" for the BU CEO and "BU CEO" for the BG CEO. Text already
saved (sent notifications, Activity entries, comments, files) keeps its original words. Code, tables and role codes keep
their historical names (`company`, `business_unit`, `bu`, `bg`).
_Avoid_: reading "BU CEO" in a record dated before the change as the head of a legal entity

**Work email**:
The email address on a person's record, shown as Work email. It is a contact address. A login has its own address, and
changing one never changes the other.
_Avoid_: Login email, username

**Email address template**:
A rule that says how the Work email of a company's new employees is formed: which letters of the name, what to do when the
address is taken, and the domain. It is for all companies or for named ones, and a company's own comes first. It fills in an
address; it never changes one that exists.
_Avoid_: Email template (the text of a message the system sends), Hiring Default Template

## Movement import

**Movement**:
A dated event in Employment History that changed the employee's details, such as a Transfer or an Increment, and is applied under
every rule.

**Historical record**:
A line in Employment History that was imported from an older system as a record only. It has a Movement Type and an Effective Date,
changed nothing on the employee's record, payroll or leave, and is never read as evidence of the employee's details. It can be
viewed, deleted and reverted, not edited. Not the "History" mark on a past-dated movement, which does state the employee's details
for a past period.
_Avoid_: History movement, archived movement

**Overwrite (Movement import)**:
An import whose rows become an employee's whole Employment History, First Hired included. The replaced records are taken out of
use and kept, never erased, and closed payroll stays as issued. Not a restore: going back means importing the previous records.
_Avoid_: Delete history, reset movements

## Employee submissions

**Reported clock attempt**:
An employee's claim that they started preparing a clock action at a phone-reported time. Receipt by
the company establishes that the claim arrived, not that the employee was present or clocked in.
_Avoid_: Verified attendance, proof of presence, accepted offline punch

**Pending submission**:
An employee's specific clock or leave request whose accepted or refused outcome has not yet been confirmed.
_Avoid_: Recorded attendance, approved leave

**Reported location uncertainty**:
The device provider's estimate of the distance by which a reported
position may differ from the physical position. It describes location quality and does not prove
where the person or device is.
_Avoid_: Verified location, proof of presence

**Geofence containment**:
A reported position qualifies for an assigned workplace only when its
distance from the workplace plus its reported uncertainty fits within that workplace's radius.
_Avoid_: Radius expansion, spoof-proof location

**Submission abandonment**:
An employee's decision to prevent an unaccepted pending submission from being recorded. An already
accepted request keeps its outcome and follows the normal attendance correction or leave cancellation process.
_Avoid_: Delete attendance, cancel approved leave, erase history

## Closing attendance

**Closed attendance date**:
One employee on one date whose attendance results HR has stored and whose records can no longer be changed. Other dates of the
same employee can still be open.
_Avoid_: Closed month, closed employee, closed payroll

**Attendance check**:
The reading HR makes before closing: what each date would store, and what still stands in the way. It changes nothing.
_Avoid_: Draft close, preview close

**Unlocked attendance date**:
A date that was closed and that an administrator opened again, with a reason. What was stored before stays in the history;
closing again stores the next revision.
_Avoid_: Reopened month, deleted result

## Payroll transactions from outside HR

**Transaction Submission**:
A set of payroll transactions that a person outside HR sends for one company, one payroll month and one payroll cycle.
It is not payroll: its rows reach Individual Transaction only when a payroll administrator confirms and transfers it.
Its Master Employee enters it on the page Management Transaction Submission.
_Avoid_: Payroll batch, import, claim, payment submission (the bank and statutory files)

**Check before transfer**:
What Individual Transaction would answer now for each row of a confirmed Transaction Submission: valid, or the reason it
would be refused. It writes nothing; a payroll administrator then transfers all rows, or knowingly only the valid ones.
_Avoid_: Validation import, payroll processing, dry run

**Submission configuration**:
A named rule of who may submit payroll transactions (its Master Employees), for which employees (its companies and
eligibility fields), with which Pay Items and until which day of the payroll month. Each submission belongs to one
configuration; two configurations are never combined.
_Avoid_: Submission role, access group, permission template

**Master Employee**:
A person named in a submission configuration, who enters and submits transactions for its employees. They see only what
they entered. Being employed by a company, or having been a Master Person, gives no access to submit for it.
_Avoid_: Payroll user, delegate, requester, Authorised Submitter, Master Login Account (a merged login)

**Employee eligibility**:
The employment information that limits which employees of its companies a submission configuration covers, judged by the
employee's details in the payroll month. An empty field is no limit; several values in one field mean any of them.
_Avoid_: Employee group, employee list

**Master Person**:
Until December 2026, a person who only followed the submissions sent under a configuration. The role gives nothing any
more; the names stay in the record of earlier submissions.
_Avoid_: Using it for a Master Employee

## AI Centre operations

Each of these facts has one page that owns it (AI Centre restructure, owner decisions 26–29). Every other screen,
the Assistant included, shows a count or a link to that page.

**Exception**:
A payroll anomaly verdict, flagged for review or blocking a run, that a person has not yet resolved. It is resolved on
Operations › Exceptions only; a run's own page lists it and links there.
_Avoid_: Alert, error, incident, finding (a finding is one detector's evidence inside an exception)

**Finding**:
One check's evidence about a record or a run: what it compared and what it found. An exception carries one or more
findings; Today shows an administrator's findings as counts that open the page owning them.
_Avoid_: Exception, issue, recommendation

**Gap**:
A missing field on an active employment's record that stops or weakens payroll, payment or statutory filing, as the
one readiness rule defines it. Gaps are listed on Operations › Record readiness only.
_Avoid_: Error, exception, incomplete employee

**OT Claimable Condition**:
The ordered list of templates that says which employees may ask for Overtime Pay, Replacement Leave, both or neither.
The first active template that matches on the overtime date decides; when none matches, both may be asked for.
_Avoid_: Overtime Pattern (how overtime is counted and paid), overtime eligibility, Replacement Credit rule

**Loop card**:
A card a loop prepared for one person to act on (for example, confirm a missed clock-out or fill in a missing detail).
The person's own Confirm is the decision; the loop never decides for them. A loop's card is the one place its subject is
shown (passport expiries, for example, appear once, as the passports loop's card).
_Avoid_: Notification, task, automatic action

**Readiness**:
Whether something is complete enough for its next step. Record readiness is an employment's gaps; payroll readiness is
a person's own items before this month's payroll cut-off, on their own page; setup readiness is the go-live stages.
_Avoid_: Using one of the three to mean another, health, compliance score
