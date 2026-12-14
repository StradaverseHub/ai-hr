/** Read-only pre-deploy headroom check for the staging build filesystem.
 *
 * The installer's stage step requires unpacked bytes + 2 GiB free on the filesystem that holds both
 * ~/.aihr-ci-builds and /opt/ai-hr (staging-build-install.mjs stageCiBuild). It learns the unpacked size only after
 * the packet has arrived, after the source transfer. On 6 December 2026 the 8330 deploy failed there for lack of
 * headroom. This check runs during `verify`/`deploy` preflight and again immediately before the first mutation, and
 * refuses with the actual numbers when the worst case the installer admits does not fit. It never changes anything. */
import assert from 'node:assert/strict';
import {BUILD_ARCHIVE_MAX} from './build-artifact.mjs';

const GiB=1024**3,MiB=1024**2;
/** Mirrors stageCiBuild: unpacked bytes are admitted up to 2 GiB and must leave 2 GiB of headroom. */
export const MAX_UNPACKED_BYTES=2*GiB;
export const INSTALL_HEADROOM_BYTES=2*GiB;
export const FREE_SPACE_KIND='STAGING_BUILD_FREE_SPACE_READ_ONLY';
const script=[
 'import {statfsSync,lstatSync,existsSync} from "node:fs";import {homedir} from "node:os";import {join} from "node:path";',
 'const parent=join(homedir(),".aihr-ci-builds"),target=existsSync(parent)?parent:homedir(),s=statfsSync(target);',
 `console.log(JSON.stringify({kind:"${FREE_SPACE_KIND}",availableBytes:s.bavail*s.bsize,buildsParentExists:target===parent,sameFilesystem:lstatSync(target).dev===lstatSync("/opt/ai-hr").dev,releaseAuthorized:false}));`,
].join('');
/** Pinned Node so the probe never depends on the login PATH. No single quote may appear in the script. */
export function stagingFreeSpaceProbeCommand(){
 assert(!script.includes("'"),'Free-space probe must stay single-quote free');
 return "/opt/node22/bin/node --input-type=module -e '"+script+"'";
}
const gib=bytes=>(bytes/GiB).toFixed(2)+' GiB';
export function requiredFreeBytes(archiveBytes){
 assert(Number.isSafeInteger(archiveBytes)&&archiveBytes>0&&archiveBytes<=BUILD_ARCHIVE_MAX,'Exact CI build archive size required for the free-space check');
 return archiveBytes+MAX_UNPACKED_BYTES+INSTALL_HEADROOM_BYTES;
}
export function validateStagingFreeSpace(report,{archiveBytes}){
 const required=requiredFreeBytes(archiveBytes);
 assert(report&&Object.keys(report).sort().join(',')==='availableBytes,buildsParentExists,kind,releaseAuthorized,sameFilesystem'&&report.kind===FREE_SPACE_KIND&&report.releaseAuthorized===false
  &&Number.isSafeInteger(report.availableBytes)&&report.availableBytes>=0&&typeof report.buildsParentExists==='boolean','Exact staging free-space report required');
 assert(report.sameFilesystem===true,'Staging builds directory and /opt/ai-hr must share one filesystem');
 if(report.availableBytes<required){
  const error=Error('Insufficient staging disk headroom before any transfer: '+gib(report.availableBytes)+' free on the build filesystem, this deploy may need up to '+gib(required)
   +' (CI packet '+(archiveBytes/MiB).toFixed(0)+' MiB + unpacked build up to '+gib(MAX_UNPACKED_BYTES)+' + '+gib(INSTALL_HEADROOM_BYTES)+' installer headroom). '
   +'Nothing was transferred or changed. Free retained old builds first (operator-release.mjs cleanup-after-resume after a resumed arrival, or an owner-approved removal), then retry.');
  error.freeSpace={availableBytes:report.availableBytes,requiredBytes:required};throw error;
 }
 return {availableBytes:report.availableBytes,requiredBytes:required,archiveBytes,marginBytes:report.availableBytes-required,buildsParentExists:report.buildsParentExists,sameFilesystem:true};
}
