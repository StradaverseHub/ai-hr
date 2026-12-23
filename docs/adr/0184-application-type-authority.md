# ADR-0184 — The whole-repository typecheck job is the application's type authority

> Decision record at its recorded date; implementation/status observations are historical. Verify current source and later amendments. [Branch/release policy](../REPOSITORY-AND-ENVIRONMENTS.md) governs operations.

- **Date:** 2026-11-30
- **Status:** Accepted. The owner's words, relayed verbatim by the release coordinator on 30 November 2026 for
  [PR 375](https://github.com/StradaverseHub/ai-hr/pull/375): **"Approve (b) and (c)"**. Route (b) and the (c)
  follow-up investigation are approved. The (a2) fallback is **not** approved.
- **Proposal:** [build-typecheck-memory-proposal-2026-11-30.md](../reviews/build-typecheck-memory-proposal-2026-11-30.md)
  (evidence, alternatives and owner questions).
- **Supersedes:** the 18 November 2026 capacity decision ([build-capacity-8192-proposal.md](../reviews/build-capacity-8192-proposal.md))
  **for the in-build checker only**. The 8192 MB build heap, standard hosted 16 GB Linux runner class, 12.5 GiB RSS
  budget and 1.5 GiB available-memory floor all stay unchanged for `next build`.
- **Not:** production authority, a release PASS, a staging install or a compiler upgrade.

## Context

`next build` (Next 16.4.1) starts its own `tsc --project tsconfig.build.json --noEmit` child, which inherits the
build's 8192 MB heap. Rewards v42 stages 2–5 run that checker out of heap (runs 46408959338 and 46412102725) while
the runner still has memory available. Stage 1 already reaches the same 8.6 GiB plateau. The gate's separate
`typecheck` job checks a superset of the same files with the same compiler options at 12288 MB, and passes in about
4–5 minutes. Every release gate type-checked the application twice, and the second check is the one that no longer fits.

## Decision

1. **Authority.** The gate's whole-repository `typecheck` job is the single type authority for the application.
   The canonical `next build` (and the focused `linux-build`) skips its second application type check only when the
   controller passes the exact candidate SHA in `AIHR_CI_APP_TYPECHECK_DELEGATED`, equal to `AIHR_CI_HEAD`. The
   candidate's `next.config.ts` turns exactly that token into `typescript.ignoreBuildErrors`. Every other `next build`
   still type-checks itself: developer builds, the staging-box fallback in `deploy/deploy.sh`, the walkthrough
   workflows and the diagnostics workflow.
2. **Conditions, enforced by CI code and tests** (`.github/ci/type-authority.mjs`, `type-authority.test.mjs`):
   1. *Coverage.* After `next typegen`, the typecheck job proves that every file in the `tsc -p tsconfig.build.json`
      program is also in the `tsc -p tsconfig.json` program (`--listFilesOnly`), that both programs contain the
      generated `.next/types` route validators, and that the resolved `compilerOptions` (`--showConfig`) are identical.
   2. *Generated types.* The canonical build hashes `.next/types` after `next typegen` and again after `next build`.
      A delegated build refuses unless the trees are identical. The gate's `verify` job then requires the build's
      digest to equal the digest the typecheck job checked.
   3. *Same-SHA authority.* Release verification already requires the `typecheck` job to succeed for the same
      candidate (`release-policy.mjs`). A `build_only` replacement (`build-recovery-policy.mjs`) is admitted only if the
      original gate's same-SHA `typecheck` job succeeded; the policy now asserts this explicitly. The staging installer
      admits a delegated compiled config because an installation grant exists only for such evidence.
   4. *Negative control.* Every typecheck job compiles a deliberate `TS2322` under the build's exact compiler options
      (a `tsconfig` extending `tsconfig.build.json`) and refuses unless it fails with exactly that error. One hosted
      run with an injected application type error is recorded below.
   5. *Focused builds.* `alpha-focused-checks.yml` refuses `run_build` without `run_typecheck`. The build summary says
      the build did not type-check and names the typecheck job as the authority.
3. **One consistent mode.** Every consumer accepts a build only when the compiled config and the compiler output agree:
   either `Finished TypeScript in` with `ignoreBuildErrors` unset (in-build), or `Skipping validation of types` plus
   `Finished TypeScript config validation in` with `ignoreBuildErrors: true` and the exact token (delegated). Mixed or
   failed output refuses. This lets a candidate that predates this change still build, and type-check in-build, under
   the new controller.
4. **Implementation setting: page-data workers under delegation (one from 1 December 2026; two since the amendment below).** This setting is required to keep the
   unchanged 1.5 GiB floor; it is not one of the four protected limits. **Owner-accepted:** asked "Is limiting
   Next.js to one page-data worker during CI builds OK?", the owner answered "Yes, that's fine" (relayed verbatim by
   the release coordinator, 1 December 2026). Without the in-build checker, Next's page-data workers start within 0.5 s of compile end, while
   `next` still holds its ~10.5 GiB compile peak. With Next's default of three workers (about 2.0–2.6 GiB each), hosted
   runs reached 0.45, 1.17 and 0.37 GiB minimum available memory (46447318941, 46447325412, 46447333276), and the
   floor refused all three. Delegated CI builds therefore set `experimental.cpus: 1`. It changes only page-data and
   static-generation parallelism: Turbopack compilation does not read it, and static generation of 653–666 pages still
   takes 2–4 s. With one worker (2.9–3.0 GiB), the minimum was 2.13, 3.81 and 1.87 GiB (round 2), then 2.02, 3.92 and
   2.74 GiB (round 3, 46458077058, 46458083742, 46458090419). The main-based margin is the thinnest at 0.37–1.24 GiB.
   If it is ever breached, the next lever is to hold the worker until `next` releases memory, as
   `build-typecheck-handoff.mjs` held `tsc`.

   **Amended 1 December 2026: two page-data workers.** One worker outgrew its heap. Next strips
   `--max-old-space-size` from its static page-data workers (`isolatedMemory: true` in `createStaticWorker`,
   `next/dist/build/index.js`), so each runs at V8's default heap of about 2 GB, not 8192. The Reward Desk v42
   stages 2–5 routes took the single worker past that limit. Measured on the same stages 2–5 tree, on hosted 16 GB
   runners, in focused builds without the canonical wrapper or the hold:
   - **One worker** (46589832937): FATAL heap OOM in "Collecting page data" at about 2,037 MB of heap (worker RSS
     2.16 GiB). `next` peaked at 10.48 GiB, with 3.51 GiB minimum available.
   - **Two workers** (46593073014): passed. Workers peaked at 2.63 and 2.20 GiB RSS. `next` peaked at 10.46 GiB, with
     **2.08 GiB** minimum available, which is **0.58 GiB above the 1.5 GiB floor**. 239 s; 666 pages in 8.6 s.
   - **One worker as a thread** (`experimental.workerThreads: true`, 46593077267): passed. `next` peaked at 10.84 GiB
     (worker included), with 3.17 GiB minimum available, in 172 s. **Not chosen:** the flag is not in the installed
     Next docs, and it bypasses the decision 5 hold, which pauses a child process.

   Next offers no supported setting for the page-data worker heap. Patching Next (the earlier a2 route) is not
   approved. Asked "For the stages 2–5 build: two helper processes, or the threads flag?", the owner answered **"Two
   workers"** (relayed verbatim by the release coordinator, 1 December 2026).
   - Delegated CI builds therefore set `experimental.cpus: 2`. The heap, RSS budget, floor and runner are unchanged,
     and the decision 5 hold stays as is.
   - The hold pauses one page-data worker per build, so the second worker is not held. The canonical wrapper adds
     about 0.86 GiB of resident processes, so the canonical margin is measured separately (canonical build-only
     run) before the gate.
   - Canonical build-only run 46603350356 on the stages 2–5 tree (474feadebf), with the wrapper and the hold: passed.
     The hold paused a page-data worker for 13.3 s at 29 MB while `next` was at 10.58 GiB (owned tree 11.59 GiB);
     `next` then released to 0.44 GiB. Peak RSS was 10.59 GiB. Minimum available was **1.97 GiB**, which is
     **0.47 GiB above the floor**.
   - The thin margin makes the (c) footprint follow-up the next lever: reduce what each page-data worker loads, so
     the build depends less on worker count.

   **Worker threads tried and reverted, 1 December 2026; two workers stay pending footprint work.** Once PR 403
   (board 6a93d02e, payroll history pages) joined the stages 2–5 candidate, two worker processes hit the ~2 GB worker
   heap in "Collecting page data" (46646093263 at about 2,043 MB; 46649348686 at about 2,046 MB, peak RSS 10.52 GiB,
   3.03 GiB available). The owner chose worker threads ("Worker threads"; relayed as "Threads flag"), on condition of
   the canonical margin. Delegated builds were set to `experimental.cpus: 1, workerThreads: true` (candidate
   af4e0b4e45, kept on `claude/rd42-stages2-5-threads-evidence`).
   - Focused build 46651821645: passed. One worker thread, peak RSS 10.56 GiB, 3.86 GiB available.
   - **Canonical build-only 46651829977: failed.** Peak RSS **13.20 GiB** (fail above 12.50) and **0.96 GiB** minimum
     available (floor 1.50). With threads, page data runs inside `next` and overlapped its ~10.5 GiB compile peak in
     one process. The decision 5 hold had no worker process to pause ("state=not_observed").

   Threads failed the canonical floor, so delegated CI builds revert to `experimental.cpus: 2` and decision 4 stands
   at two workers. The owner then let other releases go ahead while the stages 2–5 build is slimmed down ("Yes, others
   go ahead", relayed by the release coordinator, 1 December 2026). Reducing what each page-data worker loads (the (c)
   footprint work) is now the route to a two-worker canonical build with real margin.

   **Amended 1 December 2026: delegated CI builds turn off prerender source maps; two workers stay.** The footprint
   work found what fills a page-data worker. Since Next 16.3, `enablePrerenderSourceMaps` defaults to true, so Next
   starts its page-data and prerender workers with `--enable-source-maps`, and Node keeps the parsed source map of every
   server chunk a worker loads. The stages 2–5 build (474feadebf, artifact of 46603350356) was measured locally by
   calling Next's own `isPageStatic` (`next/dist/build/worker`) over each half of the 976 routes in one process:
   - with source maps: **1.91** and **1.96 GB** of live heap per half, against the worker's ~2 GB V8 limit;
   - without: **0.71 GB** per half, and 0.97 GB for all routes together.

   Canonical build-only runs on hosted 16 GB runners, two workers, 8192 heap, with the wrapper and the decision 5 hold:
   - **Source maps off, with PR 403** (642dbde3fe, 46657060213): passed. Minimum available **3.61 GiB** (2.11 GiB above the
     floor), peak RSS 10.55 GiB; the hold released when `next` dropped to 1.40 GiB after 14.2 s.
   - Source maps on, without PR 403 (9abae61059, 46657404608): **failed**. Minimum available 1.48 GiB, under the 1.5 GiB
     floor; the hold reached its 30 s limit with `next` still at 8.04 GiB.
   - Worker threads (af4e0b4e45, 46651829977): **failed**, as recorded above (0.96 GiB, peak 13.20 GiB).

   Asked "Turn off source maps for CI builds and ship stages 2–5 with PR 403 again, or only turn off source maps and keep
   PR 403 separate?", the owner answered **"Yes, both"** (relayed verbatim by the release coordinator, 1 December 2026).
   Asked directly in the stages 2–5 release session "Add the source-map setting to the stages 2–5 build?", the owner
   answered **"Yes, add it"** (1 December 2026).
   - Delegated CI builds therefore set `enablePrerenderSourceMaps: false`, beside `experimental.cpus: 2`, with no worker
     threads; `type-authority.test.mjs` pins both. Every other build keeps Next's default. The heap, RSS budget, floor,
     runner and the decision 5 hold are unchanged.
   - Caveat: a prerender error in a delegated CI build prints an unmapped stack trace (bundled chunk positions). The
     built output is unchanged. To investigate one, rebuild outside delegation or use `next build --debug-prerender`.
   - Re-check on every Next upgrade that this option still exists and still controls the page-data workers'
     `--enable-source-maps`, and re-measure the canonical margin.

   **Amended 22 December 2026: production builds emit no Turbopack source maps.** By batch25 the compile itself peaked at
   about 11.8–12.3 GiB on every build, against the 12.5 GiB fail line, and the available-memory floor failed by luck
   (gates 50814714357: 1.27 GiB; 50840868893: 1.50 GiB). Seven focused builds showed that compiler threads, input source
   maps and the plugin runtime do not move the peak (11.6–12.0 GiB). A diagnostic build counted what Turbopack writes for
   the server: 16,861 code files (484 MB) and 15,818 source maps (1,295 MB), of which 8,993 maps are byte-identical copies
   that `scripts/dedupe-server-source-maps.mjs` removes only after the compiler has held them in memory.
   - With `turbopackSourceMaps: false` in the production phase (focused builds 50864418495, 50864424429): peak RSS
     **7.97** and **7.93 GiB**, minimum available **6.06** and **6.25 GiB**, verdict within budget, compile 3.0–3.1 min.
   - The owner answered **"Turn off server source maps if the runs pass"** (22 December 2026).
   - Scope: every production build, because the CI build is the deployed build. Browser source maps were already off.
     Development builds are unchanged. `test/next-build-source-maps.test.ts` pins the setting.
   - Caveat: a server error's stack trace in production logs now points at compiled server chunk positions, not source
     files. To map one, rebuild the same commit with source maps on and read the matching chunk's map.
   - The dedupe script now finds no maps to share; it still shares byte-identical server chunks. The heap, RSS budget,
     floor, runner, two workers and the decision 5 hold are unchanged. Re-measure on every Next upgrade.
   - This answers the (c) footprint follow-up for now; trimming what each route loads stays available if the margin thins.

5. **The page-data worker waits for `next` to release memory.** Even with one worker, the overlap at compile end left
   the canonical builds of the combined Rewards candidate `c2a212c3` at 0.89 and 1.10 GiB available (46496645351,
   46491007804). The canonical wrapper's extra resident processes add about 0.86 GiB to the owned tree. The
   compile-to-typecheck handoff (`build-typecheck-handoff.mjs`) therefore also holds Next's jest-worker page-data
   child while its `next` parent is above 2 GiB, for at most 30 s, well under Next's 60 s static worker timeout. Same
   candidate with the hold (46498689642): worker held 10.0 s at 21 MB, `next` released to 1.38 GiB, minimum available
   **3.74 GiB**, canonical build 220 s. Heap, RSS budget, floor and runner are unchanged.
6. **No application compiler graph under delegation.** A delegated build never runs the checker, so it neither
   restores nor publishes the optional `next-application-state-v1` graph.

## Why coverage is equal

`tsconfig.build.json` only `extends` `tsconfig.json` and lengthens `exclude`. The coverage proof checks this
mechanically on every gate instead of trusting it. Next's type pass is `tsc` over that program plus the generated
route validators. `next typegen` writes the same four files (`routes.d.ts`, `validator.ts`, `cache-life.d.ts`,
`root-params.d.ts`) through the same functions (`build/index.js`, `cli/next-typegen.js`), and condition 2 proves
equality on every build. Client/server boundary errors (`'use client'`, `server-only`) are Turbopack compile errors,
and Turbopack still compiles every delegated build. The earlier `deploy.sh` note that "the build's type pass catches
RSC boundary errors that tsc alone does not" described a `tsc` run *without* the generated validators. The typecheck
job always runs `next typegen` first.

## Consequences

- The 8.6 GiB checker and its compile-to-typecheck overlap leave the build. The compile-to-typecheck handoff
  (`build-typecheck-handoff.mjs`) becomes inert for delegated builds and stays for in-build ones; retiring it is a
  separate change.
- The typecheck job's own capacity (12288 MB heap; test project about 11.0 GiB RSS) is now the limit to watch.
  Follow-up (c) investigates it, starting with a hosted trace. A compiler upgrade (for example TypeScript 7) needs its
  own owner decision.
- `next-build-cache.mjs`, `next-state-recovery.mjs` and `next-app-typecheck-probe.mjs` are diagnostics-workflow tools
  that measure the in-build checker. They are unchanged and never receive the token.
- **Rollback:** remove the token from the two workflow steps, or revert the implementing commits. Builds then type-check
  in-process again, and stages 2–5 fail again at 8192. Packets built while delegated stay valid, because their same-SHA
  typecheck evidence exists.
- **Merge timing:** this changes the release controller. Merge only between release batches, when the coordinator
  says the queue is clear. A candidate gated by the old controller and installed by new staging code (or the reverse)
  stays consistent, because each guard accepts either agreeing mode.

## Adoption measurements

All runs use `alpha-focused-checks.yml` on standard GitHub-hosted runners, dispatched from the implementing branches.
Results are recorded in the [proposal](../reviews/build-typecheck-memory-proposal-2026-11-30.md#adoption-measurements-30-november-2026).
