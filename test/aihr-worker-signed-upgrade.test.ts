/** ADR-0185 passwordless staging worker upgrade controls: real Ed25519 signatures and the real ssh-keygen verifier,
 * without root, live services, credentials or databases. */
import {spawnSync} from 'node:child_process';
import {expect,it} from 'vitest';
import {workerFixtureEnv} from './helpers/worker-fixture-tmp';

it('installs only a workflow-signed package for the running source under a held lease, and refuses every other case',()=>{
 const result=spawnSync('python3',['-I','-B','test/fixtures/aihr-worker-signed-upgrade-tests.py'],{env:workerFixtureEnv('signed-upgrade'),encoding:'utf8',maxBuffer:1024**2});
 expect(result.status,result.stdout+'\n'+result.stderr).toBe(0);
 // Exact on purpose (like its siblings): a silently dropped or skipped refusal case must fail here.
 expect(result.stderr).toContain('Ran 64 tests');
 expect(result.stderr).not.toContain('skipped');
},60000);
