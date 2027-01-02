# ADR-0120: Employee replacement holidays and stable original calendars

> Decision record at its recorded date; implementation/status observations are historical. Verify current source and later amendments. [Branch/release policy](../REPOSITORY-AND-ENVIRONMENTS.md) governs operations.

Status: Accepted direction — approved item 482eefff, 2026-10-15. Implementation and verification pending.

## Decision

Holiday owns the original calendar and replacement provenance. Schedule owns pre-holiday dated work, half, off and rest days. Replacement allocation reads those two owners without consulting the already holiday-adjusted calendar. A replacement projection is specific to tenant, employment and original holiday ID; it never becomes a company-wide substitute calendar. The original holiday and rest pattern remain intact.

The original calendar winner is selected independently for each calendar year, within the employment's company and assigned calendar context. An applicable company-subtree calendar remains a single winner over assigned/state/national fallback. Its existence is checked over the year, then its dates are filtered to the requested window. This repairs a demonstrated query-window defect: one-day Attendance could retain a national date that month-wide Leave dropped merely because another company override date existed in the month. The source identities are shared by the original-calendar reader and replacement ledger. Cross-year windows select each year independently.

Explicit immutable company policy revisions record effective date, confirmed entitlement/calendar applicability, jurisdiction, rest-day identification, half-day eligibility and a bounded search horizon. Missing or ambiguous applicability, uncertain source dates, unknown schedules and exhausted search produce review cases. No Malaysian region inherits another region's statutory assumptions. Company rules require explicit human confirmation; a country or state is never inferred from a missing field.

The Employment Act sources distinguish the designated weekly rest day, holiday substitution and half working days. [JTKSM Act 265, sections 59 and 60D](https://jtksm.mohr.gov.my/sites/default/files/2023-11/Akta%20Kerja%201955%20%28Akta%20265%29.pdf) informs the supported Employment Act policy; it is not a conclusion about every employment's applicability. [Sabah Amendment Act A1753](https://www.jtksabah.gov.my/web/images/warta_2025/A1753_-Labour_Ordinance_of_Sabah_Amendment_Act_2025.pdf) is a separate regime. The cited Sabah PDF could not be fetched during this implementation review; its official indexed section 103 excerpt supports a distinct working-day substitution provision, but does not establish all eligibility/rest-day details. An explicit confirmed policy remains required.

Allocation is deterministic by original date and source ID, within employment tenure. It skips original holidays, reserved replacements and ineligible raw schedule days. Employment locks serialize concurrent reconciliation. Unique source and employee/date constraints prevent duplicate entitlements and collisions. Input digests make unchanged processing inert. Every changed projection has an immutable before/after revision and canonical audit event. Manual decisions require authority and a reason and are preserved until explicitly released to automatic processing.

Processed/closed payroll and incompatible recorded attendance do not change automatically. The ledger retains any previous effective date and exposes the proposed correction as review. Existing day types change only through Attendance's correction owner; historical pay remains under Payroll's protection owner. The original-calendar repair changes new reads, not stored attendance snapshots.

Transaction triggers enqueue relevant input changes. The queue retains a next daily due time to cover date/year progression. A standing-aware replacement sweep is invoked by the existing deployed minute runner, with durable job-run observability; a standalone uninstalled script is insufficient. A claimed generation is cleared only if no concurrent input change superseded it.

## Verification required

Scenarios A/B/C; rotating and dated schedules; off/half and designated weekly rest; consecutive originals and replacement collisions; month/year and employment boundaries; source calendar and company changes; repeat/concurrent processing; immutable history/manual adjustments; tenant/company/employee authority; recorded and protected payroll history; and identical effective dates in Attendance, Leave, calendar and OT consumers. Walk HR review and employee calendar states in the real app before the final gate, then rehearse and verify migration and deployed runner activation.

Source review refinements: manual waivers remain explicit decisions and do not consume a phantom replacement date. Distinct public-holiday source identities sharing one date require review because this policy does not establish whether they represent separate entitlements. When several automatic dates move together, the owner validates the final plan first and vacates only changing unprotected projections inside the same transaction, preserving original before snapshots in immutable history. A failed write rolls back the whole plan.

Dated entity follow-up: replacement overlays require strict assignment evidence for their employee/date, within hired_on through terminated_on inclusive, and with exactly one nonsuperseded assignment covering valid_from <= date < valid_to (or open). A changed current company does not erase a proven old-company historical replacement. Missing, NULL or ambiguous entity history is Unknown and appears for HR review; it never borrows today’s company. Original calendars adopt the established company-segment owner and retain its legacy fallback, selecting the annual winner independently within each dated company context. Both original-calendar memo keys now include canonical company segments, so two employees currently in the same company cannot share different entity histories accidentally. Company policy selection follows the source’s dated entity. Existing work-state and holiday-group selections remain current facts because this model has no dated group/state history; this change does not invent one. Recorded Attendance and payroll snapshots are untouched. Assignment changes enqueue reconciliation.

The replacement-only raw schedule seam also detects a proven dated company that differs from the mutable current company when Attendance would use its company-policy fallback. That historical work-schedule policy is Unknown and specifically flagged for HR review. Assigned/rostered dated shifts remain known. This seam does not substitute another company’s weekdays, reconstruct an unstored historical policy, or change ordinary Attendance behavior.

## Addendum 274894d1 (31 December 2026): one rule for all companies, asked before it is saved

The owner approved board item 274894d1 (revision 1, decisions D1 to D6). It changes how the rule is set and when HR is asked. The ledger, its immutable history, the protection of recorded attendance and processed payroll, and manual decisions stay as decided above.

**Rule.** A policy version without a company is the organisation's rule. A company's own versions come first; without one the organisation's applies, also to a company that is created later. Only an administrator of every company saves the organisation's rule. A company can give its own rule up again with a version that follows the organisation's (an addition to the plan). A version may start in the past, not before 1 January of the previous year. The release switches nothing on.

**Effect before saving.** A rule that assigns days is saved only with its effect: a read-only background job for the same choice, against the rules as saved now and not older than a day. It counts both ways to choose the rest days, and what a change takes back or moves. The save checks the job again under the exclusive Access lock.

**One planner.** `core/holiday-replacement-plan.ts` works out the days for the question on screen, the effect and the writer, from the same stored facts. It reads sets, takes no lock and writes nothing. The writer locks the days and payroll runs that a result touches and asks again. A test compares the date on screen with the date stored.

**Question in the roster.** The first post of a roster change that gives, moves or takes back a replacement public holiday saves nothing and returns the question with a digest of the answer. The second post carries the digest, is authorised like the first, and saves the roster and the replacement public holidays in one transaction. Another answer by then asks again. Several employees are confirmed as one list, and the roster job saves them; a date that differs by the time the job runs is saved as it is right then and named in the job's result. A date away from every public holiday and every case costs one more statement. Changes made elsewhere stay in the background queue.

**Existing records.** Saving a rule queues the employees it reaches with one statement. The minute runner checks them in its last stage for at most 25 seconds of a pass, and serves a change of one employee first. A row that an earlier build wrote is written again only when the employee's answer changes.

**Switched off.** A version that is off assigns nothing new. Days that were assigned stay, count and are shown as assigned, with the reason that the rule is off for the date. There is no bulk take-back.

**HR decides.** A decision that changes no date is allowed when processed payroll holds the holiday, because nothing of it reaches pay. A decision that gives or moves a day on a recorded or paid day is refused, with the next step in words. Leave on the new day is marked for HR and never changed: a request keeps the days it was sent with.

Migration 11180 holds the schema, the read functions and the job kind. They answer for the employees the caller administers (`app.employment_admin_maps`) and call no access function for a row.

## Addendum 274894d1, revision 2 (2 January 2027): always on, and one day type counts

The owner approved revision 2 of board item 274894d1 (decisions D1 to D5). It replaces the first two decisions of revision 1: that HR switches the rule on, and that the rest day and its replacement both count as a public holiday. It also ends the rule of a single company. The ledger, its history, the one planner, the question in the roster, the protection of recorded attendance and processed payroll, and HR's own decisions stay.

**Always on.** A public holiday from 1 November 2026 that falls on a rest day moves, in every company: every rest day, half working days count, and the search looks a year ahead (`ALWAYS_ON_FROM` in `lib/holiday-replacement.ts`). Nothing on a screen sets this. The database still asks for a confirmed version behind an assigned day, so every organisation has one: migration 11200 adds it where the latest one is missing or switched off, and a new organisation gets it with its first catalogues. Where HR had switched the rule on from an earlier date, that version stays and public holidays from its date move too. A company's own version, and a version that is switched off, decide only dates before 1 November 2026; they stay as history. The panel, its actions and the job that worked out the effect are gone.

**One day type counts.** `lib/day-type.ts` decides it from four facts: the kind of scheduled day, the original public holiday, the date it was moved to, and the replacement public holiday on the date. It returns what counts and what is also true of the date.

| Scheduled | Holiday facts | Counts as | Also |
| --- | --- | --- | --- |
| Rest day | original, moved to a date | rest day | public holiday |
| Rest day | original, no date given | public holiday | rest day |
| Working or half day | replacement | public holiday (`replacementHoliday`) | working day |
| Working or half day | original | public holiday | working day |
| Off day | original | public holiday | off day |

HR's correction of one date wins over all of them, as before. Every reader of a day type calls this owner; `test/day-type-owner-274894d1.test.ts` lists them and fails when a file decides the order by itself. The moved date is read with the calendar, in the statement that already reads the replacement dates, so a clock-in costs the same reads.

Without a replacement date the day stays a public holiday (D2), so nobody loses it while a date is not confirmed, HR has to decide, or no day is given. A public holiday on an off day is not moved (D3).

**Recorded and paid days.** A recorded day keeps the type it was stored with (D4). The check compares it with the calendar and names it for HR; Recompute attendance stores the new type when payroll allows it. Pay that counts working days (daily pay, proration, the divisors of leave and encashment) leaves out original public holidays only: a replacement is a paid day and never takes one away.

**The daily check.** An employee is due again on 1 January, or the next day while a case is open. A claim of 25 employees is planned in one call, and those without a difference are marked in one statement. Changes of rosters, holidays and employment still queue an employee at once, and so does Recompute attendance. Attendance and payroll tables queue nobody; an open case or a named day within 62 days is therefore looked at again every day.

**A public holiday before the start date** is listed under Not required. Under revision 1 it was Waiting, for a rule somebody could still switch on. This holds for every date that no version covers, switched on or off, also when the schedule or the company of that time is not known: a question nobody has to answer is not asked. When the company is not known and any company the employee is recorded in had a version on that date, HR still decides. One function decides it (`beforeEveryRule` in `lib/holiday-replacement.ts`), and one constant names the reason (`REPLACEMENT_BEFORE_START`).

A case an earlier build left with HR for that reason changes when its employee is checked again. `scripts/recheck-replacement-holidays-before-start.ts` asks for that check once. It runs after the new build and its job runner are active, because an older runner would use the request up with the old answer; that is also why no migration asks for it.
