# AI Functions and approved board release provider binding

The repository owner approved carrying forward 28 existing provider approvals on 10 November 2026 MYT. The approval covers review commit `d8b5566b40826c4ead708f1135d5fae883eb8a71` and provider source fingerprint `324b0005225b557a93812f5fa920b1edddeaa49cfae505352d09795628ac763c` across 1,476 files. The serving comparison source was `b698f5d35b0cca12e2c1268f3bea08d0aa1d070e` with fingerprint `020279efedc544846db0bcc91e6fba27b8c49725169178fa8307c1bc8b6b394c`.

The reviewed changes remove Attendance Formula authoring and its two public guidance topics, preserve historical payroll evidence, and update native attendance routing, payroll presentation and employee loop follow-up. Employee notifications and digests use the existing delivery channels. The provider diff removes the retired authoring contract and keeps existing outbound data fields, serializers and transport for the continuing contracts.

The registry changes only the source fingerprint on the 28 continuing approvals. Their original review metadata stays in place. The historical Attendance Formula approval remains bound to its prior source, its workload is unavailable, and both pending records retain their status. Agent evaluations and promotions remain bound to their original source.

The owner approved this exact provider binding. Staging installation and acceptance use the separate release procedure.

## Joint Schedule Group follow-up

On 10 November 2026 MYT the repository owner approved the repaired joint review commit `c406671e5f61d8fb915a91e74502d3ca818cff29` and its exact fingerprint `d6d5ec5e83b43e042e3ca0729815f5ca1b240e69293a99217df6095888fa03c1` across 1,479 provider source files. The serving comparison source is `5c990a639607b404a6d8fc7f78ca4752d2461476` with fingerprint `ffd2e1fec9fd42740bdd1cda8b4859237c78327bdca9471b17c9406b44eb58ce`. This binding supersedes the earlier approval for the different candidate above.

The approved Schedule Group work adds a native, dated clock policy and native attendance and payroll replay. Its new save action remains a native confirmation action. The clock policy, raw punches, and audit reasons remain in the application. The provider inventory removes the retired authoring purpose and public guidance topics. Existing outbound fields, approved purposes and transports remain the same.

Reversing the 28 substitutions yields the serving registry byte for byte. Both pending records and the retired Attendance Formula contract keep their prior bindings and review metadata. Existing evaluations and promotions retain their original source identities.

## Online clock compatibility repair

On 10 November 2026 MYT the repository owner approved compatibility review commit `39d25732db1ad349473521dc32a776e52840e891` and exact fingerprint `2213fbcc07038de42a8f6a10e554affddf99dc665c1c97269295928d63543027`. The repair restores the previous online punch response and removes the extra receipt timestamp from that response. The shared overtime parser test now exercises empty and explicit zero rates. No provider transport or payload gains data.

The same 28 approvals carry forward to the new fingerprint. Historical review metadata, both pending records, and the retired Attendance Formula contract keep their original values and status. This exact binding supersedes the earlier joint candidate above.

## Four approved board items: Shared Leave Groups, HRD Corp levy, Security Center Users and Schedule Group

On 10 November 2026 MYT the repository owner approved combined review commit `c040577e199c81f3f0e4a9f2955d6909c8a6a0c0` and exact fingerprint `af80e1f36af9182034c599c908a094566af5c935ca581848bc2cc61ab0911e4a`. The candidate integrates board items 50d9b809, c2ea9567, 07c98c36 and c03670cc on claude/fb-board-four-integration-20261110.

Outbound data changes are limited to three. A new read-only `shared_leave_groups` topic of the existing operations_status tool gives HR and group administrators each shared leave group's name, member leave type names, shared days per year, maximum days per application and employee placement; it returns no ids, employees, balances or requests, is refused to non-administrators before reading, runs under tenant row-level security and has its own AI Centre control (`read:shared_leave_groups`, migration 4800). The attendance-day explainer may label overtime minutes at a typed non-standard rate as "OT other rate" where it previously said Flat OT; the rate itself is not sent. HRD Corp wage base and levy values change under the corrected HRDF rule, in fields that already go out. An independent review found no other new outbound field from the HRDF breakdown stamp, the Security Center account controls or the group-wide clock policy.

The same 28 approvals carry forward to the new fingerprint. Historical review metadata, both pending records, and the retired Attendance Formula contract keep their original values and status. This exact binding supersedes the online clock compatibility repair binding above.

## Four approved board items: gate repair re-binding

On 10 November 2026 MYT the repository owner approved re-binding to repair commit `60030e151703e3698508b2302a7010c18e2b9db1` and exact fingerprint `b6e04e75dd91e46898fc6d8c509cf331e00bbae6e65ee9cf565d66859680312c`. The only covered-source change since the binding above is that the HRD Corp levy working stamped on payslips omits pay items that paid RM0, so it prints no +RM0.00 rows. That working is not read by any AI path. No provider transport or payload gains data, and the outbound changes recorded above are unchanged.

The same 28 approvals carry forward to the new fingerprint. Historical review metadata, both pending records, and the retired Attendance Formula contract keep their original values and status. This exact binding supersedes the four-item binding above.

## Architecture optimisation release binding

On 11 November 2026 MYT the repository owner approved carrying the existing approvals forward to this release's AI code version, in their words: "i fully approve carrying the existing approvals forward to this release's AI code version". The release is the architecture optimisation candidate on `claude/architecture-release-20261110` (head `ceb7fa849bcbb52fb1051883a95f2950a23042b0` before this record), with exact fingerprint `c4745ba3dfa34e710b67857fbb6069a539f8c674609c4d171289ecf8aca6f579` over 1,522 files.

No provider contract, outbound field or transport is added or widened. The covered-source changes since `b6e04e75…` come from the architecture candidate (bounded database admission, request-scoped shared read snapshots, Home and Claims read consolidation, online migration tooling, restored roster and Claims behaviour, and the deduplicated server source maps in `package.json`'s build script); none of them adds data to any provider payload.

The same 28 approvals carry forward to the new fingerprint. Historical review metadata, both pending records, and the retired Attendance Formula contract keep their original values and status. This binding covers this release only and grants no production authority; a later change to the covered source needs a new owner decision.

## Board staging window 1 (rebased on 8d5254eb)

On 11 November 2026 MYT the repository owner approved staging window 1 review commit `56454e12b2a46567b1319970606d1d3ee7aadfc5` and exact fingerprint `a146ce7f78b132b784519acd00be3aa4aedc03fdb3237f574ab6ec1c15ddbaa6` in the Claude board session ("Yes, I approve"). The window integrates board items 81e64843 (delete, retire and restore On/Off Boarding workflows), f3edc521 (Automatic sign-out under Password Policy) and eaa7697c (Personnel list search). No provider transform, outbound field, approved purpose or transport changes; the only changed file under lib/ai is the agent capability inventory, which registers the board actions as native handoff, internal or backlog entries.

The same 28 approvals carry forward from `b6e04e75dd91e46898fc6d8c509cf331e00bbae6e65ee9cf565d66859680312c` (the four-item board release 8d5254eb) to the new fingerprint. Historical review metadata, both pending records and the retired Attendance Formula contract keep their original values and status.

## Board staging window 2 (rebased on 8d5254eb)

On 11 November 2026 MYT the repository owner approved staging window 2 review commit `76c7f32a251b6c9eaf959b2b4ac9027893325521` and exact fingerprint `68679de0d5212e8341257bdc7f8f37674b9b14aced7da4c643a9f3b5c104084f` in the Claude board session ("Yes, I approve"). The window integrates board item b31981c0 (simplified Overtime Patterns editor). No provider transform, outbound field, approved purpose or transport changes; the only changed file under lib/ai is the agent capability inventory, which registers the board actions as native handoff, internal or backlog entries.

The same 28 approvals carry forward from `a146ce7f78b132b784519acd00be3aa4aedc03fdb3237f574ab6ec1c15ddbaa6` (board staging window 1) to the new fingerprint. Historical review metadata, both pending records and the retired Attendance Formula contract keep their original values and status.

## Combined optimisation release binding

On 11 November 2026 MYT the repository owner's approval to carry the existing approvals forward to this release's AI code version ("i fully approve carrying the existing approvals forward to this release's AI code version") is applied to the combined optimisation release on `claude/combined-release-fixes-20261111` (head `e109a581fff2db63ed48c941798d1805122182e6` before this record), with exact fingerprint `b0fd4f12ad94f19d862bb3478e8b01a54d69a4142fa3b7fb59de2ee5ab3bc20c` over 1,558 files. The release merges main through `9cf69292a`, including board staging window 1 above.

No provider contract, outbound field or transport is added or widened. Of the 229 covered files changed since `c4745ba3…`, the only changes under `lib/ai` or the AI governance path are the board window 1 capability inventory entries recorded above and lock-mode changes in `core/ai-governance.ts` (the provider-call pause checks hold the tenant Access lock shared instead of exclusive). The rest are the bulk background jobs, the reader/writer Access lock, the commit-sealed audit chain, Home and Personnel read consolidation and their security fixes; none of them adds data to any provider payload.

The same 28 approvals carry forward to the new fingerprint. Historical review metadata, both pending records, and the retired Attendance Formula contract keep their original values and status. This binding covers this release only and grants no production authority; a later change to the covered source needs a new owner decision.

## Combined optimisation release candidate 2 binding

The same owner approval ("i fully approve carrying the existing approvals forward to this release's AI code version") is applied to release candidate 2 on `claude/combined-release-rc2-20261111`, which merges the gate repairs and main through `6a21b7382` (board staging window 2 above), with exact fingerprint `2977f22beabd9029861706b724fa086f0ed462bfe40fb231bd738663453f8f35` over 1,558 files.

No provider contract, outbound field or transport is added or widened. Of the 11 covered files changed since `b0fd4f12…`, the only AI-path change is the capability inventory: board window 2's Overtime Patterns entries, and six release entry points classified as presentation reads (`internal:session_and_presentation`) or, for the roster prepare route that generates and copies rosters, `backlog:confirm`. The others move the leave colour and icon allow-lists into a dependency-free module, make a same-period payroll close retry instead of queueing, drop two redirect-only pages from the setup assistant's linkable destinations, and add translations. None of them adds data to any provider payload.

The same 28 approvals carry forward to the new fingerprint. Historical review metadata, both pending records, and the retired Attendance Formula contract keep their original values and status. This binding covers this release only and grants no production authority.

## Combined optimisation release candidate 3 binding

The same owner approval ("i fully approve carrying the existing approvals forward to this release's AI code version") is applied to the release after its second gate's repairs, on `claude/combined-release-rc2-20261111`, with exact fingerprint `5e63130395cffe5cb95023a4e1ce67884ff1234d8fc0279dadaae9485628fea4` over 1,558 files.

No provider contract, outbound field or transport is added or widened. The five covered files changed since `2977f22b…` are: `core/claims.ts`, where the Approvals claim queue resolves approval subjects once per employment and pages in SQL with the same results, proven by an equivalence test against the previous queue; `db/admission.ts`, `db/client.ts` and `db/read-retry.ts`, where a draining admission queue is served instead of refused at a fixed deadline and a refused permit, which started no work, is requested again; and a comment in `lib/internal-auth/store.ts`. None of them adds data to any provider payload.

The same 28 approvals carry forward to the new fingerprint. Historical review metadata, both pending records, and the retired Attendance Formula contract keep their original values and status. This binding covers this release only and grants no production authority.

## Board staging window 3 (rebased on 8d5254eb)

On 11 November 2026 MYT the repository owner approved staging window 3 review commit `00de11161fb623c3dece33d516e55ad1f267c49e` and exact fingerprint `56043471ab48e71069e2f62b97da6ef18d012b9f95dd877094b8a9af81aa33d2` in the Claude board session ("Yes, I approve"). The window integrates board item ccd3a65c (Import Employees correction fields and history, migration 4900). No provider transform, outbound field, approved purpose or transport changes; the only changed file under lib/ai is the agent capability inventory, which registers the board actions as native handoff, internal or backlog entries.

The same 28 approvals carry forward from `68679de0d5212e8341257bdc7f8f37674b9b14aced7da4c643a9f3b5c104084f` (board staging window 2) to the new fingerprint. Historical review metadata, both pending records and the retired Attendance Formula contract keep their original values and status.

## Board staging window 3 repair

On 11 November 2026 MYT the repository owner approved staging window 3 repair review commit `fbaa5d1ef8a525d01ee6113e8307f98c464a7349` and exact fingerprint `87c8f100d3c6afb8ba0ee7527ce60af1ced8edb3e123f4c89897a99ed80bd0dd` in the Claude board session ("Yes, I approve"). The window integrates board item ccd3a65c (Import Employees correction fields and history, migration 4900) with repair fbaa5d1e (Import Log run-page loading screen, permission registration and reviewed worker-compatibility pins). No provider transform, outbound field, approved purpose or transport changes; the only changed file under lib/ai is the agent capability inventory, which registers the board actions as native handoff, internal or backlog entries.

The same 28 approvals carry forward from `56043471ab48e71069e2f62b97da6ef18d012b9f95dd877094b8a9af81aa33d2` (board staging window 3 review 00de1116) to the new fingerprint. Historical review metadata, both pending records and the retired Attendance Formula contract keep their original values and status.

## Board staging window 3 on combined release f7ee5177

On 11 November 2026 MYT the repository owner approved staging window 3 on combined release f7ee5177 review commit `2d49115c5cf7e3f2372fc1acdadce099ff685418` and exact fingerprint `bb53ae0db356ff44b17fff59144b84f41468fce79ec8a0010a94327da17aa5f8` in the Claude board session ("Yes, I approve"). The window integrates board item ccd3a65c (Import Employees correction fields and history, migration renumbered to 5100) merged onto combined release candidate f7ee5177, with the section and register import jobs recording their section. No provider transform, outbound field, approved purpose or transport changes; the only changed file under lib/ai is the agent capability inventory, which registers the board actions as native handoff, internal or backlog entries.

The same 28 approvals carry forward from `5e63130395cffe5cb95023a4e1ce67884ff1234d8fc0279dadaae9485628fea4` (combined release candidate f7ee5177) to the new fingerprint. Historical review metadata, both pending records and the retired Attendance Formula contract keep their original values and status.

## Board staging window 4 on combined release f7ee5177

On 11 November 2026 MYT the repository owner approved staging window 4 on combined release f7ee5177 review commit `97232663ebdcf7ad6821cd72183add6e6ea6217d` and exact fingerprint `ae34a88e47bbd4ebf3c20b1cb1c1d03b9e521dd54f059ef18fd00ff789132f32` in the Claude board session ("Yes, I approve"). The window integrates board item 4452ba3c (Attendance approval workflow OR groups, stored previews and skipped ended chains, migration renumbered to 5101 with the 3210 shared submission lock). No provider transform, outbound field, approved purpose or transport changes; the only changed file under lib/ai is the agent capability inventory, which registers the board actions as native handoff, internal or backlog entries.

The same 28 approvals carry forward from `bb53ae0db356ff44b17fff59144b84f41468fce79ec8a0010a94327da17aa5f8` (board staging window 3 on combined release e28ed58f) to the new fingerprint. Historical review metadata, both pending records and the retired Attendance Formula contract keep their original values and status.

## Irwin board items combined staging release on window 4

On 12 November 2026 MYT the repository owner approved re-binding the provider approvals for the combined staging release of Irwin Law's eight approved board items, review commit `24066d7bd632b376c2737df9e5d6832f538db7aa` and exact fingerprint `5870fe6a094e898474f6552da69fe94d92d779e9faf41b6ae21b571e4c119e6d`, in the Claude board session ("yes approve"). The release merges onto board staging window 4 (`claude/staging-board-20261110d-w4`): 73cbffa1 (Leave type identity layout and icon/colour pickers), 792053e5 (payroll reprocess reprices formula-priced individual transactions, migration 5110), 1859cce0 (Import Employees error report and upload errors), 2f803985 (Schedule Group working pattern and relocated overtime bands), 2260a06b (contract and internship end dates, migration 5111), aa045103 (Personnel search suggestions and multi-select column filters), 82748f92 (People Configuration Settings page) and 8d02748a (readable import log references, migration 5112). No provider transform, outbound field, approved purpose or transport changes; the only changed files under lib/ai are the two regenerated source manifests.

The same 28 approvals carry forward from `ae34a88e47bbd4ebf3c20b1cb1c1d03b9e521dd54f059ef18fd00ff789132f32` (board staging window 4 on combined release f7ee5177) to the new fingerprint. Historical review metadata, both pending records and the retired Attendance Formula contract keep their original values and status.

## Irwin board items combined release: gate repairs

On 12 November 2026 MYT the repository owner pre-approved re-binding for staging releases ("Once done, release to staging, coordinate with the other sessions. And I approve fully on the rebinding and the AI approval, dont have to wait for my decision"). Full gate 43101582280 on `d1761f92a9e7cf9bae184ed6e8d970947310d3a3` failed seven test files. The repairs on `claude/irwin-combined-gate-fixes-20261112` change covered sources only in `core/import.ts` (each imported row now uses its own released savepoint), `core/improvement/definition-of-done-gaps.ts` (People Settings card hub listed) and `content/guides/admin-people-org.md` (guide link). No provider transform, outbound field, approved purpose or transport changes.

The same 28 approvals carry forward from `5870fe6a094e898474f6552da69fe94d92d779e9faf41b6ae21b571e4c119e6d` to the exact fingerprint `8f1b9ba06b4c38abc1920f996f73120d2c27961d84e468bdabd400959251cca7`. The review commit is the commit that records this section on that branch.

## Combined optimisation release rc3 binding

On 12 November 2026 MYT the repository owner approved re-binding for this release without a further prompt ("Ai rebinding and approval can proceed without me. I have fully approved this."). The approval is applied to release candidate rc3 on `claude/combined-release-rc3-20261112` (head `62cf77b84676c4692405c16a21aeed21d337432e` before this record), with exact fingerprint `3baa446f7cfdbae12c6db4c7aebe9074409b8b96182164d6c0bb042e4dfe0a04` over 1,558 files.

No provider contract, outbound field or transport is added or widened. The covered-source changes since `5e631303…` change lock modes and read shapes only: the Assistant choice pickers, the AI Centre control check and the AI principal read take the shared Access lock instead of the exclusive one; the AI Centre, payroll-audit, loop and Personnel readers read set-wise; and every tenant transaction runs with JIT off. None of them adds data to any provider payload.

The same 28 approvals carry forward to the new fingerprint. Historical review metadata, both pending records, and the retired Attendance Formula contract keep their original values and status. This binding covers this release only and grants no production authority.

## Irwin board items combined release: rebase onto rc3

On 12 November 2026 MYT the repository owner's pre-approval for this release ("Once done, release to staging, coordinate with the other sessions. And I approve fully on the rebinding and the AI approval, dont have to wait for my decision") is applied to `claude/irwin-board-combined-20261112`, which merges `origin/alpha` at `05c4aa0348700a08de6723e88a67f2cbd43689d4` (release candidate rc3, now on staging) into the gate-repaired Irwin release at `b05eb83d390856455d81f036a9358e6f929675d1`. The merged covered source has the exact fingerprint `4de1a055962d8fe58c752e7437fdfe5c25b8871ff67e11c8316d50cbbd9084aa` over 1,563 files; the agent source manifest is `9a323c538e0291fc354cd2acbace37927b1e63ed765a756687072cef35710276` over 487 files.

No provider transform, outbound field, approved purpose or transport changes. Apart from the two regenerated manifests and these re-bound approvals, no file under `lib/ai`, `core/teras-wiring`, `core/assistant.ts` or `core/ai-governance.ts` differs from the Irwin release, and only the agent capability inventory differs from rc3. Against rc3 the covered changes are the Irwin release's eight board items already recorded above (the only `lib/ai` change is the agent capability inventory's board entries); against the Irwin release they are rc3's lock-mode and set-wise read changes recorded in the rc3 binding (including `core/ai-centre-control.ts` and `core/ai-principal.ts`). The merge itself adds only comments naming the renumbered migrations (5123 and 5127) in `core/import-history.ts`, `core/import-actor-label.ts` and `db/schema.ts`. None of them adds data to any provider payload.

The same 28 approvals carry forward from `3baa446f7cfdbae12c6db4c7aebe9074409b8b96182164d6c0bb042e4dfe0a04` (rc3; this branch's previous binding was `8f1b9ba06b4c38abc1920f996f73120d2c27961d84e468bdabd400959251cca7`) to `4de1a055962d8fe58c752e7437fdfe5c25b8871ff67e11c8316d50cbbd9084aa`. Historical review metadata, both pending records and the retired Attendance Formula contract keep their original values and status. The review commit is the merge commit that records this section on that branch. This binding covers this release only and grants no production authority.

## AI-native exceptions and Today release binding (12 November 2026)

On 12 November 2026 MYT the repository owner approved re-binding the provider approvals for the payroll anomaly and net-swing source changed by the exceptions detectors branch (session handoff `ainative-handoff-20261111` §5 item 1). The owner then widened that approval the same day, relayed by the release coordinator: "I approve fully on the rebinding and the AI approval, dont have to wait for my decision". The approval is applied to the release candidate on `claude/ainative-release-20261112`, based on alpha `f7ee5177feb1ca37a11847bf9fe349c3deab0b0d`, which merges:

- `claude/ainative-exc-detectors-20261111` at `7b3170c7c7a753080978ddd56499e4ceee40fe2e`;
- `claude/ainative-exc-page-20261111` at `ea17cbdd1da4641fe0ece5871403a3aec5ece367` (it contains the detectors branch);
- `claude/ainative-today-employee-20261111` at `c35038453b712d3ff1374d713f3d72f4f959dd4f`.

The exact fingerprint is `2b50c1986a7aaa8e21d3c68e4a333c0972ea67674a28e304151e4d296d65a434` over 1,559 files. The previous fingerprint was `5e631303…`, over 1,558 files.

Twelve covered files changed, all from the detectors branch. The exceptions page and Today branches change no covered source.

- `core/payroll-anomaly.ts` and `core/payroll-anomaly-detectors.ts`: anomaly detection and batch resolution of open exceptions.
- `core/loops/net-swing.ts`, `core/loops/salary-payroll.ts` and the new `core/loops/swing-rows.ts`: the net-swing explanation rows. The new file is the one added to the closure.
- `core/pay-difference.ts`: pay difference.
- `messages/{en,ms,ta,th,vi,zh}.json`: translations.

They are in the closure through the payroll hypothesis and anomaly narration roots (`core/payroll-hypothesis.ts` imports `core/payroll-anomaly.ts`). No provider contract, outbound field, approved purpose or transport is added or widened.

The same 28 approvals carry forward to the new fingerprint. Historical review metadata, both pending records and the retired Attendance Formula contract keep their original values and status. This binding covers this release only and grants no production authority.

### Re-binding after rc3 (12 November 2026)

This binding follows the rc3 binding above. It is applied under the same 12 November 2026 owner approval, quoted above. The candidate merged alpha `05c4aa0348700a08de6723e88a67f2cbd43689d4`, which is rc3 as installed on staging. Re-binding on top of rc3's fingerprint `3baa446f…` (1,558 files) gives the exact fingerprint `80f49217133642f005e14d21bf76644de7a06f64a7d721b78bb43db45d2235fe` over 1,559 files. The earlier `2b50c198…` binding is superseded.

The covered files that differ from that alpha are the same twelve detectors-branch files listed above. In `core/payroll-anomaly.ts`, rc3's SQL paging of the cross-run exceptions queue merged cleanly with the detectors branch's batch resolve. Neither change adds data to any provider payload. The same 28 approvals carry forward to the new fingerprint. Both pending records and the retired Attendance Formula contract keep their original values. This binding grants no production authority.

### Re-binding after the first full gate's repair (12 November 2026)

Full gate 43120033983, attempt 1 at `7353338ba`, failed in one no-database unit. `test/agent-capability-inventory.test.ts` found that the exceptions page's new bulk "Mark as expected" action (`app/control-tower/exceptions/actions.ts` `markGroupExpectedAction`) was not classified.

It is now classified `backlog:approve`, the same ceiling as the single-exception resolve `resolveAnomalyAction`. It stays a human action on that screen, and the agent cannot prepare it. `lib/ai/agent-capability-inventory.ts` is the only covered file changed since `80f49217…`. No provider contract, outbound field, approved purpose or transport changes.

Under the same 12 November 2026 owner approval, the same 28 approvals carry forward to the exact fingerprint `def82461e55bc63977b0bbe0be16bec688bb025777019c8c9349777cdbf2ae1c` over 1,559 files. Both pending records and the retired Attendance Formula contract keep their original values. This binding grants no production authority.

### Re-binding after Irwin 69de131e (12 November 2026)

Staging moved before this candidate was installed. The candidate merged alpha `69de131ecec4d132cf456d695f68337edff032e7`, the Irwin board release, which is now installed on staging. Its binding `4de1a055962d8fe58c752e7437fdfe5c25b8871ff67e11c8316d50cbbd9084aa` (1,563 files) reproduces from alpha's own tree. Under the owner's standing 12 November 2026 approval, quoted above, the same 28 approvals carry forward from that binding to the exact fingerprint `06f8b5ca8c882d880f24173e1e300e8936e338f354cf9617e836a7c262f61d05` over 1,564 files. This supersedes `def82461…`.

Thirteen covered files differ from that alpha, and they are this candidate's own changes:

- the twelve detectors-branch files listed above;
- `lib/ai/agent-capability-inventory.ts`, whose `backlog:approve` classification of `markGroupExpectedAction` the coordinator confirmed.

Irwin's changes to `core/payroll.ts` (re-pricing formula-priced one-off rows during payslip generation), `core/payroll-history-revisions.ts`, `core/payroll-individual-txn.ts`, the inventory and the message catalogues merged without conflict. They do not touch the anomaly verdicts, the findings or the Exceptions queue. No provider contract, outbound field, approved purpose or transport is added or widened. Both pending records and the retired Attendance Formula contract keep their original values. This binding grants no production authority.

## Information-correction read lock

On 12 November 2026 MYT the repository owner's pre-approval for staging releases ("Once done, release to staging, coordinate with the other sessions. And I approve fully on the rebinding and the AI approval, dont have to wait for my decision") is applied to `claude/ic-read-lock-20261112`, branched from `origin/alpha` at `69de131ecec4d132cf456d695f68337edff032e7` (the release on staging). The covered source changes from `4de1a055962d8fe58c752e7437fdfe5c25b8871ff67e11c8316d50cbbd9084aa` to the exact fingerprint `b68662143d3204ee71e6fbdb96b8fb7937c12901f9e07997a678e1d408fbc1be` over 1,563 files; the agent source manifest changes from `9a323c538e0291fc354cd2acbace37927b1e63ed765a756687072cef35710276` to `dfc7b45d47e64f6122f4a536d3bbc5c754b2fbe5b9ca044faba92d3347760d44` over 487 files.

The covered changes are lock modes only. `core/workforce-lock-mode.ts` (`joinWorkforceBarrierTx`, the Workforce 'maintain' barrier) now takes the shared Access lock inside a display read (`withAccessDisplayRead`) when its transaction holds none, as `joinAccessConfigurationTx` already does for 'view'; outside a display read it is unchanged. `core/cost-allocation-import.ts` wraps the per-company reference read in `withAccessDisplayRead`. The uncovered `core/information-correction.ts` opens the correction form and its review as such reads, without row locks, while the save keeps its exclusive lock and row locks. The authority checks and their results are unchanged. No provider transform, outbound field, approved purpose or transport changes; apart from the two regenerated manifests and these re-bound approvals, no file under `lib/ai`, `core/teras-wiring`, `core/assistant.ts` or `core/ai-governance.ts` changes. None of these changes adds data to any provider payload.

The same 28 approvals carried forward from `4de1a055962d8fe58c752e7437fdfe5c25b8871ff67e11c8316d50cbbd9084aa` to `b68662143d3204ee71e6fbdb96b8fb7937c12901f9e07997a678e1d408fbc1be` on the fix branch. Rebased onto staging alpha `2a486e58273726729fe4b1a5b3892ad7109b372e` (ai-hr-c2, fingerprint `06f8b5ca8c882d880f24173e1e300e8936e338f354cf9617e836a7c262f61d05`), they carry forward to the exact fingerprint `58325103e2f43020e77d3db1d094ac0799e97f7f5dc1455a55a157b569209f55`, which also covers the Personnel search dropdown fix (no AI source). Historical review metadata, both pending records and the retired Attendance Formula contract keep their original values and status. The review commit is the commit that records this section on that branch. This binding covers this release only and grants no production authority.

## Remaining read-path Access locks

On 12 November 2026 MYT the repository owner's pre-approval for staging releases ("Once done, release to staging, coordinate with the other sessions. And I approve fully on the rebinding and the AI approval, dont have to wait for my decision") is applied to `claude/read-locks-20261112`, branched from `origin/alpha` at `2a2495919c3cf1c4ec66996f246deb7778806329` (the release on staging). The covered source changes from `58325103e2f43020e77d3db1d094ac0799e97f7f5dc1455a55a157b569209f55` to the exact fingerprint `ec60aebe9a35d56623c1e146cbdacbbd5faa66b6784a970af04d2655ce509de9` over 1,564 files; the agent source manifest changes from `930a9919b56339480887afc6a58e75305380dcf96658a984a719f649ad5cb3d2` to `4f50611837023ec1d130b23a3505a6b75b8ad4de6d0190b2354a924e17f0ca5d` over 487 files.

The covered changes are lock modes only (SCALE rule 1). Pure reads that took the tenant's exclusive Access lock now take it shared, with the same authority checks and the same results:

- `core/cost-allocation-import.ts`: the allocation template (`costAllocationWorkbookReferences`) and the import reviews (`previewCostAllocationImport`, `previewCostAllocationUpload`) run inside `withAccessDisplayRead` and join the shared workforce barrier. A review neither bumps the label criteria nor locks rows; the confirm and the employee-import commit keep their exclusive writer locks, repeat the review and refuse a different token.
- `core/employment-cost-allocations.ts`: `prepareCostAllocationsTx` gains a `review` option that runs the same 'maintain' checks and returns the same values and digest without the label-criteria and row locks. Every save still takes them.
- `core/import.ts`: the employee import dry run (`validateEmployeeImport`) reads its allocation sheet as such a review. The commit is unchanged.
- `core/assistant-actions/document-metadata-source.ts` and `document-metadata-review-store.ts`: the Assistant document choices read takes the shared Access lock before the same agent-action guard and administrator check. The prepare, confirm and reconcile commands keep the exclusive lock.
- `core/org.ts` and `core/assistant-actions/module-action-server.ts`: the Org chooser search joins the workforce barrier in the mode it holds instead of always taking the exclusive barrier. The Org section's availability, its choices and a review's labels run inside `withAccessDisplayRead`. The reviewed reporting-line commands are unchanged.

The uncovered `core/information-correction-import.ts` resolves an upload's employees and Direct Superiors in one statement each and reads the rows' organisation warnings in one transaction (SCALE rule 2). The uncovered `core/movement-import.ts` gains a comment on why the movement check stays exclusive. No provider transform, outbound field, approved purpose or transport changes. Apart from the two regenerated manifests and these re-bound approvals, no file under `lib/ai`, `core/teras-wiring`, `core/assistant.ts` or `core/ai-governance.ts` changes. None of these changes adds data to any provider payload.

The same 28 approvals carry forward from `58325103e2f43020e77d3db1d094ac0799e97f7f5dc1455a55a157b569209f55` to `ec60aebe9a35d56623c1e146cbdacbbd5faa66b6784a970af04d2655ce509de9`. Historical review metadata, both pending records and the retired Attendance Formula contract keep their original values and status. The review commit is the commit that records this section on that branch. This binding covers this release only and grants no production authority.

### Re-binding for the native Today endpoints (12 November 2026)

Branch `claude/mobile-today-server-20261112`, cut from staging alpha `2a2495919c3cf1c4ec66996f246deb7778806329` (fingerprint `58325103e2f43020e77d3db1d094ac0799e97f7f5dc1455a55a157b569209f55`, 1,564 files). It adds the native app's Today endpoints (GET `/api/mobile/v2/today`, POST `/api/mobile/v2/today/clock-out` and `/api/mobile/v2/today/undo`). Full gate 43160199776 at `a6d96dadd` failed in one no-database unit: `test/agent-capability-inventory.test.ts` found both POST routes unclassified.

They are now classified `internal:other_client_same_service` in `lib/ai/agent-capability-inventory.ts`, as every other mobile POST is. They are another bearer-token client of owners already classified: `confirmMissedClockOut` (core/loops/clock-out-confirm.ts) and `undoLoopAction` (core/loops/undo.ts), whose web entry points stay `internal:assistant_surface`. The person confirms or undoes their own day. The agent cannot prepare either action. No provider transform, outbound field, approved purpose or transport changes. No model is called by these routes.

On the candidate before alpha moved, under the owner's standing 12 November 2026 approval ("Once done, release to staging, coordinate with the other sessions. And I approve fully on the rebinding and the AI approval, dont have to wait for my decision"), the same 28 approvals carry forward from `58325103…` to the exact fingerprint `bb2b8fd020012cc24ef69b377455707247c856a0fdc6984ea1eb6d3a5e440b0b` over 1,564 files. The agent source manifest becomes `8704f035f58586e158fbdd51e17ce687ba69f4bc6f532def9804a7126e0bdd65` over 487 files. Historical review metadata, both pending records and the retired Attendance Formula contract keep their original values and status. The review commit is the commit that records this section. This binding covers this staging release only and grants no production authority.

Staging then moved to alpha `69e30634e` (remaining read-path Access locks, above), whose binding is `ec60aebe9a35d56623c1e146cbdacbbd5faa66b6784a970af04d2655ce509de9`. The candidate merged that alpha. The only covered file this candidate changes on top of it is `lib/ai/agent-capability-inventory.ts` (the two classifications above). Under the same approval, the same 28 approvals carry forward from `ec60aebe…` to the exact merged fingerprint `0d98715d0edf03d9945b00980eb26af4e57f8bf5f2764b7b3cc5cc9fc05c9839` over 1,564 files. The agent source manifest becomes `747fa7f3aa04bbcf5f71faa840d9f1af7b8fb2b0577c222a11c729bc8adba4f1` over 487 files. This supersedes `bb2b8fd0…`. No provider transform, outbound field, approved purpose or transport changes. Both pending records and the retired Attendance Formula contract keep their original values. This binding covers this staging release only and grants no production authority.

### Re-binding for the combined board candidate (12 November 2026)

Branch `claude/board-combined-20261112`, cut from staging alpha `f84f4c567` (binding `0d98715d0edf03d9945b00980eb26af4e57f8bf5f2764b7b3cc5cc9fc05c9839`, 1,564 files). It merges five board lanes: Rewards direct configuration (60f1fdcd), Rewards reviewer dashboard (4de410ed, 356ae8c1, 81a7b286), Rewards review desk and Review Set-up (37f82412, 70d5e7c5), On/Off Boarding routing and return assignment (259c6162, d1e26f81) and On/Off Boarding email (5a8c382c, 4a60b3ec, 6bdda222).

Fifty covered files change, seven of them new (`lib/email-body/doc.ts`, `lib/email-body/render.ts`, `lib/lifecycle-bulk-assignment.ts`, `lib/lifecycle-v9-recipients.ts`, `lib/lifecycle-v9-return-presets.ts`, `packs/rewards/config-change-model.ts`, `packs/rewards/config-change.ts`). They are Rewards and On/Off Boarding business services, email rendering and delivery, message catalogues and navigation that sit in the transitive import closure. The only covered AI file that changes is `lib/ai/agent-capability-inventory.ts`, which classifies the lanes' new server actions under existing classes (`backlog:approve`, `internal:session_and_presentation`, `handoff:access_and_authentication`). No provider transform, outbound field, approved purpose or transport changes, and no model is called by the new code.

Under the owner's standing 12 November 2026 approval, the same 28 approvals carry forward from `0d98715d…` to the exact fingerprint `864059a44d4e636f6bfa4e0ddeecf901bf12fdff65da2ece211c175caa6260dd` over 1,571 files. The agent source manifest becomes `2b0e9795a9c4dfbaac2831f9f7ddd155aa789617f62c453bbbf0721bff1d5008` over 487 files. Both pending records and the retired Attendance Formula contract keep their original values. Alpha has since moved past `f84f4c567` (binding `178bb617…`); admitting this candidate onto that alpha needs a fresh re-bind. This binding covers this staging candidate only and grants no production authority.

The candidate's inventory check (Actions run 43221493369) then found two classification drifts, fixed in `lib/ai/agent-capability-inventory.ts`: the Rewards desk cell edit `saveRewardCell` takes `backlog:approve` in place of the removed `saveInlineRewardIncrease`, and the read-only workflow dry run `planV9Workflow` is renamed `previewV9WorkflowPlan` and keeps `backlog:automatic`. No provider transform, outbound field, approved purpose or transport changes. Under the same approval, the same 28 approvals carry forward from `864059a4…` to the exact fingerprint `c9019d0abb4273edbf19614efe94e1bc1a4b7a6a99caa3325d6f9ccdf08041ef` over 1,571 files, superseding it. The agent source manifest becomes `a07f7db323e85757b68ef30e0cc3c09d90d0d5c398a1d0dc559d43cf843773bb` over 487 files. Staging candidate only; no production authority.

### Re-binding for the Rewards off-cycle lane base (12 November 2026)

Branch `claude/board-rewards-offcycle-20261112`, cut from the combined board candidate `claude/board-combined-20261112` at `78d560a68` (binding `c9019d0abb4273edbf19614efe94e1bc1a4b7a6a99caa3325d6f9ccdf08041ef`, 1,571 files). It merges Rewards Limit Controls (fc804e8c, `36eb5b459`) and makes the unit review policy form and the AI advisor settings form show the pools, lump-sum settings and advisor thresholds read-only once the reward year has a Limit Controls version (the server keeps the stored values on save).

The covered files that change are Rewards business services and models (`packs/rewards/access-policy.ts`, `advisor.ts`, `advisor-model.ts`, `engine.ts`, `index.ts`, `service.ts`, and the new `limit-controls.ts` and `limit-controls-model.ts`), notifications (`core/notification-registry.ts`, `core/notifications.ts`), `lib/product-context/destinations.ts` and the message catalogues, all in the transitive import closure. The advisor change keeps its existing outbound fields: the thresholds it already used now come from Limit Controls when the year has a version, and its settings save keeps the stored thresholds. The only covered AI file that changes is `lib/ai/agent-capability-inventory.ts`, which classifies the Limit Controls server actions under existing classes (`internal:session_and_presentation`, `backlog:approve`). No provider transform, outbound field, approved purpose or transport changes, and no model computes money.

Under the owner's standing 12 November 2026 approval, the same 28 approvals carry forward from `c9019d0a…` to the exact fingerprint `881a239951f451cce3eefab314ccbccab504e90e63dbeda5c458d2fb73225df1` over 1,573 files. The agent source manifest becomes `f44d1d73361a47397369dab19a991f66611c6468f81540ded4438647780bcf58` over 487 files. Both pending records and the retired Attendance Formula contract keep their original values. This binding covers this lane candidate only and grants no production authority.

### Re-binding for Rewards off-cycle and mid-year recommendations (12 November 2026)

Same branch, board item b945f0cc on top of the binding above (`881a2399…`). The covered files that change are Rewards business services and models (`packs/rewards/offcycle.ts`, `service.ts`, `limit-controls.ts`, `config-change-model.ts`, `dashboard-model.ts`) and the message catalogues; the only covered AI file is `lib/ai/agent-capability-inventory.ts`, which classifies the new server actions under existing classes (`saveDashboardKindAction` and `previewOffcycleYearAction` as `internal:session_and_presentation`, `saveOffcycleYearAction` as `backlog:approve`). Off-cycle balances are computed by the database; no model is called by the new code and no provider transform, outbound field, approved purpose or transport changes.

Under the owner's standing 12 November 2026 approval, the same 28 approvals carry forward from `881a2399…` to the exact fingerprint `13b9b507983ce47f054db855d9827e194e5b098c127fc93ab7d4b1c8c70fa91b` over 1,573 files. The agent source manifest becomes `6034e82b0fe51ff30a0995229f34d8fceb38faf4e07881b242d0c4c89ec4cf58` over 487 files. Both pending records and the retired Attendance Formula contract keep their original values. This binding covers this lane candidate only and grants no production authority.

### Re-binding for the Rewards configuration owner paths (12 November 2026)

Branch `claude/board-rewards-governance-owner-fns-20261112`, board item 60f1fdcd on top of the binding above (`13b9b507…`). The covered files that change are Rewards business services (`packs/rewards/libraries.ts`, `pat-inputs.ts`, `plan-configuration.ts`, `service.ts`, `uploaded-awards.ts`, `access-policy.ts`, `access-policy-model.ts`, `config-change.ts`, `setup-data.ts`, the new `setup-config-query-port.ts`) and the message catalogues. No covered AI file, provider transform, outbound field, approved purpose or transport changes; no model is called by the new code.

Under the owner's standing 12 November 2026 approval, the same 28 approvals carry forward from `13b9b507…` to the exact fingerprint `64473331b6055377e650892ab4b739fccab978f9c8f93235bc6bffb4aecad1a5` over 1,574 files. The agent source manifest becomes `4c71d626866c6096bcdf95b2b70ecd91f0639fb3fbc996b4fb8f329925dcd8f8` over 487 files. Both pending records and the retired Attendance Formula contract keep their original values. This binding covers this lane candidate only and grants no production authority.

## Retiring the old dashboard

On 12 November 2026 MYT the repository owner decided to retire the old dashboard (`/?workspace=dashboard`, the team workbench at `/?workspace=team`, and the old personal Home under a partner's Today). The owner's standing approval for this batch and its follow-ons ("I approve fully on the rebinding and the AI approval, dont have to wait for my decision") is applied to `claude/retire-old-dashboard-20261112`, branched from `origin/alpha` at `69e30634e58f54ccd5a92e266fbc5476a154a25a`. The covered source changes from `ec60aebe9a35d56623c1e146cbdacbbd5faa66b6784a970af04d2655ce509de9` to the exact fingerprint `30fbcf5c437931b5f757381580f021a1a4ea38480978e34d2a8e7a389d4dddfd` over 1,564 files; the agent source manifest changes from `4f50611837023ec1d130b23a3505a6b75b8ad4de6d0190b2354a924e17f0ca5d` to `ebd05624251e6a6fa0f3a696dbb6ed6b24fd4692a001dbf94ec182e976d5a079` over 487 files.

The covered changes are removals only:

- `core/read.ts`: `groupBreakdown`, the per-company headcount read that only the old administrator dashboard called, is deleted. No other read changes.
- `lib/ai/agent-capability-inventory.ts`: the entry for the deleted `app/dashboard-layout-actions.ts` (the old customizer's save and reset of a saved layout, both `internal:session_and_presentation`) is removed. No other classification changes.
- `messages/*.json` (all six locales): the `dashboard` keys only the old dashboard, its customizer and Atelier Home used, `employeeHome.teamWorkbench` and `employeeHome.homeOptions`, and the Dashboard Management Templates and Preview keys are removed; the Dashboard Management title, description and audience hint now describe My Home. The uncovered `messages/ai-centre/*.json` gain one key, `today.workspaceTitle` ("Your workspace").

No provider transform, outbound field, approved purpose or transport changes, and nothing is added to any provider payload. Apart from the two regenerated manifests and these re-bound approvals, no file under `lib/ai`, `core/teras-wiring`, `core/assistant.ts` or `core/ai-governance.ts` changes. The same 28 approvals carry forward from `ec60aebe9a35d56623c1e146cbdacbbd5faa66b6784a970af04d2655ce509de9` to `30fbcf5c437931b5f757381580f021a1a4ea38480978e34d2a8e7a389d4dddfd`. Historical review metadata, both pending records and the retired Attendance Formula contract keep their original values and status. The review commit is the commit that records this section on that branch. This binding covers this change only and grants no production authority.

### Re-binding after porting the dashboard's team cards to Today (12 November 2026)

The repository owner then chose which of the old dashboard's cards move onto Today. Under the same standing approval, quoted above, the covered source changes from `30fbcf5c437931b5f757381580f021a1a4ea38480978e34d2a8e7a389d4dddfd` (1,564 files) to the exact fingerprint `b56e92274d0e9816c9e5b5665549a392caefeabc0f73079a4f5a8a1aa69208bd` over 1,565 files; the agent source manifest changes from `ebd05624251e6a6fa0f3a696dbb6ed6b24fd4692a001dbf94ec182e976d5a079` to `c9e3f85fc7462fc34e906f7c90393c6b16640fe416f3fae579633db64b7b6e0f` over 487 files. This supersedes `30fbcf5c…` on this branch.

The covered changes:

- `packs/attendance/team-today.ts` (new, re-exported by `packs/attendance/service.ts`): `teamAttendanceToday`, Manager Today's count of the viewer's own reports (`app.my_team_report_ids()`) recorded present, late, half-day or absent on one day. It is one bounded, row-secured `GROUP BY` statement and returns four counts.
- `core/read.ts`: `dashboardStats`, `recentHires` and `recentActivity`, which only the retired dashboard called, are deleted. No other read changes.

No message catalogue covered by the manifest changes in this step; the new Manager Today copy is in the uncovered `messages/ai-centre/*.json`. No provider transform, outbound field, approved purpose or transport changes, and nothing is added to any provider payload. Apart from the two regenerated manifests and these re-bound approvals, no file under `lib/ai`, `core/teras-wiring`, `core/assistant.ts` or `core/ai-governance.ts` changes. The same 28 approvals carry forward from `30fbcf5c437931b5f757381580f021a1a4ea38480978e34d2a8e7a389d4dddfd` to `b56e92274d0e9816c9e5b5665549a392caefeabc0f73079a4f5a8a1aa69208bd`. Historical review metadata, both pending records and the retired Attendance Formula contract keep their original values and status. This binding covers this change only and grants no production authority.

### Re-binding after merging alpha f84f4c567 (12 November 2026)

`claude/retire-old-dashboard-20261112` (at `610b09b2415590246e18362bb79800d981b0a241`) merged `origin/alpha` at `f84f4c567`, the native Today endpoints (batch 106), whose binding is `0d98715d0edf03d9945b00980eb26af4e57f8bf5f2764b7b3cc5cc9fc05c9839` (1,565 files). The generated manifests and approvals were taken from alpha's side and regenerated, never hand-merged. Under the owner's standing 12 November 2026 approval, quoted above, the same 28 approvals carry forward from `0d98715d…` to the exact fingerprint `27da0876ce87608ab18f7d4ed9e70a4a940064a1052274ae52e32bb1778f3549` over 1,565 files; the agent source manifest is `fa50c9e9ec7206d01e13a494382510dee985f85b224eb0c60c1509dcad66bbcc` over 487 files. This supersedes `b56e9227…` on this branch.

The covered files that differ from that alpha are this branch's own, described in the two sections above: `core/read.ts` (the retired dashboard's reads deleted), `packs/attendance/team-today.ts` and its re-export in `packs/attendance/service.ts`, `lib/ai/agent-capability-inventory.ts` (the deleted layout actions' entry) and the six `messages/*.json` catalogues. The merge's only code conflict was `components/today/employee/reads.ts`, where alpha moved Employee Today's own-fact readers into `core/employee-today-reads.ts` (not covered); the Notice Board reader now sits there beside them. No provider transform, outbound field, approved purpose or transport changes. Historical review metadata, both pending records and the retired Attendance Formula contract keep their original values and status. This binding grants no production authority.

### Re-binding after merging alpha 0cbe5fecb (12 November 2026)

`claude/retire-old-dashboard-20261112` (at `245b11f232a7b43f700259a546f2f586dae0b224`) merged `origin/alpha` at `0cbe5fecbc94b4c1a10b16f48cd1cbb4aa8abf2b`, the production-fix batch now on staging (migrations 5129 and 5130), whose binding is `178bb6175901f5035e33ab854fdcfa6f4488cfa3aa5d0a2cc89fca873b00271a` and whose agent source manifest is `e58dbc6932ee461bc2be15031c8832443eefa9ebbf39f2393fc1e5f2aaad9a47`. The generated manifests and approvals were taken from alpha's side and regenerated, never hand-merged. Under the owner's standing 12 November 2026 approval, quoted above, the same 28 approvals carry forward from `178bb617…` to the exact fingerprint `b9aa43aa86b0e079613c4507c65d769c44d7a4d9a9ec08dcf0db929a1938e5ee` over 1,570 files; the agent source manifest is `3781bbd889ec584ad66d79b071e49e57d1607e0f9d28b0165abb5dfb6cfc6541` over 490 files. This supersedes `27da0876…` on this branch.

The covered files that differ from that alpha are this branch's own, unchanged since the sections above: `core/read.ts`, `packs/attendance/team-today.ts` and `packs/attendance/service.ts`, `lib/ai/agent-capability-inventory.ts` and the six `messages/*.json` catalogues. Alpha's own changes to the inventory (the formula-builder draft actions) and to the message catalogues merged without conflict and touch no key or entry this branch removed. No provider transform, outbound field, approved purpose or transport changes. Historical review metadata, both pending records and the retired Attendance Formula contract keep their original values and status. This binding grants no production authority.

## Dashboard retirement loose ends

On 12 November 2026 MYT, under the owner's standing approval for this batch and its follow-ons (quoted above), `claude/dashboard-loose-ends-20261112`, branched from `4a50cb962fa9f4834a8bff6c6c5373da25259a39` (alpha = main, binding `b9aa43aa86b0e079613c4507c65d769c44d7a4d9a9ec08dcf0db929a1938e5ee`), removes the code and copy the dashboard retirement left unused. The only covered files that change are the six `messages/*.json` catalogues:

- the `dashboard` namespace keeps only `viewAll` (its last readers are the Tasks page and payroll readiness); the old leave balance card's keys and the never-read `onboardingThisWeek`, `startedLast7Days` and `block_*` keys are removed;
- `nav.dashboardCardConfig` now reads "My Home settings" (and its translations), the page's own heading.

The uncovered `messages/ai-centre/*.json` lose the earlier Today's unused `today.*` keys and `aiCentre.recommendation.show`. No covered code changes. No provider transform, outbound field, approved purpose or transport changes, and nothing is added to any provider payload. The same 28 approvals carry forward from `b9aa43aa86b0e079613c4507c65d769c44d7a4d9a9ec08dcf0db929a1938e5ee` to the exact fingerprint `a9c050a51b556af8933a6601790c6fd364d4595b30d16aa666edc561759158c9` over 1,570 files; the agent source manifest changes from `3781bbd889ec584ad66d79b071e49e57d1607e0f9d28b0165abb5dfb6cfc6541` to `18705eacb2b1003daef183eb622a2fd8b3a07d08f266be3dffe0ff8b2092cf01` over 490 files. Historical review metadata, both pending records and the retired Attendance Formula contract keep their original values and status. This binding grants no production authority.
### Irwin board batch A — Personnel search layer and EPF statutory working (12 November 2026)

Branch `claude/irwin-batch-a-20261112`, cut from staging alpha `0cbe5fecbc94b4c1a10b16f48cd1cbb4aa8abf2b` (binding `178bb6175901f5035e33ab854fdcfa6f4488cfa3aa5d0a2cc89fca873b00271a`), merges `claude/irwin-personnel-search-layer-20261112` (board item aa045103, no covered source) and `claude/irwin-epf-trace-20261112` (board item 69d6ed3c). The covered files that change are `core/payroll.ts`, `core/statutory-explain.ts`, the new `core/statutory-trace.ts` and `core/statutory-trace-explain.ts`, `localization/my/payroll.ts` and the six `messages/*.json` catalogues. They stamp a deterministic statutory trace on each processed payslip, correct the earlier-run EPF additional wage in multi-run months, and render that trace in the Statutory Explanation view and its export. The trace is not copied into any AI explainer or provider payload (the explainer copies explicit fields only). No provider transform, outbound field, approved purpose or transport changes, and no file under `lib/ai` changes apart from the two regenerated manifests and these re-bound approvals.

Under the owner's standing 12 November 2026 approval ("Once done, release to staging, coordinate with the other sessions. And I approve fully on the rebinding and the AI approval, dont have to wait for my decision"), the same 28 approvals carry forward from `178bb617…` to the exact fingerprint `4fb5aec1a3c316b120e53fe9576cb9f5b1524071bc94f107608ec724c120cde2` over 1,571 files. The agent source manifest changes from `e58dbc6932ee461bc2be15031c8832443eefa9ebbf39f2393fc1e5f2aaad9a47` to `eb6a5bc289abdfd5ac69ef10f6224e770c755bf7f6971c21ad2c7a6581001875` over 490 files. Both pending records and the retired Attendance Formula contract keep their original values. The review commit is the commit that records this section. This binding covers this staging release only and grants no production authority.

Staging then moved to alpha `4a50cb962fa9f4834a8bff6c6c5373da25259a39` (dashboard retirement, binding `b9aa43aa86b0e079613c4507c65d769c44d7a4d9a9ec08dcf0db929a1938e5ee`). Batch A merged that alpha; its own covered changes are unchanged from the section above. Under the same standing approval, the same 28 approvals carry forward from `b9aa43aa…` to the exact merged fingerprint `d67141e6fdee4f7c56a73cc79b1dfc290492c91a84e2bc171f74e5ef6bc98a9e`; the agent source manifest, generated after the re-bind, becomes `d8ced59cac03a0ff98e436685c357f69b4bc8818af153844506cae4de71a5b54`. This supersedes `4fb5aec1…` for batch A. No provider transform, outbound field, approved purpose or transport changes. This binding covers this staging release only and grants no production authority.

### Irwin board batch B (rebuilt on batch A) — 12 November 2026

Branch `claude/irwin-batch-b2-20261112`, cut from batch A `f4d5eca8a4d2d53121db30238f07587a1b2d0e58` (staging alpha `4a50cb962` plus batch A, binding `d67141e6fdee4f7c56a73cc79b1dfc290492c91a84e2bc171f74e5ef6bc98a9e`), merges `claude/irwin-schedule-overtime-20261112` (2f803985) and `claude/irwin-attendance-workflow-20261112` (daa76ed4, 96a54ed2, including the security-review fixes in 5144). Its covered changes are those described in the earlier batch B section, plus the 5144 lane fixes (on-behalf role scoping per company, Approve On Behalf paging). No provider transform, outbound field, approved purpose or transport changes, and no file under `lib/ai` changes apart from the two regenerated manifests and these re-bound approvals. No model computes any overtime or pay amount.

Under the owner's standing 12 November 2026 approval ("Once done, release to staging, coordinate with the other sessions. And I approve fully on the rebinding and the AI approval, dont have to wait for my decision"), the same 28 approvals carry forward from `d67141e6fdee4f7c56a73cc79b1dfc290492c91a84e2bc171f74e5ef6bc98a9e` to the exact fingerprint `655e14a8358bf08d04e3a8d34786777d7271e47ecc3f05aea401e3664cc90e71`; the agent source manifest, generated after the re-bind, becomes `ff44a5fc94622d543a2fb7ef3dcf44293df2d3a3b8aa6555282bcd3cf2fc1aa5`. This supersedes the earlier batch B bindings. Both pending records and the retired Attendance Formula contract keep their original values. This binding covers this staging release only and grants no production authority.

Gate repair (12 November 2026). The full gate on `674b87e68` failed integration-conformance checks only. Two covered files change in the repair: `lib/ai/agent-capability-inventory.ts` classifies the new Schedule Group `saveScheduleGroupOvertimeSettingAction` as `backlog:confirm`, exactly like its four sibling Schedule Group saves (no agent capability is registered or widened), and `lib/product-context/destinations.ts` drops the dynamic `/attendance/on-behalf/approve/[employmentId]` row from the generated linkable-page index so it again equals what `classifyPage` derives from static pages. No provider transform, outbound field, approved purpose or transport changes. Under the same standing 12 November 2026 approval quoted above, the same 28 approvals carry forward from `655e14a8358bf08d04e3a8d34786777d7271e47ecc3f05aea401e3664cc90e71` to the exact fingerprint `9a7be035c617f62d5972fe18455d07cd253baee9b3ef6dbe566774fe1f359278` over 1,576 files; the agent source manifest, generated after the re-bind, becomes `12fac56f246ba27b2ce9e6ed1950722eabbf968b824b91987a32f153dcb1e430` over 490 files. Both pending records and the retired Attendance Formula contract keep their original values. This binding covers this staging release only and grants no production authority.

Staging then moved to alpha `987fe3d105176e6ba2451713b2e2b9f3f9f01650` (dashboard loose ends, binding `a9c050a51b556af8933a6601790c6fd364d4595b30d16aa666edc561759158c9`). Batch A merged it; its own covered changes are unchanged. Under the same standing approval, the same 28 approvals carry forward from `a9c050a5…` to the exact merged fingerprint `f7326c19c4b66a04b87aa0a5a7468fbc98c89992db6ee2d2020f42e8dbc30820`; the agent source manifest, generated after the re-bind, becomes `bea8866843a62aefaf3058c3d918596ae6f3e0a3fc1087c7284d96041712e440`. No provider transform, outbound field, approved purpose or transport changes. This binding covers this staging release only and grants no production authority.

Batch B then merged batch A at `3a11d916e46d2950a5e55e94382f558d2fc2c373` (batch A on staging alpha `987fe3d10`, binding `f7326c19…`) so that it descends from batch A's staging release. Its own covered changes are unchanged from the batch B sections above. Under the same standing approval, the same 28 approvals carry forward from `9a7be035c617f62d5972fe18455d07cd253baee9b3ef6dbe566774fe1f359278` to the exact merged fingerprint `075c1f80b0a1560bc4f14fefba0e40f4fdaaf4f3cc6be46da78e48f68d1c563e`; the agent source manifest, generated after the re-bind, becomes `c3588431b611b1b34d566f89d8e4664f93919f2f1a37d9a6cf2d6dbd9b4c2820`. No provider transform, outbound field, approved purpose or transport changes. This binding covers this staging release only and grants no production authority.

#### Outbound data change: Request On Behalf and Approve On Behalf reads (12 November 2026)

On 12 November 2026 MYT the release coordinator asked the repository owner: "Do you approve [the new outbound AI data for the two On Behalf pages: names as locally-restored placeholders (minimum), company/department/position (minimum), request status/kind (full); employment ids, codes and free text never; no submit/decide capability]?" The owner answered "Approve, ship B after". The owner's "Close it properly" decision the same day replaced the definition-of-done gap entries for `/attendance/on-behalf/request` and `/attendance/on-behalf/approve` with semantic reads, so those entries and the +2 ceilings are removed.

Outbound data changes are limited to two new read-only topics of the existing `operations_status` tool, under the existing conversation harness contract `teras_harness_turn_v1` (harness spec v30; no new provider tool, transport or contract):
- `attendance_on_behalf_subjects` (entity `attendance_on_behalf_subject`, page `/attendance/on-behalf/request`): the first page (25) of employees the caller may file an attendance request for, in the page's order.
- `attendance_on_behalf_approvers` (entity `attendance_on_behalf_approver`, page `/attendance/on-behalf/approve`): the first page (25) of designated approvers the caller may decide for, in the page's order.

Each row carries only `name` (type name, `minimum`: always an opaque placeholder restored locally), `company`, `department` and `position` (labels, `minimum`; the entity's audience is the elevated managers-and-administrators offer, so these labels leave as written, as workforce metrics' department names do), plus `more` (`full`) and the standard provenance block. Employment ids, employee codes and free text are never read into the result. Request status and kind, which the approval also allowed, are not sent: the requests themselves sit on the per-approver page, which would need an employment handle. Both reads are offered to managers and administrators (team access) with the Attendance module on; the runner (`core/explainers/attendance-on-behalf.ts`) refuses a caller without the on-behalf permission key (`attendance.request_on_behalf` / `attendance.approve_on_behalf`) not_permitted before reading, then runs the page's own owner `searchAttendanceOnBehalfSubjects` as the caller under tenant row-level security: one bounded set-based statement, limited to companies where the caller holds the key and, within them, companies the caller administers as HR or people beneath them in their own reporting line. Each has its own AI Centre control (`read:attendance_on_behalf_subjects`, `read:attendance_on_behalf_approvers`, migration `5145_ai_attendance_on_behalf_reads`, sha256 `45f46d793d836371aebc7d7e20bcea000edef1a6e517367f8deffd59dd2ec9ff`). No semantic or agent action is added: filing and deciding on behalf stay human-only actions on the pages, and `myRequestCorrection` / `decideCorrectionAction` keep their existing inventory classification.

The covered files that change are `core/explainers/capabilities.ts`, `core/harness/spec.ts`, `core/semantic-model/generate.ts`, `core/semantic-model/topic-tools.ts`, `core/semantic-model/types.ts` and the new `core/explainers/attendance-on-behalf.ts` and `core/semantic-model/entities-attendance-on-behalf.ts`. Under that owner approval, the same 28 approvals carry forward from `075c1f80b0a1560bc4f14fefba0e40f4fdaaf4f3cc6be46da78e48f68d1c563e` to the exact fingerprint `f9ca291ec2de76d89ed35827b9f88472ee84074545247f6efa808d9c31572ac4` over 1,578 files; the agent source manifest, generated after the re-bind, becomes `52da89d48f1aab77f4c55d55b733a235f29e7596793a28084bccf6020905772d` over 491 files. Both pending records and the retired Attendance Formula contract keep their original values. This binding covers this staging release only and grants no production authority.

Gate repair (13 November 2026 MYT). Full gate 43259497347 showed that a manager holding the on-behalf keys was offered `operations_status` with the full declaration: its description and topic list named the administrators' topics (loops, payroll cycle, AI quality, shared leave groups and the rest), although calling them was refused. The offer is now per caller. `core/harness/tools.ts` binds `operations_status` with `topicToolSpecFor` (`core/semantic-model/topic-tools.ts`): a caller permitted every topic gets the full declaration exactly as before; a caller permitted only some gets a description and topic enum listing only those topics, under a neutral one-sentence purpose that names no other area. The two on-behalf capabilities are also offered only while the caller actually holds the matching key (`core/explainers/capabilities.ts` offer hook, one read-only transaction for both keys through `core/attendance-on-behalf.ts` `attendanceOnBehalfPurposesHeld`), so a manager without a key, and every employee, is offered nothing new. This only narrows what the provider sees. The outbound fields and disclosure classes are unchanged from the approved change above, and there is no new contract, transport or purpose. Under that same owner approval, the same 28 approvals carry forward from `f9ca291ec2de76d89ed35827b9f88472ee84074545247f6efa808d9c31572ac4` to the exact fingerprint `c3bf54ae474ee31fa5f4f2fa82c12ef5cbebfbb4e917433511da340cc51fa9c1` over 1,578 files; the agent source manifest, generated after the re-bind, becomes `d9536d0fcd900df1c0276308760f4406b47fa257ba83e7dd7482ec24c3dc443c` over 491 files. This binding covers this staging release only and grants no production authority.

## Sweep net-swing thresholds (13 November 2026)

Branch `claude/sweep-threshold-20261113`, cut from alpha `3a11d916e` (binding `f7326c19c4b66a04b87aa0a5a7468fbc98c89992db6ee2d2020f42e8dbc30820` over 1,572 files, agent source manifest `bea8866843a62aefaf3058c3d918596ae6f3e0a3fc1087c7284d96041712e440` over 490 files), makes the scheduled payroll anomaly sweep judge each company by its own Salary payroll loop net-swing threshold instead of the 15% fallback (owner follow-on, 12 November 2026). The only covered file that changes is `core/payroll-anomaly.ts`: its private `swingSettingTx` also asks the new draft reader `app.sweep_swing_thresholds` (migration 9760), which answers only a session with no login and no agent principal, with the company's threshold and nothing else. The sweep applies no exclusions (the reader does not disclose them). A login keeps its row-secured read; a payroll partner still gets the disclosed 15% default.

The deterministic evaluator is not an AI provider path: nothing is added to any provider payload, and no provider transform, outbound field, approved purpose or transport changes. Under the owner's standing pre-approval to re-bind provider approvals for staging releases, the same 28 approvals carry forward from `f7326c19…` to the exact fingerprint `3f6e290c14537e4c2168b25393987c32476831367797415dcc9a3e66a7a58a87` over 1,572 files; the agent source manifest, generated after the re-bind, becomes `fd5ab05aa66f5b48701e5a7870af9df6ead384d6c3f76c002823373b83fef35b` over 490 files. Historical review metadata, both pending records and the retired Attendance Formula contract keep their original values and status. This binding grants no production authority.

### Manager Today team minimum (13 November 2026)

Branch `claude/team-minimum-20261113`, cut from alpha `3a11d916e` (binding `f7326c19c4b66a04b87aa0a5a7468fbc98c89992db6ee2d2020f42e8dbc30820` over 1,572 files), implements the owner's 12 November 2026 decision (HANDOFF §5 item 4): a nullable per-company "minimum people present" leave setting and a `team_coverage` change in the approver recommendation. The covered files that change are:

- `core/recommenders/leave-decision.ts`: when the applicant's company sets a minimum, `team_coverage` checks each day of the request against the applicant's team (their line manager and that manager's reports) and fails, never blocking, on a day below it; the recommendation carries `teamCoverage` (the minimum and each short day with how many would be present) and its outcome record keeps the minimum and the short days. With no minimum set the check, its owner, its reads and its outcome are unchanged. The verdict stays code and still never recommends rejecting.
- `core/leave-team-minimum.ts` (new, re-exported by `packs/leave/service.ts`): the setting's writer (administrator of the company; authorization, change and audit event in one transaction), the Company rules reader and `leaveTeamPresence`, one set-based count over the request's days.
- `db/schema.ts`: the `company.leave_team_minimum_present` column and its CHECK (draft migration 9770).
- `lib/ai/agent-capability-inventory.ts`: the new `setLeaveTeamMinimumAction` entry (`backlog:confirm`, like its Company rules neighbours).
- the six `messages/*.json` catalogues: the Company rules card's copy (`admin.leaveConfigCompanyRules.teamMinimum`).

The recommendation's own wording is in the uncovered `messages/ai-centre/*.json`. No provider transform, outbound field, approved purpose or transport changes, and nothing is added to any provider payload; the recommendation is not sent to a model. Apart from the two regenerated manifests and these re-bound approvals, no other file under `lib/ai` changes. Under the owner's pre-approval for this task (re-binding the provider approvals after changing `core/recommenders/leave-decision.ts`), the same 28 approvals carry forward from `f7326c19…` to the exact fingerprint `ccdcfd8e4d4af7241d7a0ffeb58a873488fe0154d63b25c2ff981a79c4eed85e` over 1,573 files; the agent source manifest, generated after the re-bind, changes from `bea8866843a62aefaf3058c3d918596ae6f3e0a3fc1087c7284d96041712e440` to `3ff8ebaeff41d785c9a2902050e42f31c6a81149f821c33dc6af1212d6fb7c99` over 490 files. Both pending records and the retired Attendance Formula contract keep their original values and status. This binding covers this change only and grants no production authority.

### Re-binding for the morning summary mandate (13 November 2026)

Branch `claude/mandates-digest-20261113`, cut from alpha `3a11d916e` (binding `f7326c19c4b66a04b87aa0a5a7468fbc98c89992db6ee2d2020f42e8dbc30820`, agent source manifest `bea8866843a62aefaf3058c3d918596ae6f3e0a3fc1087c7284d96041712e440`), wires `grantMandate` so delegated jobs and the daily digest work (owner decision, 11 November 2026). The one covered file that changes is `core/mandates/mandates.ts`: `grantMandate` takes an optional `GrantMandateOptions` that only refuses or narrows. `requireAdministrator` confirms an HR administrator role in the database (`app.principal_snapshot_current()` and `app.is_admin()`) inside the grant's own transaction, and `validForCeiling` sets the validity to the tenant's ceiling read in that transaction. No job type, never-delegable category, refusal reason or run rule changes. The new product path (`core/digest/own-digest.ts`), the sweep runner (`core/digest/run.ts`), Admin Today's panel and the copy (in the uncovered `messages/ai-centre/*.json`) are not covered.

The owner pre-approved re-binding the AI provider approvals for this follow-on. The same 28 approvals carry forward from `f7326c19…` to the exact fingerprint `3e1f617fdb11e7f3e926d1b11f2a17e7e0a9daec97b3ecfe2034f159cb943243` over 1,572 files. The agent source manifest, generated after the re-bind, changes to `0f06552e3a228b5db15cf97a216a439746c84846c4467b3381ae440626ba4ff9` over 490 files. No provider transform, outbound field, approved purpose or transport changes, and nothing is added to any provider payload. Historical review metadata, both pending records and the retired Attendance Formula contract keep their original values and status. This binding covers this change only and grants no production authority.

Later on 13 November 2026, the full gate on `c73b1f84f` asked for the two new Admin Today entry points to be classified (`test/agent-capability-inventory.test.ts`). `lib/ai/agent-capability-inventory.ts` (covered) now lists `app/today-morning-actions.ts` › `startMorningSummaryAction` and `stopMorningSummaryAction` as `handoff:ai_governance`. Starting or stopping the morning summary grants or revokes the person's own mandate to an AI worker. That stays a human-only choice, like every other AI Centre control, so the assistant can never start or stop a mandate on someone's behalf. Under the same pre-approval, the same 28 approvals carry forward from `3e1f617f…` to the exact fingerprint `c4708f605e9b3eed66695749906c3f8536dc7a05545a4890a595a56004a17348` over 1,572 files. The agent source manifest, generated after the re-bind, changes from `0f06552e…` to `75e009fbb449e4732e8621166c108aa5db8406ce536eb8fdbcc5c5859ba38e99` over 490 files. No provider transform, outbound field, approved purpose or transport changes. This binding grants no production authority.

### Probation and passport loop request acts (13 November 2026)

Branch `claude/probation-passport-acts-20261113`, cut from alpha `3a11d916e46d2950a5e55e94382f558d2fc2c373` (binding `f7326c19c4b66a04b87aa0a5a7468fbc98c89992db6ee2d2020f42e8dbc30820`), lets the probation and passport loops act on their own as request-only steps (owner decisions of 11 and 13 November 2026). Covered files changed: `core/loops/autonomy.ts` and `core/loops/autonomy-types.ts` (the two loops reclassified as request-only, Level 2 at most; two new not-applied reasons), `core/employment-review.ts` (the opener exported for the loop, a narrow `cancelLoopOpenedReviewTx` for the loop's undo, and the one-review gate ignoring cancelled reviews), `core/notification-registry.ts` (the passport renewal wording of the existing request and withdrawal notices), `core/agent-registry/workers.ts` and `lib/ai/agent-capability-inventory.ts` (what each loop does at Level 2), `core/explainers/capabilities.ts` (the loops' ceiling reported as the level they may be promoted to) and `core/semantic-model/entities-loops.ts` (the `ceiling` field's description brought in line). The AI Centre catalogues touched are the uncovered `messages/ai-centre/*.json`.

Under the owner's pre-approval for this follow-on (re-bind without asking where no transform, field or purpose changes), the same 28 approvals carry forward from `f7326c19…` to the exact fingerprint `1c2104e6650b6a26098f35d4fae41d52238a01fe4da8e1e06c96bc829be67839` (1,572 files); the agent source manifest, generated after the re-bind, becomes `1032f6888fa2e3ed2e95c5eccc292f426489dbb12f5f80e727fbe3181bcd8b2e` (490 files). No provider transform, outbound field, approved purpose or transport changes, and nothing is added to any provider payload; the semantic-model change is description text of an existing field. This binding covers this staging candidate only and grants no production authority.

### Re-binding for the combined ainative follow-ons (13 November 2026)

The owner asked for the four ainative follow-ons to be released together as one ticket. `claude/ainative-followons-20261113` starts from `claude/sweep-threshold-20261113` at `a7f36e6e7` (the sweep thresholds, migration 5160, plus the operator-release checksum fix) and merges, each with a merge commit, `claude/team-minimum-20261113` at `e2135090f` (migration 5161), `claude/mandates-digest-20261113` at `92dde73c9` (no migration) and `claude/probation-passport-acts-20261113` at `0262cba16` (migration 5162). Each branch's covered changes are exactly those described in its own section above; the only covered edits made at integration are comments, which now name the allocated migrations instead of their drafts (`core/payroll-anomaly.ts` 5160; `db/schema.ts`, `core/leave-team-minimum.ts`, `packs/leave/service.ts` 5161; `core/loops/autonomy.ts` 5162). The generated manifests and approvals were not hand-merged: they were reset to alpha `3a11d916e`'s and regenerated, and each branch's approvals were checked to differ from alpha's only in the digest. Under the owner's standing pre-approval to re-bind provider approvals for staging releases, the same 28 approvals carry forward from alpha's `f7326c19c4b66a04b87aa0a5a7468fbc98c89992db6ee2d2020f42e8dbc30820` (1,572 files) to the exact combined fingerprint `ba9997706e7799f0b3c70f26206df411ba7306895b66a9d0716b303486e3162b` over 1,573 files; the agent source manifest, generated after the re-bind, becomes `b9c60282c6926669215935db6f46cb5e9a00d50871d559638f4a2e3a27bbef78` over 490 files. This supersedes the four branches' individual bindings (`3f6e290c…`, `ccdcfd8e…`, `c4708f60…`, `1c2104e6…`). No provider transform, outbound field, approved purpose or transport changes, and nothing is added to any provider payload. Historical review metadata, both pending records and the retired Attendance Formula contract keep their original values and status. This binding covers this staging release only and grants no production authority.

### Re-binding after merging alpha d27c4a320 into the combined ainative follow-ons (13 November 2026)

`claude/ainative-followons-20261113` (at `732ee5fde`) merged `origin/alpha` at `d27c4a320` (Irwin board batch B, now on staging; migrations 5140–5145 and 5150), whose binding is `c3bf54ae474ee31fa5f4f2fa82c12ef5cbebfbb4e917433511da340cc51fa9c1` and whose agent source manifest is `d9536d0fcd900df1c0276308760f4406b47fa257ba83e7dd7482ec24c3dc443c` (491 files). The generated manifests and approvals were taken from alpha's side and regenerated, never hand-merged; the re-bound approvals differ from alpha's only in the digest. The follow-ons' own covered changes are unchanged from the sections above. The files both sides changed (`core/explainers/capabilities.ts`, `core/notification-registry.ts`, `db/schema.ts`, `lib/ai/agent-capability-inventory.ts`, the six `messages/*.json` catalogues) merged without conflict and touch different entries: alpha's on-behalf topics and attendance escalation notice, the follow-ons' loop ceilings, passport renewal request and team minimum. The follow-ons' migrations 5160–5162 stay above alpha's 5150. Under the owner's standing pre-approval to re-bind provider approvals for staging releases, the same 28 approvals carry forward from `c3bf54ae…` to the exact merged fingerprint `a9cd60d8a080b09e9feaea6387675d8bc196da150538931f068a7f7219126284` over 1,579 files; the agent source manifest, generated after the re-bind, becomes `a490c105461a60963bf8a14225a3612d50ef5e5e7be78c8c6f0c820d9025b447` over 491 files. This supersedes `ba999770…` for the combined branch. No provider transform, outbound field, approved purpose or transport changes beyond alpha's own reviewed on-behalf topics, and nothing is added to any provider payload. Historical review metadata, both pending records and the retired Attendance Formula contract keep their original values and status. This binding covers this staging release only and grants no production authority.

### Re-binding after merging production-fix ticket 173 into the combined ainative follow-ons (13 November 2026)

`claude/ainative-followons-20261113` (at `efd67002c`) merged the exact release candidate `65e23a1e713324a67dc88d0b7cc4c232f02e7142` (`claude/missing-zero-rc-20261113`, production-fix ticket 173: in the Formula Builder a Pay Item the employee has no row of in the run counts as 0; it already contains alpha `d27c4a320`), whose binding is `289f84142dfea08e1e3fa6914eeb55dc8109304cd128dd844bc853d747ea8f7f` and whose agent source manifest is `e2a440fe39595b8ddff8934a97abf40ac7b76f8cb57a2aa3015a32e1e9462190` (491 files). The generated manifests and approvals were taken from the candidate's side and regenerated, never hand-merged; the re-bound approvals differ from the candidate's only in the digest. The only other files both sides changed are the six `messages/*.json` catalogues, which merged without conflict on different keys. The follow-ons' covered changes are unchanged from the sections above, and none of them reads the pay formula runtime: the anomaly evaluator, the net-swing owner and the loops read processed payslip figures only. Under the owner's standing pre-approval to re-bind provider approvals for staging releases, the same 28 approvals carry forward from `289f8414…` to the exact merged fingerprint `5974db2c494b91cf8d18ed93555270e2f93c4d365709685c339f35f43ebc2eab` over 1,579 files; the agent source manifest, generated after the re-bind, becomes `10540040369a85f44bb3b4ea2fc2dc39ff45dd66c8616924f0a25e3e04d92a32` over 491 files. This supersedes `a9cd60d8…` for the combined branch. No provider transform, outbound field, approved purpose or transport changes, and nothing is added to any provider payload. Historical review metadata, both pending records and the retired Attendance Formula contract keep their original values and status. This binding covers this staging release only and grants no production authority.

### Re-binding for board 154511c4, movement history recorded backwards (13 November 2026)

Branch `claude/movement-history-rc-20261113` merges `fc9a2b906` (board 154511c4: history movements recognised from ordinary Create rows, named writer refusals in the Movement import, Correct information warnings and the company-from-join-date correction, the payroll-history-import company check) onto the staging candidate `728203446` (binding `3581d57f281f2d1810d32d5ba500cda10a10128a4ec740d7c7c10f2778b85bbb`). Covered files changed: `core/movement.ts`, `core/movement-import.ts`, `core/information-correction.ts`, `core/org.ts`, `core/payroll-history-revisions.ts`, the new `core/movement-history.ts`, the `lib/` contracts they use, and the six `messages/*.json` catalogues. No provider transform, outbound field, approved purpose or transport changes, and nothing is added to any provider payload.

The owner confirmed the re-bind in this session on 13 November 2026 (answer to the release question: "Yes, re-bind"). The same 28 approvals carry forward from `3581d57f…` to the exact fingerprint `d93c60864e5d6114546d6d45f606ea38122f918c6d58b6a92e5d67ef788c21cf` over 1,580 files; the agent source manifest, regenerated after the re-bind, is `225d5b964f8e121eb3e6cb634c4f23680750931663be62d47b5d4e7937051e31`. Staging only; no production authority.

Later the same day the owner asked for the rest of the board item in the same release: the added-reason workbook tolerance (`044b29e87`), alignment of the dated records with the Group Join Date in Correct information, and New Event's Record history (`core/movement-history-command.ts`). None changes a provider transform, outbound field, approved purpose or transport. Under the same confirmed re-bind, the 28 approvals carry forward from `d93c6086…` to the exact fingerprint `cf78cf1ed070cf3e08c26f87ad8619358496a4a3796b32a285d5587b9e5208ee`; the agent source manifest, regenerated after the re-bind, is `18b97b5a9571a4dfd347830a0195fd811261b80f596f500a723fd4e5feface3b`. Staging only; no production authority.
### Re-binding for the import Error Log candidate, boards c074c6b8 and d3ba1e9f (13 November 2026)

`claude/import-errors-rc-20261113` starts from the shared foundation `04602d3ac` (cut from alpha `728203446`, binding `3581d57f281f2d1810d32d5ba500cda10a10128a4ec740d7c7c10f2778b85bbb`) and merges, each with a merge commit, `claude/import-errors-labels-c074c6b8-20261113` at `2233eac5f` (System Labels import), `claude/import-errors-employee-d3ba1e9f-a-20261113` at `80fed6c4b` (Everything, Profile, Family, Qualifications, Emergency Contacts and Import History) and `claude/import-errors-employee-d3ba1e9f-b-20261113` at `bb9564dea` (Bank and Statutory, Cost Center Allocations, Information-Only Correction). The covered files changed are reached only as dependencies of the import paths: `core/import.ts`, `core/import-sections.ts`, `core/bank-import-worker.ts`, `core/product-context/capability-catalogue.ts` (the new Error Log routes registered), `lib/import-schema.ts` (optional column, code, value and Excel row on an import issue), `lib/employee-import-report.ts`, `lib/import-problem-lines.ts`, `lib/import-problem-common.ts`, `lib/section-import-problems.ts`, `lib/public-error.ts` (two additive helpers), `lib/spreadsheet.ts` (an additive row-number reader), `lib/system-label-assignment.ts` and `lib/system-label-definition.ts` (a detail code and column on existing errors), and the six `messages/*.json` catalogues (new Error Log wording). The personnel import assistant sends column headers only; no import row, issue or value reaches any provider. Under the owner's standing pre-approval to re-bind provider approvals for staging releases, the same 28 approvals carry forward from `3581d57f…` to the exact fingerprint `aba59bec49df4f5d49e837a6f9db0b408669668834cafb0bead1d00e9f97acc9` over 1,582 files; the agent source manifest, generated after the re-bind, becomes `72b9b73652a4249166568a772e52e40bf1992b5eedba88fc84c42dcaf818870d` over 491 files. No provider transform, outbound field, approved purpose or transport changes, and nothing is added to any provider payload. Historical review metadata, both pending records and the retired Attendance Formula contract keep their original values and status. This binding covers this staging release only and grants no production authority.

### Re-binding after merging alpha 611f7b51d and candidate 1ba04ce55 into the import Error Log candidate (13 November 2026)

`claude/import-errors-rc-20261113` (at `76aad6aec`, binding `aba59bec49df4f5d49e837a6f9db0b408669668834cafb0bead1d00e9f97acc9`) merged `1ba04ce55` (`claude/worker-env-rebind-rc-20261113`, the worker env rebind helper on alpha `611f7b51d`, which carries board 154511c4), whose binding is `cf78cf1ed070cf3e08c26f87ad8619358496a4a3796b32a285d5587b9e5208ee` and whose agent source manifest is `18b97b5a9571a4dfd347830a0195fd811261b80f596f500a723fd4e5feface3b`. The generated manifests and approvals were taken from that side and regenerated, never hand-merged; the re-bound approvals differ from it only in the digest. The six `messages/*.json` catalogues merged without conflict on different keys; the import Error Log's covered changes are unchanged from the section above. Under the owner's standing pre-approval to re-bind provider approvals for staging releases, the same 28 approvals carry forward from `cf78cf1e…` to the exact merged fingerprint `5842725afdfe2c61f8874eca7df774f21ed406b06b2d8ffc7577b031c51b43e2` over 1,583 files; the agent source manifest, generated after the re-bind, becomes `1d1ef749efae28f10397c431724ee26f8dab5a06f810ae2808c8863177197d6a` over 491 files. This supersedes `aba59bec…` for this candidate. No provider transform, outbound field, approved purpose or transport changes, and nothing is added to any provider payload. This binding covers this staging release only and grants no production authority.


## Board release integration (12 November 2026)

Branch `claude/board-release-20261112` is the final integration of the 12 November board lanes: the off-cycle lane at `f4bcb5de7` (combined board candidate, Rewards Limit Controls and Off-cycle), merged with the Rewards Role permissions grid (db14e49c, `460308486`), the Limit Controls row switched on (migration 5560), and `origin/alpha` at `987fe3d10` (binding `a9c050a51b556af8933a6601790c6fd364d4595b30d16aa666edc561759158c9` over 1,570 files, agent source manifest `18705eacb2b1003daef183eb622a2fd8b3a07d08f266be3dffe0ff8b2092cf01`). The generated manifests and approvals were taken from alpha's side and regenerated, never hand-merged.

Fifty-six covered files differ from that alpha, nine of them new (`lib/email-body/doc.ts`, `lib/email-body/render.ts`, `lib/lifecycle-bulk-assignment.ts`, `lib/lifecycle-v9-recipients.ts`, `lib/lifecycle-v9-return-presets.ts`, `packs/rewards/config-change-model.ts`, `packs/rewards/config-change.ts`, `packs/rewards/limit-controls-model.ts`, `packs/rewards/limit-controls.ts`). They are the lanes' Rewards and On/Off Boarding business services and models, email rendering and delivery, notifications, permissions, product-context destinations and the six `messages/*.json` catalogues, all described in the lane sections above and all in the transitive import closure. The Role permissions grid adds `packs/rewards/role-permission-grid.ts` (outside the closure) and changes `packs/rewards/access-policy.ts`, `access-policy-model.ts`, `libraries.ts`, `model.ts`, `pat-inputs.ts`, `plan-configuration.ts`, `service.ts` and `setup-data.ts`; switching the Limit Controls row on changes only the `REWARD_LIMIT_CONTROLS_ROW_ENABLED` constant in `access-policy-model.ts`. The only covered AI file that changes is `lib/ai/agent-capability-inventory.ts`, which classifies the lanes' server actions under existing classes (the grid's preview, save and decide actions as `handoff:access_and_authentication`). No provider transform, outbound field, approved purpose or transport changes, nothing is added to any provider payload, and no model computes money.

Under the owner's standing 12 November 2026 approval, the same 28 approvals carry forward from `a9c050a5…` to the exact fingerprint `adb303b582ad8fb798f250c1c4b9eba1049feb0b05a772f41a9974938f914522` over 1,579 files. The agent source manifest becomes `da22a96c0b21a3a97584de9c10680e85bd3d5f4551381ce194719c242bfd610a` over 490 files. Historical review metadata, both pending records and the retired Attendance Formula contract keep their original values and status. This binding covers this staging candidate only and grants no production authority.

The candidate's focused checks then needed one covered change: `packs/rewards/service.ts`, where the review projection's pay-position ratios for Senior plan members now follow the Role permissions level for Senior plan amounts (`load().seniorAmounts`) as well as the role, as the rest of the projection already does. It only hides more figures from a narrowed reader; no provider transform, outbound field, approved purpose or transport changes. Under the same approval, the same 28 approvals carry forward from `adb303b5…` to the exact fingerprint `41389bffb684af5e7ed45b608614ea45405296448f12e9b6ebc7dd20266a4bb2` over 1,579 files, superseding it. The agent source manifest becomes `5eda41d4de59258c86fd2229ec8baee1d37743693e3d68e4bce996db8a7ac800` over 490 files. Staging candidate only; no production authority.

### Re-binding after admitting the Rewards configuration owner paths and merging alpha 3a11d916e (13 November 2026)

`claude/board-release-20261112` (at `bc35359ec`, binding `41389bff…`) then merged `claude/board-rewards-governance-owner-fns-20261112` at `c174bd5da` (board item 60f1fdcd, migration 5580, section above), composed it with the Role permissions grid (migration 5600), and merged `origin/alpha` at `3a11d916e` (batch A, binding `f7326c19c4b66a04b87aa0a5a7468fbc98c89992db6ee2d2020f42e8dbc30820`). The generated manifests and approvals were taken from this side and regenerated, never hand-merged.

The covered files that change are the Rewards business services from the 60f1fdcd lane (`packs/rewards/libraries.ts`, `pat-inputs.ts`, `plan-configuration.ts`, `service.ts`, `uploaded-awards.ts`, `access-policy.ts`, `access-policy-model.ts`, `config-change.ts`, `setup-data.ts` and the new `setup-config-query-port.ts`), with the composition: the configuration pages and the Rewards menu read `app.reward_config_page_allowed`, and the grid catalogue gives Group Rewards, CTRO and HR Admin Full on Salary Structures, Bonus Matrices and PAT Inputs; alpha's batch A files (`core/payroll.ts`, `core/statutory-explain.ts`, `core/statutory-trace.ts`, `core/statutory-trace-explain.ts`, `localization/my/payroll.ts`, as bound by alpha); and the six `messages/*.json` catalogues (key union of both sides). No covered AI file, provider transform, outbound field, approved purpose or transport changes, nothing is added to any provider payload, and no model computes money.

Under the owner's standing 12 November 2026 approval, the same 28 approvals carry forward from `41389bff…` to the exact fingerprint `ac8255ab5eaa1bd85d4decb2d16a47311d1b9e4eee3f9fb3beb3f516e7491811` over 1,582 files, superseding it. The agent source manifest, generated after the re-bind, becomes `ae2d89bbcb6323d2cb131018e1ce697ff171d942d37d5d1991579d33fec66d02` over 490 files. Historical review metadata, both pending records and the retired Attendance Formula contract keep their original values and status. Staging candidate only; this binding grants no production authority.

### Re-binding after merging alpha 65e23a1e7 (13 November 2026)

`claude/board-release-20261112` (at `2227a2747`, binding `ac8255ab…`, agent source manifest `ae2d89bb…` over 490 files) then merged `origin/alpha` at `65e23a1e713324a67dc88d0b7cc4c232f02e7142`: Irwin board batch B (`d27c4a320`, sections above, including the owner-approved outbound On Behalf reads and the per-caller `operations_status` offer) and the missing-Pay-Item release candidate (`567e0c058`). Alpha's own commits record its bindings as `f7326c19…` → `7cbb42af…` → `289f84142dfea08e1e3fa6914eeb55dc8109304cd128dd844bc853d747ea8f7f`, with agent source manifest `e2a440fe39595b8ddff8934a97abf40ac7b76f8cb57a2aa3015a32e1e9462190` over 491 files. The approvals differed between the two sides only in that digest. The generated manifests and approvals were taken from this side and regenerated with `node scripts/ai-provider-data-source-manifest.mjs` and `node scripts/ai-agent-source-manifest.mjs`, never hand-merged.

The covered files that change from this side are alpha's: the attendance on-behalf, overtime-setting, workflow-escalation and final-decision services (`core/attendance-on-behalf.ts`, `core/attendance-on-behalf-permission.ts`, `core/attendance-overtime-setting.ts`, `lib/schedule-overtime-setting.ts`, `core/attendance.ts`, `core/attendance-workflow.ts`, `lib/attendance-workflow*.ts`, `lib/approval-history.ts`, `packs/attendance/*`), the On Behalf AI reads (`core/explainers/attendance-on-behalf.ts`, `core/explainers/capabilities.ts`, `core/harness/spec.ts`, `core/harness/tools.ts`, `core/semantic-model/*`), the Formula Builder missing-Pay-Item rule (`core/pay-formula.ts`, `core/pay-formula-runtime.ts`, `lib/pay-formula-*.ts`), notifications, permissions, `lib/ai/agent-capability-inventory.ts`, `lib/product-context/destinations.ts`, `db/schema.ts` and the six `messages/*.json` catalogues (both sides' keys kept). From alpha's side, the covered files that differ are this branch's Rewards and On/Off Boarding files described in the sections above. No provider transform, outbound field, approved purpose or transport changes beyond those already approved on each side.

Under the owner's standing 12 November 2026 approval, the same 28 approvals carry forward from `ac8255ab…` (this side) and `289f8414…` (alpha) to the exact merged fingerprint `e5be114839dcad1f420974fa471c9921dbf9599eaeb72004509d80775b4a3f2c` over 1,588 files, superseding both. The agent source manifest, generated after the re-bind, becomes `672bc04449e601ffabf7a23feaaf6e473724aebcd0a9a63e588f1d9bba22a57c` over 491 files. Historical review metadata, both pending records and the retired Attendance Formula contract keep their original values and status. Staging candidate only; this binding grants no production authority.

### Re-binding after merging alpha de15677b0 (13 November 2026)

`claude/board-release-20261112` (at `db8b9b887`, binding `e5be1148…`, agent source manifest `672bc044…` over 491 files) then merged `origin/alpha` at `de15677b0c02e97e2d85afe99e65312011de498d`: the combined ainative follow-ons (sweep net-swing thresholds, Manager Today team minimum, the morning summary mandate and the probation and passport loop request acts, migrations 5160–5162; sections above), whose binding is `5974db2c494b91cf8d18ed93555270e2f93c4d365709685c339f35f43ebc2eab` and agent source manifest `10540040369a85f44bb3b4ea2fc2dc39ff45dd66c8616924f0a25e3e04d92a32` over 491 files. The approvals differed between the two sides only in that digest. The generated manifests and approvals were taken from this side and regenerated with the repository scripts, never hand-merged.

The covered files that change from this side are alpha's follow-on files: `core/agent-registry/workers.ts`, `core/employment-review.ts`, `core/explainers/capabilities.ts`, `core/leave-team-minimum.ts` (new), `core/loops/autonomy-types.ts`, `core/loops/autonomy.ts`, `core/mandates/mandates.ts`, `core/notification-registry.ts`, `core/payroll-anomaly.ts`, `core/recommenders/leave-decision.ts`, `core/semantic-model/entities-loops.ts`, `db/schema.ts`, `lib/ai/agent-capability-inventory.ts`, `packs/leave/service.ts` and the six `messages/*.json` catalogues (both sides' keys kept). No provider transform, outbound field, approved purpose or transport changes beyond those already approved on each side.

Under the owner's standing 12 November 2026 approval, the same 28 approvals carry forward from `e5be1148…` (this side) and `5974db2c…` (alpha) to the exact merged fingerprint `b700a6fefb5fa3cee859c26636a4ff9c677651d392f8ab5e52c1a022a972ddcc` over 1,589 files, superseding both. The agent source manifest, generated after the re-bind, becomes `9bb8ddc153be273977c95cfe7ab8b85b81855acc7fd1e30e0d9e2fc694892442` over 491 files. Historical review metadata, both pending records and the retired Attendance Formula contract keep their original values and status. Staging candidate only; this binding grants no production authority.

Focused-check repair (13 November 2026). `test/setup-copilot-destinations.test.ts` showed that the generated linkable-page index in `lib/product-context/destinations.ts` (covered) lacked the board release's two Off-cycle pages, `/rewards/offcycle/new` and `/rewards/offcycle/settings` (audience everyone, module rewards), so it no longer equalled what `classifyPage` derives from the static pages. The two rows are added; the pages keep their own server guards and the index grants nothing. No provider transform, outbound field, approved purpose or transport changes. Under the same standing approval, the same 28 approvals carry forward from `b700a6fe…` to the exact fingerprint `57e5dee843ee67d83b9b754a821eb08edb3bf9343bb9e1a52656c838cb92759b` over 1,589 files; the agent source manifest, generated after the re-bind, becomes `339d84e14953c43f860399b80a78e1ef34feeef4f15cbfb4ec3128aa9c3bfd7f` over 491 files. Staging candidate only; this binding grants no production authority.

Second focused-check repair (13 November 2026). Listing the two Off-cycle pages as linkable made `test/definition-of-done-registry.test.ts` require semantic entries, guide links and corpus turns for them. The coordinator decided instead that `/rewards/offcycle/new` and `/rewards/offcycle/settings` are seat- and scope-based Rewards workflows, like `/rewards/promotions`, `/rewards/rules` and `/rewards/analytics`: both are now in `NATIVE_SCOPE_ONLY_PAGES` in `lib/product-context/destinations.ts` (covered; b945f0cc, seat-scoped off-cycle flows stay in native navigation), and the two rows added to the generated `LINKABLE_PAGES` are removed again, so it equals what `classifyPage` derives (null for native-only pages). The gaps allowlist and the AI corpus are unchanged, and the Assistant offers neither page as a link. No provider transform, outbound field, approved purpose or transport changes. Under the same standing approval, the same 28 approvals carry forward from `57e5dee8…` to the exact fingerprint `508d32513dfb07df71222a02d278a1a62f371b949c80f37b11c9bf0cae57b1e5` over 1,589 files; the agent source manifest, generated after the re-bind, becomes `a8edee18575faf7d893a9b6f1f9f9f7942ef53ae47e0cd71f066b2b55a6605c5` over 491 files. Staging candidate only; this binding grants no production authority.

### Re-binding for the Reviewing Team Rewards review year picker (board 81a7b286, 13 November 2026)

Branch `claude/board-81a7-year-picker`, cut from `claude/board-release-20261112` at `2227a2747` (binding `ac8255ab…`), adds a Review year picker to the Reviewing Team Rewards dashboard. The covered files that change are `packs/rewards/dashboard-model.ts` (the saved presentation choice keeps a bounded whole `year`; the offered years are the viewer's released review years plus the latest year while it is being prepared; an unavailable year falls back to the latest), `packs/rewards/service.ts` (the dashboard projection scopes its bars, company pills and context line to that year and returns the offered years; Waiting on you is unchanged) and the six `messages/*.json` catalogues (one key, `rewardDashboard.reviewYear`). No covered AI file, provider transform, outbound field, approved purpose or transport changes, nothing is added to any provider payload, and no model computes money.

Under the owner's standing 12 November 2026 approval, the same 28 approvals carry forward from `ac8255ab…` to the exact fingerprint `2122e58d572ed95bcb5afb883c082c032e4f1b2fe3638058f093e307c88d4fe4` over 1,582 files, superseding it on this branch. The agent source manifest, generated after the re-bind, becomes `559ab4dde971dad113d61df5073e3fd3f31ef010567c6e7767e67164e73b89f0` over 490 files. Historical review metadata, both pending records and the retired Attendance Formula contract keep their original values and status. Staging candidate only; this binding grants no production authority.

### Re-binding after merging the review year picker into the release (13 November 2026)

`claude/board-release-20261112` (at `036303cf7`, binding `508d3251…`, agent source manifest `a8edee18…` over 491 files) then merged `claude/board-81a7-year-picker` at `39ebc0f33` (section above). The generated manifests and approvals were taken from this side and regenerated with `node scripts/ai-provider-data-source-manifest.mjs` and `node scripts/ai-agent-source-manifest.mjs`, never hand-merged. Under the owner's standing 12 November 2026 approval, the same 28 approvals carry forward from `508d3251…` (this side) and `2122e58d…` (the year-picker branch) to the exact merged fingerprint `b747598247a320103c3b57818126afd1b7d00a6d52c7822ede5d13a8292fe5ec` over 1,589 files, superseding both. The agent source manifest, generated after the re-bind, becomes `321fbc93b421e733270a0c2fb1fde560682af422ade05f0065abde15ad4b8e57` over 491 files. No transform, field or purpose changes; no production authority.

### Re-binding after merging alpha 1ba04ce55 (13 November 2026)

`claude/board-release-20261112` (at `adb2ca9b8`, binding `b7475982…`, agent source manifest `321fbc93…` over 491 files) then merged `origin/alpha` at `1ba04ce55` (releases 7282034468, 611f7b51d and 1ba04ce55, binding `cf78cf1e…`; sections above). The generated manifests and approvals were taken from this side and regenerated with `node scripts/ai-provider-data-source-manifest.mjs` and `node scripts/ai-agent-source-manifest.mjs`, never hand-merged. Under the owner's standing 12 November 2026 approval, the same 28 approvals carry forward from `b7475982…` (this side) and `cf78cf1e…` (alpha) to the exact merged fingerprint `b4bf41c56d531bf7a8b00d6a335e8cd483e6c4dc0d1755c6595f9362003ba4bb`, superseding both. The agent source manifest, generated after the re-bind, becomes `bf2615cddd27e600550f0392e4b5f6e7aa6fb6adc9238250d016b483fffefd27` over 491 files. No transform, field or purpose changes; no production authority.

### Re-binding for the ready-made workflow recipients (board 4a60b3ec, 13 November 2026)

`claude/board-release-20261112` (at `a03b4f8ed`, binding `b4bf41c5…`, agent source manifest `bf2615cd…` over 491 files) applies the reporter's binding answer on the ready-made workflows for board item 4a60b3ec. GBS People Ops is a normal recipient again (offered in To and CC on both step types and in an email template's Default CC, resolved from the GBS People Ops group in Settings, held as missing when that group has no active members or none is chosen); only PBP and Whoever started it stay removed and flagged "Replace recipient" where saved. The HR Ops substitution in the ready-made workflows is undone: "Escalate pending tasks 2 days before" (onboarding) and "Escalate pending tasks 2 days before the last working day" (offboarding) start with an empty To flagged for setup (`recipientSetup`), the latter keeping its GBS People Ops CC. A flagged step may stay live only while unchanged; it is held when it runs, and any change needs a To recipient. Existing saved workflows are not converted, and migration 5460 is unchanged.

The covered files that change are `lib/lifecycle-v9-recipients.ts`, `lib/lifecycle-v9-model.ts`, `lib/lifecycle-v9-validation.ts`, `lib/lifecycle-v9-defaults.ts`, `lib/lifecycle-v9-defaults.json` and the six `messages/*.json` catalogues (one key, `lifecycle.workflowRecipients.setupNeeded`). No covered AI file, provider transform, outbound field, approved purpose or transport changes, nothing is added to any provider payload, and no model computes money.

Under the owner's standing 12 November 2026 approval, the same 28 approvals carry forward from `b4bf41c5…` to the exact fingerprint `9f3ac9f98dab426423a0e87cce940ba2a5940aa43a80d5b6866256103856eb17` over 1,590 files, superseding it. The agent source manifest, generated after the re-bind, becomes `585efcf88b9c6b40139b27fe0529474ec53e37386794fab13bc854783c8bc674` over 491 files. Historical review metadata, both pending records and the retired Attendance Formula contract keep their original values and status. Staging candidate only; this binding grants no production authority.

### Re-binding for the full-gate repairs (13 November 2026)

`claude/board-release-20261112` (at `0e36a3fcb`, binding `9f3ac9f9…`, agent source manifest `585efcf8…` over 491 files) repairs the failures of full gate 43447570857 on that commit. The one covered file that changes is `core/company-refs.ts`: it declares `lc_v9_email_hold.company_id` (the held workflow email projection added by migration 5460) as an `employees` company referrer, so deleting a company that still has held workflow emails refuses in words instead of failing on the foreign key. Migration 5640 adds the ADR-0174 composite `(company_id, tenant_id)` key to the same table. No covered AI file, provider transform, outbound field, approved purpose or transport changes, nothing is added to any provider payload, and no model computes money.

Under the owner's standing 12 November 2026 approval, the same 28 approvals carry forward from `9f3ac9f9…` to the exact fingerprint `5f1dbff5ca02c2606b080c87778e76f5736fadf2cc903b1d280df4aeb5bf89c4` over 1,590 files, superseding it. The agent source manifest, generated after the re-bind, becomes `364b7bffa3505aa81795af8df301c8b893941efa6412dbc0adca30435345b7a6` over 491 files. Historical review metadata, both pending records and the retired Attendance Formula contract keep their original values and status. Staging candidate only; this binding grants no production authority.

### Re-binding after merging alpha 5e4363885 (14 November 2026)

`claude/board-release-20261112` (at `66f8bd96c`, binding `5f1dbff5…`) then merged `origin/alpha` at `5e4363885` (the import Error Log candidate, boards c074c6b8 and d3ba1e9f, binding `5842725a…`; sections above). The generated manifests and approvals were taken from this side and regenerated with `node scripts/ai-provider-data-source-manifest.mjs` and `node scripts/ai-agent-source-manifest.mjs`, never hand-merged. Under the owner's standing 12 November 2026 approval, the same 28 approvals carry forward from `5f1dbff5…` (this side) and `5842725a…` (alpha) to the exact merged fingerprint `01b4a794aa0dacf0feea40e9eb20874c7a1814b72046a0e7abc28e87da52f636`, superseding both. The agent source manifest, generated after the re-bind, becomes `a0b264ab7ecd7ce5aae82b8147b6a20e29935ea1e960152692bca2f008d20ace` over 491 files. No transform, field or purpose changes; no production authority.

Branch `claude/statutory-exemption-epf-stream-20261113` (`433d51db4`, `b860b73d3`, `f2f0c1282`, `b4993cf8d`, gate repair `45a551feb`; merged with main after staging release `032a87704`) changes how the payroll engine routes a PCB-exempt slice and the EPF stream (owner decisions of 13 November 2026: a PCB exemption is income-tax only; the PCB remuneration type no longer selects the EPF stream, only EPF Bonus 2012 does), groups repeated payslip deduction lines, and revises the Pay Item PCB help text in every locale. None changes a provider transform, outbound field, approved purpose or transport. The owner confirmed the re-bind in this session on 13 November 2026 (answer to the release question: "Yes, re-bind"). The 28 approvals carry forward from `01b4a794…` to the exact fingerprint `6f9c2f838bc52c21a06afaf3a341a56731eb54968d9e5c63a55b89533b17203d` over 1,593 files; the agent source manifest, regenerated after the re-bind, is `60f09539be8fd5a238fda3c0f892d4e1bc4a79f10449955fecf14a28f0595e5c`. Staging only; no production authority.

### Re-binding for the Movement import Error Log, board d3ba1e9f stage f (13 November 2026)

Branch `claude/movement-error-log-20261113`, cut from alpha `5e4363885` (binding `5842725afdfe2c61f8874eca7df774f21ed406b06b2d8ffc7577b031c51b43e2`, agent source manifest `1d1ef749efae28f10397c431724ee26f8dab5a06f810ae2808c8863177197d6a`), adds the standard Excel Error Log to the Movement import (check and result screens, and Import History). The only covered files changed are the six `messages/*.json` catalogues (a new `importErrorLogMovement` namespace of correction sentences); they are in the closure through the personnel import label runtime, which matches column headings. The new and changed Movement files (`lib/movement-import-problems.ts`, `core/movement-error-log.ts`, `core/movement-import-history.ts`, the registry and the screen) are outside the covered closure. The personnel import assistant sends column headers only; no import row, issue, correction or value reaches any provider. Under the owner's standing pre-approval to re-bind provider approvals for staging releases, the same 28 approvals carry forward from `5842725a…` to the exact fingerprint `2422fba9795fc358ca72e7218a954788c3ac1403effcd99105dc411bd037e2c7` over 1,583 files; the agent source manifest, generated after the re-bind, becomes `e48e3003b8ab0f15567c3065c320578f14b62745ba19fb8bfdcb574f09940d14` over 491 files. No provider transform, outbound field, approved purpose or transport changes, and nothing is added to any provider payload. This binding covers this staging candidate only and grants no production authority.

### Re-binding after the translation review of the import Error Log candidate (13 November 2026)

`claude/translation-review-20261113`, cut from alpha `5e4363885` (binding `5842725afdfe2c61f8874eca7df774f21ed406b06b2d8ffc7577b031c51b43e2`), corrects translated wording of the import Error Log in `messages/ms.json`, `zh.json`, `ta.json`, `th.json` and `vi.json` (namespaces `importErrorLogEmployee`, `importErrorLogDataBankCostInfo` and `labelsImportWizard.problem`/`fix`). Only translation text changes; English, keys and ICU arguments are unchanged, and no other covered file is edited. Under the owner's standing pre-approval to re-bind provider approvals for staging releases, the same 28 approvals carry forward from `5842725a…` to the exact fingerprint `f1715a8d1146108dcc2918da0b3734f115e804778cc84f8afb0b286f783c8afb` over 1,583 files; the agent source manifest, generated after the re-bind, becomes `747aaa3fabdb7f793c44794c36bed3f8ab77f86a2b929c7cb8f0748cd9d6eb08` over 491 files. No provider transform, outbound field, approved purpose or transport changes, and nothing is added to any provider payload. This binding covers this staging release only and grants no production authority.

### Re-binding for the combined Movement Error Log and translation review candidate (14 November 2026)

`claude/import-errors-rc2-20261114` starts from `claude/movement-error-log-20261113` at `06d0942ed` (binding `2422fba9…`) and merges `claude/translation-review-20261113` at `39a3a91c5` (binding `f1715a8d…`); both were cut from alpha `5e4363885` (binding `5842725afdfe2c61f8874eca7df774f21ed406b06b2d8ffc7577b031c51b43e2`). The generated manifests and approvals were reset to alpha's and regenerated, never hand-merged; the re-bound approvals differ from alpha's only in the digest. Covered changes are exactly those described in the two sections above (the six `messages/*.json` catalogues: new Movement correction wording and the reviewed translations). Under the owner's standing pre-approval to re-bind provider approvals for staging releases, the same 28 approvals carry forward from `5842725a…` to the exact combined fingerprint `6b6753d04279258095e0af006bbe3b2e8ad13a72b801415aa3b45a679f1eeb83` over 1,583 files; the agent source manifest, generated after the re-bind, becomes `5abfbde55d15458ad4231e181848896115df6cd10b649e8e059e11f794f9c3ed` over 491 files. This supersedes the two branches' individual bindings. No provider transform, outbound field, approved purpose or transport changes, and nothing is added to any provider payload. This binding covers this staging release only and grants no production authority.

### Re-binding after merging alpha 032a87704 into the Movement Error Log and translation candidate (14 November 2026)

`claude/import-errors-rc2-20261114` (at `f39a02e94`, binding `6b6753d0…`) merged `origin/alpha` at `032a87704` (binding `01b4a794aa0dacf0feea40e9eb20874c7a1814b72046a0e7abc28e87da52f636`). The six `messages/*.json` catalogues were merged key by key against the common base `5e4363885`; no key was changed on both sides. The generated manifests and approvals were taken from alpha's side and regenerated, never hand-merged; the re-bound approvals differ from alpha's only in the digest. The candidate's own covered changes are unchanged from the section above. Under the owner's standing pre-approval to re-bind provider approvals for staging releases, the same 28 approvals carry forward from `01b4a794…` to the exact merged fingerprint `9f58d3cbcd3657bb8a29b8c8e0460598b73f3bed4838b5fe965af1600954756e` over 1,593 files; the agent source manifest, generated after the re-bind, becomes `2491306a2ec6230a06ad253b866e0d36b7a5d10bad6931bde23e047b18daf504` over 491 files. This supersedes `6b6753d0…` for this candidate. No provider transform, outbound field, approved purpose or transport changes, and nothing is added to any provider payload. This binding covers this staging release only and grants no production authority.

### Re-binding after merging the statutory candidate a1948f0fd into the Movement Error Log and translation candidate (14 November 2026)

`claude/import-errors-rc2-20261114` (at `c1c1ad49d`, binding `9f58d3cb…`) merged `a1948f0fd` (the statutory exemption release candidate on staging `032a87704`, queue batch 121), whose binding is `6f9c2f838bc52c21a06afaf3a341a56731eb54968d9e5c63a55b89533b17203d`. Only the generated AI files and this log conflicted; the generated manifests and approvals were taken from that side and regenerated, never hand-merged; the re-bound approvals differ from it only in the digest. The candidate's own covered changes are unchanged from the sections above. Under the owner's standing pre-approval to re-bind provider approvals for staging releases, the same 28 approvals carry forward from `6f9c2f83…` to the exact merged fingerprint `5b844b1add082a925e99a5b2d4b8edf30abd609866754b68ba3e12279d555c03` over 1,593 files; the agent source manifest, generated after the re-bind, becomes `a26346f6e46a3af83a74e972c1a097a1a6cd3277e4c5c3302acbbfe141a26172` over 491 files. This supersedes `9f58d3cb…` for this candidate. No provider transform, outbound field, approved purpose or transport changes, and nothing is added to any provider payload. This binding covers this staging release only and grants no production authority.

### Re-binding for the import worker's dead-connection detection (14 November 2026)

`claude/worker-dead-connection-20261114`, cut from main `9b4f22c09` (binding `5b844b1a…`), changes `db/client.ts` and adds `db/worker-connection.ts` (both in the covered closure through the database client) at `0a4bbc64f`. A worker-role process (`AIHR_DB_PROCESS_ROLE=worker`) now opens its connections with TCP keepalive, `tcp_user_timeout` and `client_connection_check_interval` startup parameters, so a half-open import-worker session and its advisory locks end within minutes; web connections are unchanged. Connection settings only: no query, row, field or value read for, or sent to, any provider changes. Under the owner's standing pre-approval to re-bind provider approvals for staging releases, the same 28 approvals carry forward from `5b844b1a…` to the exact fingerprint `48272f12e5ad70707ef7934824548254dcb2fc07e0042bbf7bc15010f8b0ce5c` over 1,594 files; the agent source manifest, generated after the re-bind, becomes `853554c2407209a7419bbbd58a3f6683fe228c491df73f877885dd02cbdae5ca` over 491 files. No provider transform, outbound field, approved purpose or transport changes, and nothing is added to any provider payload. This binding covers this staging candidate only and grants no production authority.

Branch `claude/board-trio-rc-20261114` combines three approved board items on main `ac480ba66`: ad6ed930 (leaver transaction date limit, named after-leaving-date refusal, departure-month formula pricing; `906e637da`), 69891da6 (deterministic gate checks; `82b579182`) and bf2e6be9 (exempt one-offs paid on additional runs, only EPF Bonus 2012 selects the EPF bonus stream, seeded BONUS ticked EPF Bonus 2012 plus migration 5660; `a565b489c`). None changes a provider transform, outbound field, approved purpose or transport. Re-bind under the owner's re-bind approval in this session (13 November 2026, "Yes, re-bind") and the standing staging re-bind approval of 12 November 2026. The 28 approvals carry forward from `48272f12…` to the exact fingerprint `1bba577d6488ded76215f39cbab18011bed066defbafb80508aa00511b191d7b` over 1594 files; the agent source manifest, regenerated after the re-bind, is `409418a386ef18cedbf1ef27b37ab69d922f1c76ad17dc5f69e3f616dad75bb9`. Staging only; no production authority.

### Re-binding for the set-wise Bank & Statutory residency read (14 November 2026)

`claude/bank-residency-batch-20261114`, cut from main `634b31cf9` (binding `1bba577d…`), changes `core/import-sections.ts` and `core/bank-statutory-import.ts` (both in the covered closure through the import modules) at `8cad841af`. The Bank & Statutory validation now reads income tax residency for each slice of up to 1,000 subjects in one set-wise borrowed read through the country pack's existing `getTaxSelections`, instead of one read per row; the answers, transaction, session and row security are the same. Database reads only: the residency values stay in the validation preview and nothing new is read for, or sent to, any provider; the personnel import assistant still sends column headers only. Under the owner's standing pre-approval to re-bind provider approvals for staging releases, the same 28 approvals carry forward from `1bba577d…` to the exact fingerprint `c575e841d1806d46fbba5898ab22a4b7c89994a733fa4418daabdcb67ead21cd` over 1,594 files; the agent source manifest, generated after the re-bind, becomes `e8bfaae9c602ba0a298c595639383656fa35d4127c350f88f10e3db77add7c10` over 491 files. No provider transform, outbound field, approved purpose or transport changes, and nothing is added to any provider payload. This binding covers this staging candidate only and grants no production authority.

### Re-binding for the Bank import worker's bounded-memory decoder (14 November 2026)

`claude/bank-import-memory-20261114`, cut from main `634b31cf9` (binding `1bba577d…`), changes `core/bank-import-worker.ts` (the queued tick hashes the stored parts in order and stages rows through the new decoder), adds `lib/bank-import-stream-source.server.ts` (streaming CSV decode and windowed SheetJS read of the Bank & Statutory upload, staged as compact batches; same records, errors and refusals as `decodeBankImportSource`, which is unchanged) and exports `toIsoDate` from `lib/spreadsheet.ts`; all three are in the covered closure. The decoder runs only in the import worker; no row, value, field or heading is read for, or sent to, any provider. Under the owner's standing pre-approval to re-bind provider approvals for staging releases, the same 28 approvals carry forward from `1bba577d…` to the exact fingerprint `d986d6bbd2f8cfd808eed09dda5715fc6bb4c0708ad82569001ef4779c48786e` over 1,594 files; the agent source manifest, generated after the re-bind, becomes `1b34d9381a13fff8e2f3d47fac1d54cdc650171c4cdef587da28adb04f46830d` over 491 files. No provider transform, outbound field, approved purpose or transport changes, and nothing is added to any provider payload. This binding covers this staging candidate only and grants no production authority.

### Re-binding for the combined Bank hardening candidate (14 November 2026)

`claude/bank-hardening-rc-20261114` starts from main/alpha `634b31cf9` (binding `1bba577d6488ded76215f39cbab18011bed066defbafb80508aa00511b191d7b`) and merges, each with a merge commit, `claude/cron-pool-doc-20261114` at `8c9b7fe93` (docs only), `claude/release-resume-rebased-20261114` at `6f4f6af75` (release controller; no covered source), `claude/bank-residency-batch-20261114` at `e9fa585ed` (binding `c575e841…`) and `claude/bank-import-memory-20261114` at `e93222dea` (binding `d986d6bb…`). Each branch's covered changes are exactly those described in its own section above; the two Bank branches touch different covered files (`core/import-sections.ts` and `core/bank-statutory-import.ts`; `core/bank-import-worker.ts`, `lib/spreadsheet.ts` and the new `lib/bank-import-stream-source.server.ts`). The generated manifests and approvals were reset to main's and regenerated, never hand-merged; the re-bound approvals differ from main's only in the digest. Under the owner's standing pre-approval to re-bind provider approvals for staging releases, the same 28 approvals carry forward from `1bba577d…` to the exact combined fingerprint `ec6a3963590ad940067181717643414194776f5b90c8572c9af77faef391f818` over 1,594 files; the agent source manifest, generated after the re-bind, becomes `741c0fa696acd03a5859f357b78d8a0342c3d3960bd801dad26f0c25c31917d1` over 491 files. This supersedes the two Bank branches' individual bindings. No provider transform, outbound field, approved purpose or transport changes, and nothing is added to any provider payload (the changes are database reads and file decoding inside the import worker). This binding covers this staging release only and grants no production authority.

### Re-binding for the 14 November production fixes (14 November 2026)

Branch `claude/prod-fixes-labels-info-transfer-20261114`, cut from main `9b4f22c09` (fixes at `11b897d24`) and merged with the board trio candidate `634b31cf9` (binding `1bba577d…`), fixes three production reports: the System Labels Positions export (500-row per-list cap), the Information-Only Correction row count (formatted blank cells), and a termination dated before the current assignment (plain refusal instead of the database range error). The only covered file changed is `core/org.ts`, which gains date checks and refusal messages in `transferEmployee` and `terminateEmploymentTx`: no query, row, field or value read for, or sent to, any provider changes. Under the owner's standing pre-approval of 12 November 2026 ("Once done, release to staging, coordinate with the other sessions. And I approve fully on the rebinding and the AI approval, dont have to wait for my decision") and the owner's instruction in this session to release these fixes ("Yes go ahead"), the 28 approvals carry forward from `1bba577d…` to the exact fingerprint `5cc993a14c325f4bad72448469bf13ac785c803f44592ec429a5ee2255041202` over 1594 files; the agent source manifest, regenerated after the re-bind, is `14e98a37ac10da9c80946ff5b7cb90669a118a1121cb93a2131f22520365a047` over 491 files. No provider transform, outbound field, approved purpose or transport changes. Staging only; no production authority.

### Re-binding after merging the Bank hardening candidate 8b8c33093 into the production fixes (14 November 2026)

`claude/prod-fixes-labels-info-transfer-20261114` (at `cd7cd15d5`, binding `5cc993a1…`) merged `8b8c33093` (the Bank hardening release candidate on staging, binding `ec6a3963590ad940067181717643414194776f5b90c8572c9af77faef391f818`). Only the generated AI files and this log conflicted; the generated manifests and approvals were taken from that side and regenerated, never hand-merged. The covered change on this side remains `core/org.ts` refusals only. Under the same standing staging pre-approval (12 November 2026) the 28 approvals carry forward from `ec6a3963…` to the exact fingerprint `0b872c45190a204c15b1ca2e9f308f36fdd7fbd33adbd68e7fa025003d537f1b` over 1594 files; the agent source manifest, regenerated after the re-bind, is `90c686b6ec905db23560c3d9ab1cbdf6df7ad0516b56bee6bac10ebc14099c4b` over 491 files. No provider transform, outbound field, approved purpose or transport changes. Staging only; no production authority.

### Re-binding for board 4604dccc, dated information corrections (15 November 2026)

`claude/board-4604dccc-effective-date-20261115`, cut from main/alpha `1299e6724` (binding `0b872c45…`), at `a078502f6`, adds a user-chosen Effective Date to the Information-Only Correction (screen and Excel import), places correction records as dated boundaries in movement ordering, lets the Organisation hire correction pass through them, and binds payroll history imports to the company of the payroll month (migration 5680). The covered files changed are `core/hire-correction.ts`, `core/movement-history.ts`, `core/movement.ts`, `core/payroll-history-import.ts`, `lib/information-correction.ts`, `lib/personnel-history.ts` and the six `messages/*.json` catalogs: employment-record writes, review fields and screen strings only. No query, row, field or value read for, or sent to, any provider changes, and nothing under `lib/ai` changes except the generated files. Under the owner's standing pre-approval of 12 November 2026 ("Once done, release to staging, coordinate with the other sessions. And I approve fully on the rebinding and the AI approval, dont have to wait for my decision") and the owner's instruction in this session (15 November 2026) to deploy this item to staging when green, the 28 approvals carry forward from `0b872c45…` to the exact fingerprint `a097a7ff8806444b5f3ce1eddb270de6b7cff5991a522327a24e1fd83ded6262` over 1594 files; the agent source manifest, regenerated after the re-bind, is `46b8eaa5c1e31006c7a3fd759389089528baa0f189f7c3c59e7b13216f25e480` over 491 files. No provider transform, outbound field, approved purpose or transport changes. Staging only; no production authority.

### Re-binding for the cross-company Direct Superior fix (15 November 2026)

`claude/info-correction-cross-company-superior-20261115`, cut from main/alpha `1c55f9453` (binding `a097a7ff…`), at `51d5934c0`, lets the Information-Only Correction (screen and Excel import) accept a Direct Superior employed by another company the user can view, after a production KKSB import refused 118 rows whose superiors are CHCE employees. The covered files changed are `messages/*.json` (one reworded import-problem message in each of the six catalogs); the import and correction owners change only which visible employment an Employee ID resolves to. No query, row, field or value read for, or sent to, any provider changes. Under the owner's standing pre-approval of 12 November 2026 ("Once done, release to staging, coordinate with the other sessions. And I approve fully on the rebinding and the AI approval, dont have to wait for my decision") and the owner's instruction in this session (15 November 2026, "i approve, directly fix it"), the 28 approvals carry forward from `a097a7ff…` to the exact fingerprint `83cc60b670cf52ffb3ff41c2dd0edb4fa759596380360a445f39847705ed5cda` over 1594 files; the agent source manifest, regenerated after the re-bind, is `899373fc475950165c2ba28bded80294758e8b0f7cb8eaaa955e9759db9deea7` over 491 files. No provider transform, outbound field, approved purpose or transport changes. Staging only; no production authority.

### Re-binding for board 4604dccc revision 2, earlier Group Join Date corrections (15 November 2026)

`claude/fb-4604dccc-dates-r2`, cut from main/alpha `e55138825` (binding `83cc60b6…`), at `285434e08`, lets the
Information-Only Correction calendar follow the entered Group Join Date, aligns the dated records on a Group Join Date
Correction and its Roll Back, orders a Group Join Date Correction first in the Movement import, and names the Group Join
Date in movement refusals. The changed files (core/movement.ts, core/movement-import.ts, core/movement-history.ts,
core/hire-correction.ts, core/information-correction.ts, lib/movement-import-issues.ts) are in the provider-data scope
only through the import graph. No provider transform, outbound field, purpose or transport changed. The 28 approvals
were carried forward to `5260028f…` and the agent manifest regenerated (`1226e711…`), under the owner's
standing pre-approval for staging re-binds (12 November 2026). Staging only.

### Re-binding for boards 4604dccc revision 3 and 511aa74a, combined (16 November 2026)

`claude/board-4604dccc-511aa74a-combined`, cut from main/alpha `94d2f5bbe` (binding `5260028f…`), merges
`claude/fb-4604dccc-r3` (payroll history no longer blocks Information-Only Correction, Movement corrections or join-date
movements; migration 5690) and `claude/fb-511aa74a-rehired` (the Rehired movement; migration 5695). The changed files
are in the provider-data scope only through the import graph. No provider transform, outbound field, purpose or
transport changed. The 28 approvals were carried forward to `c62cade8…` and the agent manifest regenerated
(`d3afe9c7…`), under the owner's standing pre-approval for staging re-binds (12 November 2026). Staging only.

### Re-binding for the earlier Group Join Date over closed payroll fix (16 November 2026)

`claude/gjd-earlier-closed-salary`, cut from main/alpha `8244cfa81` (binding `c62cade8…`), keeps a salary record a
closed payroll was paid under when the Group Join Date moves (staging DB-V-06E997; owner, 16 November 2026: "Completed
payroll stays unchanged and no historical recalculation will run"). Changed covered files: `core/movement-history.ts`,
`core/information-correction.ts`, `lib/information-correction.ts` and the six `messages/*.json` catalogues, in the
provider-data scope only through the import graph. No provider transform, outbound field, purpose or transport changed.
The 28 approvals were carried forward to `1aad1797…` and the agent manifest regenerated (`306e3222…`), under the owner's
standing pre-approval for staging re-binds (12 November 2026). Staging only.

### Re-binding for the Transaction View retained-document cap (16 November 2026)

`claude/txn-view-retained-cap-20261116`, cut from main/alpha `9d32dfab1` (binding `1aad1797…`), caps the retained
information-correction documents that Transaction View's History landing read loads, at the same row limit as its
live payslips, instead of refusing above 5,000 (production 15–16 November 2026: "This page could not be displayed").
Changed covered files: `core/information-correction-history.ts` and `core/payroll-view.ts`, in the provider-data scope
only through the import graph. No provider transform, outbound field, purpose or transport changed. The 28 approvals
were carried forward to `ad0ee451…` and the agent manifest regenerated (`644d2c37…`), under the owner's standing
pre-approval for staging re-binds (12 November 2026). Staging only.

### Re-binding for board fd8156d4, Payroll Process listing, cycle names and run search (16 November 2026)

`claude/fb-fd8156d4-payroll-process`, merged with main/alpha `22ba7e3a5` (binding `ad0ee451…`), opens Payroll Process
on the latest created period, sorts runs by period then company, shows configured Payroll Cycle names and adds an
employee search to a run's View page (owner approved the plan on the board, 16 November 2026). Changed covered files:
`core/payroll.ts` and the six `messages/*.json` catalogues, in the provider-data scope only through the import graph.
No provider transform, outbound field, purpose or transport changed. The 28 approvals were carried forward to
`c1baf4ee…` and the agent manifest regenerated (`bf8328ea…`), under the owner's standing pre-approval for staging
re-binds (12 November 2026). Staging only.

### Re-binding for board 4604dccc revision 4, the latest saved correction controls (16 November 2026)

`claude/fb-4604dccc-r4-latest-correction`, merged with `ee02bba4d` (board fd8156d4 on main 22ba7e3a5, binding
`c1baf4ee…`), makes the latest saved Information-Only Correction control each field from its Effective Date, in the
TypeScript readers and, through migration 5696, the SQL company and report readers (owner approved the plan on the board,
16 November 2026). Changed covered files include `core/information-correction-history.ts`,
`core/information-correction.ts`, `core/movement-history.ts`, `core/movement.ts`, `core/hire-correction.ts`,
`lib/information-correction.ts` and the six `messages/*.json` catalogues, in the provider-data scope only through the
import graph. No provider transform, outbound field, purpose or transport changed. The 28 approvals were carried forward
to `d18c9c64…` and the agent manifest regenerated, under the owner's standing pre-approval for staging re-binds
(12 November 2026). Staging only.

### Re-binding for the combined batch: 4604dccc revision 4 plus the Payroll Reconciliation fixes (16 November 2026)

The owner approved combining board 4604dccc revision 4 and the Payroll Reconciliation fixes
(`claude/payroll-comparison-employee-scope-20261116`: one employee's comparison reads only that employee; the refused
page links back to Reconciliation) into one gate and one staging install (16 November 2026). Added covered files:
`core/payroll-view.ts` and `core/report-payroll-comparison.ts`, in the provider-data scope only through the import graph.
No provider transform, outbound field, purpose or transport changed. The 28 approvals were carried forward from
`d18c9c64…` to `da60fba1…` and the agent manifest regenerated, under the owner's standing pre-approval for staging
re-binds (12 November 2026). Staging only.
### Re-binding for the Information-Only Correction Effective-Date-only message (16 November 2026)

`claude/info-correction-review-messages`, cut from main/alpha `ee02bba4d` (binding `c1baf4ee…`), adds a screen message
when only the Effective Date differs (staging feedback, EMP-0004). Changed covered files: the six `messages/*.json`
catalogues, in the provider-data scope only through the import graph. No provider transform, outbound field, purpose or
transport changed. The 28 approvals were carried forward to `3656aa94…` and the agent manifest regenerated (`90c997db…`),
under the owner's standing pre-approval for staging re-binds (12 November 2026). Staging only.

### Re-binding after merging main 5160eb4e4 into the combined 4604dccc revision 4 + Reconciliation batch (16 November 2026)

Main advanced to `5160eb4e4` (the Effective-Date-only message, on staging). Merging it into the owner-approved combined
batch changed no covered source beyond both sides' own reviewed changes. No provider transform, outbound field, purpose
or transport changed. The 28 approvals were carried forward from `da60fba1…` to `c88b5a04…` and the agent manifest
regenerated, under the owner's standing pre-approval for staging re-binds (12 November 2026). Staging only.

### Re-binding for board 237c31e6, Attendance approval progress (16 November 2026)

`claude/fb-237c31e6-approval-progress-20261116`, cut from main/alpha `03b06f0de` (binding `c88b5a04…`), shows every
approval level with its status and approver Employee ID on the Attendance request screens. Changed covered files
include `core/attendance-workflow.ts`, `core/attendance.ts`, `core/attendance-application-history.ts`,
`core/attendance-application-review.ts`, `core/mobile-attendance.ts`, `lib/attendance-progress.ts` and the six
`messages/*.json` catalogues, in the provider-data scope only through the import graph. No provider transform, outbound
field, purpose or transport changed. The 28 approvals were carried forward to `b9a6f0af…` and the agent manifest
regenerated (`61d2d520…`), under the owner's standing pre-approval for staging re-binds (12 November 2026). Staging only.

### Re-binding for board 87bd9656: Schedule Group Overtime Setting None rounding and Overtime Backdate Control (16 November 2026)

`claude/fb-87bd9656-ot-backdate-20261116`, cut from main/alpha `03b06f0de` (binding `c88b5a04…`), adds None to Overtime
Rounding Method and the optional `overtime.backdateLimitDays` policy key, enforced in the one attendance submission
owner. Changed covered files: `core/attendance.ts`, `core/attendance-group-policy.ts`, `lib/attendance-group-policy.ts`,
`lib/schedule-overtime-setting.ts` and the six `messages/*.json` catalogues; added covered file:
`lib/overtime-backdate.ts` (a pure date rule and refusal type). All are in the provider-data scope only through the
import graph. No provider transform, outbound field, purpose or transport changed. The 28 approvals were carried forward
from `c88b5a04…` to `1b3f89b3…` and the agent manifest regenerated (`0efc1d52…`), under the owner's standing pre-approval
for staging re-binds (12 November 2026). Staging only.

### Re-binding for the combined Irwin release: 237c31e6, aac17dd0, 87bd9656 and 7f5cc653 (16 November 2026)

The owner approved releasing boards 237c31e6 (Attendance approval progress), aac17dd0 (typed Amount on Calculated by
Formula Pay Items), 87bd9656 (Overtime Setting None rounding and Backdate Control) and 7f5cc653 (EPF Part A bonus
note) as one gate and one staging install (16 November 2026), on `claude/release-combined-irwin-20261116` from
main/alpha `03b06f0de`. Added covered files beyond the notes above: `core/payroll-individual-txn.ts`,
`packs/payroll/individual-calculation.ts`, `localization/my/payroll.ts` and `core/statutory-trace-explain.ts`, in the
provider-data scope only through the import graph. No provider transform, outbound field, purpose or transport changed.
The per-branch bindings above were superseded: the 28 approvals were carried forward from `b9a6f0af…` to `f446073c…`
(1,595 files) and the agent manifest regenerated (`02c0c88c…`), under the owner's standing pre-approval for staging
re-binds (12 November 2026). Staging only.

### Re-binding for the Probation Confirmation reshape onto shared HR automation (16 November 2026)

`claude/probation-confirmation-aihr-b81c70`, merged with main/alpha `9d32dfab1` (binding `1aad1797…`), at its final merge, adds
the shared HR Automation builders and runner, Personnel postings, document signing review routing and the Probation
settings, queue, routing and outcome changes (ADR `docs/adr/2026-11-15-probation-shared-automation.md`, migrations
5740–5759). The changed files reach the provider-data scope only through the import graph (message catalogues,
company referrers, the approvals and Today task sources); no file under lib/ai, core/ai*, core/assistant*,
core/teras* or core/loops changed. No provider transform, outbound field, purpose or transport changed. The 28 approvals
were carried forward to `2811064b…` and the agent manifest regenerated (`e11a6cf7…`), under the owner's standing
pre-approval for staging re-binds (12 November 2026). This binding grants no production authority.

### Re-binding for the Probation handoff gaps and saved-form import (16 November 2026)

`claude/probation-confirmation-aihr-b81c70` at binding `2811064b…` merges lane J (`claude/probation-lane-import-20261116`,
importing saved v22.9.26 HTML evaluation forms in Probation intake; migration 5762) and lane I
(`claude/probation-lane-gaps-20261116`, the default outcome path creating a Personnel posting, letter queues by step
kind, PBP low-result and Other tasks, workflow history, routed recipients and tracker steps; migrations 5760–5761).
Changed covered files are `core/probation*.ts`, `lib/probation-intake-html.ts` and the six `messages/*.json` catalogues,
in the provider-data scope only through the import graph; no file under lib/ai, core/ai*, core/assistant*, core/teras*
or core/loops changed. No provider transform, outbound field, purpose or transport changed. The 28 approvals were
carried forward to `a6ebe974…` and the agent manifest regenerated (`db714b6f…`), under the owner's standing
pre-approval for staging re-binds (12 November 2026). This binding grants no production authority.

### Re-binding for the Probation access model, routed holders and prototype UI, merged with main (16 November 2026)

`claude/probation-confirmation-aihr-b81c70` merges lane K (`claude/probation-lane-access-20261116`: Probation access
roles, scoped dated members and the Direct Superiors rule, migration 5763; the case's PBP and Head of Department from the
shared routings, migration 5764), lane L (`claude/probation-lane-ui-20261116`: the case view, Configuration sub-menu,
readable times, task labels and letter signers, migration 5765) and main/alpha `5160eb4e4` (binding `3656aa94…`).
Changed covered files are Probation core, navigation and the six `messages/*.json` catalogues, in the provider-data scope
only through the import graph; no file under lib/ai, core/ai*, core/assistant*, core/teras* or core/loops changed apart
from these manifests. No provider transform, outbound field, purpose or transport changed. The 28 approvals were carried
forward to `235863e0…` and the agent manifest regenerated (`0c3dfb15…`), under the owner's standing pre-approval for
staging re-binds (12 November 2026). This binding grants no production authority.

### Re-binding for the Probation screens matched to the prototype, merged with main (16 November 2026)

`claude/probation-confirmation-aihr-b81c70` merges lanes M1–M3 (`claude/probation-lane-m1-tracker-20261116`,
`claude/probation-lane-m2-case-20261116`, `claude/probation-lane-m3-config-20261116`: the tracker, Personnel postings,
case page and part forms, Probation configuration and HR Automation screens restyled to the approved prototype; one
optional "show closed cases" filter on the tracker read; no migration) and main/alpha `03b06f0de` (binding `c88b5a04…`).
Changed covered files are Probation core, pages and the six `messages/*.json` catalogues, in the provider-data scope only
through the import graph; no file under lib/ai, core/ai*, core/assistant*, core/teras* or core/loops changed apart from
these manifests. No provider transform, outbound field, purpose or transport changed. The 28 approvals were carried
forward to `06b5c60f…` and the agent manifest regenerated (`21404a12…`), under the owner's standing pre-approval for
staging re-binds (12 November 2026). This binding grants no production authority.

### Re-binding for the Probation release-gate inventory repairs (16 November 2026)

`claude/probation-confirmation-aihr-b81c70` at binding `06b5c60f…` repairs what release gate 43850661612 (attempt 1,
failed) found: `lib/ai/agent-capability-inventory.ts` classifies the 25 new Probation and HR Automation server actions and
routes (backlog or handoff only; no action is registered for the agent and no tier is raised), `core/personnel-posting.ts`
reaches leave through `packs/leave/service`, `core/company-refs.ts` declares four new company referrers, and migration
5766 adds their read-only in-use check. No provider transform, outbound field, purpose or transport changed. The 28
approvals were carried forward to `e4fcddfb…` and the agent manifest regenerated (`943a1bee…`), under the owner's
standing pre-approval for staging re-binds (12 November 2026). This binding grants no production authority.

### Re-binding the combined Irwin release onto the Probation Confirmation staging release (16 November 2026)

The combined Irwin release (237c31e6, aac17dd0, 87bd9656, 7f5cc653) was rebuilt as
`claude/release-combined-irwin-20261116-r2` on top of the Probation Confirmation release `267574da5` (installed on
staging, binding `e4fcddfb…`), because staging moved past the original base `03b06f0de`. Merging changed no covered
source beyond both sides' own reviewed changes. No provider transform, outbound field, purpose or transport changed. The
28 approvals were carried forward from `e4fcddfb…` to `800269d5…` (1,624 files) and the agent manifest regenerated
(`97bd0705…`, 493 files), under the owner's standing pre-approval for staging re-binds (12 November 2026). Staging only.


### Architecture and performance remediation: staging-only approval (16 November 2026)

The repository owner explicitly answered "Approve staging-only rebinding" in the architecture/performance
remediation chat on 16 November 2026. The release coordinator carries forward the same 28 continuing approvals
for this performance batch, based on main/alpha `59f06b08db014e01cd553a827c62ccf864d33f78`.
The approval question identified the initial `b8d54c6b…` fingerprint. During qualification the preview retained
its native administrator predicate explicitly (previously enforced by the label-epoch write's RLS policy), so
the repaired batch's final provider fingerprint is
`ecd371dec4b42af57c5d415fafe480d5b2b681a02320b49523edcadf4ed92c58` over 1,623 files.
The owner subsequently answered "Approve final staging rebinding" for this exact fingerprint and the seven
legacy module-list wrappers, after qualification identified their separate principal-lock interval.
The standing 12 November staging rebinding approval recorded above also applies. The agent manifest is
`b812933fc0c4ce8b7cddf6522d21f58de1721b66eb2e501408c6b559fb828ee7` over 494 files.

The intermediate `1123ea58…` source was superseded when tracing the actual module list wrappers showed
that the principal proof also needed enforced read-only carriers. This completes the same locking repair.

Covered application changes are `core/assistant-actions/module-action-review-store.ts` (read-only carriers for
the seven qualified legacy metadata lists), `core/import-history.ts` (distinct preview lock), `core/cost-allocation-import.ts`
(shared Access plus preserved native administrator admission; unchanged exclusive compensation and complete
stale-review checks), and `core/payroll.ts` (same effective-history header and exact SQL joined count).
Migration 5767 changes only the assistant metadata index's Access advisory lock to shared, preserving its
principal, current-person binding, history windows, ordering, packet and command owners.
No provider transform, outbound field, approved purpose, transport, tool registration or action tier changes.
Only the 28 active fingerprint literals change. Original review metadata, pending and historical approvals,
and existing evaluation/promotion identities remain unchanged. This authorizes no production deployment.
Hosted verification, production watermark admission and staging release/acceptance are separate requirements.


### Performance and Irwin integration — prepared, release held (16 November 2026)

Owner direction: merge Irwin f0443eaf27d3584f55b6a2e7d48558bd553d4149, move the unapplied assistant metadata
migration to 5771 (idx 5171 / when 1793330005471), let Claude release first, and stop before release pending
owner approval. The two prior source bindings above remain historical approvals for their separate trees.
The integration retains Irwin's literal approval registry unchanged; it does not carry any record forward
to the newly generated merged fingerprint. Provider egress therefore remains closed for this unapproved
merged source. Generated manifests describe the actual merged bytes; they do not grant approval.
No staging installation, main/alpha advancement or production package publication is authorized by this merge.

Proposed merged provider fingerprint (not approved):
`a39b180ee690c1f05e3a1ebe0c7236d616347baf80fd83f7e7d8d46e394d3cbc` over1624 files.
The current derived agent fingerprint is `3de54444b147cff0a8472c256656e66146a88c5b5a862dc79a190af6f9dc961f`
over494 files, with Irwin's prior approval literals retained. Any future approved rebinding must regenerate
that derived agent manifest again. The owner's latest instruction is to stop before release and await approval.


### Owner-approved merged performance source (17 November 2026)

The owner explicitly instructed: "Approve the merged-source AI rebinding for 893daeda6. Run the full release gate, then deploy to staging after Claude’s release is complete and all checks pass. Verify the locking and query improvements."
The release coordinator carries forward the same 28 active approvals from `800269d5…` to
`a39b180ee690c1f05e3a1ebe0c7236d616347baf80fd83f7e7d8d46e394d3cbc` (1,624 covered files),
for application source `893daeda66793265d606a6cf7f49591129ce176d`. Original review metadata, historical
and pending approvals and evaluated/promoted agent identities are preserved. Provider payloads, purposes
and transports are unchanged by this rebinding. The derived agent manifest is regenerated after updating
the literal registry. This supersedes the preceding release hold for this exact source and authorizes
conditional staging installation only; it grants no production deployment or package publication authority.

### Re-binding for breadcrumb task ancestry (16 November 2026)

The breadcrumb repair branch is based on main/alpha `59f06b08d`. The only changed covered source is
`packs/payroll/index.ts`: navigation ownership metadata now associates payroll settings, loans and history imports
with their existing task rows. No service, provider transform, outbound field, purpose, transport or permission
changes. Under the owner's standing staging re-bind pre-approval of 12 November 2026, the existing approved
records carry forward to `3ac2fd19076f1bd8c7bc3565fb1cc2a583d2f3fc0b42d4c216f9a258a47cfe3c` over 1,623 files.
Their statuses, reviewers, purposes and original approval evidence remain unchanged. The provider manifest and
agent manifest were regenerated; the agent fingerprint is `4d753fc768766c58d9dbd245b7dd332023c79cbc8b23bb73853c73e1991ec084`
over 493 files. This binding grants no production authority.

### Re-binding Irwin f0443eaf2 with breadcrumb task ancestry (16 November 2026)

The owner explicitly requested exact Irwin commit `f0443eaf27d3584f55b6a2e7d48558bd553d4149` be merged before
the breadcrumb gate. Its reviewed payroll/attendance changes and migration 5770 are preserved unchanged. The breadcrumb
side changes covered source only in `packs/payroll/index.ts` (navigation ownership metadata). Generated conflicts were
resolved from Irwin's approval records and both histories, then regenerated over the actual combined source. Under the
standing staging re-bind pre-approval of 12 November 2026, the same 29 already-approved records carry forward to
`f4b83a1fa86cf3a53f111b8be69e10f29e0e629f9fa4f50c8ea0209987034494` over 1,624 files. Statuses, purposes, reviewers and original approval evidence
remain unchanged. The agent manifest is `1da03e300d47181a3a1a803e3f35d4b2159be8989b56f77fa01ed8ce81b68e52` over 493 files.
No provider transform, outbound field, purpose or transport was added by the breadcrumb repair. This binding grants
no production authority. The owner separately requires approval before this candidate is released.


### Current staging baseline integration approved (17 November 2026)

After Claude's Irwin release and the breadcrumb release both completed, staging and aligned main/alpha
identified `bcba1f3e8faaf75c760599750ec9b4dc1d5a0f73`, build `Ch5zYMucPS30OBYzbIX5L`.
The coordinator preserved that accepted baseline through normal merge `e141d379e`. This changes the
covered-source identity beyond the prior exact `893daeda6` approval. The owner explicitly answered
"Approve current-baseline staging rebinding" for the new provider fingerprint
`0b60766ac33a0418d98b24ff7da5aaab08d17c927ced7d9c7853b929bc35930b` (1,624 files).
The same 28 active approvals carry forward; original review metadata, historical and pending records
and evaluated/promoted agent identities are unchanged. Provider payloads, purposes and transports do
not change. The derived agent manifest is regenerated after the literal update. The existing direction
to run the full gate and deploy only to staging after all checks pass remains in effect. No production
installation or package publication is authorized.

## Resignation shared Configuration source binding — 17 November 2026

The resignation coordinator reviewed the deterministic implementation against current upstream
`bcba1f3e8faaf75c760599750ec9b4dc1d5a0f73`, including the reviewed scoped handoff repair
`570c92601` and the post-gate convention corrections. Independent reviews confirmed the added
closure is Lifecycle state/letter/posting composition and private SMTP delivery, not a new model
payload. Framework-only configuration imports in the Lifecycle and Contracts facades are deferred until called; their original guards and authorization remain unchanged. The capability inventory leaves resignation decisions, signatures, uploads that resume
the journey, and mixed employment postings on the human handoff surface. The native posting
destination is excluded from coarse Assistant navigation. No executable AI tool, provider
contract, prompt, disclosure schema or transport was added or broadened.

Under the owner's recorded standing authority for same-purpose technical staging rebindings
(above), the coordinator carried the 29 already-approved upstream records from `f4b83a1fa86cf3a53f111b8be69e10f29e0e629f9fa4f50c8ea0209987034494` to
`20ae90946fae14a242be006f6396bfac4a92017562c8c3412191c57110a89eb1` (1640 source files).
Original human reviewers, evidence references, approval timestamps and statuses are preserved;
pending contracts remain pending. The agent manifest is regenerated after this binding.
This preparation grants no new data disclosure or release authority. The owner's explicit
release hold still applies: no main/alpha integration or installation.

### Final shared Configuration navigation binding — 17 November 2026

The approved single Configuration area replaces the older HR Automation working label, removes duplicate
builder menu aliases and moves the existing gated Onboarding & offboarding settings entry. Existing URLs,
engines, catalogue identities and native permissions remain unchanged; Contract template approvers without
configuration authority retain their compatible review route. Independent source review found no new
provider payload, purpose, tool, disclosure or execution authority. Under the same recorded standing
staging rebind authority, the 29 previously approved records carry their existing metadata and statuses to
`a5a4a2b7f3b74bc6c9e2f41d16b9320138db533719a7ccbde302cf096991d91d` (1640 source files).
Pending records remain pending. The agent manifest is regenerated last. Release remains held pending
explicit owner approval; this source binding does not authorize main/alpha integration or installation.

### Released baseline and final Resignation staging preparation — 17 November 2026

The coordinator integrated released `9bdfb45969c4bff81a9b9830b52403a95e82bdc6` into the owned
Resignation branch, preserving both histories and applied migration 5771. The four unapplied Resignation
drafts are allocated as 5783–5786 without changing their SQL bytes. The native-gated shared menu fixes
a legacy duplicate settings advertisement; the exact owner-selected top-level name is HR Automation.
No provider payload, purpose, disclosure schema, model tool or transport is added by these navigation
changes or by preserving the already-approved released performance changes. Under the recorded
same-purpose staging rebind authority, all 29 previously approved records bind to
`381c78103e5b80817998a70ac111bfb8b34a332a49cee4592f13dc042884acd8` (1640 source files).
The literal records match the released baseline after normalizing only digest strings: original human
metadata and pending records are preserved. The derived agent manifest is regenerated last.

The owner's direct COORDINATOR request now authorizes staging after complete verification and guarded
queue admission; the earlier release hold is superseded for staging only. No production installation
or package publication is authorized. This binding itself is not a release witness or an installation.

### Resignation strict document release correction — 17 November 2026

The actual production walkthrough identified double-braced document defaults that the native
single-braced document merger could not resolve. Independent source review of da66ff4da,
6d80a1a83 and 7957dffd0 found no material issue in the corrected defaults and strict server
release validation before signature persistence or workflow effects. Email syntax, required-field
guards, frozen released values and native authorization remain unchanged. No AI payload,
purpose, transport, tool or disclosure authority is added. Under the owner's recorded explicit
same-purpose technical rebinding approval, the 29 already-approved records bind to
`e5837992670b1e294b6d41bae623ec1d912e717a45e9b57250bb57b5e1972939`
(1640 source files). Only sourceDigest changes; human metadata and pending statuses are preserved.
The agent manifest is regenerated last. Hosted regression and actual PDF download verification
remain required; this source binding is neither a test pass nor release authorization.

### Handoff completeness corrections: development checkpoint — 17 November 2026

The renewed handoff and engineering review correct deterministic Lifecycle ownership, native letter teams,
current-Person privacy, local document fields, workflow conditions, configured case classification, and
case communication previews and actor-only test intent. Native SQL retains exact principal, tenant/company,
transaction and argument admission; the existing private sender owns transport. The new presentation read
is internal, and message editing/testing remain human handoffs. There is no new model tool, provider
payload, disclosure purpose or transport. Read and React reviews retain their findings and source closures;
hosted and actual rendered verification remain outstanding. This checkpoint does not claim the later
linked-case date synchronization or final accepted Movement integration is complete.

Under the recorded owner approval for same-purpose technical bindings, only the 29 already-approved
records' sourceDigest changes from
`e5837992670b1e294b6d41bae623ec1d912e717a45e9b57250bb57b5e1972939` to
`19b66c2622f1bc2aca20958057e73cfaaa29871181601a49103520f4cc987098` (1644 source files).
Human reviewer identities, dates, evidence and pending statuses are unchanged. The derived agent manifest
is regenerated last. This is development source preparation, not a release witness or installation.

### Handoff correction recovery source binding — 17 November 2026

The correction batch now includes named same-transaction synchronization of admitted last-working-day
changes through the canonical Offboarding store and date calculator. Native purpose proofs preserve
identity, company, reverse-link, CAS, history and immutable fields, with no new financial read grant.
Private communication metadata is filtered before exposure, and narrow compiler/SQL parsing fixes
preserve the reviewed authorization. These are deterministic human operations; no provider payload,
disclosure purpose, model tool or transport is broadened. Original failed development evidence is retained.

Under the existing explicit owner approval for same-purpose technical binding, the same 29 approved
records carry only sourceDigest from
`19b66c2622f1bc2aca20958057e73cfaaa29871181601a49103520f4cc987098` to
`edd791f7f899755cc18f273331127108b0fa7c0fb9e73de53990de1c847c0aab` (1644 source files).
Human metadata and pending statuses remain unchanged. The agent manifest is regenerated last.
Hosted recovery, the actual 56-state renderer, accepted Movement integration and the release gate
remain required. This source record grants no release witness, production or package publication.

### Failed-area recovery admission binding — 17 November 2026

The completed development recovery exposed a required-upload SQL alias collision and a managed
clearance hook reading a row-secured journey without its narrow custody proof. The repairs preserve
required uploads, verified native reverse links, tenant/company and actor admission; clearance now
rolls back if its expected proposal cannot be created. No permission, provider payload, model tool,
disclosure purpose or email transport is broadened. Fixture corrections use real Person mappings
and reachable synthetic recipient identities while retaining reserved-field and native receipt attacks.

Under the recorded explicit owner approval for same-purpose technical bindings, only the same 29
approved records' sourceDigest changes from
`edd791f7f899755cc18f273331127108b0fa7c0fb9e73de53990de1c847c0aab` to
`1003ab45531e061b5217c8227b2f09e311bdce603428a26e9f8b2f315c697fc1` (1644 source files).
Human metadata and pending statuses remain unchanged; the agent manifest is regenerated last.
Original failures remain recorded. Hosted failed/affected recovery, rendered UI/PDF verification,
accepted Movement integration and authenticated final release evidence remain required. This is
source preparation and grants no release or production/package publication authority.

### Literal UI development checkpoint — 17 November 2026

This checkpoint adds labelled per-case inline editing through the existing Contract field atom and pure
converters, atomic Review edits and an authoritative final-sign action label. Native signing remains the
adjudicator. Offboarding waiting names use a separate human presentation loader; the shared posting
DTO and model tool payloads remain unchanged. Frozen-currency formatting performs no financial
calculation. Native waiting eligibility is still an open source-review item and is not a release claim.

Under the recorded explicit owner approval for same-purpose technical binding, only the same 29
approved sourceDigest values change from
`1003ab45531e061b5217c8227b2f09e311bdce603428a26e9f8b2f315c697fc1` to
`e4e9247c94224549b19a5d278f8932af8b83972c795545a1fa80bdfa40902b73` (1644 source files).
Human metadata and pending records are unchanged. The agent manifest is regenerated last. This is
a frozen development checkpoint for independent affected UI checks; native eligibility, compiler,
actual57-state UI/PDF verification, accepted upstream integration and authenticated release checks
remain outstanding. No provider disclosure purpose, model tool or transport authority is broadened.

### Native waiting eligibility source closure — 17 November 2026

The human-only waiting-member reader now derives current Workforce eligibility set-wise from canonical
role, scope, capability, override and effective-group sources. Tests pin the effective Access owner
bodies/attributes and compare real admitted principals; this reader grants no authority and native
approval remains the adjudicator. Unpublished employment sources yield no candidate names even if
the current reader owns a temporary import context. Private model-facing posting DTOs stay unchanged.

This repair changes only unapplied native SQL and test sources. The provider source digest remains
`e4e9247c94224549b19a5d278f8932af8b83972c795545a1fa80bdfa40902b73`; approved record metadata,
pending records, purposes and transport remain untouched. The derived agent manifest is checked or
regenerated last. Source review closure is not hosted PASS, actual UI/PDF verification or release
authority. Exact accepted upstream integration and migration reallocation remain required after
Recruitment’s accepted ledger.

### Tenant publication recovery checkpoint — 17 November 2026

The completed native owner-body check caught a later canonical5071 publication rule: waiting
eligibility must read the tenant-effective capability catalogue. The derived human-only reader now
reuses that inlined owner once per tenant, with actual-principal before/after publication regression
coverage and current effective owner pins. No grant, provider payload, model tool or transport changes.
Renderer admission test fixtures now describe the expanded12-actor/57-capture/six-mobile contract;
validator, production-build, role, private-letter and actual-PDF guards stay unchanged. Test-compiler
adapter corrections retain runtime message membership and actual localized accessible-name checks.

These changes affect unapplied native SQL and tests only. The provider digest remains
`e4e9247c94224549b19a5d278f8932af8b83972c795545a1fa80bdfa40902b73`; no approved record or
pending status is changed. The agent manifest is checked/regenerated last. Original985 failed
evidence and its unaffected passing scopes remain bound to that source. This checkpoint still
requires hosted recovery, actual UI/PDF completion, accepted upstream integration and the final
authenticated release process. It grants no staging admission or production/package authority.

### Rendered routing-context correction — 17 November 2026

The first current built screens exposed stale one-person wording for Offboarding team letter steps
and an unused HR-signature fallback selector beside an explicit routing. Off-Letter-only context
copy now describes the initial assignee rule and nonlocking eligible membership; the edited
version’s routing hides its unused fallback control without mutating the legacy value. Other
modules keep their existing labels and behavior. No engine, proposal, permission or provider
payload change. A browser-only geometry collector separately corrects native top-layer clipping
measurement, retaining thresholds and five real-browser qualification cases distinct from app captures.

Under the existing explicit same-purpose binding approval, only the same29 approved sourceDigest
values change from `e4e9247c94224549b19a5d278f8932af8b83972c795545a1fa80bdfa40902b73` to
`f82fab1a3377ebe48b0cc958e0e5ee174d6697e83ae18a563a74de547ffa1d9f` (1644 source files).
Human metadata and pending statuses stay unchanged; the derived agent manifest is regenerated last.
Current4a21 whole compiler and production build passed, but only six actual views were captured
before the corrected measurement failure. No PDF or complete visual PASS is claimed. Hosted
affected checks, all57 actual states, final visual review, accepted upstream integration, migration
reallocation and authenticated release verification remain required.

### Shared routing help clarification — 17 November 2026

Actual rendered Routing rules help still described every signing step as yielding one person.
Offboarding letters retain an initial assignee while every frozen eligible member can act.
The six locale values now explain this exception and preserve other modules’ single-holder
and To/CC recipient semantics. No signing engine, authority, provider payload or transport changed.

Under the existing explicit same-purpose binding approval, only the same 29 approved
sourceDigest values change from `f82fab1a3377ebe48b0cc958e0e5ee174d6697e83ae18a563a74de547ffa1d9f`
to `cc818adf0cb26e2702f6707fe9c267f09e37130edd4dd65070dba969e57389aa` (1644 files).
Human metadata and pending statuses remain unchanged; the derived agent manifest is regenerated last.
Controller-only locator corrections preserve exact selected values, saved routing read-back,
approver names/counts, privacy checks and all 57 required captures. Prior source-specific compiler
and selected-test evidence is retained; the actual renderer still requires completion. No complete
visual, PDF, staging or release PASS is claimed.


### Comprehensive Movement staging source binding (17 November 2026)

The repository owner explicitly approved **“I approve all the AI binding and migration ordering”**
in the four-session release coordination chat on 17 November 2026 MYT, then directed
**“Movement should be the first one to release.”** This authorizes the scoped source-binding
carry-forward and safe migration ordering for these coordinated staging releases. It does not waive
verification, authorize new outbound behavior, publish packages or install production.

Reviewed pre-binding Movement source `eb841ac8f8da0e988e984e10046380d8cb5962cb` integrates the
current main/alpha baseline `9bdfb45969c4bff81a9b9830b52403a95e82bdc6`. Its native changes cover
complete Movement information, dated payment routing, original-hire correction and compensating
replay, salary recording choices, bounded open-payroll invalidation and company-period history import.
Migration 5779 reconciles incompatible allocations through their existing owner without weakening
the allocation/company constraint or changing issued payroll figures. The existing Agent action DTO
continues to expose the same payment-method field through the dated native reader. Provider policies,
serializers, approved outbound fields, purposes and transports are unchanged.

The same 28 active approvals carry forward from
`0b60766ac33a0418d98b24ff7da5aaab08d17c927ced7d9c7853b929bc35930b` to the exact provider
fingerprint `5f0f352a8020b336f5d7a7eb02e9a211c732fc0568cc4d6bcc3a8d08c222d83b` over 1635 files.
Reversing only those 28 digest substitutions reproduces the previous approval registry byte-for-byte.
Both pending records, the retired Attendance Formula binding, historical reviewer/evidence metadata,
and existing evaluation/promotion identities are retained. The derived agent manifest is regenerated
after those substitutions: `2dde4317cde38383935b881c16479f7224edcbd588c09a5d444325b801e44883` over 494 files.

This is source-binding evidence only. Original failed gate 43938744762 remains failed; its missing
unit/browser coverage, the allocation-owner repair, whole types, canonical build, migration rehearsal,
rendered acceptance and authenticated staging admission still require their actual verification.


### Comprehensive Movement verification-repair binding (17 November 2026)

Under the same explicit repository-owner approval above for all coordinated AI binding and migration
ordering, the release coordinator carries forward the existing 28 active approvals over pre-binding
repair source `bac5169fc6b03fd7398051791bf2c365e3ff0668`. The changes bind controlled Personnel presentation, record-only
salary amendment history, shared-lock display reads and the planner-visible projection of the existing
dated payment-method owner. The native Agent DTO, provider purposes, outbound fields, serializers,
policies and transports remain unchanged. No additional approval, promotion or outbound action is granted.

The exact provider digest is `d4b66dced0bf4db26f3276e6b48e5c7fbf744e7d0d68038ae3653ae8727bf740` over 1635 files. Reversing
only the 28 matching previous-digest substitutions reproduces the prior registry byte-for-byte. Pending
and retired records and all historical approval/evaluation metadata remain unchanged. The regenerated
agent digest is `4f5309ff8e2af1132dd31565c44306ea5936aca0b1ca468522099c78d70cd956` over 494 files.

Original full gate43943737895 and unchanged-source scale reproduction43951241825 retain their failed
identities. Development runs43952343985,43952356442,43953766240 and43953835964 retain their own source
and check coverage. This binding supplies no passing gate or staging acceptance; all final verification,
authenticated admission and rendered staging checks remain required.


The final control-type repair at `dd432052b5e939c7c908d33179394d5ce6a7bb68` retains explicit required names for ordinary
workflow controls while controlled draft inputs stay unnamed. Under the same owner approval, only the
28 active source digests carry forward to `fefbfc37e8bb11ba89f8bdff321d9793864cb618569aafd8199bebd4a6ed917a` (1635 files), with
agent digest `87d6c5b769b9a1b70aac583fdefc0af6a2db912aad06fdaa97688defa3f90c2c` (494 files). Reverse digest substitution remains
byte-identical. This changes presentation typing, not provider behavior, approved fields or permission.


### Movement import guidance and visibility inventory binding (17 November 2026)

Completed full gate43959096902 on `35086d6c5f19e290968449fb043dc534eed9d347` retains its failed identity: two no-database checks found missing new-field inventory rows and localized import guidance; build, whole compiler, migrations, all database chunks and all three browser engines passed. The repair supplies the written ESS disposition and six-language guidance for the existing audited Hired-information and dated payment-method owners. It changes no provider purposes, outbound fields, serializers, transport, permissions or migration SQL.

Under the same explicit owner approval for coordinated AI binding above, only the 28 active matching source digests carry forward to `19e53ef85cfd48ce9812d47aa98173e6085760b949373faadc6ca343b34bf7c6` (1635 files). Reversing those substitutions reproduces the previous approval registry byte-for-byte; pending, retired and historical metadata are unchanged. The regenerated agent digest is `2aedf5532dae0f0dacd640da518a10263aa91d43b7221f901336bd483daaff22` (494 files). This binding grants no gate result or staging acceptance.

The affected-check run43966198442 on `18284f32d1f32fa8d89786de49f68d07c6a60789` passed48/49 checks; the remaining exact inventory assertion exposed missing source-evidence references on the two new descriptors. Adding those references under the same owner-approved binding carries only the 28 active matching digest literals to `6985d77b4bb489f7cc63babd8f38bb8a9e1b3311fb1359d8fa0669ffba9d4d1b` (1635 files), with reverse byte identity preserved. The resulting agent digest is `b8f9d13b18fbae1edfb9bc6ec82be338dddc14841b73138c1185517bbf1d8a36` (494 files). This is provenance metadata, without a new provider behavior, outbound field, access grant or migration. Original failed checks retain their identities.
### Re-binding the Recruitment group 2 staging candidate (17 November 2026)

Branch `claude/rea-web-app-reconstruction-2c12ee` (Recruitment slices 1–25, migrations 5850–5877) merged the staging
baseline `9bdfb45968` (main/alpha/staging). Under the owner's standing staging re-bind pre-approval of 12 November 2026
("I approve fully on the rebinding and the AI approval, dont have to wait for my decision"), the same 28 already-approved
records carry forward from `0b60766ac33a0418d98b24ff7da5aaab08d17c927ced7d9c7853b929bc35930b` to
`ec4ca199a676cc1cb5fe0a5f2bb79efc7ad396522e8fee1c01caf7eabb36c85c` over 1,683 files, then, after classifying
Recruitment's 144 entry points in `lib/ai/agent-capability-inventory.ts` (none registered with the agent; access grants, candidate
erasure and the AI match summary are handoffs), to `5daef1d248124ec70149a4d112991d080ea8b6b2cd1fac67f1dbe306227c9e6b`, and, after the referral-reward payroll
write moved to the payroll pack facade (no behaviour change), to `ad8739ca279c4b84ae841c7c055e598c1039d66e3eaaa0df54f67f78fdb6d3bf`, and, after the gate 43944232997 repairs (migration 5861 restores its custom setting itself;
the linkable-page list; test pins), to `9baacc220681feecc17c6282df5c09970702454caaa6b7a8881798180aa6ea80`. Statuses, purposes, reviewers and
original approval evidence are unchanged; no existing contract gains a provider transform, outbound field, purpose or transport.

The 59 additional covered files come from Recruitment slice 24's new contract `recruitment_match_summary_v1` (outbound field
`authored_candidate_profile`). That contract is a NEW purpose: it has no approval record and stays pending, so the gateway refuses
it; this re-binding does not approve it (owner decision D-069/D-071: legal review first). The agent manifest is
`200ce12a3991d4f0c221f6d782e5bc76110725f94285c547fd7dbeac2b7eaca7` over 496 files, regenerated after the literal update.
This binding grants no production authority.

### Re-binding Recruitment after the Movement staging release (17 November 2026)

The Recruitment branch merged `origin/main` `2a4132204` (Movement accepted on staging at `65ab4e868`). Under the owner's
standing staging re-bind pre-approval of 12 November 2026, only the same 28 already-approved digest literals carry forward from
Movement's `6985d77b4bb489f7cc63babd8f38bb8a9e1b3311fb1359d8fa0669ffba9d4d1b` to
`a092a7cb98254676eee275f1687618f858d06d778e0a836d28844a60281acc39` over 1,694 files; reversing them reproduces main's
registry byte-for-byte. No contract gains a provider transform, outbound field, purpose or transport.
`recruitment_match_summary_v1` stays pending and unapproved (D-069/D-071). Agent manifest
`103074e0809a534418f710f018221416559b000e9c962d6523e991ace764d182` over 496 files. No gate result, staging acceptance or
production authority is granted by this binding.


### Resignation accepted-baseline composition — 17 November 2026

The Resignation coordinator composed the frozen resignation source `9d8a9a760` with
accepted Movement and Recruitment source `fc092e1adbe5f8f1cbfe730a17d1317f08625a7c`
through the separately recorded migration reservation `154be7f299`. Navigation, scoped
task totals, company-history guards and independent mail delivery retain both native owners.
The fixed deployment verifier step runs after migrations and before activation; it does
not rotate keys, grant app access or add a provider path. The Review evidence controller
now bounds its transport observations without weakening native receipt assertions.

Under the recorded owner approval for these coordinated same-purpose staging bindings,
only the same 29 approved sourceDigest literals carry forward to
`b87b678e58667959a981ff67c85b7a37134b6959a87881cd68ebee7bc9349c22` over 1714 covered files.
A static comparison of all 31 records confirms identical contract IDs, statuses, reviewers,
evidence references and original review timestamps across both parents. Pending records
stay pending, including the unapproved Recruitment matching purpose. No provider transform,
outbound field, purpose or transport is authorized by this technical rebinding.
The derived agent manifest is regenerated last: 496 files,
`dd44723fe7ca47e5edad35b50947b984753e055199ea16977ed15f0b74d53c5e`.

The owner authorized staging after successful verification and coordinator admission.
The newer queue direction puts the staging-investigation hotfix first, Resignation after
its accepted handback, Audit last and Contract on hold. This composition has no staging
lease or installation result. Source-specific earlier compiler, selected-check and partial
rendered/PDF evidence remain historical evidence; composed-candidate checks and complete
rendered acceptance are still required. No production deployment or package publication
is authorized.

### Movement correction-history hotfix binding (17 November 2026)

The repository owner explicitly approved carrying forward the 28 existing AI source approvals
to `e7f9a66a837dd19dfa996048309c8df1e04b4a428243be9f0a5db99582a1d648` in the staging investigation chat on 17 November 2026
("Approve source rebinding"). The release coordinator carries forward only the same 28 active
digest literals from `a092a7cb98254676eee275f1687618f858d06d778e0a836d28844a60281acc39` over 1694 covered files.
Pre-binding repair source is `357ce78c8089056793fb06067e0e5615016658d3`. The covered changes attach original-hire
corrections to their recorded hire, preserve later deliberate field boundaries and read company
history from the canonical dated assignments. No provider contract, purpose, outbound field,
serializer or transport changes. Reversing the 28 substitutions reproduces the prior approval
registry byte-for-byte; pending, retired, reviewer and historical evidence metadata are retained.
The derived agent manifest is regenerated after binding. This grants no passing verification,
staging acceptance or production authority.

### Approved-board combined development binding — 17 November 2026

The repository owner explicitly authorized this five-item candidate and necessary verification
repairs in the current board-work chat: "Approve staging-only rebinding and verification repairs".
The source is pre-binding `a6f6b446e38bfbf013977dd5eb445e91ec6edff4`. Its changes remain native
lifecycle, Rewards and payroll behavior; new entry points are unregistered backlog or internal
presentation. Human case-authorized address previews do not add a provider payload or purpose.
No provider transform, outbound field, purpose or transport is added by this carry-forward.

Only the same 28 active approval digest literals move from
`a092a7cb98254676eee275f1687618f858d06d778e0a836d28844a60281acc39` to
`a74c1244a428f20b2ad47a2f0ac9fa99894153078ede89567550b39c249335e9`
(1,708 covered files). Reversing those substitutions reproduces the prior committed registry
byte-for-byte. Reviewers, evidence, original dates and all pending/retired records remain unchanged.
The regenerated agent manifest is `d891d9a840db52288399432d5e88e9e78dabfa5b2ade3f848f717a7f776bb9b6`
(496 files). This is staging-only source approval: no gate result, installation, staging
acceptance or production authority is asserted. Later source repairs require another exact
fingerprint record under the same expressly authorized verification-repair scope.

### Approved-board verification repairs — 17 November 2026

Under the current-chat authorization “Approve staging-only rebinding and verification repairs”,
the repaired candidate before binding is `6f792c60ee874834565e9608b282658b9cca9602`. It repairs fixture validity,
recipient fanout assertions, Rewards upload syntax, native history numeric capacity and the
released-plan repricing notification/RLS behavior. No new provider purpose, outbound field or
production permission is added. Exactly the same 28 active source approvals move from
`a74c1244a428f20b2ad47a2f0ac9fa99894153078ede89567550b39c249335e9` to `785dac445b64de992e997f1ce1dfaa73f35679842cc1ea968cc987052a345acb` over 1,708 files. Reversing the substitutions reproduces the previous
registry byte for byte; pending and retired records and original review metadata stay unchanged.
Agent manifest: `eacc4681aaed73c89ffeb78162e7ce1263e3699e8f42d60672cd9fcd9488ca55` (496 files).
This records source binding only; verification and staging acceptance remain separate.

### Approved-board final verification repair binding — 17 November 2026

The owner’s current-chat authorization “Approve staging-only rebinding and verification repairs”
covers this repaired source `e0843fd010cf6e16d1f4fa6924b0b8b3b81aafca`, including the accepted Movement baseline, native
SMTP group delivery, consistent live history values, compiler repairs and rendered state/mobile fixes.
No provider purpose, outbound field or production permission is added. The same 28 active approvals
move from `785dac445b64de992e997f1ce1dfaa73f35679842cc1ea968cc987052a345acb` to `cfcab95ecec7fcfdc42604be3c2072d3c45a6c00e18b5cced3863535dcc0da2b` (1708 files). Reversing them reproduces the prior registry byte for byte;
normalizing to current main’s active fingerprint also exactly reproduces its registry. Both pending
records, the retired Attendance approval and every original reviewer/date/evidence field stay unchanged.
Agent manifest: `cafbe0f78f9b32c19130fe97609f3fefa4ee9209b3931d5815cd381af97d01e7` (496 files).
Source binding supplies no test, installation, staging acceptance or production claim.

### Approved-board final verification repair binding — 17 November 2026

The owner’s current-chat authorization “Approve staging-only rebinding and verification repairs”
covers this repaired source `0be8bbeefb0a9cc89206c4e40851248454ae7fa0`, including the accepted Movement baseline, native
SMTP group delivery, consistent live history values, compiler repairs and rendered state/mobile fixes.
No provider purpose, outbound field or production permission is added. The same 28 active approvals
move from `cfcab95ecec7fcfdc42604be3c2072d3c45a6c00e18b5cced3863535dcc0da2b` to `686fe871e430f551251b46329ccf2a5c7b8d0254f7c376a7c6f4055013abc6d1` (1708 files). Reversing them reproduces the prior registry byte for byte;
normalizing to current main’s active fingerprint also exactly reproduces its registry. Both pending
records, the retired Attendance approval and every original reviewer/date/evidence field stay unchanged.
Agent manifest: `738d0c0e11a75af9ea5370af9599674572f20e90d9a9ccfe25df92d7074c72f5` (496 files).
Source binding supplies no test, installation, staging acceptance or production claim.

### Approved-board final verification repair binding — 17 November 2026

The owner’s current-chat authorization “Approve staging-only rebinding and verification repairs”
covers this repaired source `72831ec6684290d7dae70cd08ece6940615e9373`, including the accepted Movement baseline, native
SMTP group delivery, consistent live history values, compiler repairs and rendered state/mobile fixes.
No provider purpose, outbound field or production permission is added. The same 28 active approvals
move from `686fe871e430f551251b46329ccf2a5c7b8d0254f7c376a7c6f4055013abc6d1` to `e08bbae6177d6ff513325021214d1ab98adc7d399ecf32ef217f7572162fce4b` (1708 files). Reversing them reproduces the prior registry byte for byte;
normalizing to current main’s active fingerprint also exactly reproduces its registry. Both pending
records, the retired Attendance approval and every original reviewer/date/evidence field stay unchanged.
Agent manifest: `ec83ff9c6c4b9b75e7ec787d295b38248126f7ef16688d6ec924ea1918e65fbf` (496 files).
Source binding supplies no test, installation, staging acceptance or production claim.

### Staging verification repairs — 17 November 2026

The owner’s explicit authorization “Approve staging-only rebinding and verification repairs” covers source `97468b917372073f33941becd2c006c9d38a27c8` and these Repairs: the Rewards native writer privilege fence, tenant-bound history retention, conditional native access metadata and route integration. The same 28 active approvals move from `e08bbae6177d6ff513325021214d1ab98adc7d399ecf32ef217f7572162fce4b` to `5e530422497a5e6fc08c7ab3fdc8a273dc80824d7de95a8d50cbda527b815cb1` (1708 source files). Reversing this substitution reproduces the prior registry exactly; normalizing to current main’s fingerprint reproduces its registry exactly. Reviewer, date, evidence and scope fields, both pending approvals and the retired Attendance record remain unchanged. No provider purpose, outbound field or production permission is added. Agent source: `9dc3404eff3b65cec49bf0b669b5b06e70b57922c89d71284eb68c90a012fcd4` (496 files). This records source binding only.

### Staging private-table ownership binding — 18 November 2026

The owner’s explicit authorization “Approve staging-only rebinding and verification repairs” covers source `b1a2c1ef472ff1be7fa2dbc4fa2acf552a362032` and the Rewards private history read-window table ownership, tenant-bound history retention, conditional native access metadata and route integration. The same 28 active approvals move from `5e530422497a5e6fc08c7ab3fdc8a273dc80824d7de95a8d50cbda527b815cb1` to `f42ac08a93a79641f915d20db0add2824ef595440eb108369fb3188ef41fa3fe` (1708 source files). Reversing this substitution reproduces the prior registry exactly; normalizing to current main’s fingerprint reproduces its registry exactly. Reviewer, date, evidence and scope fields, both pending approvals and the retired Attendance record remain unchanged. No provider purpose, outbound field or production permission is added. Agent source: `5f13cd71ac4be120b14eec282291b62ad22fcc6a94cfca3fd8b84d7667b1be0e` (496 files). This records source binding only.


### Historical hire-date organisation scope staging repair (18 November 2026)

The owner explicitly approved the exact 28-record rebinding to `1960993ebff63ab7870df2d065f99a4e44157401443e5c547ecbc4ac9d3e7b6a` in the STAGING chat on 18 November 2026, replying "Approve this exact rebinding" after automatic approval review requested exact-source authorization. This is the controlling approval for this repair.

The release coordinator carries forward the same 28 active provider source approvals under the repository owner's recorded standing staging pre-approval of 12 November 2026 ("I approve fully on the rebinding and the AI approval, dont have to wait for my decision"), and the owner's explicit request in the STAGING chat on 18 November to merge PR 246 and deploy this fix to staging. The pre-binding source is `9932afcee13bd90cd23243adacc84b25f33cff5b`.

The covered change resolves the company at the corrected historical Group Join Date through the existing organisation owner before recording tags, instead of passing today's employer. It preserves transaction boundaries and historical-company permission checks. No provider contract, purpose, outbound field, serializer or transport changes. The fingerprint changes from `e7f9a66a837dd19dfa996048309c8df1e04b4a428243be9f0a5db99582a1d648` to `1960993ebff63ab7870df2d065f99a4e44157401443e5c547ecbc4ac9d3e7b6a`; reversing exactly 28 digest substitutions reproduces the prior approval registry byte-for-byte, preserving pending/retired statuses, reviewers and approval evidence. Both generated source manifests are refreshed.

Original release run 44230047543 retains its admission failures: planning/build refused the stale provider manifest before application test execution. Its successful compiler, migrations and controller observations retain their original identities. This binding supplies no gate PASS, staging acceptance, or production authority.

### Board F8 plus historical hire-date scope integration (18 November 2026)

The owner directly authorized all AI binding and migration ordering in COORDINATOR on 17 November 2026 ("I approve all the AI binding and migration ordering"), and on 18 November authorized the STAGING session's fix to be merged and deployed to staging. The same day's unattended staging release instruction retains that authority. The separate exact-source approval for the hire fix at `1960993ebff63ab7870df2d065f99a4e44157401443e5c547ecbc4ac9d3e7b6a` is retained above. No new approval status, reviewer, historical review date or evidence is invented by this integration.

The integration preserves Board F8 `f8c90ebcd3c0d4bd8310d9fb1cbab645b2ad108e` and the approved hire fix `0cb2d9bb30f24aa4a354dbd91adc90b4cefa9122`. Against F8, the sole application change is `core/org.ts`: an existing authorised dated organisation resolver supplies the employer at the corrected Group Join Date before the existing organisation-tag writer runs. The current-company read is replaced within the same transaction; native employment, tenant and company/date guards remain authoritative. No provider purpose, contract, outbound field, transport or access grant changes. No migration is added beyond F8.

Exactly 28 existing approved records carry forward from F8's `f42ac08a93a79641f915d20db0add2824ef595440eb108369fb3188ef41fa3fe` to `5f801c74f85675df2f7d6e2b4c34e7de98bb704e3d88a7f4f33e9caa011ec63b` (1708 files). Reversing those 28 substitutions reproduces F8's approval registry byte-for-byte, including both pending records, the unchanged historical Attendance approval, all original reviewer/evidence/date fields and record order. The module-agent manifest is `9c5e4416a84d81e13a560c99e09cc91b4be6e7188d758f17029030c21ddaba72` (496 files). This records source provenance, not test success, acceptance, publication or production authority.

The initial automatic rejection concerned the pre-integration binding at `1960993e`; the owner's subsequent exact approval resolved it before commit `0cb2d9bb3`. No automatic rejection was issued for this combined fingerprint. The extra exact-fingerprint prompt was an inference from that earlier rejection, not a separate requirement in the source policy. The direct standing authorization and exact registry/delta proof are retained with the private combined review packet. Any actual new automatic review refusal remains binding and must not be bypassed.

### Own Leave and Payroll paging staging carry-forward (17 November 2026)

The repository owner directly approved in the COORDINATOR chat: "I approve all the AI binding and migration ordering".
The direct human instruction was independently read before applying this binding. It also follows the standing
12 November staging-only carry-forward decision recorded above, explicitly applied to this performance work.
The owner separately instructed that Movement must be the first of the four coordinated releases. This batch
therefore prepares outside the staging lease and must merge the actual accepted Movement baseline after its verified
release and lease handback; generation, this approval record and development checks do not authorize bypassing that order.

Reviewed application source `6350cacc0cbf36f5c700ffd2131f7dc43a83458c` changes Own Leave's shared read/privacy intervals,
Payroll's native candidate-page projections and the six message catalogues. Current allocated migration is
`5787_own_leave_shared_access`, idx5187 / when1793330005487; the never-applied provisional5880 is retired.
SQL SHA256 `843ded0c0542c47360989ef70f54dd6eed10c1d9aa5abe7cfa3b191e6e5d1f0c` is unchanged by renumbering.
The provider fingerprint remains `d02f341541d15afcca36200fc5d891b4a9a2b981cf2a4ace09bae2a112ebdb50` over1,624files.
The same28 active approval literals carry forward from `0b60766ac33a0418d98b24ff7da5aaab08d17c927ced7d9c7853b929bc35930b`;
reviewers, original evidence/timestamps, purposes, pending records and the retired Attendance Formula contract are unchanged.
No provider transform, outbound field, purpose, transport, tool registration or action tier is added or widened.
After the literal update the derived agent manifest is `81ea5ce1721023e6189b7c258c436ec31e31df8881f75ab99493544fca217bdc`
over494files. Any subsequent accepted-baseline integration requires regeneration, source review and another exact binding
record under the same scoped owner decision; no evaluated/promoted agent identity is renewed by source binding.

The full release gate, authenticated evidence, restricted-owner migration rehearsal, fresh ordered installation ledgers,
arrival/rendered acceptance and guarded lease remain required. This authorizes no production installation or package publication.

### Resignation composition with accepted staging hotfix — 17 November 2026

The hotfix owner handed back accepted staging source
`12098e9c56c95bf2d9441ad74e81ae04f2d2980a`, build `gC3FFxt6m-WhRuTTJNCm9`,
with a closed lease. Fresh main/alpha fetches agree at that source. A normal merge
retains its Personnel correction/history repairs alongside Resignation; there is no
migration delta in the accepted hotfix. The canonical employment writer and existing
provider payloads, transforms, purposes and transports are unchanged.

Under the recorded same-purpose staging rebinding approval, the same **28 active**
approval digests carry to
`062f69ffc55c585eea1246779ebd8d50bd3bed7076d3d7c67ec2ed41a5b3b74a`
over 1714 covered files. The initial `3a12835c5` branch checkpoint incorrectly carried
one retired record with these active bindings. Independent coordinator review identified
that error. The corrected registry restores the entire historical
`authored_attendance_formula_v1` record to its accepted `12098` identity, including
fingerprint `ffd2e1fec9fd42740bdd1cda8b4859237c78327bdca9471b17c9406b44eb58ce`,
original 8 November review timestamp and Board-six evidence. Its historical status stays
approved; it gains no current-source admission or reactivation. Both pending records
remain byte-identical. Reversing only the 28 active digest substitutions reproduces the
accepted registry **byte-for-byte**. A regression pins the historical record and requires
its current-source disclosure admission to fail.

The agent manifest is regenerated last: 496 files,
`7bb7e6078c22b01680efa0e140d215f93194df169293432930555f88bba3e862`.
The provider digest is unchanged by this historical-record correction. All prior failed
and successful runs retain their original source identities; none is relabelled.

The owner's newer release order puts the approved Board items first. Resignation must
integrate their actual accepted source and ordered ledger, reconcile its seven unapplied
migration positions above that watermark, and complete its remaining rendered and final
release checks. This preparation claims no lease or installation. Audit remains last;
Contract remains held. No production deployment or package publication is authorized.

### Resignation approver repair guidance source binding — 17 November 2026

The coordinator applies the owner's direct instruction in the release coordination chat,
“I approve all the AI binding and migration ordering,” to isolated frozen Resignation source
`9d567849d67113a1f6523bd3b19085b926115637`. The Resignation owner requested this exact technical
carry-forward. Board remains the first release; this binding grants no staging arrival or acceptance.

The reviewed covered-source repair since `4165f574b` changes only the known Offboarding posting
approver diagnostic into fixed repair guidance. It requires both the exact native SQL state 22023
and the sanctioned diagnostic on the same nested error, then maps only the fixed domain error into
Resignation's safe error contract. The message asks People Ops to choose a populated approver group
in Offboarding Personnel postings settings and retry. No permission, financial calculation, SQL,
provider purpose, outbound payload, transport or execution authority changes in this repair.
Native rollback, retry, privacy and rendered behavior checks remain independently required.

Only the 28 continuing approved sourceDigest literals move from
`062f69ffc55c585eea1246779ebd8d50bd3bed7076d3d7c67ec2ed41a5b3b74a` to
`551e2a070a015a594f7f48af8f12bce7acc0fdb309163b4419b808b85c121c2b` over 1,714 files.
Reversing these 28 substitutions reproduces the frozen approval registry byte for byte. Both
pending records and the entire retired Attendance Formula historical row retain their original
status, digest, reviewer, evidence and date. Existing agent evaluations/promotions retain their
original source identities; no new provider purpose is approved.

The module-agent manifest was regenerated last and binds 496 files to
`eda2ab508f301dcc659e239cb120f648f36f06217f5d2d7a00e129426bc67edf`.
Both static manifest checks and registry reversal pass; no application test, compiler, provider
call, full gate, shared-ref advancement, lease, deployment or acceptance is implied by this
isolated checkpoint. Later Board integration and forward allocation of the seven unapplied
Resignation migrations must use the actual accepted staging source and complete ordered ledger.
Further covered-source repairs require a fresh exact-source binding review.

### Resignation finite visual repair binding — 17 November 2026

Under the owner's direct release-coordination instruction, “I approve all the AI binding and
migration ordering,” the coordinator carries forward the existing approvals for exact source
`5731c9e06605e0b24a949a29c0e3ce789078dc1b`, at the Resignation owner's request. This is the finite
visual repair of the independently reviewed `f290eee378e07d7d0c16dbd0d180c677acd5f508` candidate.

The eleven-file repair stacks Current and Proposed fields on phones while keeping one set of
controls and stable command/state identities, improves preview table spacing, and presents truthful
translated declined, expired and withdrawn retention-offer notices. Existing backend capabilities
still govern disclosure and actions. No service, SQL, permission, financial rule, provider payload,
purpose, serializer or transport is changed. The only provider-closure files changed by this repair
are the six existing locale JSON files. Actual rendered and affected behavior checks remain required.

Only 28 continuing approved sourceDigest literals move from
`551e2a070a015a594f7f48af8f12bce7acc0fdb309163b4419b808b85c121c2b` to
`4155d5d8c9e18efbf9c81185a2f79caa6762142e1ebc3b519b17bf9767596858` across 1,714 files.
Reversing those substitutions reproduces the frozen registry byte for byte, including both pending
records, the entire retired Attendance Formula historical row, original review metadata and dates.
Existing evaluations and promotions retain their original source identities; no new purpose is approved.

The module-agent manifest is regenerated last: 496 files,
`f23fe78faf395407c24482a6d32fd9447c6e713427494721ed44e6fca95db8c7`.
Static manifest and reversal checks pass. This isolated checkpoint establishes no compiler, native,
rendered or release-gate pass, shared-ref advancement, lease, staging deployment/acceptance, package
publication or production authority. Board stays first. Final Resignation integration and seven
forward migration positions must follow the actual accepted Board source and ordered staging ledger;
any subsequent covered-source change requires a fresh exact-source review.
### Contract focused-development binding proposal — 17 November 2026 (a87b3ab3)

This isolated review packet proposes a source-specific carry-forward for frozen Contract source
`a87b3ab3baa03cc557b6e296cef0ac476dd9cc00`, compared with accepted source
`12098e9c56c95bf2d9441ad74e81ae04f2d2980a`. Direct approval to apply this exact packet remains
pending in the Contract chat. Earlier binding approvals do not establish approval of this source.

Only the 28 continuing, previously approved sourceDigest literals move from
`e7f9a66a837dd19dfa996048309c8df1e04b4a428243be9f0a5db99582a1d648` to
`1118bbd6ebd930d3f1e207a81d5dd3894c2d9c7ec5f21b21e82f5792492dcf66` over 1,755 covered files.
Reversing the 28 substitutions reproduces the frozen and accepted approval registries byte for byte.
The two pending rows and retired Attendance Formula row, their statuses, source identities,
reviewers, evidence references and review dates are preserved. No new purpose is approved.

Against the accepted source, provider protocol, policies, review validation, transports and
Assistant tool implementations are unchanged. Capability inventory additions remain backlog or
human handoff classifications. The native employee-detail contractNumber addition is excluded by
the unchanged explicit ten-field employee_profile tool projection. The incremental native changes
since the earlier 15936930 review concern Contract posting organisation/history owner checks,
read-only navigation, a reconciliation phase identifier and dated Movement history corrections;
they introduce no new provider serializer or transport. These observations do not establish that
native behavior, permissions, migration or rendered checks pass.

The proposed regenerated module-agent fingerprint is
`c204be31d1c2520432f791be965f8516f6b4ff6b3c77a069acc875f2a237b875` over 496 files, replacing
pre-binding `0edaf29821229cb0e74cbb366a95f94d063d0fb06baf760dccee4eb23a9c2cf3`.
Static manifest checks and registry reversal checks pass in the isolated preparation checkout.
This packet grants no provider-use, evaluation/promotion, gate, merge, staging lease, deployment,
acceptance or production authority. Contract remains on release hold. Its 125 unapplied migration
identities remain provisional; later accepted Board/Resignation integration requires fresh source
review and forward migration allocation from the actual ordered staging ledger.

### Direct Contract owner approval — 17 November 2026 (69b160cc3d01)

The Contract owner directly approved this exact current-source binding in the Contract chat,
answering both source-specific requests for packet
`69b160cc3d01993ccb21d7b5a6e53ca101e111fccdd2299d5e9a8030aa26da34`
with “Approve this exact source binding” and “Approve this exact current-source binding”.
This supersedes the pending application status of the proposal above, for source
`a87b3ab3baa03cc557b6e296cef0ac476dd9cc00` only. The reviewed three-file packet is applied
without changing its approval-registry or module-manifest content. The 28 fingerprint-only
substitutions retain all other registry bytes. The proposal's earlier chronology is retained.
No provider call, new AI use, passing gate, merge or release is authorized by this approval.


### Combined seven-session staging source binding (18 November 2026)

The owner requested one combined staging release containing the hire-date organisation-scope
fix (merged PR246), payroll-history warning acknowledgement (PRODUCTION/PR247), Resignation,
Contract Management and shared HR Automation, the selected Own Leave/Payroll paging Audit,
approved shared-table layouts (PR243), and employee-specific payroll failure details (PR242).
The previously recorded owner approval of all coordinated AI binding and migration ordering
covers the release coordinator's scoped carry-forward here. No new provider approval, evaluation,
promotion, production installation or package publication is granted.

The reviewed integrated source checkpoint is `532b5684fd462014f0621e0118a64364737086bb`.
The exact provider fingerprint is `2f57be40fe74b8a48e85f57950b8b9223b9b284161c7c24cd6f196e50ef8e1e4` over 1789 files;
the derived module-agent fingerprint is `d7a2c23d3048350d9fca26fabbad78197627f8c02788da575c3691b6f3e26646` over 496 files.
Only the same 28 active sourceDigest values carry forward from
`5f801c74f85675df2f7d6e2b4c34e7de98bb704e3d88a7f4f33e9caa011ec63b`.
Reversing those substitutions reproduces the previous registry byte-for-byte. Both pending
records, the retired Attendance Formula record, human reviewer/evidence dates/statuses,
and historical evaluation identities remain unchanged. Active provider policies, protocol,
contract definitions and transport implementations have no diff from the integrated main base.

Native services retain tenant/company scope and human decision/signature/pay/Personnel owners.
Sensitive resignation actions remain human handoffs. Contract adds authorized nested Org assignment
IDs/types/dates and immutable mapping receipts to native audit/history/export; that concrete data
delta was reviewed with source-bound privacy checks and is not a new provider transport or field
permission. Current employer and dated historical assignment remain distinct. Native recipient
proofs, protected posting jobs, real account/Person signers, no automatic Payroll attestation,
retired PBP reconciliation and current source/version checks survive the integration. The explicit
forward migration allocation preserves 139 original SQL bodies and adds two guarded compatibility
bodies; native SQL guards and this binding still require genuine restricted-owner/populated tests.

This is source-binding custody only. Member focused/compiler/rendered passes retain their original
source identities. No aggregate PASS or staging acceptance is claimed. Board's recovery lease is
foreign; final exact-source hosted verification, original source/build/ledger/service evidence,
worker readiness and changed rendered/denied journeys remain mandatory before handback.


The first combined development qualification `44263612590` remains failed at source `8afdc969b94c92c963bec02d13dee8144d4397a6` (213 passed assertions / 3 failed, plus one obsolete browser-fixture type property). Worker package qualification `44263659870` passed at that source; it is not relabeled onto a later commit. The bounded repair removes the obsolete fixture property, corrects a zero-based pagination test oracle, and appends `6441_contract_resignation_email_modules` without changing the previous 141 SQL bodies. It restores the previously separate native email module constraints as a closed three-module union; native queue/lease/subject/target guards and grants remain unchanged. These changes are outside both covered source sets: the provider fingerprint remains `2f57be40fe74b8a48e85f57950b8b9223b9b284161c7c24cd6f196e50ef8e1e4` and module-agent fingerprint remains `d7a2c23d3048350d9fca26fabbad78197627f8c02788da575c3691b6f3e26646`. No approval row changes or new provider permission are needed. Original failures and successful slices retain their identities; failed/invalidated checks and new native regressions require their own hosted results.


## Combined native Business Partner and provider-presentation binding — 18 November 2026

Under the recorded owner approval of all AI binding and migration ordering, the release coordinator
carried forward exactly the same 28 existing active approvals from `2f57be40fe74b8a48e85f57950b8b9223b9b284161c7c24cd6f196e50ef8e1e4`
to `b321c31a27f4b9932703efb09c41c6d1194f9523d9987ff4de8000b697fabd98` (1,791 covered source files). The module-agent source
fingerprint is `3c66e596e30973345089f0afd6e037b66d7a49edee2c7da21250e1df168f96e2` (497 files).
Reversing only those 28 digest replacements reproduces the prior registry byte-for-byte. Pending
and retired records, contract purposes, provider data fields, reviewer names and dates are unchanged.

Source includes the reviewed shared native Contract/Probation Business Partner owner, service and
authorized management panel (frozen member f6f7da9158), plus selected provider presentation SELECT
policy 6500 (22a8e7e0). The latter changes settings metadata visibility only, without new credentials,
provider calls, activation authority or write grants. BP routing remains separate from document
signers and retired On/Off recipients; raw configuration is guarded by the prior native tenant-wide
group-admin and Lifecycle entitlement. No provider protocol, policy, transport or outbound purpose
is changed by this binding. This is source custody, not a check PASS or release authorization.

Exact 924+142 rehearsal evidence at a609 remains tied to that source. The current pending tail144
requires its own restricted-owner populated rehearsal, affected permissions/scale/whole-type checks
and production renderer qualification. Both original56a build failures remain failed; inventory
diagnostic44278414933 is not semantic compiler or release evidence. No production installation or
provider activation is implied.

## Typed Leave Type update construction binding — 18 November 2026

Under the same recorded owner approval of all AI binding and migration ordering, the release
coordinator carried forward the same 28 active approvals from
`b321c31a27f4b9932703efb09c41c6d1194f9523d9987ff4de8000b697fabd98` to
`a4ded532cb02a3df0bf36772b34c199a7eac326133892de9e54326f9d0443dca` (1,791 covered files). The module-agent fingerprint is
`80ab20e1fa279cea5feb54c673a306d7fd877b77366500e6ff4fbc320cffac29` (497 files). Reversing only these 28 source-digest replacements
restores the preceding registry byte-for-byte; pending/retired records, purposes, provider data,
reviewers and dates remain unchanged. No provider activation or request is added.

The source-only repair f840dfa8de replaces one inferred Leave Type update union with individually
typed, ordered patches against the same native setter. All 28 original patch expressions and
the surrounding guards, transaction, query and audit remain unchanged. The complete diagnostic
44301542100 motivates this measurement; it does not establish production-build or release readiness.
The original 8 GiB production limits and required behavior/rendered/release checks remain in force.

## Forward company-scope repair binding — 18 November 2026

Under the existing owner authorization for the same 28 source-binding carries and migration order,
the repaired source carries those approvals from
`a4ded532cb02a3df0bf36772b34c199a7eac326133892de9e54326f9d0443dca` to
`32c3d0d79da9a5b740e23ef0765045d63ce1756aacd238d672108d22d785cd2e` (1,791 covered files).
The module-agent fingerprint is `434c996ddc47678a6ae41d9f7b8d2043ef00e79431dac2a457855dcfedd5949b`
(497 files). Reversing only the 28 literal digest replacements restores the entire prior approval
registry byte-for-byte. Approval statuses, purposes, provider data fields, reviewers, dates and
pending/retired records stay unchanged. Provider policies and registered actions are unchanged.

This binds the source-reviewed integration repairs, closed native action classifications and private
projection-parser rename. The registered SQL snapshot is `e17b0e022c373af9b713940cb11cfff16fce8c2f`: all
previous migration bytes and the 924-row baseline remain unchanged, with one guarded company-scope/index/
retention addition making 145 pending entries. Native decisions stay with their existing permission owners.
This carry is source custody, not a runtime PASS, staging acceptance, provider activation or production
authority. Fresh affected checks, the justified final qualification and complete rendered journeys remain
required. The original failed runs and successful source-specific evidence retain their original identities.


## Approved board implementation source binding — 18 November 2026

The coordinator applies the owner's standing authorization recorded above (17 November: “I approve all the AI binding and migration ordering”) to the twelve approved board implementations, pre-binding source `c75201b499246cc9474c65ce49d87bd4e3753ed2`. This records source provenance only; it supplies no passing check, installation, staging acceptance or production authority.

The provider closure is `c15fe0d60349c734b08523a141555078e1277284be0c0f0f00f838bc42583970` across 1732 source files. Exactly the same 28 active approval digest literals move from `5f801c74f85675df2f7d6e2b4c34e7de98bb704e3d88a7f4f33e9caa011ec63b`. Reversing those substitutions reproduces the freshly verified main registry byte-for-byte, including record order, pending/retired statuses, reviewers, dates, evidence and scope. The agent manifest is `c00fa16767cabd224729d12aa82042aefc28003279ad37c1688afa36b02ba3cf` (496 files); evaluations and promotions retain their original bindings.

The disclosure review found four new closed formula metadata keys (`departmentBusinessCode`, `positionBusinessCode`, `businessUnitCode`, `jobGradeCode`) under the existing authored formula contract. Their key/type metadata is available to the existing formula authoring path; actual employee values, catalogue codes and registration text are not added to provider payloads. No new AI purpose, provider transport or registered agent effect is introduced. Imported payroll tax basis, settings, source identifiers, raw document answers and completion proposals stay inside existing authorized native services. Native Probation completion adds no AI call or serializer. Existing employee profile summaries remain their explicit prior field projections.

The approved rich email implementation separately expands the **non-AI SMTP** representation to rich HTML and inline attachments. That transport change is not an AI disclosure claim. Payroll calculations, signing decisions, permissions and Personnel writes remain deterministic native owners; no live send, payroll reprocessing or data repair was performed by this source binding.

Automatic approval review requested exact-source permission for this binding. The repository owner then replied “Approve this exact rebinding” in this Board chat on 18 November 2026, explicitly approving `c15fe0d60349c734b08523a141555078e1277284be0c0f0f00f838bc42583970`. That exact approval resolves the refusal and controls this candidate binding.


### Board twelve-item verification repair source (18 November 2026)

The reviewed pre-binding source is `900448c008437024043bf451969f92796dbe5a1e`. Its provider closure is 1,732 files, fingerprint `8c05723421c60173373b1e8902e4d4760ed551080f9d310d7fb11ff7d0aa57a6`. Exactly 28 active digest literals renew from `c15fe0d60349c734b08523a141555078e1277284be0c0f0f00f838bc42583970`; reversing those substitutions reproduces the previous registry byte-for-byte, preserving pending/retired records and every original reviewer, date, evidence and status. The generated agent closure is 496 files, fingerprint `ed08a48d1168ad9c9dee5e2760efb4c5dad9dac24e27cf3cbeb79a56c8f8bbbd`.

Compared with the exact c15 binding, covered repairs type the canonical payroll tax-basis input, lazily load the established lifecycle entrypoints, lock completion only after an actual signature, and preserve the two existing case-owned signatory aliases. They add no provider purpose, disclosure field, serializer or provider transport. The earlier formula review still governs the four key/type metadata names; actual employee values and catalogue codes remain outside those authoring payloads. Native SMTP rich HTML and inline attachments remain a separate authorized email change, not an AI provider disclosure claim.

The owner's exact approval of repaired fingerprint `b4fef7ba4299107dd74c336314379d4e2a30a7e18cbcb8a653288ba0da66285b` is retained with that withdrawn proposal only. It was not committed or reused after the necessary signatory ownership repair changed covered source. The owner's standing coordinator authorization for all AI binding is historical authority; any additional exact-fingerprint requirement from automatic review must be resolved before this proposal is committed.

Focused native behavior receipts and their original failures remain attached to their actual source identities. R5 run44325951518 passed all 80 general lifecycle cases but failed one scope fixture and four test-fixture compiler errors; those test-only repairs are under R6 run44330148163. This binding supplies no test PASS, stored evaluation renewal, release, installation, staging acceptance or production authority. Payroll history maintenance is a separate later candidate and is excluded.

The repository owner answered the exact final-fingerprint question in the Board chat on 18 November 2026: **"Approve this final fingerprint"**, explicitly authorizing `8c05723421c60173373b1e8902e4d4760ed551080f9d310d7fb11ff7d0aa57a6`. This resolves automatic approval review's refusal of this exact commit. The earlier b4 approval remains separate historical evidence.


### Payroll history maintenance source binding proposal (19 November 2026 MYT)

The reviewed pre-binding source is `9175b59c25182ca433449a6f34d344be352184b4`, available in PR253. Its exact transitive provider transform closure contains 1,741 files, fingerprint `b96ba7264189a0feef2b240106ed52cba56e563db9caf82732e1569402e28abd`. The same 28 active approval digest literals renew from the exact first12 binding `8c05723421c60173373b1e8902e4d4760ed551080f9d310d7fb11ff7d0aa57a6`. Reversing exactly those substitutions reproduces the prior registry byte-for-byte, preserving every reviewer, review date, evidence, status, contract identifier and pending/retired record. The refreshed agent manifest covers 496 files, fingerprint `d30b5383b217ea0096a37fae04c27f2ce1a65634904ffe6dd15cb064b99bdc07`.

Independent source review found no added provider purpose, payload field, serializer, transport, tool or agent execution handler. Maintenance contribution chains, native origin/custody links and tax predecessor IDs remain in deterministic native services. Anomaly source payslip IDs serve only native deduplication and the boolean completeness proof; the explicit DetectorContext projection excludes them. Existing Assistant payroll summary/change serializers retain their closed aggregate/component-line allowlists. Native SQL source-ID parameters preserve the existing issued-display fields. The three UI capability inventory changes classify human review/handoff; they register no model-executable financial effect. This proposal changes no stored evaluation or promotion.

The owner's standing coordinator authorization for AI binding is retained as historical authority. The prior exact approval8c remains specific to the first12 source and is not treated as exact authorization for this new fingerprint. Any exact-fingerprint requirement from automatic review must be resolved before committing this proposal; this paragraph records no new human approval.

R7 run44343542342 passed the whole compiler and 207/210 behavioral cases at its actual source3e691013a. The three diagnosed failures have reviewed SQL/fixture repairs; the bounded R8 run44348932617 is checking those failed/affected areas and the compiler at9175b59c. Final source/provider admission and production build remain separate required checks. The proposal supplies no runtime PASS, release, installation, staging acceptance, live payroll change or production authority.

The repository owner answered the exact maintenance-fingerprint question in the Board chat on 19 November 2026 MYT: **"Approve this maintenance fingerprint"**, explicitly authorizing `b96ba7264189a0feef2b240106ed52cba56e563db9caf82732e1569402e28abd`. This resolves automatic approval review's refusal of this exact binding commit. It grants source binding only; the pending runtime/compiler/build checks retain their actual states.


## Integrated approved board release — 19 November 2026

The owner explicitly approved carrying the same 28 AI-provider approvals to source fingerprint `24b3d0d966b7ee5f1deea4f8857480573b41aed90da17cf69260bd73aee0c315` (1,824 covered files). The reviewed application source is `20c3e63ca647c59e053e650b97a96578a4ea1a06`. Every existing reviewer, review date, evidence reference and status remains unchanged; reversing only the 28 source-digest substitutions reproduces either approved parent registry byte for byte. Pending and retired entries are unchanged.

Independent composition review found no new AI payload fields, purposes, serializers, transports, executable tools or financial-effect authority. The repair handles a native email recovery hold before consuming its sealed prerequisite. Rich email remains an intentional non-AI SMTP disclosure to its authorized recipients. The previously reviewed formula authoring metadata boundaries remain unchanged.

This source binding does not renew stored evaluations, promote an agent release or claim staging installation. Original failed verification evidence remains failed; targeted recovery and the final authenticated release checks retain their actual producing source identities.


## Repaired combined board release — exact owner approval, 19 November 2026 MYT

The owner explicitly instructed: “Approve carrying the same 28 AI approvals to fingerprint b4110e6a80e560ce2488726988354d9b796c655a74f209fa6403e61668d00f6e and proceed with staging once the remaining checks pass.” This authorizes the exact source binding and conditional staging release; it supplies no passing verification or production authority.

The reviewed pre-binding aggregate is `96f99184dc5e94c829b5b44e29300c800d5529c3`. Its provider closure contains 1,827 files and the exact approved fingerprint. Exactly 28 active approval digest literals move from `24b3d0d966b7ee5f1deea4f8857480573b41aed90da17cf69260bd73aee0c315` to the approved `b4110e6a…` fingerprint. Reversing those substitutions reproduces the entire prior registry byte for byte, preserving every reviewer, review date, evidence, status and pending/retired record. Independent source reviews found no new provider payload fields, purposes, transports or model-executable financial authority.

The agent manifest becomes `d526020eeb7770cc332fed5a7ba91bb5ff1a1c55a15e13940bbb00f5b55540f9` across 497 files. Stored evaluations and promotions retain their original bindings. Original failed checks remain failed at their actual source identities; final release, worker qualification and staging arrival checks must pass separately.


## Board gate repairs — binding proposal, 19 November 2026 MYT

The reviewed aggregate application source has provider fingerprint `dd68c84e701b1470eeb1b3cca8673ff1a6f47420265568cfaf2541fae7729612` across 1,827 files. The proposal carries exactly the same 28 active approvals from `b4110e6a80e560ce2488726988354d9b796c655a74f209fa6403e61668d00f6e`; reversing those substitutions must restore the entire previous registry byte for byte. Every reviewer, date, evidence reference, status, pending record and retired record remains unchanged. **The proposal is pending exact owner approval; the registry has not been rebound.**

The disclosure change adds three static public navigation purposes through the existing `product_guidance` composition: Offboarding requisitions, native document signing, and payroll history records. The returned fields remain `ok`, `page`, `purpose`, `navigation`, `humanBoundary` and `provenance`. The new owners repeat administrator and module checks, read no private case, employment, pay, document-answer or recipient records, and expose no financial or native signing action. The native AI Centre catalogue registration preserves global stop and per-function disable controls. These three new public purposes are explicitly part of this proposal; they are not described as an unchanged disclosure purpose.

The payroll repair reuses canonical authorized source rows inside the same transaction, retaining deterministic hashes, correction validation, ordering, monetary calculations and existing time, row and byte limits. It changes no provider serializer or transport. The signer fixture, append-only catalogue migration, native success publisher and strictly qualified legacy worker-header proof supply no additional provider data.

The module closure contains 497 files. Its pre-binding digest is `fc58a5519c1f9e216e116f58c638ab8f21f10bf214850423340ceebb1e0a09b2`; the independently reconstructed expected digest after the proposed registry binding is `f330092ddc66ae58098fd426b9da5182bd795e9ce7141e455469766a6ed10502`, because that closure includes the approval registry. Regenerate it after binding. Stored evaluations and promotions are not renewed.

Targeted payroll qualification 44469430334 passed 43 assertions at its own producing source; lifecycle fixture qualification 44468256478 passed 80 and native publisher qualification 44468859536 passed 56. Guidance catalogue and worker compatibility qualification are still pending. Original full gate 44458355850 remains failed with its original artifacts. The necessary financial-owner, deployment and migration changes require the existing impact policy's full validation before staging. This proposal supplies no passing gate, installation, human acceptance or production authority.


### Exact owner approval and applied binding — 19 November 2026 MYT

The repository owner instructed in this Board chat: “Approve carrying the same 28 AI approvals to fingerprint dd68c84e701b1470eeb1b3cca8673ff1a6f47420265568cfaf2541fae7729612. Run the final gate and archive checks, then deploy to staging once they pass.” This exact decision resolves the proposal above and authorizes its 28 source-digest substitutions and conditional staging release. The three static public guidance purposes are included in that decision; every original reviewer, date, evidence reference and status is retained. No pending or retired approval is changed.

The final generated module digest is `f330092ddc66ae58098fd426b9da5182bd795e9ce7141e455469766a6ed10502` across 497 files. Subsequent targeted guidance qualification 44471113241 passed all 348 assertions across 25 files, and worker development qualification 44472106134 passed 214 native controls, at their own producing sources. Full gate, actual archive qualification, staging arrival and changed authenticated journeys remain separate requirements. No original failure is relabelled, stored evaluation renewed, agent release promoted or production deployment authorized.

## Six follow-on board items, 19 November 2026 MYT

The repository owner chose “Approve this exact fingerprint for staging” when asked to carry the same 28 provider approvals to `220aa349a2e71fb050fd38a0d84812d36136e518b00fd2454e3716e87fad8b28`. The reviewed source is `62d7d695de94d0ad1518fbbe88402c729d78c86d` and the provider source manifest covers 1,830 files.

Source review found no changes to provider serializers, transports, request fields or live tool registrations. The report authoring provider continues to receive metadata only. Historical salary and payment evidence uses a separate table restricted by Workforce and Payroll access. The fixed-transaction queue action is listed as an unregistered action requiring approval. The 28 approved digest literals move from `dd68c84e701b1470eeb1b3cca8673ff1a6f47420265568cfaf2541fae7729612` to the owner-approved digest. Reversing this replacement reproduces the prior registry byte for byte, including pending and retired entries.

This approval covers staging source binding. Existing evaluation and promotion records retain their source identity. Release verification, the worker package, predecessor arrival and staging deployment remain separate requirements.

### Six-item release repairs, 19 November 2026 MYT

The repository owner chose “Approve this exact fingerprint for staging” for `2dcbe0929d2e71097ddbcfd7838367209e64911b28e987c4440ec5ba78ed88eb`, produced by reviewed source `7fbc87f41afab8e18e906a4d9829318d69934d23`. The registry carries forward the same 28 approved records from `220aa349a2e71fb050fd38a0d84812d36136e518b00fd2454e3716e87fad8b28` by changing only those records' digests. The inherited fixture corrections and populated-upgrade checks preserve the existing migration bytes. The two creator-scoped payroll history pages require native navigation, and the Days/Hours resolver is imported through the existing payroll service. Provider payloads and model-executable actions stay within the existing review scope.

## Movement correction dates and email/workflow saves, 20 November 2026 MYT

The repository owner approved carrying forward the same 28 existing provider approvals to fingerprint `0bc0ec1b3ebd8203b8850c1632d0326953ba3c49a32e257f47d38be63af8ffca` for staging. The reviewed combined source is `dd18b9e7b709f99124ee7593198b7d18f73f34bb` and covers 1,831 files.

The Movement repair adds an audited date amendment and uses it in Personnel history. Email settings preserve saved connection records when deactivating a relay or following a stale link. Workflow pause targets the last saved definition and retains draft edits. The covered source adds no AI provider fields, purposes or transports.

Exactly 28 digest literals move from `2dcbe0929d2e71097ddbcfd7838367209e64911b28e987c4440ec5ba78ed88eb` to the approved fingerprint. Reversing those substitutions restores the previous registry byte for byte. Existing evaluation and promotion records retain their source identities. The combined candidate proceeds through hosted release verification and staging acceptance.

### Exact approval for the email deactivation handoff, 20 November 2026 MYT

The repository owner approved carrying the same 28 provider approvals to `4aa035f20352aba45c62dc711522c890c571fc3f2330341aedfebc399f30b4bf`. The source delta from `4e5ec01bde370ddd922115a22d27376ad03b0335` classifies the Deactivate Email server action as a human handoff under Access and Authentication, matching the other email settings actions. It adds no model-executable action, provider field, purpose or transport.

The provider closure contains 1,831 files. Exactly 28 literals change from `0bc0ec1b3ebd8203b8850c1632d0326953ba3c49a32e257f47d38be63af8ffca` to the approved digest. Reversing those substitutions reproduces the prior registry byte for byte. Pending and retired records, review metadata and previous evaluations remain as recorded. Staging remains ordered after the existing production release and requires passing release verification.

### Payroll History workbook employee matching, 20 November 2026 MYT

The repository owner explicitly approved carrying the same 28 active provider approvals to fingerprint `b7443d0c379f60b7a95397a58ed200d115c73eb7666a34609fb7768a1088d6d6` for staging. The reviewed application source is `43c37531ab51776e264f74a21c07ae57c54af3ac`. The provider closure contains 1,831 files. The two changed files in that closure update Payroll History employee matching and workbook confirmation. They add no provider fields, purposes, transports or model-executable actions.

Exactly 28 digest literals change from `4aa035f20352aba45c62dc711522c890c571fc3f2330341aedfebc399f30b4bf` to the approved digest. Reversing those substitutions reproduces the prior registry byte for byte, including pending and retired records. The separate module-agent manifest is regenerated after the registry update. Existing evaluations and promotions retain their recorded source identities.

The original release run 44685513441 stopped during build and plan manifest validation. Its independently successful checks retain their original evidence identities. That run contains no release plan, application or browser results, or build packet.

### Combined Payroll and Direct Superior staging follow-up, 20 November 2026 MYT

The repository owner explicitly approved carrying forward the same 28 existing provider approvals to fingerprint `5a3f56621225400761307d739fd8d99391c106c6c885ee51350fd881dc8a3f46` for staging. The reviewed source is `1144d63b6e59cd983397392c78a81710e6772e3b`, covering 1,832 files. It combines Payroll reprocessing and TP3 handling, the Direct Superior workflow, Payroll layout improvements, and payroll read authorization. The reprocessing review is a native session and presentation action. The changes preserve the existing provider fields, purposes, transports and model-executable actions.

Exactly 28 approved source digests move from `b7443d0c379f60b7a95397a58ed200d115c73eb7666a34609fb7768a1088d6d6`. Reversing those substitutions restores the prior registry byte for byte, preserving pending and retired records and all review metadata. The regenerated module-agent fingerprint is `f75d0ca49f5419ac5112933213f143010c5d358bfa88563274e7118eed45c713` across 497 files. Existing evaluation and promotion records retain their source identities. Deployment follows Payroll History staging handback and passing verification on the combined candidate.

### Combined staging approval including Remove Income Tax, 20 November 2026 MYT

The repository owner approved carrying forward the same 28 existing provider approvals to staging fingerprint `65440170ff7c02918cd7ac458d4b95a3afc8456e2d0a6e66b1cfc8e861e4e441`. The reviewed source is `a89a454cd843ea551b5110dcef10446feec49299` and covers 1,832 files. This includes the Direct Superior and Contract replay repairs plus PR #264's native reprocessing path for open payroll with changed tax inputs. The work preserves all provider fields, purposes, transports, and model-executable actions.

Exactly 28 approved digests move from `5a3f56621225400761307d739fd8d99391c106c6c885ee51350fd881dc8a3f46`. Reversing those substitutions restores the former registry byte for byte. Pending and retired records, review metadata, and recorded evaluations retain their existing identities. The derived module-agent fingerprint is `ae496d3955f8208e0ba59a024f7b6d629c458dfd8b5a01c00ef4633e4feecf8d` across 497 files. Staging still requires a passing combined gate against the verified Payroll History handback.

### Combined staging approval including BOARD OPEN, 20 November 2026 MYT

The repository owner approved carrying forward the same 28 existing provider approvals to staging fingerprint `f5db9c3caab0bffe3368c66d40f96d695ec3f09516160178cb1ddd859e01a5b8`. The reviewed source is `bd65acc891a371caad90b403a93582ed0f5dedad`, covering 1,833 files. PR #266 adds a human-operated grouped tax preview and confirmation, payroll and workbook presentation changes, and a session warning. The changes preserve the existing provider fields, purposes, transports, and model-executable actions.

Exactly 28 active digests move from `65440170ff7c02918cd7ac458d4b95a3afc8456e2d0a6e66b1cfc8e861e4e441`. Reversing the replacements restores the prior registry byte for byte. Pending and retired records, approval metadata, and evaluation identities are preserved. The derived module-agent fingerprint is `e183e42f7af8572d91fa9ae0d2b4181dc8795054c09b992a97656e7f1c69ee5f` across 497 files. The passing checks from any prior commit retain their own source identities.

### Actionable errors and Malaysia time staging approval, 21 November 2026 MYT

The repository owner approved carrying forward the 28 existing provider approvals to staging fingerprint `77c730fdc7c2927ecf4be129b18cd0e5304e6fdd4ec1e48713c9e1139f85daa2`. The reviewed source is `8d3eae64042b1d9a070950827f80bd5a4491ba50` and covers 1,833 files. The covered changes improve payroll and personnel error presentation, shared error copy, and audit dates. Provider fields, purposes, and transports are unchanged.

Exactly 28 approved digests move from `f5db9c3caab0bffe3368c66d40f96d695ec3f09516160178cb1ddd859e01a5b8`. Reversing those substitutions restores the registry byte for byte. The derived module-agent fingerprint is `271eed506ac3af764ee10eebebbdc139693b07e95f3b9f3690d43d254b9bdf01` across 497 files.

### Company-scoped payroll run review, 22 November 2026 MYT

The repository owner approved carrying the same 28 provider approvals to staging fingerprint `e376fb8ae81b6cabc78a9e71e87f208925f6933ca6a7305a09d700f12c7688e4`. The payroll review change projects saved outcomes using the current payroll grants. Provider fields, purposes, and endpoints keep their approved scope. Exactly 28 digest literals change from `77c730fdc7c2927ecf4be129b18cd0e5304e6fdd4ec1e48713c9e1139f85daa2`. Reversing the substitutions restores the previous approval registry byte for byte.

## Draft payroll historical tax readiness, 22 November 2026

The repository owner approved carrying forward all 28 existing provider approvals to exact source fingerprint `8485e11d956447ee57b7ec7f8732310c49ab2e5566edd63fb07553caa702fe71` for staging. The draft payroll check runs in the ordinary payroll worker and sends no provider requests. Provider fields, purposes, endpoints and transports are unchanged.

## Combined payroll tax readiness and background recalculation, 22 November 2026

The repository owner approved carrying forward the same 28 AI provider approvals to exact staging fingerprint `05f640c6fe6b66fc746d574ee80df700397a55fd3a8a863739f0feda584b48af`. The combined candidate checks draft readiness, queues company-wide tax previews and recalculation, and shows recoverable interruptions. Provider data fields, purposes and endpoints are unchanged. The earlier draft-only and intermediate fingerprints do not authorize the combined build.

The repository owner approved the revised exact staging fingerprint `cae18ae5edee24f89bbf4a775656d66bfab16620cc2e0a762e093d5f8281c8a3` after the two draft-preflight web actions were classified as internal presentation actions. This replaces `05f640c6fe6b66fc746d574ee80df700397a55fd3a8a863739f0feda584b48af` for the combined candidate. The existing 28 provider approvals retain their fields, purposes, endpoints and transports.

## Payroll tax worker database admission, 23 November 2026

The repository owner approved carrying forward the same 28 provider approvals to source fingerprint `eee00d413d961b8687f91c415030af5fde88451f2e7df0938aa5b6a97527e74e`. Payroll preview and confirmation now release the worker database slot between their read and write transactions. Provider data fields, purposes, endpoints and transports are unchanged.

The repository owner approved the revised exact fingerprint `4759bfd71e0bb4fdd028591b3d960dc9f4449c376b001034cf11a4d32b801928` after restoring the public TypeScript contract of ordinary job handlers. The three corrected type declarations emit identical worker JavaScript. The same 28 provider approvals retain their data fields, purposes, endpoints and transports.

## Historical payroll tax replay, 23 November 2026

The repository owner approved carrying forward the 28 existing approvals to exact source fingerprint `8e6bae2f57e5285aefa1c85171c29ff4f0d6bee62fa4ce8aa25c6862ca78d3c1`. Historical PCB replay now applies the same zero floor to normal taxable remuneration as live payroll. The provider contracts and their data fields, purposes, endpoints and transports retain their approved scope.

## Transaction View History export and payroll progress busy state, 23 November 2026

The repository owner approved carrying forward the 28 existing approvals to exact source fingerprint `d59277753c90442a37f723340300a0bd29a498abc95f39abbfc32994a743420b` (owner, 12 November 2026: "I approve fully on the rebinding and the AI approval, dont have to wait for my decision"). The Transaction View History export now prepares its workbook in the background period by period; the payroll run progress panel answers a busy read as retryable instead of unavailable; the locked tax-basis batch opening logs its own durations to the worker journal. No provider transform, outbound field, purpose, endpoint or transport changed.

The repository owner approved the revised exact fingerprint `2b84eb4ed17f74821083720aee6e1a3891866a8c773bac10bdb7dc601d7b6bc5` after PR 224 joined the same combined staging candidate (owner, 23 November 2026: "Can also merge production investigation session into the combined release"; re-binding approved 12 November 2026). PR 224 explains database refusals with specific reasons and refuses a backdated salary with its start date. No provider transform, outbound field, purpose, endpoint or transport changed.

## Payroll run-group settlement, 23 November 2026

The repository owner approved carrying forward the 28 existing approvals to exact source fingerprint `5fc9d14959635ae9504b42805c7e6ec855a40fbdb481f1368dd40f7eb3970be9` (owner, 12 November 2026: "I approve fully on the rebinding and the AI approval, dont have to wait for my decision"; staging release of this change requested 23 November 2026). The only covered file that changed is `core/payroll-run-group-store.ts`: the worker's run-group settlement passes its JSON parameters as text cast to jsonb so its plain database client no longer encodes them twice, and a repaired group ends at its last job's finish time. The payroll progress polls share one busy classifier. No provider transform, outbound field, purpose, endpoint or transport changed.

## Recalculation history, company search and progress with payroll run-group settlement, 23 November 2026

The repository owner approved carrying forward the 28 existing approvals to exact source fingerprint `24f28e5be3fdcd65bf2b19e3c7ad5b78423f0c84ca3bec0df7c472a8378b2dd1` across 1,836 files. The standing re-binding approval dates from 12 November 2026. On 23 November 2026 the owner asked for board item a16382b4 and the PR 269 payroll run-group settlement fix to be released together on top of the staged combined release `4e385f7ce`.

Board item a16382b4 adds three things:

- Recalculation history grouped per company per run, shown as a view of the existing Recalculate Income Tax Value page (migration 7120 adds a nullable run link);
- company search in the picker;
- employee-level progress counts.

PR 269 changes one covered file, `core/payroll-run-group-store.ts`, so that the worker's run-group settlement no longer double-encodes JSON parameters.

This fingerprint supersedes the intermediate fingerprints `bc2c6d52c68efbab45232fc1d37ef4a8d5a757c8a60389a7e0513054fbe1f77a`, `5fc9d14959635ae9504b42805c7e6ec855a40fbdb481f1368dd40f7eb3970be9` and `70ccab7c6433083be9280a351483f02eb920bdc30723432ea5d2a3b5a9d8e407`, none of which was installed. The last one was replaced after the owner chose, on 23 November 2026, to show history as a view of the existing page; this adds no new linkable page or AI Centre surface. Exactly 28 digest literals change from `2b84eb4ed17f74821083720aee6e1a3891866a8c773bac10bdb7dc601d7b6bc5`, the fingerprint currently on staging, and reversing those substitutions restores that registry byte for byte. The derived module-agent fingerprint is `858b7737441094921a9f6ef67ddc9a3f822876b7c3ec79ee51d8be97dfdb6f63` across 497 files. No provider transform, outbound field, purpose, endpoint or transport changed.

## Combined board release: reprocess selection, TP3 opening and Direct Superior save, 23 November 2026

The repository owner approved carrying forward the 28 existing approvals to exact source fingerprint `e74058784cbe5370d910818efeee36ea95c95cafc25c6dc8a2c54a4cbc7604e5` across 1,840 files. The standing re-binding approval dates from 12 November 2026 ("I approve fully on the rebinding and the AI approval, dont have to wait for my decision"). On 23 November 2026 the owner asked for these three board items to be combined and deployed to staging once the full gate is green.

The candidate is built on the recalculation history and run-group settlement candidate `13877b505` (fingerprint `24f28e5be3fdcd65bf2b19e3c7ad5b78423f0c84ca3bec0df7c472a8378b2dd1`) and adds:

- board item 6aee208b: Reprocess Required selection across every page, with Reprocess Required and Processed / No Change tabs (`core/payroll.ts`);
- board item 0af23331: the accepted TP3, or RM0 when there is none, as the previous-employer exemption opening for Recalculate Income Tax Value and live changed-history reprocessing, with an exemption ledger and bounds for held employees (`core/payroll-tax-basis.ts`, `core/payroll-tax-opening.ts`, `lib/payroll-tax-basis.ts`, `lib/payroll-tax-opening-tp3.ts`, `localization/country-pack.ts`, `localization/my/index.ts`, `localization/my/tax-basis-replay.ts`; owner decision recorded in ADR-0167);
- board item 8f959c7a: a Direct Superior save that reports its outcome without a redirect, refuses a repeat save, and shows From–To periods (`core/movement.ts`, `core/org.ts`, `lib/direct-superior-period.ts`);
- screen text for all three in the six `messages/*.json` files.

None of these files is a provider transform. Exactly 28 digest literals change from `24f28e5be3fdcd65bf2b19e3c7ad5b78423f0c84ca3bec0df7c472a8378b2dd1`, and reversing those substitutions restores that registry byte for byte. The staging installation currently carries `2b84eb4ed17f74821083720aee6e1a3891866a8c773bac10bdb7dc601d7b6bc5`. The derived module-agent fingerprint is `7fecc7bdb89bdd6c9ba7a2a994ef63a506515f20a643352c9e8d8d0d6ff6578a` across 497 files. No provider transform, outbound field, purpose, endpoint or transport changed.

## Payroll processing holds for income tax review (board 016276b7), 23 November 2026

The repository owner approved carrying forward the 28 existing approvals to exact source fingerprint `60de9d4eed6ec08738aa6189c52c0a725431bec26dc9d7d205294362238d079f` (owner, 12 November 2026: "I approve fully on the rebinding and the AI approval, dont have to wait for my decision"). Payroll processing now holds only the employees whose historical income tax inputs need review and processes the rest; their loan and claim reservations stay on the run, the run's processed event records them, and the existing selective reprocess adds them once corrected. No provider transform, outbound field, purpose, endpoint or transport changed.

## Individual Transaction import reads only the transaction sheet (board 0ec0ee00), 23 November 2026

The repository owner approved carrying forward the 28 existing approvals to exact source fingerprint `f02afb420e1c80b5ea1c9b980b283ab830cf2b847a5737395b405bc3c1ca16d7` (owner, 12 November 2026: "I approve fully on the rebinding and the AI approval, dont have to wait for my decision"). The background Individual Transaction upload now measures and decodes only the transaction sheet by its filled rows, so the template's reference sheets cannot make a small file "too large", and each refusal keeps its own message. Combined with board 016276b7 for the same staging release. No provider transform, outbound field, purpose, endpoint or transport changed.

## Combined staging release of boards 016276b7 and 0ec0ee00 (stage 1) on top of 13877b505, 23 November 2026

The repository owner approved carrying forward the 28 existing approvals to exact source fingerprint `84ff70c5c8614c16057714045f9489731ccf54a566d14c965863cefde56139da` (owner, 12 November 2026: "I approve fully on the rebinding and the AI approval, dont have to wait for my decision"). This fingerprint is the merge of the installed staging release 13877b505 (board a16382b4) with the two board changes recorded above; the owner asked on 23 November 2026 to release 016276b7 and 0ec0ee00 together. No provider transform, outbound field, purpose, endpoint or transport changed.

## Boards 016276b7 and 0ec0ee00 (stage 1) on top of the combined board release 933668246, 23 November 2026

The repository owner approved carrying forward the 28 existing approvals to exact source fingerprint `7a80c20699c9efa2bbda6428d9a781c85faee3e62fd34fbc55e82097165292e6` across 1,841 files (owner, 12 November 2026: "I approve fully on the rebinding and the AI approval, dont have to wait for my decision"). On 23 November 2026 the owner asked for this release to follow the combined board release (6aee208b, 0af23331, 8f959c7a), so the candidate merges that release's head `933668246` (fingerprint `e74058784cbe5370d910818efeee36ea95c95cafc25c6dc8a2c54a4cbc7604e5`) with the 016276b7 and 0ec0ee00 changes recorded above. The Reprocess screen keeps 6aee208b's Reprocess Required selection and adds 016276b7's "Process held employees" preselection beside it. Exactly 28 digest literals change from `e74058784cbe5370d910818efeee36ea95c95cafc25c6dc8a2c54a4cbc7604e5`, and reversing those substitutions restores that registry byte for byte. The derived module-agent fingerprint is `9ad2a94009050632aae6105ba2741bd6d3fdab1ce6687c0d5753e28df07ffc10` across 497 files. No provider transform, outbound field, purpose, endpoint or transport changed.

## Individual Transaction import of up to 10,000 rows, written in steps (board 0ec0ee00, stage 2), 23 November 2026

The repository owner approved carrying forward the 28 existing approvals to exact source fingerprint `54ebfd06a73be106c1f030d8bcbaad969d4972a521eeedb383085ab8db3bb011` (owner, 12 November 2026: "I approve fully on the rebinding and the AI approval, dont have to wait for my decision"). One Individual Transaction upload now holds up to 10,000 rows; the background worker writes and reverts them in short time-budgeted transactions (at most 250 rows each), records each row's outcome in an append-only table, shows progress, Stopped and Reverting in the Import Log, and pages its rows. No provider transform, outbound field, purpose, endpoint or transport changed.

## Boards 016276b7 and 0ec0ee00 (stages 1 and 2) on top of the combined board release 933668246, 23 November 2026

The repository owner approved carrying forward the 28 existing approvals to exact source fingerprint `07da881b237d62f550e8bcadd20d97787a8be85d0a58823e9bf2b2edab886385` across 1,841 files (owner, 12 November 2026: "I approve fully on the rebinding and the AI approval, dont have to wait for my decision"). On 23 November 2026 the owner asked for 0ec0ee00 stage 2 to be released together with stage 1 and 016276b7, so the candidate merges stage 2 (head `29742f90c`) into the release recorded in the previous section. Exactly 28 digest literals change from `7a80c20699c9efa2bbda6428d9a781c85faee3e62fd34fbc55e82097165292e6`, and reversing those substitutions restores that registry byte for byte. The derived module-agent fingerprint is `f7dfa96bf09e87dadf378e39d2346958294a32f124d07f8a759600f80c955db1` across 497 files. No provider transform, outbound field, purpose, endpoint or transport changed.

## Live request and job timing, combined with the transaction workbook download fix, 24 November 2026

The repository owner approved carrying forward the 28 existing approvals to exact source fingerprint `f5032e4a55bee1bc43d237356fed24b4103bce6f891af6ce44ff8e820a4a7e38` across 1,842 files (owner, 12 November 2026: "I approve fully on the rebinding and the AI approval, dont have to wait for my decision"; on 24 November 2026 the owner asked for this release to go to staging and to be released together with the transaction workbook download fix). The covered change is the background job worker recording how long each unit of work took (`core/bulk-job-worker.ts`, new `lib/bulk-job-timing.ts`): it adds the cumulative counters `workMs`, `units` and `queuedMs` to the job's own metrics and reads or sends nothing else. The workbook fix (`app/payroll/transaction-view/workbooks/page.tsx`) is outside the covered sources. Exactly 28 digest literals change from `07da881b237d62f550e8bcadd20d97787a8be85d0a58823e9bf2b2edab886385`, and reversing those substitutions restores that registry byte for byte. The derived module-agent fingerprint is `17091eaf845601c16f789d480e8dd0162f38d48cb4ab2fb8c5f6fa7b8acd6672` across 497 files. No provider transform, outbound field, purpose, endpoint or transport changed.

## Direct Superior periods from the card (board 8f959c7a revision 2) on top of staging candidate 63be38fc5, 24 November 2026

The repository owner approved carrying forward the 28 existing approvals to exact source fingerprint `1aa15b39f55a438fcf4aa293e0992c916e9cb192f83c44a06d6e19c95e44e77a` across 1,842 files (owner, 12 November 2026: "I approve fully on the rebinding and the AI approval, dont have to wait for my decision"). On 24 November 2026 the owner asked for this item to be deployed to staging once green and to merge the prepared staging candidate `63be38fc5` (fingerprint `f5032e4a55bee1bc43d237356fed24b4103bce6f891af6ce44ff8e820a4a7e38`) and gate now. The release adds Edit, clear-end-date and Remove for Direct Superior periods on the Personnel card (`core/direct-superior-periods.ts`, `core/movement.ts`, `core/hire-correction.ts`, `core/information-correction.ts`, `core/read.ts`, `lib/direct-superior-period.ts`, `lib/personnel-field-registry.ts`), one new server action classified `backlog:approve` in `lib/ai/agent-capability-inventory.ts`, and screen text in the six `messages/*.json` files. None of these files is a provider transform. Exactly 28 digest literals change from `f5032e4a55bee1bc43d237356fed24b4103bce6f891af6ce44ff8e820a4a7e38`, and reversing those substitutions restores that registry byte for byte. The derived module-agent fingerprint is `b60f97c5bbb197e3460a11b8434f4d599f9fe0ef8f1aa7bd7c767576952ac406` across 497 files. No provider transform, outbound field, purpose, endpoint or transport changed.

## Bank import time budget and recalculation opening digest on top of staging release d9db526a2, 24 November 2026

The repository owner approved carrying forward the 28 existing approvals to exact source fingerprint `e2c748cf6c4ca169c76c5e4cdd06dbb4cfabf0b8942d94b9032cdb9cc2e7f3ef` across 1,842 files (owner, 12 November 2026: "I approve fully on the rebinding and the AI approval, dont have to wait for my decision"). On 24 November 2026 the owner asked for both fixes to be deployed to staging once CI passes. The covered changes are `core/bank-import-worker.ts` (a Bank & Statutory import tick stops saving rows after a 10 s budget so the shared worker loop serves other jobs; every row keeps its own committed checkpoint) and `core/payroll-tax-basis.ts` (the locked recalculation opening reads its source-row digest through the new definer `app.payroll_tax_basis_source_digest`, migration 7170, which returns the same digest of the same rows set-wise). Neither reads, sends or changes any provider transform, outbound field, approved purpose or transport. Exactly 28 digest literals change from `1aa15b39f55a438fcf4aa293e0992c916e9cb192f83c44a06d6e19c95e44e77a` to `e2c748cf6c4ca169c76c5e4cdd06dbb4cfabf0b8942d94b9032cdb9cc2e7f3ef`; the module-agent source manifest is regenerated afterwards (`e992bdccba2959ca11c113c47ac902109a66d987058146a8e2409829a1388cb7`, 497 files). Staging only; no production authority.

## Bell recruitment personal to-dos in two small statements (PR 275) on top of staging release d9db526a2, 24 November 2026

The repository owner approved carrying forward the 28 existing approvals to exact source fingerprint `9d2c69260f61698c09ddf1b94d473763926d9db3b4b28c4b186f6def9e495efe` across 1,842 files (owner, 12 November 2026: "I approve fully on the rebinding and the AI approval, dont have to wait for my decision"). On 24 November 2026 the owner asked in this session for PR 275 to be re-bound here and submitted to the staging queue. The only covered change is `packs/recruitment/tasks.ts`: the shell bell's recruitment personal to-dos are now read in two small statements (the viewer's own to-do rows, then the names for only those rows) instead of one eight-branch union, under the same viewer row security. Its exports are unchanged, and `test/recruitment-bell-two-step.test.ts` proves the same items in the same order as the previous reader for every to-do kind and role. It reads, sends or changes no provider transform, outbound field, approved purpose or transport. The previous fingerprint was `1aa15b39f55a438fcf4aa293e0992c916e9cb192f83c44a06d6e19c95e44e77a` (base `d9db526a2`); the module-agent manifest was regenerated afterwards.

## Staging batch A (PRs 272, 274 and 275) on top of the bank import candidate d52ef1755, 24 November 2026

The repository owner approved carrying forward the 28 existing approvals to exact source fingerprint `3a8b8e9ece715b6a12896849ef07507dc6b7047f5ebc2427c26d89edd85994c8` across 1,842 files (owner, 12 November 2026: "I approve fully on the rebinding and the AI approval, dont have to wait for my decision"). On 24 November 2026 the owner asked in this session for PRs 272, 274 and 275 to be claimed and deployed to staging. The combined candidate merges onto staging batch 205's candidate `d52ef1755` (fingerprint `e2c748cf6c4ca169c76c5e4cdd06dbb4cfabf0b8942d94b9032cdb9cc2e7f3ef`). The only covered change it adds is PR 275's `packs/recruitment/tasks.ts`, described in the section above; PR 272 (Workbooks list and preparing poll) and PR 274 (Keycloak park script) touch no covered source. No provider transform, outbound field, approved purpose or transport changes. The module-agent manifest was regenerated afterwards.

## Staging batch B (PR 273, migration 7200) on top of staging batch A 7909f0c43, 24 November 2026

The repository owner approved carrying forward the 28 existing approvals to exact source fingerprint `c2e01058dccd063e2805efba5ba1ebf2145f2797a1f26eb82de6d61858e712fa` across 1,842 files (owner, 12 November 2026: "I approve fully on the rebinding and the AI approval, dont have to wait for my decision"). On 24 November 2026 the owner asked in this session for batch B with PR 273 to be deployed to staging after batch A. The only covered change is `core/payroll-view.ts`: the Transaction View History landing reads fence `payslip.batch_id` by the ids of the period's own batches (same company, period and Pay Cycle predicates under the same row security), so row security is evaluated only on that period's payslips. Its exports are unchanged except that the `ProcessedPayslipFilters` type is now exported, and its rows and order are unchanged. It reads, sends or changes no provider transform, outbound field, approved purpose or transport. The previous fingerprint was `3a8b8e9ece715b6a12896849ef07507dc6b7047f5ebc2427c26d89edd85994c8` (batch A); the module-agent manifest was regenerated afterwards.

## Background work in lanes (PR 278, ADR 0181 J1) on top of staging batch B 1e3388f25, 24 November 2026

The repository owner approved carrying forward the 28 existing approvals to exact source fingerprint `d7392a1aea035e3a45c244d0dd6b03065205ef139d2d53ab17a00e020e0c8bac` across 1,843 files (owner, 12 November 2026: "I approve fully on the rebinding and the AI approval, dont have to wait for my decision"). On 24 November 2026 the owner asked for the worker lanes to be switched on in staging ("switch on the worker lanes on staging", relayed to this session). The covered changes are `core/bulk-job.ts` (admission refuses a kind whose live lane worker does not advertise it), `core/bulk-job-worker.ts` (lane markers in the worker heartbeat, a per-worker heartbeat throttle), the new pure lane catalogue `core/bulk-job-lanes.ts`, and `db/capacity.ts` (dedicated lanes counted in the connection budget). None of these is a provider transform: they read, send or change no outbound field, approved purpose, endpoint or transport. Exactly 28 digest literals change from batch B's `c2e01058dccd063e2805efba5ba1ebf2145f2797a1f26eb82de6d61858e712fa` (base `1e3388f25`), and reversing those substitutions restores that registry byte for byte. The module-agent manifest was regenerated afterwards: `b7ee4c3efc295474a2931c43ec73603c761c5b560f59624f1196b9dd5de6d195` across 497 files.

## Database read cost Phase 1 (PRs 282 and 283, ADR 0181) on top of the PR 278 staging candidate c68d944da, 24 November 2026

The repository owner approved carrying forward the 28 existing approvals to exact source fingerprint `0f9b307f9c161da80ceffc38aabededaa43f455b5b3f08e5ec680c18db6740d1` across 1,843 files (owner, 12 November 2026: "I approve fully on the rebinding and the AI approval, dont have to wait for my decision"). On 24 November 2026 the owner asked in this session for Phase 1 to be submitted to the staging queue and deployed to staging. The candidate merges main `c9b21ece5` (PRs 277 and 281), the prepared PR 278 staging candidate `c68d944da` (fingerprint `d7392a1aea035e3a45c244d0dd6b03065205ef139d2d53ab17a00e020e0c8bac`), PR 282 and PR 283. The covered changes are `db/client.ts` (a `withTenant` read during a server render joins the render's read-only snapshot by default; PR 281's connection lifetime), `db/shared-read.ts` (the default join, its freshness rule and one more barrier refusal) and `lib/request-read-scope.ts` (registers the render scope), plus PR 283's `core/read.ts` (a set-based leave date breakdown read). None of these is a provider transform: they read, send or change no outbound field, approved purpose, endpoint or transport. Exactly 28 digest literals change from `d7392a1aea035e3a45c244d0dd6b03065205ef139d2d53ab17a00e020e0c8bac`, and reversing those substitutions restores that registry byte for byte. The module-agent manifest was regenerated afterwards: `1ce8faa23716351258aa4e129cbc39188708f11d26ecb68918d44d29d75c0eea` across 497 files.

The read join became opt-in before release (owner, 24 November 2026: "make the production default off"): `db/shared-read.ts` and `db/client.ts` changed again, so the 28 approvals move from `0f9b307f9c161da80ceffc38aabededaa43f455b5b3f08e5ec680c18db6740d1` to exact source fingerprint `491c2cd1b4517be569c6f39b01f24275d89dec3edb4938c21dc87007fa6d2c40` across 1,843 files under the same standing approval. The change only decides whether a read joins the render's read-only snapshot (`AIHR_DEFAULT_REQUEST_READ_JOIN=on`); no provider transform, outbound field, approved purpose or transport changes. Exactly 28 digest literals change, and reversing those substitutions restores the previous registry byte for byte. The module-agent manifest was regenerated afterwards: `3b9401fe81bc7833c7f1ef943a97bce5c3c8631aedc5a2b5670b8e28a8e181e2` across 497 files.

## Staging release 3 (PR 280 + PR 290, PR 279, PRs 286, 287, 288) on the board candidate 7348cff5f, 24 November 2026

The repository owner approved carrying forward the 28 existing approvals to exact source fingerprint `b1d2f9f232fecee95bec7c22d5c50c286d1be95b7d4977cf9c892ef1032855c4` across 1,844 files (owner, 12 November 2026: "I approve fully on the rebinding and the AI approval, dont have to wait for my decision"; owner, 24 November 2026, for this release: "Yes, run release 3"). Against the board candidate's fingerprint `45ed03dd503a8492cd2e16b150e8b744162fe80f9c217b5ff7fc8921278f92b8` the only covered source that changes is `core/payroll.ts` (PR 287: the payroll dashboard's `hasRuns` and newest-listed-period reads); no provider transform, outbound field, approved purpose or transport changes. This re-bind also supersedes PR 288's separate re-bind for PR 281's `db/capacity.ts` and `db/client.ts`, which the board candidate's approvals already cover. The module agent source manifest was regenerated afterwards (`c4e413da…` -> `ed368648ad6ed3608d2c7af7c2f6c9bfa7c6ec4d8cacbab0cf76e59166f14fd1`).

## Staging release 4 (PR 293) on staging release 3 41482ceb0, 24 November 2026

The repository owner approved carrying forward the 28 existing approvals to exact source fingerprint `fb1e3c824eddc32b4ba9a8b641e36ddd551529cc053fb1aa1e831ba795b7d8e4` across 1,845 files (owner, 12 November 2026: "I approve fully on the rebinding and the AI approval, dont have to wait for my decision"; owner, 24 November 2026, relayed by the staging coordinator and confirmed in this session: "Yes, deploy when green"). Against release 3's fingerprint `b1d2f9f232fecee95bec7c22d5c50c286d1be95b7d4977cf9c892ef1032855c4` the covered changes are:
- `core/bulk-job-worker.ts` and `core/bank-import-worker.ts`: the import worker's owner-connection steps (reservation, proof, lock, claim, job-state writes, unlock) now fail after 120 s;
- the new `core/owner-step-deadline.ts`, which holds that deadline;
- `pnpm-lock.yaml`: only the hash of the reviewed `patches/postgres@3.4.9.patch`, which fixes postgres.js `reserve()` across a closing connection.

None of these reads, sends or changes a provider transform, outbound field, approved purpose or transport. Exactly 28 digest literals change, and reversing those substitutions restores release 3's registry byte for byte. The module-agent manifest was regenerated afterwards (`ed368648ad6ed3608d2c7af7c2f6c9bfa7c6ec4d8cacbab0cf76e59166f14fd1` -> `974fc004eaf3e55467a245215b3797664728d8d232f8000ad6ee9e294a99e898`, 497 files). Staging only; no production authority.

## Set-based selective reprocess (PR 297, ADR 0181 J2) on top of staging release 4 66f8c20fe, 24 November 2026

The repository owner approved carrying forward the 28 existing approvals to exact source fingerprint `ce5a9daae93b8e5227bafc3f81163822f96d6e94fdd67ebf8fa657c4901f4c00` across 1,845 files (owner, 12 November 2026: "I approve fully on the rebinding and the AI approval, dont have to wait for my decision"; on 24 November 2026 the owner approved J2 for staging in this session: "Approve staging for J2 once checks are green"). The candidate merges PR 297 onto staging release 4's head `66f8c20fe` (fingerprint `fb1e3c824eddc32b4ba9a8b641e36ddd551529cc053fb1aa1e831ba795b7d8e4`). The covered changes are `core/payroll.ts` (a selective reprocess recalculates a group of ordinary employees through one pass of the existing payroll engine, `reprocessEmployeeGroupTx`, with the same checks, figures and per-employee records as the per-employee transaction) and `core/bulk-job-worker.ts` (a step outcome may end its chunk and add timing to the job's own metrics). Neither reads, sends or changes any provider transform, outbound field, approved purpose, endpoint or transport. Exactly 28 digest literals change from `fb1e3c824eddc32b4ba9a8b641e36ddd551529cc053fb1aa1e831ba795b7d8e4`, and reversing those substitutions restores that registry byte for byte. The module-agent manifest was regenerated afterwards: `68724281a3a7f7ae2a82b12a5be5102deb2b676cdaf3233f15d462099cbbc54a` across 497 files. Staging only; no production authority.

## Staging release 6 (7230 + 7240, PRs 296 and 300) on J2 3fe15c9cc, 25 November 2026

The repository owner approved carrying forward the 28 existing approvals to exact source fingerprint `8caf5fe35f1c570e2d1bdb94dc3c0034c6c17e41fd83d8e37961ab7103aa238f` across 1,845 files (owner, 12 November 2026: "I approve fully on the rebinding and the AI approval, dont have to wait for my decision"; on 24 November 2026 the owner approved release 6 for staging in this session: "Approve release 6"). The candidate merges the 7240 branch (which carries 7230) onto J2's head `3fe15c9cc` (fingerprint `ce5a9daae93b8e5227bafc3f81163822f96d6e94fdd67ebf8fa657c4901f4c00`). The one covered change is `core/company-refs.ts`: two declarations that the derived `access_department_closure` table's foreign keys into `department` go with the department on a company delete (`effect: 'part'`). It reads, sends and changes no provider transform, outbound field, approved purpose or transport. Exactly 28 digest literals change, and reversing those substitutions restores J2's registry byte for byte. The module-agent manifest was regenerated afterwards (`68724281a3a7f7ae2a82b12a5be5102deb2b676cdaf3233f15d462099cbbc54a` -> `f3cf65500985e0b4edd2aca9e88cb1258bac3bd4a46604c109e32d8b1b4ac494`, 497 files). Staging only; no production authority.

## Staging release 8 (7260, 7280, 7290, 7300, 7310, 7320 and PR 320) on release 7 006684945, 25 November 2026

The repository owner approved carrying forward the 28 existing approvals to exact source fingerprint `a983ac51b54a4e3f55d0ed4dd235fe09e039854e2f579509e2bc5cc9a892ab35` across 1,850 files (owner, 12 November 2026: "I approve fully on the rebinding and the AI approval, dont have to wait for my decision"; on 25 November 2026 the owner approved release 8 for staging in the integrating session: "Yes, deploy when green"). The candidate merges PRs 302, 305, the 7290 list candidate, 313, 315, the 7320 search candidate and 320 onto release 7's candidate `006684945` (fingerprint `af634800`). The 23 covered files that change are application read and write paths pulled in through imports (`core/read.ts`, `core/payroll.ts`, `core/payroll-tax-basis-read.ts`, `core/leave.ts`, `core/probation.ts`, `core/attendance.ts`, `core/claims.ts`, `core/contract-shared-tasks.ts`, `core/account-task-bundle.ts`, `core/employment-review.ts`, `core/employment-search.ts`, `core/org-chart-window.ts`, `core/replacement-request.ts`, `db/sql-arrays.ts`, `lib/pagination.ts`, `lib/request-memo.ts`, six `messages/*.json` locale files) and `lib/ai/agent-capability-inventory.ts`, which classifies one new server action (`refreshShellApprovalFactsAction`) as `internal:session_and_presentation`. No file under `lib/ai/providers/`, `lib/ai/provider-*` or any other provider root changes; no provider transform, outbound field, approved purpose, endpoint or transport changes. Exactly 28 digest literals change (`af634800…` -> `a983ac51…`); the one pending record is untouched. The module-agent manifest was regenerated afterwards (`5c48b40e…` -> `41b72769f972dd222a6e744b5abf120248e741def2b3ffc192e7268c6f80df1f`, 497 files). Staging only; no production authority.

## Staging release 8 r2 (adds PRs 327 and 328), 25 November 2026

The repository owner approved carrying forward the 28 existing approvals to exact source fingerprint `313b0ac0690ce9db8645630889ea5f1a0acca5a56d0d466b8733aafc521b71ae` (owner, 12 November 2026, as above; on 25 November 2026 the owner approved adding PRs 327 and 328 to release 8: "Add them to release 8"). The candidate adds PRs 327 (Employee Leave Record keyset paging) and 328 (Attendance month keyset paging) to the release 8 candidate re-bound at `a983ac51b54a4e3f55d0ed4dd235fe09e039854e2f579509e2bc5cc9a892ab35`. The covered files that change are `core/attendance.ts`, `core/leave-inquiry.ts`, `core/read.ts` and the six `messages/*.json` locale files: list paging and capped totals reached through imports. No provider root changes; no provider transform, outbound field, approved purpose, endpoint or transport changes. Exactly 28 digest literals change; the pending record is untouched. The module-agent manifest was regenerated afterwards (`41b72769f972dd222a6e744b5abf120248e741def2b3ffc192e7268c6f80df1f` -> `a5cc7de7f9b7493a675b88e778d7ca6ea2f1aec14ca3a60e97035482bf99bfb8`). Staging only; no production authority.

## Staging release 8 r3 (gate-fix members), 25 November 2026

The repository owner approved carrying forward the 28 existing approvals to exact source fingerprint `6edc9ba2caf1dd0002e819ba4c8f9edeb0ebc2fce4ebc95e3e7791c3ec40ef9a` (owner, 12 November 2026, as above; release 8 staging approval as above). After release 8 r2's gate, the members fixed their failures: Phase 4 renamed `keysetFetchLimit` to `keysetReadLimit` (`core/attendance.ts`, `core/read.ts`, `lib/pagination.ts`); the other fixes are test-only or migration SQL (7280's membership check). Those three covered files are the only covered changes since `313b0ac0690ce9db8645630889ea5f1a0acca5a56d0d466b8733aafc521b71ae`: list paging reached through imports. No provider root changes; no provider transform, outbound field, approved purpose, endpoint or transport changes. Exactly 28 digest literals change; the pending record is untouched. The module-agent manifest was regenerated afterwards (`a5cc7de7f9b7493a675b88e778d7ca6ea2f1aec14ca3a60e97035482bf99bfb8` -> `f99ed1659fe076a67fbf81bc625ab09efb45774451a1720984526d9be6081941`). Staging only; no production authority.

## Board batch 20261125 (PRs 329, 330, 331, 332) on release 8 r3 738a7df28, 25 November 2026

The repository owner approved carrying forward the 28 existing approvals to exact source fingerprint `0dbdd78cd95f91d49c0919a7957489edebc3403da9f309acc10a54c72d1cd508` across 1,852 files. The approvals are the owner's standing approval of 12 November 2026 ("I approve fully on the rebinding and the AI approval, dont have to wait for my decision") and, on 25 November 2026, the owner's approval of these four board items for staging in this session ("Yes, deploy to staging").

The candidate merges four board builds onto release 8 r3's candidate `738a7df28` (fingerprint `6edc9ba2caf1dd0002e819ba4c8f9edeb0ebc2fce4ebc95e3e7791c3ec40ef9a`):
- 7da649d3 r2: leaver pay ends on the employment end date;
- a1a80747: one Reprocess Required list, with tax readiness inside the job;
- 74a7a074: readable Audit Trail details;
- 8edeef41 r2: BIK/VOLA Normal or Additional remuneration through the existing PCB additional path.

31 existing covered files change, all application read, write, calculation and presentation paths reached through imports:
- core: `core/hire-employment-information.ts`, `core/movement.ts`, `core/org.ts`, `core/pay-components.ts`, `core/pay-formula-runtime.ts`, `core/payroll-audit/controls.ts`, `core/payroll-employment-eligibility.ts`, `core/payroll-individual-txn.ts`, `core/payroll-run-group-result.ts`, `core/payroll-tax-basis.ts`, `core/payroll-view.ts`, `core/payroll.ts`, `core/pcb-explain.ts`;
- lib: `lib/audit-format.ts`, `lib/employment-information-date-order.ts`, `lib/payroll-leaving-date.ts`, `lib/personnel-field-registry.ts`;
- localization: `localization/my/multicycle-worksheet.ts`, `localization/my/multicycle.ts`, `localization/my/payroll.ts`, `localization/my/tax-basis-replay.ts`, `localization/noncash-benefits.ts`;
- messages: six `messages/*.json` locale files, plus `messages/ai-centre/en.json` (the display wording of the `pay_after_last_day` audit finding);
- `lib/ai/agent-capability-inventory.ts`, which drops the removed `reviewReprocessTaxAction` server action.

One file is new to the covered set: `lib/audit-fields.ts`, a pure Audit Trail field-label registry.

No file under `lib/ai/providers/`, `lib/ai/provider-*` or any other provider root changes. No provider transform, outbound field, approved purpose, endpoint or transport changes.

Exactly 28 digest literals change (`6edc9ba2…` -> `0dbdd78c…`), and reversing those substitutions restores release 8 r3's registry byte for byte. The pending record is untouched. The module-agent manifest was regenerated afterwards (`f99ed1659fe076a67fbf81bc625ab09efb45774451a1720984526d9be6081941` -> `dcc31d0c31fec758b97548b508421b93791dc28c358b4b65701ce61cb10a9fdd`, 497 files). Staging only; no production authority.

## Staging release: Audit Trail company scope (PR 326, ADR 0182 Phase 1, migration 7360), 25 November 2026

The repository owner approved carrying forward the 28 existing approvals to exact source fingerprint `d6844c585d6f3d640b2a55babc7f2fbff5c2f2613ea6276a218cb631e87c9c62` (owner, 12 November 2026, as above; on 25 November 2026 the owner approved ADR 0182 Phase 1 and ordered this release before 7370). The candidate is rebased onto release 9 (`60189ca033503480af9b54e352d4cdfaf4330925`, bound at `0dbdd78cd95f91d49c0919a7957489edebc3403da9f309acc10a54c72d1cd508`). The only covered file that changes is `core/read.ts`: the Audit Trail reads (`auditWhere`, `auditAggregateTypes`) gain the company-scope predicate `auditCompanyScope()`, which narrows the rows a company-scoped administrator may read. Restoring release 9's `core/read.ts` alone reproduces `0dbdd78c…` exactly over the same 1,852 files. That is not a provider transform: no file under `lib/ai/providers/`, `lib/ai/provider-*` or any other provider root changes, and no outbound field, approved purpose, endpoint or transport changes.

Exactly 28 digest literals change (`0dbdd78c…` -> `d6844c58…`), and reversing those substitutions restores release 9's registry byte for byte. The pending record is untouched. The module-agent manifest was regenerated afterwards (`dcc31d0c31fec758b97548b508421b93791dc28c358b4b65701ce61cb10a9fdd` -> `8dd8000ce87f47f523f61f55c608ac10b5832c1b53675a845752c173d89010a5`, 497 files). Staging only; no production authority. The custom PCB candidate (7370), which installs after this one, must re-bind from this fingerprint.

## Staging release: custom PCB r2 on PR 326 (board d8dc0a8c, migration 7390), 25 November 2026

The repository owner approved carrying forward the 28 existing approvals to exact source fingerprint `903d3527b765c59c8c38afd4076a1058fe643a059e6036006122b4dda024ecd3` (owner, 12 November 2026, as above; on 25 November 2026 the owner asked for this item to be deployed to staging once its checks pass, after PR 326). The candidate merges PR 326's staging handback (`f34f6ff976a42d741d8ec85771579997de9389ae`, re-bound at `d6844c585d6f3d640b2a55babc7f2fbff5c2f2613ea6276a218cb631e87c9c62`) into the custom PCB build (migration renumbered 7370 -> 7390). The covered files that change are the same as the custom PCB entry above: `core/bank-statutory-import.ts`, `core/payroll.ts`, `core/pcb-explain.ts`, `core/reporting.ts`, `db/schema.ts`, `localization/country-pack.ts`, `localization/my/client.ts`, `localization/my/multicycle-worksheet.ts`, `localization/my/payroll.ts`, `localization/my/statutory.ts`, `localization/my/tax-selection-codes.ts`, `localization/my/tax-selection.ts` and the six `messages/*.json` locale files. No provider root changes; no provider transform, outbound field, approved purpose, endpoint or transport changes. Exactly 28 digest literals change; the pending record is untouched. The module-agent manifest was regenerated afterwards (`8dd8000ce87f47f523f61f55c608ac10b5832c1b53675a845752c173d89010a5` -> `7dbb81d5e5976846cd7987853eeebc7a8827ccf996b74a56fc1b10b44a799435`). Staging only; no production authority.

Amended the same day: the engine fix (localization/my/payroll.ts, custom branch returns through the Non-Resident statement; figures unchanged) moved the fingerprint `903d3527b765c59c8c38afd4076a1058fe643a059e6036006122b4dda024ecd3` -> `2551783d86266f2386d03fa94c700067cc7e41ebb40d567bd614eee7c21c7353` and the module-agent manifest `7dbb81d5e5976846cd7987853eeebc7a8827ccf996b74a56fc1b10b44a799435` -> `90d5c94bbf920c0c6f6fe4e74414f12ecf1e114f1747347b6b2263a50b9d6502`. Same 28 approvals, same carried-forward basis; no provider transform, outbound field, approved purpose, endpoint or transport changes. Staging only.

## Board build: Reprocess Required on the payroll list (a1a80747 r2, PR 337), after merging alpha 143bde4d5, 25 November 2026

The repository owner approved carrying forward existing provider approvals on staging releases without a further decision ("I approve fully on the rebinding and the AI approval, dont have to wait for my decision", 12 November 2026), where no provider transform, outbound field, approved purpose or transport changes. Built on alpha `143bde4d5dd7267486cd586999c2475f07db46c8` (bound at `2551783d86266f2386d03fa94c700067cc7e41ebb40d567bd614eee7c21c7353`). The covered files this build changes are `core/bulk-job-lanes.ts`, `core/payroll-run-outstanding.ts`, `core/payroll-view.ts`, `core/payroll.ts`, `db/schema.ts`, `lib/ai/agent-capability-inventory.ts`, `messages/en.json`, `messages/ms.json`, `messages/ta.json`, `messages/th.json`, `messages/vi.json`, `messages/zh.json`, `packs/payroll/index.ts`, `packs/payroll/service.ts`. No file under `lib/ai/providers/`, `lib/ai/provider-*` or any other provider root changes, and no outbound field, approved purpose, endpoint or transport changes.

Exactly 28 digest literals change (`2551783d…` -> `67a093cb2c923663ee5ab3ac120e58ff91c02967ce11db1a2434937201f0c22a`, 1853 files), and reversing those substitutions restores alpha's registry byte for byte. The module-agent manifest was regenerated afterwards (`90d5c94bbf920c0c6f6fe4e74414f12ecf1e114f1747347b6b2263a50b9d6502` -> `ac75235d895beb777044639594021f6ffa126abd0bc300c859e32daf6ca3a2bc`, 497 files). Staging only; no production authority. When this build is combined with other members, the combined candidate must re-bind from its own fingerprint.

## Board build: KWSP forms (66175cd2, PR 336), after merging alpha 143bde4d5, 25 November 2026

The repository owner approved carrying forward existing provider approvals on staging releases without a further decision ("I approve fully on the rebinding and the AI approval, dont have to wait for my decision", 12 November 2026), where no provider transform, outbound field, approved purpose or transport changes. Built on alpha `143bde4d5dd7267486cd586999c2475f07db46c8` (bound at `2551783d86266f2386d03fa94c700067cc7e41ebb40d567bd614eee7c21c7353`). The covered files this build changes are `core/reporting.ts`, `localization/my/epf-periods.ts`, `localization/my/reports.ts`, `messages/en.json`, `messages/ms.json`, `messages/ta.json`, `messages/th.json`, `messages/vi.json`, `messages/zh.json`. No file under `lib/ai/providers/`, `lib/ai/provider-*` or any other provider root changes, and no outbound field, approved purpose, endpoint or transport changes.

Exactly 28 digest literals change (`2551783d…` -> `b179dc5266fccd21ae8c5683b842664a6ce0ab900ef31bde65aea32056a6b7b4`, 1853 files), and reversing those substitutions restores alpha's registry byte for byte. The module-agent manifest was regenerated afterwards (`90d5c94bbf920c0c6f6fe4e74414f12ecf1e114f1747347b6b2263a50b9d6502` -> `a2bc3d6cac66bcdece4741a2663e69b60b6ae1c76e07663b8f7b5c48cc6a339b`, 497 files). Staging only; no production authority. When this build is combined with other members, the combined candidate must re-bind from its own fingerprint.

## Board build: Fixed Transaction View/Edit pop-up (cc8bd87f, PR 335), after merging alpha 143bde4d5, 25 November 2026

The repository owner approved carrying forward existing provider approvals on staging releases without a further decision ("I approve fully on the rebinding and the AI approval, dont have to wait for my decision", 12 November 2026), where no provider transform, outbound field, approved purpose or transport changes. Built on alpha `143bde4d5dd7267486cd586999c2475f07db46c8` (bound at `2551783d86266f2386d03fa94c700067cc7e41ebb40d567bd614eee7c21c7353`). The covered files this build changes are `core/pay-components.ts`, `lib/ai/agent-capability-inventory.ts`, `messages/en.json`, `messages/ms.json`, `messages/ta.json`, `messages/th.json`, `messages/vi.json`, `messages/zh.json`. No file under `lib/ai/providers/`, `lib/ai/provider-*` or any other provider root changes, and no outbound field, approved purpose, endpoint or transport changes.

Exactly 28 digest literals change (`2551783d…` -> `244c7aa6ff1b2d2ee75fe8da5e70ebca939c24a1e3edcf5a373b155d4e362334`, 1852 files), and reversing those substitutions restores alpha's registry byte for byte. The module-agent manifest was regenerated afterwards (`90d5c94bbf920c0c6f6fe4e74414f12ecf1e114f1747347b6b2263a50b9d6502` -> `a54056fec630e2834826bea3af1895e1f86bacf1c81ae3ce43b655512ebd1032`, 497 files). Staging only; no production authority. When this build is combined with other members, the combined candidate must re-bind from its own fingerprint.

## Board build: Combined staging candidate board batch 20261125b (PRs 335, 336, 337: cc8bd87f, 66175cd2, a1a80747 r2), 25 November 2026

The repository owner approved carrying forward existing provider approvals on staging releases without a further decision ("I approve fully on the rebinding and the AI approval, dont have to wait for my decision", 12 November 2026), where no provider transform, outbound field, approved purpose or transport changes. Built on alpha `143bde4d5dd7267486cd586999c2475f07db46c8` (bound at `2551783d86266f2386d03fa94c700067cc7e41ebb40d567bd614eee7c21c7353`). The covered files this build changes are `core/bulk-job-lanes.ts`, `core/pay-components.ts`, `core/payroll-run-outstanding.ts`, `core/payroll-view.ts`, `core/payroll.ts`, `core/reporting.ts`, `db/schema.ts`, `lib/ai/agent-capability-inventory.ts`, `localization/my/epf-periods.ts`, `localization/my/reports.ts`, `messages/en.json`, `messages/ms.json`, `messages/ta.json`, `messages/th.json`, `messages/vi.json`, `messages/zh.json`, `packs/payroll/index.ts`, `packs/payroll/service.ts`. No file under `lib/ai/providers/`, `lib/ai/provider-*` or any other provider root changes, and no outbound field, approved purpose, endpoint or transport changes.

Exactly 28 digest literals change (`2551783d…` -> `d87235c665920d8b17b29c7cdb78affeddf2aa89295bc662b32bd5552ad03c50`, 1854 files), and reversing those substitutions restores alpha's registry byte for byte. The module-agent manifest was regenerated afterwards (`90d5c94bbf920c0c6f6fe4e74414f12ecf1e114f1747347b6b2263a50b9d6502` -> `a894ac1cde9145ba8328dbba55a698b7c8af80ff4d7829d67f8848fb101629d5`, 497 files). Staging only; no production authority. When this build is combined with other members, the combined candidate must re-bind from its own fingerprint.

## Staging candidate: payroll read P1–F (PRs 338–342) + Personnel import page (PR 343) on the combined release 6dcd1350e, 26 November 2026

The repository owner approved carrying forward existing provider approvals on staging releases without a further decision ("I approve fully on the rebinding and the AI approval, dont have to wait for my decision", 12 November 2026), where no provider transform, outbound field, approved purpose or transport changes. Built on the combined staging release `6dcd1350e5` (bound at `d87235c665920d8b17b29c7cdb78affeddf2aa89295bc662b32bd5552ad03c50`) with payroll read F `0bd2e3a795d1611c5c72e96c3408525f4936629d` (P1–P4 below it) and PR 343 `cf42e0895c5f26a86179caa7f4c6cfcd271b2daf`. The covered files this candidate changes are `core/product-context/capability-catalogue.ts` (one classification entry for the new import-page catalogue reader `core/personnel-import-reference.ts`) and `core/profile-options.ts` (an optional caller transaction for the same reader). No file under `lib/ai/providers/`, `lib/ai/provider-*` or any other provider root changes, and no outbound field, approved purpose, endpoint or transport changes.

Exactly 28 digest literals change (`d87235c6…` -> `4f972e7c20767732e7535f5fed90cfc4b749a0548dd084af474a32c362fb1273`, 1854 files), and reversing those substitutions restores the combined release's registry byte for byte. The module-agent manifest was regenerated afterwards (`a894ac1cde9145ba8328dbba55a698b7c8af80ff4d7829d67f8848fb101629d5` -> `d4090ab8d2638215e2e82419d40fa45c39cb45e7e2c353b9b51e3c53ecc1ae6c`). Staging only; no production authority.

## Staging candidate: read-join carrier pool (PR 291) + People directory list-only filters (PR 323) on staging e221554b5, 26 November 2026

The repository owner approved carrying forward existing provider approvals on staging releases without a further decision ("I approve fully on the rebinding and the AI approval, dont have to wait for my decision", 12 November 2026), where no provider transform, outbound field, approved purpose or transport changes. Built on staging `e221554b508deeddbf25942009a6342cda6dd655` (bound at `4f972e7c20767732e7535f5fed90cfc4b749a0548dd084af474a32c362fb1273`) with PR 291 `e7fd719b08148f79163a20aee12fcd8763f626e9` and PR 323 `65d0b91f0bddc075d734ae9abb1a080e0ecfd94a`. The covered files this candidate changes are `db/client.ts` and `db/shared-read.ts` (the opt-in bounded read-join carrier pool, `AIHR_DEFAULT_REQUEST_READ_CARRIERS`, unset by default) and `lib/pagination.ts` (keyset paging helper used by the directory). No file under `lib/ai/providers/`, `lib/ai/provider-*` or any other provider root changes, and no outbound field, approved purpose, endpoint or transport changes.

Exactly 28 digest literals change (`4f972e7c…` -> `eebb15f3a89350adc49f860589180ed9a77f2cc524964eab8c9939539d34179d`, 1854 files), and reversing those substitutions restores staging's registry byte for byte. The module-agent manifest was regenerated afterwards (`d4090ab8d2638215e2e82419d40fa45c39cb45e7e2c353b9b51e3c53ecc1ae6c` -> `47536cf5dfaf7b976f6c7b316852382936269bd13b9ab89e84910bcd7eb68548`). Staging only; no production authority.

## Staging candidate: add company picker employer-only labels (e92e614cb) to the carrier pool + directory candidate, 26 November 2026

Same standing owner approval (12 November 2026), staging only. The picker merge changes covered files `core/read.ts` (`allowedCompanies` returns an `access` label, `role` or `employment`, for the company context; its callers are admin pages and routes and the company switcher, none under `lib/ai` or an assistant path, so no provider receives it) and the six `messages/*.json` files (two new switcher labels). No provider root, outbound field, approved purpose, endpoint or transport changes. Exactly 28 digest literals change (`eebb15f3…` -> `edf38e6326a76a844b33b25931521c7c506acd855b64af07bf75e64af246e0a9`, 1854 files); reversing them restores the previous registry byte for byte. Module-agent manifest `47536cf5dfaf7b976f6c7b316852382936269bd13b9ab89e84910bcd7eb68548` -> `3d15ce81c625e063ef30a2d176ad3c8f5cc2002322464330934484fcbe2476fb`.

## Release 4 gate fix: classify the People directory list route, 26 November 2026

Same standing owner approval (12 November 2026), staging only. Gate 45745276929 found PR 323's new read-only `POST app/personnel/list/route.ts` unclassified in `lib/ai/agent-capability-inventory.ts` (ADR-0151 §4.2). It is classified `internal:session_and_presentation`, like the read-only `app/admin/personnel/search/route.ts`: it returns the directory list for the signed-in session, writes nothing and is not an agent capability. No provider root, outbound field, approved purpose, endpoint or transport changes. Exactly 28 digest literals change (`edf38e63…` -> `9b23d429b8ab72cb4dfe31abee3e24904c9f79af8c58cc8d9bcbb5cd197d4816`); module-agent manifest `3d15ce81c625e063ef30a2d176ad3c8f5cc2002322464330934484fcbe2476fb` -> `70b5b1e2ee61e4a9e383291b4ce6e37bbebacece1c78b6b9480dd7e950c684a5`.

## Builder branch: board a1a80747 plan r3 (Skipped tab, Select all), on alpha `e221554b5`, 26 November 2026

The repository owner approved carrying forward existing provider approvals on staging releases without a further decision ("I approve fully on the rebinding and the AI approval, dont have to wait for my decision", 12 November 2026), where no provider transform, outbound field, approved purpose or transport changes. Branch `claude/reprocess-skipped-a1a80747-r3` changes covered payroll files in the transform closure (`core/payroll.ts`, `core/payroll-view.ts`, `core/payroll-tax-holds.ts`): the Reprocess screen's tabs, its Select all reader and the Payroll Process list's held count. No file under `lib/ai/providers/`, `lib/ai/provider-*` or any other provider root changes, and no outbound field, approved purpose, endpoint or transport changes.

Exactly 28 digest literals change (`4f972e7c…` -> `3dc018aa81dfe215895e42b383c061a76f1348655e72f10822cac172aa10e122`, 1854 files), and reversing those substitutions restores alpha's registry byte for byte. The module-agent manifest was regenerated afterwards (`d4090ab8d2638215e2e82419d40fa45c39cb45e7e2c353b9b51e3c53ecc1ae6c` -> `56838e0505a778d1881f4c7183d877b0a9827605dfaee36c37480a09234459c2`, 497 files). Staging only; no production authority. When this build is combined with other members, the combined candidate must re-bind from its own fingerprint.

## Staging candidate slot 5: board 66175cd2 r2 (PR 348) + a1a80747 r3 (PR 349) on release 4's candidate `bf3efac65`, 26 November 2026

Same standing owner approval (12 November 2026), staging only. The combined candidate merges `claude/kwsp-logo-66175cd2-r2` (`b1298c0af`, no covered source) and `claude/reprocess-skipped-a1a80747-r3` (`8cf474cc5`, covered payroll files `core/payroll.ts`, `core/payroll-view.ts`, `core/payroll-tax-holds.ts`) into release 4's candidate. The builder branch's own re-bind was discarded in favour of release 4's registry, then re-bound once from the combined fingerprint. No file under `lib/ai/providers/`, `lib/ai/provider-*` or any other provider root changes, and no outbound field, approved purpose, endpoint or transport changes.

Exactly 28 digest literals change (`9b23d429…` -> `dfe56f7653df603c7e7bfb6e9cfc62614720508b1fdbddced92903984597a590`, 1854 files), and reversing those substitutions restores release 4's registry byte for byte. The module-agent manifest was regenerated afterwards (`70b5b1e2ee61e4a9e383291b4ce6e37bbebacece1c78b6b9480dd7e950c684a5` -> `401004560b1b3bf40f91063253e2edcd7e751832bd5da4b171e0ee4109d29102`, 497 files). Staging only; no production authority. If release 4's final SHA changes, this candidate is rebuilt and re-bound from the new fingerprint.

Repair (same day, same standing approval): the full gate's read-cost ratchet refused two new page-number reads for whole-tab reads, which now take a ceiling instead. `core/payroll.ts` changed again, so the 28 digests move `3dc018aa…` -> `ed0d5b0f8f399a34521a227670faf6094939db1314d945802dc4ba4ffaee8a83` and the module-agent manifest `56838e0505a778d1881f4c7183d877b0a9827605dfaee36c37480a09234459c2` -> `df88fdac91b6aead1ec14552311898f5b7ee7568778b8bbb0ed0e531bdd15af4`. Staging only.

Slot 5 repair (same day, same standing approval): the candidate takes the Reprocess repair `a843aef24` (whole-tab reads take a ceiling; full gate 45755537880 read-cost ratchet). Re-bound from the combined fingerprint: 28 digests `dfe56f76…` -> `adafa2a8637e8ddcf99681b01591d161a2deabd192e3420c9e909ac0247847bc`; module-agent manifest `401004560b1b3bf40f91063253e2edcd7e751832bd5da4b171e0ee4109d29102` -> `ba9f24205fd7e464b276b8ad301bd27d320f97c8869698094786de11e7fe302e`. Staging only.

## Builder lane: board CP38 038c304b + bc6b5490 (with the CP38 part of 124a979e) on `48409be53`, 26 November 2026

Same standing owner approval (12 November 2026), staging only. Covered source changes on `claude/cp38-038c304b-bc6b5490`: `core/cp38.ts` (corrections always allowed and marked, inclusive Effective to, last-month amount, correction history, the company-wide list) and `lib/ai/agent-capability-inventory.ts` (three new human entry points classified `backlog:approve`: the Payroll tab's `deleteCp38Action` and the CP38 Deduction page's `saveCp38DialogAction` / `deleteCp38DialogAction`). No file under `lib/ai/providers/`, `lib/ai/provider-*` or any other provider root changes, and no provider transform, outbound field, approved purpose, endpoint or transport changes; CP38 amounts stay out of events and out of every AI surface.

Exactly 28 digest literals change (`adafa2a8…` -> `651b21131326ca627bfb7b9acc07abaf0763a9ee38733e8b95e81765885a6621`, 1854 files), and reversing those substitutions restores the base registry byte for byte. The module-agent manifest was regenerated afterwards (`ba9f24205fd7e464b276b8ad301bd27d320f97c8869698094786de11e7fe302e` -> `2b6101ce034d29070198d7ab8033e7efc6ce03791a712e32de5fc307f2677a89`, 497 files). Staging only; no production authority. The integrator re-binds from the combined candidate's own fingerprint at merge.

CP38 lane review commit, same standing approval, staging only: 28 digests `651b2113…` -> `86594dcb32d32f74ba7ed18d2487b3e9ae6d8213c045114667f864d934d147b4`; module-agent manifest `2b6101ce034d29070198d7ab8033e7efc6ce03791a712e32de5fc307f2677a89` -> `1c1938145484bcd06de620c82966321c8b53f9f430689ab2f9935a9501f6a13b`.

CP38 lane review test commit, same standing approval, staging only: 28 digests `86594dcb…` -> `34f8d5b8911c3571ecbcc88a588d1ae64fa5274572b6e0e1401d6de10c837ce3`; module-agent manifest `1c1938145484bcd06de620c82966321c8b53f9f430689ab2f9935a9501f6a13b` -> `a70727c6e6a08d0347691d116fc5d88f47d6fd829e0f61997579cb153a986f98`.

CP38 lane typecheck fix, same standing approval, staging only: 28 digests `34f8d5b8…` -> `3a96ca2795338c9d714b46a4ad62d95e33b8e74409d7df559c2ed817b5a5d9dd`; module-agent manifest `a70727c6e6a08d0347691d116fc5d88f47d6fd829e0f61997579cb153a986f98` -> `8092569b753525b3200d4d28dbbe4bfcfca17d4741368ef898bd70b1adda90f3`.

CP38 lane renumber 7510 -> 7540, same standing approval, staging only: 28 digests `3a96ca27…` -> `353ba186ee25332d5ad76f07d1a21259f35becbfa8c21d1829ca17506dd9ae12`; module-agent manifest `8092569b753525b3200d4d28dbbe4bfcfca17d4741368ef898bd70b1adda90f3` -> `08fd4fa6b4fcbf3955310635036199cfa87094eb07e08557d6df7692688a9c65`.

## Builder branch: board 124a979e (every payroll change flags Reprocess Required), on `48409be53`, 26 November 2026

Same standing owner approval (12 November 2026), staging only. Branch `claude/change-detect-124a979e` changes covered payroll and statutory files in the transform closure (`core/payroll.ts`, `core/pay-components.ts`, `core/payroll-individual-txn.ts`, `core/payroll-policy.ts`, `core/tax-relief.ts`, `core/tp3.ts`, `core/bulk-job-worker.ts`, `core/fixed-transaction-import-job.ts`, `localization/my/statutory.ts`, `localization/my/tax-selection.ts`, `app/admin/pay-components/actions.ts`): saves of fixed items, the Zakat election, tax settings, TP1/TP3 and the payroll policy now mark the processed runs they make stale. No file under `lib/ai/providers/`, `lib/ai/provider-*` or any other provider root changes, and no provider transform, outbound field, approved purpose, endpoint or transport changes.

Exactly 28 digest literals change (`adafa2a8…` -> `511082e9ccc15dcc02372916606080b34b702a22080b54a29eee8bb2701b1f12`, 1854 files), and reversing those substitutions restores the base registry byte for byte. The module-agent manifest was regenerated afterwards (`ba9f24205fd7e464b276b8ad301bd27d320f97c8869698094786de11e7fe302e` -> `5dec22287bb080043269fa2fdffd36d8d5f79cf33cc23e94db0607bdc1ed02de`, 497 files). Staging only; no production authority. The integrator re-binds from the combined candidate's own fingerprint at merge.

Repair (same day, same standing approval): focused run 45764705036 found the fixed-item edit marking months it left alone; `core/pay-components.ts` changed again. 28 digests `511082e9…` -> `a2400cc0ad560ac7a72e412b3522410cd7d403c2a7f750dc3242df637c16b0c8`; module-agent manifest `5dec22287bb080043269fa2fdffd36d8d5f79cf33cc23e94db0607bdc1ed02de` -> `dc6294c5749ab253b49b2099fe807ff907a69e7c9aa4617a7d6f3fa7676e4926`. Staging only.

Plan item 9 (same day, same standing approval): `core/payroll.ts`, `core/payroll-run-outstanding.ts` and `db/schema.ts` change for the pending recalculation marks (migration 7560, `payroll_recalc_pending`). No provider root, outbound field, approved purpose, endpoint or transport changes. 28 digests `a2400cc0…` -> `8fcf8cd712d09810c94e256c735d32e3d1a83bb88c98626705852fdfd8b30a66`; module-agent manifest `dc6294c5749ab253b49b2099fe807ff907a69e7c9aa4617a7d6f3fa7676e4926` -> `2699d8f19e82e54565cacf083bb471e116e906056895ac29fc31ea368b11c979`. Staging only.

Repair (same day, same standing approval): the consume statement in `core/payroll.ts` changed (run 45770342651). 28 digests `8fcf8cd7…` -> `deee6a8591d69032d794b130b16a773854f60412bf2c76ce8272a30d9d81204b`; module-agent manifest `2699d8f19e82e54565cacf083bb471e116e906056895ac29fc31ea368b11c979` -> `36623cbde33e03259ca5fb7f771f32e965fe93b7e84316297bd6c7831accc8ba`. Staging only.

Repair (same day, same standing approval): migration renumbered to 7560 and the consume filter fixed; `core/payroll.ts` and `db/schema.ts` changed. 28 digests `deee6a85…` -> `4549abcfefe9ad771ac9fcc87a459f39211cc4fc68f869a3c03bead024687b9e`; module-agent manifest `36623cbde33e03259ca5fb7f771f32e965fe93b7e84316297bd6c7831accc8ba` -> `f82e310fa7cd8362d5dcd3c9788d6ed3a18341a85657ea7497c0c41983238ae7`. Staging only.

## Builder branch: board 4ce2c481 (automatic group TP3), on base `48409be53`, 26 November 2026

Same standing owner approval (12 November 2026), staging only. Branch `claude/group-tax-4ce2c481` changes covered payroll files in the transform closure (`core/payroll.ts`, `core/payroll-tax-holds.ts`, `core/payroll-draft-tax-readiness.ts`, `core/payroll-tax-basis.ts`, `core/pcb-explain.ts`, `localization/my/multicycle-worksheet.ts`, `lib/payroll-tax-basis.ts`, the six `messages/*.json` files) and adds `core/payroll-group-tax-opening.ts` and `lib/payroll-group-tax-stamp.ts`: live PCB takes other group companies' earlier months as a previous-employer opening (totals only). No file under `lib/ai/providers/`, `lib/ai/provider-*` or any other provider root changes, and no outbound field, approved purpose, endpoint or transport changes.

Exactly 28 digest literals change (`adafa2a8…` -> `f3a7f921ef470477972a03abfe89f0f87ec54dff80528a2d6877e1aba42f88ff`, 1856 files), and reversing those substitutions restores the base registry byte for byte. The module-agent manifest was regenerated afterwards (`ba9f24205fd7e464b276b8ad301bd27d320f97c8869698094786de11e7fe302e` -> `be54a7b2feac9026cd8213bc4a6ad2979db840207f1026dfc62efde8070f7933`, 497 files). Staging only; no production authority. The integrator re-binds the combined candidate from its own fingerprint.

Re-bind (same day, same standing approval, staging only): the migration renumber 7520 -> 7550 touched a comment in `core/payroll-group-tax-opening.ts`, and earlier repairs on the branch changed only tests and SQL. 28 digests `f3a7f921…` -> `c18d6bab481b1477b9ef9ab55ef517a2a9bf59442c7c2b4480de70901eb7cfa7`; module-agent manifest `be54a7b2feac9026cd8213bc4a6ad2979db840207f1026dfc62efde8070f7933` -> `213eab27ff61a32c3801a218d5641a2089826e956dadc2d9a3b24e1b12ee79f7`. No provider root, outbound field, approved purpose, endpoint or transport changes.

## Integration: board build 038c304b + bc6b5490 + 124a979e + 4ce2c481, branch `claude/board-int-20261126`, 26 November 2026

Same standing owner approval (12 November 2026), staging only, no production authority. The three lane branches (CP38 `9f69e55f9`, change detection `c6d3e509e`, group tax `247684db8`) merge onto the board build base `4a3c24d00`; each lane's registry conflicted and the base side was taken, then re-bound once from the merged fingerprint. No provider root, outbound field, transform, purpose or approval scope changes.

Exactly 28 digest literals change (`353ba186…` -> `fa33375dcf5e1141a3947d9c1a151c96fbac401b7aba63365645d490a2dea3d6`, 1856 files), and reversing those substitutions restores the merged registry byte for byte. Module-agent manifest `08fd4fa6b4fcbf3955310635036199cfa87094eb07e08557d6df7692688a9c65` -> `4ff4bacf81caa71fd680109b069a6d0197d4c08baa8220dabe0bbac520d98e55` (497 files). Both manifests pass `--check`.

Re-bind (same day, same standing approval, staging only): Recalculate Income Tax Value now opens from the group exemption usage (`core/payroll-tax-basis.ts`, `lib/payroll-tax-basis.ts`, one new hold label in the six `messages/*.json`). 28 digests `c18d6bab…` -> `0721ceeb20615ada140067bcbe991a78bb6184c318e1f9e3d535b74925c9d08b`; module-agent manifest `213eab27ff61a32c3801a218d5641a2089826e956dadc2d9a3b24e1b12ee79f7` -> `76144be97cb5d049e960acc75e9715558604e2c1e98f3bae464fe0cb53d21905`. No provider root, outbound field, approved purpose, endpoint or transport changes.

Integration re-bind (same day, same standing approval, staging only): the group tax lane's recalculation repair (`52103edff`, `core/payroll-tax-basis.ts`) merges into `claude/board-int-20261126`; the lane's own registry conflicted and the integration side was taken, then re-bound from the merged fingerprint. 28 digests `fa33375d…` -> `788c34248d72ecca0ca5148ec1b95b71aa17d3a4331b750d3ba6c4b658530180` (1856 files); module-agent manifest `4ff4bacf…` -> `8ece5c24b8affeca6be16f485350d24cff52940799d2369d777b78f72d3a2fe7` (497 files). Both pass `--check`. No provider root, outbound field, transform, purpose or approval scope changes.

## Staging candidate: employee search fix 7530 on slot 5 (`c0f6cf5b9`), 26 November 2026

Same standing owner approval (12 November 2026), staging only. The search fix changes the covered files `core/read.ts` and `core/employee-choice.ts` (the People directory and employee picker ask the trigram candidates once per search, in their own statement, and pass the ids as a literal list) and adds `core/employment-search.ts`'s transaction helper. No provider root, outbound field, purpose or transport changes: the rows, fields and authorization of both reads are unchanged, and only how the search narrows them changes. Full gate 45789008639 refused the stale manifest.

Exactly 28 digest literals change (`adafa2a8…` -> `8b9b931c26317266bf52c7c1ebc15744044627e7d9b4b997f76b8fcda3efb706`, 1854 files), and reversing those substitutions restores slot 5's registry byte for byte. The module-agent manifest was regenerated afterwards (`ba9f24205fd7e464b276b8ad301bd27d320f97c8869698094786de11e7fe302e` -> `4c5f6071dbb1f5375e330ea659303382ca5d9af5b989a99be8e8543eddcd7e5f`, 497 files). `node scripts/ai-provider-data-source-manifest.mjs --check` and `node scripts/ai-agent-source-manifest.mjs --check` pass.

Search fix revision (same day, same standing approval): the production-copy timing showed that narrowing costs more than it saves for callers whose read is already cheap. `core/employment-search.ts` now skips the candidate call for a group-wide administrator, and the callers in `core/read.ts` and `core/employee-choice.ts` pass their session context to it. Rows, fields and authorization are unchanged. The 28 digests move `8b9b931c…` -> `49816797b8b8256d7be719698fa3780fe92ff6063c383f766503bef95fad0962` (1854 files), and reversing them restores the previous registry byte for byte. The module-agent manifest moves `4c5f6071…` -> `838d4e07b9ef11e56fe09f695eff6c66c8b9eb6636952968e7eb1f66c154a6c1` (497 files). Both `--check` commands pass.

Search fix revision 2 (same day, same standing approval): `core/employment-search.ts` also skips the candidate call when the caller's administrator or partner grants name every company asked, and the function answers small named scopes before any authority question. Rows, fields and authorization are unchanged. The 28 digests move `49816797…` -> `2e5edb27473c9a57ae2668dc769d46390078800cee4d10a158ac20c0599bd7d6` (1854 files), and reversing them restores the previous registry byte for byte. The module-agent manifest moves `838d4e07…` -> `00cca47c149e2457f81091b65af92406042ad450fd0a074b12c39169fd27fa99` (497 files). Both `--check` commands pass.

Integration re-bind with the search fix (same day, same standing approval, staging only): `24f38153f` (7530, `core/employment-search.ts`, `core/read.ts`) merges into `claude/board-int-20261126`; each side's registry conflicted, the board side was taken and re-bound from the merged fingerprint. 28 digests `788c3424…` -> `d81c06152009d8aee6c85f075edb256549ef051b9fbd385f54235a24d3f46439`; module-agent manifest `8ece5c24…` -> `0f59568d9a0148ba77cc4102f243918b1b72390c243b35831c0bca35b3466fee`. Both pass `--check`. No provider root, outbound field, transform, purpose or approval scope changes.

Re-bind for the CP38 Personnel field repair (same day, same standing approval, staging only): gate 45838783595's Personnel form inventory failure is fixed by registering `payroll.cp38_deduction.lastmonthamount` in `lib/personnel-field-registry.ts` and projecting it in `core/employee-master-projection.ts`, both covered. 28 digests `d81c0615…` -> `a8b941aa29f9a6dd8d638fdf4a8678e3143a8c48a02a56f75d45164a734f42f3`; module-agent manifest `0f59568d…` -> `ef4cdf2918b1406498938275d0ab9e7b864209147a4728fa3ce531d063bef8e2`. Both pass `--check`. No provider root, outbound field, transform, purpose or approval scope changes; the new field is the employee's own CP38 schedule value, under the existing CP38 descriptors' sensitivity (payroll) and ESS visibility.

Re-bind (same day, same standing approval, staging only): the last-month field descriptor gains form.required.record in `lib/personnel-field-registry.ts`. 28 digests `a8b941aa…` -> `117adc0ac033879469beb6990498900c12b6947aabb77e81a10132b514fd03e6`; module-agent manifest `ef4cdf29…` -> `4c75007dd713e568c9e402f9510bd932c2b2fba8b6fbba628393e21bd06164c2`. Both pass `--check`. No provider root, outbound field, transform, purpose or approval scope changes.

Board release 9a, 26 November 2026 (standing pre-approval for staging re-binds, owner 12 November; no transform, field or purpose change): board items 1ebba97e (payslip Net Pay band), 8fa0a31d (System Configuration and Security Center menu split) and 289634a6 (imported Non-Payable lines in Transaction View, tax-correction-replaced notice) change covered sources: message catalogues, `core/payroll-tax-basis-read.ts`, `core/payroll.ts`, `core/payroll-history-import.ts` and `core/payslip-imported-lines.ts`. Display and outcome text, plus one payslip statutory key (`taxBasisSupersededCorrections`: month and import date of a superseded Income Tax Correction) that no AI module reads; provider-bound rows, fields, recipients and authorization are unchanged. The 28 digests move `2e5edb27…` -> `d3e53b3c952ece2702b14c6d1cd937964397c0517e6d5d7ee0f8dd402bb6fb4a` (1855 files), and reversing them restores the previous registry byte for byte. The module-agent manifest moves `00cca47c…` -> `b4ead5cffca90c872888aa96d60b0030781aeb322d1dc1ab54e73babaf5b6f54` (497 files). Both `--check` commands pass. Recomputed at freeze if the base moves.

Combined staging slot 9 (owner "combine it", 26 November 2026; same standing approval): board item 5084d02e (Form TP3 Excel import) joins 9a and changes covered sources `core/tp3.ts`, `core/bulk-job-lanes.ts`, `lib/bulk-job.ts`, `lib/permissions.ts`, `core/product-context/capability-catalogue.ts`, `lib/product-context/destinations.ts` and the message catalogues. It adds a Form TP3 import kind, its screens and a scoped Import Log read; no provider-bound row, field, recipient, purpose or transform changes, and the Import Log is not an AI link target. The 28 digests move `d3e53b3c…` -> `6c854b64f7ec52855f840f52b5b2ea5b0facf277f0e68dc836b1307bcca4a9f8` (1855 files), and reversing them restores the previous registry byte for byte. The module-agent manifest moves `b4ead5cf…` -> `9b3b0e61b7c744e9d86151819c1a9fafdf7ff12e72e68c4f3aa699afe8290acf` (497 files). Both `--check` commands pass.

## Combined staging release 7 + 9a + 9b (owner, 26 Nov 2026: "combine the remaining 3 slots, 7, 9a and 9b into 1 release"), branch `claude/board-combined-20261126`

Same standing owner approval (12 November 2026), staging only, no production authority. The board build `39f6e4d67` (038c304b, bc6b5490, 124a979e, 4ce2c481, on the search fix `24f38153f` and main `7310d6540`) merges the Open board items integration `9d265d921` (1ebba97e, 8fa0a31d, 289634a6, 5084d02e); each side's registry conflicted, the board side was taken and re-bound once from the combined fingerprint. 28 digests `117adc0a…` -> `5a22844587dc16ce6114bcc20ad24b0d277dde3f7f1fb638c73a71dc65819fe7`; module-agent manifest `4c75007d…` -> `20fe8751684f1842732dae4f2247ea5cc5a40a926d5f60fe446de8c4c3d1c363`. Both pass `--check`. No provider root, outbound field, transform, purpose or approval scope changes; the four Open board items' covered-source notes above keep their reasoning, with their digests superseded by this one.

Re-bind (same day, same standing approval, staging only): the three Form TP3 import server actions are classified in `lib/ai/agent-capability-inventory.ts` (check = backlog:confirm, confirm = backlog:approve, read = backlog:automatic, as the other import actions). Provider-data digest `5a228445…` -> `0dc1d21d58b4a4738eb74d9ca6ba347ef6fb62c4e5dd494c0c6ce91a70902bed` (28); module-agent manifest `20fe8751…` -> `a2bda68039a74769f6fbf64ffdacb57af6f96f21601a0a039755121eef406255`. Both pass `--check`.

Planning cost, slot 8 rebuilt on the combined staging release `3539e91e9` (27 November 2026, same standing approval: owner 12 November 2026, "Once done, release to staging, coordinate with the other sessions. And I approve fully on the rebinding and the AI approval, dont have to wait for my decision"; staging only): PR 347 sends five large read statements as named prepared statements (`db/prepared-read.ts`), at most a few texts per statement per process, and lets the account task statement use its generic plan (`plan_cache_mode`, transaction-local). Covered sources changed: `db/client.ts`, `db/shared-read.ts`, `db/prepared-read.ts` (new), `core/account-task-bundle.ts`, `core/pre-salary/before-payroll-bundle.ts`, `core/loops/payroll-freshness.ts`, `packs/recruitment/tasks.ts`. Statement texts, parameters, rows and their order, fields, authorization, provider transforms, outbound fields, purposes and transports are unchanged; only the driver's statement mode and the planner's plan choice differ (equivalence: `test/planning-cost-prepared-reads.test.ts`). The 28 digests move `0dc1d21d…` -> `7ca6af9d0a7894fe91d29695f9f9459171eaac67138339e38b9ad594fa72178f` (1858 files), and reversing them restores the previous registry byte for byte. The module-agent manifest moves `a2bda680…` -> `d370d9688998698dd6eec473ee41c192bec8cd26891bbddf4ec3bd66859fb31b` (497 files). Both `--check` commands pass.

Board re-plan release on staging `88259a89b` (27 November 2026, same standing owner approval of 12 November 2026; staging only, no production authority): board 8fa0a31d revision 2 (System Configuration and Security Center as fly-out modules), the CP38 follow-ups (038c304b revision 2, same plan on 5084d02e revision 2), PR 354 (test-only read budgets) and PR 350 (login remembered workspace), re-bound once from the combined fingerprint. Covered sources changed: `core/cp38.ts` (new read-only export reader `readCp38Export`, same population and authorization as the CP38 list), `lib/personnel-field-registry.ts` and `messages/*.json` (CP38 date label wording only: "Start Date", "End Date (Last Date to Pay)"), `lib/security-center-navigation.ts` (menu order constant only). Field keys, values, authorization, provider transforms, outbound fields, purposes and transports are unchanged. The 28 digests move `7ca6af9d…` -> `b5308ff8363557d88a1c6a1eb39f7b9be834cbab79346f79933ef7b3c7be3c18` (1858 files); the module-agent manifest moves `d370d968…` -> `86fd5eeb6f5bb32a2dc9cf5ac885bebf4c14b0f3449e6b1d42221bd4a23f489e` (497 files). Both `--check` commands pass.

## Staging candidate: slow-page fixes on main `240adad5c`, 27 November 2026

Same standing owner approval (12 November 2026), staging only. The candidate changes the covered files `core/payroll-view.ts` (the Payroll list's outstanding counts probe each distinct run and employee once), `core/read.ts` (the Audit Trail's type and actor filter lists skip-scan by index) and `core/employment-payment-method.ts` (the payment method projection is one aggregate per employment). Rows, fields and authorization are unchanged, and no provider root, outbound field, purpose or transport changes: the same rows are read under the same row security.

Exactly 28 digest literals change (`b5308ff8…` -> `ba63e7f3fda88fca6cfe6a8d1d7bf8aa40646a0eb3660fb6727e035bd1d263c9`, 1858 files), and reversing those substitutions restores main's registry byte for byte. The module-agent manifest was regenerated afterwards (`86fd5eeb…` -> `8b201628fdb67554035b6388a3bc83f327ddf13fe90be7be011e53591eaf442d`, 497 files). Both `--check` commands pass.

Re-bind on the same staging candidate (28 November 2026, same standing approval, staging only): `messages/*.json` gain one Pay Items label, `payComponents.inputType_formula_builder`, in all six locales. It reuses each locale's existing reviewed "Pay Formula Builder" wording (`kind_formula_builder`), and fixes a missing-label log on the Pay Items list. No field, value, authorization, provider transform, outbound field, purpose or transport changes. Exactly 28 digest literals change (`ba63e7f3…` -> `2227d4975e191df722cab6d860eba8a45be28c6d58db6f4301d5fb1fca7b78f3`, 1858 files), and the module-agent manifest moves `8b201628…` -> `7daa2c0916b149354c996b0b81713a15cd249929be9e605589da8608922b0b86` (497 files). Both `--check` commands pass.

## Staging candidate: 27 November board batch on main `8524f49c4`, 28 November 2026

Same standing owner approval (12 November 2026), staging only, no production authority. The candidate combines board items 8a3de8ae and 7aaff171 (PR 356), d9ded29c (PR 357), 03cb9b74 (PR 358), 2c1b2fba (PR 359), 0735d1b7 (PR 360) and 4197534a (PR 361). Covered sources change for screen, read and owner logic (payroll tax basis and noncash base, attendance workflow, employee draft, overtime patterns, bulk-job kinds, permissions, the Personnel field registry, message catalogues). Two AI-adjacent changes were reviewed. `core/assistant-actions/employee-draft-activation-source.ts`: the draft activation review accepts `paymentMethod`, now required on drafts, and hands any draft with emergency contacts, qualifications, pay items, cost allocations or a photo to the native screen. Its review renders on the human review page (`/assistant/employee-drafts`); it is not a provider transform. `lib/ai/agent-capability-inventory.ts` classifies the new Security Center, Approval Workflow and Overtime Pattern actions as handoff or backlog only, so no new AI tool is introduced. Provider roots, outbound fields, transforms, purposes and transports are unchanged.

Exactly 28 digest literals change (`2227d497…` -> `fa9b090ed99acb93ddb2930ad4492ab5c83e16167ddd6c856be69cc50ef98acb`, 1860 files), and reversing those substitutions restores main's registry byte for byte. The module-agent manifest moves `7daa2c09…` -> `d1bc0f344d1abfeab236d9cf397701883e7501bcea341e34666b17dc582a3036` (497 files). Both `--check` commands pass.

Re-bind on the same candidate (28 November 2026, same standing approval, staging only): `lib/ai/agent-capability-inventory.ts` classifies the Draft Employee photo actions `uploadDraftPhotoAction` and `removeDraftPhotoAction` as `backlog:approve`, like `saveDraftAction`, so no AI tool is introduced. The 28 digests move `fa9b090e…` -> `8f5bd5cbe9c6197ce861b21017f66ff856c59b3ccf6da1bc384b09c62e72c9a4`, and reversing them restores the previous registry byte for byte. The module-agent manifest moves `d1bc0f34…` -> `0c2210b4b908b1afcd804430aa33da7f5a9ca3cf80be6983840ede935f811ba7`. Both `--check` commands pass. No provider root, outbound field, transform, purpose or transport changes.

Re-bind after gate 46111569924 (28 November 2026, same standing approval, staging only): `lib/product-context/destinations.ts` lists the four new admin pages (`/admin/users/duplicates/email`, `/identity`, `/merge`, `/admin/users/invitations/batch`) in the linkable page index, with the admin audience and no module, as each page's guard derives. This is page-index data only: no field, value, authorization, provider transform, outbound field, purpose or transport change. The 28 digests move `8f5bd5cb…` -> `7f244ba0a7d379369e2fecfd11dd8e0247cddf09a5cb6ff117f4d6d265206cc6`, and reversing them restores the previous registry byte for byte. The module-agent manifest moves `0c2210b4…` -> `6101f618a3a591e77e775ae3f475ed6574a1f2247b5e1042387f67d89a01fe53`. Both `--check` commands pass.

Re-bind for board 5f2c842d (30 November 2026, same standing approval, staging only; the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision"): `core/pay-components.ts` changes only when removing a Fixed Transaction is refused. A closed pay run now blocks removal only if its payslip actually used the item. The rule adds a new typed refusal (`FixedTransactionUsedInClosedRunError`, a subclass of `FixedTransactionPaidError`) and names the pay item in the `employment-pay-component.archived` event payload. The `messages/*.json` catalogues gain two Fixed Transaction strings and reword one hint. The assistant's fixed-item archive action calls the same native service, so it inherits the rule. Its review, digest and receipt are unchanged. No provider root, outbound field, transform, purpose or transport changes. The 28 digests move `7f244ba0…` -> `459cf2853cc345dce27ab823746513e56adde2adfcea140106fab704a62f190e` (1860 files), and reversing them restores the previous registry byte for byte. The module-agent manifest moves `6101f618…` -> `d2a5b97b16a18f90a7db4d10b573f7ef31e2eeb431beab559221b104f249aa50` (497 files). (Superseded intermediate binding `3a2146cc…` on commit 9a70682b4 was replaced after a focused test caught a NULL-handling bug in the same function; no provider-facing change.) Both `--check` commands pass.

Re-bind for Reward Desk v42 stage 1 (boards f25224d0, 2a0572ae, 343ae9cf; PR 366 merged with main 9eb4c7737) (30 November 2026, staging only; the owner confirmed it in the Reward Desk session on 30 November 2026, asked "May I re-bind them on the staging candidate?" and answered "Yes, re-bind", under the standing approval of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision"). Covered sources change for Rewards presentation only: the Reward Desk menu, Home, Cycle readiness (migration 7630 and `packs/rewards/readiness*.ts`), the Company CEO / BU CEO labels in the Rewards message catalogues, and the Rewards task rows. Those rows gain the company name and the step's calendar due date (`packs/rewards/service.ts` pendingRewardReviews, returnedRewardUnits and the account task bundle; `PackTaskItem.reward`). The AI paths that read pending tasks (`core/product-context/approval-queue.ts`, `core/digest/daily-digest.ts`) use only each task's kind, link and id, so no new field reaches a provider. `lib/ai/agent-capability-inventory.ts` classifies the two Cycle readiness actions as `backlog:approve`. No provider root, outbound field, transform, purpose or transport changes. The 28 digests move `459cf285…` -> `0a43ac9834c2dfabbbeb3a95f7a47b3dce01f6f3283047d98ceb47233ad5db9d` (1861 files), and reversing them restores the previous registry byte for byte. The module-agent manifest moves `d2a5b97b…` -> `45a3b12748b4bd9d23124e30917cd7e6e6b7239f22a4ee73e5b03ad17ceae59e` (497 files). Both `--check` commands pass.

Re-bind for the grid review completion fix (30 November 2026, found during board 9f987772, same standing approval, staging only; the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision"): `packs/rewards/service.ts` moves the completion of a review created from an approved plan (confidentiality floors, OneHR results, architecture, governance row with its projection, PAT basis and digest, and the `reward-unit.created` stamp) into one exported function, `completePlannedRewardUnitTx`, which `createRewardUnitTx` and the Review Plans job (`packs/rewards/review-plans-job.ts`) both call. Values written are unchanged for the existing path; grid-created reviews now receive them too. No provider root, outbound field, transform, purpose or transport changes. The 28 digests move `459cf285…` -> `51deac706e6b571e65e3af8f70cf679aa1a322518d0f1486e67046aca7d752ec` (1860 files), and reversing them restores the previous registry byte for byte. The module-agent manifest moves `d2a5b97b…` -> `ba39e3de488134b69d95ffa92e4b5047b3adae989c335e43348ca1b30cc84740` (497 files). Both `--check` commands pass.

Re-bind for staging release 1 of 30 November 2026 (board 2f9404ea with the grid review completion fix; same standing approval, staging only; the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision"): `core/org.ts` and the new `core/reporting-line-blocker.ts` change only the refusal a termination gets when a later reporting line is still open. It now names every blocking line (whose line, what created it, its own start date), and another employee's code and name appear only when the actor may view that employee. The `messages/*.json` catalogues gain the refusal strings. No provider root, outbound field, transform, purpose or transport changes. The 28 digests move `51deac70…` -> `d015dc62b2ff8f97245281e29d2e601d6d89f1f609fbe158131e94e5183a0cc3` (1861 files), and reversing them restores the previous registry byte for byte. The module-agent manifest moves `ba39e3de…` -> `faa387099efb07ba11c321dcb1651703fb0e649d10bc8c9e3415e9a1cd4d58b3` (497 files). Both `--check` commands pass.

Re-bind for Reward Desk v42 stage 1 after merging main cb8e4c1a6 (staging release 1: board 2f9404ea and the grid review completion, PR 370) (30 November 2026, staging only; the owner's confirmation in the Reward Desk session, "Yes, re-bind", recorded above). The merge combines both sides' covered sources; no provider root, outbound field, transform, purpose or transport changes beyond those recorded for each side. The 28 digests move `d015dc62…` -> `adcffd4b84a82ec33d68db0e6863ee3018532c3083a55b02eb18c1157de92c26` (1862 files), and reversing them restores main's registry byte for byte. The module-agent manifest moves `faa38709…` -> `064a23644ce7301162be9ab9a1ee8d2cd7c4a9409f6ed168a295cd554d617ff9` (497 files). Both `--check` commands pass.

Re-bind for board d8da094f (30 November 2026, same standing approval, staging only; the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision"): `core/payroll.ts`, `core/pay-formula-runtime.ts` and `lib/payroll-basic.ts` now pay a month with more than one Basic Salary rate part by part for every monthly-rated employee, and stamp the parts on `payslip.statutory.basicSegments`. `core/payroll-policy-config.ts` stops persisting the retired `salaryIncrementProration` key, and `db/schema.ts` changes a comment only. The `messages/*.json` catalogues lose two policy-switch strings and gain one policy note and two Transaction View breakdown strings. No provider root, outbound field, transform, purpose or transport changes. The 28 digest literals move `7f244ba0…` -> `d522ef8cb753a7be10644680ee0cee40a33bc4c5c6627e57140735bd35e2720e` (1860 files), and reversing those substitutions restores main's registry byte for byte. The module-agent manifest moves `6101f618…` -> `1386e3e2aa9e9d6b9fd85042aeb533b02bd50b7a37c5314ae2ddcb5b41b2a3c8` (497 files). Both `--check` runs pass. No production authority.

Re-bind on the same d8da094f branch (30 November 2026, same standing approval, staging only): `lib/payroll-basic.ts` and `core/payroll.ts` now decline the split, keeping today's single-rate figure, when the salary records in the paid window leave a day uncovered or cover one twice. The payroll compensation read adds `valid_to` for that check. The HR payslip screen also shows the date ranges, but that file is not a covered source. No provider root, outbound field, transform, purpose or transport changes. The 28 digest literals move `d522ef8c…` -> `8d7d6afac3be72b4d9b158a11d6fd476ab377d2f06d31926d096773b232b9497` (1860 files), and the module-agent manifest moves `1386e3e2…` -> `394a9ce2c38b3fad8f3e2903d7944a9992797f9083a88b9e3508e478ee62772f` (497 files). Both `--check` runs pass. No production authority.

Re-bind after merging main `414bf08ca` (board 5f2c842d, PR 364) into the d8da094f branch (30 November 2026, same standing approval, staging only): the covered sources are main's plus this branch's d8da094f changes described above, and nothing else changed. No provider root, outbound field, transform, purpose or transport changes. The 28 digest literals move from main's `459cf2853cc345dce27ab823746513e56adde2adfcea140106fab704a62f190e` to `05ade62616148a59fc4acf1b2fac317575fce28d48b56e5fcdd7f18fd73d7ed2` (1860 files), and reversing those substitutions restores main's registry byte for byte. The module-agent manifest moves from main's `d2a5b97b…` to `3b55432a106af9d2b8559c47a16e3173f456f6a526d45c9bd21691aa10bb4f35` (497 files). Both `--check` runs pass. No production authority.

Re-bind after merging main `cb8e4c1a6` (staging release 1: board 2f9404ea, PR 369, with the grid review completion fix, PR 370) into the d8da094f branch (30 November 2026, same standing approval, staging only): the covered sources are main's plus this branch's d8da094f changes described above, and nothing else changed. No provider root, outbound field, transform, purpose or transport changes. The 28 digest literals move from main's `d015dc62b2ff8f97245281e29d2e601d6d89f1f609fbe158131e94e5183a0cc3` to `008093166296947608eee12b1ff20c9ab7ea2b3dc4f709e80444dabcc23e843e` (1861 files), and reversing those substitutions restores main's registry byte for byte. The module-agent manifest moves from main's `faa38709…` to `ffa3ab690bcc825a0c0dd0de511113bae2d30e346f54d57ab2da98190e674b07` (497 files); the only covered file that differs from main is the approvals registry itself. Both `--check` runs pass. No production authority.

Re-bind for Reward Desk v42 stage 1 after merging main 8a85b4389 (board d8da094f, the Basic salary split) (30 November 2026, staging only; the owner's "Yes, re-bind" in the Reward Desk session, recorded above). The merge combines both sides' covered sources. It changes no provider root, outbound field, transform, purpose or transport beyond those recorded for each side. The 28 digests move `00809316…` -> `7cc69e1005087f72e1077d3dfb1255b95bf8f6022297daed49b3eecc1a4b4fd3` (1862 files); reversing them restores main's registry byte for byte. The module-agent manifest moves `ffa3ab69…` -> `d7e7620fdf8de67b068038a3094f7eb3bad8ea8b3357966cd0647ba9be8bf09b` (497 files). Both `--check` commands pass.

Re-bind for board 9f987772 (30 November 2026, same standing approval, staging only; the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision"): CTRO and HR Admin create unit reviews from the Review Plans grid without a seat. `packs/rewards/service.ts` completes every planned review through the owner definers of migration 7710 and lists the creator's reviews in Review Set-up, view only. `packs/rewards/review-plans-job.ts` and `review-plans-model.ts` admit the new creators, skip the own-pay and no-Group-Rewards rows and record one change-log row and notice per run. `packs/rewards/access-policy.ts` shows Review Set-up to a creator. `packs/rewards/architecture-source.ts` exports its schema. `packs/rewards/plan-configuration.ts` loses the unreachable plan-page creation path. `core/notification-registry.ts` words the run notice. The `messages/*.json` catalogues gain six strings. No provider root, outbound field, transform, purpose or transport changes. The 28 digests move `51deac70…` -> `b39fdd0eb82a76c6254aa8819884be510e63c2956d867beec18f474c24f2784f` (1860 files), and reversing them restores the previous registry byte for byte. The module-agent manifest moves `ba39e3de…` -> `31c217ac78e9c8c4a13bde11d99daec96528809a2cd50ba076210d691a2fbaa9` (497 files). Both `--check` commands pass.

Re-bind for staging release 2 of 30 November 2026 (boards e742b5d2 EPF rounding method, 15c75a96 External user edit and delete, 9f987772 CTRO and HR Admin create unit reviews; same standing approval, staging only; the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision"): the combined candidate adds a company EPF rounding choice read by the deterministic EPF calculation in `localization/my/payroll.ts` and its explanation, the External login edit and delete owners in `core/account-management.ts` and `core/auth.ts`, the seatless review creation and creator view in `packs/rewards/*`, and their `messages/*.json` strings and capability inventory rows. No provider root, outbound field, transform, purpose or transport changes. The 28 digests move `d015dc62…` -> `640cd04a91218b303a9010b5ce2f225067ac512c5ce3552b4d73cf38fe6cffce` (1862 files), and reversing them restores the previous registry byte for byte. The module-agent manifest moves `faa38709…` -> `fcb8a8dd793f899332e94432c5ce3c02401eb23d3edea6cdbcbd6e36fe9c6e24` (497 files). Both `--check` commands pass.

Combined staging release: Reward Desk v42 stage 1 (PR 366, 7630) plus staging release 2 (PRs 371, 372, 373; 7690, 7700, 7710), merged on main 8a85b4389 (30 November 2026, staging only). This is one re-bind on the combined tree. The owner approved the combined release in the Reward Desk session ("Yes, deploy combined"), and approved the AI re-bind there earlier ("Yes, re-bind"). Each side's covered-source changes are recorded in its own entry above. The merge adds no provider root, outbound field, transform, purpose or transport change. The 28 digests move from release 2's `640cd04a…` to `2a16201e17c12a4ddcfb95978e7e9e1dfdb69f8c0135f4da9daa02b64132938b` (1863 files). The module-agent manifest moves from `fcb8a8dd…` to `6a894b0a6283f8ab4e031da80d1fba663d834313993ba4c1eaa0d18db7d3ca0d` (497 files). Both `--check` commands pass.

Combined staging release repair (30 November 2026, staging only; the same owner approvals as the combined entry above). The repair of gate 46449361526 changes one covered source, `lib/product-context/destinations.ts`. Off-Cycle, Budget and Cycle readiness join the native-scope pages, so the AI Centre stops offering them to a coarse role. This narrows linkable destinations. No provider root, outbound field, transform, purpose or transport changes. The 28 digests move `2a16201e…` -> `b13d0b6c9431c5a860da1365ee2218b90ea98b024864b71d16d3ad3a4f6ca077` (1863 files). The module-agent manifest moves `6a894b0a…` -> `a70129b6388c19959f0bb7f0ef7e776f8268d1adbc7a431eb73e7110da6e3b99` (497 files). Both `--check` commands pass.

Combined staging release, budget record (1 December 2026, staging only; same owner approvals as above). The covered source `db/prepared-read.ts` now notes the owner's approval of the account-task plan size; it is a comment-only change. The 28 digests move `b13d0b6c…` -> `bd9ecaef214f310d06cd09b88fbd5d54ae070b6c0fa7a50ac8b8fca352b47a48` (1863 files). The module-agent manifest moves `a70129b6…` -> `3f6a61aeffbd1a6767254669a8ec6de19e865dac25c150d7342887ebcb6f95ef` (497 files). Both `--check` commands pass.

Combined staging release, re-cut on main 12f23ae80 (1 December 2026, staging only; same owner approvals as the combined entry above). Main adds PRs 391 (Home year-end read), 386 (test translator) and 392 (org-chart test). Their covered-source changes are main's own. The merge adds no provider root, outbound field, transform, purpose or transport change. The 28 digests move `bd9ecaef…` -> `ec47b642f8e4baa6e9641e11a301f06ba9d6f85ea4b6971047f32b5883da2d6c`. The module-agent manifest moves `3f6a61ae…` -> `9de25e4378779f6f93fc88521308a315140a4e3855495e9f0b3975ce7e99ad88`. Both `--check` commands pass.

## Staging candidate: EA corrected-income fix on the rd42 combined release `4afcf2a1fb`, 1 December 2026

Same standing owner approval (12 November 2026: "Once done, release to staging, coordinate with the other sessions. And I approve fully on the rebinding and the AI approval, dont have to wait for my decision"), staging only, no production authority. The owner's direct approval for this release in its own session (1 December 2026): "release to staging once CI is green". The candidate is the EA corrected-income fix (ADR 2026-12-01, amends ADR-0167) merged onto the rd42 combined candidate. Covered sources changed: `localization/my/reports.ts` (the EA money section moves verbatim into a pure `computeEaIncome`; CP8D reads corrected employees through the set-based `eaIncomeForEmployments` and flags, rather than throws on, an employee whose correction cannot be applied; a corrected payslip with no saved Pay Item lines is reversed on its totals), `localization/my/ea-correction-evidence.ts` (new: the no-saved-lines predicate), `core/reporting.ts` (recording a return refuses while an employee is flagged) and `messages/*.json` (four new strings in all six locales: the statutory refusal title and lead, the EA picker's "not available yet" lead, and the EA download refusal). EA and CP8D figures, rows, fields and authorization are otherwise unchanged; no provider root, outbound field, transform, purpose or transport changes.

Exactly 28 digest literals change (`ec47b642…` -> `59ad9279acc8ae7427516a6f3a1c11d933a171ee3cec9849dfc61b2dbe47e722`, 1864 files), and reversing those substitutions restores rd42's registry byte for byte. The module-agent manifest moves `9de25e43…` -> `0e4253f39a5ceefe95929494ffd5157fc3acb839ed892ae28676962a17af001c` (497 files). Both `--check` commands pass. (The EA production-hotfix note above, on `6a65ea8f4`, was superseded the same day when the owner chose a full release; that candidate was never released.)

Re-bind for the production payroll fixes of 1 December 2026 (branch `claude/production-issue-check-b0108d`, staging only; the owner answered "Yes, re-bind" in this session on 1 December 2026, under the standing approval of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision"). The covered source `core/payroll.ts` now has Reset Payroll Process call `app.payroll_reset_remove_tax_corrections` (migration 7765) before deleting the run's payslips, and `core/payroll-history-maintenance-state.ts` reads the engine's `reimburse` bucket as allowance. No provider root, outbound field, transform, purpose or transport changes. The 28 digests move `ec47b642…` -> `7aeab21b272d9f3598f805d6f6a06b145c9a18d30382987d8868b6800435d4c1` (1863 files). The module-agent manifest moves `9de25e43…` -> `0daae83fd8ba2860d16cdc8b0d1896accaf79149435755438a9a1519cf6da84c` (497 files). Both `--check` commands pass.

Same fixes, migration renumbered 7850 -> 7765 to install after Release B's 7740-7760 (1 December 2026, same owner answer, staging only): only a comment in `core/payroll.ts` changes. The 28 digests move `7aeab21b…` -> `5696af15c5a724f3791d7f7eca0c22f09707c48393ccdbf5c69c2c3bf067bdee`. The module-agent manifest moves `0daae83f…` -> `d9dfbfb963557aae2d677ad8ff9da4259a90b35e509add00424b8a2a1cb07521`. Both `--check` commands pass.

Staging candidate for the payroll reset and history import fixes on Release B 523f4e481 (1 December 2026, staging only; the owner answered "Yes, re-bind" in the production-issue session): merges PR 399 (migration 7765) onto Release B. No provider root, outbound field, transform, purpose or transport changes. The 28 digests move `59ad9279…` -> `bb869a8380ebbaa41478a798e7af7dec3802504259fc1335e823d1ae20f2afaa`. The module-agent manifest moves `0e4253f3…` -> `a9c747b6f1b35cb15f9dcb374b51a73aecff674a25a3b0fc489e770464bd3107`. Both `--check` commands pass.

Focused-run repair (1 December 2026, same owner answer, staging only): `core/payroll-history-maintenance-state.ts` types the bucket-to-destination map explicitly (TS7006/TS2322 in focused run 46590789246); behaviour unchanged. The 28 digests move `5696af15…` -> `6ecda6837378208f0cee7c9d2582efa7e629c942cb4c7e300d101694449cda9a`. The module-agent manifest moves `d9dfbfb9…` -> `956cda38c6ece3e50af17e3bbe92ee8ff8e801400d10517fff1c635cf9204f55`. Both `--check` commands pass.

Candidate repair merge on Release B (1 December 2026, same owner answer, staging only): the typed bucket map above, merged onto the candidate. The 28 digests move `bb869a83…` -> `1a9ff4f5e365c258f6ff488dad47131eb6a54e2f9d47c0b7da2a6b66e0ed7486`. The module-agent manifest moves `a9c747b6…` -> `d517a52e447ba7e359bae4f91f9ee2a076300b7ce8637c5d1955f874dc3b3a21`. Both `--check` commands pass.

PR 399 merged with main 6112286486 (EA release, 1 December 2026, same owner answer, staging only): both sides kept. The 28 digests move `59ad9279…` (main) -> `1a9ff4f5e365c258f6ff488dad47131eb6a54e2f9d47c0b7da2a6b66e0ed7486`. The module-agent manifest moves `0e4253f3…` -> `d517a52e447ba7e359bae4f91f9ee2a076300b7ce8637c5d1955f874dc3b3a21`. Both `--check` commands pass.



Combined board release of 1 December 2026: boards 3f7f9416 (PR 394, My Team placed under Attendance), 02b53b36 (PR 395, Personnel Management shows a leaver's last-day job details, migration 7770) and 6bffcfc9 (PR 397, Borang A and BBCD draft preview, validation panel and Detail Listing), merged onto the staging base `c811ed1811` (main 4afcf2a1fb + DB revamp Release B 7740-7760 + PR 399 7765), staging only. Same standing owner approval; the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision". The merge combines the base's covered sources with this release's: navigation placement and the sidebar (PR 394), the Borang A/BBCD readers, routes, permission registrations, linkable destinations and six message catalogues (PR 397); PR 395 changes SQL and tests only. No provider root, outbound field, transform, approved purpose or transport changes, and no AI tool is introduced. Exactly 28 digest literals change in `lib/ai/provider-data-approvals.ts` (`bb869a83…` -> `8e12aa6a7216262bd3122268b37bd5fe9995b8e24762000535d85c7b5dcebf99`, 1867 files); reversing those substitutions restores the base's registry byte for byte. The module-agent manifest was regenerated after the re-bind (497 files, `10b4974c48c36dae6405fd82e9c460fba6a8a56155d37c4d90cb4f5f261d949e`). `node scripts/ai-provider-data-source-manifest.mjs --check` and `node scripts/ai-agent-source-manifest.mjs --check` both pass on the merged tree. No production authority.

Combined board release re-cut on the repaired staging base `1e1d850cfa` (1 December 2026, staging only; same standing owner approval as the entry above, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision"). The base replaces `c811ed1811` with a type fix and a test assertion fix (migration 7765 bytes unchanged) and changes a covered payroll source. The merge adds only this release's covered sources described above. No provider root, outbound field, transform, approved purpose or transport changes. Exactly 28 digest literals change from the base's `1a9ff4f5…` to `f7def312cb70c82b7baf3bfeebf6dc695a687558ee6a15239c5ce94479cd6f64` (1867 files); reversing them restores the base's registry byte for byte. Module-agent manifest regenerated after the re-bind (497 files, `17a5ceb76cb9645e25a259a988b982ab066bf6f6523ae74a1f162024e3a8d51b`). Both `--check` commands pass. No production authority.

Removal extension, migration 7775 on the board candidate 1ec87aac2 (1 December 2026, staging only; the owner answered "Yes, extend it" and the standing "Yes, re-bind" in the production-issue session): `core/payroll.ts` `removeEmployeePayrollTx` calls `app.payroll_removal_remove_tax_corrections` before deleting removed payslips. No provider root, outbound field, transform, purpose or transport changes. The 28 digests move `f7def312…` -> `fb4efbc4d779ef64afdbf482550c0e567618c2c1013799cd63d71946fd1eda7d`. The module-agent manifest moves `17a5ceb7…` -> `d66c831cd9a9ae9078a56ac2da6d1038fabe2577799b9f82f0cb11d26508ceb6`. Both `--check` commands pass.

Re-bind for Reward Desk v42 stages 2–5 (PR 374; boards efe64e48, 6cf6ad1c, 606b13aa, f156ce40, 112d05a0, ae15b9d4, 08405a0f, e19d105a, 5cbc73b6, ce856fee) merged onto main 4afcf2a1fb (1 December 2026, staging only). The owner's standing words of 12 November 2026 apply: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision". The owner's go-ahead for this staging release was "Yes, deploy when green".
- Covered-source changes:
  - `packs/rewards/*`: the Team Review, Organisation & route, Eligibility & dates, Data Centre and Matrices, Exemptions, Off-Cycle and Role permissions owners.
  - `core/bulk-job-lanes.ts` and `lib/bulk-job.ts`: the cycle refresh job kind.
  - `lib/permissions.ts` and `db/schema.ts`: the new rewards tables.
  - `messages/*.json`: their strings.
- `lib/ai/agent-capability-inventory.ts` classifies the new server actions as backlog or internal rows only. No action is registered as an agent capability.
- No provider root, outbound field, transform, purpose or transport changes.
- The 28 digests move `ec47b642…` -> `38e41b0d03f459067ee267205f674b74e1d7e720603755ea5b104a2a02204821`. Reversing them restores main's registry byte for byte.
- The module-agent manifest moves `9de25e43…` -> `c9549a3fb8ed5bcb1018198da97968a5a8b621633be8349a3e15f8eb629cdfa0` (497 files).
- Both `--check` commands pass. No production authority.

Re-bind after renumbering PR 374's migrations (1 December 2026, staging only; same approvals as the entry above). The six migrations move from 7640–7680 and 7730 to 7780–7830, as the release coordinator assigned. The covered sources change only in comments that name a migration number. No provider root, outbound field, transform, purpose or transport changes. The 28 digests move `38e41b0d…` -> `7d61bd4852c758a0ac38ba64d36e7428aa24433842412fc258f2a1dca6c957e8`. The module-agent manifest moves `c9549a3f…` -> `71ff026d0910042eef51f9a711a76635f161fbea7152dc9356f5411098d5c3a9` (497 files). Both `--check` commands pass. No production authority.

Re-bind after repairing the PR 374 merge (1 December 2026, staging only; same approvals as above). The repair covers two covered sources:
- `packs/rewards/service.ts` is now a true three-way merge. Main's 7710 completion and creator view are restored; my first resolution had dropped them.
- `lib/product-context/destinations.ts` adds the nine Reward Desk stages 2–5 pages to the native-scope-only list, so the AI Centre stops offering them to a coarse role. This narrows linkable destinations.

No provider root, outbound field, transform, purpose or transport changes. The 28 digests move `7d61bd48…` -> `f9c18e841a87aa1f29ce498df3c8ebfb0a7324f62ebcfa499538d5dea1a59d6d`. The module-agent manifest moves `71ff026d…` -> `15bfd9b824f2b1118067ad7dac7adee03589b2c6b7bfaf592466099b3500a057` (497 files). Both `--check` commands pass. No production authority.

Re-bind after holding back the v42 Approvals page from PR 374 (1 December 2026, staging only; same approvals as above; owner decision "Until C" relayed by the release coordinator). Two covered sources change:
- `packs/rewards/team-review.ts` loses `rewardApprovalsV42` and its per-review figure read.
- The `messages/*.json` catalogues lose the unused `rewardApprovals` namespace.

`/rewards/approvals` keeps main's existing board. No provider root, outbound field, transform, purpose or transport changes. The 28 digests move `f9c18e84…` -> `58a3da9694b7e9542057fe0a5c2a8a5808bacc2c4420a22d1642b29e7975a4ba`. The module-agent manifest moves to `14145b3c4a90792f282831b6ca6840c88c691c781e388e0946df132a24605d83` (497 files). Both `--check` commands pass. No production authority.

Re-bind after merging the stages 2–5 candidate (PR 374) onto its provisional release base 3f7b294709 (1 December 2026, staging only; same approvals as the stages 2–5 entries above). The base is the payroll removal fix (7775) on board 1ec87aac21, payroll c3cf393b08 and Release B 523f4e481b. Each side's covered-source changes are recorded in its own entries. The merge adds only `app/admin/rewards/data-centre/refresh-progress.tsx`'s page-only redraw, which is not a covered source. No provider root, outbound field, transform, purpose or transport changes. The 28 digests move from the base's `fb4efbc4…` to `7afe7df457491392fb22dd5adeb1c2162b0fa1401ff79a1f3573255b9e3549d9`. The module-agent manifest moves from the base's `d66c831c…` to `858c3f2155a80ffca7f18370d5fb7e90137a5b8b1bb4fd9d921b92198c362596`. Both `--check` commands pass. No production authority.

Re-bind after merging main bdf1e5bdb8 into the stages 2–5 candidate (PR 374) (1 December 2026, staging only; same approvals as the stages 2–5 entries above). Main adds the fake-clock test harness (PR 390, CI and test files only) and the payroll history overwrite fix (PR 403, board 6a93d02e, migration 7870). Each side's covered-source changes are recorded in its own entries; the merge adds no source of its own beyond the union of the migration journal and upgrade inventories (7870 after 7830). No provider root, outbound field, transform, purpose or transport changes. The 28 digests move from main's `fb4efbc4…` to `4091fcd0a87bb34ac44ce07f8d944e807ddbe52e27da14ba29b8dadb17b52990`. The module-agent manifest moves from main's `d66c831c…` to `e7b2643f76070769264a422b943df2b5e7c27a5753bf58290ed686051d706eb1`. Both `--check` commands pass. No production authority.

Follow-up combined board release (1 December 2026, staging only): boards c44996cc (PR 400, payroll reprocess with resigned employees, using 7775's per-employee tax-correction removal), b8b9972e (PR 401, PERKESO forms; definition-of-done owner exception "List like siblings") and 179689a3 (PR 402, first-time login temporary password, migration 7900), merged on main `5db1156bde` (provisional base; this re-bind is repeated after merging the Reward Desk stages 2-5 candidate, or kept if this release goes first). Same standing owner approval; the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision". No provider root, outbound field, transform, approved purpose or transport changes, and no AI tool is introduced. Exactly 28 digest literals change from main's `fb4efbc4…` to `c5cd551cbb439307a8e3c7c2ad6b23061d52f76704a7f3b8c87e94145f54e972` (1875 files); reversing them restores main's registry byte for byte. Module-agent manifest regenerated after the re-bind (497 files, `c91db441…`). Both `--check` commands pass. No production authority.

Follow-up combined board release re-cut (1 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision"). Base main `84f4a3687d` (PR 406 PDF-tool guard, PR 407 build setting; no Reward Desk stages 2-5) with PR 403's documentation commit. A covered-source comment in `lib/sip-2.ts` now names the month-wage read by its pack instead of its file path (pack-boundary test). No provider root, outbound field, transform, approved purpose or transport changes. Exactly 28 digest literals change from `c5cd551c…` to `8331da6ad8b00f79c2f09aed5ad1cf83485282015b97d928b58253da518eb8f6`; reversing them restores the previous registry byte for byte. Module-agent manifest regenerated after the re-bind. Both `--check` commands pass. No production authority.

Re-bind after renumbering the stages 2–5 candidate's migrations to 7950–8000 and merging main 6821026ed3 (PRs 400–403, 406, 407) (2 December 2026, staging only; same approvals as the stages 2–5 entries above; owner: "I give approval for all release", relayed by the release coordinator, staging only). The covered sources change only in comments naming a migration number on our side; main's covered-source changes are recorded in its own entries. No provider root, outbound field, transform, purpose or transport changes. The 28 digests move from main's `8331da6a…` to `ec8cfdc76e6680ac45c3c15f20a971094bf5bd543067ad7bb416d51b9a4dc034` (1,879 files). The module-agent manifest moves to `835c6f4fa433505c6789886bc2ec79f2fddb201f44fe55f805e77825c5e6cb9e` (497 files). Both `--check` commands pass. No production authority.

Re-bind after merging PR 404 (boards 3d3b46d4 + 7662ab33, head 8c33f2bb8b) into the stages 2–5 release and renumbering its migrations 7920/7930 to 8010/8020 (2 December 2026, staging only; owner: "I give approval for all release", relayed by the release coordinator). PR 404's covered sources (packs/rewards service, access-policy, access-policy-model, limit-controls, preparation-model; core/company-refs.ts; lib/ai/agent-capability-inventory.ts; messages/*.json) are its Cycle readiness › Companies tab and the "Released means released" opening owner, as its builder recorded. The release command now refuses and points to Companies; the opening owner (app.reward_companies_open, 8010) carries the data-blocker and certification checks. No provider root, outbound field, transform, purpose or transport changes. The 28 digests move `ec8cfdc7…` -> `1bd6af4bf41bc2f2b33635edbda3c83d6faddd19dc10fd739742b1a51fb2f228` (1,879 files). The module-agent manifest moves to `5b45d4349ed5d546601e76504069faf4067a23d651a03e306ab4b0df4a14d38e` (497 files). Both `--check` commands pass. No production authority.

Re-bind for board f3d30999 (Information corrected View, Edit and Delete) merged onto fix D `d1fe58ec8c` (board `6821026ed3` on main `84f4a3687d`, fix D 7910, no Reward Desk stages 2-5) (1 December 2026, staging only). Same standing owner approval; the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision". The release coordinator assigned this slot and asked for the re-bind on the merged tree. Candidate branch `claude/info-correction-delete-f3d30999-r2`; earlier f3d30999 candidates on previous fix D cuts (`af9ca6d5b4`, `580d3eb082`) are superseded.
- Covered-source changes: `core/information-correction.ts`, `core/movement.ts`, `core/movement-history.ts`, `core/assignment-record-source.ts` and `core/hire-correction.ts` (compensating withdrawal of an information correction and its readers), `lib/information-correction-withdrawal.ts` (new), `lib/information-correction.ts`, `lib/personnel-movement-navigation.ts`, and the `messages/*.json` catalogues (movement.recordChange strings).
- No migration. No provider root, outbound field, transform, approved purpose or transport changes, and no AI tool is introduced.
- Exactly 28 digest literals change from the base's `8331da6a…` to `dda09bf71e6ebc0c92884fa24c65325adee7af025ebd920facba5b8e26e74d53` (1876 files); reversing them restores the base's registry byte for byte.
- Module-agent manifest regenerated after the re-bind (497 files, `55ba5bbd05c1fa3dadeaeb3561b0af887252323277a1d3701cfa02d591e719bd`).
- Both `--check` commands pass on the merged tree. No production authority.

Re-bind for board f3d30999 after the gate-repair commit on `claude/info-correction-delete-f3d30999-r2` (1 December 2026, staging only; same standing owner approval as the f3d30999 entry above). `core/movement.ts` moves the withdrawal event's explanatory comment above the Movement event list (so the pinned legacy Org evidence digest is unchanged); no behaviour change. No provider root, outbound field, transform, approved purpose or transport changes. The 28 digests move `dda09bf7…` -> `36179a873a66f47353c7b3252308385e92db093d942df9faa96dc19d52255fb5`. The module-agent manifest moves to `e9ba028671c48642a957dd606f8f694495e02511af68f17db4337b90b349bb99` (497 files). Both `--check` commands pass. No production authority.

Re-bind after merging the index candidate ef1d73ecc5 (main 590edbffdf with PRs 408 and 409, fix D 7910, index 7920) into the stages 2–5 + PR 404 release (7b6de79e73) (2 December 2026, staging only; owner: "I give approval for all release", relayed by the release coordinator). Each side's covered-source changes are recorded in its own entries; the merge adds only the union of the migration journal and upgrade inventories (7910, 7920, then 7950–8020). No provider root, outbound field, transform, purpose or transport changes. The 28 digests move from the index candidate's `36179a87…` to `09b0362ddde5418494196f02e8f92173cee9f448568c5394f954dc74221d2512`. The module-agent manifest moves to `a73d81bd272350df4afe9f3c4312c954dff70db99132494f9f715c5f778ce4bc`. Both `--check` commands pass. No production authority.

Re-bind for Reward Desk option C, the restored v42 Approvals page and PR 396 (board ab2ec873, Reward Desk menu) on the stages 2–5 candidate `5d0080a74f` (2 December 2026, staging only; owner: "Continue on and release all, dont need to ask me or wait for my approval. I give approval for all release", relayed by the release coordinator; AI re-bind for staging pre-approved). Covered sources change:
- `packs/rewards/service.ts` and `packs/rewards/limit-controls.ts`: the engine inputs of many reviews are read set-based (`reviewFinancialProjectionsTx`); the calculation is the same pure code as the per-review path (option C, owner decision "Until C"). No figure, flag or visibility rule changes.
- `packs/rewards/team-review.ts`: `rewardApprovalsV42` returns with its figures from the set-based summaries, and PR 396's `rewardApprovalsOther`.
- The `messages/*.json` catalogues regain the `rewardApprovals` namespace and PR 396's strings; PR 396's access-policy, page-row and destination changes (already described in its own branch) come with it.

No provider root, outbound field, transform, purpose or transport changes. The 28 digests move `1bd6af4b…` -> `ad889717ce4c9932cda47fcd7521d4c57a701599e2b0d91f3431658c6c891d34`. The module-agent manifest moves `5b45d434…` -> `23718a526838687456934512051b0d773dfc674188ae4e9bd547147259909cdd` (497 files). Both `--check` commands pass. No production authority.

Re-bind after merging the stages 2–5 head `494b4ce97e` (base fixes: Cycle readiness › Companies redraws in place, openCompaniesAction's read budget, two tests on PR 404's behaviour) into the option C branch (2 December 2026, staging only; same owner approval as the entry above, relayed by the release coordinator). The covered source that changes is the merged Cycle readiness Companies tab. No provider root, outbound field, transform, purpose or transport changes. The 28 digests move `ad889717…` -> `6041346952ee41cd9d19f69672676a68ca142fd69086e6bce921db8326ebaf10`. The module-agent manifest moves `23718a52…` -> `fcd86ad64a53feffe0ec08666dd99198ad05d2d6dcbfd2acafcf61719008756d` (497 files). Both `--check` commands pass. No production authority.

Re-bind after merging the stages 2–5 + PR 404 candidate `11ba466b10` (main 590edbffdf with PRs 408 and 409, fix D 7910, index 7920) into the option C branch (2 December 2026, staging only; owner: "I give approval for all release", relayed by the release coordinator). Each side's covered-source changes are recorded in its own entries above; the merge adds nothing else. No provider root, outbound field, transform, purpose or transport changes. The 28 digests move from the candidate's `09b0362d…` to `6396558dd8050b790d3796a38d5a4e07a2812d070ba090506d19b98bf8332f48` (1881 files). The module-agent manifest moves to `e008c75a3d94078c825762cde2671b1b0aec767ba73c62df9a30e65a971baec0` (497 files). Both `--check` commands pass. No production authority.

Re-bind after merging the stages 2–5 candidate `b805282ebb` (PR 410, a timing test only) and repointing the Rewards reviews guidance at Approvals into the option C branch (2 December 2026, staging only; owner: "I give approval for all release", relayed by the release coordinator). Covered source: `core/explainers/capabilities.ts` (`rewardReviewsGuidance` names `/rewards/approvals`, the List view, because PR 396 made `/rewards/reviews` redirect-only and the capability kit refuses a page that is not linkable) and `core/semantic-model/entities-setup.ts` (the same entity page). Public navigation text only; the guidance still reads no review, participant or pay. No provider root, outbound field, transform, purpose or transport changes. The 28 digests move `6396558d…` -> `e98e567961c5fa5feefed88715daf9071896a6c2642c2b7ff495f8ab8443ddb6`. The module-agent manifest moves to `a5ee8d60108a5022ef2f9f266fce8fad162a1610af1fc7c5f9b4678680dd9098` (497 files). Both `--check` commands pass. No production authority.

Audit Trail filter reads (ADR 0181, migration 8040, first reserved as 7940), 2 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision". Base: main `5e52adc43c` (option C `22df5b6c4b` on the stages 2-5 candidate `b805282ebb`, PR 413). The covered source `core/read.ts` changes only its Audit Trail filter readers (event types and actors), which now call the database dispatchers `app.audit_filter_types()` and `app.audit_filter_actors(text[],boolean)`, and their comments. No provider root, outbound field, transform, approved purpose or transport changes. Exactly 28 digests re-bound `e98e5679` -> `34f5e435af49bef8f948875894ff4942ae17aad3d774d318b5195daae84564d7` (1881 files); the agent source manifest regenerated after the approvals (`573c1ca062d9c8a836f83affb952faef1c4db34e3c7b0590b0c070a14bc5cd2a`, 497 files). Both `--check` commands pass. Grants no production authority.

Income tax correction with a legacy BASIC Pay Item (board item c05796a3), 2 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision". Base: main `51563060fc`. Covered sources: `core/payroll-tax-basis.ts` (a native payslip's saved basic replays under the built-in basic identity `system-basic-salary` instead of being held when a company BASIC Pay Item exists; plainer hold messages naming the month and the Pay Item) and `localization/my/tax-basis-replay.ts` (the built-in basic identity may sit beside a company BASIC item; missing or archived items are named in plain words). No provider root, outbound field, transform, purpose or transport changes. The 28 digests move from `34f5e435…` to `a0818d129c57df882b53fec8d907019f36b84804850a264ff833c821d050168c`; the module-agent manifest was regenerated after the approvals file.

Seven approved Rewards board items (347ff415, 44c00a5d, 5785648f, b47378d2, df0567ea, e87723c4, c0085e6b) combined with the income tax correction above (c05796a3), 2 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision", and of 2 December 2026 in this session: "continue and release to staging when green". Base: main `51563060fc` + `94df278051`. Covered sources changed: `messages/*.json` (new Rewards strings in six locales), `packs/rewards/*` (review plans, full set-up rights, access users and grants, merit matrix and engine catch-up flag, off-cycle configuration), `core/notifications.ts` and `core/notification-registry.ts` (the off-cycle opened notice kind), `db/schema.ts` (two reward_member columns) and `lib/ai/agent-capability-inventory.ts` (new and removed Rewards server actions classified). No provider root, outbound field, transform, purpose or transport changes. The 28 digests move from `34f5e435…` (first re-bound to `8b18a6a7…` on the integration branch before the c05796a3 merge) to `6678499681a00dfd8a0c9b7bcb710befb26c3994f9f2a72177f31341c77b3072`; the module-agent manifest was regenerated after the approvals file.

Deleted Information corrected records decide nothing, and the missing-action note (boards 43b22d5e + 63a82cd0, migration 8160), 3 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision". Base: main `07a3626615` (the seven Rewards items with c05796a3). Branch `claude/movement-withdrawn-corrections-43b22d5e`. Covered sources changed: `core/information-correction-history.ts` (`employmentInformationAt` and the new `correctionNotWithdrawnSql` leave withdrawn corrections out), `core/movement-history.ts` (`correctionCompanyRecordOnTx`, `CorrectionCompanyConflictError`), `core/movement.ts` (the movement company check throws the typed refusal; the Employment History projection records why Edit or Delete is not offered), `core/assignment-record-source.ts` (a correction's reason; its line across lifted boundaries), `lib/information-correction-withdrawal.ts` (the missing-action reasons) and the `messages/*.json` catalogues (the conflict sentence and the note, six locales). No provider root, outbound field, transform, approved purpose or transport changes, and no AI tool is introduced. Exactly 28 digest literals change from `66784996…` to `2dabef9689d87b22c5f5fdf642ef6fd39e7454dd007ef81ec98797e4e3e359ff` (1883 files); reversing them restores main's registry byte for byte. Module-agent manifest regenerated after the approvals (`0045deb70466fdab61de287eec11922dbddf9c3f87590ab5f846e12be3c20a32`, 497 files). Both `--check` commands pass. Grants no production authority.

Fixed Transaction proration by its own Start Date and End Date (board item 5bca6164), 3 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision". Base: main `94df278051`. Covered sources: `lib/payroll-proration.ts` (new `payrollRowProrationRatio`, which narrows a prorating row's paid days to its own Start Date and End Date through the existing `payrollProrationRatio`), `core/payroll-formula-inputs.ts` (recurring rows carry their dates; a prorating rule-free row that ended inside a salary cut-off window before the 1st is also read), `core/payroll.ts` (a prorating Fixed Transaction whose window cuts the paid days uses its own ratio; no paid day pays 0 with no line), `core/pay-formula-runtime.ts` and `core/pay-rule.ts` (Formula Builder rows and the formula test apply the row's own ratio), `core/pay-components.ts` (an End Date edit that would change a closed month of a prorated item is refused) and the `messages/*.json` catalogues (the prorated End Date hint). No provider root, outbound field, transform, approved purpose or transport changes, and no AI tool is introduced. Exactly 28 digest literals change from `a0818d12…` to `f84b1c42efb54c5f14f543a4723ad00fdc055f7a16bcc02b932815923599d18c` (1881 files); reversing them restores the base's registry byte for byte. Module-agent manifest regenerated after the re-bind (497 files, `224b3b6d4366b68b2bae0e15a567ee440ad81c39c1d73257cf32180f0cdfdb35`). Both `--check` commands pass. No production authority.

Combined staging candidate for boards 43b22d5e + 63a82cd0 and 5bca6164 (branch `claude/board-release-20261203`), 3 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision", and of 3 December 2026 in this session: "release to staging when green". Base: main `07a3626615`; merges `9ece617b10` and `5c8587dfb6`. Covered sources are exactly the union of the two entries above; no provider root, outbound field, transform, approved purpose or transport changes. The 28 digests move from `2dabef9689d8…` (the 43b22d5e branch) and `f84b1c42efb5…` (the 5bca6164 branch) to `d778263d45844b401bd61b9b29edc9b948f80e12fd23070d152ca7bed875a0b6` (1,883 files); the agent manifest is regenerated after the approvals: `ed64f663de17bd40efe4c9163ca2d3f6c95b014697d6b715aafa59fdd71d7742` (497 files). Both `--check` commands pass on the merge.

PCB on additional remuneration subtracts accumulated zakat, and the 5-sen round-up applies once (board item 84c6bd0d; ADR-0014 amendment of 4 December 2026), 4 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision", and of 4 December 2026 in this session: "Yes, fast-track it". Base: main `5e5f479a6f`. Branch `claude/pcb-step4-84c6bd0d`. Covered sources: `localization/my/payroll.ts` (Step 4 MTD(C) = CS − [MTD(B) + Z]; [C] kept unrounded through MTD(B) and the current-month zakat offset, rounded up to 5 sen once; `ceil5sen(0)` returns +0; the trace records `roundingVersion: 2` and `mtdBeforeRounding`), `core/pcb-explain.ts` (reads the two new trace fields), and the six `messages/*.json` catalogues (three PCB detail notes). No provider root, outbound field, transform, purpose or transport changes. The 28 digests move `d778263d…` -> `8e7b943a8f223a0c899e8e0664d915c84fd0bc0d19880fe04113e90a9caaf341` (1,883 files). The module-agent manifest moves `ed64f663…` -> `1985566b6e024950c0658f7be5e310a13dde374520c40514ccc816851a662d24` (497 files). Both `--check` commands pass. No production authority.

Rewards Organisation & route keeps companies and Business Units in sync with the organisation structure (board 3ce28eef, migration 8170, PR 417), 4 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision". Base: main `5e5f479a6f`; branch `claude/rewards-org-sync-3ce28eef` at `d50215bbed`. Covered sources changed: `core/company-refs.ts` (the two new company referrers `reward_org_seen` and `reward_org_change`), `core/notification-registry.ts` (the `org-changes` Rewards notice), `lib/ai/agent-capability-inventory.ts` (`decideOrgChangeAction` and `markOrgChangesReviewedAction` classified `backlog:approve`), `packs/rewards/organisation-model.ts` (change kinds, Business Unit grouping, notice counts, seat attention), `packs/rewards/review-plans-job.ts` (an uploaded review joins the reward year's cycle) and the `messages/*.json` catalogues (six locales). No provider root, outbound field, transform, approved purpose or transport changes, and no AI tool is introduced. Exactly 28 digest literals change from `d778263d…` to `eef5ba2574d35605849d191616ddd2908b7413d2714a9878091402b29206a9d2` (1,883 files); reversing them restores main's registry byte for byte. Module-agent manifest regenerated after the approvals: `a82fa40a52745c6c95cffd25d435b7cee55bd9c58b738c03f467c6b283da4e25` (497 files). Both `--check` commands pass. Grants no production authority.

Re-bind after merging main `716e7660f3` (the PCB fix 84c6bd0d and the amount-free audit check test fix) into the 3ce28eef branch at `565eb8422b` (4 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision", relayed by the release coordinator). Each side's covered-source changes are recorded in its own entry above; the merge adds nothing else, and the approvals file and both manifests were taken from main and regenerated rather than hand-merged. No provider root, outbound field, transform, approved purpose or transport changes. The 28 digests move from main's `8e7b943a…` to `a4a3b4d0ff7821390c4fda018524e8b5cc5d355acf2a84b91bed2295c2f86257` (1,883 files); the module-agent manifest is regenerated after the approvals: `6db6f8ac686257b232f3a57baabfe99a996a9a471eebdd3c971687a0c6e31b35` (497 files). Both `--check` commands pass on the merge. No production authority.

Payroll Exclusion (board 6c833a14, migration 8210, PR 419), 4 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision", relayed by the release coordinator. Branch `claude/payroll-exclusion-6c833a14` at `8d9a8a6bd6` merged with main `fabaa5f372`. Covered sources changed by this branch: `core/payroll.ts`, `core/payroll-exclusion.ts` (new), `core/payroll-employment-eligibility.ts`, `core/payroll-formula-inputs.ts`, `core/payroll-individual-txn.ts`, `core/payroll-overtime-pattern.ts`, `core/attendance-allowance-context.ts` and `core/loops/salary-payroll.ts` (excluded days and people leave generation, allowances and the net-swing flags), `core/company-refs.ts` (the `payroll_exclusion` company referrer), `db/schema.ts` (the table), `lib/payroll-exclusion-dates.ts` (new), `lib/payroll-permissions.ts`, `lib/permissions.ts`, `lib/product-context/destinations.ts`, `lib/ai/agent-capability-inventory.ts` (three Payroll Exclusion actions classified `backlog:approve`), `packs/payroll/index.ts`, `packs/payroll/phases.ts`, `packs/payroll/service.ts` and the six `messages/*.json` catalogues. The approvals file and both manifests were taken from main and regenerated rather than hand-merged. No provider root, outbound field, transform, approved purpose or transport changes. The 28 digests move from main's `a4a3b4d0…` to `f7d960fc0c4cb97165840b006ab93342e1edb0ec32914a4d1779c37355f8add7` (1,885 files); the module-agent manifest is regenerated after the approvals: `34e3aac4b3a5187777cd0e7ab9404bceb90f2c5be1997f86023c4842add04a82` (497 files). Both `--check` commands pass on the merge. No production authority.

Reward Desk Cycle readiness covers the whole reward year (board c0d8f827, migration 8190, PR 416), 4 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision". Base: main `fabaa5f372` (merged into branch `claude/cycle-readiness-c0d8f827`). Covered sources changed: `packs/rewards/organisation-model.ts` (the optional `windowOpens` cycle setting and its `windowAfterBu` check) and the `messages/*.json` catalogues (six locales; Cycle readiness and Eligibility & dates text). No provider root, outbound field, transform, approved purpose or transport changes, and no AI tool is introduced. Exactly 28 digest literals change from `a4a3b4d0…` to `bfd722303d7fa9d0a1ca93204ae2e29bda0cf8671d070a58a28cbbd3cd0176b8` (1,883 files); reversing them restores main's registry byte for byte. Module-agent manifest regenerated after the approvals: `6eba97b977d85b083309056992df3537445c4e6b526c81255f8d760631310cf4` (497 files). Both `--check` commands pass. Grants no production authority.

Payroll income-tax recalculation completes transferred employees and refreshes stale previews (board d5dca0c1, PR 418), 4 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision", relayed by the release coordinator. Base: main `fabaa5f372`; branch `claude/tax-recalc-d5dca0c1` at `977f752e31`, merged with main. Covered sources changed: `core/payroll-tax-basis.ts`, `core/payroll-tax-basis-group.ts`, `lib/payroll-tax-basis.ts` (the tax-basis recalculation for transferred employees and preview freshness) and the six `messages/*.json` catalogues. The approvals file and both manifests were taken from main and regenerated on the merged tree, not hand-merged. No provider root, outbound field, transform, approved purpose or transport changes, and no AI tool is introduced. Exactly 28 digest literals change from main's `a4a3b4d0…` to `713d7fb5acccac7dddf956afd040ed049bfd9b7e058d6e94a265f52e6c3881b2` (1,883 files); reversing them restores main's registry byte for byte. Module-agent manifest regenerated after the approvals: `7ffcee48252ef672c714f358b1f3fea23908e5c468c7f283c003fd27196c7e7c` (497 files). Both `--check` commands pass. No production authority.

Team Review: merit needs a salary range, grades from System Labels, figures-first People table (boards 4f76a39f, 045cfc16, 251eb59b; PR 415), 4 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision", relayed by the release coordinator. Base: main `fabaa5f372`; branch `claude/team-review-trio-20261204` at `7b6e6ff3fa`, merged with main. Covered sources changed: `packs/rewards/engine.ts`, `packs/rewards/model.ts`, `packs/rewards/offcycle.ts`, `packs/rewards/review-cell.ts`, `packs/rewards/service.ts` (merit eligibility, grade fields, review history years) and the six `messages/*.json` catalogues. The approvals file and both manifests were taken from main and regenerated on the merged tree, not hand-merged. No provider root, outbound field, transform, approved purpose or transport changes, and no AI tool is introduced. Exactly 28 digest literals change from main's `a4a3b4d0…` to `9ff75af2d8b73bbdcc77f258f68cadcfd0087091bbc5b3b4aece3f6e8640f711` (1,883 files); reversing them restores main's registry byte for byte. Module-agent manifest regenerated after the approvals: `71bfb3af4b4ddadef79c841b7b9e6dbba81e14ff6ace023bb71c8ac0f9f54b20` (497 files). Both `--check` commands pass. No production authority.

Combined staging candidate for board d5dca0c1 (PR 418) and Team Review (boards 4f76a39f, 045cfc16, 251eb59b; PR 415), 4 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision", relayed by the release coordinator. Base: main `fabaa5f372`; merges `0b43dcf68b` and `37b5a3f0cb`. Covered sources are exactly the union of the two entries above; the approvals file and both manifests were taken from main and regenerated on the merge, not hand-merged. No provider root, outbound field, transform, approved purpose or transport changes. The 28 digests move from main's `a4a3b4d0…` (the members' `713d7fb5…` and `9ff75af2…`) to `9b6d828072dc112141dd4cb45ce13cc3c2ca5a6fda884f3a2c1f4f408e7c4123` (1,883 files); the module-agent manifest is regenerated after the approvals: `a07ba7cb0d2485556885b39f78bd8b6c21ecd2fe365679a44f484a24acd90883` (497 files). Both `--check` commands pass on the merge. No production authority.

Re-bind after merging main `4ab68541e1` (board d5dca0c1, PR 418; Team Review 4f76a39f, 045cfc16, 251eb59b, PR 415) into the Cycle readiness branch (board c0d8f827, migration 8190, PR 416) at `c09191b812`, 4 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision", relayed by the release coordinator. Each side's covered-source changes are recorded in its own entry above; the merge adds nothing else, and the approvals file and both manifests were taken from main and regenerated rather than hand-merged. No provider root, outbound field, transform, approved purpose or transport changes. The 28 digests move from main's `9b6d8280…` to `43acaf7e454418957b2234845f4379b62996bb36f68a7e4136c87b128cc7f0d8` (1,883 files); the module-agent manifest is regenerated after the approvals: `b3005ebbd756c344e1e470988f7d762ee6a023725893f439023a00ee06e596d4` (497 files). Both `--check` commands pass on the merge. No production authority.

Re-bind after merging main `17175126a2` (board c0d8f827, migration 8190, PR 416; boards d5dca0c1, 4f76a39f, 045cfc16, 251eb59b) into the Payroll Exclusion branch (board 6c833a14, migration 8210, PR 419) at `63382e951e`, 5 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision", relayed by the release coordinator. Each side's covered-source changes are recorded in its own entry above; the merge adds nothing else, and the approvals file and both manifests were taken from main and regenerated rather than hand-merged. No provider root, outbound field, transform, approved purpose or transport changes. The 28 digests move from main's `43acaf7e…` to `e72ef267320f59568acb1ec3473f708a73b2cbf45d3d0b37e230ccaade6ae2f5` (1,885 files); the module-agent manifest is regenerated after the approvals: `990e08d6cfc31bb7c25b4bdd7bdbcea73db787bf538e7c33bae3edc168f991af` (497 files). Both `--check` commands pass on the merge. No production authority.

Reward year data sync and the Data Centre status line (boards 182c7136 + 88e26a6f, migration 8270), 5 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision", relayed by the release coordinator. Base: main `17175126a2`; branch `claude/rewards-year-sync-182c7136`. Covered sources changed: `packs/rewards/service.ts` (the manual source refresh uses the shared change rule and refuses a year whose 31 December data is final), the new `packs/rewards/source-changes.ts` (the change categories moved out of service.ts, plus the `exclusion` category) and the new `packs/rewards/data-sync-job.ts` (the nightly sync's system job handler, re-exported through the Rewards service boundary); they are the two new files in the closure, 1,883 -> 1,885 files, `core/bulk-job-worker.ts` (the Rewards sync admission and the system-kind table), `core/bulk-job-lanes.ts`, `core/bulk-job-handlers.ts`, `packs/rewards/data-check*.ts`, `packs/rewards/home*.ts`, `packs/rewards/organisation-model.ts` and the six `messages/*.json` catalogues. No provider root, outbound field, transform, approved purpose or transport changes, and no AI tool or action is introduced. Exactly 28 digest literals change from main's `43acaf7e…` to `97d27661f26ab1cd84597264eb930997ca47c00bdb4ddc3210ac5085c700a754` (1,885 files); reversing them restores main's registry byte for byte. Module-agent manifest regenerated after the approvals: `846978527a9874bd6dd28a657422b32a1ec2e9fc9aca6393ab431d577a6a63dc` (497 files). Both `--check` commands pass. No production authority.

Same branch, follow-up the same day (the rest of the approved plan: accept before approve, the before/after panel, What changed, Refresh 31 Dec data, Home sort and export, the Approvals and Off-Cycle lines, three notice kinds), same standing approval. Covered sources changed: `packs/rewards/service.ts` (the manual refresh reads the SQL roster; the per-person roster readers are removed; the accept and late-correction commands; the review view's update panel), `packs/rewards/data-sync-job.ts`, `packs/rewards/model.ts` (the `dataUpdate` fact marker), `packs/rewards/home*.ts`, `packs/rewards/team-review.ts`, `packs/rewards/offcycle-desk.ts`, `packs/rewards/data-sync-model.ts`, `packs/rewards/notification-recipients.ts`, the notice registry files and the six `messages/*.json` catalogues, plus two new files in the closure, `packs/rewards/data-update.ts` (the shared stage and update plan) and `packs/rewards/governance-projection.ts` (the engine's budget snapshot, moved out of service.ts unchanged): 1,885 -> 1,887 files. No provider root, outbound field, transform, approved purpose or transport changes; no AI tool or action is introduced (the two new server actions are listed as `backlog:approve` in the capability inventory, not registered). Exactly 28 digest literals change from `97d27661…` to `98183e8478acae49d7dc19c68538aeda7afb33a280d13c731abd7175b68bae02` (1,888 files: after the CI type fix in the late correction's stage read, the review export header's "Data as at" read in `packs/rewards/service.ts`, which brings `packs/rewards/data-sync-model.ts` into the closure, the fixed 31 December snapshot check in `packs/rewards/organisation*.ts`, and the "still failing" wording of the one nightly failure notice in `core/notification-registry.ts`). Module-agent manifest regenerated after the approvals: `96eb4f9d4f3f57649a828631f3ec97e804731aa24c5b0e2d823fe5a0d0b1918a` (497 files). `packs/rewards/data-check.ts` (the What changed reader; the unused cycle refresh readers removed) is outside the covered closure: removing them left the digest unchanged. Both `--check` commands pass. No production authority.

Re-bind after merging main `1f07f55517` (board 6c833a14, migration 8210, Payroll Exclusion) into the reward year data sync branch (boards 182c7136 + 88e26a6f, migration 8270, PR 427), 5 December 2026, staging only; same standing owner approval of 12 November 2026. The approvals and manifests are taken from main and regenerated over the merged tree: no provider root, outbound field, transform, approved purpose or transport changes; no AI tool or action is introduced. Exactly 28 digest literals change from main's `e72ef267320f59568acb1ec3473f708a73b2cbf45d3d0b37e230ccaade6ae2f5` to `c49296727dd3196387d75f62923278a9d645ae8b015cef5ef59c0b5cf76e5c80` (1,890 files). Module-agent manifest regenerated after the approvals: `54b22ef3fb10d78c2ecba2452b5337bb9cee6edf8535dc279ec1ae45dc7973ce` (497 files). Both `--check` commands pass. No production authority.
Business Unit owned by the Organization page (board bdaae643, migration 8230), 4 December 2026, staging only; same standing owner approval of 12 November 2026. Covered sources changed: the Organization page and its new Business Unit actions, `core/company-organisation.ts` (the removed Group structure writers), `core/company-refs.ts` (the two new referrer declarations of migration 8230), `lib/ai/agent-capability-inventory.ts` (the new Organization actions classified `backlog:*`, the removed ones dropped), the guidance and semantic-model text, and the `messages/*.json` catalogues. Merged with main `4ab68541e1` (PRs 418 and 415); the approvals file and both manifests were taken from main and regenerated on the merge, not hand-merged. The 28 approvals carry forward from main's `9b6d8280…` to `27f8144c52a969b3024b006f2942bbf065fb985e9475a780b198929563fb1b53` (1,881 files); the module-agent manifest is regenerated after the approvals: `83551711d689188657b705e4bed469afc3306509d80036081c2ef9e77e3427d3` (497 files). Both `--check` commands pass on the merge. Regenerate again if the branch changes before release. No provider transform, outbound field, purpose or transport changes: the existing `organisation_tagging` guidance topic keeps its identity and fields and now names the Organization page; no AI action or purpose is added. The agent manifest is regenerated after the approvals.

Business Unit follow-ups (board bdaae643), 5 December 2026, staging only; same standing owner approval of 12 November 2026. Covered sources changed only in wording and the re-tag admission: the five "Group structure" refusal and gap texts in `core/information-correction.ts`, `core/movement.ts`, `core/payroll.ts`, `core/admin.ts` and `packs/rewards/service.ts` (plus `packs/rewards/plan-configuration.ts` and the correction workbook guidance) now name the Organization page, and `core/company-business-unit.ts` queues a Group Rewards confirmation's re-tag under the doer. No provider root, outbound field, transform, approved purpose or transport changes; no AI action or purpose is added. The 28 approvals carry forward from `27f8144c…` to `5a9822ef4af46f7acd0bc0e521873f909e0d01065c145e5b07aefc97dcdb6fd9`; the module-agent manifest is regenerated after the approvals: `59ddd422c37965ef7e7522ccd32020e083a7765dcb775c205520c5b099d286a3` (497 files). Both `--check` commands pass. No production authority.

Merged with main `17175126a2` (Cycle readiness, board c0d8f827, migration 8190), 5 December 2026, staging only; same standing owner approval of 12 November 2026. The approvals file and both manifests were taken from main and regenerated on the merge, not hand-merged. The 28 approvals carry forward from main's `43acaf7e…` to `fd667998a0578048c3f03ba769328328dca6f662cbf6f050a85b3c2a2a795c1b`; the module-agent manifest is regenerated after the approvals: `b55439990f9e08cc3e4344ac2c86a889651243e857e683f2c76b180fb11042fa` (497 files). Both `--check` commands pass on the merge. No provider root, outbound field, transform, approved purpose or transport changes. No production authority.

Merged with main `1f07f55517` (Payroll Exclusion, board 6c833a14, migration 8210), 5 December 2026, staging only; same standing owner approval of 12 November 2026. The approvals file and both manifests were taken from main and regenerated on the merge, not hand-merged. The 28 approvals carry forward from main's `e72ef267…` to `82aad1371f9dfddb31fb964e87a97a8c0fad848d48517124c49a674ba9e35ab9`; the module-agent manifest is regenerated after the approvals: `30e2066ef6f466100875f334456452ef198aa35707650f9bbf5f666d6030ea98` (497 files). Both `--check` commands pass on the merge. Migration order 8170 → 8190 → 8210 → 8230 in the journal and the three upgrade tails. No provider root, outbound field, transform, approved purpose or transport changes. No production authority.
Draft payroll delete clears reset leftovers and names any refusal (board 82a98bda), 5 December 2026, staging only. This uses the same standing owner approval: the owner's words of 12 November 2026 were "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision". Base: main `4ab68541e1`; branch `claude/draft-delete-82a98bda`, rebased onto that main. Covered sources changed: `core/payroll.ts` (the draft-period delete clears reset leftovers and reports which records block a delete) and the six `messages/*.json` catalogues (refusal wording). Nothing else changes: no provider root, outbound field, transform, approved purpose or transport, and no new AI tool. Exactly 28 digest literals change from main's `9b6d8280…` to `97dc805bf043a72c4187c643710df926cf4dcf66aca5a252b198c1ea251266c8` (1,883 files). Reversing them restores main's registry byte for byte. The module-agent manifest was regenerated after the approvals: `6546702ab14aa3d0fd8123909c2592c47f847aeeaff9f2a1b9c6b440fa936bef` (497 files). Both `--check` commands pass. No production authority. Merged with main `17175126a2` (board c0d8f827) on 5 December 2026: the approvals file and both manifests were taken from main and regenerated on the merge, not hand-merged. The 28 digests move from main's `43acaf7e…` to `309b5f87773219fceb29f72a2b77fe4d4e7f7b8a363fd7257a5411013f0d5848` (1,883 files); module-agent manifest `d4dc22e010d5fddfbd6e7c50e8bd7a6c4d6bca7b1da33eba6038712e39cc607f` (497 files). Both `--check` commands pass. No production authority.

Movement New Event and Edit Event: searchable, A to Z long pickers (board de4294b2), 5 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision". Base: main `4ab68541e1`; branch `claude/movement-dropdowns-de4294b2` at `084986cd56`. Covered sources changed: `lib/organisation-choice-label.ts` (a display-only A to Z sort helper, `sortChoicesByLabel`) and the six `messages/*.json` catalogues (two new keys, `people.detail.movement.form.searchPlaceholder` and `noResults`). No provider root, outbound field, transform, approved purpose or transport changes, and no AI tool is introduced. Exactly 28 digest literals change from main's `9b6d828072dc112141dd4cb45ce13cc3c2ca5a6fda884f3a2c1f4f408e7c4123` (1,883 files) to `a408d9c2dc1b506fec963de1d449f6d9e4aa4003ba51156189d9e9657e84ea9a` (1,883 files); reversing them restores main's registry byte for byte. Module-agent manifest regenerated after the approvals: from `a07ba7cb0d2485556885b39f78bd8b6c21ecd2fe365679a44f484a24acd90883` to `9d0b442e5f00d8a683e07206588b27b1807a866dc9ebad37c36e423175ba5eec` (497 files). Both `--check` commands pass. No production authority. Merged with main `17175126a2` (board c0d8f827) on 5 December 2026: the approvals file and both manifests were taken from main and regenerated on the merge, not hand-merged. The 28 digests move from main's `43acaf7e…` to `a02d130a069f6142e63672a23b1b388fb47c620ba7bae1a6b20dc1ab35cf60bd` (1,883 files); module-agent manifest `f8462ef8ef9154528570e8c18f7aea89a7b5dcb299edb00b6891946d0dac6b7e` (497 files). Both `--check` commands pass. No production authority.

Correct Hire Details stops at a value a later record deliberately set (board 7266d016), 5 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision". Base: main `4ab68541e1`; branch `claude/movement-correction-7266d016`. Covered sources changed: `core/hire-correction.ts` and `core/hire-employment-information.ts` (the hire-correction walk now shares one lineage decision, and version 1 is the hire's own record when a movement is dated on the first day of the dated history; no data shape read by a provider changes). No provider root, outbound field, transform, approved purpose or transport changes, and no AI tool is introduced. Exactly 28 digest literals change from main's `9b6d828072dc112141dd4cb45ce13cc3c2ca5a6fda884f3a2c1f4f408e7c4123` (1,883 files) to `3a6e9d7092eae0a909ba36453aa4f8fa45d4ee5eafca128b9c734e7730bebcdc` (1,883 files); reversing them restores main's registry byte for byte. Module-agent manifest regenerated after the approvals: `a07ba7cb…` to `2ae522bd5922400da9355bafa62e9eb83c3e7e96fc76564cc03c72da76cacb1a` (497 files). Both `--check` commands pass. Merged with main 17175126a2: the approvals file and both manifests were taken from main and regenerated on the merge, not hand-merged; the 28 digests move from main's `43acaf7e454418957b2234845f4379b62996bb36f68a7e4136c87b128cc7f0d8` to `5fdb49437d12d3c382760c5e8cc7ce516195c901ba604091efae50d661d18ca9` (1,883 files), and the module-agent manifest is `9096b610ffd1199f948d5f680e3008c0b36293e1b77271c5fbb8bf7971ff985b` (497 files); both `--check` commands pass on the merge. No production authority.

PCB detail follows the LHDN slip's Steps 1-5, display only (board 84c6bd0d, Release B), 5 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision". Base: main `4ab68541e1`; branch `claude/pcb-detail-layout-84c6bd0d` at `23ef796e48`. Covered sources changed: `core/payroll-tax-basis-notices.ts` (new bounded, permission-checked income tax correction history read for one payslip), `core/pcb-explain.ts` (PCB detail section order; no money calculation changes), `lib/payroll-tax-basis-notices.ts` (history entry types and limit) and the six `messages/*.json` catalogues. No provider root, outbound field, transform, approved purpose or transport changes, and no AI tool is introduced. Exactly 28 digest literals change from `9b6d828072dc112141dd4cb45ce13cc3c2ca5a6fda884f3a2c1f4f408e7c4123` (1,883 files) to `6e9d1c9f231e8801f103929dca250284b8ed217bd51f6c2d18b00e02b0dc5c03` (1,883 files); reversing them restores the base's registry byte for byte. Module-agent manifest regenerated after the approvals: `a07ba7cb0d2485556885b39f78bd8b6c21ecd2fe365679a44f484a24acd90883` (497 files) to `16f6d06b26001f568eaf25bbae95de022f33a5fca76f7c4b15ba8a8ad073bfe5` (497 files). Both `--check` commands pass. No production authority.

PCB detail Step 3 names the Table 1 row for P₂ (board 84c6bd0d, Release B follow-up), 5 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision". Base: main `4ab68541e1`; branch `claude/pcb-detail-layout-84c6bd0d` at `cba3dccd6e`. Covered sources changed since the previous entry: `core/payroll-view.ts` (new scope-checked, read-only `pcbAdditionalBand`), `localization/country-pack.ts` and `localization/my/index.ts` (optional `pcbAnnualTaxBand` on the pack surface), `localization/my/payroll.ts` (`annualTaxFor` exported, arithmetic unchanged) and the six `messages/*.json` catalogues. No provider root, outbound field, transform, approved purpose or transport changes, and no AI tool is introduced. Exactly 28 digest literals change from `6e9d1c9f231e8801f103929dca250284b8ed217bd51f6c2d18b00e02b0dc5c03` (1,883 files) to `bc9541a8ff36334b4d0ff476d879063700f0635c9bbf5ef700bf664bfc638447` (1,883 files); against the base's `9b6d828072dc112141dd4cb45ce13cc3c2ca5a6fda884f3a2c1f4f408e7c4123` the branch now carries this one change. Module-agent manifest regenerated after the approvals: `16f6d06b26001f568eaf25bbae95de022f33a5fca76f7c4b15ba8a8ad073bfe5` (497 files) to `abcba3ebd3f079ee39c8f1f9dcd3e68b195161cdb1703ab439d70f54467597a6` (497 files). Both `--check` commands pass. Then merged with main `17175126a2` (board c0d8f827): the approvals file and both manifests were taken from main and regenerated on the merge, not hand-merged; the 28 digests move from main's `43acaf7e454418957b2234845f4379b62996bb36f68a7e4136c87b128cc7f0d8` to `b1fabf73ca0ea939c88367856777986ad3f3554b6e0d9a7017a2aa7d6fec2c69` (1,883 files), and the module-agent manifest from main's `b3005ebbd756c344e1e470988f7d762ee6a023725893f439023a00ee06e596d4` to `cc07bea386722a44fb58349f3303b3a741295487bbbdc3f2183bdb49fa878789` (497 files). Both `--check` commands pass on the merge. No production authority.

Combined staging candidate for boards 82a98bda (PR 422), de4294b2 (PR 423), 7266d016 (PR 424) and 84c6bd0d Release B (PR 425), 5 December 2026, staging only. This uses the same standing owner approval; the owner's words of 12 November 2026 were "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision". Base: main `1f07f55517` (board 6c833a14 merged after the first combination on `17175126a2`). The branch `claude/staging-batch-20261205` merges the four PR heads. The covered sources changed are exactly the union of the four entries above. The approvals file and both manifests were taken from main and regenerated on the combined tree, not hand-merged. No provider root, outbound field, transform, approved purpose or transport changes. Exactly 28 digest literals move from main's `e72ef267…` to `297a44ca3034ebf8463e545761fa023453d7cb0f7a9dd5f607f7a3cc07a42ac9` (1883 files). The module-agent manifest was regenerated after the approvals: `62eaa01751ebd50d1ffe8d1d53b639b029cca310d34059a3dba8751bd4eafde6` (497 files). Both `--check` commands pass on the merge. No production authority.

Organisation business units (board bdaae643, PR 421) merged with main `4950936536` (the combined staging candidate for boards 82a98bda, de4294b2, 7266d016 and 84c6bd0d Release B, with PRs 432 and 433), 5 December 2026, staging only; same standing owner approval of 12 November 2026. The approvals file and both manifests were taken from main and regenerated on the merge, not hand-merged. The 28 approvals move from main's `297a44ca…` to `f39a1b70448c14b4124f2dde3ffa9245e6b9ea9c5bd0365b661fbee9a8416560` (1,883 files); the module-agent manifest was regenerated after the approvals: `f0eb693f1257850f76e068e051b4df98ff64fa5432a3fa0313f897e7dcc743dc` (497 files). Both `--check` commands pass on the merge. Migration order 8170 → 8190 → 8210 → 8230 is unchanged. No provider root, outbound field, transform, approved purpose or transport changes. No production authority.

Reward year data sync and Data Centre status line (boards 182c7136 + 88e26a6f, PR 427) merged with main `b780889705` (board bdaae643), 5 December 2026, staging only; same standing owner approval of 12 November 2026. The approvals file and both manifests were taken from main and regenerated on the merge, not hand-merged. The 28 approvals move from main's `f39a1b70…` to `05b82c094f5aa624c3001ecd71cd8ced4b705c050c1175e60268aa745e36b230` (1,883 files); the module-agent manifest was regenerated after the approvals: `3a447b9b218cfc8df923e424d07c2740da82581b83faa303fe04720b5a263d3c` (497 files). Both `--check` commands pass. The removed TypeScript roster's wording change from bdaae643 carries into `packs/rewards/data-update.ts` (the structure_pending refusal now names the Organization page). Migration order 8210 → 8230 → 8270. No provider root, outbound field, transform, approved purpose or transport changes. No production authority.

Reprocess Required outstanding read scans the run's payslips once (release gate timeout on the a1a80747 reprocess list, found while proving PR 430), 5 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision", relayed by the release coordinator. Base: main `15cab8837a`; branch `claude/reprocess-outstanding-scan-once`. Covered source changed: `core/payroll.ts` (`runOutstandingTx` only: the stale-with-payslip statement reads the run's payslip employments once in a materialized CTE instead of a correlated EXISTS; same rows, same order, same row security). No provider root, outbound field, transform, purpose or approval scope changed. The approvals file and both manifests were regenerated with the repository's generators: the 28 approvals move from `05b82c09…` to `6697a96c1c72686ffddc29aa235609d6a0744c2a7e686f6854a228b39c2d5a6f`; the module agent manifest is `4901ddcf6d6c8bdc93728f282b12cce812dbfe920e9ba42080aec18188896a35`.

Leavers' and joiners' time-based pay clipped per day to the payroll tenure (board 11feba6f, PR 430), 5 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision". Merged with main `b780889705` (board bdaae643). Covered sources changed: `core/payroll.ts`, `core/payroll-formula-inputs.ts`, `core/payroll-overtime-pattern.ts`, `core/payroll-employment-eligibility.ts` and `core/attendance-allowance-context.ts` (overtime, shift, hours and allowance inputs are clipped per day to hire..payroll end; no data shape read by a provider changes). The approvals file and both manifests were regenerated on the merge, not hand-merged. No provider root, outbound field, transform, approved purpose or transport changes, and no AI tool is introduced. Exactly 28 digest literals move from main's `f39a1b70…` to `7bcfcd834c997f23b479d22b5717f647dce6f891371fdbd21f1254fbde53cb0f` (1,883 files); the module-agent manifest was regenerated after the approvals: `bf4f43dbd426d4e631f03db1109c48fb764c1c98eedf952a941f648855b2eaa8` (497 files). Both `--check` commands pass. No production authority.

Combined staging candidate for PR 437 (Reprocess Required outstanding read scans the run's payslips once) and PR 430 (board 11feba6f, leavers' and joiners' time-based pay clipped to the payroll tenure), 5 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision", relayed by the release coordinator. Branch `claude/leaver-time-clip-11feba6f-release3` merges PR 437 `d63223f4dd` and then PR 430 `1c2041186a` into main `15cab8837a`. The approvals file and both manifests were taken from the PR 437 side and regenerated on the merge with the repository generators, not hand-merged. The covered source list is unchanged (1,888 files); the changed covered sources are payroll computation internals only (`core/payroll.ts`, `core/payroll-formula-inputs.ts`, `core/payroll-overtime-pattern.ts`, `core/payroll-employment-eligibility.ts`, `core/attendance-allowance-context.ts`). Exactly 28 digest literals move from `6697a96c…` to `08257894c106225cdc3c383a52a228b316f5268e0cd16e26189cc8274deab07e`; the module-agent manifest was regenerated after the approvals: `a5bef7fe8e5d8b208df3317cdb12c901cf71e8c60f0602caac2a46b56cc447bd` (497 files). Both `--check` commands pass. No migration. No provider root, outbound field, transform, approved purpose or transport changes. No production authority.

Branch performance rating table and YER Branch in Data Centre (boards 36a2e10b + a40dcebd, migration 8290), 5 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision", relayed by the release coordinator. Base: main `17175126a2`; branch `claude/branch-ratings-36a2e10b`. Covered sources changed: `packs/rewards/branch-ratings-model.ts` and `packs/rewards/branch-ratings.ts` (new: the rating table, the YER Branch rows, their uploads and the `withBranchTable` pricing overlay), `packs/rewards/service.ts` (a branch-factor review prices from the table and the YER Branch; stored entries untouched; the facts file no longer writes the YER Branch or segment), `packs/rewards/merit-binding.ts` (the optional `branch` fact), `packs/rewards/advisor.ts` (the Rewards advisor builds its candidates from the same priced entries the review shows, so its deterministic figures match the review; it sends no branch, segment or rating field), `packs/rewards/config-change-model.ts` (two Activity log areas), `core/bulk-job-lanes.ts` and `lib/bulk-job.ts` (the `reward_branch_recalc` job kind), `core/notifications.ts` and `core/notification-registry.ts` (the `rewards.branch-inputs-changed` notice), `core/company-refs.ts` (the `reward_branch_rating` company referrer), `lib/ai/agent-capability-inventory.ts` (the new server actions classified `backlog:approve` or internal) and the six `messages/*.json` catalogues. No provider root, outbound field, transform, approved purpose or transport changes, and no AI tool or action is introduced. Exactly 28 digest literals change from main's `43acaf7e…` to `5f0c3dd080b39ba216f3495a8eff3b0bacefba18fd468f9cfd0974e339eab413` (1,885 files; the two new Rewards files join the scope through `packs/rewards/service.ts`); reversing them restores main's registry byte for byte. Module-agent manifest regenerated after the approvals: `1eeba1ce5ea9817f6a2e13172a768902d57e698f926d2a5b7114189640cc6c2b` (497 files). Both `--check` commands pass. Grants no production authority.

Follow-up on the same branch (boards 36a2e10b + a40dcebd, PR 429), 5 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision", relayed by the release coordinator. Base: main `17175126a2`. Covered sources changed: `packs/rewards/branch-ratings.ts` (the YER Branch view reports `canManage`; a PBP gets a read-only view of their released reviews' people and companies; the template is refused unless the reader maintains the section) and the six `messages/*.json` catalogues (the read-only note). No provider root, outbound field, transform, approved purpose or transport changes, and no AI tool or action is introduced. Exactly 28 digest literals change from `5f0c3dd0…` to `6a48e2ad8ac767488e4a92688912898871c801e5791c789667d9dbaa0aa0930d` (1,885 files); reversing them restores the previous registry byte for byte. Module-agent manifest regenerated after the approvals: `99c6b1e2e01dd70851c92b4fcdcd8010b782f76b6c2d56e804a939559a57cadf` (497 files). Both `--check` commands pass. Grants no production authority.

Re-bind after merging main `1f07f55517` (board 6c833a14 Payroll Exclusion, migration 8210, PR 419) into the Branch ratings branch (boards 36a2e10b + a40dcebd, migration 8290, PR 429) at `fddad4ec4e`, 5 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision", relayed by the release coordinator. Each side's covered-source changes are recorded in its own entries above; the merge adds nothing else, and the approvals file and both manifests were taken from main and regenerated on the merged tree, not hand-merged. No provider root, outbound field, transform, approved purpose or transport changes. The 28 digests move from main's `e72ef267…` to `181eac5e7e5ea7fe114c4442333373d60158d0d48ea19d279eb1bbfbe0f0db5a` (1,887 files); the module-agent manifest is regenerated after the approvals: `09d9b1337d13d0f18ce664428e5c0bfe241f49136cd2abba9a8db1b66b94977a` (497 files). Both `--check` commands pass on the merge. No production authority.

Branch performance rating table and YER Branch in Data Centre (boards 36a2e10b + a40dcebd, migration 8290, PR 429) release candidate rebuilt without board 11feba6f (PR 430, taken out of the release chain by the release coordinator after its gates failed), 5 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision", relayed by the release coordinator. Branch `claude/branch-ratings-36a2e10b-release2` merges the PR head `a3d8bbd684` into main `15cab8837a` (boards 182c7136 + 88e26a6f and PR 436), reusing the conflict resolutions of the earlier candidate `790e5e8c50` for every file PR 430 does not touch; PR 430's files keep main's bytes. The approvals file and both manifests were taken from main and regenerated, never hand-merged: exactly 28 digest literals move from main's `05b82c09…` to `d78bee25874b3a2a74db290d984a89307609b71c243947e53155b994805fbf57` (1,890 files); the module-agent manifest was regenerated after the approvals: `7de9d2ba5334621732a15306a683681b3158153ecd13e3535ec377ba8ab2d8f0` (497 files). Both `--check` commands pass. No provider root, outbound field, transform, approved purpose or transport changes. No production authority.

IR / ER cases applied automatically in Team Review, and "IR / ER case" wording (boards 5932fc04 + 8144aa3b, migration 8310), 5 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision". Base: main `17175126a2`; branch `claude/ir-er-cases-5932fc04`. Covered sources changed: `packs/rewards/engine.ts`, `packs/rewards/model.ts` and `packs/rewards/service.ts` (an active IR / ER case on the new case list removes the promotion, the bonus or the increment it names; the entry's `caseEffects` projection is read from the database), `packs/rewards/advisor-model.ts` (such a case is one more reason for the existing closed `ineligible` missing reference: no case reference, note, date or effect is added to any candidate), `packs/rewards/access-policy.ts`, `access-policy-model.ts`, `activity-access.ts` and `config-change-model.ts` (the Group ER contact role, the Data Centre and Activity destinations, the `er_case` change-log area), `core/notifications.ts` and `core/notification-registry.ts` (the count-only eligibility notice), `db/schema.ts` (the nullable column) and the six message catalogues (wording). Case details stay in the case list and never reach a provider. No provider root, outbound field, transform, approved purpose or transport changes. Merged with main `1f07f55517` (board 6c833a14, migration 8210) at the re-bind: the approvals file and both manifests were taken from main and regenerated rather than hand-merged, and the merge adds no covered-source change beyond each side's own entry. The 28 digests move from main's `e72ef267…` to `40058561bbcab1bb1dc5c1bbc5c7a253ae3ec8276dafaf364edf658a45263c5f` (1,888 files); the module-agent manifest is regenerated after the approvals: `ce40395f972a865eb4b2996397fb39f27d35ac42240ba289df8ff869f4575606` (497 files). Both `--check` commands pass. No production authority.

IR / ER cases applied automatically in Team Review (boards 5932fc04 + 8144aa3b, migration 8310, PR 428) release candidate rebuilt without board 11feba6f (PR 430, taken out of the release chain by the release coordinator), 5 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision", relayed by the release coordinator. Branch `claude/ir-er-cases-5932fc04-release2` merges the PR head `b5baf49416` into the 8290 release candidate `12f5708ebc` (main `15cab8837a` plus boards 36a2e10b + a40dcebd, PR 429), reusing the resolutions and the coordinator-approved fixes of the earlier candidate `c442503f5b` for every file PR 430 does not touch; PR 430's files keep main's bytes. The approvals file and both manifests were taken from `12f5708ebc` and regenerated, never hand-merged: exactly 28 digest literals move from `d78bee25…` to `c0778858cfc17755e189fca341899b2850ad010821d569b937e17622ba98fc21` (1,893 files); the module-agent manifest was regenerated after the approvals: `7af318b1a41514b8752f3facfe139dd4801db45b72bff9fda27d2df3bcc714c6` (497 files). Both `--check` commands pass. The IR / ER case actions stay handoff-only for the AI (discipline records). Migration 8310 keeps its coordinator-approved bytes (8290's readiness read and change-log areas; hash change before first application, docs/MIGRATION-ALLOCATION.md). No provider root, outbound field, transform, approved purpose or transport changes. No production authority.

Gate fixes on the 8290 release candidate (boards 36a2e10b + a40dcebd, migration 8290, PR 429; full gate 47515606485), 5 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision", relayed by the release coordinator. Branch `claude/branch-ratings-36a2e10b-release2` on main `15cab8837a`, after `08556647bf`. Covered source changed: `packs/rewards/service.ts` only (the facts import and the person-page save keep a review's own YER Branch and segment only while the review prices from the Branch performance rating table; no AI tool, prompt or outbound field). The approvals file and both manifests were regenerated with the repository generators, never hand-merged: exactly 28 digest literals move from `d78bee25…` to `5f53289ab3621d40e3b91e29c63c87e4bfae8228f09fb8dc6f2203f8066454ad` (1,890 files); the module-agent manifest was regenerated after the approvals: `d7e04370dcfbddf2b890d04bf7cf492989d605af9a2b9d78137e799adaef608f` (497 files). Both `--check` commands pass. No provider root, outbound field, transform, approved purpose or transport changes. No production authority.

Re-bind after merging the 8290 gate fixes (`5133d0b681`) into the 8310 release candidate (boards 5932fc04 + 8144aa3b, migration 8310, PR 428, branch `claude/ir-er-cases-5932fc04-release2`), 5 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision", relayed by the release coordinator. Covered source changed by the merge: `packs/rewards/service.ts` (the 8290 facts-ownership fix only). The approvals file and both manifests were taken from the 8310 side and regenerated with the repository generators, never hand-merged: exactly 28 digest literals move from `c0778858…` to `0a88552bbca25595101ca48e151e4ade78fff595fd0f1d07401229c555d65b42` (1,893 files); the module-agent manifest was regenerated after the approvals: `e327049866e70b2184072ee21357603203364fb7edcd067a430e5c45ab55442b` (497 files). Both `--check` commands pass. No provider root, outbound field, transform, approved purpose or transport changes. No production authority.

Branch performance rating table and YER Branch in Data Centre (boards 36a2e10b + a40dcebd, migration 8290, PR 429) combined with PR 437 (Reprocess Required outstanding read) and PR 430 (board 11feba6f, leavers' and joiners' time-based pay clipped to the payroll tenure), release3 candidate, 5 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision", relayed by the release coordinator. Branch `claude/branch-ratings-36a2e10b-release3` merges PR 437 `d63223f4dd`, then PR 430 `1c2041186a` (resolutions of `d33269f196`), then the 8290 branch `c9d3d1f1ed` into main `15cab8837a`. The approvals file and both manifests were taken from the PR 437 + PR 430 side and regenerated on the merge with the repository generators, not hand-merged; both sides' review notes are kept. Exactly 28 digest literals move from `08257894…` to `8ce5cbe2d5a0cb50b6b22d358e63b191ae9a16b56cc3600a2af8111fbfe2b5f9` (1,890 files); the module-agent manifest was regenerated after the approvals: `1cb4fd2b413a1b58b87cc4c0545655c067465159c705d6590d7838279c97f875` (497 files). Both `--check` commands pass. Migration order 8230 -> 8270 -> 8290. No provider root, outbound field, transform, approved purpose or transport changes. No production authority.

Payroll Process: Unlock from the list with the closed-run change log, combined By Import rows, scoped Revert and tax-hold resolution (board 02e2e6f6), 5 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision". Base: main `4ab68541e1`; branch `claude/period-unlock-02e2e6f6`. Covered sources changed: `core/payroll.ts`, `core/payroll-view.ts`, `core/payroll-history-maintenance.ts`, `core/payroll-history-revisions.ts`, `core/payroll-tax-basis.ts`, `core/payroll-tax-holds.ts`, `db/schema.ts` (the `payroll_closed_run_change` table of migration 8250), `lib/payroll-history-maintenance.ts`, `lib/permissions.ts`, `packs/payroll/service.ts` and the six `messages/*.json` catalogues (closed-run change recording and Unlock marking, the Unlock preview and row-action reads, the grouped import view, the scoped Revert, the tax-hold resolution event, new screen strings). No provider root, outbound field, transform, approved purpose or transport changes, and no AI tool is introduced. Exactly 28 digest literals change from `9b6d828072dc112141dd4cb45ce13cc3c2ca5a6fda884f3a2c1f4f408e7c4123` (1,883 files) to `6173c84378b571e83bee9d85ef9c265bdac12bb1d0328dcb8a150bec1cb385b5` (1,883 files); re-bound again after the focused-run fixes, so the intermediate `515a88459c45464d06ab843f455a7f4d35dcb3882d248801b916304d6ff8336a` of `c3b4c16e76` is superseded. Module-agent manifest regenerated after the approvals: `6e9ed564b682f3a9221f0e56efa554ea22060d5acabceb04a3b5a06094dd084c` (497 files; was `a07ba7cb0d2485556885b39f78bd8b6c21ecd2fe365679a44f484a24acd90883`). Both `--check` commands pass. No production authority. Further covered changes after that re-bind (multi-select revert of a combined row in one reviewed removal; the corrected Unlock refusal for an import-replaced run) and a merge with main `17175126a2` (board c0d8f827) on 5 December 2026: the approvals file and both manifests were taken from main and regenerated on the merge, not hand-merged. The 28 digests move from main's `43acaf7e…` to `7f96b551401193cd8dc3bd7ede7e243811447aa1b7667f2a359c87c24395df3d` (1,883 files); module-agent manifest `682292e0346f496c53354bd01d23725a98d362617e4aa64fa0bfb80a95a242e5` (497 files). Both `--check` commands pass. No production authority. Re-bound again after the widened removal binding (owner approval 5 December 2026, migration 8250) changed `core/payroll-history-revisions.ts` (the confirmation checks every chosen import's once-only rule before writing; the grouped view no longer lists a removal's own run as an import); the 28 digests move from `7f96b551…` (1,883 files) to `71ba4b6eb009dee0e0a078cdb4ece19aaa417e5149c783f0c2ea9af2220adee3` (1,883 files; the intermediate `44e46236…` of `8c31e458e3` is superseded), module-agent manifest `0bceec2c0ae910e523b6458453b2fd14543439bfe2847c6b2fef872dfa2a1724` (497 files), both `--check` commands pass, same standing owner approval quoted above, no provider root, outbound field, transform, approved purpose or transport changes, and no production authority.

Re-bind after merging main `1f07f55517` (board 6c833a14, migration 8210, PR 419) into the period unlock branch (board 02e2e6f6, migration 8250, PR 426), 5 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision". No transform, field or purpose changed. Provider data source digest `e72ef267320f59568acb1ec3473f708a73b2cbf45d3d0b37e230ccaade6ae2f5` -> `08ee59862ccc025ac2d109aeb9a80003445bb629df493f7a5466a131b0a551fa` (1,885 files); module agent source digest `f9fa7d937e88bf890ab0257248f303bf8e8478fd2b25ef7db99b63b877f2a0f3` (497 files).

Re-bind after merging main `4950936536` (combined staging release: boards 82a98bda, de4294b2, 7266d016, 84c6bd0d Release B; PRs 432, 433) into the period unlock branch (board 02e2e6f6, migration 8250, PR 426), 5 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision". No transform, field or purpose changed. Provider data source digest `297a44ca3034ebf8463e545761fa023453d7cb0f7a9dd5f607f7a3cc07a42ac9` -> `79fa783c627724d99b9d58f50e8dfc0e67a71d2af8864ad596da90b30367dc6e` (1,885 files); module agent source digest `10901bdbad750179fb172248e675c7d70362a171f482c4e265ba54f8b9341ca8` (497 files).

Re-bind after merging main `b780889705` (board bdaae643, migration 8230, PR 421) into the period unlock branch (board 02e2e6f6, migration 8250, PR 426), 5 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision". No transform, field or purpose changed. Provider data source digest `f39a1b70448c14b4124f2dde3ffa9245e6b9ea9c5bd0365b661fbee9a8416560` -> `dbe6dd11c002ef719fa5ab98b0cd469d2f1bab29b80759e334f34a55e9a9b439` (1,883 files); module agent source digest `cafa5d9288047311a667f0c7f6921a0011d5c4bfeee3fcc639a2638467a6a639` (497 files).

Re-bind after renumbering the period unlock branch's migration 8250 to 8350 (board 02e2e6f6, PR 426; comment-only changes in core/payroll.ts naming the migration), 5 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision". No transform, field or purpose changed. Provider data source digest `dbe6dd11c002ef719fa5ab98b0cd469d2f1bab29b80759e334f34a55e9a9b439` -> `e95c6a9f4e4a8752bab1666106722137f936da4c8f8efb9acf48e6543e62aabc` (1,883 files); module agent source digest `df681face81babd968a7f9e03c1d7fcdc8162efb4c93a4dc63872690c2d27132` (497 files).

Re-bind after merging main `15cab8837a` (boards 182c7136 + 88e26a6f, migration 8270, PR 427; CI PRs 435 and 436) into the period unlock branch (board 02e2e6f6, migration 8350, PR 426), 5 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision". No transform, field or purpose changed. Provider data source digest `05b82c094f5aa624c3001ecd71cd8ced4b705c050c1175e60268aa745e36b230` -> `cf921ae6a74ff837a6380e6b71047dd889331f215c3b47b1d70b033437af7826` (1,888 files); module agent source digest `cf0fb68f1fe37decf7817d2031d8e0e431984665679bbb7312b5f80ab1045246` (497 files).

Re-bind after renumbering the period unlock branch's migration 8350 to 8280 (board 02e2e6f6, PR 426; comment-only changes in core/payroll.ts naming the migration), 5 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision". No transform, field or purpose changed. Provider data source digest `cf921ae6a74ff837a6380e6b71047dd889331f215c3b47b1d70b033437af7826` -> `0ccdb73d4043b93a004457fbca6a9aed65a6e0becc87054604e31d0bfd4f1f82` (1,888 files); module agent source digest `3bd146cbe42f76d11ace9095c5406addd5b13bb562cf32341bb2e3603261ff8e` (497 files).

Re-bind after merging PR 437 (`d63223f4dd`, board a1a80747 list timeout; carried in the 02e2e6f6 staging release at the coordinator's request) into the period unlock branch (board 02e2e6f6, migration 8280, PR 426), 5 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision". No transform, field or purpose changed. Approvals and both manifests regenerated by the generators on the merged tree. Provider data source digest `0ccdb73d4043b93a004457fbca6a9aed65a6e0becc87054604e31d0bfd4f1f82` -> `41193abe4a07d06a410dbdf6cff209da9fa3c23e5b717ec9c930fb09575a2ae5` (1,888 files); module agent source digest `15037c27daa45d0e603419b2b3002f2887a9aeea980b7cbf836d7963e07e84a4` (497 files).

Re-bind after renumbering the period unlock branch's migration 8280 to 8390 (board 02e2e6f6, PR 426; comment-only changes in core/payroll.ts naming the migration), 5 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision". No transform, field or purpose changed. Provider data source digest `41193abe4a07d06a410dbdf6cff209da9fa3c23e5b717ec9c930fb09575a2ae5` -> `839706d673f3ca8fcc514dd111bacc967c76f7f83d2f0bcdd7c242cd31332f10` (1,888 files); module agent source digest `6462cd9d7363cf1d769e10aa4133f029978ca2f85b8975cc72f733b2a79fb829` (497 files).

Re-bind after renumbering the period unlock branch's migration 8390 to 8300 (board 02e2e6f6, PR 426; comment-only changes in core/payroll.ts naming the migration), 6 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision". No transform, field or purpose changed. Provider data source digest `839706d673f3ca8fcc514dd111bacc967c76f7f83d2f0bcdd7c242cd31332f10` -> `a48ccc6ba311083599d11f582fa96d07e6787014a491d38e41694fdae92e3ca8` (1,888 files); module agent source digest `3f02752b01396a21bba917d1b3c39b93a7630c38926259a6d73c0b8ba5a43a4c` (497 files).

Re-bind after merging main `2625f013a9` (boards 36a2e10b + a40dcebd, migration 8290; PRs 437, 430, 439, 440) into the period unlock branch (board 02e2e6f6, migration 8300, PR 426), 6 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision". No transform, field or purpose changed. Approvals and both manifests regenerated by the generators on the merged tree. Provider data source digest `8ce5cbe2d5a0cb50b6b22d358e63b191ae9a16b56cc3600a2af8111fbfe2b5f9` -> `693439e35c8f8cb575424bae5667da5f1061dfd29feb4bbc206e54a26487561b` (1,890 files); module agent source digest `f4fcc692ef67980d291d6a7b3b726feb59ef4a9cf8a0c63719ead8a5e1bccc44` (497 files).

IR / ER cases applied automatically in Team Review (boards 5932fc04 + 8144aa3b, migration 8310, PR 428) release4 candidate: branch `claude/ir-er-cases-5932fc04-release4` merges the released main `1cf69e8601` (8290 release3 with PR 437 + PR 430, then PR 439, PR 440 and BOARD 1's 8300, board 02e2e6f6) into the 8310 candidate `b37617096d`, 6 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision", relayed by the release coordinator. The approvals file and both manifests were taken from the 8310 side and regenerated on the merge with the repository generators, not hand-merged; both sides' review notes are kept. Exactly 28 digest literals move from `0a88552b…` to `4e105af96db9fd05e6ed6c88cfd4d37767a89bd4fc01a408c5d81253dd6a2c5c` (1,893 files); the module-agent manifest was regenerated after the approvals: `8cfba681fc21b54d04d3cc8787d2a64b75a343ec3c85308272dd2aec6631226a` (497 files). Both `--check` commands pass. Migration order 8290 -> 8300 -> 8310. No provider root, outbound field, transform, approved purpose or transport changes. No production authority.

IR / ER cases (boards 5932fc04 + 8144aa3b, PR 428) release5 candidate: branch `claude/ir-er-cases-5932fc04-release5` from release4 `a1e51576a8` (main `1cf69e8601` merged), 6 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision", relayed by the release coordinator. The migration is renumbered 8310 -> 8410 (after 8330 and 8370), and the four full-gate 47560311541 failures are fixed; inside the provider closure only comments naming the migration number change (core/notification-registry.ts, db/schema.ts and seven packs/rewards files). No provider root, outbound field, transform, approved purpose or transport changes. The provider data source manifest was regenerated by `scripts/ai-provider-data-source-manifest.mjs`: exactly 28 digest literals move from `4e105af96db9fd05e6ed6c88cfd4d37767a89bd4fc01a408c5d81253dd6a2c5c` to `50b09e794066f431b170f0e6e164f59c3fcc73bf84601f90d886407d0171ca42` (1,893 files); the module-agent manifest was regenerated after the approvals by `scripts/ai-agent-source-manifest.mjs`. Both `--check` commands pass on the final tree. No production authority.

Team Review duplicate sections removed (board a96e7457), 7 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision". Base: main `af1634bd7f`. Branch `claude/team-review-detail-a96e7457` at `cc0ce7e9dd`. Covered sources changed: `messages/*.json` (Team Review salary and bonus table labels in six locales; unused labels removed). The Rewards page and desk files changed are presentation only. No provider root, outbound field, transform, approved purpose or transport changes. Provider-data transform source digest `50b09e79…` -> `e3cdf3b8…` (28 approval records re-bound); agent source manifest regenerated after the approvals file. Full gate 47743007319 refused at the manifest check before any test ran, which this re-bind repairs.

Release batch 2 (boards 87938611 information correction edit, PR 444; 4c00b112 Employee Lifecycle menu, PR 445), 7 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision". Branch `claude/release-batch2-87938611-4c00b112` from the a96e7457 candidate `3347672e9a` (main `af1634bd7f` + a96e7457 + the leave-test year-end fix, PR 447). Covered sources changed: core/assignment-record-source.ts, core/movement-history.ts, core/movement.ts and lib/information-correction-withdrawal.ts (deleting or editing an Excel-imported correction restores its record line; domain logic only), lib/lifecycle-v9-navigation.ts and lib/product-context/destinations.ts (menu placement), and messages/*.json (labels in six locales). No provider root, outbound field, transform, approved purpose or transport changes. Exactly 28 digest literals move from `e3cdf3b8c3983612cfa8716a27aade626ab7375059832bdf6b8b58e77572b870` to `fff9e9ca2bbb1e2308326360a272bf983ad3ed00e54d0612664bd16bc2f17bfc` (1,893 files); the module-agent manifest was regenerated after the approvals file. Both `--check` commands pass. No production authority.

Release 8430 candidate (board 6ea6a6fc cancel a reward review, migration 8430, PR 446), 7 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision". Branch `claude/release-8430-6ea6a6fc` from release batch 2 `9cb44fe8be`. Covered sources changed: core/notification-registry.ts and core/notifications.ts (the new "review cancelled" notice to the approvers who were waiting), packs/rewards/service.ts (Cancel review decided by the one SQL decider app.reward_review_cancel_allowed) and messages/*.json (six locales). No provider root, outbound field, transform, approved purpose or transport changes. Exactly 28 digest literals move from `fff9e9ca2bbb1e2308326360a272bf983ad3ed00e54d0612664bd16bc2f17bfc` to `399f513fddef236a953f68fdda2245d64fc9b7e2be94352657443d8f38aef2e0` (1,893 files); the module-agent manifest was regenerated after the approvals file. Both `--check` commands pass. No production authority.
Group structure and organisation tags restored (board bdaae643 plan revision 2: the owner-approved reversal of the 8230 change; migration 8450), branch `claude/group-structure-restore-bdaae643` from main `af1634bd7f`, 7 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision". Covered sources changed back to their pre-8230 text (main `4950936536`), with later work kept: the Organization page and company settings (Parent company), the Group structure page and its actions (the decision and Continue forms now keep the app frame, ADR 0181), `core/company-organisation.ts` (run type gains the retained `business_unit` kind and `closed` state), the guidance, product-context destinations and semantic-model text, the five "Group structure" refusal and gap texts, `lib/ai/agent-capability-inventory.ts` (the restored Group structure actions and `setCompanyParentAction` classified as before 8230; the Organization page Business Unit actions dropped), `core/company-business-unit-retag-job.ts` (a no-op handler for the retired installed kind), `core/company-refs.ts` and `lib/bulk-job.ts` comments, and the `messages/*.json` catalogues. No provider root, outbound field, transform, approved purpose or transport changes: the existing `organisation_tagging` guidance topic keeps its identity and fields and names the Group structure page again; no AI action or purpose is added. The provider data source manifest was regenerated by `scripts/ai-provider-data-source-manifest.mjs`: exactly 28 digest literals move from `50b09e794066f431b170f0e6e164f59c3fcc73bf84601f90d886407d0171ca42` to `96a5be628b2c268d02d921df56b3d57aaa9cdc8ff46ee1b5666b59868fce123c` (1,895 files); the module-agent manifest was regenerated after the approvals by `scripts/ai-agent-source-manifest.mjs`: `cf602613335cabecb60b9ff6e6884852d8cf6c5ea4d243dc6c2d7bb86664fa00` (497 files). Both `--check` commands pass on this tree. Regenerate again if the branch changes before release. No production authority.

Release 8450 candidate (board bdaae643 Group structure restored, migration 8450, PR 443), 7 December 2026, staging only; same standing owner approval, the owner's words of 12 November 2026: "And I approve fully on the rebinding and the AI approval, dont have to wait for my decision". Branch `claude/release-8450-bdaae643` merges `cbc7c543d2` onto the 8430 candidate `b4a4b40702`. The approvals file and both manifests were taken from the 8430 side and regenerated on the merge, not hand-merged. The covered sources bdaae643 changes are those reviewed in its own paragraph above (reversal to the pre-8230 text; no provider root, outbound field, transform, approved purpose or transport changes). Exactly 28 digest literals move from `399f513fddef236a953f68fdda2245d64fc9b7e2be94352657443d8f38aef2e0` to `ed943c457c60dfa5ac45e71da8cba9dba2f7f71680e7cb7ccbeff9b07da29f4c` (1,895 files); the module-agent manifest was regenerated after the approvals file. Both `--check` commands pass. Migration order 8410 -> 8430 -> 8450. No production authority.
