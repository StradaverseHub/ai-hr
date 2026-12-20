# `next build` type-check memory: owner decision proposal (30 November 2026)

Status: **decided.** On 30 November 2026 the owner answered this proposal, relayed verbatim by the release coordinator:
**"Approve (b) and (c)"**. Route (b) is approved (question 1), and so is the (c) follow-up investigation (question 3).
The (a2) fallback (question 2) is not approved. The decision is recorded in
[ADR-0184](../adr/0184-application-type-authority.md). It supersedes the 18 November decision in
[build-capacity-8192-proposal.md](build-capacity-8192-proposal.md) **for the in-build checker only**: heap 8192,
runner class, the 12.5 GiB RSS budget and the 1.5 GiB floor are unchanged. This is not production authority and
not release evidence. The text below is the proposal as the owner read it; measurements after the decision are
appended at the end.

## The decision in one paragraph

Rewards v42 stages 2–5 (`claude/rd42-stages2-5`) cannot reach staging. `next build` fails on hosted runners
because the TypeScript checker that Next starts *inside* the build runs out of its 8 GiB heap. The machine still
has about 4 GiB free when this happens. The separate whole-repository typecheck job, which checks a **superset**
of the same files with the same compiler options and a 12 GiB heap, passes in under 5 minutes. Stage 1 alone
already runs at that 8 GiB limit, so splitting the release does not fix this. Every branch built on top of stage 1
will hit the same limit. **Recommended: route (b).** Make the existing whole-repository typecheck job the single
type authority for the application files. `next build` then stops type-checking the application a second time,
but only with a mechanically proven equal-coverage binding (conditions below). This adds the most headroom
(the 8.6 GiB checker leaves the build entirely, and the build gets 10–16 minutes faster). It needs no change to the
8192 ceiling, the runner class, the RSS budget or the 1.5 GiB floor. It does change who owns the type check,
which is why it needs the owner.

## Evidence

All runs are `alpha-focused-checks.yml` on standard GitHub-hosted 16 GB Linux runners, heap profile
`hosted-linux-16g-8192`, Next.js 16.4.1 (Turbopack). The figures come from each run's `next-build-memory`
artifact (`build-memory.json`, `build-process-memory.json`) and job logs.

| Run | Source | Build result | In-build `tsc` | Peak RSS (GNU time, = `next` at compile end) | Min sampled MemAvailable | Handoff |
|---|---|---|---|---|---|---|
| [46366697573](https://github.com/StradaverseHub/ai-hr/actions/runs/46366697573) stage 1 | `bb0fe98b` | exit 0, verdict `warn`, 838 s | ran 644 s, RSS 8,599,628 KiB; "Finished TypeScript in 11.0min" | 10,877,496 KiB (10.37 GiB) | 3,769,356 KiB | released after 12.3 s (next fell to 0.24 GiB) |
| [46408959338](https://github.com/StradaverseHub/ai-hr/actions/runs/46408959338) stages 2–5 | `5639755d` | exit 1, **floor fail**, 938 s | **FATAL heap OOM** at ~592 s of `tsc` uptime; RSS 8,611,400 KiB | 10,948,132 KiB | **955,920 KiB (0.91 GiB)** | **hit the 90 s cap**: next still held 8.21 GiB |
| [46412102725](https://github.com/StradaverseHub/ai-hr/actions/runs/46412102725) stages 2–5 | `03f37b1f` | exit 1, 1,173 s | **FATAL heap OOM** at ~869 s of `tsc` uptime; RSS 8,604,076 KiB | 10,924,480 KiB | 4,094,104 KiB | released after 13.0 s (next fell to 1.47 GiB) |

Both stages 2–5 logs end with `Scavenge 8009 (8217) -> 7994 (8217) MB … FATAL ERROR: Ineffective mark-compacts near
heap limit` from the `tsc` child pid, followed by `Failed to type check.` This is the V8 heap limit, not physical
memory: in run 46412102725 the runner still had 3.9 GiB available.

The same jobs' whole-repository `typecheck` (`.github/ci/typecheck.sh`, `--max-old-space-size=12288`, after
`next typegen`, no other large process on its runner):

| Run | `tsc --noEmit` (tsconfig.json) | `tsc -b` declarations | `tsc -b test/tsconfig.json` |
|---|---|---|---|
| 46366697573 stage 1 | 3:24, 9,924,340 KiB | 0:58, 7,139,216 KiB | 8:43, 10,955,424 KiB |
| 46408959338 stages 2–5 | 3:50, 9,487,648 KiB | 1:06, 7,207,340 KiB | 9:12, 11,025,956 KiB |
| 46412102725 stages 2–5 | 4:52, 10,269,656 KiB | 1:34, 7,259,068 KiB | 14:02, 10,961,628 KiB |

Recent canonical release-gate builds on main/alpha (before Rewards): [46380629116](https://github.com/StradaverseHub/ai-hr/actions/runs/46380629116)
and [46395916001](https://github.com/StradaverseHub/ai-hr/actions/runs/46395916001) took about 501 s and 658 s from
wrapper start to the handoff report. The `canonical-build` command timeout in `next-application-cache.mjs` is 720 s.
Peak RSS was 10.91 GiB in both, and minimum MemAvailable was 3.70/3.95 GiB.

### What the evidence shows

1. **The heap cap is reached, not physical memory.** Next 16.4.1 runs the CLI checker by default
   (`experimental.useTypeScriptCli` defaults to `true`). It spawns `process.execPath tsc.js --project
   tsconfig.build.json --noEmit …` with `env: {...process.env}`
   (`node_modules/next/dist/lib/typescript/runTypeScriptCli.js`). So `tsc` inherits `NODE_OPTIONS=--max-old-space-size=8192`.
   Next offers no setting for a separate checker heap.
2. **Stage 1 is already at the cliff.** Its in-build `tsc` plateaued at the same 8.60 GiB RSS as the failing runs
   (the plateau an 8192 MB heap produces). It took about 10.7 minutes, against 3.4 minutes for the larger whole-repository
   check with a 12288 MB heap. That pattern means heavy garbage collection near the limit. Stage 1 passed, but with
   almost no margin.
3. **The whole-repository check is a superset with identical options.** `tsconfig.build.json` only `extends`
   `tsconfig.json` and replaces `exclude` with a longer list (`scripts`, `scratchpad`, `.next/dev`,
   `vitest*.config.ts`, `drizzle.config.ts` added). `compilerOptions` and `include` are inherited unchanged, so every
   root file of the build check is a root file of the whole check under the same options. The typecheck job runs
   `next typegen` first, so `.next/types` is present (Next docs: `next typegen && tsc --noEmit` is the supported
   way to validate route types outside a build).
4. **Each release gate type-checks the application twice.** The `typecheck` job does it, then `next build` repeats it.
   The second check is the one that does not fit.
5. **Compile-end teardown varies.** In run 46408959338, Turbopack's teardown held 8.21 GiB past the 90 s handoff
   cap. That run would have failed the 1.5 GiB floor even without the heap OOM. Any route that keeps a large
   `tsc` inside `next build` keeps this overlap risk.
6. **There is a timeout risk.** The stage 1 focused build took 838 s end to end. Main's canonical builds take
   501–658 s of a 720 s command timeout. A `tsc` that thrashes near its heap limit also eats that time budget.
   *Unverified:* whether PR 366 passes the canonical gate's 720 s limit. Check it before relying on stage 1
   reaching staging.

No new measurement runs were made for this proposal. Measuring route (a) needs a heap above the hard ceiling,
which is the owner-gated value. Measuring route (b) needs the guarded type-check assertions changed. Both belong
after the decision (see "Adoption measurements").

## Routes compared

Memory figures are per 16 GB runner (MemTotal 15.33–15.61 GiB, no swap). "Concurrent during type check" means
`tsc` + `next` after handoff release (0.24–1.59 GiB measured) + other children (~0.55 GiB measured).

### (a) Raise the type-checker heap only

- **Headroom gained:** heap +2 GiB at 10240 MB, or +4 GiB at 12288 MB. The whole-repository superset needs about 10.3 GiB
  RSS at 12288 today, so 10240 likely fits stages 2–5, with an unknown margin. 12288 matches the typecheck job.
  `tsc` time should drop from 11–16 minutes to about 4–5 minutes (less garbage collection), which also helps the 720 s timeout.
- **Memory cost:** the concurrent total during type check rises by about 1.7–2 GiB. Estimated MemAvailable is
  2–3 GiB while `next` has released. That is above the 1.5 GiB floor but with less margin than today. It is not measured. If teardown
  stalls as in run 46408959338 (next at 8.2 GiB), a 10 GiB `tsc` would exceed physical memory. Without swap,
  that means the kernel kills a process instead of the wrapper refusing cleanly.
- **Mechanism:** Next gives no checker-only heap setting, so this needs one of two things:
  - *a1:* raise `NODE_OPTIONS` for the whole `next build`. This also lifts the cap on the compiling `next` process
    and its workers. Its compile-phase growth is unmeasured and its peak is already 10.4–10.9 GiB RSS. **Not advised.**
  - *a2:* a `pnpm` patch of `next/dist/lib/typescript/runTypeScriptCli.js` that sets an exact, controller-admitted
    `--max-old-space-size` for the `tsc` child only. The repo already patches `fontkit` and `postgres` this way.
    The patch must be re-proven on every Next upgrade.
- **Coverage risk:** none. The same checker checks the same files.
- **Guards and tests that change:** `build-heap.mjs` admits a second, checker-only value under a new profile
  (`BUILD_HEAP_CEILING_MB` stays 8192 for `next`). `build-heap.test.mjs` adds admission and refusal cases.
  The patch needs a test proving the `tsc` child receives exactly the admitted heap and `next` does not. The handoff
  and its tests stay. The canonical and focused wrappers pass the admitted value. The 18 November decision is superseded for the checker process.
- **Rollback:** revert the patch and the admission. Every build returns to an 8192 checker, and stages 2–5 fail again.

### (b) Make the whole-repository typecheck job the type authority; `next build` stops re-checking (recommended)

- **Headroom gained:** the in-build checker (8.6 GiB RSS, 10–16 minutes) leaves the build. The build keeps its
  compile peak (10.4–10.9 GiB) and page-data phase. The compile-to-type-check overlap that the handoff manages
  disappears. Build time falls from 838–1,173 s to roughly 4–5 minutes, well inside the 720 s canonical timeout.
  Heap 8192, runner class, 12.5 GiB RSS budget and 1.5 GiB floor are unchanged. The type check keeps its existing
  separate runner at 12288. Its own remaining headroom (about 10.3 GiB RSS used of a 12 GiB heap) becomes the next
  limit to watch (see (c)).
- **Mechanism:** the only documented way to skip the in-build check is `typescript.ignoreBuildErrors: true`
  (Next docs, `memory-usage.md` "Disable static analysis"). `--experimental-build-mode=compile/generate` also skips
  application type checking (`build/index.js`), but it is experimental and splits the build into two processes.
  **Not advised.** The flag must be enabled **only** by an exact CI token bound to the source SHA, for example
  `AIHR_CI_APP_TYPECHECK_DELEGATED=<40-hex source sha>` admitted by the controller. Local and developer
  `next build` keep type-checking.
- **Coverage risk:** low, if all five conditions below are enforced mechanically. The real risk is process: an
  installable build whose same-SHA type check failed or never ran.
  1. *File-set proof:* in CI, `tsc -p tsconfig.build.json --listFilesOnly` ⊆ `tsc -p tsconfig.json --listFilesOnly`,
     and `--showConfig` `compilerOptions` are identical, on the candidate SHA. A failure refuses.
  2. *Generated types proof:* the `.next/types` tree produced by `next typegen` in the typecheck job hashes equal to
     the tree the build generates for the same SHA. Otherwise the build-generated route validators are unchecked.
  3. *Same-SHA binding:* every installable build (canonical gate, `build_only` gate, build/focused recovery routes,
     staging install) requires a passing whole-repository typecheck for the **same source SHA**. Today the gate's
     `typecheck` job is skipped when `build_only` is true, so that path must gain the check or require bound prior evidence.
  4. *Negative control:* an injected application type error makes the typecheck job fail. This replaces what
     `next-app-typecheck-probe.mjs` proves today for the in-build checker.
  5. *Focused runs:* a focused `linux-build` no longer proves types, so builder guidance and the focused workflow must
     pair it with `run_typecheck`. The evidence must say "build did not type-check; see typecheck job".
- **Guards and tests that change:** `next.config.ts` (token-gated `ignoreBuildErrors`, and its comment that Next re-checks
  application code). `next-app-typecheck-probe.mjs` (accepts only the exact token, or retires in favour of condition 4).
  The `ignoreBuildErrors!==true` and `Finished TypeScript in` / `!Skipping validation of types` assertions in
  `next-application-cache.mjs`, `next-build-cache.mjs` and `staging-build-install.mjs`, which instead require the bound
  token, the bound typecheck evidence and the `Skipping validation of types` line. Build-recovery log policy and tests
  (`build-recovery-policy.mjs`, `build-recovery.test.mjs`). `alpha-staging.yml` (`build_only` type authority; `verify`
  already needs `typecheck`). `alpha-focused-checks.yml` (pair build with typecheck). Tests: `next-application-cache.test.mjs`,
  `next-build-cache-policy` tests, `staging-build-install` tests, `ci.test.mjs` / `release-policy.test.mjs`, and new
  coverage-proof tests. The handoff becomes inert in the build and can stay. Retiring it is a later, separate change.
  Record this in an ADR and the CI policy.
- **Rollback:** revert the implementing commit. Builds type-check in-process again; stages 2–5 then fail at 8192 again.
  Builds already produced under (b) stay valid, because their same-SHA typecheck evidence exists.

### (c) Reduce the type-check footprint

- **Headroom gained:** unknown until measured. It needs a hosted `tsc --extendedDiagnostics --generateTrace` on stages 2–5.
- **Limits found:** Next runs `tsc --project … --noEmit`, not `tsc -b`, so **project references cannot split the in-build
  check**. Referenced projects would need prebuilt declarations, which Next does not produce. Narrowing
  `tsconfig.build.json` further barely helps, because `tsc` still checks every file the application imports, whatever
  `exclude` says. The real levers are type-level refactors of expensive types (found by the trace) and, longer term,
  the TypeScript 7 native checker. Next 16.4.1's CLI checker supports it, and it is not bound by the V8 heap, but a
  compiler major upgrade is a separate decision.
- **Coverage risk:** none for refactors. Upgrading the compiler needs its own review.
- **Guards and tests that change:** none for refactors. For TypeScript 7: `package.json` / lockfile and compiler-cache
  identities.
- **Rollback:** per change.
- **Verdict:** it cannot unblock stages 2–5 now, but it is needed. The whole-repository typecheck job is on the same growth
  curve: its test project already peaks at 11.0 GiB RSS with a 12 GiB heap.

### (d) Do nothing; release stages 2–5 in smaller pieces

- **Headroom gained:** none. Stage 1 alone already runs at the 8192 plateau and spends about 3× longer than an unconstrained check.
- **Coverage risk:** none.
- **Guards and tests that change:** none.
- **Rollback:** not applicable.
- **Verdict:** the smaller pieces are likely to fail as well, and the limit does not belong to Rewards. Once stage 1
  is on main, every later branch builds on a source tree already at the checker's heap limit, so unrelated work will
  start failing the same way. It delays releases without adding capacity.

## Recommendation

Choose **(b)**, with conditions 1–5 enforced by CI code and tests before the first staging build relies on it. Then
open **(c)** as a measured follow-up investigation (trace first, no compiler upgrade without a separate decision),
because the remaining type-check capacity (the typecheck job's 12288 heap) is finite.

If the owner does not want to move type authority out of `next build`, the fallback is **(a2) at 10240 MB for the
checker process only**. It keeps the in-build check, but it narrows the memory margin and adds a Next patch to
maintain. It should come with a hosted measurement proving the floor still holds.

## Questions for the owner

1. Approve route (b): the whole-repository typecheck job becomes the type authority for `tsconfig.build.json` files,
   and `next build` skips its own check only under an exact same-SHA CI token with conditions 1–5 enforced?
2. If not (b): approve (a2), a checker-only heap of 10240 MB through a reviewed `next` patch, on standard hosted 16 GB
   runners, with heap 8192 / 12.5 GiB RSS / 1.5 GiB floor unchanged for the `next` process?
3. Approve a follow-up (c) investigation, starting with a hosted type-check trace?

## Adoption measurements (after a decision, on hosted runners only)

Dispatch `alpha-focused-checks.yml` from the implementing branch, never on local resource slots.
- For (b): build stages 2–5 under the token, and record the `build-memory.json` verdict, duration and `Skipping validation
  of types`. Run the coverage-proof job on the same SHA. Run a negative-control branch with one injected application type
  error, which must fail the typecheck job. Then run one canonical build-only gate for timing against the 720 s limit.
- For (a2): run two stages 2–5 builds with the patched checker. Record `tsc` peak RSS, minimum MemAvailable against the
  1.5 GiB floor, and duration.

Merged, tested, installed and accepted remain separate states. None of this authorizes a staging install or production.

## Adoption measurements (30 November 2026)

After the decision. All runs use `alpha-focused-checks.yml` on standard GitHub-hosted runners, dispatched from the
implementing branch or a measurement alias branch. Each alias is that branch's code plus the named change, and none
of them is ever merged:
- `claude/type-authority-measure-rd42`: this change on `claude/rd42-stages2-5` (`f8dae273`), plus a trace job.
- `claude/type-authority-negative-control`: this branch plus one injected `TS2322` in `lib/roster-selection.ts`.

None of these runs is release evidence.

### Round 1: delegation with Next's default page-data workers

| Run | Candidate | Typecheck job | Build |
|---|---|---|---|
| [46447318941](https://github.com/StradaverseHub/ai-hr/actions/runs/46447318941) | stages 2–5 | success. Coverage: build program 8,168 files within whole program 8,591, identical options, negative control `TS2322` as required. Whole `tsc` 3:21 at 9.43 GB RSS; test project 8:38 at 11.0 GB | `Compiled successfully in 3.5min`, `Skipping validation of types`, no heap OOM. **Floor fail**: min MemAvailable 0.45 GiB, peak RSS 10.62 GiB |
| [46447325412](https://github.com/StradaverseHub/ai-hr/actions/runs/46447325412) | negative control | **failure, as required**: `lib/roster-selection.ts(19,14): error TS2322`, exit 2. Coverage 8,090 ⊆ 8,514 | compiled in 2.6 min and skipped types, so the build alone would have shipped the error. Floor fail: 1.17 GiB |
| [46447333276](https://github.com/StradaverseHub/ai-hr/actions/runs/46447333276) | this branch (main-based) | success | compiled in 3.2 min, delegated. Floor fail: 0.37 GiB |

**Finding.** Removing the in-build checker exposed a second overlap. Next starts its page-data workers (three by
default on a 4-vCPU runner, about 2.0–2.6 GiB each) within 0.5 s of compile end. The main `next` process still holds
its ~10.5 GiB compile peak at that point. Before delegation, the 10-minute type check sat between those two phases
and gave `next` time to release memory (12 s in stage 1). The builds exited 0, but the owner's 1.5 GiB floor
correctly refused them. **Fix within the decision's bounds:** delegated CI builds set `experimental.cpus: 1` (one
page-data/static-generation worker). Turbopack compilation does not read it, and the floor, heap, RSS budget and runner are unchanged.

### Round 2: delegation with one page-data worker

| Run | Candidate | Build (`Collecting page data using 1 worker`) | Min MemAvailable (floor 1.5 GiB) | Peak RSS |
|---|---|---|---|---|
| [46452062505](https://github.com/StradaverseHub/ai-hr/actions/runs/46452062505) | stages 2–5 | compiled 3.5 min, static pages 3.5 s, exit 0 | **2.13 GiB** pass | 10.43 GiB (warn) |
| [46452070026](https://github.com/StradaverseHub/ai-hr/actions/runs/46452070026) | negative control | compiled 3.3 min, exit 0 (typecheck failed on the injected `TS2322`, as required) | **3.81 GiB** pass | 10.44 GiB (warn) |
| [46452078596](https://github.com/StradaverseHub/ai-hr/actions/runs/46452078596) | this branch | compiled 2.4 min, exit 0 | **1.87 GiB** pass | 10.42 GiB (warn) |

The single page-data worker peaked at 2.9–3.0 GiB. Each job still failed, for a reason unrelated to memory: the focused
`build-check` step correctly refused the delegated build, because that step had not been given the controller token.
The canonical wrapper checks in-process and is not affected. The step now receives the token (round 3).

**Residual risk:** the main-based margin above the floor was 0.37 GiB. It depends on how quickly `next` releases its
compile memory after the single worker starts, and that varies between runs (1.87–3.81 GiB here). If a later build breaches the floor, the
next lever is to hold the page-data worker until `next` releases, the way `build-typecheck-handoff.mjs` held `tsc`.
That is a change for later, not part of this one.

### Round 3: all conditions end to end (one worker, token on the build-check step)

| Run | Candidate | Typecheck job | Build | Result |
|---|---|---|---|---|
| [46458077058](https://github.com/StradaverseHub/ai-hr/actions/runs/46458077058) | stages 2–5 | success. Coverage 8,168 ⊆ 8,591, identical options, negative control `TS2322`. Whole 3:27 / 9.99 GB, test project 9:49 / 11.0 GB | 227 s step, compiled 3.0 min, delegated, generated types `81a41815…` equal `next typegen` and equal the typecheck job's. Min MemAvailable **2.02 GiB**, peak 10.45 GiB | **success** |
| [46458090419](https://github.com/StradaverseHub/ai-hr/actions/runs/46458090419) | this branch (main-based) | success. Coverage 8,090 ⊆ 8,514. Whole 4:41 / 10.1 GB, test project 11:51 / 11.0 GB | 223 s step, delegated, types `339f7ab8…` equal on both sides. Min MemAvailable **2.74 GiB** | **success** |
| [46458083742](https://github.com/StradaverseHub/ai-hr/actions/runs/46458083742) | negative control | **failure, as required**: `lib/roster-selection.ts(19,14): error TS2322` | 224 s, delegated, success: the build alone does not catch the error | failure, as required |
| [46458116595](https://github.com/StradaverseHub/ai-hr/actions/runs/46458116595) | `run_build` without `run_typecheck` | not run | not run | **resolve refused, as required** (condition 5) |

Stages 2–5 now build in under 4 minutes, against 838–1,173 s with the in-build checker, with no heap OOM, inside the
unchanged floor, heap, RSS budget and runner class.

### Canonical wrapper: `build_only` on this branch

The coordinator dispatched [46465870354](https://github.com/StradaverseHub/ai-hr/actions/runs/46465870354) (`alpha-staging.yml`, `build_only`, controller and candidate `6e826d12`): **success**.
- `resolve` ran the complete CI controller test list on Linux and passed, including `type-authority.test.mjs` and `build-recovery.test.mjs`.
- The build step received `AIHR_CI_APP_TYPECHECK_DELEGATED` set to the candidate SHA. The wrapper reported
  `delegated (ADR-0184)`. Generated route types `339f7ab8…` equal `next typegen` and equal the focused typecheck
  runs of the same tree.
- The application graph lookup was skipped, nothing was restored or published, and owned cleanup succeeded.
- The typecheck handoff stayed `not_observed`, because no `tsc` ran.
- `canonical-build` took **291 s** of the 720 s command timeout (main's builds took 501–658 s with the in-build checker). The whole step took 294 s.
- Peak RSS was 10.47 GiB (`warn`, as on every build) and minimum MemAvailable was **2.49 GiB**: `within` the 1.5 GiB floor.
- `production-build-v1` was published.
- As designed, `typecheck`, `verify` and every other gate job were skipped (`deployment-hold` passed with deployment disabled).

**Condition 3 in `build_only`:** the run does not itself run or demand a typecheck. Its packet is not installable on
its own: the release verifier refuses any run whose `typecheck` job was skipped, and any controller other than main or
alpha. A `build_only` packet becomes installable only through build recovery, which now explicitly requires the original
gate's same-SHA `typecheck` success.

**Still not exercised on hosted runners:** `verify`'s generated-types equality step. It runs only in a full gate. Its logic is
covered by `type-authority.test.mjs`, and both of its inputs were produced on hosted runners: the canonical
`339f7ab8…` here, and the typecheck job's `339f7ab8…` in 46458090419.

### Follow-up (c): first hosted trace

Run 46447318941 `type-trace`, TypeScript 5.9.3, stages 2–5, `--incremental false`, 12288 MB heap:

| Program | Files | Types | Instantiations | Memory used | Check time | Wall / peak RSS |
|---|---|---|---|---|---|---|
| `tsconfig.build.json` (Next's in-build program) | 8,168 | 4.29 M | 22.3 M | **9.43 GB** | 192 s | 3:23 / 9.59 GB |
| `tsconfig.json` (whole) | 8,591 | 4.39 M | 22.7 M | 10.02 GB | 228 s | 4:00 / 10.18 GB |

- The in-build program needs about 9.4 GB of heap. That is why it cannot finish under 8192 MB, and why stage 1
  (just below it) collected garbage for 10+ minutes.
- `--generateTrace` (3:27 of check, 10.5 GB RSS) shows **no single pathological type**. The slowest file takes 4.7 s of
  208 s: `lib/assistant-actions/module-action-http.ts`. It is followed by `app/admin/personnel/[employmentId]/page.tsx`
  (3.8 s), `components/ai-centre/how-it-works.tsx`, `core/employment-review.ts`, `core/read.ts`, `db/schema.ts` and
  `core/payroll.ts`, each about 1.8–2.3 s. By area: `core` 41 s, `app/admin` 27 s, `components` 13 s, `app/payroll` 11 s,
  `app/lifecycle` 11 s.
- **Reading:** memory scales with the total number of types and instantiations, so a few type refactors will not buy
  material headroom. The whole typecheck job now holds the authority at 12288 MB. It uses 10.0 GB for the whole
  program and 11.0 GB for the test project, so its margin is about 1–2 GB.
- **Next (c) steps:** split the test project (it is a `tsc -b` project and can be split, unlike Next's in-build
  program); analyse `types.json` for the largest type families (the trace step drops it today because of its size);
  and bring a separate owner decision on the TypeScript 7 native checker. No compiler upgrade is made here.
- **Results (1 December 2026):** [typecheck-footprint-follow-up-c-2026-12-01.md](typecheck-footprint-follow-up-c-2026-12-01.md).
  Four test-project shards halve the test step's peak with proven equal coverage, but are not adoptable until the
  order-dependent TS2589 sites are fixed. After a split, the whole application program becomes the job's limit.
