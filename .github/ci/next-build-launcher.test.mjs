/** Exercise the actual workflow launcher against one tiny typed import, with native stripping disabled. No application code runs. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,realpathSync,rmSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../../',import.meta.url));
// A step's keys (id, if, env, run, ...) may appear in any order: read its single-line `run:` from the step's own
// block, which ends at the next step or job, never from the line after its name.
function stepRun(workflow,name){
 const marker='      - name: '+name+'\n',offset=workflow.indexOf(marker);
 assert(offset>=0&&workflow.indexOf(marker,offset+1)<0,'Exactly one step named '+name);
 const rest=workflow.slice(offset+marker.length),end=rest.search(/^ {0,6}\S/m),block=end<0?rest:rest.slice(0,end);
 const runs=[...block.matchAll(/^        run: ([^\r\n]+)$/gm)];
 assert.equal(runs.length,1,'Exactly one single-line run in step '+name);
 return runs[0][1];
}
test('actual build-cache workflow launcher supports Node20-style typed dynamic imports; original invocation fails',()=>{
 const workflow=readFileSync(join(root,'.github/workflows/alpha-staging-diagnostics.yml'),'utf8');
 const launcher=stepRun(workflow,'Genuine canonical build, full application compiler and retained-graph refusal controls');assert(launcher.length>10);
 const original=JSON.parse(readFileSync(join(root,'.github/ci/fixtures/next-build-launcher-original.json')));
 assert(original.runId===40250429043&&original.source==='b5a75d5ac09b3f2b01841609874a4e83eb405d54');
 const dir=realpathSync(mkdtempSync(join(tmpdir(),'next-typed-launch-'))),target=join(dir,'entry.mjs');
 try{
  writeFileSync(join(dir,'package.json'),'{"type":"module"}');
  writeFileSync(join(dir,'value.ts'),'export const answer: number = 42;\n');
  writeFileSync(target,'const raw=await import("./value.ts");if(raw.answer!==42)throw Error("wrong import");console.log("REAL_TYPED_IMPORT_OK");\n');
  const invoke=line=>{const args=line.trim().split(/\s+/);assert(args.at(-1)==='../automation/.github/ci/next-build-cache.mjs');args[args.length-1]=target;
   const env={...process.env,NODE_OPTIONS:process.allowedNodeEnvironmentFlags.has('--no-experimental-strip-types')?'--no-experimental-strip-types':''};
   return spawnSync(args[0],args.slice(1),{cwd:process.env.AIHR_LAUNCHER_TEST_SOURCE||process.cwd(),env,encoding:'utf8',timeout:15000});};
  const before=invoke(original.command);assert.notEqual(before.status,0);assert((before.stdout+before.stderr).includes('ERR_UNKNOWN_FILE_EXTENSION'));
  const after=invoke(launcher);assert.equal(after.status,0,after.stdout+after.stderr);assert(after.stdout.includes('REAL_TYPED_IMPORT_OK'));
 }finally{rmSync(dir,{recursive:true});}
});

test('step reader ignores key order and stops at the step boundary',()=>{
 const w=['jobs:','  build:','    steps:','      - name: A','        id: a','        run: node first.mjs','        env:','          X: y','      - name: B','        run: node second.mjs','  next:',''].join('\n');
 assert.equal(stepRun(w,'A'),'node first.mjs');assert.equal(stepRun(w,'B'),'node second.mjs');
 assert.throws(()=>stepRun(w,'C'));assert.throws(()=>stepRun(w.replace('        run: node first.mjs\n',''),'A'),/single-line run/);
});
test('actual normal canonical build launcher preserves typed-import support',()=>{
 const workflow=readFileSync(join(root,'.github/workflows/alpha-staging.yml'),'utf8');
 const command=stepRun(workflow,'Canonical System Testing production build and byte bundle');
 const args=command.trim().split(/\s+/);assert.equal(args.at(-1),'../automation/.github/ci/next-application-cache.mjs');
 const dir=realpathSync(mkdtempSync(join(tmpdir(),'normal-next-typed-launch-'))),target=join(dir,'entry.mjs');
 try{
  writeFileSync(join(dir,'package.json'),'{"type":"module"}');writeFileSync(join(dir,'value.ts'),'export const answer: number = 42;\n');
  writeFileSync(target,'const raw=await import("./value.ts");if(raw.answer!==42)throw Error("wrong typed import");console.log("NORMAL_TYPED_IMPORT_OK");\n');
  args[args.length-1]=target;
  const result=spawnSync(args[0],args.slice(1),{cwd:process.env.AIHR_LAUNCHER_TEST_SOURCE||process.cwd(),
   env:{...process.env,NODE_OPTIONS:process.allowedNodeEnvironmentFlags.has('--no-experimental-strip-types')?'--no-experimental-strip-types':''},encoding:'utf8',timeout:15000});
  assert.equal(result.status,0,result.stdout+result.stderr);assert(result.stdout.includes('NORMAL_TYPED_IMPORT_OK'));
 }finally{rmSync(dir,{recursive:true});}
});
