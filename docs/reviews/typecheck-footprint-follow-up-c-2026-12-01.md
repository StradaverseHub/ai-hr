# Type-check footprint: ADR-0184 follow-up (c) findings — 1 December 2026

> Review record. It measures and recommends; it changes no limit, workflow behaviour or compiler. The heap
> (8192/12288 MB), runner class, RSS budget and 1.5 GiB floor are owner-gated and untouched. TypeScript stays 5.9.3.

- **Decision it serves:** [ADR-0184](../adr/0184-application-type-authority.md), approved follow-up (c). Earlier
  results: [proposal, "Follow-up (c): first hosted trace"](build-typecheck-memory-proposal-2026-11-30.md#follow-up-c-first-hosted-trace).
- **Question:** can the binding step of the `typecheck` job, `tsc -b test/tsconfig.json`, be split so that peak
  memory falls without losing coverage? Which type families make up the footprint?
- **Answer in one line:** a split cuts the test step from 10.5 GiB to 5.0–6.0 GiB with proven equal coverage and
  about the same total time. It cannot be adopted yet: on today's candidates, 1–3 test lines report TS2589 inside a
  shard but not in the single project, because TypeScript's instantiation limit depends on what earlier files cached.
  Those lines need fixing first. After a split, the whole application program (9.2–9.8 GiB) becomes the job's limit.

## Method

Every number comes from standard GitHub-hosted `ubuntu-24.04` runners (16 GB, 4 vCPU) through
`alpha-focused-checks.yml`. The workflow was dispatched from the measurement-only controller branch
`claude/measure-tsplit-ctl`, against the measurement-only candidate aliases `claude/measure-tsplit-s25` and
`claude/measure-tsplit-main`. All three branches were deleted afterwards. Each variant ran on its own runner, with the
same `--max-old-space-size=12288` as `typecheck.sh`, after `next typegen` and after
`tsc -b tsconfig.typecheck-declarations.json`. Peak RSS is `/usr/bin/time -v` "Maximum resident set size" of the
compiler process, in KiB, converted here to GiB (÷1024²). The proposal's "11.0 GB" for the test project is that same
figure: 11.0 million KiB, which is 10.5 GiB.

| Candidate | SHA | Why |
|---|---|---|
| Rewards v42 stages 2–5 (`claude/rd42-stages2-5`) | `f8dae27326` | Largest known program; the proposal's trace candidate |
| `main` after PR 375 | `f83af0fbb6` | Current authority baseline |

| Round | Controller | Runs (stages 2–5 / main) | What it measured |
|---|---|---|---|
| 1 | `7b4acb3d70` | [46469281251](https://github.com/StradaverseHub/ai-hr/actions/runs/46469281251) / [46469289903](https://github.com/StradaverseHub/ai-hr/actions/runs/46469289903) | Gate-exact baseline, 2/4/8 range shards, 4 hash shards, one-process solution, both traces with `types.json` |
| 2 | `da69f706f1` | [46474737850](https://github.com/StradaverseHub/ai-hr/actions/runs/46474737850) / [46474821746](https://github.com/StradaverseHub/ai-hr/actions/runs/46474821746) | Shards that root the original program's global-scope files |
| 3 | `1d5a9afbaf` | [46479806812](https://github.com/StradaverseHub/ai-hr/actions/runs/46479806812) / [46479813189](https://github.com/StradaverseHub/ai-hr/actions/runs/46479813189) | The same shards in the original root order, plus a 1-shard control |

Artifacts (`type-split-*`, 14-day retention) hold only step timings, compiler diagnostics, the coverage proofs and the
`types.json` summaries; the trace files themselves were deleted on the runner.

## 1. Baseline: the gate-exact `typecheck` job

From the canonical `typecheck` job (`typecheck.sh`, unchanged) in round 1:

| Step | Stages 2–5 peak RSS / wall | main peak RSS / wall |
|---|---|---|
| `tsc --noEmit` (whole `tsconfig.json`) | 9.81 GiB / 4:11 | 9.17 GiB / 5:18 |
| `tsc -b tsconfig.typecheck-declarations.json` (`noCheck` emit) | 6.97 GiB / 1:16 | 6.91 GiB / 1:45 |
| `tsc -b test/tsconfig.json` | **10.52 GiB / 11:15** | **10.47 GiB / 14:00** |

The test project is both the memory peak and most of the job's time: 11,011 files (4,770 test roots, 4,130 emitted
declarations), 3.55 M types, 25.8 M instantiations, 10.30 GiB of heap in use (`Memory used: 10,804,966K` of the 12 GiB
heap) and 615 s of check time. The whole application program checks 4.39 M types in about 230–255 s. Per type, the test
project is about three times slower. Section 4 shows why. With setup, the job takes about 20–25 of its 30 minutes.

## 2. The split and its coverage proof

`.github/ci/test-shards.mjs` (in this PR, not wired into any gate) generates the shards on the runner from
`test/tsconfig.json`'s own resolved root list, so a new test file always lands in a shard. Each
`test/tsconfig.shard-K.json` `extends` `test/tsconfig.json`, references the same declarations project and differs only
in `files` and `tsBuildInfoFile`. `prove` then checks the following with the installed compiler:

1. **Options.** Every shard's resolved `compilerOptions` deep-equal the original's, except `tsBuildInfoFile`
   (and the internal `configFilePath`).
2. **References.** Every shard references exactly the original's projects, so every test is checked against the same
   declarations.
3. **Roots.** Every test root is in exactly one shard. Every shared root is in every shard. Shared roots are the
   original roots outside `test/`, test files that change the global scope, and global-scope files from item 4.
4. **Programs** (program creation only, no checking). Every shard program lies inside the original program, and it
   contains every file of the original program that changes the global scope: scripts, ambient module declarations and
   module augmentations.

Item 4 was needed. In round 1 the proof refused: the shards lacked `playwright/types/test.d.ts` and the Tiptap
extensions that augment `@tiptap/core`. Those files reach the single project through *some* test, and every test sees
them. The unproven shards reported the consequences: 14 × TS2769 (`'animations' does not exist in type
'ScreenshotOptions'`) and TS2339 (`Property 'undo' does not exist on type 'SingleCommands'`). Generation now roots every
global-scope file of the original program in every shard, except TypeScript's own lib files (131 shared roots in all;
the original program has 212 global-scope files). From round 2 onward the proof passed on every variant
and both candidates: 4,770 / 4,744 test roots, 11,011 / 10,941 original program files.

`prove` itself takes 12–19 s and 3.0 GiB. Its pure contracts are unit-tested in `.github/ci/test-shards.test.mjs`
(added to the focused controller regression checks).

## 3. Results

Order-preserving shards (round 3), one compiler process per shard. "Total" is the sum of shard check walls.

| Variant | Stages 2–5: max shard RSS / total | main: max shard RSS / total | Shards with errors |
|---|---|---|---|
| Single project (gate-exact, round 1) | 10.47 GiB / 629 s | 10.46 GiB / 636 s | none |
| 1 shard (control) | 10.52 GiB / 837 s | 10.42 GiB / 950 s | none |
| 2 range shards | 7.35 GiB / 652 s | — | 1 of 2 |
| **4 range shards** | **5.02 GiB / 615 s** | **5.95 GiB / 937 s** | 1 of 4 |
| 8 range shards | 4.75 GiB / 1,051 s | 4.98 GiB / 838 s | 2 of 8 / 1 of 8 |
| 4 hash shards | 7.25 GiB / 1,024 s | — | 3 of 4 |
| 4 range shards in one `tsc -b` solution (round 1) | 9.33 GiB / 1,174 s | — | — |

- **Memory.** Four contiguous shards roughly halve the peak. Each one reaches only 1,894–2,524 of the 4,130 emitted
  declarations, and 1.2–1.7 M types. Eight shards add little over four (4.75 vs 5.02 GiB): every shard pays a fixed cost
  of about 2.6 GiB for libraries and declarations. Hash shards mix unrelated tests and reach more declarations, so they
  stay at 7.25 GiB.
- **Time.** Four range shards take about the same total time as the single project. Run-to-run variance between hosted
  runners is about ±30%: the same 1-shard config took 837 s and 950 s. Eight shards are slower in total.
- **One process does not help.** `tsc -b` over a solution of the four shards peaked at 9.33 GiB and took 1,174 s. The
  shards must be separate processes.
- **The control is neutral.** One generated shard with every root reports no errors, the same as the original project.
  The generated config itself changes nothing.

### The verdict is not yet equal: TS2589 depends on check order

Coverage is proven equal, but the verdict is not identical. In rounds 2 and 3, every error is TS2589 ("Type instantiation is
excessively deep and possibly infinite"). Every site inspected (all of round 3's) is the same pattern in a
`.dom.test.tsx` file:

```ts
const catalogs = {en, ms, zh, ta, th, vi};                                   // six distinct JSON types
createTranslator({locale, messages: catalogs[locale], namespace: 'payrollTaxBasis'});
```

- **Round 2** (shards sorted alphabetically, shared roots first): 10–11 such files failed.
- **Round 3** (each shard in the original root order): 1–3 files per split failed. On stages 2–5 that was
  `0af23331-exemption-limits.dom.test.tsx` in every variant, plus `ai-config-privacy-note`,
  `attendance-approval-progress-237c31e6` or `offboarding-postings-presentation`. On main, shard 4 of 4 or shard 7 of 8
  failed.

TypeScript counts *new* instantiations against a per-expression limit, so whether TS2589 fires depends on what earlier
files already cached. The original include order checks every `.ts` test before any `.tsx` test, which warms that cache.
A shard sees only part of that history. The lines pass in the single project by luck of order, and could start failing
there too if unrelated earlier tests are removed. There are 319 `createTranslator` calls in `.tsx` tests, and most use
this union-of-catalogues pattern.

**Could a shard hide an error the single project reports?** Semantic diagnostics (assignability, missing properties,
overloads) depend only on the declarations and the global scope, and items 1–4 prove those identical. Only
resource-limit and circularity diagnostics (TS2589, TS2321, TS2590, TS7022 and similar) depend on order. A shard's
instantiation cache at any file is a subset of the single project's, so those limits fire at least as often in a shard.
The round 2–3 results match that direction: shards only ever added errors. This is a strong argument, not a proof.
That is why the split stays unwired until the shards and the single project agree on real candidates.

## 4. Largest type families (`types.json`, stages 2–5)

Summarised on the runner by a streaming reader (one type per line; the multi-GB file never left the runner).

**Whole application program** (`tsconfig.json`, 4.39 M types):

| Family / area | Types | Share |
|---|---|---|
| Anonymous object/function/JSX-attribute types | 1.41 M | 32% |
| `drizzle-orm` (query builders: `PgSelectQueryBuilderBase` 66 k, `QueryPromise` 60 k, `TypedQueryBuilder` 54 k, `Column` 47 k, `PgSelectBase` 38 k, `PgSelectHKT` 27 k, nullability/alias helpers) | 0.95 M | 22% |
| TypeScript lib (`Array` 90 k, iterators, `Promise`) | 0.74 M | 17% |
| `zod` (`$ZodType` 56 k, `ZodType` 43 k, `_ZodType` 40 k, `$ZodObject` 13 k) | 0.50 M | 11% |
| String literal types | 0.61 M | 14% (by flag) |
| Application sources (`app` 272 k, `core` 115 k, `components` 93 k, `lib` 56 k) | ~0.6 M | ~13% |

The biggest single application file is `app/admin/actions.ts` (33 k types). `@types/node`'s `RelativeIndexable` has
99 k instantiations, one per typed-array/array element type. No single type dominates. This confirms the proposal's
reading that heap scales with breadth.

**Test project** (3.55 M types):

| Family / area | Types | Share |
|---|---|---|
| String literal types, mostly message keys: `use-intl` `NamespacedMessageKeys` unions of **44,304** members, anonymous unions up to 50,266 | 0.85 M | 24% |
| Test files' own literals (`statutory-trace-69d6ed3c.test.ts` alone: 95 k types) | 0.68 M | 19% |
| `@vitest/expect` + `@testing-library/jest-dom` matchers (`Matchers` 77 k, `TestingLibraryMatchers` 2 × 38.5 k, `JestAssertion` 38.5 k): one set per distinct `expect()` argument type | ~0.32 M | ~9% |
| `drizzle-orm` | 0.31 M | 9% |
| TypeScript lib | 0.56 M | 16% |

The catalogue-union translator pattern is the outlier. It builds 44 k-member key unions once per catalogue type, and it
is the site of every TS2589 above. It probably also explains why the test project checks about three times slower per
type than the application program.

## 5. What a split buys at job level

After a split, the job's peak moves to the whole `tsc --noEmit` step: 9.2–9.8 GiB RSS, about 10.0 GB of heap in use
of 12 GiB. The job peak falls only about 0.7 GiB (10.5 → 9.8 GiB on stages 2–5). The 6.9–7.0 GiB declarations emit
stays as a second floor. The test step's ~2 GiB heap margin becomes ~6 GiB, so test growth stops being the risk. The
application program becomes the risk, and it cannot be split the same way: it is not layered into acyclic projects.
In time, four shards run in one job cost about the same as today. Running them as parallel jobs would cut the job's wall
time by roughly 8–10 minutes, but it would add runners. That is a capacity choice for the coordinator, not part of this
finding.

## Recommendation

1. **First, remove the order-dependent TS2589 sites (test-only).** Replace the union-of-catalogues `createTranslator`
   calls with a small typed test helper that hands `createTranslator` one catalogue type, for example messages typed as
   `typeof en`. Key parity across locales is already a separate concern of the message tests. Then re-measure the test
   project with this harness. It should remove every shard TS2589 and the 44 k-member key unions, and probably a
   material share of the test project's 615 s check time and 0.85 M literal types. This needs no owner gate. It is a
   normal reviewed test change, but it touches up to 319 call sites, so it should land between release batches.
2. **Then adopt four contiguous shards, one process each, in the original root order,** generated and proven on every
   gate by `.github/ci/test-shards.mjs`. The gate refuses if the proof fails or if any shard reports a diagnostic. The
   1-shard control shows the configs are neutral. Adopt only after hosted runs on the then-current release candidates
   show zero diagnostics in every shard. Two implementation notes:
   - `typecheck.sh` is in `compiler-cache.mjs`'s `CODE_PATHS`, so the first gate after that merge cannot reuse the
     published whole-compiler graph and runs the whole compiler cold once.
   - The generated configs are untracked files in the candidate checkout. They must be written after the whole
     compiler's `sourceClean` check and removed afterwards.
3. **Treat the whole application program as the next limit** (9.8 GiB RSS / ~10 GB heap on stages 2–5). Splitting it
   is not recommended. Measured, family-targeted reductions are the lever: explicit result types on the hottest Drizzle
   select helpers, and fewer inferred Zod schema types crossing module boundaries. Each needs its own before/after trace.
4. **TypeScript 7 (native checker)** stays a separate owner decision. Nothing here upgrades the compiler.

## Not changed

No heap, runner class, RSS budget or floor was changed. No workflow behaviour changed: the only workflow edit adds
`test-shards.test.mjs` to the focused controller regression list. No candidate file and no compiler changed. The
measurement controller and both candidate aliases were deleted after the runs.
