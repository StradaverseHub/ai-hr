# The AI Centre goes from 23 pages to 5

Date: 27 December 2026. Status: approved by the owner on 27 December 2026 ("Go ahead"); built on `claude/ai-teams-one-at-a-time`
(Teams), `claude/ai-settings-one-page` (AI settings) and `claude/ai-menu-tidy-up` (decisions 8 to 11), for review. No migration. This record grants no deployment authority.

## Context

The AI Centre had 23 pages. Several showed the same thing in different places, the longest was 59 screens, and choosing another
team on Teams meant scrolling past the one before it. The owner asked for less scrolling, fewer words, and a check of which
pages are needed. A read-only check of the real pages found very low use, and that most settings pages held one or two controls.

## Decisions

1. **Five pages stay:** Ask, Teams, Exceptions, AI settings, and the payroll audit page (opened from Teams).
2. **Teams shows one team at a time.** Every team is one press away on the first screen. The steps, switches and settings of the
   former Loops and Payroll cycle pages are in the team that owns them. A long list shows its first rows and opens on a press.
3. **Unusual changes in net pay are on Exceptions,** where every other flagged employee is decided.
4. **Payroll check settings lists the standard and only the companies that differ from it,** with one form, not one per company.
5. **AI settings is one page with four parts:** who can use AI, what is on, spending, history. It replaces Workers, Setup,
   Allowances, Spending, Provider and Recent runs. The full technical list, for audit, opens from History.
6. **No permission changes.** Each part keeps the guard, the reads and the refusals of the page it replaces. A part a person may
   not use is not offered.
7. **Old addresses keep working.** They run the same guard and forward to the new place, with their filter.

8. **An empty Exceptions list says why it is empty.** When no payroll has ever been checked, the page says the checks have not run
   and links to the payroll runs. Before, it read as if everything were clear.
9. **Record readiness is a row of People,** for the administrators who could already open it. It is HR work, not AI.
10. **Policies is the second tab of the Knowledge Base,** so there is one place to look for company rules. Everyone who signs in
    could already open it; they now find it without the AI Centre. What each person sees is unchanged.
11. **Five pages leave the menu.** How it works is a help link in Ask. Team efficiency is hidden until its wording is approved. The
    Build list is our own planning tool. The Setup overview and Provider are inside AI settings. Their addresses still open.

## Later

The top menu keeps Ask, Operations, Insights and AI settings for now. Insights and the Home page are looked at together, when Home is
rebuilt.

## How it is checked

`test/ai-teams-rendered.test.ts` and `test/ai-settings-rendered.test.ts` open the pages in a real browser on a fictional group of 71
companies. They hold the length of each page, that every team and part is on the first screen at desktop and phone width, that
nothing scrolls sideways, that old addresses open the new place, and that no words are missing in six languages.
`test/ai-menu-rendered.test.ts` does the same for the menu: Record readiness opened from People, Policies from the Knowledge Base, How it
works from Ask and back, Exceptions before any payroll was checked, and every address that left the menu.
