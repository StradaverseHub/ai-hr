# CI staging verification policy

## Owner recovery decision — 30 October 2026

The owner reaffirmed failed-area-only recovery in the Board chat: after the complete frozen run finishes, rerun failed areas and repair-invalidated checks, retaining valid successful evidence. Do not dispatch a new whole gate as the default response to one failure. This decision supersedes the older blanket fresh-whole-run language below for recovery after that completed gate. A broader run must be justified by actual invalidation or a new owner instruction.

Preserve original failing runs and raw errors. Every retained/replacement result must bind authenticated producing jobs/artifacts, exact candidate/controller/baseline, runtime and complete non-overlapping coverage. A failed run stays failed; replacement evidence must retain its own identity. A focused pass alone is not a release receipt.

**Implementation:** `focused-recovery.mjs` and `focused-recovery-policy.mjs` implement the separately versioned `aihr-focused-recovery/v1` operator route. Existing full-run admission remains strict. Recovery v1 accepts an unchanged candidate on its original gate controller only (the two are bound separately since the 24 November review; see below), after a completed first-attempt failed full run whose build, compiler, migrations, controller, browsers and all unaffected test jobs passed. It currently supports failed no-DB units; unsupported failures refuse. It discards the failed process as evidence of success and requires successful authenticated focused runs covering every file and original assertion in each failed unit, with exact runtime/classifier identities. No overlap, omitted file, dropped assertion, skipped test, foreign run or failed process is accepted.

The adapter independently reconstructs the original complete plan, authenticates complete GitHub job/artifact inventories and archive digests, and retains the original failing reports. Every focused result keeps its own producing run/job/artifact identities. The clean operator verification controller is recorded separately from the original build/test controller and must have successful controller-only regression validation containing recovery refusal tests. The distinct recovery certificate binds all retained/replacement provenance, complete counts and original failures. It does not rewrite the failed workflow or issue a fabricated original gate receipt.

The existing installation grant remains bound to the original successful build artifact and source, with its witness fingerprint bound to the recovery certificate. Original-run metadata stays failed. Immediately before source transfer and detached launch, the adapter reauthenticates all run/job/artifact metadata and bytes, reconstructs coverage again and checks unchanged candidate/verifier/alpha/baseline. Target/profile, immutable migrations, exact compiled build, source checksum, health and guarded cleanup checks are unchanged.

From the clean verifier checkout, retaining the unchanged candidate in its own checkout:

```sh
export AIHR_RECOVERY_CONTROLLER_RUN_ID=ACTUAL_CONTROLLER_ONLY_RUN_ID
node --import tsx .github/ci/operator-release.mjs verify-recovery \
  /ABSOLUTE/FROZEN/CANDIDATE ORIGINAL_FULL_RUN_ID '[FOCUSED_RUN_IDS]'
```

Use `deploy-recovery` with the same identities only under staging deployment authority. Run only failed/invalidated areas; a focused pass alone or the old scheduling-only assessors still grants no deployment authority. This is an explicit recovery policy version, not an undocumented relaxation of normal single-run admission.

Current case: repair candidate/controller `c4fad43c1d67d69125a3f37e7549a5a8a7053362`, baseline `348b720e7a82c5e5573fc09196d06dfce50c787c`, original full run `40990989039`. The currently observed failure is the `nodb-f0f364cf77d50dce` unit's unhandled autosave callback from `test/onehr-ui.dom.test.tsx`; final complete failed-area selection must use the terminal job inventory, not this interim observation. No second whole gate was dispatched.


Latest prepared implementation: **aihr-staging-ci/v12**. The actual v11 existing-index setup pilot passed correctness but took113.376s after a genuine404miss; that unsuccessful performance approach is retained as evidence and replaced. V12 moves both complete audited PDF consumer files into one no-DB unit with the full external toolchain/native proof. Every other test still runs; source-scope changes and missing/foreign unit setup proof refuse. Integrated source includes the handed-back Operator application baseline. A fresh complete representative witness is required for this new topology/setup and integrated candidate; no old pass is relabelled. See [current measured evidence and remaining work](RELEASE-PERFORMANCE.md). This supersedes older implementation-status notes below without rewriting their original evidence.

Policy identifier: `aihr-staging-ci/v17`. This controller revision requires a fresh reviewed whole validation witness before operator use; draft code and focused diagnostics do not establish that witness. Version6 introduced the reviewed build-once installer contract; version7 retains it and binds duration-balanced DB grouping; version8 retains complete membership and adds duration-first within-job ordering. This policy implements the owner's authorization to use a complete validated CI gate for Board 3 staging instead of repeating the full gate on the Mac. It does not enable automatic deployment or main/live deployment.

## Evidence authority

The operator must use a clean, reviewed controller at the exact commit that ran the witness, and an unchanged clean candidate. The authenticated GitHub API must identify repository `StradaverseHub/ai-hr` (ID 1333414856), workflow `alpha-staging-ci` (ID 395777276), the exact controller commit and a first-attempt completed successful run less than 24 hours old. Manual dispatch from main or alpha is accepted; a push witness must be on alpha with candidate and controller equal. PR, fork, rerun, incomplete and diagnostic-only results cannot authorize release.

Required jobs are derived from the independently reconstructed candidate manifest: resolution, plan, controller tests, migrations, compiler, Linux production build, every Node/DOM batch, all three actual browser engines, evidence verification and deployment hold. The optional diagnostics job must be skipped. Required artifacts are the plan, final receipt, canonical production-build-v1 packet and exactly one report per derived unit. The downloaded manifest cannot define its own reduced acceptance set. Every downloaded ZIP is hashed against its authenticated API digest before bounded extraction. JSON artifacts retain their64MiB bound; only production-build-v1 uses the exact five-member format2 binary extractor and unchanged280MiB ZIP bound, with a272MiB compressed archive cap and actual five-member serialized aggregate at most280MiB. The manifest, provenance, inspected packet and installation grant build all carry the exact closed capacityProfile `{profileVersion:3,archiveMaxBytes:285212672,zipMaxBytes:293601280}`. Actual outer ZIP bytes are independently authenticated and bounded; the member aggregate never substitutes for the outer measurement. Its Node20.20.2/Linux x64 build provenance, successful System Testing record, package/lock hashes and archive bytes must bind the unchanged candidate. This target build runtime is separate from the Node22 test-plan runtime. See [canonical build protocol](CI-CANONICAL-BUILD-PROTOCOL.md) and [normal application compiler cache](NORMAL-NEXT-APPLICATION-CACHE.md). The optional whole-project and application compiler graph packets have distinct fixed namespaces and cannot replace mandatory evidence. Missing, duplicate, expired, foreign or additional evidence refuses.

The operator independently reconstructs the candidate's complete tracked inventory and actual DB classifier partition. Candidate, controller, migration baseline, policy, Linux x64/Node 22 runtime, manifest fingerprint, every test file and assertion total must reconcile. No skipped, failed, zero-test or absent unit becomes PASS. Artifact arrival order does not affect the receipt. Earlier failed attempts remain failed and are never relabelled.

## Batch identity and scheduling

The actual candidate classifier partitions the complete tracked Node/DOM inventory. DB files form deterministic duration-balanced batches of at most64, retaining exactly ceil(DB-file-count/64) jobs; sorted no-DB files retain contiguous batches of at most256. Longest recorded file intervals are assigned first to the least-loaded non-full group, with stable path/index tie breaks. All members are sorted before content hashing. The tracked advisory dataset and algorithm identity are bound in plan.execution.scheduling and the manifest fingerprint; unknown files get a positive default and remain mandatory. Historical failure-run timing never supplies PASS or permits omission. Version7 changes grouping only and cannot reuse an old-policy full witness. Each batch identity includes a hash of its exact file list; a file-list change invalidates that identity. Every batch runs on a separate disposable standard runner, with an owned PostgreSQL container for DB work. The current v15 execution contract fixes two test workers, PostgreSQL profileVersion 2, a configured Docker/cgroup memory cap of 2113929216 bytes (2016 MiB), and a separate, unchanged hard observed memory.peak budget of 2147483648 bytes (2 GiB), with JIT explicitly on. Docker HostConfig.Memory and MemorySwap must both equal the configured cap; cgroup memory.max must equal that cap and memory.swap.max must be zero. Schema 2 evidence binds both declared byte values and the profile version to the actual readings; mixed, missing, legacy or mismatched identities refuse. Raw peaks are never rounded or clamped. Both oom and oom_kill must be zero. The measured 1 GiB OOM is not repaired by batching alone; query-local product tuning must pass under the on setting. Each successful DB batch must include actual Docker/cgroup budget, peak memory, zero OOM kills, live PostgreSQL 16 and JIT-on/available evidence. Owned telemetry and a bounded server log tail are preserved before cleanup, including on failure. Browser coverage remains the complete browser inventory in Chromium, Firefox and WebKit.

A dispatch concurrency choice of 4, 8, 16 or 20 (default 20) limits simultaneous Node/DOM jobs; it cannot change the manifest, membership, required artifacts or coverage. The default is an interim scheduling choice, not a measured optimal value. No paid runner is selected. At the original pilot scale of 981 DB and 963 no-DB files this derives 16 DB and four no-DB jobs, but neither count is an acceptance constant. This revision does not add cross-run or partial release reuse.

Manual controller_only diagnostics require diagnostics_only=true and identical frozen candidate/controller. They execute dependency-free controller checks and reconstruct the entire tracked classifier manifest, without application dependencies/tests, compilers, databases or deployment. Their differently named diagnostic artifact and skipped required jobs cannot supply a release witness. Source grouping/runtime integration remains subject to a fresh complete normal validation.

[Controller-only40273794715](https://github.com/StradaverseHub/ai-hr/actions/runs/40273794715), exact0cf72a1528fd8ede07f1d24a95958d7a7b8488c9, passed294 controller controls and reconstructed all1,957 tracked Node/DOM files without application dependencies. Independent API/archive review confirmed exactly16 DB units,4 no-DB units and3 browser engines, unchanged complete membership, the dataset digest and manifest fingerprint. This validates controller/source topology and the absence of application execution in this diagnostic; actual balanced matrix runtime and a complete current-policy release witness remain unproved.

Version8 sets duration-first ordering only for normal DB units. The installed Vitest base sequencer still owns sharding. Its project group, project name, isolation and prior-failure priorities remain ahead of duration; unknown files stay required with a positive advisory default. Local default behavior stays unchanged unless explicitly opted in. This execution change and new mandatory sequencing controls require a fresh complete current-policy witness; version7 source/model validation is retained at its actual origin, not relabelled as version8 runtime proof.

Version8 controller-only40278854626 passed301 controls and independently matched all1,958 tracked Node/DOM files at1bef9069a. The real installed-Vitest integration40280567574 passed both parent checks plus both unchanged cases in each private child phase at28dc3c84c, including exact queue/start order, effective worker count, complete membership, inherited sharding and cleanup. Neither diagnostic executes application/database coverage or supplies a full witness. Subsequent merge7f47701bb includes the published Mobile alpha; focused combined reset verification40281355998 passed22/22 with real blocked-lock recovery and owned cleanup. Whole compiler/full release validation remain pending, and older evidence retains its actual origin. See [measured scope and preserved failures](RELEASE-PERFORMANCE.md#real-sequencing-integration-and-released-alpha-reconciliation--26-october-myt).

Integrated long-file source73b99f1fc has controller-only40285906774 proof of all1,965tracked Node/DOM files (993DB/972no-DB),16/4units,three engines and316pure controls. Actual focused91-case write and32-case financial split results retain their earlier exacte9b/7b origins and do not supply a full witness. Complete compiler and whole current-policy validation are pending; the new compiler was not dispatched after actual included allowance fell to2minutes. Main/staging enable flags were checked false by the successful deployment-hold job. See [current evidence and allowance](RELEASE-PERFORMANCE.md#integrated-source-verified-compiler-held-at-included-allowance--26-october-myt).

## Operator route

From the frozen candidate directory, using its installed toolchain:

```sh
node --import tsx /ABSOLUTE/CONTROLLER/.github/ci/operator-release.mjs verify /ABSOLUTE/CANDIDATE RUN_ID
```

This reads the actual staging deploy state and downloads and validates CI evidence. It writes private evidence under the controller's ignored scratchpad only. `deploy` in place of `verify` is reserved for the coordinating release owner after review. GitHub receives no operator SSH credentials.

The adapter binds the existing staging target, requires a healthy unstale baseline and checks that alpha still identifies that baseline or the exact candidate. Immediately before transfer it revalidates the run, job and artifact identities, both clean source commits and the live baseline. It consumes the frozen candidate's official System Testing manifest, existing pending announcement, canonical rsync filters, immutable build record transfer, detached deployment launch and reconnecting binary log follower. Failed, wrong-source or stale terminal builds refuse. The CI adapter now uses a separate strict marker check and one private SSH config/alias for SSH and canonical rsync. The legacy generic helper keeps its bootstrap fallback; this source revision still needs complete operator validation before adoption. Evidence stays `tier: ci`; no local full-gate receipt is created.

A successful remote build is not completed arrival. The coordinating release owner still restarts the service, checks active health, proves source arrival with the canonical zero-difference dry run, verifies the full migration ledger and hashes, advances alpha and the deployed baseline variable, and updates board states only after those facts are established. Release learning and its outside-source mirror must be retained; any mirror warning needs a retry.

### Resume after activation — `aihr-resume-arrival/v1`

Use this only when `deploy` activated the exact CI build and then `deploy/deploy.sh` failed at its final import-worker check (`AIHR_IMPORT_WORKER_REQUIRED=1`). The deploy record is then `state=failed`, `phase=ci-build-health`, `ref=<candidate>`, `build_id=<new build>`, `built_ref=<old baseline>`, `stale_build=1`. Every other route refuses that record by design, and the installation grant expires after 30 minutes. On 13 November 2026 (batch 118, candidate `5e4363885`, gate `43439611333`) this needed a hand-made, owner-approved attestation. This route replaces that attestation. It does not relax `readyProductionBaseline` or `requireSuccessfulBuild` for any other route.

Restore a live import worker first (see [BANK-IMPORT.md](../deploy/systemd/BANK-IMPORT.md#hung-worker-during-a-web-release)). If the release adds a bulk-job kind the old worker cannot serve, a restart cannot help: run the signed worker upgrade in its resume-after-activation state first (`sudo -n /usr/local/sbin/aihr-worker-upgrade check` then `upgrade`, lease `installing`; [BANK-IMPORT.md](../deploy/systemd/BANK-IMPORT.md#passwordless-staging-worker-upgrade-aihr-worker-upgrade-adr-0185), ADR-0185 amendment). Then, from the frozen candidate, with the same controller checkout that ran `deploy` and the same held lease:

```sh
node --import tsx /ABSOLUTE/CONTROLLER/.github/ci/operator-release.mjs verify-resume-arrival /ABSOLUTE/CANDIDATE RUN_ID   # read-only, no lease
AIHR_STAGING_LEASE_FILE=/PRIVATE/lease.json AIHR_SSH_CONFIG=/PRIVATE/ssh_config \
node --import tsx /ABSOLUTE/CONTROLLER/.github/ci/operator-release.mjs resume-arrival /ABSOLUTE/CANDIDATE RUN_ID
```

**Admission.** The controller reads its own retained evidence. This must be exactly one `scratchpad/validated-ci-RUN_ID-UUID` directory that contains `launch.json`, with `operator-preflight.json` (`execute:true`, staging target), `installation-grant.json`, `installation-initialized.json` and `remote-build-result.json`. It must not yet contain `source-arrival.json`, `installed-arrival.json`, cleanup or `resume-arrival.json`. Candidate, run and controller must match. The grant is validated in full; only its expiry is ignored. The retained and live deploy records must both be the failed `ci-build-health` record (exit 1) for this candidate, original `nextBuildId` and grant baseline. The live record must be field-for-field identical to the retained terminal observation. The remote deploy log's last installer record must be `CI_BUILD_ACTIVE_SERVICE_VERIFIED_NOT_FULL_ARRIVAL` for this install/source/build/authorization, with `healthStatus:200`, `fullMigrationLedgerVerified:true` and the candidate's exact ledger digest. Exactly one matching byte activation must precede it, and only deploy.sh's `Import worker check failed` may follow. Anything else refuses: a failure before activation, a different candidate or build, a pending or running deploy, unverified migrations or missing evidence. `resume-arrival` also requires the coordinator to confirm the held lease's batch, epoch and candidate, still in phase `installing`.

**Fresh checks.** The route then runs these checks: the import-worker check with pinned `/opt/node22`, `systemctl is-active aihr`, loopback `/health` = 200 `{"status":"ok"}`, the canonical checksum dry run with zero differences (the shared function and 600 s deadline), that the candidate's installer has the `resume-status` mode, and the full read-only migration ledger, which must be unchanged since the activation record. `verify-resume-arrival` stops here. `resume-arrival` re-reads the record unchanged, then runs `deploy/deploy-state.sh finish 0` through the lease guard. It requires the normal successful-build record (`state=ok`, `built_ref=candidate`, `stale_build=0`, original build), then runs the shared post-build arrival. That arrival covers checksum, the installer's read-only runtime proof via the new `resume-status` mode (identical to `status` except that it accepts the expired grant; it never persists), `validateInstalledArrival`, lease phase `arrived` and release learning. The normal owned cleanup is **not** run, because it requires an unexpired grant. Every check result is written to `resume-arrival-<mode>-<time>.json` in the same evidence directory, and `resume-arrival.json` marks completion. Only after that record is written does `resume-arrival` run the owned old-build sweep below (`aihr-cleanup-after-resume/v1`). A sweep refusal leaves the arrival recorded; the attempt record then says `ARRIVED_OWNED_CLEANUP_REFUSED`.

**Accepted limitations (owner, 14 November 2026).**

- `resume-status` only works on an installation running a release that contains it. The installer that answers is the candidate's own `.github/ci/staging-build-install.mjs` in `/opt/ai-hr`, not the controller's. A candidate built before this route was merged has no such mode, so the route checks the candidate's installer for it (`resumeInstaller`, after the zero-difference checksum proves the target bytes equal the candidate) and refuses before `deploy-state.sh finish 0`. Such a deploy still needs the owner-approved attestation used on 13 November 2026.
- After a resume, the normal owned cleanup is still skipped: the arrival result reports `ownedResourceCleanupVerified:false`, and no `owned-cleanup.json` or `final-source-arrival.json` is written. The resumed installation keeps its previous build (the rollback target) and its CI packet. Since 6 December 2026, older installations' bytes are removed by the sweep below instead of by hand. That limitation was the cause: resumed installations accumulated about 2 GB each, staging reached 744 MB free and the 8330 deploy failed for lack of headroom.

The route grants no acceptance, alpha, board or production authority. Policy or controller repairs need a fresh whole run on the final controller commit, so dispatch the next release gate from the main that contains this route.

### Owned old-build sweep after resume — `aihr-cleanup-after-resume/v1`

Each installation lives in `~/.aihr-ci-builds/<installId>`. After activation its `next` directory holds the build that was running before, about 1.2 GB (the atomic exchange retains it), and `packet` holds the CI packet with its bundle archive (up to about 0.3 GB). The normal route removes both after a verified arrival. A resumed installation keeps both, and so does an installation that stopped after staging. This route removes such bytes **only from other installations**, and only when they are provably neither the running build nor the immediately previous retained build.

It runs automatically as the last step of `resume-arrival` and can also run on its own, after a completed `resume-arrival` for the same run, with the same held lease in phase `arrived`, `accepting` or `capturing` and the same controller:

```sh
AIHR_STAGING_LEASE_FILE=/PRIVATE/lease.json AIHR_SSH_CONFIG=/PRIVATE/ssh_config \
node --import tsx /ABSOLUTE/CONTROLLER/.github/ci/operator-release.mjs verify-cleanup-after-resume /ABSOLUTE/CANDIDATE RUN_ID   # plan only
AIHR_STAGING_LEASE_FILE=/PRIVATE/lease.json AIHR_SSH_CONFIG=/PRIVATE/ssh_config \
node --import tsx /ABSOLUTE/CONTROLLER/.github/ci/operator-release.mjs cleanup-after-resume /ABSOLUTE/CANDIDATE RUN_ID
```

Both modes need the lease because the installer runs only through the coordinator guard; the plan itself changes nothing.

**Admission (standalone).** The run's single `validated-ci-RUN_ID-UUID` evidence directory must hold `resume-arrival.json` with `result: ARRIVED` for this candidate, controller and run. It must not hold `owned-cleanup.json`, `final-source-arrival.json` or an earlier `resume-cleanup.json`. The coordinator must confirm the held lease's batch, epoch and candidate. The deploy record must be `state=ok` for the candidate and its original CI build with `stale_build=0`.

**Steps.** (1) Canonical checksum dry run with zero differences, which proves `/opt/ai-hr` is the candidate. (2) The candidate's installer must have the `sweep-plan` and `sweep` modes. Inside `resume-arrival` a candidate without them records `SKIPPED_INSTALLER_PREDATES_ROUTE` and removes nothing; standalone, it refuses. (3) `sweep-plan`, read-only. The installer re-runs the same runtime proof as `resume-status` for this installation (the **anchor**): active compiled inventory, environment, service PID, `/health` 200, ledger and boot identity. It requires the live `/opt/ai-hr/.next` inode and `BUILD_ID` to equal the anchor's activation record. The previous build is the anchor's own `next`, protected by inode and `BUILD_ID` (or recorded as already absent). Then it classifies every entry of `~/.aihr-ci-builds`. (4) The operator validates the plan and its digest: anchored on this installation, nothing in the anchor, and no child with the running or previous build ID or inode. (5) A second zero-difference checksum, then `sweep` with `{"format":1,"kind":"OWNED_BUILD_SWEEP_COMMIT","planSha256":"…"}`. The installer recomputes the plan and refuses any drift. For each installation it takes that installation's `normal-cleanup.lock`, copies the four original audit records from the packet into `audit/` (each must match its grant digest), writes the immutable `owned-sweep-intent-<planSha256>.json` and runs `sweep-install.py`. That script re-proves through directory descriptors (no link following) that the running build and the previous build are unchanged and that every planned child has its planned inode and `BUILD_ID`, all before removing any. It then removes the children and writes `owned-sweep-result-<planSha256>.json` with the verified absence. (6) The installer repeats the runtime proof: same PID and compiled inventory digest. The operator runs a final zero-difference checksum and writes `resume-cleanup.json` with every removal and free space before and after. Each attempt also writes `resume-cleanup-<mode>-<time>.json`.

**Selection rules.** A `next` is removable only when its installer record proves it: either `activated.json` (the retained build, `BUILD_ID` = grant baseline) or `verified.json` (staged and never activated, `BUILD_ID` = the grant's build). The inode must equal the recorded one. A `packet` is removable only with its `store.json` inode and all four original audit records present with matching digests. The plan **keeps**, with a reason recorded per entry, everything else:

- the anchor installation;
- any child carrying the running or previous build ID, including a fresh-installId retry of the running CI build;
- an unpack without `verified.json`;
- a replaced or relabelled directory;
- a non-installation entry, link or wrongly owned or wrongly permissioned directory;
- an installation with an interrupted normal cleanup (lock, READY, COMMIT, consumed, authority or intent without `cleanup-result.json`);
- an installation with an `owned-sweep-intent-*` that has no result.

A crash or transport loss mid-sweep leaves the lock and intent, so the next plan keeps that installation for explicit recovery rather than guessing. Audit records, grants and installer records are never removed.

**Not covered.** A server reboot since activation makes the runtime proof refuse (explicit recovery, as for `resume-status`). Bytes kept by the rules above still need an owner decision. The route grants no acceptance, alpha, board or production authority. Running it on staging the first time needs the owner's go.

### Pre-deploy free-space check

`verify`, `deploy` and every recovery route measure free space on the filesystem holding `~/.aihr-ci-builds` and `/opt/ai-hr` (a pinned read-only Node `statfs` probe that also requires both on one filesystem). They do this during preflight, recorded in `operator-preflight.json` as `freeSpace`, and again immediately before lease phase `installing`, recorded in `free-space-before-install.json`. The requirement is the worst case the installer's stage step admits: CI packet bytes, plus an unpacked build of up to 2 GiB, plus the installer's 2 GiB headroom (about 4.3 GiB). Below that, the route refuses before any transfer and writes `free-space-refused.json`. The message gives the actual and required GiB and says nothing was changed. Free retained old builds first (`cleanup-after-resume`, or an owner-approved removal).

### Owner-approved DB-unit recovery — `aihr-db-unit-recovery/v1`

**Owner decision, 23 November 2026** (the owner's own words; since the 24 November review they are bound only to gate `45191515984` and candidate `9336682460ff8bad3c6b745d7cf8029c2b7e918f`, as `ownerDecision` with provenance `OWNER_WORDS_BOUND_IN_REVIEWED_SOURCE_FOR_ONE_GATE`):

- "For the browser test that fails, lets run the test specifically for it, dont have to run a new full gate, once the test pass, we can release"
- "No need to check, i allow and approve it, go ahead"
- "Just use gate 4, re test the failed one and go with hand installed exception"

The first case was gate `45191515984` (candidate `9336682460`, controller `13877b505`). Its only failed DB unit was `db-ea8c926fb5a437f7` (`test/operational-visual-browser.test.ts` hit its 1,200,000 ms timeout), and the dependent `verify` failed with it. The focused rerun was `45201472834`. A later full gate on the same source, `45200846990`, was cancelled on the owner's instruction.

```sh
cd /ABSOLUTE/CANDIDATE
AIHR_RECOVERY_CONTROLLER_RUN_ID=CONTROLLER_ONLY_RUN AIHR_SSH_CONFIG=/PRIVATE/ssh_config \
node --import tsx /ABSOLUTE/CONTROLLER/.github/ci/operator-release.mjs verify-db-unit-recovery /ABSOLUTE/CANDIDATE RUN_ID \
  '{"focusedRunIds":[FOCUSED_RUN],"candidateBranch":"CANDIDATE_BRANCH"}'
```

`deploy-db-unit-recovery` takes the same arguments, plus the staging lease. Only the release owner runs it.

**Owner approval per gate (review, 24 November 2026).** The 23 November words approved one gate. For any other gate, the options must also carry `"ownerApproval":{"date":"YYYY-MM-DD","quotes":["the owner's own words for this gate"]}`. The certificate binds it verbatim with the gate's run ID and candidate, labelled `OPERATOR_RECORDED_OWNER_APPROVAL_NOT_AUTHENTICATED`: it records the operator's testimony and is not authenticated by the controller. The 23 November words cannot be bound to another gate. The options must be exactly `focusedRunIds`, `candidateBranch` and the optional `ownerApproval`; any other key (for example `reuse` or `evidenceDirectory`) refuses. Whether this route should instead rest on a standing owner decision is an open owner question.

**Admission.** The route admits only the following:

- The original run is a completed, failed first attempt. Every job succeeded, except failed DB units without PDF tooling, the dependent `verify` (which must stay failed) and a skipped `runner-diagnostics`.
- Every file in each failed DB unit failed in the original process. A partly passing unit refuses.
- Each focused run is a successful first-attempt `alpha-focused-checks.yml` run titled `Focused only · <candidate branch>`. It was dispatched with `--ref main|alpha`, so its `head_sha` is the original gate's controller, not the candidate. It started after the original finished. It produced one homogeneous DB packet (`focused.json` plus `db.vitest.json`, with the Postgres diagnostics validated as in the repair route). `db-unit-recovery-extract.py` extracts only that pair. The bounded screenshots, heap samples and logs from the visual tests stay in the digest-authenticated ZIP and are never parsed. That packet reruns exactly the files of one failed unit, on the same candidate SHA, controller, runtime and classifier.
- The replacement assertions equal the original assertion inventory.
- Every other unit's original report is retained unchanged and re-verified.
- The original build artifact is used, and the original failed run is never relabelled.

**History.** The route reads the complete branch history after the original finished. It accounts only for:

- the declared focused runs;
- an `Alpha CI · <branch>` gate on the same controller that was cancelled, whose digest-authenticated `gate-plan` proves the identical candidate SHA and none of whose completed jobs failed or timed out (only the dependent `verify` may fail). This gate is recorded, with its job-conclusion counts, as `LATER_SAME_SOURCE_GATE_CANCELLED_BY_OWNER_NOT_EVIDENCE` and is never used as evidence.

The history reads the `alpha-staging.yml`, focused-checks and browser-tooling (`Tooling transport only`) workflows, plus every active run.

Earlier gates that overlapped the original are recorded as `overlapping`. Any other run refuses: pending, failed, successful but unaccounted, or on a different source or controller.

**Controller.** Since the 24 November review, the verification controller must be the original gate's exact controller commit (the policy and the grant both check it). The earlier rule let it differ by a path allowlist that included `operator-release.mjs`, `ci-install-grant.mjs` and the workflow with unconstrained content. It also needs a successful controller-only diagnostic (`AIHR_RECOVERY_CONTROLLER_RUN_ID`). The route therefore works only for gates whose controller already contains it.

**Result.** The result is labelled `recoveryPolicy: aihr-db-unit-recovery/v1`, `exception: OWNER_APPROVED_DB_UNIT_RECOVERY_NOT_A_FULL_GATE_PASS`, `fullGatePass: false` and `resultKind: OWNER_APPROVED_DB_UNIT_RECOVERY_EXCEPTION`. `createInstallGrant` accepts it only through `validateDbUnitGrantEvidence`; a certificate relabelled to any other policy refuses. The no-DB route (`aihr-focused-recovery/v1`) formerly assumed that the controller equals the candidate and so refused focused runs dispatched with `--ref main`; since the 24 November review it binds them separately (`focusedRecoveryIdentity`) and also requires the focused run to be on the original gate's controller branch.

The independent review of this route and of the build-capacity route is in [release recovery routes review](reviews/release-recovery-routes-review-2026-11-24.md).

### Build-only recovery after a memory-floor build failure — `aihr-build-capacity-recovery/v1`

Use this only when a whole `alpha-staging.yml` gate completed with exactly one failed prerequisite, `build`, and that build failed only on the reviewed sampled-memory floor (`Canonical next build sampled available memory missing or below reviewed floor`, available verdict `fail`). Every other job passed. `verify` failed only because a prerequisite failed. Instead of a new whole gate (about an hour of shared runners), dispatch one `build_only` run of `alpha-staging.yml` from the same controller ref, with the same candidate branch and expected SHA. Its run name is `Canonical build only · <candidate branch>`. That run replaces only the failed build. Do not use `gh run rerun`: rerun attempts are refused.

```sh
gh workflow run alpha-staging.yml --repo StradaverseHub/ai-hr --ref main \
  -f candidate_ref=CANDIDATE_BRANCH -f expected_sha=CANDIDATE_SHA -f build_only=true
```

The dispatch ref must still point at the original gate's controller commit, so `--ref` is `main` or `alpha`, matching the original run's branch. If that branch has moved, the replacement runs on a different controller and the route refuses.

From the clean checkout of the **original gate's controller commit** (the same commit that is the replacement run's `head_sha`), with the unchanged candidate in its own checkout:

```sh
node --import tsx /ABSOLUTE/CONTROLLER/.github/ci/operator-release.mjs verify-build-recovery \
  /ABSOLUTE/CANDIDATE ORIGINAL_GATE_RUN_ID '{"buildRunId":BUILD_ONLY_RUN_ID,"candidateBranch":"CANDIDATE_BRANCH"}'
```

Use `deploy-build-recovery` with the same arguments only under staging deployment authority and the held lease. It then runs the normal transfer, installation, arrival and cleanup path with the replacement build packet.

**Admission** (`build-recovery.mjs`, `build-recovery-policy.mjs`). Every check below must pass, or the route refuses.

- **Identity.**
  - The verifying controller equals the original gate's `head_sha` and the replacement build's `head_sha`, on the same `main`/`alpha` branch.
  - The candidate checkout, the candidate branch ref, the archived plan, the failure diagnostic and the replacement packet all name the same candidate SHA. Any source change refuses.
  - Alpha must still be the baseline or the candidate.
  - Both runs are completed first attempts. The original concluded failure, the replacement succeeded, and the replacement was created after the original completed.
- **Original jobs.** These are the full required job inventory plus a skipped `runner-diagnostics`. Only `build` and `verify` failed.
  - In `build`, the only failed step is `Canonical System Testing production build and byte bundle`, and `Preserve failed canonical build diagnostics` succeeded.
  - In `verify`, the only failed step is `Every prerequisite succeeded`. Everything after it was skipped, so `verify-shards` never ran.
  - Any other failed, cancelled or rerun job refuses.
- **Original evidence.** Every unit report and the archived plan go through the normal verifier's `validateProof`. The receipt that the dependent verifier never wrote is rebuilt with the same `verifyReports`. The shared resume assessor must show zero units to rerun. The original run must carry no build packet, receipt or application state.
- **Memory-floor proof.** The proof comes from the digest-authenticated `next-application-build-failure` artifact. `build-failure-extract.py` reads it for every recovery route: `comparison.json` is required, each of `canonical-build.log` and `application-typegen.log` is optional and at most 16 MiB, and any other member refuses. This route requires all three. The policy then checks all of the following:
  - The report identity (candidate, controller, run, attempt 1) and the exact floor assertion text.
  - The reviewed 8192 heap profile, floor and RSS budget.
  - An actual integer available-memory sample below the floor. A missing sample (`null`) is a telemetry failure, not a proven floor breach, and refuses (review, 24 November 2026).
  - A recomputed `buildMemoryVerdict` gives available `fail` but RSS not `fail`.
  - Both commands exited 0, without a signal or timeout.
  - Cleanup and disk headroom are intact.
  - The compiler log checks that the wrapper skipped after the floor assertion fired: `Compiled successfully`, `Finished TypeScript`, no `error TS`, no skipped type validation, GNU time `Exit status: 0`, and a log peak RSS equal to the report.

  A compile error, an RSS breach, disk exhaustion, a failed cleanup or any other cause refuses.
- **Replacement.** The run must have the exact build-only job shape (resolve, build and deployment-hold succeeded; everything else skipped). Its artifacts are only `production-build-v1` and the optional `next-application-state-v1`. The packet is bound to the candidate by `sourceBoundBuild`.
- **Complete history.** This covers every `alpha-staging`, focused-checks and browser-tooling run for the candidate branch that is active or overlaps or follows the original. The replacement build must be the only such run. Any other run refuses, whether pending, superseding, failed or merely unaccounted.

**Evidence and grant.** The original failed run, its failed build job and its failure diagnostic stay failed. They are retained under the evidence directory's `original/` folder. The `AUTHENTICATED_BUILD_CAPACITY_RECOVERY` certificate binds the original run, every retained unit's report hash and source, the memory-floor proof, the history and the replacement build run. The installation grant binds the replacement build run and packet, as the repair route does, with its witness fingerprint set to the certificate. Immediately before transfer, `deploy-build-recovery` reauthenticates everything and requires an identical certificate, build and artifacts.

**Limits.**

- Exact source only. A changed candidate needs a new whole gate or the separate repair route.
- Only the memory floor qualifies. Any other build failure, and any other failed job, refuses.
- The controller branch must not have moved. A replacement dispatched after `main` or `alpha` advanced has a different `head_sha` and is refused.
- One replacement build per original gate. A failed replacement is not retried by this route, because it becomes unaccounted history.
- The route grants no acceptance, alpha, board or production authority.
- This is a controller change. It works only for gates whose controller already contains it. Before first use, it needs independent review, explicit owner approval, a merge to main, and a fresh whole gate on that main controller. Earlier gates cannot use it: the verifier must be their exact controller.

## Application type authority — ADR-0184, 30 November 2026

Owner decision ("Approve (b) and (c)"): the gate's whole-repository `typecheck` job is the application's type
authority. The canonical build (and the focused `linux-build`) skips Next's second application type check only for the
exact candidate SHA passed by the controller in `AIHR_CI_APP_TYPECHECK_DELEGATED`. Its log then shows
`Skipping validation of types` and `Finished TypeScript config validation in`, and no longer `Finished TypeScript in`.
Every guard that reads the compiler log or config (`type-authority.mjs`, used by the canonical wrapper, build recovery and
the staging installer) accepts exactly one consistent mode, either in-build or delegated, and refuses mixed or failed
output. A delegated gate additionally needs: the typecheck job's coverage proof and negative control (step
`Prove application type authority coverage`), the build's generated-types equality with `next typegen`, and `verify`'s
equality between the build's and the typecheck job's generated route types. A `build_only` replacement needs the
original gate's same-SHA `typecheck` success. A focused build is evidence of compilation and bundling only, never of
types. Heap 8192, runner class, the RSS budget and the 1.5 GiB floor are unchanged.

## Focused inventory guard — 1 December 2026

Every `alpha-focused-checks.yml` run now also runs a fixed set of inventory tests after the selected files, even when
those fail. These tests sweep pages, routes, navigation, labels, capabilities and packs, so a change elsewhere can break
them. Combined Rewards gate `46449361526` (30 November) lost an hour to five of them that no focused run had selected.
`.github/ci/focused-inventory.mjs` owns the set: 28 named tests, every `*pack-drift` test, and `company-referrers` when
the candidate's diff since its alpha/main merge-base touches `db/` or `core/company*.ts` (or that diff is unknown).
Membership comes from the candidate's tracked files. A named test the candidate lacks is a warning, never invented.
The candidate classifier splits the set into no-DB and DB phases, and the DB phase uses its own container (`db-2`).

The guard keeps its report and its migration receipt outside the uploaded `focused-development-evidence`. It adds no
job, artifact, batch or `focused.json` field, so the focused, DB-unit and repair recovery verifiers see an unchanged
packet. Its result and timings are in the job log and step summary. Measured on standard runners: main passed in
`46472114453` (+120 s, 37 files); a deliberately unclassified page failed in `46472122621` (`r394-route-loading`,
`setup-copilot-destinations`); a `db/` change ran `company-referrers` in `46472130135` (+272 s). The same unclassified
page passed under the previous controller (`46468897842`). Like every focused result, a pass is development evidence
only.

## Opt-in test clock sweep (diagnostic, 1 December 2026)

On 1 December 2026 `test/delegation-org-scope.test.ts` failed on every branch because a hard-coded "active today" window expired. To find every such fixture before it costs a gate, the suite can run as if today were another Kuala Lumpur day. `AIHR_TEST_FAKE_TODAY=YYYY-MM-DD` moves the Node clock in each test worker and in the Node processes it spawns (`test/fake-clock.ts`, installed from `test/env.ts` and `test/dom-setup.ts`). It also moves the PostgreSQL wall clock: the owned CI server runs the pinned image with the reviewed shim `.github/ci/pg-clock-offset.c` preloaded into the final server only, shifted by the same whole number of days. Time of day, clock rate, timers, `lock_timeout` and `statement_timeout` stay real. libfaketime was tried first and rejected, because the server's lock and statement timeouts stopped firing under it. `postgres.sh` and `test/global-setup.ts` both refuse to run tests unless PostgreSQL reports the target day.

Use it only as a diagnostic:

```bash
gh workflow run alpha-staging.yml --repo StradaverseHub/ai-hr --ref <controller-branch> \
  -f candidate_ref=<branch> -f expected_sha=<sha> -f test_clock=2027-01-02
```

The run is titled `Clock sweep · <branch>`. It runs resolution, the plan and every Node/DOM/DB unit. It skips the compiler, migrations, controller tests, build, browsers and `verify`, so no gate receipt exists. Each unit report carries `testClock` and `releaseAuthorized:false`, and `verify-shards.mjs` refuses such reports, so a recovery route cannot reuse them. Focused reruns take the same `test_clock` input (`Focused clock sweep · <branch>`). The mode is off by default. `run-unit.mjs` and `postgres.sh` refuse it outside `workflow_dispatch`, and `scripts/gate.sh` refuses it locally. Fix an expiring fixture by deriving its dates from `todayInKualaLumpur()`, not by choosing a later literal.

Known limits: the clock moves only for Node processes started with the test environment and for the owned PostgreSQL server. A shell tool such as `date` keeps the real clock. So `test/r291-backup-and-restore-rehearsal.test.ts` fails in every sweep (`scripts/backup-lib.sh` stamps and prunes with `date -u`), while it passes on every real day. Treat it as expected in sweep results. A Node process spawned with an environment that drops `NODE_OPTIONS` also keeps the real clock.

## Change control

The final controller is frozen before the fresh whole pilot. A repair to verification or orchestration requires a new reviewed controller and whole validation witness; successful phases from older runs are not substituted. Changes to the policy's acceptance guarantees require an explicit version change. Candidate application source remains unchanged by CI setup or the operator adapter. Automatic staging and main deployment switches remain false throughout this pilot.

## Assessment of database chunking

The historical `CHUNKS=8` and `CHUNKS=16` commands are execution choices, not PostgreSQL requirements or proof of complete coverage. The header of `scripts/gate-chunked.sh` records their original motivation: a full local suite generated 10.7 GB of WAL and overflowed a 5 GB, then 8 GB, Mac RAM disk. The script defaults to three chunks while the local instruction file recommends eight. Its round-robin partition depends on the chosen count, so changing that count between slices can duplicate and omit files. The legacy full-tier branch in `scripts/improve/release-gate.ts` accepts PASS plus the exact commit; it does not independently reconstruct chunk coverage. The stricter CI verifier must not inherit that limitation.

Separate these three quantities when evaluating changes:

- **Coverage:** the complete independently reconstructed test inventory and every required assertion.
- **Batch size:** how much work one disposable database receives before reset, selected using measured WAL, memory, runtime and isolation needs. The current 64-file guard is an existing operational bound, not a database limit.
- **Concurrency:** how many isolated runner/database jobs execute together. This can change without changing required coverage.

More chunks alone cannot fix every resource failure. In diagnostic run [40183692729](https://github.com/StradaverseHub/ai-hr/actions/runs/40183692729), the original isolated organization test exhausted its PostgreSQL container's 1 GiB cap: cgroup `oom_kill=1`, peak equal to the cap, Docker `OOMKilled=true`, and a backend terminated by signal 9. A test timeout preceded that kill; memory exhaustion therefore does not establish the cause of every earlier timeout or lock conflict. Controlled comparisons against the released baseline and a 2 GiB cap retain the original test assertions and timeouts. These diagnostic runs cannot authorize release.

Recommended next design: stable batch identities derived from a trusted complete plan, with scheduling concurrency configured separately. Use measured durations to balance work, and investigate individual expensive queries, repeated fixture cleanup and database reset costs. Validate a complete, disjoint inventory at release time rather than treating a fixed count of eight or sixteen as the guarantee. Reusing successful batches after a repair additionally requires explicit invalidation and provenance rules and a versioned, validated release policy; the v2 policy above still requires a fresh whole witness.

The existing `test/global-setup.ts` already migrates a template and clones worker databases. Do not propose that existing mechanism as a new optimization. Further harness work must measure reset/seed/query cost and demonstrate preserved isolation before changing fixture cleanup or replacing resets.

## Supplemental compiler graph namespace — policy v3

The exact mandatory job/test artifact manifest remains unchanged. One optional `whole-compiler-state-v1` artifact is permitted only with the same authenticated run/controller provenance, finite size, digest and fixed JSON namespace. It contains compiler graph data with `releaseAuthorized:false`; it cannot replace a test unit, full gate, build or deployment evidence. The actual compiler still executes on every candidate and misses/refusals compile cold. Failed-only source assessment never obtains coverage or waives fresh prerequisites from this artifact. Unknown or duplicate supplemental artifacts remain refused. The new policy needs a fresh complete representative run; earlier v2 witnesses are not relabelled. See [normal compiler cache](NORMAL-COMPILER-CACHE.md).


### v15 PostgreSQL headroom and evidence identity

The lower physical cap reserves 32 MiB below the unchanged observed peak budget because the kernel can transiently exceed memory.max. This is a resource-profile change, not permission to exceed the 2 GiB observed budget. Original v14 failures remain FAIL: full run 41091902997 at 4c recorded peak 2147504128; full run 41102243259 at b090 recorded peak 2147495936. Passing assertions or zero OOM counters do not waive these peaks. New v15 execution still refuses any raw peak above 2147483648, any OOM/kill, dead/unhealthy PostgreSQL, wrong PostgreSQL major, or unavailable/off JIT.

The full/focused plan uses `{profileVersion:2,configuredCapBytes:2113929216,peakBudgetBytes:2147483648,jit:'on'}`. Both byte fields participate in the existing execution fingerprint. All ordinary workflows explicitly select this profile and both declared values; combining it with the historical integer-GiB selector refuses before Docker access. Capture reads actual Docker Memory/MemorySwap and cgroup memory.max/memory.swap.max/memory.peak/memory.events before cleanup, preserving raw reclaim/max events and bounded logs.

Historical diagnostic 1 GiB/2 GiB routes remain named `legacy-1g`/`legacy-2g`, with explicit matching integer-GiB and JIT selectors. Their schema 1/profileVersion 1 evidence also records and validates actual memory and swap configuration. They cannot replace schema 2/profileVersion 2 release witnesses. Old unversioned v14 evidence is not adopted as new-profile proof. All 57 actual DB units require fresh hosted execution under v15; preserve original cases, files and duration ordering. Compiler/build, all three browser engines, ordinary migrations and controller checks remain required by the final actual classifier and authenticated source/controller identity. No duplicate whole preview or new recovery framework is introduced. Passing static or pure fixture checks alone does not authorize release; actual hosted qualification and ordinary staging acceptance remain mandatory.


### Historical v16 build-byte capacity identity (superseded by v17 below)

The historical v16 source contract admitted only format2 build manifest/provenance/packet/grant with exact capacity profile `{profileVersion:2,archiveMaxBytes:276824064,zipMaxBytes:293601280}`. It raises only the compressed archive cap from256MiB to264MiB. Outer ZIP280MiB, individual unpacked file256MiB, external package32MiB, manifest16MiB, total unpacked2GiB,40000 entries and all path/digest/ownership/cleanup limits remain unchanged. The actual five serialized packet members must fit the unchanged280MiB aggregate at producer finalization, packet inspection and extractor header/stream validation. Independently, API metadata, downloaded ZIP stream, immutable readback and extraction must enforce the actual outer280MiB limit. No assumption about compressibility or wrapper overhead grants acceptance.

Diagnostic41107852301 atd474 failed when maximum-compression gzip9 produced272659334 bytes against the original268435456 cap; its skipped consumer remains unverified. The finite new cap is276824064, leaving4164730 bytes above that observed archive, without promising future builds fit. Original failures and policy identities are retained; no old witness becomes v16 PASS. That v16 source required hosted pure controls, an actual complete large-payload producer/fresh-VM native/rendered consumer and the ordinary full v16 qualification before release admission; it did not establish those observations.

The v15 PostgreSQL profile2 is unchanged in v16, including configured2113929216 versus strict raw peak2147483648, actual Docker/cgroup swap/memory measurements, zero OOM, healthyPG16/JITon and two workers. All57 actual DB units require their ordinary fresh proof. System Testing prepared and successful-observation records retain their independent format1; this is no blanket format rewrite.

The old installed baseline records remain byte-for-byte opaque. The normal path binds baseline status/profile/ledger/BUILD_ID and owned retained-directory inodes; it does not decode an old baseline manifest/grant with the new controller. Every new admission/unpack requires format2. No legacy reader, fallback, context adapter or bootstrap bypass is introduced. Retained-directory/build-ID and cleanup authority checks remain mandatory; baseline preservation grants no new deletion or installation authority.


### v17 build-byte suballocation identity

The current source contract uses only format2 manifest/provenance/packet/grant with exact build capacity profile `{profileVersion:3,archiveMaxBytes:285212672,zipMaxBytes:293601280}`. It reallocates only the finite compressed archive sublimit from264MiB to272MiB inside the unchanged280MiB outer ZIP and five-member aggregate envelope. Manifest16MiB, individual unpacked file256MiB, external package32MiB, total unpacked2GiB,40000 entries and all path, digest, alias, ABI, ownership and cleanup checks remain unchanged. PostgreSQL's separate resource profileVersion2 is unchanged. There is no payload omission, map stripping, new runner class or spending change.

The sourceM `b8134d487cce89cb974f87956e1d1a24f6d42fbc` build-only diagnostic41144224936, using diagnostic controllerC5 `9bc12d7005d09e702715bec737c6147528f44246`, observed a282168278-byte maximum-compression archive and correctly refused the v16 cap. The profile3 sublimit leaves3044394 bytes above that observed archive. Neither that difference nor the retained source-only proposal proves a new build fits: all five actual serialized members and the independently measured actual outer ZIP must still each satisfy the unchanged280MiB aggregate/ZIP checks. Oversized metadata or wrapper bytes refuse; no compressibility assumption is an allowance.

Entire profile2, format1, mixed profile/cap combinations and malformed bounds are not current candidates. Existing installed baseline records remain opaque immutable recovery evidence; no legacy decoder or current acceptance fallback is added. Original failed runs remain failed on their original source/controller. V17 requires independently reviewed controls, an actual complete producer, an independently authenticated fresh-VM native/static consumer and the actual full-policy witness before release admission. That transport consumer does not prove authenticated application journeys or database health; real staging migration/health and changed authenticated rendered journeys remain separate required acceptance evidence. No prior diagnostic or profile2 witness is relabelled v17 PASS.
