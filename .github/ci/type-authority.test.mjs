// ADR-0184 application type authority: pure contracts and workflow wiring. No compiler, build or database runs here;
// the hosted typecheck job runs the real coverage proof and negative control on every gate.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,readFileSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {TYPE_AUTHORITY_ENV,REQUIRED_GENERATED_TYPES,NEGATIVE_CONTROL_SOURCE,delegationToken,buildLogTypeAuthority,buildTypeAuthority,compiledTypeAuthority,
 generatedTypesDigest,sameGeneratedTypes,verifyGateTypeAuthority,coverageProof,negativeControlVerdict} from './type-authority.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const sha='a'.repeat(40),other='b'.repeat(40);
const checkedLog='✓ Compiled successfully in 2.4min\n  Running TypeScript ...\n  Finished TypeScript in 11.0min ...\n  Collecting page data ...\n';
const delegatedLog='✓ Compiled successfully in 2.4min\n Skipping validation of types\n  Finished TypeScript config validation in 41ms ...\n  Collecting page data ...\n';
const config=ignore=>({config:{experimental:{useTypeScriptCli:true},typescript:{tsconfigPath:'tsconfig.build.json',...(ignore===undefined?{}:{ignoreBuildErrors:ignore})}}});
const env={AIHR_CI_HEAD:sha,[TYPE_AUTHORITY_ENV]:sha};

test('delegation token is optional but must name exactly the candidate',()=>{
 assert.equal(delegationToken({AIHR_CI_HEAD:sha}),null);
 assert.equal(delegationToken({AIHR_CI_HEAD:sha,[TYPE_AUTHORITY_ENV]:''}),null);
 assert.equal(delegationToken(env),sha);
 for(const token of [other,'HEAD',sha.slice(1),sha.toUpperCase(),'true'])assert.throws(()=>delegationToken({AIHR_CI_HEAD:sha,[TYPE_AUTHORITY_ENV]:token}),/exactly the candidate/);
 assert.throws(()=>delegationToken({[TYPE_AUTHORITY_ENV]:sha}),/exactly the candidate/);
});

test('build output is exactly one consistent type-check mode',()=>{
 assert.equal(buildLogTypeAuthority(checkedLog),'in-build');
 assert.equal(buildLogTypeAuthority(delegatedLog),'delegated');
 for(const [name,log] of [
  ['no compile',checkedLog.replace('Compiled successfully','Failed to compile')],
  ['type error while checking',checkedLog+'app/page.tsx(1,1): error TS2322: nope\n'],
  ['type error while delegated',delegatedLog+'error TS2307: missing\n'],
  ['checker never finished',checkedLog.replace('Finished TypeScript in','Started TypeScript in')],
  ['checked and skipped',checkedLog+' Skipping validation of types\n'],
  ['skipped without config validation',delegatedLog.replace('Finished TypeScript config validation in','Done in')],
  ['config validation without skip',delegatedLog.replace(' Skipping validation of types\n','')],
  ['delegated and checked',delegatedLog+'  Finished TypeScript in 3min\n'],
  ['not text',undefined],
 ])assert.throws(()=>buildLogTypeAuthority(log),undefined,name);
});

test('compiled config, compiler output and controller token must agree',()=>{
 assert.equal(buildTypeAuthority({logText:checkedLog,config:config(undefined),environment:{}}),'in-build');
 assert.equal(buildTypeAuthority({logText:checkedLog,config:config(false),environment:env}),'in-build','a candidate that predates delegation ignores the token');
 assert.equal(buildTypeAuthority({logText:delegatedLog,config:config(true),environment:env}),'delegated');
 assert.throws(()=>buildTypeAuthority({logText:delegatedLog,config:config(true),environment:{AIHR_CI_HEAD:sha}}),/exact controller token/,'self-delegating candidate');
 assert.throws(()=>buildTypeAuthority({logText:delegatedLog,config:config(true),environment:{AIHR_CI_HEAD:sha,[TYPE_AUTHORITY_ENV]:other}}),/exactly the candidate/);
 assert.throws(()=>buildTypeAuthority({logText:delegatedLog,config:config(false),environment:env}),/disagree/);
 assert.throws(()=>buildTypeAuthority({logText:checkedLog,config:config(true),environment:env}),/disagree/);
 assert.throws(()=>buildTypeAuthority({logText:checkedLog,config:config('true'),environment:env}),/contract differs/);
 const wrong=config(true);wrong.config.typescript.tsconfigPath='tsconfig.json';assert.throws(()=>buildTypeAuthority({logText:delegatedLog,config:wrong,environment:env}),/contract differs/);
 const api=config(true);api.config.experimental.useTypeScriptCli=false;assert.throws(()=>buildTypeAuthority({logText:delegatedLog,config:api,environment:env}),/contract differs/);
 assert.equal(compiledTypeAuthority(config(true)),'delegated');assert.equal(compiledTypeAuthority(config(false)),'in-build');assert.equal(compiledTypeAuthority(config(undefined)),'in-build');
 assert.throws(()=>compiledTypeAuthority(config(1)));assert.throws(()=>compiledTypeAuthority({config:{typescript:{ignoreBuildErrors:true}}}));
});

function typesTree(extra={}){
 const dir=mkdtempSync(join(tmpdir(),'aihr-types-')),types=join(dir,'types');mkdirSync(types);
 for(const name of REQUIRED_GENERATED_TYPES)writeFileSync(join(types,name),'// '+name+'\nexport {};\n');
 for(const [name,text] of Object.entries(extra)){mkdirSync(join(types,name,'..'),{recursive:true});writeFileSync(join(types,name),text);}
 return dir;
}
test('generated route types digest is total, bounded and link-free',()=>{
 const a=typesTree(),b=typesTree(),c=typesTree({'extra/route.d.ts':'export {};\n'});
 try{
  const da=generatedTypesDigest(a),db=generatedTypesDigest(b),dc=generatedTypesDigest(c);
  assert.deepEqual(da.files.map(f=>f.path),[...REQUIRED_GENERATED_TYPES].sort());
  assert.equal(sameGeneratedTypes(da,db),db.sha256);
  assert.throws(()=>sameGeneratedTypes(da,dc),/differ from next typegen/,'an extra build-only file is unchecked');
  writeFileSync(join(b,'types','validator.ts'),'// changed\n');assert.throws(()=>sameGeneratedTypes(da,generatedTypesDigest(b)),/differ/);
  rmSync(join(b,'types','routes.d.ts'));assert.throws(()=>generatedTypesDigest(b),/missing: routes\.d\.ts/);
  symlinkSync(join(a,'types','routes.d.ts'),join(c,'types','linked.d.ts'));assert.throws(()=>generatedTypesDigest(c),/links/);
  assert.throws(()=>generatedTypesDigest(join(a,'absent')));
 }finally{for(const d of [a,b,c])rmSync(d,{recursive:true,force:true});}
});

test('gate verifier requires coverage and, when delegated, the typecheck job checked the built tree',()=>{
 const x='c'.repeat(64),y='d'.repeat(64);
 assert.deepEqual(verifyGateTypeAuthority({buildMode:'delegated',buildTypes:x,typecheckTypes:x,coverage:'proven'}),{buildMode:'delegated',generatedTypes:x,typecheckGeneratedTypes:x});
 assert.equal(verifyGateTypeAuthority({buildMode:'in-build',buildTypes:x,typecheckTypes:y,coverage:'proven'}).buildMode,'in-build');
 assert.throws(()=>verifyGateTypeAuthority({buildMode:'delegated',buildTypes:x,typecheckTypes:y,coverage:'proven'}),/differ/);
 for(const patch of [{coverage:''},{coverage:undefined},{buildMode:''},{buildMode:'skipped'},{buildTypes:''},{typecheckTypes:'z'}])
  assert.throws(()=>verifyGateTypeAuthority({buildMode:'delegated',buildTypes:x,typecheckTypes:x,coverage:'proven',...patch}),undefined,JSON.stringify(patch));
});

test('coverage proof: build program inside the whole program under identical options, with generated types in both',()=>{
 const source='/w/source',app=Array.from({length:150},(_,i)=>`app/r${i}/page.tsx`);
 const generated=['.next/types/routes.d.ts','.next/types/validator.ts','.next/types/cache-life.d.ts','.next/types/root-params.d.ts'];
 const options={strict:true,noEmit:true,moduleResolution:'bundler'};
 const buildFiles=[...app,...generated],wholeFiles=[...buildFiles,'scripts/tool.ts','vitest.config.ts'];
 const proof=coverageProof({source,buildFiles,wholeFiles,buildConfig:{compilerOptions:options},wholeConfig:{compilerOptions:{...options}}});
 assert.equal(proof.buildFiles,154);assert.equal(proof.wholeFiles,156);assert.match(proof.compilerOptionsSha256,/^[a-f0-9]{64}$/);
 assert.throws(()=>coverageProof({source,buildFiles:[...buildFiles,'app/only-in-build.ts'],wholeFiles,buildConfig:{compilerOptions:options},wholeConfig:{compilerOptions:options}}),/outside the whole typecheck: app\/only-in-build\.ts/);
 assert.throws(()=>coverageProof({source,buildFiles,wholeFiles,buildConfig:{compilerOptions:{...options,strict:false}},wholeConfig:{compilerOptions:options}}),/compiler options differ/);
 assert.throws(()=>coverageProof({source,buildFiles,wholeFiles,buildConfig:{compilerOptions:{...options,noCheck:true}},wholeConfig:{compilerOptions:options}}),/compiler options differ/);
 const noTypes=app;assert.throws(()=>coverageProof({source,buildFiles:noTypes,wholeFiles:noTypes,buildConfig:{compilerOptions:options},wholeConfig:{compilerOptions:options}}),/Generated route types/);
 assert.throws(()=>coverageProof({source,buildFiles:[],wholeFiles:[],buildConfig:{compilerOptions:options},wholeConfig:{compilerOptions:options}}),/Nonempty/);
});

test('negative control accepts only the injected error failing the compiler',()=>{
 assert.match(NEGATIVE_CONTROL_SOURCE.split('\n')[1],/: number = 'not a number'/);
 const line=".next/aihr-type-authority-control/control.ts(2,14): error TS2322: Type 'string' is not assignable to type 'number'.";
 assert.equal(negativeControlVerdict({status:2,output:line+'\n'}).error,line);
 assert.throws(()=>negativeControlVerdict({status:0,output:''}),/did not fail/,'a compiler that suppresses errors');
 assert.throws(()=>negativeControlVerdict({status:2,output:"tsconfig.json(1,1): error TS5083: Cannot read file\n"}),/expected exactly/,'wrong cause');
 assert.throws(()=>negativeControlVerdict({status:2,output:line+'\n'+line+'\n'}),/expected exactly/);
 assert.throws(()=>negativeControlVerdict({status:1,output:'Killed\n'}),/expected exactly/);
});

const job=(text,name)=>{const start=text.indexOf('\n  '+name+':\n');assert(start>=0,name);const rest=text.slice(start+1);const next=rest.slice(1).search(/\n  [a-z][a-z0-9-]*:\n/);return next<0?rest:rest.slice(0,next+1);};
test('wiring: only the canonical and focused build steps delegate, after the typecheck job proves coverage',()=>{
 const staging=readFileSync(join(root,'.github/workflows/alpha-staging.yml'),'utf8'),focused=readFileSync(join(root,'.github/workflows/alpha-focused-checks.yml'),'utf8');
 const tokenLine=/AIHR_CI_APP_TYPECHECK_DELEGATED: \$\{\{ needs\.resolve\.outputs\.sha \}\}/g;
 assert.equal((staging.match(tokenLine)??[]).length,1);assert.equal((staging.match(/AIHR_CI_APP_TYPECHECK_DELEGATED/g)??[]).length,1);
 assert.match(job(staging,'build'),/id: canonical-build\n        run: pnpm exec tsx \.\.\/automation\/\.github\/ci\/next-application-cache\.mjs\n        env:\n          GH_TOKEN: \$\{\{ github\.token \}\}\n          AIHR_CI_APP_TYPECHECK_DELEGATED/);
 assert.match(job(staging,'build'),/generated_types_sha256: \$\{\{ steps\.canonical-build\.outputs\.generated_types_sha256 \}\}/);
 const typecheck=job(staging,'typecheck');
 assert(typecheck.indexOf('next typegen')<typecheck.indexOf('type-authority.mjs coverage')&&typecheck.indexOf('type-authority.mjs coverage')<typecheck.indexOf('typecheck.sh'),'typegen, then coverage, then the whole check');
 assert.match(typecheck,/generated_types_sha256: \$\{\{ steps\.type-authority\.outputs\.generated_types_sha256 \}\}/);
 const verify=job(staging,'verify');
 assert.match(verify,/needs: \[resolve, plan, controller-tests, typecheck, migrations, build, test, browser\]/);
 assert(verify.indexOf('Every prerequisite succeeded')<verify.indexOf('type-authority.mjs verify-gate')&&verify.indexOf('type-authority.mjs verify-gate')<verify.indexOf('verify-shards.mjs'));
 assert.match(verify,/TYPECHECK_GENERATED_TYPES: \$\{\{ needs\.typecheck\.outputs\.generated_types_sha256 \}\}/);
 assert.match(verify,/BUILD_GENERATED_TYPES: \$\{\{ needs\.build\.outputs\.generated_types_sha256 \}\}/);
 // Condition 5: the focused build delegates only alongside the focused whole typecheck.
 // The build step and the build-check step that verifies it; nowhere else in the focused workflow.
 assert.equal((focused.match(tokenLine)??[]).length,2);assert.equal((focused.match(/AIHR_CI_APP_TYPECHECK_DELEGATED/g)??[]).length,2);
 assert.equal((job(focused,'linux-build').match(tokenLine)??[]).length,2);
 assert.match(job(focused,'resolve'),/test "\$RUN_BUILD" != true \|\| test "\$RUN_TYPECHECK" = true/);
 const fb=job(focused,'linux-build');
 assert(fb.indexOf('typegen-snapshot')<fb.indexOf('-- pnpm build')&&fb.indexOf('-- pnpm build')<fb.indexOf('type-authority.mjs build-check'));
 assert.match(fb,/set -o pipefail\n/);
 assert.match(job(focused,'typecheck'),/type-authority\.mjs coverage/);
 // No other workflow, deploy script or the staging box delegates.
 for(const path of ['.github/workflows/alpha-staging-diagnostics.yml','.github/workflows/ai-orchestrator-walkthrough.yml','.github/workflows/contract-walkthrough.yml','.github/workflows/resignation-walkthrough.yml','deploy/deploy.sh'])
  assert.doesNotMatch(readFileSync(join(root,path),'utf8'),/AIHR_CI_APP_TYPECHECK_DELEGATED|ignoreBuildErrors:\s*true/,path);
});
test('wiring: next.config.ts delegates only for the exact candidate SHA token',()=>{
 const text=readFileSync(join(root,'next.config.ts'),'utf8');
 assert.match(text,/const delegatedTypeCheck = process\.env\.AIHR_CI_APP_TYPECHECK_DELEGATED;/);
 assert.match(text,/typeof delegatedTypeCheck === 'string' && \/\^\[a-f0-9\]\{40\}\$\/\.test\(delegatedTypeCheck\)\n  && delegatedTypeCheck === process\.env\.AIHR_CI_HEAD;/);
 assert.equal((text.match(/ignoreBuildErrors/g)??[]).length,2,'one comment mention and one token-gated setting');
 assert.match(text,/ignoreBuildErrors: typeCheckDelegatedToCi,/);
 // Delegated builds bound page-data parallelism under the unchanged 1.5 GiB floor; nothing else changes worker count.
 // Two workers since 1 Dec 2026 (owner: "Two workers"): one outgrew V8's ~2 GB default worker heap (ADR-0184 decision 4).
 assert.match(text,/\.\.\.\(typeCheckDelegatedToCi && \{ cpus: 2 \}\),/);
 assert.equal((text.match(/\bcpus\b/g)??[]).length,1);
 // Delegated builds also drop the page-data workers' source maps, which held ~1.2 GB per worker (ADR-0184 decision 4).
 assert.match(text,/\.\.\.\(typeCheckDelegatedToCi && \{ enablePrerenderSourceMaps: false \}\),/);
 assert.equal((text.match(/\benablePrerenderSourceMaps\b/g)??[]).length,1);
});
test('wiring: every consumer of the compiler log or config goes through the shared contract',()=>{
 for(const name of ['next-application-cache.mjs','build-recovery-policy.mjs','staging-build-install.mjs']){
  const text=readFileSync(new URL(name,import.meta.url),'utf8');
  assert.match(text,/from '\.\/type-authority\.mjs'/,name);
  assert.doesNotMatch(text,/ignoreBuildErrors!==true|\/Finished TypeScript in \//,name);
 }
});
