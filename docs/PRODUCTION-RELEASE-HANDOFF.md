# Production release handoff for Claude and operators

Owner: repository/release owner. Use for release planning, staging acceptance, production package publication or live installation. Reviewed against source on 28 October 2026; this document records the procedure, not a new deployment or acceptance.

## Start here

Read this checkout's `CLAUDE.md` and [repository/environment policy](REPOSITORY-AND-ENVIRONMENTS.md). That policy owns authority; [production packages](PRODUCTION-PACKAGES.md) owns publication; [operator access](../deploy/OPERATOR-ACCESS.md) owns private connections. For the actual two-VM installation performed on 25–26 October, read the [production deployment record](PRODUCTION-DEPLOYMENT-RECORD.md). Resolve disagreements through those owners and current code before acting.

The implemented flow is:

```text
frozen candidate → verified gate → staging arrival/restart/migrations
→ human staging acceptance of SHA + build ID
→ private production packages
→ separately requested production installation → live acceptance
→ board milestones recorded and read back → release complete
```

`scripts/releases/approve_staging.py` already implements acceptance-to-package publication. Reuse it. It captures the existing Linux x64 staging build rather than rebuilding on the Mac. It does not install production. A `prod-*` tag or published package therefore proves neither a live installation nor a successful customer login.

## 1. Establish the candidate and target

From the checkout discovered through `git worktree list`:

```sh
pwd
git rev-parse --show-toplevel
git branch --show-current
git status --short
git worktree list
git fetch origin main alpha
git rev-list --left-right --count HEAD...origin/main
git rev-list --left-right --count HEAD...origin/alpha
```

Preserve WIP and use an owned worktree for integration. Record the full candidate SHA, controller SHA where applicable, actual target and scope authorized by the owner. Verified releases are integrated into main and alpha at the same commit through normal merges/fast-forwards; inspect current divergence and coordinate with the active release owner. Publication separately checks that the accepted SHA remains in both published histories even when heads subsequently advance.

The existing `aihr-staging` alias, `/opt/ai-hr` and `aihr` service identify staging. Production needs its own verified installation/access details. `.env.production`, a Next production build and a main-branch checkout do not identify the live target.

**Complete when:** source/base, target, release ownership and authorized scope are explicit. If asked only for a plan or handoff, produce that artifact without invoking deployment or acceptance commands.

## 2. Verify and accept staging

Use [impact-aware release policy](adr/0114-impact-aware-release-and-learning.md), [CI verification](CI-STAGING-VERIFICATION-POLICY.md) and the actual candidate/controller tooling. Current CI adoption/witness status must be verified; a prepared controller or diagnostic run supplies no release authority. For local gates, follow `CLAUDE.md` and [resource admission](LOCAL-RESOURCE-LOCKS.md). Keep original failed evidence and apply the validated repair/reuse rules.

Use the authorized staging route described in those documents. After deployment, query status with the same private SSH configuration used by the release tool:

```sh
ssh -F /ABSOLUTE/PRIVATE/ssh_config aihr-staging \
  'cd /opt/ai-hr && deploy/deploy-state.sh status'
```

Verify `state=ok`, matching accepted source/built refs and build IDs, `stale_build=0`, active service, restart after the build, loopback health, canonical source arrival, and the complete ordered migration hashes/watermark. Perform the changed rendered journeys and relevant permission/failure checks. A successful build or HTTP 200 alone is insufficient. Preserve staging data; separately verify any required one-shot data script.

**Complete when:** the release owner accepts the exact full SHA and running build ID, with original gate/arrival/walkthrough evidence retained privately. A rebuild of the same SHA creates a different acceptance target. For a CI-installed build, the original validated witness, installation grant and launch record are under the release controller's ignored `scratchpad/validated-ci-<run>-<uuid>/` directory written by `operator-release.mjs`; use those originals as acceptance evidence. Keep the acceptance/capture window exclusive using the [shared staging lease](STAGING-RELEASE-QUEUE.md) once commissioned. Retain the same private lease credential through package capture and explicit handback; never release it when the deployment watcher disconnects.

## 3. Publish the accepted build using the existing publisher

Run from a trusted controller checkout containing the reviewed publisher and exact accepted commit. It needs Python 3.9+ with timezone data, Git, OpenSSH and locally authenticated `gh`; application dependencies and a local database are unnecessary. The selected GitHub account needs contents write access to the source and private release repositories. Select an already authenticated account per process with `--github-account`; keep shared login state intact.

Read-only preflight (replace all uppercase placeholders with verified values):

```sh
python3 scripts/releases/approve_staging.py \
  --check \
  --github-account ACCOUNT_WITH_ACCESS \
  --ref FULL_ACCEPTED_40_CHARACTER_SHA \
  --build-id EXACT_ACCEPTED_BUILD_ID \
  --ssh-config /ABSOLUTE/PRIVATE/ssh_config \
  --staging-alias aihr-staging
```

After explicit human staging acceptance, publish the same source/build:

```sh
python3 scripts/releases/approve_staging.py \
  --accept-staging \
  --github-account ACCOUNT_WITH_ACCESS \
  --ref FULL_ACCEPTED_40_CHARACTER_SHA \
  --build-id EXACT_ACCEPTED_BUILD_ID \
  --ssh-config /ABSOLUTE/PRIVATE/ssh_config \
  --staging-alias aihr-staging \
  --approval-evidence /ABSOLUTE/PRIVATE/original-acceptance-evidence.json \
  --output-root /ABSOLUTE/PRIVATE/durable-production-releases
```

`--accept-staging` records approval and writes GitHub tags/releases; use it only within that authorization. Include `--owner-exception` only for an explicitly approved exception and retain its actual scope. The evidence file's existence/hash is not an independent verification of the application gate.

The publisher checks source/build/service/dependency identity, captures Linux runtime bytes, audits archive contents, reserves `prod-YYYY-MM-DD.N` in Asia/Kuala_Lumpur, mirrors the identical annotated source tag, uploads to a private draft and verifies asset sizes/digests before publication. The five-asset contract and all refusal rules remain in [PRODUCTION-PACKAGES.md](PRODUCTION-PACKAGES.md).

**Complete when:** publication is confirmed in private `StradaverseHub/ai-hr-releases`, the immutable source/tag/build identities and complete verified asset inventory are recorded, and the private local checkpoint is retained. Report this as **package published; production deployment not performed**. Assets and release notes stay out of the public source repository.

## 4. Install production only for the separately authorized live release

First verify the target's private SSH alias/origin, service identity, installed SHA/build, Node compatibility, authentication provider, migration ledger and backup/restore readiness. The [production deployment record](PRODUCTION-DEPLOYMENT-RECORD.md) documents a separate live installation commissioned on 25–26 October; verify its current runtime state before selecting an update baseline.

Prepare a target-specific maintenance, installation, rollback and acceptance plan from the exact package manifest. [DEPLOY.md](../deploy/DEPLOY.md) describes legacy demo operations; [CUSTOMER.md](../deploy/CUSTOMER.md) contains older Keycloak commissioning steps. Resolve authentication through `CLAUDE.md`, [ADR-0117](adr/0117-embedded-hr-authentication.md) and the [embedded-auth guide](../deploy/internal-auth/README.md): the owner-selected direction is `AUTH_PROVIDER=internal`. Inspect the actual candidate preflight/tooling for compatibility before executing an older installer. A guide's existence does not prove its Linux installation path passed acceptance.

The package contract extracts both source and Linux runtime archives into the same application release directory; provide compatible Node and private target configuration separately. It supplies no tested universal atomic installer. Review whether the chosen deployment command rebuilds, migrates or restarts before using it. Preserve the customer database and stable encryption/session keys; use customer-safe operations and apply pending migrations with the designated migration identity. Demo seeding and reseeding (`db/seed.ts`) are outside this update procedure. The catalogue and guide steps below are not demo seeding; they are required.

### Run the whole database sequence, not only the migrations

`pnpm db:migrate` is one step of the database update. Before starting the new web build, run every step that `deploy/deploy.sh` runs on a customer deployment between migration and restart. Run them from the staged release directory, with the private target configuration loaded and the designated migration identity, in this order:

| Step | What a missed run leaves behind |
| --- | --- |
| `pnpm db:migrate` | Schema older than the code |
| `node --import tsx scripts/post-migrate-online.ts` | Deferred indexes and notification receipts not built |
| `node --import tsx scripts/provision-resignation-runtime.ts` | Resignation runtime verifier not provisioned |
| `node --import tsx scripts/seed-catalogs.ts` | New modules and settings absent; changed settings keep their old scope, so the database refuses the save |
| `node --import tsx scripts/backfill-plan-history.ts` | Feedback plan history incomplete |
| `node --import tsx scripts/backfill-country-modules.ts` | Country modules not granted to tenants that operate there |
| `node --import tsx db/seed-guides.ts --all` | System help articles older than the release |

Each step can be run again safely. `deploy/deploy.sh` stays the authority: compare this table with the candidate's copy when preparing the installation, and include any step added since. Rehearse the same sequence on the production copy. Stop on the first failure, and record each step's output in the private release record. The same script also checks a Rewards database prerequisite, the `EXECUTE` grant on `app.reward_setup_allowed(uuid,text)`; confirm it before activation.

Then prove that the installed catalogues match the release. This command only reads. It prints each difference and exits 1 if there is any:

```sh
node --import tsx --input-type=module -e '
import postgres from "postgres";
const loaded = await import("./packs/catalog.ts");
const { MODULE_CATALOG, SETTING_CATALOG } = loaded.MODULE_CATALOG ? loaded : loaded.default;
const sql = postgres(process.env.MIGRATION_DATABASE_URL, { max: 1, connection: { default_transaction_read_only: true } });
const modules = await sql`select code, is_core, billable, pack_backed from module`;
const settings = await sql`select key, scope, value_type, customer_visible from setting_definition`;
await sql.end();
const line = (...parts) => parts.join(" | ");
const live = new Set([...modules.map((m) => line("module", m.code, m.is_core, m.billable, m.pack_backed)), ...settings.map((s) => line("setting", s.key, s.scope, s.value_type, s.customer_visible))]);
const release = new Set([...MODULE_CATALOG.map((m) => line("module", m.code, m.isCore, m.billable, m.packBacked)), ...SETTING_CATALOG.map((s) => line("setting", s.key, s.scope, s.valueType, s.customerVisible))]);
const missing = [...release].filter((row) => !live.has(row)), extra = [...live].filter((row) => !release.has(row));
for (const row of missing) console.log("release only:", row);
for (const row of extra) console.log("database only:", row);
console.log(missing.length + extra.length ? "FAIL catalogues differ" : `PASS ${live.size} catalogue rows match the release`);
process.exitCode = missing.length + extra.length ? 1 : 0;
'
```

The 22 December 2026 installation ran the migrations and the online step but not the catalogue step. Production then served a settings switch that its database still treated as platform-only, and every save was refused until the step was run.

Retain the actual prior release and matching database/key/configuration backups. Code rollback uses that retained compatible release, not an assumed previous main commit. Schema rollback requires the reviewed restore path or an approved forward repair; migrations have no general down-migration path.

**Complete when:** the authorized live target independently proves source/build arrival, migration integrity, every step of the database sequence, catalogues matching the release, restart/health and real login/MFA plus changed workflows, including denied access. Record owner acceptance and remaining limitations. Keep package publication, staging acceptance and live acceptance as separate claims. Continue through board reconciliation below before reporting the release complete.

## 5. Reconcile the board before completing production

Owner decision, 17 November 2026: **every production release includes board reconciliation.** The release controller owns this step after live verification, before final handback. A successful installation alone does not complete the release.

1. Record the board database and the explicit list of feedback IDs included in the release record. Trace each item's approved plan/build and current feedback cycle into the exact installed source; include inherited staged items delivered by the aggregate release. Preserve unrelated, reopened, replanned and partially delivered work. For a release with no applicable board items, record an explicitly verified empty list and its reason.
2. Use the existing [`record-release` operator command](../scripts/improve/README.md#environment-specific-feedback-release-milestones) against the database that owns those items. The board can live on staging while the milestone describes the separate production installation. Retain reporter/tenant bindings, plan revision, reopened count and the reviewed build reference. Record `staging`, then `production_ready`, then `production` for the same exact source SHA, build ID and feedback cycle, using the independently verified evidence for each milestone. Existing valid matching milestones can be retained. An older staged build needs its own trace into the accepted installed build before recording the new sequence. Keep acceptance limitations explicit and earlier events intact; avoid legacy `mark-deployed`, which clears release evidence.
3. Independently read back **every included item** and its `feedback.release.recorded` events from the owning board database. Verify the board projection is Production: status `deployed`, release stage `production`, exact installed source/build, and matching build reference, plan revision and reopened count. Verify the milestone events exist and the expected and verified item counts match. A command exit code alone is insufficient. Retain the item IDs, read-back results and non-secret evidence references with the private release record.
4. Final handback states the reconciled item count (including an explicit zero where applicable), the exact release/source/build and any outstanding acceptance limitations. Mark the release complete only when live verification and board read-back both pass.

If board access or recording fails, report **production installed; board reconciliation pending**, retain the remaining IDs and resume this step once access is restored. Re-read the current feedback cycle before retrying. Keep the healthy installation running; a board failure calls for reconciliation, not another deployment. Never infer a production milestone from package publication, a merged commit or a historical deployed label.

**Complete when:** every applicable item independently reads back as Production for the verified release and its current feedback cycle, with retained audit evidence; or the verified no-board-items case is explicitly recorded. This is an operator completion requirement using existing tooling, not a new automatic deployment hook.

## Recovery and handback

| Observation | Next action |
| --- | --- |
| Private release repository cannot be resolved | Check the selected account's existing access and repository identity; use the private destination required by package policy. |
| Staging SHA matches but build ID changed | Inspect the new build and obtain acceptance for it before publication. |
| Staging was redeployed to another SHA after acceptance | The earlier acceptance can no longer be packaged. Accept the build now running, or coordinate a redeploy of the accepted candidate and accept that new build. |
| Default `gh` account gets 404 for the private release repository | Pass `--github-account` for an already authenticated account with access; do not switch the shared login. |
| Publisher refuses `Absolute archive link` | Inspect the link on staging. CI-installed builds (`.github/ci/build-bundle.py`) link Next's `sharp`/`fontkit` aliases under `.next/node_modules` to absolute paths. Do not edit the accepted staging build; repair the publisher or installer through the gate, then rerun with the same acceptance if the build is unchanged. |
| Deploy is running or connection drops | Reconnect to deployment state/logs; establish whether the existing detached operation finished before starting another. |
| Deploy is failed, stale or incomplete | Preserve logs, diagnose and repair; establish a complete compatible build before restart. |
| A settings save fails on production but works on staging, and the database log shows `new row violates row-level security policy for table "tenant_setting"` | Run the read-only catalogue comparison in section 4. If it reports a difference, the catalogue step was missed: with production authorization, run `scripts/seed-catalogs.ts` from the installed release, then compare again. It leaves customers' saved settings unchanged and needs no restart. |
| Publisher interrupted | Resume with identical SHA, build ID, evidence, approval kind and output root. Preserve the checkpoint and prepared bytes. |
| Existing asset differs or checkpoint is lost | Inspect the private draft/tag and recover deliberately under package policy; preserve published assets/tags. |

Hand back: authorized scope; target; candidate/controller SHA; gate evidence and exceptions; staging source/build/migration/acceptance evidence; private tag/release URL and manifest; checkpoint location; production installed/accepted or not performed; board reconciliation count and read-back evidence (or pending item IDs); remaining blockers. Keep credentials and private evidence contents out of public commits.

For a documentation-only handoff, check relative links, command flags against the actual CLI, and `git diff --check`. Publisher regression tests are documented in [PRODUCTION-PACKAGES.md](PRODUCTION-PACKAGES.md); running them does not perform a release.
