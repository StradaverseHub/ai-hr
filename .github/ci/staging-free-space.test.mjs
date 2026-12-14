/** Read-only staging headroom check. Fabricated reports, plus the actual probe script run against this machine's home. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {stagingFreeSpaceProbeCommand,validateStagingFreeSpace,requiredFreeBytes,MAX_UNPACKED_BYTES,INSTALL_HEADROOM_BYTES,FREE_SPACE_KIND} from './staging-free-space.mjs';

const GiB=1024**3,archiveBytes=270*1024**2;
const report=availableBytes=>({kind:FREE_SPACE_KIND,availableBytes,buildsParentExists:true,sameFilesystem:true,releaseAuthorized:false});

test('admits only the worst case the installer stage step can need, and reports the margin',()=>{
 const required=archiveBytes+MAX_UNPACKED_BYTES+INSTALL_HEADROOM_BYTES;
 assert.equal(requiredFreeBytes(archiveBytes),required);
 assert.deepEqual(validateStagingFreeSpace(report(6*GiB),{archiveBytes}),{availableBytes:6*GiB,requiredBytes:required,archiveBytes,marginBytes:6*GiB-required,buildsParentExists:true,sameFilesystem:true});
 assert.equal(validateStagingFreeSpace(report(required),{archiveBytes}).marginBytes,0);
});

test('the 6 December 2026 state (744 MB free) refuses before any transfer with the actual numbers',()=>{
 assert.throws(()=>validateStagingFreeSpace(report(744*1024**2),{archiveBytes}),error=>{
  assert.match(error.message,/^Insufficient staging disk headroom before any transfer: 0\.73 GiB free on the build filesystem, this deploy may need up to 4\.26 GiB \(CI packet 270 MiB/);
  assert.match(error.message,/Nothing was transferred or changed\. Free retained old builds first \(operator-release\.mjs cleanup-after-resume/);
  assert.deepEqual(error.freeSpace,{availableBytes:744*1024**2,requiredBytes:requiredFreeBytes(archiveBytes)});return true;
 });
 assert.throws(()=>validateStagingFreeSpace(report(requiredFreeBytes(archiveBytes)-1),{archiveBytes}),/Insufficient staging disk headroom/);
});

test('refuses malformed reports, split filesystems and unknown archive sizes',()=>{
 for(const bad of [{},{...report(6*GiB),extra:1},{...report(6*GiB),kind:'OTHER'},{...report(-1)},{...report(1.5)},{...report(6*GiB),releaseAuthorized:true}])
  assert.throws(()=>validateStagingFreeSpace(bad,{archiveBytes}),/Exact staging free-space report/);
 assert.throws(()=>validateStagingFreeSpace({...report(6*GiB),sameFilesystem:false},{archiveBytes}),/share one filesystem/);
 for(const size of [undefined,0,-1,1.5,1024**4])assert.throws(()=>validateStagingFreeSpace(report(6*GiB),{archiveBytes:size}),/archive size/);
});

test('the probe is one pinned single-quoted read-only Node script whose body runs and reports this machine',()=>{
 const command=stagingFreeSpaceProbeCommand();
 assert(command.startsWith("/opt/node22/bin/node --input-type=module -e '")&&command.endsWith("'")&&command.split("'").length===3);
 for(const forbidden of ['rm','unlink','write','mkdir','rename','exec'])assert(!new RegExp('\\b'+forbidden).test(command.slice(command.indexOf("'"))),forbidden);
 // Run the same script with this Node, against a stand-in for /opt/ai-hr (the only machine-specific path).
 const script=command.slice(command.indexOf("'")+1,-1).replaceAll('"/opt/ai-hr"','"/"');
 const result=spawnSync(process.execPath,['--input-type=module','-e',script],{encoding:'utf8',timeout:10000});
 assert.equal(result.status,0,result.stderr);const value=JSON.parse(result.stdout);
 assert.equal(value.kind,FREE_SPACE_KIND);assert(Number.isSafeInteger(value.availableBytes)&&value.availableBytes>0);assert.equal(typeof value.sameFilesystem,'boolean');
});
