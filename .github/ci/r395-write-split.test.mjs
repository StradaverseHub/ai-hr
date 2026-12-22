/** Frozen original source and in-memory negative controls; no app, DB or Vitest execution. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {readWriteSplitSources,verifyWriteSplit} from './r395-write-source-proof.mjs';
import {WRITE_CONTEXT_PARTITIONS as parts} from '../../test/r395-write-context-partitions.mjs';
const root=fileURLToPath(new URL('../../',import.meta.url));
test('all original24contexts are disjoint/complete and each partition includes real non-vacuity controls',()=>{
 for(const label of ['primary','secondary','tertiary'])assert.equal(parts[label].length,8);assert.deepEqual([...parts.primary,...parts.secondary,...parts.tertiary].sort((a,b)=>a-b),Array.from({length:24},(_,i)=>i));assert.equal(new Set([...parts.primary,...parts.secondary,...parts.tertiary]).size,24);
 assert.deepEqual(parts.supplemental,[0,16]);assert(parts.supplemental.every(i=>parts.primary.includes(i)));assert(parts.supplemental.every(i=>!parts.secondary.includes(i)&&!parts.tertiary.includes(i)));assert(Object.isFrozen(parts)&&Object.values(parts).every(Object.isFrozen));
});
test('frozen original oracle, callbacks, queries, roles, all63other cases and both thresholds retain the exact reviewed parent controls',()=>{
 const proof=verifyWriteSplit(readWriteSplitSources(root));assert.equal(proof.originalCases,88);assert.equal(proof.expectedSplitCases,94);assert.equal(proof.releaseAuthorized,false);
});
for(const [label,key,from,to] of [
 ['missing context','partitions','[3,5,12,14','[5,12,14'],
 ['omitted non-vacuity threshold','fixture','toBeGreaterThanOrEqual(40)','toBeGreaterThanOrEqual(0)'],
 ['changed savepoint cleanup','fixture','rollback to savepoint w; release savepoint w','release savepoint w'],
 ['missing original admin mutation','primary',"expect(mutated).toMatch(/row-level security policy for table \"person\"/);",'expect(true).toBe(true);'],
 ['same report destination','fixture',"process.env.R395_REPORT + '.' + reportLabel + '.json'",'process.env.R395_REPORT'],
 ['missing tertiary control','tertiary','it.each(WRITE_CONTEXT_PARTITIONS.supplemental)', 'it.each([])'],
 ['duplicate partition report','tertiary',"registerR395WriteFixture('tertiary')","registerR395WriteFixture('secondary')"],
 ['replacement oracle','baseline','always roll the savepoint back','sometimes keep the rows'],
])test('refuse '+label,()=>{const sources=readWriteSplitSources(root);assert(sources[key].includes(from),'Negative-control anchor is nonempty');sources[key]=sources[key].replace(from,to);assert.throws(()=>verifyWriteSplit(sources));});

test('reviewed fixture delta is bound to both independently pinned source identities',()=>{
 const proof=verifyWriteSplit(readWriteSplitSources(root));
 assert.equal(proof.baselineSha256,'b1a7affec35ccb616ddebf276dc211f24ef77a85d6fbdf5016c9bc6dad6b61f0');
 assert.equal(proof.reviewedFixtureCommit,'92a2c35b00c9830df6a2817b98b78af62e1474c0');
 assert.equal(proof.reviewedFixtureDeltaSha256,'f9f477e5d99eaf78642dccdf1567d736fa2af7755cbdee25f57c614e78a8a2df');
 assert.equal(proof.reviewedOrgSha256,'2512747bb6c33510d2458365a980917f990cc2de6844a64bf027cf58a7b535fe');
 assert.equal(proof.reviewedWriteFixtureSha256,'d325fa02e1a5be12e6bfc363aa38c3c743c29b61f3bc239386421e1dbf50956a');
 assert.equal(proof.reviewed10360DeltaSha256,'3be6389c1f3ae3ddbcbd4d97b8cddbeec46ce245da0931c486da74b6b01c9ca3');
 assert.equal(proof.reviewed10360Commit,'b1a955c544018fbf5878e783fdf4764eedb251bb');
 assert.equal(proof.current10360OrgSha256,'aeb00d430fc63118ecc8bfda6d45f21528ec9908a3e09d52ce9e4a3a47918bfb');
 assert.equal(proof.current10360WriteFixtureSha256,'73cec967d6f8f0f3947e0cb24b4fb9c391c5fa46156f70a8c3cabc4865697fd4');
 assert.deepEqual(proof.followupDeltas['10380'],{deltaSha256:'af4d200fe5a8f91731cb4dacc716490cf0b389138036cca32491b9734f958d8d',reviewedCommit:'0c5079aedd569cf7a15bc69929d97e13de73fdf5',orgSha256:'b4c33ee7b5d6447a9c2970535a9833f86b8fc20686eeff57d20c6059145177dc'});
 assert.deepEqual(proof.followupDeltas['10390'],{deltaSha256:'092e9fc62a1f63ec9f6883615d962b2d5a5763c0a47fb627fc0105afad421575',reviewedCommit:'66207c1868ae390645d6c95d31d9332ad30bcec5',orgSha256:'49efdf8f52531e1ed317d1a38bc1f3957703890cdf6aa9682ea5e102bbc16c0d'});
 assert.equal(proof.originalCases,88);assert.equal(proof.expectedSplitCases,94);assert.equal(proof.releaseAuthorized,false);
});
for(const [label,key,from,to] of [
 ['missing fresh child subject','fixture',"['freshChildA','freshChildB','freshChildA1']","['freshChildB','freshChildA1']"],
 ['missing parent binding custody','fixture','freshParents.set(String(subject.id),bindings);','freshParents.clear();'],
 ['missing original-policy positive assertion','fixture','expect(before[k],`constraint-valid positive control: ${labels[k]}`).toMatch(/^ok:/);','expect(true).toBe(true);'],
 ['missing current-policy positive assertion','fixture','expect(after[k],`current-policy positive control: ${labels[k]}`).toMatch(/^ok:/);','expect(true).toBe(true);'],
 ['missing parent tenant assertion','fixture','expect(parent.tenant_id,`${table} tenant`).toBe(subject.tenant_id);','expect(true).toBe(true);'],
 ['missing cancellation parent binding assertion','fixture',"if(table==='leave_cancellation_request')expect(parent.leave_request_id).toBe(bindings.leave_request);",'expect(true).toBe(true);'],
 ['missing helper parent binding','org','if (ref && Object.hasOwn(parentBindings,ref)) v=lit(parentBindings[ref]);','if (false) v=null;'],
 ['changed helper outside reviewed delta','org','export async function fillTables()','export async function fillDifferentTables()'],
 ['changed frozen helper oracle','orgBaseline','export async function fillTables()','export async function fillDifferentTables()'],
 ['changed reviewed delta provenance','reviewedDelta','92a2c35b00c9830df6a2817b98b78af62e1474c0','4f66743d56f34755bb662824e163bfbef5f6ff17'],
])test('refuse '+label,()=>{const sources=readWriteSplitSources(root);assert(sources[key].includes(from),'Negative-control anchor is nonempty');sources[key]=sources[key].replace(from,to);assert.throws(()=>verifyWriteSplit(sources));});
for(const [label,key,from,to] of [
 ['reverting the 10360 old-USING swap','fixture','using (${liveOldQual(p)})`);','using (${p.oldQual})`);'],
 ['unscoped 10360 liveOldQual','org','OR EXISTS (SELECT 1 FROM employment x WHERE x.person_id = person.id AND app.is_admin_for(x.company_id))','OR true'],
 ['changed 10360 delta provenance','reviewedDelta10360','b1a955c544018fbf5878e783fdf4764eedb251bb','4aa85efc5c4db693a1abc4dab22f6f0889e49106'],
 ['unscoped 10380 liveOldQual','org','AND app.${company}(x.company_id))','OR true'],
 ['changed 10380 delta provenance','reviewedDelta10380','0c5079aedd569cf7a15bc69929d97e13de73fdf5','411b8dc50a4f0654dab1289d73fe14e6da856193'],
 ['unscoped 10390 liveOldQual','org',"'(app.is_group_admin() OR (app.is_admin() AND (subject_employment_id IS NULL)))'",'OR true'],
 ['changed 10390 delta provenance','reviewedDelta10390','66207c1868ae390645d6c95d31d9332ad30bcec5','42d18c2ffed7ed9ec8e82311eed2eb9f8892a418'],
])test('refuse '+label,()=>{const sources=readWriteSplitSources(root);assert(sources[key].includes(from),'Negative-control anchor is nonempty');sources[key]=sources[key].replace(from,to);assert.throws(()=>verifyWriteSplit(sources));});
test('refuse reverting the reviewed fixture to the old split fixture',()=>{
 const sources=readWriteSplitSources(root),delta=JSON.parse(sources.reviewedDelta);
 for(const {before,after} of [...delta.files.fixture.edits].reverse()){
  assert.equal(sources.fixture.split(after).length,2);sources.fixture=sources.fixture.replace(after,()=>before);
 }
 assert.throws(()=>verifyWriteSplit(sources));
});
