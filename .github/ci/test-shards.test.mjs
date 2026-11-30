// ADR-0184 follow-up (c): pure contracts of the test-project split. No compiler runs here; the hosted (c)
// measurement ran the real proof with the installed TypeScript (docs/reviews/typecheck-footprint-follow-up-c-2026-12-01.md).
import test from 'node:test';
import assert from 'node:assert/strict';
import {partition,shardConfig,proveRoots,provePrograms} from './test-shards.mjs';

const roots=Array.from({length:150},(_,i)=>`t${String(i).padStart(3,'0')}.test.ts`);
const testDir='/s/test';
const abs=r=>`${testDir}/${r}`;
const options={strict:true,noEmit:true,tsBuildInfoFile:'/s/node_modules/.cache/aihr-typecheck/test.tsbuildinfo',configFilePath:'/s/test/tsconfig.json'};
const refs=[{path:'/s/tsconfig.typecheck-declarations.json'}];
const shared=['/s/next-env.d.ts'];
const original={fileNames:[...shared,...roots.map(abs)],options,projectReferences:refs,shared};
const shardsOf=parts=>parts.map((p,i)=>({fileNames:[...shared,...p.map(abs)],options:{...options,tsBuildInfoFile:`/s/x-${i}`,configFilePath:`/s/test/tsconfig.shard-${i+1}.json`},projectReferences:refs}));

test('partition is deterministic, complete, disjoint, nonempty and keeps the original order',()=>{
 for(const strategy of ['range','hash'])for(const n of [1,2,4,8]){
  const a=partition(roots,n,strategy);
  assert.deepEqual(a,partition([...roots],n,strategy));
  assert.equal(a.length,n);
  assert.deepEqual(a.flat().sort(),[...roots].sort());
  assert.ok(a.every(s=>s.length>0));
  for(const s of a)assert.deepEqual(s,roots.filter(r=>s.includes(r)));
 }
 const reversed=[...roots].reverse();
 assert.deepEqual(partition(reversed,4,'range')[0],reversed.slice(0,38));
 const sizes=partition(roots,4,'range').map(s=>s.length);
 assert.ok(Math.max(...sizes)-Math.min(...sizes)<=1);
 assert.throws(()=>partition(roots,0),/1-32/);
 assert.throws(()=>partition(['a','a'],1),/Duplicate/);
 assert.throws(()=>partition(roots,2,'random'),/Unknown/);
});

test('shard config extends the original and keeps references and relative paths',()=>{
 const c=shardConfig({k:2,roots:[abs('a.test.ts'),abs('helpers/b.ts')],shared:['/s/next-env.d.ts'],references:['/s/tsconfig.typecheck-declarations.json'],testDir});
 assert.equal(c.extends,'./tsconfig.json');
 assert.deepEqual(c.files,['./a.test.ts','./helpers/b.ts','../next-env.d.ts']);
 assert.deepEqual(c.include,[]);
 assert.deepEqual(c.references,[{path:'../tsconfig.typecheck-declarations.json'}]);
 assert.deepEqual(Object.keys(c.compilerOptions),['tsBuildInfoFile']);
});

test('root proof accepts an exact split and refuses every gap',()=>{
 const parts=partition(roots,3);
 assert.equal(proveRoots({original,shards:shardsOf(parts),testDir}).tests,150);
 const missing=shardsOf(parts);missing[1].fileNames.pop();
 assert.throws(()=>proveRoots({original,shards:missing,testDir}),/in no shard/);
 const twice=shardsOf(parts);twice[0].fileNames.push(twice[1].fileNames.at(-1));
 assert.throws(()=>proveRoots({original,shards:twice,testDir}),/in shards 2 and 1|in shards 1 and 2/);
 const extra=shardsOf(parts);extra[0].fileNames.push(abs('new.test.ts'));
 assert.throws(()=>proveRoots({original,shards:extra,testDir}),/outside/);
 const noShared=shardsOf(parts);noShared[2].fileNames.shift();
 assert.throws(()=>proveRoots({original,shards:noShared,testDir}),/lacks shared root/);
 const strict=shardsOf(parts);strict[0].options={...strict[0].options,strict:false};
 assert.throws(()=>proveRoots({original,shards:strict,testDir}),/compiler options differ/);
 const sameInfo=shardsOf(parts);sameInfo[0].options={...sameInfo[0].options,tsBuildInfoFile:options.tsBuildInfoFile};
 assert.throws(()=>proveRoots({original,shards:sameInfo,testDir}),/tsBuildInfoFile/);
 const aug='/s/node_modules/@tiptap/extension-bold/dist/index.d.ts';
 const augmented=shardsOf(parts).map(sh=>({...sh,fileNames:[aug,...sh.fileNames]}));
 assert.equal(proveRoots({original:{...original,shared:[...shared,aug]},shards:augmented,testDir}).shared,2);
 assert.throws(()=>proveRoots({original:{...original,shared:[...shared,abs('new.test.ts')]},shards:shardsOf(parts),testDir}),/Shared test root/);
 const noRef=shardsOf(parts);noRef[0].projectReferences=[];
 assert.throws(()=>proveRoots({original,shards:noRef,testDir}),/references differ/);
});

test('program proof: shard programs inside the original and carrying every global-scope file',()=>{
 const files=['/lib.d.ts','/s/next-env.d.ts','/s/decl/a.d.ts','/s/decl/b.d.ts',...roots.map(abs)];
 const whole={files,globals:['/lib.d.ts','/s/next-env.d.ts']};
 assert.deepEqual(provePrograms({original:whole,shards:[{files:['/lib.d.ts','/s/next-env.d.ts','/s/decl/a.d.ts']}]}),[3]);
 assert.throws(()=>provePrograms({original:whole,shards:[{files:['/lib.d.ts','/s/next-env.d.ts','/elsewhere.d.ts']}]}),/outside the original/);
 assert.throws(()=>provePrograms({original:whole,shards:[{files:['/lib.d.ts','/s/decl/a.d.ts']}]}),/global-scope/);
});
