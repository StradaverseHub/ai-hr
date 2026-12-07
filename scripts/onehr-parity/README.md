# OneHR parity baseline (P1 slice 1)

Local work on `chris`, unpushed, per the ai-hr rewrite plan (16 Nov 2026) and its 7 Dec delta. Baseline: OneHR
`cc994df2` (D1, re-baselined 7 Dec 2026). Python standard library only; no real data.

| File | What it is |
|---|---|
| `targets.json` | What is extracted: the 4 scorers, the 2 helpers they call, the 2 literal tables they read. |
| `parity_extract.py` | AST-only extractor. Reads the source text (`git show <sha>:app.py`, read-only), never imports or runs OneHR. Records name, file, line, signature, normalised-AST SHA256, source SHA256 and the segment. Refuses a target that reads anything outside the target set and a short builtin list. |
| `parity-manifest.json` | The extraction, with provenance: commit, file SHA256, extractor version, extracted at (MYT). |
| `parity_sandbox.py` | Runs the recorded segments one definition at a time in a namespace with restricted builtins, under an audit-hook guard that refuses sqlite3, file opens, sockets, subprocesses and new imports. |
| `cases.json` | Case INPUTS only, hand-written, each tagged with the guard it pins. |
| `derive.py` | Runs the cases through the sandbox and writes `fixtures/scorers-<sha>.json`. Also re-runs the 171 a644fd6 golden cases (`test/fixtures/onehr/source-golden.json`). Expected values are never hand-edited. |
| `tests/test_parity.py` | Manifest, extractor refusals, the database guard, exact re-derivation, hand-computed values and falsification. |

## Run

```bash
python3 scripts/onehr-parity/parity_extract.py --repo <leadership-360-staging> --sha cc994df2
python3 scripts/onehr-parity/derive.py
python3 -m unittest discover -s scripts/onehr-parity/tests -v
```

`test_manifest_matches_baseline_source` re-extracts from the OneHR checkout (`ONEHR_REPO`, default the sibling
`leadership-360-staging`) and is skipped only when that checkout is absent.

## Cases at cc994df2

| Scorer | Cases | Covers |
|---|---|---|
| `pm_rating_mechanism_a` | 36 | more / less, inclusive thresholds, floor at 1, loss-KPI (negative) thresholds, rubric 1-5 |
| `pm_pct_mechanism_b_base` | 28 | zero gate, multiples 0 / 100 / 200, clamp at 0, negative target -343 both directions |
| `pm_pct_mechanism_b_excellence` | 20 | zero gate, excellence cap, clamp at 0, negative target -343 both directions |
| `talent_category` | 19 | all 15 cells, missing or unknown axis |

The 171 a644fd6 golden cases (156 scoring, 15 talent) all give the same result at `cc994df2`.

## Falsification

Each mutation is applied to a copy of the extracted segment; the committed fixture must fail on a case tagged with
that guard.

| Mutated | Guard | Cases failing |
|---|---|---|
| `pm_rating_mechanism_a` `rating = 1` -> `None` | floor-at-1 | 5 of 36 |
| `pm_rating_mechanism_a` `>=` -> `>` | inclusive-threshold | 11 of 36 |
| `pm_pct_mechanism_b_base` `<=` -> `<` | zero-gate | 1 of 28 |
| `pm_apply_multiple` clamp removed | clamp-at-0 | 2 of 28 |
| `pm_pct_b_transform` negative flip removed | negative-target | base 7 of 28, excellence 5 of 20 |
| `pm_pct_mechanism_b_excellence` clamp removed | clamp-at-0 | 3 of 20 |
| `pm_pct_mechanism_b_excellence` cap removed | excellence-cap | 5 of 20 |
| `talent_category` axes swapped | table | 15 of 19 |
| `TALENT_BOX_CATEGORIES` ME/High -> Super Star | table | 1 of 19 |

Not falsifiable by behaviour: `talent_category`'s missing-axis early return. The table lookup already returns None for
a missing or empty axis, so removing the guard changes nothing observable.

## TypeScript port

`packs/performance/onehr/source-scorers.ts` ports the four scorers (and the transform, multiplier and talent table)
argument for argument. `test/onehr-parity-cc994df2.test.ts` (vitest, no database) holds it to every fixture case
exactly, checks provenance, runs the same 10 mutants as TypeScript and requires each to be caught on a case tagged
with its guard, and records the native `scoreKPI` gap: it still follows a644fd6 and differs only on negative-target
and clamp-at-0 cases. Moving `scoreKPI` onto these rules is P2 step 5.

```bash
npx vitest run --config vitest.nodb.config.ts --project node test/onehr-parity-cc994df2.test.ts
```

## Drift (slice 3)

`drift.py` compares two OneHR commits for the targets, read-only (`git show`, never checkout) and non-blocking:

```bash
python3 scripts/onehr-parity/drift.py --repo <leadership-360-staging> --head <ship sha>            # base = manifest
python3 scripts/onehr-parity/drift.py --repo <...> --base <sha> --head <sha> --check               # exit 1 if undecided
```

It extracts each target on both sides (one at a time, so a target missing on one side is reported on its own), marks
it unchanged / changed / missing / added by normalised-AST hash, re-runs every case on both sides in the sandbox
(a helper gone on one side raises, never passes silently), and writes `fixtures/source-drift-<head>.json`. Every
target that is not unchanged needs a decision (`port`, `defer` or `reject`) with a reason; a re-run keeps the
decisions already filled. `tests/test_drift.py` and `test/onehr-parity-drift.test.ts` fail while any committed record
is undecided, and both falsify that guard.

Committed records:
- `source-drift-cc994df2.json`: 209efb7f -> cc994df2 (the D1 re-baseline). `pm_pct_mechanism_b_base` changed and
  `pm_apply_multiple` was added: a refactor (multiplier split out on 24 Nov) with all 103 cases equal on both sides.
  Both `port` under D1 (Chris 7 Dec: "Yes, re-baseline").
- `source-drift-c18c8cec.json`: cc994df2 -> c18c8cec (OneHR `main` on 7 Dec 16:12 MYT): no target changed.

Wiring `drift.py` into OneHR's ship queue and starting `ai-hr parity change list.md` wait on the parity change-list
rule (B5), which is Chris's.

## Next (slice 2)

Slice 2 widens `targets.json` to the ~36 further pure functions in the plan's ranked list; several read app globals
(settings, curve tables), so it needs declared stubs or literal-table targets per function, and `ai_draft.py` as a
second source file (targets.json holds one `file` today). Each new scorer gets cases, a TS port and vitest, as here.
