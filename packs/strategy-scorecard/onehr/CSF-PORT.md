# CSF Scorecard port (OneHR to ai-hr)

The logic of OneHR's CSF Scorecard, written again in TypeScript. It is its own pack because the scorecard is dated by
financial year, not by performance cycle. It is not registered in `register-all.ts` or `catalog.ts` yet.

Every name, unit, measure, figure, weight and wording in the tests, the fixtures and the example texts is invented.

## How the port is laid out
Rules are pure functions. Anything that reads or writes goes through a store interface declared beside the rule, so the
port holds no SQL of its own: a comment beside a store method gives the query it stands for. A host supplies the stores,
the clock, the mail queue and the model call. Row keys stay in snake_case, as the source has them.

| Slice | What it holds | Files |
|---|---|---|
| C1a | Score engine, periods, Python number and text rules | `csf-score.ts`, `csf-periods.ts`, `csf-py.ts`, `csf-pytext.ts` |
| C1b | Who may see and do what, the owner lock and the month lock | `csf-access.ts`, `csf-permissions.ts`, `csf-owner-lock.ts` |
| C1c | Plan check, set-up stage, Group standard, co-owners, owner confirm | `csf-plan-check.ts`, `csf-setup-stage.ts`, `csf-group-std.ts`, `csf-owner-confirm.ts` |
| C1d | The date planner | `csf-dates.ts` |
| C2a | Signing: agree, sign, settle, freeze, reopen, readers, branch manager | `csf-signing*.ts` |
| C2b | Versioned document edit, budget files and the budget bridge | `csf-docedit.ts`, `csf-budget-*.ts` |
| C3 | Action-plan status, worked out and never picked | `csf-action-status.ts` |
| C4a | The monthly check-in: view, work, save, send, sync | `csf-checkin-*.ts` |
| C4b | The monthly review: lines, digest, draft, comments, approvals, mail, sign-off, cards | `csf-review-*.ts`, `csf-health-ap.ts`, `csf-unit-tables.ts` |
| C4c | The coordinator's pages and routes, as framework-free handlers | `csf-coord-*.ts` |
| C5a | The AI+ chat panel | `csf-chat-*.ts` |
| C5b | The import: file readers, AI reader, resolve, Group matching | `csf-import-*.ts` |

Later changes to the source are named `u01` to `u15` in comments and tests, and source versions `rev-a` to `rev-m`.
Both are labels of this port only.

## How it is tested
`scripts/onehr-parity/csf/fixtures/` holds recorded cases: inputs, and what the source answered on synthetic rows. Each
`test/onehr-csf-*.test.ts` replays its file and expects the same answer, errors and order of writes included. The files
are packed (repeated values are stored once); `test/onehr-csf-fixture.ts` opens them. Never edit a fixture by hand.

Most slices also carry mutants: a small wrong change to the code that at least one case must catch. The
`*-equivalent.txt` and `*-survivors.json` files list the ones that cannot change a result, each with its reason.

The scripts that record the fixtures need the source, so they are not in this repository.

## Where the port differs on purpose
- `pendingRecheck` (`csf-review-pending.ts`) looks at the person again before a queued email is sent, and drops it when
  they no longer receive it. Hand tests cover it; no recorded case reaches it.
- `decideGroupApply` (`csf-group-std.ts`) in full mode leaves alone a plan that holds a Group measure added for that
  unit, or a plan weight of its own, until the writing side of those is ported.

## u10
A plan's own figures and a zero weight on one plan are ported for reading and checking. The writers are not: the unit
figure and weight steps, the import's target state, the printed footnote, and the apply logic for a unit's own weight or
an added measure.

## C5a-ii-1
The part of the chat that needs no model: which row the panel shows next and what it says. The model layer, the typed
fill, the dispatch and the routes are in the files named after them.

## C5b
Ported: the file readers, the AI reader's checks, target and numbering helpers, resolve, and Group matching. Not ported:
the subprocess that opens Word and PDF files, and the plan writer.

## Super admin lines, signed targets, Ask to remove
Decisions and words only (`csf-plan-super.ts`, `csf-target-signed.ts`, `csf-ask.ts`, `csf-owner-lock.ts`). When the tables
and the plan writer are built:
- the writer asks `removalGate` and `planEditCan` in its transaction, and the database holds the same rule;
- a KPI row has `target_signed`; the freeze writes it, the return to draft clears it, an undo and a snapshot skip it;
- `CsfAskStore.openAsk` sends the ask to the ticket desk.

## What a store must keep
- Rows in id order where a read names no order.
- One connection for a route and the writers it calls; the route commits.
- A lock on group, financial year and month around the dates save and around the send, released by that commit.
- The two mail claims update only rows still waiting, so a second claim gets none.
