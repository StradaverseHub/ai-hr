# Security review: passwordless staging worker upgrade (ADR-0185)

- **Date:** 1 December 2026
- **Scope:** `deploy/systemd/bank_import_worker_signed_upgrade_v1.py`, `deploy/systemd/bank_import_worker_statement_v1.py`,
  `scripts/aihr-worker-upgrade-bundle.py`, `scripts/bank-import-worker-statement.py`, `deploy/systemd/aihr-worker-upgrade-sudoers`,
  the `sign-staging-worker` job and `candidate` input in `.github/workflows/bank-import-worker-package.yml`.
- **Reviewer:** the implementing Claude session. This is a self-review against the brief, not an independent review.
  An independent read of the helper and workflow before the owner installs anything is recommended.
- **Not reviewed or changed:** the reused update flow (`bank_import_worker_upgrade_v1.py`, `installer_v2`, format),
  which keeps its own reviews and controls.

## Evidence gathered (read-only, 1 December 2026)

Read-only commands on staging over the private operator SSH alias; nothing was installed or changed.

| Fact | Observed |
| --- | --- |
| OS / tools | Ubuntu 24.04.3; OpenSSH 9.6p1 (`ssh-keygen -Y` available); Python 3.12.3; OpenSSL 3.0.13; sudo 1.9.15p5 |
| Sigstore tooling | `gh`, `cosign`, `sigstore` absent; `python3-cryptography` 41.0.7 present |
| Deploy user | `ubuntu` (uid 1000), groups include `sudo`, `adm`, `lxd` |
| `sudo -n -l` | `(ALL : ALL) ALL` (password); NOPASSWD `systemctl restart aihr`; NOPASSWD `sha256:b20dd20b… /usr/local/sbin/aihr-staging-worker-a30caff9 drain|prepare|activate` |
| Web service | `aihr` runs as `ubuntu` from `/opt/ai-hr` (so the web identity is the deploy user) |
| Worker | `aihr-bank-import` runs as `aihr-import` from `/opt/aihr-import/releases/<source>`; `/opt/aihr-import` root 0755, `upgrades` root 0700 |
| `/etc/aihr` | root 0700; `/etc/aihr/runtime.env` (production layout marker) absent |
| Queue | `/var/tmp/aihr-deploy` ubuntu 0755; `staging-release-queue` ubuntu 0700; `operations.lock` ubuntu 0600 |
| GitHub credentials on staging | none at `~/.config/gh/hosts.yml`, `~/.git-credentials`, `~/.netrc`; no token in the login environment; `/opt/ai-hr` has no `.git` |
| `/etc/machine-id` | present, root 0444 |
| LXD | `/usr/sbin/lxc`, `/usr/sbin/lxd` present; snap not installed; daemon and socket inactive |

## Threat model

The asset is the worker's code, which runs with the queue owner's database credential. The adversary of interest
controls the `ubuntu` account (a compromised web process or deploy session) but not GitHub write access, the
owner's password or root. A second adversary is a well-meaning session that runs the upgrade at the wrong time.

## Properties and how they hold

1. **The caller cannot choose worker bytes.** The only caller input is the mode (`check`/`upgrade`), enforced by
   sudoers and again by `parse_mode`. Installed bytes must hash to the `archiveSha256` of a statement that verifies
   under the root-pinned key, principal and namespace (`ssh-keygen -Y verify`). The drain snapshots the archive
   into a root-private file and authenticates that copy (unchanged `snapshot_archive`), so swapping the inbox file
   after the check refuses. Controls: unsigned, other key, other namespace, tampered statement, tampered archive,
   widened `allowed_signers`.
2. **Only the reviewed workflow on main or alpha can sign.** The key lives only in the `staging-worker-signing`
   environment; its branch policy (owner setup step) refuses jobs from other refs. The signing job checks out
   `github.workflow_sha`, refuses unless HEAD equals it, does not run setup/install steps, and reads the candidate's
   artifact only as data through the controller's closed format reader. The statement must name the exact workflow,
   repository and a main/alpha ref; the server re-checks all of them. Controls: feature ref, tag ref, other workflow,
   other repository, push event; non-canonical, extended or `releaseAuthorized:true` statements; stale/future issue time.
3. **Exactly the web source staging runs.** The statement's source must equal the deployment records' running
   source/build, re-read through the reviewed healthy-web check. Controls: source mismatch, package signed for
   another source, worker already at the source.
4. **A held lease.** The lease credential must be the held lease for that source in phase claimed, installing or
   arrived, asserted through the native coordinator **as `ubuntu`** (root never runs that deploy-user-writable
   file). The helper holds the shared native operation lock for the whole run, so handback, abort and recovery
   (exclusive) cannot complete mid-upgrade. Controls: wrong token, wrong source, accepting/capturing phase,
   exclusive lock held, missing lease file, inbox reachable by others.
5. **Same reviewed update flow.** Drain and activate are the unchanged functions, with arguments the helper derives
   from root-owned files. The prior unit must equal the reviewed template and the receipt must match (control: a
   tampered unit; a unit without one managed release; an environment edited after activation, which refuses with a
   pointer to the owner's `--previous-worker-env-sha256` route). The environment file is only hashed (control
   asserts it is unchanged).
6. **Staging only.** Machine identity, production layout marker, web unit identity, staging deployment records,
   and the installation target are checked before anything else. Controls: other machine ID, `runtime.env` present,
   web running as `aihr`, target `production`, missing installation pins.
7. **No root execution of deploy-user-writable code.** Root runs only `/usr/bin/systemctl`, the root-owned
   `/usr/bin/ssh-keygen` (checked root-protected) and the reviewed Node version probe from the reused flow. The
   lease assertion runs as `ubuntu` with cleared supplementary groups, a fixed environment, a 15-second deadline
   and a 64 KiB output bound.
8. **No secret disclosure.** Messages are fixed strings. The lease token is sent only to the coordinator child; the
   `signed-upgrade.json` record and output carry batch/epoch only (control asserts the token is absent).

## Findings and residual risks

1. **Candidate review is not part of the signature (residual, by design).** The signing job signs any candidate
   commit of the repository that the workflow packages, dispatched from main or alpha. It proves "built by the
   reviewed workflow", not "this commit passed the release gate". Anyone with Actions write access can obtain a
   signature for code they pushed. The `ubuntu` account has no GitHub credentials on staging, so it cannot do this
   alone. **Follow-up option:** make the signing job require an authenticated successful full `alpha-staging-ci`
   witness for the candidate before signing.
2. **Bounded rollback (residual).** Someone controlling `ubuntu` could fake the deployment records and install any
   signed source from the last 14 days that has no update attempt yet. Every such package is still reviewed-workflow
   output for a repository commit, and staging data is fictional. Re-installing a source with an existing attempt
   refuses.
3. **Key custody (residual).** Whoever can change a workflow on main or alpha, or the environment's settings and
   secrets, can sign. That is the same group that can already change what staging and production run. Rotation:
   replace the secret and the root-owned `allowed_signers` line; revocation: delete both.
4. **Stale per-release grant (pre-existing, owner decision).** `/usr/local/sbin/aihr-staging-worker-a30caff9` and its
   NOPASSWD sudoers entry remain from 23 November. They need root approvals for source a30caff9 under `/root`, so
   they are inert for other sources, but they are standing sudo surface. Recommend removing both in the install window.
5. **`ubuntu` is in the `lxd` group (pre-existing, owner decision).** Membership of `lxd` is root-equivalent once LXD is
   initialised. LXD is not installed or running today, but the Ubuntu `lxd-installer` stubs are present. The
   boundary in BANK-IMPORT.md step 4 depends on `ubuntu` not being root-equivalent. Recommend
   `sudo gpasswd -d ubuntu lxd` (and reviewing `adm`, which grants log reading only).
6. **Long drains (unchanged behavior).** The reused drain refuses after 330 seconds; a first Bank tick has been
   measured at about 1,020 seconds. A refused drain leaves a stopped worker with no drain record, which needs the
   normal administrator recovery. Sessions should run `check` and choose a moment with no running import.
7. **Inbox races (accepted).** The inbox is deploy-user-controlled. Every file is read with `O_NOFOLLOW`, bounded and
   treated as untrusted data; nothing is written there by root and no content is echoed. A swapped directory can
   only cause a refusal.
8. **Self-reported statement fields (accepted under B).** Workflow and ref in the statement are written by the
   signing job itself, not attested by GitHub's OIDC as in option A. The environment branch policy is what limits
   the signer to main/alpha.

## Verification

- `test/fixtures/aihr-worker-signed-upgrade-tests.py` (31 controls, real Ed25519 keys and real `ssh-keygen`), run by
  `test/aihr-worker-signed-upgrade.test.ts` and by the worker controls step of `bank-import-worker-package.yml`.
- Not verified: the signing job against the real protected environment (it needs the owner's setup), a real sudo
  invocation on staging, and a real drain/activate through the helper. Those happen in the owner's install window
  and the first release that uses the route.

## Install window findings (1 December 2026)

The first config-only install window found two defects in the merged route; both are fixed in the follow-up PR.

- **sudo runs the helper through a descriptor.** With a `sha256:` digest, sudo executes the verified open file
  (sudoers `fdexec=digest_only`, the default), so the script's `argv[0]` is `/dev/fd/N`, a symlink. The original check
  that the running script was root-protected therefore refused every call ("root-owned non-writable path and
  ancestors required"). The helper now requires the fixed `/usr/local/sbin/aihr-worker-upgrade` to be root-protected
  and the running file (the path, or the open descriptor N) to be that exact inode. Controls cover the descriptor
  form, a copied file and a foreign path.
- **Older candidates have no fixture.** The controls step runs candidate fixtures, so packaging a candidate that
  predates ADR-0185 from main (run 46477675105, candidate 8a85b4389) failed on the missing
  `aihr-worker-signed-upgrade-tests.py` and skipped signing. That fixture now runs only when the candidate has it.

The installed helper refused at its first check, before reading any input, so the partial install was inert. The
fixed helper has a new digest: the owner reinstalls the helper and the sudoers line.

## Release retention addendum (19 December 2026)

Self-review of the pruning step added by the ADR-0185 amendment of 19 December 2026; an independent read before the
owner reinstalls is recommended.

- **Caller surface unchanged.** No mode, argument or inbox file is added. Pruning reads only root-owned state (unit,
  systemd's view, the root-owned receipt, `releases/`) and never anything from the inbox or the deploy user.
- **Deletion scope.** Root deletes only direct children of the root-owned `releases/` with a 40-hex name, checked with
  `lstat` to be a real directory (a link is never followed) and root-protected, with a receipt. It never deletes the
  release the unit, the live service or an optional `current` link names, nor the replaced previous worker.
- **Ordering.** Pruning runs after activation is verified and recorded. A race in which the unit or service changes
  between the precondition and the delete would need root; `ubuntu` cannot change either.
- **Failure isolation.** Errors are reported and never raised, so an activation that succeeded is never failed or
  rolled back. A half-deleted release can only exist under `signed-upgrade-work/`, never under its own name.
- **Residual.** Rollback is possible only to the replaced previous release; older sources need a fresh signed package
  and, because their attempt record remains, administrator recovery. That matches the owner's request.

