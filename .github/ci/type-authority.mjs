/** Application type authority (ADR-0184, owner decision 30 November 2026: "Approve (b) and (c)").
 *
 * The gate's whole-repository typecheck job is the single type authority for the application. The canonical
 * `next build` skips its own second type check only when the controller passes the exact candidate SHA in
 * AIHR_CI_APP_TYPECHECK_DELEGATED, which the candidate's next.config.ts turns into typescript.ignoreBuildErrors.
 * Every delegated build must still prove:
 *  1. coverage: every file `tsc -p tsconfig.build.json` loads is loaded by the whole `tsc -p tsconfig.json`
 *     program, under identical compilerOptions (typecheck job, `coverage`);
 *  2. generated types: the `.next/types` tree the build writes equals the tree `next typegen` writes, and the
 *     typecheck job checked that same tree (build job + gate verifier, `compare`);
 *  3. same-SHA authority: a passing typecheck job for the same candidate (release-policy.mjs requires the job;
 *     build-recovery-policy.mjs requires it in the original gate);
 *  4. a negative control: an injected type error under the build's exact compiler options fails the compiler;
 *  5. focused builds run only with the focused typecheck job.
 * A candidate whose next.config.ts predates delegation still type-checks inside the build; both modes are
 * accepted only when the compiled config and the compiler output agree. Heap 8192, runner class, RSS budget and
 * the 1.5 GiB floor are unchanged. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {appendFileSync,existsSync,lstatSync,mkdirSync,readFileSync,readdirSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {join,relative,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';

export const TYPE_AUTHORITY_DECISION='ADR-0184';
export const TYPE_AUTHORITY_ENV='AIHR_CI_APP_TYPECHECK_DELEGATED';
export const TYPE_AUTHORITY_MODES=['in-build','delegated'];
// The route type files Next 16 writes in both `next build` and `next typegen` (build/index.js, cli/next-typegen.js).
export const REQUIRED_GENERATED_TYPES=['cache-life.d.ts','root-params.d.ts','routes.d.ts','validator.ts'];
export const NEGATIVE_CONTROL_DIRECTORY='.next/aihr-type-authority-control';
export const NEGATIVE_CONTROL_SOURCE="// ADR-0184 negative control: this deliberate error must fail the application compiler.\nexport const typeAuthorityControl: number = 'not a number';\n";
const SHA=/^[a-f0-9]{40}$/,DIGEST=/^[a-f0-9]{64}$/;
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');

/** The token is optional; when present it must name exactly the candidate being built. */
export function delegationToken(environment){
 const token=environment[TYPE_AUTHORITY_ENV];
 if(token===undefined||token==='')return null;
 assert(SHA.test(token)&&SHA.test(environment.AIHR_CI_HEAD??'')&&token===environment.AIHR_CI_HEAD,'Type-check delegation must name exactly the candidate SHA');
 return token;
}

/** Classify `next build` output. Exactly one consistent mode is accepted; anything mixed or failed refuses. */
export function buildLogTypeAuthority(text){
 assert(typeof text==='string'&&/\bCompiled successfully in /.test(text),'Actual application compiler output required');
 assert(!/\berror TS\d+:/.test(text),'Application compiler reported a type error');
 const checked=/Finished TypeScript in /.test(text),skipped=/Skipping validation of types/.test(text),configOnly=/Finished TypeScript config validation in /.test(text);
 if(checked&&!skipped&&!configOnly)return 'in-build';
 if(!checked&&skipped&&configOnly)return 'delegated';
 assert.fail('Inconsistent application type-check output');
}

/** Compiled config and compiler output must agree; delegated output also needs the exact candidate token. */
export function buildTypeAuthority({logText,config,environment}){
 const mode=buildLogTypeAuthority(logText),c=config?.config;
 assert(c?.experimental?.useTypeScriptCli===true&&c.typescript?.tsconfigPath==='tsconfig.build.json','Production application compiler contract differs');
 assert([undefined,false,true].includes(c.typescript.ignoreBuildErrors),'Production application compiler contract differs');
 assert((c.typescript.ignoreBuildErrors===true)===(mode==='delegated'),'Compiled config and compiler output disagree on type authority');
 if(mode==='delegated')assert(delegationToken(environment)!==null,'Delegated application type check requires the exact controller token');
 return mode;
}

/** Installed builds carry no compiler log. A delegated config is admitted because the installation grant only
 * exists for a gate (or recovery certificate) whose same-SHA typecheck job succeeded. */
export function compiledTypeAuthority(config){
 const c=config?.config;
 assert(c?.experimental?.useTypeScriptCli===true&&c.typescript?.tsconfigPath==='tsconfig.build.json'&&[undefined,false,true].includes(c.typescript.ignoreBuildErrors),'CI application compiler contract differs');
 return c.typescript.ignoreBuildErrors===true?'delegated':'in-build';
}

/** Total, bounded digest of every regular file under .next/types. Symlinks, special files and missing route
 * types refuse. */
export function generatedTypesDigest(nextDirectory){
 const root=join(nextDirectory,'types'),files=[];
 const top=lstatSync(root);assert(top.isDirectory()&&!top.isSymbolicLink(),'Real generated types directory required');
 const walk=dir=>{for(const name of readdirSync(dir).sort()){
  const path=join(dir,name),s=lstatSync(path),rel=relative(root,path).split(sep).join('/');
  assert(!s.isSymbolicLink(),'Generated types must not contain links: '+rel);
  if(s.isDirectory()){walk(path);continue;}
  assert(s.isFile()&&s.nlink===1&&s.size<=16*1024**2,'Bounded regular generated type file required: '+rel);
  files.push({path:rel,bytes:s.size,sha256:sha256(readFileSync(path))});
  assert(files.length<=512,'Generated types tree is unexpectedly large');
 }};
 walk(root);
 for(const name of REQUIRED_GENERATED_TYPES)assert(files.some(f=>f.path===name&&f.bytes>0),'Generated route types missing: '+name);
 return {files,sha256:sha256(Buffer.from(JSON.stringify(files)))};
}

export function sameGeneratedTypes(typegen,build){
 assert(DIGEST.test(typegen?.sha256??'')&&DIGEST.test(build?.sha256??''),'Generated types digests required');
 assert(isDeepStrictEqual(typegen.files,build.files)&&typegen.sha256===build.sha256,'next build generated route types differ from next typegen: '+
  JSON.stringify({typegen:typegen.files.map(f=>f.path+':'+f.sha256.slice(0,12)),build:build.files.map(f=>f.path+':'+f.sha256.slice(0,12))}));
 return build.sha256;
}

/** Gate verifier: in delegated mode the typecheck job checked exactly the tree the build generated. */
export function verifyGateTypeAuthority({buildMode,buildTypes,typecheckTypes,coverage}){
 assert(TYPE_AUTHORITY_MODES.includes(buildMode),'Build type authority mode required');
 assert(coverage==='proven','Whole typecheck coverage proof required');
 assert(DIGEST.test(buildTypes??'')&&DIGEST.test(typecheckTypes??''),'Generated types digests required');
 if(buildMode==='delegated')assert(buildTypes===typecheckTypes,'Build and whole typecheck generated route types differ');
 return {buildMode,generatedTypes:buildTypes,typecheckGeneratedTypes:typecheckTypes};
}

const listed=output=>output.split('\n').map(line=>line.trim()).filter(Boolean);
/** Condition 1: tsconfig.build.json's program is contained in the whole tsconfig.json program, same options. */
export function coverageProof({source,buildFiles,wholeFiles,buildConfig,wholeConfig}){
 const norm=files=>files.map(f=>resolve(source,f));
 const build=norm(buildFiles),whole=new Set(norm(wholeFiles));
 assert(build.length>100&&whole.size>=build.length,'Nonempty compiler programs required');
 const missing=build.filter(f=>!whole.has(f));
 assert(missing.length===0,'Build program files outside the whole typecheck: '+missing.slice(0,20).map(f=>relative(source,f)).join(', '));
 assert(buildConfig?.compilerOptions&&wholeConfig?.compilerOptions,'Resolved compiler options required');
 assert(isDeepStrictEqual(buildConfig.compilerOptions,wholeConfig.compilerOptions),'Build and whole typecheck compiler options differ');
 const generated=REQUIRED_GENERATED_TYPES.filter(name=>name.endsWith('.ts')).map(name=>resolve(source,'.next/types',name));
 for(const file of generated)assert(build.includes(file)&&whole.has(file),'Generated route types are not in both compiler programs: '+relative(source,file));
 return {buildFiles:build.length,wholeFiles:whole.size,compilerOptionsSha256:sha256(Buffer.from(JSON.stringify(wholeConfig.compilerOptions)))};
}

/** Condition 4: the deliberate error must be the only diagnostic, reported in the control file. */
// Logs never repeat the diagnostic text: the runner's TypeScript problem matcher would annotate it as a real error.
export function negativeControlVerdict({status,output}){
 const errors=output.split('\n').filter(line=>/\berror TS\d+:/.test(line));
 assert(status!==0,'Negative control: the injected type error did not fail the compiler');
 assert(errors.length===1&&/control\.ts\(2,\d+\): error TS2322:/.test(errors[0]),'Negative control: expected exactly the injected TS2322, got: '+errors.join(' | ').slice(0,600));
 return {status,error:errors[0].trim()};
}

function tsc(source,args,timeout){
 const tscPath=join(source,'node_modules/typescript/lib/tsc.js');
 assert(lstatSync(tscPath).isFile(),'Installed TypeScript compiler required');
 // Program creation only (no checking) for listings; the job's whole check keeps its own heap in typecheck.sh.
 const result=spawnSync(process.execPath,['--max-old-space-size=8192',tscPath,...args],{cwd:source,encoding:'utf8',maxBuffer:256*1024**2,timeout,env:{...process.env,NODE_OPTIONS:''}});
 assert(!result.error&&result.signal===null,'TypeScript compiler process failed: '+(result.error??result.signal));
 return result;
}
function listFiles(source,project){
 const r=tsc(source,['-p',project,'--listFilesOnly','--incremental','false'],600000);
 assert(r.status===0,'Listing '+project+' failed:\n'+(r.stdout+r.stderr).slice(-4000));
 return listed(r.stdout);
}
function showConfig(source,project){
 const r=tsc(source,['-p',project,'--showConfig'],120000);
 assert(r.status===0,'Resolving '+project+' failed:\n'+(r.stdout+r.stderr).slice(-4000));
 return JSON.parse(r.stdout);
}
export function runNegativeControl(source){
 const dir=join(source,NEGATIVE_CONTROL_DIRECTORY);
 assert(!existsSync(dir),'Negative control directory already exists');
 mkdirSync(dir,{mode:0o700});
 try{
  writeFileSync(join(dir,'control.ts'),NEGATIVE_CONTROL_SOURCE,{flag:'wx'});
  writeFileSync(join(dir,'tsconfig.json'),JSON.stringify({extends:'../../tsconfig.build.json',compilerOptions:{incremental:false},include:[],files:['control.ts']})+'\n',{flag:'wx'});
  const r=tsc(source,['-p',join(NEGATIVE_CONTROL_DIRECTORY,'tsconfig.json'),'--noEmit','--pretty','false'],180000);
  return negativeControlVerdict({status:r.status,output:r.stdout+r.stderr});
 }finally{rmSync(dir,{recursive:true,force:true});}
}

const emit=(environment,lines,outputs={})=>{
 for(const line of lines)console.log(line);
 if(environment.GITHUB_STEP_SUMMARY)try{appendFileSync(environment.GITHUB_STEP_SUMMARY,lines.join('\n')+'\n');}catch{}
 if(environment.GITHUB_OUTPUT)appendFileSync(environment.GITHUB_OUTPUT,Object.entries(outputs).map(([k,v])=>`${k}=${v}\n`).join(''));
};

/** Typecheck job, after `next typegen`, before the whole check: conditions 1 and 4, plus the typegen digest. */
export function coverageCommand(source=realpathSync(process.cwd()),environment=process.env){
 const started=Date.now();
 const types=generatedTypesDigest(join(source,'.next'));
 const buildConfig=showConfig(source,'tsconfig.build.json'),wholeConfig=showConfig(source,'tsconfig.json');
 const proof=coverageProof({source,buildFiles:listFiles(source,'tsconfig.build.json'),wholeFiles:listFiles(source,'tsconfig.json'),buildConfig,wholeConfig});
 const control=runNegativeControl(source);
 const report={kind:'APPLICATION_TYPE_AUTHORITY_COVERAGE_NOT_RELEASE',decision:TYPE_AUTHORITY_DECISION,source:environment.AIHR_CI_HEAD??null,releaseAuthorized:false,
  coverage:'proven',...proof,negativeControl:control.error,generatedTypes:types,elapsedMs:Date.now()-started};
 emit(environment,[`whole typecheck type authority (${TYPE_AUTHORITY_DECISION}): build program ${proof.buildFiles} files within whole program ${proof.wholeFiles} files; identical compiler options sha256=${proof.compilerOptionsSha256}; negative control failed as required (${control.error.replace(/: error (TS\d+):.*/,' $1').replace(/^.*\//,'')}); generated route types sha256=${types.sha256}; ${report.elapsedMs} ms`],
  {generated_types_sha256:types.sha256,type_authority_coverage:'proven'});
 return report;
}

/** Focused build job: digest typegen output before the build, then compare after it with the build log. */
export function typegenSnapshotCommand(source,out){
 const types=generatedTypesDigest(join(source,'.next'));
 writeFileSync(out,JSON.stringify(types,null,2)+'\n',{flag:'wx',mode:0o600});
 console.log('next typegen generated route types sha256='+types.sha256);
 return types;
}
export function buildCheckCommand(source,snapshot,logPath,environment=process.env){
 const config=JSON.parse(readFileSync(join(source,'.next/required-server-files.json'),'utf8'));
 const mode=buildTypeAuthority({logText:readFileSync(logPath,'utf8'),config,environment});
 const typegen=JSON.parse(readFileSync(snapshot,'utf8')),built=generatedTypesDigest(join(source,'.next'));
 const digest=mode==='delegated'?sameGeneratedTypes(typegen,built):built.sha256;
 emit(environment,[mode==='delegated'
  ?`next build type authority: delegated (${TYPE_AUTHORITY_DECISION}); this build did not type-check; see the typecheck job; generated route types sha256=${digest} equal next typegen`
  :`next build type authority: in-build (candidate predates delegation); generated route types sha256=${digest}`],{type_authority:mode,generated_types_sha256:digest});
 return {mode,generatedTypes:digest};
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const [command,...args]=process.argv.slice(2);
 try{
  if(command==='coverage'&&args.length===0)coverageCommand();
  else if(command==='typegen-snapshot'&&args.length===1)typegenSnapshotCommand(realpathSync(process.cwd()),args[0]);
  else if(command==='build-check'&&args.length===2)buildCheckCommand(realpathSync(process.cwd()),args[0],args[1]);
  else if(command==='verify-gate'&&args.length===0){
   const e=process.env;
   const v=verifyGateTypeAuthority({buildMode:e.BUILD_TYPE_AUTHORITY,buildTypes:e.BUILD_GENERATED_TYPES,typecheckTypes:e.TYPECHECK_GENERATED_TYPES,coverage:e.TYPECHECK_COVERAGE});
   console.log(JSON.stringify(v));
  }else throw Error('Usage: type-authority.mjs coverage | typegen-snapshot OUT | build-check SNAPSHOT BUILD_LOG | verify-gate');
 }catch(error){console.error(error);process.exitCode=1;}
}
