/**
 * ADR-0184 follow-up (c): split the test compiler project into shards without changing what is checked.
 *
 * The shard configs are generated from test/tsconfig.json's own root list, so a new test file always lands in a
 * shard. Each shard `extends` test/tsconfig.json, references the same declarations project and differs only in
 * its root files and its tsBuildInfoFile. The proof checks, with the installed TypeScript:
 *   1. options: every shard's resolved compilerOptions equal the original's, except tsBuildInfoFile;
 *   2. references: every shard references exactly the original's projects;
 *   3. roots: every test root is in exactly one shard, and every shared root (outside test/, or a test file that
 *      changes the global scope) is in every shard;
 *   4. programs: every shard program lies inside the original program (same declarations, nothing extra), and
 *      contains every original file that changes the global scope (scripts, ambient and global augmentations).
 * Pure functions are unit-tested in test-shards.test.mjs. NOT WIRED into any gate yet: the hosted (c) measurement
 * proved coverage, but shards still disagree with the single project on order-dependent TS2589
 * (docs/reviews/typecheck-footprint-follow-up-c-2026-12-01.md).
 */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {appendFileSync,readFileSync,writeFileSync} from 'node:fs';
import {dirname,join,relative,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';

export const ORIGINAL='test/tsconfig.json';
export const SHARD_PREFIX='tsconfig.shard-';
export const SOLUTION='tsconfig.shards.json';
export const STRATEGIES=Object.freeze(['range','hash']);
const sha256=value=>createHash('sha256').update(value).digest('hex');
const posix=path=>path.split(sep).join('/');

/**
 * Deterministic partition of test roots (relative POSIX paths, in the original project's root order) into n nonempty
 * shards. Each shard keeps the original relative order: the checker checks roots in that order, and TypeScript's
 * instantiation cache (and with it TS2589) depends on what was checked earlier.
 */
export function partition(testRoots,n,strategy='range'){
 assert(Number.isInteger(n)&&n>=1&&n<=32,'Shard count must be 1-32');
 assert(STRATEGIES.includes(strategy),'Unknown shard strategy');
 assert(new Set(testRoots).size===testRoots.length,'Duplicate test roots');
 assert(testRoots.length>=n,'Fewer test roots than shards');
 const shards=Array.from({length:n},()=>[]);
 // range: contiguous runs of the original order (sizes differ by at most one); hash: stable per path.
 if(strategy==='range')testRoots.forEach((root,i)=>shards[Math.floor(i*n/testRoots.length)].push(root));
 else for(const root of testRoots)shards[parseInt(sha256(root).slice(0,8),16)%n].push(root);
 assert(shards.every(s=>s.length>0),'Every shard needs at least one test root');
 return shards;
}

/** One shard config, written beside test/tsconfig.json so every relative path keeps its meaning. */
export function shardConfig({k,roots,shared,references,testDir}){
 const rel=file=>{const r=posix(relative(testDir,file));return r.startsWith('.')?r:'./'+r;};
 return {
  extends:'./tsconfig.json',
  compilerOptions:{tsBuildInfoFile:`../node_modules/.cache/aihr-typecheck/test-shard-${k}.tsbuildinfo`},
  // Tests first, as in the original include order; shared roots after them, where imports have usually added them already.
  files:[...roots,...shared].map(rel),
  include:[],
  references:references.map(path=>({path:rel(path)})),
 };
}

const comparableOptions=options=>{const {tsBuildInfoFile,configFilePath,...rest}=options;return rest;};

/** Conditions 1-3 over resolved configs; absolute paths throughout. */
export function proveRoots({original,shards,testDir}){
 assert(shards.length>=1,'At least one shard required');
 const inTests=file=>file.startsWith(testDir+'/');
 const originalRoots=original.fileNames;
 assert(originalRoots.length>100,'Nonempty original test project required');
 const originalOptions=comparableOptions(original.options);
 const originalReferences=(original.projectReferences??[]).map(r=>r.path).sort();
 assert(originalReferences.length>=1,'The test project must reference the declarations project');
 const shared=new Set(original.shared);
 // A shared root is an original root, or a global-scope file of the original program outside test/ (condition 4
 // proves it lies inside that program).
 for(const file of shared)assert(originalRoots.includes(file)||!inTests(file),'Shared test root is not an original root: '+file);
 for(const file of originalRoots)if(!inTests(file))assert(shared.has(file),'A root outside test/ must be shared: '+file);
 const seen=new Map();
 shards.forEach((shard,i)=>{
  assert(isDeepStrictEqual(comparableOptions(shard.options),originalOptions),`Shard ${i+1} compiler options differ from ${ORIGINAL}`);
  assert(shard.options.tsBuildInfoFile!==original.options.tsBuildInfoFile,`Shard ${i+1} must not share the original tsBuildInfoFile`);
  assert(isDeepStrictEqual((shard.projectReferences??[]).map(r=>r.path).sort(),originalReferences),`Shard ${i+1} references differ`);
  const roots=new Set(shard.fileNames);
  assert(roots.size===shard.fileNames.length,`Shard ${i+1} lists a root twice`);
  for(const file of shared)assert(roots.has(file),`Shard ${i+1} lacks shared root ${file}`);
  for(const file of roots){
   if(shared.has(file))continue;
   assert(originalRoots.includes(file),`Shard ${i+1} adds a root outside ${ORIGINAL}: ${file}`);
   assert(!seen.has(file),`Test root in shards ${seen.get(file)} and ${i+1}: ${file}`);
   seen.set(file,i+1);
  }
 });
 const missing=originalRoots.filter(file=>!shared.has(file)&&!seen.has(file));
 assert(missing.length===0,'Test roots in no shard: '+missing.slice(0,20).join(', '));
 return {roots:originalRoots.length,shared:shared.size,tests:seen.size,optionsSha256:sha256(JSON.stringify(originalOptions)),references:originalReferences.length};
}

/** Condition 4 over program listings: [{files:[...], globals:[...]}], absolute paths. */
export function provePrograms({original,shards}){
 const all=new Set(original.files);
 assert(all.size>100,'Nonempty original program required');
 for(const file of original.globals)assert(all.has(file),'Global file outside its program: '+file);
 return shards.map((shard,i)=>{
  const files=new Set(shard.files);
  const extra=[...files].filter(f=>!all.has(f));
  assert(extra.length===0,`Shard ${i+1} program has files outside the original program: `+extra.slice(0,10).join(', '));
  const lacking=original.globals.filter(f=>!files.has(f));
  assert(lacking.length===0,`Shard ${i+1} program lacks global-scope files: `+lacking.slice(0,10).join(', '));
  return files.size;
 });
}

// ---- TypeScript-backed side (hosted only) ----
function typescript(source){return createRequire(join(source,'package.json'))('typescript');}
function parse(ts,configPath){
 const host={...ts.sys,onUnRecoverableConfigFileDiagnostic:d=>{throw Error(ts.flattenDiagnosticMessageText(d.messageText,'\n'));}};
 const parsed=ts.getParsedCommandLineOfConfigFile(configPath,undefined,host);
 assert(parsed,'Cannot parse '+configPath);
 assert(parsed.errors.length===0,'Config errors in '+configPath+': '+parsed.errors.map(d=>ts.flattenDiagnosticMessageText(d.messageText,' ')).join(' | '));
 return parsed;
}
const changesGlobalScope=(ts,sf)=>!sf.fileName.endsWith('.json')&&(!ts.isExternalModule(sf)||(sf.moduleAugmentations?.length??0)>0||(sf.ambientModuleNames?.length??0)>0);

/** A test root changes the global scope when it is a script or declares global/ambient modules: share it. */
function sharedTestRoots(ts,files){
 return files.filter(file=>{
  const sf=ts.createSourceFile(file,readFileSync(file,'utf8'),ts.ScriptTarget.Latest,false);
  if(!ts.isExternalModule(sf))return true;
  return sf.statements.some(s=>ts.isModuleDeclaration(s)&&(ts.isStringLiteral(s.name)||(s.flags&ts.NodeFlags.GlobalAugmentation)!==0));
 });
}

export function generate(source,n,strategy){
 const ts=typescript(source);
 const testDir=join(source,'test');
 const original=parse(ts,join(source,ORIGINAL));
 const inTests=file=>file.startsWith(testDir+'/');
 const testRoots=original.fileNames.filter(inTests);
 const sharedTests=new Set(sharedTestRoots(ts,testRoots));
 // Files that change the global scope (scripts, ambient modules, module augmentations such as Playwright's
 // test.d.ts or Tiptap extensions augmenting @tiptap/core) reach the original program through *some* test. Every
 // shard roots all of them, so every test sees the same global scope as in the original project.
 const [whole]=listPrograms(ts,[original]);
 const libDir=dirname(resolve(ts.getDefaultLibFilePath(original.options)));
 const rootSet=new Set(original.fileNames.map(f=>resolve(f)));
 const augmenting=whole.globals.filter(f=>!rootSet.has(f)&&!f.startsWith(libDir+'/')&&!inTests(f)).sort();
 const shared=[...original.fileNames.filter(f=>!inTests(f)),...augmenting,...sharedTests];
 const shards=partition(testRoots.filter(f=>!sharedTests.has(f)).map(f=>posix(relative(testDir,f))),n,strategy);
 const references=(original.projectReferences??[]).map(r=>r.path);
 const names=shards.map((roots,i)=>{
  const name=`${SHARD_PREFIX}${i+1}.json`;
  writeFileSync(join(testDir,name),JSON.stringify(shardConfig({k:i+1,roots:roots.map(r=>join(testDir,r)),shared,references,testDir}),null,1)+'\n');
  return name;
 });
 writeFileSync(join(testDir,SOLUTION),JSON.stringify({files:[],references:names.map(name=>({path:'./'+name}))},null,1)+'\n');
 return {strategy,shards:shards.map((roots,i)=>({config:'test/'+names[i],roots:roots.length})),sharedTests:[...sharedTests].map(f=>posix(relative(source,f))),shared:shared.map(f=>posix(relative(source,f)))};
}

function listPrograms(ts,configs){
 // Program creation only, never checking; parsed source files are shared between programs with identical options.
 const cache=new Map();
 return configs.map(parsed=>{
  const host=ts.createCompilerHost(parsed.options);
  const read=host.getSourceFile.bind(host);
  host.getSourceFile=(fileName,language,...rest)=>{
   const key=fileName+'\0'+JSON.stringify(typeof language==='object'?{v:language.languageVersion,f:language.impliedNodeFormat}:language);
   if(!cache.has(key))cache.set(key,read(fileName,language,...rest));
   return cache.get(key);
  };
  const program=ts.createProgram({rootNames:parsed.fileNames,options:parsed.options,projectReferences:parsed.projectReferences,host});
  const files=program.getSourceFiles();
  return {files:files.map(sf=>resolve(sf.fileName)),globals:files.filter(sf=>changesGlobalScope(ts,sf)).map(sf=>resolve(sf.fileName))};
 });
}

export function prove(source){
 const ts=typescript(source);
 const testDir=join(source,'test');
 const solution=JSON.parse(readFileSync(join(testDir,SOLUTION),'utf8'));
 const original=parse(ts,join(source,ORIGINAL));
 const shards=solution.references.map(r=>parse(ts,join(testDir,r.path)));
 const shared=shards.length?shards[0].fileNames.filter(f=>shards.every(s=>s.fileNames.includes(f))&&(shards.length>1||!f.startsWith(testDir+'/'))):[];
 const roots=proveRoots({original:{...original,shared},shards,testDir});
 const [whole,...parts]=listPrograms(ts,[original,...shards]);
 const sizes=provePrograms({original:whole,shards:parts});
 const declarations=f=>f.includes('/node_modules/.cache/aihr-typecheck/declarations/');
 return {kind:'TEST_PROJECT_SPLIT_COVERAGE',coverage:'proven',...roots,originalProgramFiles:whole.files.length,globalScopeFiles:whole.globals.length,
  originalDeclarationFiles:whole.files.filter(declarations).length,
  shards:shards.map((s,i)=>({config:posix(relative(source,s.options.configFilePath)),roots:s.fileNames.length,programFiles:sizes[i],declarationFiles:parts[i].files.filter(declarations).length}))};
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const [command,...args]=process.argv.slice(2);
 const source=process.cwd();
 if(command==='generate'&&args.length===2){console.log(JSON.stringify(generate(source,Number(args[0]),args[1]),null,1));}
 else if(command==='prove'&&args.length<=1){
  const report=prove(source);
  const text=JSON.stringify(report,null,1);
  if(args[0])writeFileSync(args[0],text+'\n');
  console.log(text);
  if(process.env.GITHUB_STEP_SUMMARY)appendFileSync(process.env.GITHUB_STEP_SUMMARY,`test project split coverage proven: ${report.tests} test roots in ${report.shards.length} shards, ${report.shared} shared roots, identical options sha256=${report.optionsSha256}\n`);
 }else{console.error('Usage: test-shards.mjs generate N range|hash | prove [OUT]');process.exit(2);}
}
