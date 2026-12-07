/** aihr-cleanup-after-resume/v1 and aihr-owned-build-sweep/v1 controller checks on a hosted runner: real private fixture
 * trees and the actual descriptor-relative sweep script; no staging, SSH, service, database or browser. */
import {spawnSync} from 'node:child_process';
import {it,expect} from 'vitest';
const run=(command:string,args:string[])=>{
 const result=spawnSync(command,args,{encoding:'utf8',timeout:120000,maxBuffer:8*1024*1024,env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'}});
 return {status:result.status,output:(result.stdout??'')+(result.stderr??'')};
};
it('plans, binds and records the owned old-build sweep and keeps the running and previous builds',()=>{
 const {status,output}=run(process.execPath,['--test','.github/ci/owned-build-sweep.test.mjs','.github/ci/resume-cleanup.test.mjs','.github/ci/resume-arrival.test.mjs','.github/ci/staging-free-space.test.mjs','.github/ci/staging-ci-promotion.test.mjs']);
 expect(output).toContain('# fail 0');
 expect(output).toContain('# skipped 0');
 expect(output).toContain('end to end with the actual sweep-install.py');
 expect(output).toContain('runs only after the arrival is recorded');
 expect(output).toContain('the 6 December 2026 state (744 MB free) refuses before any transfer');
 expect(status).toBe(0);
},120000);
it('removes only intent-bound children through directory descriptors and refuses every uncertain state',()=>{
 const {status,output}=run('python3',['.github/ci/sweep-install.test.py','-v']);
 // Python 3.12+ prints `name (module.Class.name) ... ok`; older versions print `name ... ok`.
 expect(output).toMatch(/test_validates_every_child_before_removing_any\b[^\n]*\.\.\. ok/);
 expect(output).toMatch(/test_refuses_when_the_previous_retained_build_changed_or_vanished\b[^\n]*\.\.\. ok/);
 expect(output).toMatch(/Ran 12 tests[\s\S]*\nOK\n?$/);
 expect(status).toBe(0);
},120000);
