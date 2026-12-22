/** Source-preservation guard only. Never imports application fixtures or grants release authority. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
const BASELINE_SHA="b1a7affec35ccb616ddebf276dc211f24ef77a85d6fbdf5016c9bc6dad6b61f0";
// Exact reviewed PR62 additions. The original split oracle remains immutable.
const REVIEWED_DELTA_SHA='f9f477e5d99eaf78642dccdf1567d736fa2af7755cbdee25f57c614e78a8a2df';
const REVIEWED_SOURCES=Object.freeze({
 org:Object.freeze({baselineSha256:'03576b64d447b8338f724f0625a53de16ce473dee94a32ec3eb3bb8d2a9671a0',reviewedSha256:'2512747bb6c33510d2458365a980917f990cc2de6844a64bf027cf58a7b535fe',hunks:3}),
 fixture:Object.freeze({baselineSha256:'c6bf6085da5642b78873a69dbb801e6143f042c2091b71fe94d97681a55d4828',reviewedSha256:'d325fa02e1a5be12e6bfc363aa38c3c743c29b61f3bc239386421e1dbf50956a',hunks:6}),
});
// Exact reviewed 10360 (board 0bf0b3f9 D3) additions, applied after PR62: liveOldQual() restores the scoped
// pre-0515 person_rls USING in the live swap. A separate record so the PR62 provenance above stays byte-identical.
const REVIEWED_10360_DELTA_SHA='3be6389c1f3ae3ddbcbd4d97b8cddbeec46ce245da0931c486da74b6b01c9ca3';
const REVIEWED_10360_SOURCES=Object.freeze({
 org:Object.freeze({baselineSha256:'2512747bb6c33510d2458365a980917f990cc2de6844a64bf027cf58a7b535fe',reviewedSha256:'aeb00d430fc63118ecc8bfda6d45f21528ec9908a3e09d52ce9e4a3a47918bfb',hunks:1}),
 fixture:Object.freeze({baselineSha256:'d325fa02e1a5be12e6bfc363aa38c3c743c29b61f3bc239386421e1dbf50956a',reviewedSha256:'73cec967d6f8f0f3947e0cb24b4fb9c391c5fa46156f70a8c3cabc4865697fd4',hunks:2}),
});
// Later reviewed org-only deltas, applied in order after 10360. Each is separately pinned (bytes, provenance, baseline
// and reviewed source); earlier records stay byte-identical.
const FOLLOWUP_DELTAS=Object.freeze([
 {tag:'10380',deltaSha256:'af4d200fe5a8f91731cb4dacc716490cf0b389138036cca32491b9734f958d8d',baseCommit:'411b8dc50a4f0654dab1289d73fe14e6da856193',reviewedCommit:'0c5079aedd569cf7a15bc69929d97e13de73fdf5',
  sources:Object.freeze({org:Object.freeze({baselineSha256:'aeb00d430fc63118ecc8bfda6d45f21528ec9908a3e09d52ce9e4a3a47918bfb',reviewedSha256:'b4c33ee7b5d6447a9c2970535a9833f86b8fc20686eeff57d20c6059145177dc',hunks:2})})},
 {tag:'10390',deltaSha256:'092e9fc62a1f63ec9f6883615d962b2d5a5763c0a47fb627fc0105afad421575',baseCommit:'42d18c2ffed7ed9ec8e82311eed2eb9f8892a418',reviewedCommit:'66207c1868ae390645d6c95d31d9332ad30bcec5',
  sources:Object.freeze({org:Object.freeze({baselineSha256:'b4c33ee7b5d6447a9c2970535a9833f86b8fc20686eeff57d20c6059145177dc',reviewedSha256:'49efdf8f52531e1ed317d1a38bc1f3957703890cdf6aa9682ea5e102bbc16c0d',hunks:2})})},
]);
const sha=text=>createHash('sha256').update(text).digest('hex');
function readReviewedDelta(bytes){
 assert.equal(sha(bytes),REVIEWED_DELTA_SHA,'Reviewed fixture delta changed');
 const delta=JSON.parse(bytes);
 assert.equal(delta.kind,'EXACT_REVIEWED_R395_PARENT_CONTROL_DELTA_NOT_RELEASE');
 assert.equal(delta.baseCommit,'4f66743d56f34755bb662824e163bfbef5f6ff17');
 assert.equal(delta.reviewedCommit,'92a2c35b00c9830df6a2817b98b78af62e1474c0');
 assert.equal(delta.releaseAuthorized,false);assert.deepEqual(Object.keys(delta.files).sort(),['fixture','org']);
 return delta;
}
function read10360Delta(bytes){
 assert.equal(sha(bytes),REVIEWED_10360_DELTA_SHA,'Reviewed 10360 fixture delta changed');
 const delta=JSON.parse(bytes);
 assert.equal(delta.kind,'EXACT_REVIEWED_R395_10360_ADMIN_SCOPE_DELTA_NOT_RELEASE');
 assert.equal(delta.baseCommit,'4aa85efc5c4db693a1abc4dab22f6f0889e49106');
 assert.equal(delta.reviewedCommit,'b1a955c544018fbf5878e783fdf4764eedb251bb');
 assert.equal(delta.releaseAuthorized,false);assert.deepEqual(Object.keys(delta.files).sort(),['fixture','org']);
 return delta;
}
function readFollowupDelta(bytes,f){
 assert.equal(sha(bytes),f.deltaSha256,'Reviewed '+f.tag+' fixture delta changed');
 const delta=JSON.parse(bytes);
 assert.equal(delta.kind,'EXACT_REVIEWED_R395_'+f.tag+'_ADMIN_SCOPE_DELTA_NOT_RELEASE');
 assert.equal(delta.baseCommit,f.baseCommit);assert.equal(delta.reviewedCommit,f.reviewedCommit);
 assert.equal(delta.releaseAuthorized,false);assert.deepEqual(Object.keys(delta.files),['org']);
 return delta;
}
function applyReviewedDelta(original,key,delta,sources=REVIEWED_SOURCES){
 const pinned=sources[key],entry=delta.files[key];
 assert.equal(sha(original),pinned.baselineSha256,'Original '+key+' source changed');
 assert.equal(entry.baselineSha256,pinned.baselineSha256);assert.equal(entry.reviewedSha256,pinned.reviewedSha256);
 assert.equal(entry.edits.length,pinned.hunks);let output=original;
 for(const {before,after} of entry.edits){
  assert(typeof before==='string'&&before.length>0&&typeof after==='string'&&after.length>0&&before!==after,'Nonempty exact reviewed hunk required');
  assert.equal(output.split(before).length,2,'Reviewed '+key+' hunk must match exactly once');
  output=output.replace(before,()=>after);
 }
 assert.equal(sha(output),pinned.reviewedSha256,'Reviewed '+key+' reconstruction differs');
 return output;
}
const FIXTURE_IMPORT="\nimport {OLD_USING,NEW_USING,originalLiveUsing,WRITE_TABLES,ADMIN_IN_SET_FN,ADMIN_IN_SET_USING,\n currentFeedbackPolicies,currentProfilePolicies,attempt,proj,bothWays,empRow,REPORT,tally,\n registerR395WriteFixture,compareGenericWriteContext,assertGenericWriteNonVacuity,type Outcome} from './r395-write-fixture';\nimport {WRITE_CONTEXT_PARTITIONS} from './r395-write-context-partitions.mjs';\nregisterR395WriteFixture('primary');\n\n";
const REGISTER_HEAD="/** One isolated fixture per Vitest file; optional reports identify their partition explicitly. */\nlet registered = false;\nexport function registerR395WriteFixture(reportLabel: 'primary' | 'secondary' | 'tertiary') {\n  if (registered || !['primary','secondary','tertiary'].includes(reportLabel)) throw new Error('One named r395 write fixture per isolated file');\n  registered = true;\n";
const REGISTER_FOOT="  beforeAll(() => {\n    expect(CONTEXTS).toHaveLength(24);\n    expect(CONTEXTS[0].name).toBe('employee (leaf2)');\n    expect(CONTEXTS[16].name).toBe('hr_admin group-wide');\n  });\n}\n\n";
const EXPORTS=";\nexport {OLD_USING,NEW_USING,originalLiveUsing,WRITE_TABLES,ADMIN_IN_SET_FN,ADMIN_IN_SET_USING,\n currentFeedbackPolicies,currentProfilePolicies,attempt,proj,bothWays,empRow,REPORT,tally};\nexport type {Outcome};\n";
const SECONDARY_HEAD="/** Remaining original contexts; preserve every write/row/error comparison and independent non-vacuity. */\nimport {describe,it} from 'vitest';\nimport {registerR395WriteFixture,compareGenericWriteContext,assertGenericWriteNonVacuity} from './r395-write-fixture';\nimport {WRITE_CONTEXT_PARTITIONS} from './r395-write-context-partitions.mjs';\nregisterR395WriteFixture('secondary');\n\n";
const PARTITIONS_TEXT="/** Scheduling data only. Every original context runs once; repeated controls add coverage. */\nexport const WRITE_CONTEXT_PARTITIONS = Object.freeze({\n primary:Object.freeze([0,1,6,10,11,16,20,21]),\n secondary:Object.freeze([3,5,12,14,15,17,19,23]),\n tertiary:Object.freeze([2,4,7,8,9,13,18,22]),\n supplemental:Object.freeze([0,16]),\n});\n";

export const WRITE_SPLIT_PATHS=Object.freeze({baseline:'.github/ci/diagnostics/fixtures/r395-write-before-split.ts.txt',fixture:'test/r395-write-fixture.ts',primary:'test/r395-write-path-equivalence.test.ts',secondary:'test/r395-write-contexts-secondary.test.ts',tertiary:'test/r395-write-contexts-tertiary.test.ts',partitions:'test/r395-write-context-partitions.mjs',org:'test/r395-org.ts',orgBaseline:'.github/ci/diagnostics/fixtures/r395-org-before-reviewed-parent-bindings.ts.txt',reviewedDelta:'.github/ci/diagnostics/fixtures/r395-reviewed-parent-controls.json',reviewedDelta10360:'.github/ci/diagnostics/fixtures/r395-10360-admin-scope-delta.json',reviewedDelta10390:'.github/ci/diagnostics/fixtures/r395-10390-admin-scope-delta.json',reviewedDelta10380:'.github/ci/diagnostics/fixtures/r395-10380-admin-scope-delta.json'});
export function readWriteSplitSources(root){return Object.fromEntries(Object.entries(WRITE_SPLIT_PATHS).map(([k,p])=>[k,readFileSync(join(root,p),'utf8')]));}
function once(text,marker){assert.equal(text.split(marker).length,2,'Required unique source marker: '+marker);const at=text.indexOf(marker);assert(at>=0);return at;}
export function verifyWriteSplit(sources){
 const original=sources.baseline;assert.equal(createHash('sha256').update(original).digest('hex'),BASELINE_SHA,'Frozen source oracle changed');
 const start=once(original,"describe('r395 write path — setup'"),genericStart=once(original,"describe('r395 write path — generic"),genericEnd=once(original,"describe('r395 write path — person and employment");
 assert(start<genericStart&&genericStart<genericEnd,'Invalid nonempty source boundaries');
 const generic=original.slice(genericStart,genericEnd),callbackStart=once(generic,'    async (i) => {'),callbackEnd=once(generic,'\n    180_000,');assert(callbackEnd>callbackStart);
 let callback=generic.slice(callbackStart,callbackEnd).trim();assert(callback.endsWith('},'));callback=callback.slice(0,-1);
 const nv=once(generic,"  it('the generic writes are not vacuous:"),nvStart=generic.indexOf('() => {',nv),nvEnd=generic.indexOf('\n  });',nvStart);assert(nvStart>nv&&nvEnd>nvStart);
 const nonvacuity=generic.slice(nvStart,nvEnd)+'\n  }';
 const hookStart=once(original,'beforeAll(async () => {'),prefix=original.slice(0,hookStart),hooks=original.slice(hookStart,start);assert(hooks.length>2000&&prefix.length>4000);
 const oldReport='writeFileSync(process.env.R395_REPORT, JSON.stringify(REPORT, null, 2))';once(hooks,oldReport);
 const fixture=prefix+REGISTER_HEAD+hooks.replace(oldReport,"writeFileSync(process.env.R395_REPORT + '.' + reportLabel + '.json', JSON.stringify(REPORT, null, 2))")+REGISTER_FOOT+
  'export const compareGenericWriteContext = '+callback.replace('async (i) =>','async (i: number) =>')+';\nexport const assertGenericWriteNonVacuity = '+nonvacuity+EXPORTS;
 const importStart=once(original,"import { randomUUID }"),importEnd=once(original,'\nconst OLD_USING');assert(importEnd>importStart);
 let primaryBlock=generic.replace('it.each([...Array(24).keys()])','it.each(WRITE_CONTEXT_PARTITIONS.primary)').replace(callback,'compareGenericWriteContext').replace(nonvacuity,'assertGenericWriteNonVacuity');
 const primary=original.slice(0,importStart)+original.slice(importStart,importEnd)+FIXTURE_IMPORT+original.slice(start,genericStart)+primaryBlock+original.slice(genericEnd);
 let secondaryBlock=primaryBlock.replace('WRITE_CONTEXT_PARTITIONS.primary','WRITE_CONTEXT_PARTITIONS.secondary').replace("'the generic writes are not vacuous: inserts were both allowed and RLS-refused somewhere, and updates returned rows'","'the generic writes are not vacuous: inserts were both allowed and RLS-refused somewhere, and updates returned rows (second partition)'");
 const at=once(secondaryBlock,"  it('the generic writes are not vacuous:");secondaryBlock=secondaryBlock.slice(0,at)+"  it.each(WRITE_CONTEXT_PARTITIONS.supplemental)('supplemental non-vacuity control context #%i', compareGenericWriteContext, 180_000);\n\n"+secondaryBlock.slice(at);
 const tertiary=(SECONDARY_HEAD+secondaryBlock).replace("registerR395WriteFixture('secondary')","registerR395WriteFixture('tertiary')").replace('WRITE_CONTEXT_PARTITIONS.secondary','WRITE_CONTEXT_PARTITIONS.tertiary').replace('(second partition)','(third partition)');
 const delta=readReviewedDelta(sources.reviewedDelta);
 const delta10360=read10360Delta(sources.reviewedDelta10360);
 const reviewedFixture=applyReviewedDelta(applyReviewedDelta(fixture,'fixture',delta),'fixture',delta10360,REVIEWED_10360_SOURCES);
 let reviewedOrg=applyReviewedDelta(applyReviewedDelta(sources.orgBaseline,'org',delta),'org',delta10360,REVIEWED_10360_SOURCES);
 const followups={};
 for(const f of FOLLOWUP_DELTAS){const d=readFollowupDelta(sources['reviewedDelta'+f.tag],f);reviewedOrg=applyReviewedDelta(reviewedOrg,'org',d,f.sources);followups[f.tag]=Object.freeze({deltaSha256:f.deltaSha256,reviewedCommit:d.reviewedCommit,orgSha256:f.sources.org.reviewedSha256});}
 for(const [key,value] of Object.entries({fixture:reviewedFixture,org:reviewedOrg,primary,secondary:SECONDARY_HEAD+secondaryBlock,tertiary,partitions:PARTITIONS_TEXT}))assert.equal(sources[key],value,'Unreviewed source/coverage change in '+key);
 return Object.freeze({kind:'SOURCE_PRESERVATION_ONLY_NOT_RUNTIME_OR_RELEASE',baselineSha256:BASELINE_SHA,reviewedFixtureDeltaSha256:REVIEWED_DELTA_SHA,reviewedFixtureCommit:delta.reviewedCommit,reviewedOrgSha256:REVIEWED_SOURCES.org.reviewedSha256,reviewedWriteFixtureSha256:REVIEWED_SOURCES.fixture.reviewedSha256,reviewed10360DeltaSha256:REVIEWED_10360_DELTA_SHA,reviewed10360Commit:delta10360.reviewedCommit,current10360OrgSha256:REVIEWED_10360_SOURCES.org.reviewedSha256,current10360WriteFixtureSha256:REVIEWED_10360_SOURCES.fixture.reviewedSha256,followupDeltas:Object.freeze(followups),originalCases:88,expectedSplitCases:94,originalContextCount:24,partitionSizes:[8,8,8],supplementalContexts:[0,16],originalCallbacksHooksQueriesAndNonVacuityPreserved:true,originalOther63CasesPreserved:true,releaseAuthorized:false});
}
