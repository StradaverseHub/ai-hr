# Migration numbering continues at 10000 with five-digit tags

Date: 16 December 2026. Status: accepted by the owner on 16 December 2026 ("Approve course (b)", answering the numbering
plan at https://claude.ai/artifact/3URk4Jz4C38SfyWB4nmyL9). Implemented by branch `claude/migration-five-digit-numbering`.
No migration, journal entry or applied SQL byte changes. This record grants no deployment authority.

## Context

- Since `7200_information_documents_planned_with_values`, every migration's number fixes its journal index and timestamp:
  `idx = number + 3400` and `when = 1795495000000 + number`. All 118 entries from 7200 to 9640 follow both formulas.
- On 16 December 2026 the journal ended at `9640_leave_entitlement_rounding_one_setting` (index 13040, when
  1795495009640). That day, a read-only probe found staging's ledger at 1,259 rows, the newest `created_at`
  1795495009640. It matched main's journal in order: 1,257 rows exactly, and 0180 and 0212 are the two known historical
  hash exceptions, with equal timestamps. Pending numbers were 9660 (PR 539) and 9680/9690 (BOARD 2), which left 9670 as
  the only free tens number below the documented ceiling, "never at 9700 or above".
- That ceiling first appeared on 14 December 2026, in commit `d321ec5363`, without a stated reason. It protects the
  unallocated draft blocks of 10–17 November 2026. Builders journaled 46 drafts at 9730–9995, all renumbered into
  5004–5162 or 6300–6303 and never applied anywhere. On 16 December, 43 of those draft names were still at the tips
  of 55 branches (8 on GitHub, 47 local), and all 46 are in history. So those numbers fail the allocation rule "free in
  history, every origin branch and this file".
- The installer is `pnpm db:migrate` → `drizzle-kit migrate` (0.31.10) → drizzle-orm 0.45.2. It reads
  `_journal.json` in array order and loads `<tag>.sql`. It reads the single newest `created_at` from
  `drizzle.__drizzle_migrations` and applies every entry whose `when` is greater, recording `(hash, when)`. It never
  reads the tag's digits or `idx`. The ledger has no tag column. A lower `when` that arrives after a higher one is
  silently skipped.
- Pace: 118 migrations in the 23 days from 24 November to 16 December, about 106 numbers a day including skipped and
  renumbered ones.

## Options considered

- (a) Non-tens numbers between 9641 and 9699. That gives 56 numbers, but only 9691–9699 sit above every pending
  reservation. Each lower one is an ordering dependency the queue must enforce, or a silent skip. It lasts days.
- (b) Five-digit numbers from 10000, keeping both formulas. That gives 9,000 tens numbers to 99990 (about 850 days at
  the current pace), then six digits under the same rule.
- (c) Other schemes, all rejected:
  - Reopening the 11 unused 97xx–99xx tens numbers runs into the stale draft branches and lasts a day or two.
  - Wall-clock timestamp tags move the watermark to the clock, and a branch created early but merged late is skipped.
  - A new era restarting at low numbers reuses names that are already in history.

## Decision

1. New migrations take five-digit tags from `10000`, in steps of ten: `10000_<snake_case_name>`, index 13400, when
   1795495010000; then 10010, 10020, and so on. Both formulas stay. Past 99990, six digits continue with the same formulas.
2. 9700–9999 are retired for good. In earlier allocation entries, "never at 9700 or above" now reads "never 9700–9999".
3. The remaining four-digit reservations keep their numbers: 9660 (PR 539), 9680 and 9690 (BOARD 2). Each must reach
   every installation before the first five-digit migration, or be renumbered above it at admission. 9670 is used only
   for a change admitted before or together with 9680. 9691–9699 and index 13020 (9620) stay unused.
4. `.github/ci/check-migration-order.mjs` enforces the numbering for entries appended to a base whose journal has reached
   it (`numberingProblems`):
   - the tag is `<number>_<snake_case_name>`, with four digits below 9700 or five or more digits without a leading zero;
   - 9700–9999 is refused;
   - `idx = number + 3400` and `when = 1795495000000 + number`.
   This also refuses an entry stamped with the clock by `drizzle-kit generate`, which would otherwise raise the
   watermark above every later number. Older bases and the approved email ordering are unaffected.
5. `scripts/ai-agent-source-scope.mjs` accepts four or more digits (`\d{4,}_`). Without this, an AI-named five-digit
   migration would silently leave `MODULE_AGENT_SOURCE_DIGEST`. Like any change to the AI behaviour surface, the change
   moves that digest once. The provider-data source manifest does not cover the scope script and stays unchanged.
6. Nothing orders migrations by file name. A repository sweep on 16 December found only two readers of the digit
   count: the scope script above, and `test/fixtures/historical-migrations/source-path.ts`. The fixture reads only the
   frozen 739-entry journal and would fail loudly, so it stays. In a lexical listing `10000_…` sorts before `2000_…`. A
   test that lists migration names in string order, such as `test/access-effective-company-equivalence.test.ts`, must
   write them in that order.

## Consequences

- The installer, the ledger, the restricted-owner connection (`MIGRATION_DATABASE_URL` as `ai_hr_owner`), grants and
  RLS rules, the staging ledger probe and the deploy scripts are unchanged.
- Admission is unchanged. Recheck both installations' watermarks, ordered applied hashes and every competing
  reservation before each release.
- The first package that carries a five-digit tag gets the usual populated-baseline upgrade rehearsal on an isolated
  target. Production's ledger is read for it only with the owner's permission. Production installation remains a
  separate owner decision.
