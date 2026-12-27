# ADR-0185 — Passwordless staging worker upgrade through a workflow-signed package

> Decision record at its recorded date; implementation/status observations are historical. Verify current source and later amendments. [Branch/release policy](../REPOSITORY-AND-ENVIRONMENTS.md) governs operations.

- **Date:** 2026-12-01
- **Status:** Proposed design approved in principle. The owner, relayed by the release coordinator on 1 December
  2026: **"build it"**. Not yet installed: the GitHub environment, key, helper and sudoers line need the owner's
  one-time steps ([BANK-IMPORT.md](../../deploy/systemd/BANK-IMPORT.md#passwordless-staging-worker-upgrade-aihr-worker-upgrade-adr-0185)).
- **Security review:** [staging-worker-passwordless-upgrade-2026-12.md](../reviews/staging-worker-passwordless-upgrade-2026-12.md).
- **Scope:** the staging installation only. **Not** production authority: production worker updates keep the
  owner's manual sudo with `bank_import_worker_production_v1.py`.

## Context

Every staging release that changes worker code waits for the owner to run the root worker update
(`bank_import_worker_upgrade_v1.py` drain/activate) in their own terminal. It is the last routine human step in a
release. The deploy user `ubuntu`, which also runs the staging web, has passwordless sudo only for
`systemctl restart aihr`. The worker runs as the separate `aihr-import` identity because it holds the queue owner's
database credential. BANK-IMPORT.md step 4: "The web identity must not be able to edit the worker's code or
credentials." Staging holds fictional data only.

A passwordless route must therefore not let `ubuntu` choose the worker's bytes. Something `ubuntu` cannot control
has to prove which bytes are acceptable.

## Decision

1. **Fixed helper.** `/usr/local/sbin/aihr-worker-upgrade`, a root-owned, self-contained bundle
   (`scripts/aihr-worker-upgrade-bundle.py`) of the reviewed format, installer and update modules plus
   `bank_import_worker_statement_v1.py` and `bank_import_worker_signed_upgrade_v1.py`. It runs with
   `python3 -IB`. The owner installs it once and pins its SHA256.
2. **Sudoers.** One line, `deploy/systemd/aihr-worker-upgrade-sudoers`: `ubuntu` may run exactly
   `aihr-worker-upgrade check` and `aihr-worker-upgrade upgrade`, NOPASSWD, each pinned with
   `sha256:<helper digest>` (sudo 1.9.15 on staging). No shell, no wildcard, no other argument.
3. **Trust anchor: an Ed25519 SSH signature from a protected Actions environment** (comparison below). The
   `bank-import-worker-package` workflow gains a `candidate` dispatch input and a separate `sign-staging-worker` job.
   That job uses the `staging-worker-signing` environment, whose deployment-branch policy admits only `main` and
   `alpha`, and which alone holds `WORKER_PACKAGE_SIGNING_KEY`. It checks out only the workflow's own main/alpha
   commit, never the candidate. It authenticates the `worker-package-v1` artifact of the same run with the
   controller's closed format reader and signs one canonical statement (`aihr-worker-package-statement/v1`):
   repository and ID, workflow path and ref, workflow SHA, run, source, archive/manifest/lock/package digests and
   issue time. The candidate's code runs only in the package job, which holds no key.
4. **Admission on the server.** The helper ignores every caller-supplied hash and file name. Root-owned
   configuration in `/etc/aihr/worker-upgrade/` pins the staging machine identity, the deploy user and the one public
   key. The untrusted inbox `/var/tmp/aihr-worker-upgrade/` supplies the package, statement, signature and the
   caller's lease credential. `ssh-keygen -Y verify` must accept the statement under the pinned principal and
   namespace; the statement must name the reviewed workflow on main or alpha, be at most 14 days old (the
   artifact retention) and name exactly the healthy web source staging runs now. The package bytes must match the
   signed digests. The caller must hold the shared staging lease for that source in phase claimed, installing or
   arrived; the helper holds the native queue operation lock (shared) for the whole run.
5. **Same reviewed flow.** The helper derives the prior worker source, unit and environment digests from root-owned
   files and calls the unchanged `drain` then `activate` of `bank_import_worker_upgrade_v1.py`, with previous web =
   new web (web first, worker next, as in the 15 November zero-downtime decision). That keeps the observed-unit and
   receipt checks, the graceful SIGTERM drain with its 330-second deadline and no SIGKILL, the atomic unit
   replacement and quarantine, three stable observations and the `worker-install-v2.json` receipt. It never writes
   `/etc/aihr/import-worker.env`. A worker environment edited after its last activation refuses and keeps the
   owner's `--previous-worker-env-sha256` route. Only this tool's own complete drain may be resumed by a later run.
6. **Staging only.** The helper refuses unless `/etc/machine-id` equals the pinned staging identity, the production
   layout marker `/etc/aihr/runtime.env` is absent, the web unit runs as the pinned deploy user from `/opt/ai-hr`
   and the staging deployment records exist. The reused update flow independently requires the local staging
   database and staging deployment records.

## Trust anchor options

| | A. GitHub artifact attestation (Sigstore) | B. SSH signature from a protected environment (chosen) |
| --- | --- | --- |
| New server software | `gh` (not installed on staging) or `sigstore-python` and its dependencies (not installed; `python3-cryptography` 41 is) | None: OpenSSH 9.6 `ssh-keygen -Y verify` is already on staging |
| Server trust root | Sigstore `trusted_root.json` (Fulcio CA, Rekor and CT keys) pinned root-owned; must be refreshed when Sigstore rotates, or verification fails | One Ed25519 public key, root-owned; changes only when the owner rotates it |
| Who vouches for workflow and ref | GitHub's OIDC token, recorded by Fulcio in the certificate: not self-reported | The job that holds the key; the environment's branch policy limits that to main/alpha, and the job checks out only that commit |
| Secret to protect | None long-lived | One private key in the environment; anyone who can change a workflow on main/alpha or the environment settings can use it |
| Offline verification | Possible with a bundle and pinned trusted root; correct certificate-extension checks (repository, workflow, ref, SHA, trigger) are subtle to get right by hand | One command with fixed principal and namespace; the statement fields are checked by reviewed Python |
| Public transparency | Public Rekor entry for each package | Signatures are in the run's artifacts only |
| Free for this public repository | Yes | Yes |

B needs no new server software and has the smaller verifier, so it is chosen. A is stronger on identity (no
long-lived key, OIDC-attested workflow identity, public log). It remains a possible later addition: the workflow
could also attest the package (`actions/attest-build-provenance`) for audit only, without changing the server.

## Consequences

- A release session upgrades the staging worker with `sudo -n /usr/local/sbin/aihr-worker-upgrade upgrade` after
  the web arrives, under its lease. The owner's password is needed only for the one-time installation and any later
  change of helper, key or sudoers line.
- The deploy user still cannot choose worker bytes: only a package the main/alpha workflow signed for the running
  source is installed, by root-owned code. Running-web and lease checks bind the change to the right window; they
  are consistency and coordination checks, because `ubuntu` controls the deployment records and the queue.
- Residual risks are recorded in the review: the signer signs any candidate commit of the repository (candidate
  review stays with the release gate); a signed but older source can be installed within 14 days by someone who
  controls `ubuntu`; whoever can change main/alpha workflows or the environment can sign.
- Production is unchanged. The helper, its configuration and its sudoers line are never installed there.

## Amendment, 2 December 2026: resume after activation

**Context.** The Reward Desk v42 stages 2–5 release adds a bulk-job kind, `reward_cycle_refresh` (migration 7970). Staging
runs with `AIHR_IMPORT_WORKER_REQUIRED=1`. So `deploy.sh` activated the exact CI build and then failed at its final
import-worker check: the old worker cannot serve the new kind (gate 46755383677, candidate `b805282ebb`, build
`0R4leGviN1j6eA2uil2RC`). The deploy records were left as `current` = that deploy, `result=failed`,
`phase=ci-build-health`, and `last-ok` = the previous release. Every worker route then refused:
- this helper reads `last-ok` as "the web staging runs now";
- the root `drain`/`activate` requires `current.result=ok`;
- `resume-arrival` (docs/CI-STAGING-VERIFICATION-POLICY.md) needs a live worker that already serves the new kind.

The release could finish only through unreviewed root steps.

**Decision.** The helper admits exactly one more web state, and nothing wider:
- `current`: `result=failed`, `phase=ci-build-health`, `exit_code=1`, `ref` = the signed source, `build_id` = the
  running `.next/BUILD_ID`;
- the installer's own runtime proof of that deploy: exactly one `~deployUser/.aihr-ci-builds/<installId>/runtime.json`
  with kind `CI_BUILD_ACTIVE_SERVICE_VERIFIED_NOT_FULL_ARRIVAL`, the same source and `nextBuildId`, health 200,
  `fullMigrationLedgerVerified: true`, and `verifiedAt` within that deploy's `started_at`..`finished_at`.
  `deploy.sh` sets `ci-build-health` *before* `confirm-runtime`, so the phase alone cannot tell a worker-check failure
  from a failed runtime or ledger proof; a failed `confirm-runtime` writes no `runtime.json`. This is the evidence
  `resume-arrival` also requires (independent review of PR 413);
- `last-ok`: a different, exact previous release;
- no pending deploy;
- `aihr` active and `/health` ok (the unchanged `healthy_web_state`);
- the caller's lease held for that candidate in phase **`installing` only**;
- the installed worker on `last-ok`'s source (withdrawn by the 16 December 2026 amendment below).

For that state the helper runs the unchanged `drain` and `activate` on a pinned view of the bundle (`ResumeWeb`).
Its `deployment_state` admits only that exact record pair and the pinned runtime proof bytes, and returns the raw records,
so the update flow's equality brackets still refuse any change. Everything else is the bundle's own; attribute writes, such as the drain deadline,
reach the bundle. Every other failed, running or unfinished record refuses as before, and the normal `arrived` path
is unchanged. After the worker activates, the session runs the unchanged `verify-resume-arrival` and
`resume-arrival`, which finish the original deploy record.

**Controls.** `test/fixtures/aihr-worker-signed-upgrade-tests.py` (63 controls) covers:
- the REAL `update.upgrade` drain and activate on a `ResumeWeb` with deterministic systemd/HTTP adapters (the drained
  identity, the deadline reaching the bundle, the health brackets), and activation refusing a changed record, runtime
  proof, build or health after the drain;
- an absent, other-deploy, unverified, mismatched or duplicate runtime proof, and any exit code but 1;
- the lease leaving `installing` between drain and activate, and a rerun resuming its own complete drain;
- descriptor-relative, no-follow reads of the install store (a symlinked store refuses; a symlinked install directory
  or `runtime.json`, a FIFO and a non-directory entry are skipped without a blocking read), a proof verified after
  the deploy finished, malformed or inverted deploy times, and the 512-install bound (only UUID-named directories
  count);
- the positive drain and activate, and check mode;
- refusals for: a different source; a different running or recorded build; any other phase or an unfinished record;
  a successful record naming the wrong release; no previous release; a pending deploy; every lease phase but
  `installing`; no lease or another candidate; an unhealthy web; and a worker on a third source;
- the wrapper's record pinning and deadline forwarding.

**Pre-release rule.** Before claiming the lease, a release session checks whether the candidate adds a
`bulk_job_kind` (new rows in `lib/bulk-job.ts`, or a migration inserting into `bulk_job_kind`). If it does, plan the
worker route before `operator-release deploy`. Either:
- expect this resume path: deploy, which fails at the worker check; then `aihr-worker-upgrade upgrade`; then
  `resume-arrival`; or
- use the owner's drain → web → activate sequence.

**Owner step.** The helper's bytes change, so the owner reinstalls it and its sudoers digest once
([BANK-IMPORT.md](../../deploy/systemd/BANK-IMPORT.md#passwordless-staging-worker-upgrade-aihr-worker-upgrade-adr-0185)).
Until then the installed helper keeps refusing this state.

## Amendment, 16 December 2026: a worker behind `last-ok` in the resume state

**Context.** On 15 December 2026, two staging releases arrived and were handed back without the per-release signed
worker upgrade: PR 520 (`7b6ccef5a7`) and PRs 517/523/524 (`11eeb2d50f`). The worker therefore stayed on the morning's
release. AI-native phase 0 (candidate `94da8ca012`, gate 49568485224) adds the bulk-job kind `ai_agent_run`, so its
deploy activated the exact CI build and failed at the final worker check, as expected. The resume helper then refused
with "resume after activation needs the worker on the last-ok release". The worker was on a third source, two releases
behind `last-ok`. The root `drain`/`activate` needs `current.result=ok`, and `resume-arrival` needs a worker that serves
the new kind, so every reviewed route refused again.

**Owner decision.** The owner was asked whether to extend the helper or leave staging half-installed overnight, and
chose "Extend the helper (Recommended)" on 16 December 2026. The question stated that the helper would still check the
worker's receipt, unit and settings exactly, and that the owner reinstalls it with sudo.

**Decision.** In the resume state the installed worker may be on `last-ok`'s source or on any other release that root
installed and the live service runs. In practice that is an earlier release. There is no ordering check, as on the normal path. The
2 December rule "the installed worker on `last-ok`'s source" is withdrawn. Nothing else about the admitted web state
changes. The worker's identity is never inferred from `last-ok`. The unchanged `validate_existing` binds:
- the unit (exactly `service_unit(source)` for the single release the unit names);
- the protected environment;
- that source's root-owned `worker-install-v2.json` receipt;
- the live loaded service.

The drain pins that source as `--previous-worker-source`. This is the same admission the normal arrived path has
always applied to a worker that is behind the web.

**Controls.** `test/fixtures/aihr-worker-signed-upgrade-tests.py` now runs 67 controls. The refusal "a worker on a
third source" is replaced by these cases:
- a worker behind `last-ok` is admitted and drains its own source;
- a rerun after an interrupted resume activates its own drain with that worker;
- the real `update.upgrade` drain and activate with `last-ok` ahead of the worker;
- a unit and live service naming a release without its root-owned receipt is refused before any drain;
- a unit and receipt naming a source the live service does not run is refused before any drain.

Independent review: approved with nits on 16 December 2026. The nits were a receipt test that the live-service check
masked, the wording "earlier" (there is no ordering check) and two missing controls; all are addressed here.

**Process rule.** Every staging release still runs the signed worker upgrade after arrival and before handback, so the
worker stays on `last-ok`. This amendment is recovery, not a substitute for that step.

**Owner step.** The helper's bytes change, so the owner reinstalls it and its sudoers digest once, as for the
2 December amendment.

## Amendment, 19 December 2026: keep only the running and previous worker releases

**Context.** The reviewed update flow unpacks every release into an immutable `/opt/aihr-import/releases/<source>` and
never deletes one. On 19 December 2026 staging held 29 releases at about 1.1 GB each (31 GB), and its disk was at 97%
with about 10 GB free. The owner asked that the upgrade keep only the current and previous releases. The existing old
copies are removed by the owner by hand; this amendment covers future upgrades only.

**Decision.** After a successful `upgrade`, the helper prunes old releases. Nothing about admission, the fixed modes,
the signed statement, the lease binding or the sudoers line changes, and no mode or argument is added.
- **When.** Only after the unchanged `activate` returned (three stable observations, `worker-install-v2.json`) and
  `signed-upgrade.json` is written, still under the shared queue lock. `check` never prunes; a refused upgrade never
  reaches it.
- **Precondition, read again.** The unit names exactly the new release; the live service runs it (`validate_service`),
  active and running with no restart; the new receipt names this source, `serviceStable: true` and the running
  `MainPID`; and an optional `/opt/aihr-import/current` link points at the new release. Any difference refuses pruning.
- **Kept.** The new release and `previousWorkerSource`, the source the unit named before the drain (in the resume state
  that may be a release behind `last-ok`).
- **Candidates.** Only direct children of `releases/` whose name is a 40-hex source and that are real (`lstat`, never
  followed) root-protected directories carrying a `worker-install-v2.json` receipt. Odd names, links, plain files and
  unaccepted releases (a failed activation kept for administrator recovery) are listed as retained and left alone.
- **How.** Each candidate is renamed into the root-private `signed-upgrade-work/` before `shutil.rmtree`, so a partial
  delete never leaves a damaged release under its own name; the next prune finishes such leftovers. Attempt records in
  `upgrades/` stay, so a removed source still cannot be re-installed without administrator recovery.
- **Failure.** Any error is caught and reported in the output's `releasePrune.error`; the upgrade still reports
  `activated: true` and exits 0. It never rolls back or fails an activation that succeeded.

**Controls.** `test/fixtures/aihr-worker-signed-upgrade-tests.py` now runs 79 controls. The 12 new ones cover: removing
older accepted releases while keeping the new and replaced ones; nothing to remove; a symlink (its target untouched),
an odd name, a plain file and an unaccepted release left alone; refusal when the unit, the live service, the receipt's
PID or the `current` link is not the new release (the upgrade still succeeds); pruning with a `current` link at the new
release; a delete failure reported and its leftover finished by the next prune; `check` and a refused upgrade never
pruning; and pruning after resume-after-activation keeping the worker it replaced. The fixture's `activate` now leaves
the effects of the real one (unit, live service, receipt).

**Owner step.** The helper's bytes change, so its sudoers `sha256:` digest changes. The owner reinstalls the helper and
the sudoers line with password sudo in a config-only window, as for the earlier amendments. Until then the installed
helper does not prune.

## Amendment, 26 December 2026: finished attempts keep their records, not their packages

**Context.** Each upgrade also leaves `upgrades/<source>/authenticated-worker.zip` and `upgrades/<source>/release/`, about
1.4 GB. The 19 December amendment kept `upgrades/` untouched, and no other tool cleared it. On 26 December 2026 it held
174 GB in about 130 attempts and the staging disk was at 95%. The owner removed the old leftovers once by hand (119
attempts, 14.5 to 170 GB free) and asked that the tool clear its own from now on.

**Decision.** After the release pruning, `upgrade` removes those two items from finished older attempts.
- **Why they are not needed.** `activate` authenticates the package and extracts a new release from it. Once
  `activated.json` exists, nothing in the staging route reads the package or the copy again.
- **When.** The same position, lock and freshly read precondition as the release pruning.
- **Kept.** Every attempt directory and record, so `existing_attempt` still refuses that source. The new and the replaced
  worker's attempts stay whole.
- **Candidates.** Real root-protected directories named as a 40-hex source, whose `activated.json` names that source with
  `serviceStable: true`, and which hold only known records besides the two items. Anything else, including an unfinished
  attempt kept for administrator recovery, is listed as retained.
- **How and failure.** As for releases: rename into `signed-upgrade-work/`, then delete, never following a link. An error
  is reported in `attemptCleanup.error` and never fails the upgrade.

**Controls.** Five new ones: clearing older attempts while keeping records and the replaced worker's attempt; unfinished,
unexpected, linked, malformed and oddly named attempts left alone; refusal when the new worker is not confirmed; a delete
failure reported and finished by the next upgrade; and `check` or a refused upgrade never clearing.

**Owner step.** One reinstall of the helper and its sudoers digest covers this and the 19 December amendment.
