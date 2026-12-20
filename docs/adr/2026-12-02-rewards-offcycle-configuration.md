# Rewards off-cycle set-up in Configuration › Eligibility & dates

Date: 2 December 2026. Status: built for the owner-approved plan of board item c0085e6b (rev 1) on branch
`claude/rewards-offcycle-config-c0085e6b`, migration `8140_reward_offcycle_configuration`; not installed. Amends
[the Off-Cycle page decision](2026-11-30-reward-desk-offcycle-analytics-budget.md) (the year form no longer lives on
`/rewards/offcycle`) and [the off-cycle company balance ADR](2026-11-12-rewards-offcycle-company-balance.md) (the fixed
blocked months and JG 22 become the stored cycle settings). Money rules are unchanged.

## Decisions

1. **Place.** The off-cycle set-up is an OFF-CYCLE section of Configuration › Eligibility & dates
   (`app/admin/rewards/eligibility/offcycle-section.tsx`), for the reward year the page's picker shows (the latest year
   by default). It shows year-end readiness ("Year-end 2026: 49 of 52 reviews handed to Payroll · 3 in progress"), the
   off-cycle budget year and whether it is open (since when), the mid-year submission window, the blocked window, the
   Executive Chairman threshold (linked to Organisation & route, where it is set) and each company's starting balance
   with the total. Off-Cycle no longer carries the form or a settings link; `/rewards/offcycle/settings` redirects to
   `/admin/rewards/eligibility#offcycle`.
2. **Read.** `app.reward_offcycle_section(cycle)` is read in the page's existing single statement
   (`packs/rewards/organisation.ts`, the page read materialized once). Starting balances are the frozen year-end
   remainders of `app.reward_offcycle_balances`, with its own visibility; nothing is copied when the year opens, so the
   figure shown is the one Company CEOs start from. Readers: anyone who may open Eligibility & dates
   (`app.reward_org_view_allowed`) or who holds the off-cycle set-up authority.
3. **Authority.** `app.reward_offcycle_config_allowed()` is the one off-cycle set-up check: today's whole-group Group
   Rewards set-up, OR the shared `app.reward_full_config_admin()` (Group Rewards, CTRO, HR Admin for the whole group, or
   a group administrator), never while viewing as someone else. Company-scoped roles keep today's rights. The writer
   `app.reward_offcycle_year_save` re-checks it; the readiness and balance readers admit the same whole-group roles.
4. **Earlier years.** A reward year with a later year that has a year-end review is read-only: the service refuses it
   before the summary and the writer refuses it (42501). The section shows it read-only.
5. **Opening.** Enabled only when every year-end review (not withdrawn, rejected or deleted) is posted; the shared
   "Review before saving" dialog shows the starting balances and total and requires a reason; one Activity row (area
   `offcycle`, action `opened`). The same transaction appends one `reward-offcycle.opened` event per company with a
   posted year-end review (one set-based read, one multi-row insert).
6. **Notice.** `rewards.offcycle-opened` goes to `app.reward_offcycle_opened_recipients(event)`: the active Company CEO
   seat holders (`reward_member` role `bu`, valid today, live sign-in, current employment) of that company's posted
   year-end review of the cycle, one employment per person, never the person who opened it, never another tenant. The
   notice names the company and the budget year and links to `/rewards/offcycle?co=<company>`, where the balance is read
   live. **No amount is written into the append-only event or the stored notice** (ADR-0030: the event log is immutable
   and readable to administrators of the company); this deviates from the plan's wording "with their company's
   starting balance", which the notice reaches by its link.
7. **Enforcement follows the stored settings.** `app.reward_offcycle_rules(cycle, day)` returns the cycle's saved
   Executive Chairman grade and the saved off-cycle blocked windows of the cycles of the day's year and the year before.
   `rewardOffcycleBlockedWindow` (packs/rewards/organisation-offcycle.ts) blocks submission and approval inside the
   window of either year, using v42's default (1 October – 31 January) for a year without saved settings, so with
   nothing saved it is exactly the old rule. A submission pins the cycle's saved grade (else JG 22) as `ecFromGrade`.
   The Off-Cycle page and the reviewer dashboard show the window that applies, with its dates, and the Off-Cycle draft
   routes and raise sheet use the cycle's grade.

## Not changed / follow-ups

- The request sheet's route strip for a draft (`getRewardUnit`) still assumes JG 22 until submission pins the cycle
  grade; the Rules page text (`app/rewards/rules/rules-model.ts`) still says JG 22. Both are outside this item's files.
- The year-end exclusion window (salary increase exclusion) is not part of this item.
- A CTRO or HR Admin save writes its Activity row through `app.reward_config_change_record`, whose authority is
  `app.reward_config_editor`; the full set-up predicate reaches that check with board 44c00a5d.
