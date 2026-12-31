import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {describe,expect,it} from 'vitest';

/** Starts one script as plain Node, as cron does, with 20 s for a start. The first start on a machine also compiles the whole
 * dependency graph into tsx's cache, and on a very slow test machine that alone took more than the 20 s (7 s is usual). Such a
 * start is made once more, on the same limit, with what is compiled by then. Any other result, and a second slow start, stands. */
function start(script:string){
 const once=()=>spawnSync(process.execPath,['--import','tsx',script],{
  cwd:process.cwd(),encoding:'utf8',timeout:20_000,
  env:{...process.env,NODE_OPTIONS:'',DATABASE_URL:'postgres://nobody:nothing@127.0.0.1:1/no_database',MIGRATION_DATABASE_URL:'',AUTH_PROVIDER:'internal'},
 });
 const first=once();
 return (first.error as NodeJS.ErrnoException|undefined)?.code==='ETIMEDOUT'?once():first;
}

describe('scheduled review CLI startup',()=>{
 it('loads the real plain-Node dependency graph before validating its missing maintenance connection',()=>{
  const result=start('scripts/review-sweep.ts');
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('review:sweep requires MIGRATION_DATABASE_URL');
  expect(result.stderr).not.toContain('Client Component');
  expect(result.stderr).not.toContain('createContext is not a function');
 },45_000);
 it('loads independent provisioning without entering the combined holiday/report CLI',()=>{
  const result=start('scripts/provision-only-runner.ts');
  expect(result.error).toBeUndefined();expect(result.status).toBe(1);
  expect(result.stderr).toContain('Provisioning-only tick failed; check its protected maintenance logs.');
  expect(result.stderr).not.toContain('Replacement holiday tick');expect(result.stderr).not.toContain('Employee master report tick');
 },45_000);
 it('respawns the minute notification sweep without loading the HR graph in the parent',()=>{
  // Staging paid two full graph loads every minute: static imports ran in the parent before it respawned.
  const source=readFileSync('scripts/notification-email-sweep.ts','utf8');
  const runtime=[...source.matchAll(/^import\s+(?!type\b)[^;]*?from\s+'([^']+)'/gm)].map(match=>match[1]);
  expect(runtime).toEqual(['node:child_process']);
  expect(source).toContain("import('../core/notifications')");
  const result=start('scripts/notification-email-sweep.ts');
  expect(result.error).toBeUndefined();expect(result.status).toBe(1);
  expect(result.stderr).toContain('Workflow email sweep failed.');
  expect(result.stderr).not.toContain('Workflow email server runtime unavailable.');
  expect(result.stderr).not.toContain('Client Component');
 },45_000);

});
