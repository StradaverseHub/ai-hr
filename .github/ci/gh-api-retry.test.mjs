/** Bounded transient GitHub API retry. Fixture `gh` only; never contacts GitHub. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {ghApiJson,classifyGhFailure,parseGhInclude,GH_RETRY_BUDGET_MS,setGhRetryDeadline,ghRetryDeadline} from './gh-api-retry.mjs';
const ok=body=>'HTTP/2.0 200 OK\nContent-Type: application/json\nX-Ratelimit-Remaining: 4999\n\n'+JSON.stringify(body);
const failure=(status,headers={},body={message:'x'},stderr='')=>{const e=new Error('Command failed: gh api');e.status=1;e.stdout=`HTTP/2.0 ${status} X\n`+Object.entries(headers).map(([k,v])=>k+': '+v).join('\n')+'\n\n'+JSON.stringify(body);e.stderr=stderr;return e;};
const secondary=()=>failure(403,{},{message:'You have exceeded a secondary rate limit. Please wait a few minutes before you try again.'},'gh: You have exceeded a secondary rate limit (HTTP 403)');
function harness(replies,{start=1_800_000_000_000}={}){
 let clock=start;const calls=[],sleeps=[];
 const exec=(cmd,args,options)=>{calls.push([cmd,...args]);assert.equal(options.timeout,60000);const r=replies.shift();if(r instanceof Error)throw r;return r;};
 return {calls,sleeps,options:{exec,sleep:ms=>{sleeps.push(ms);clock+=ms;},now:()=>clock,log:()=>{}}};
}
test('success parses the JSON body exactly; headers never leak into the value',()=>{
 const h=harness([ok({id:5,nested:{a:[1]}})]);
 assert.deepEqual(ghApiJson('repos/o/r/actions/runs/5',h.options),{id:5,nested:{a:[1]}});
 assert.deepEqual(h.calls,[['gh','api','-i','repos/o/r/actions/runs/5']]);assert.deepEqual(h.sleeps,[]);
 assert.equal(parseGhInclude('HTTP/2.0 200 OK\r\nA: b\r\n\r\n{"x":1}').body,'{"x":1}');
});
test('the incident: one secondary rate limit waits at least a minute, then the same call succeeds',()=>{
 const h=harness([secondary(),ok({id:50290160997})]);
 assert.deepEqual(ghApiJson('repos/o/r/actions/runs/50290160997',h.options),{id:50290160997});
 assert.equal(h.calls.length,2);assert.deepEqual(h.sleeps,[60000]);
});
test('Retry-After and the primary X-RateLimit-Reset are honoured',()=>{
 const a=harness([failure(429,{'Retry-After':'7'}),ok({})]);ghApiJson('p',a.options);assert.deepEqual(a.sleeps,[7000]);
 const b=harness([failure(403,{'X-Ratelimit-Remaining':'0','X-Ratelimit-Reset':String(1_800_000_000+90)},{message:'API rate limit exceeded for user'}),ok({})]);
 ghApiJson('p',b.options);assert.deepEqual(b.sleeps,[91000]);
});
test('5xx and network failures back off exponentially',()=>{
 const net=Object.assign(new Error('spawnSync gh ETIMEDOUT'),{code:'ETIMEDOUT',stdout:'',stderr:''});
 const h=harness([failure(502),failure(503),net,failure(500),ok({done:true})]);
 assert.deepEqual(ghApiJson('p',h.options),{done:true});assert.deepEqual(h.sleeps,[5000,10000,20000,40000]);
});
test('persistent rate limiting fails after the bounded budget, as before but later',()=>{
 const replies=Array.from({length:100},secondary);const h=harness(replies);
 assert.throws(()=>ghApiJson('p',h.options),error=>/rate limit .* persisted for \d+ attempt\(s\)/.test(error.message)&&/secondary rate limit/.test(String(error.cause?.stderr)));
 const total=h.sleeps.reduce((a,b)=>a+b,0);
 assert(total<=GH_RETRY_BUDGET_MS&&total>=GH_RETRY_BUDGET_MS-5*60*1000,'bounded total wait: '+total);
 assert(h.calls.length<20,'bounded attempts: '+h.calls.length);
});
test('a reset beyond the budget fails at once instead of sleeping past it',()=>{
 const h=harness([failure(403,{'X-Ratelimit-Remaining':'0','X-Ratelimit-Reset':String(1_800_000_000+3600)},{message:'API rate limit exceeded'})]);
 assert.throws(()=>ghApiJson('p',{...h.options,budgetMs:60000}),/persisted for 1 attempt/);assert.deepEqual(h.sleeps,[]);
});
test('non-transient answers fail immediately with the original error: nothing that is verified changes',()=>{
 for(const e of [failure(404,{},{message:'Not Found'}),failure(403,{},{message:'Resource not accessible by integration'}),failure(401,{},{message:'Bad credentials'}),failure(422),Object.assign(new Error('spawnSync gh ENOENT'),{code:'ENOENT'})]){
  const h=harness([e,ok({})]);assert.throws(()=>ghApiJson('p',h.options),x=>x===e);assert.equal(h.calls.length,1);assert.deepEqual(h.sleeps,[]);
 }
 const h=harness(['HTTP/2.0 200 OK\n\nnot json']);assert.throws(()=>ghApiJson('p',h.options),SyntaxError);
 assert.equal(classifyGhFailure(failure(404)).transient,false);
});
test('verification and revalidation use the retrying client for every REST call',()=>{
 const source=readFileSync(new URL('./release-ci.mjs',import.meta.url),'utf8');
 assert(source.includes("const api=path=>ghApiJson(`repos/${REPOSITORY}/${path}`);"));
 assert(!/execFileSync\('gh'/.test(source),'no unretried gh call remains in release-ci.mjs');
});
test('gh connection errors without an HTTP answer are transient',()=>{
 for(const stderr of ['error connecting to api.github.com','dial tcp: lookup api.github.com: no such host','read tcp 10.0.0.1:1->1.2.3.4:443: read: connection reset by peer']){
  const e=Object.assign(new Error('Command failed: gh api'),{status:1,stdout:'',stderr});
  assert.equal(classifyGhFailure(e).transient,true,stderr);
  const h=harness([e,ok({x:1})]);assert.deepEqual(ghApiJson('p',h.options),{x:1});assert.deepEqual(h.sleeps,[5000]);
 }
});
test('retry waiting never passes the installation-grant deadline, explicit or process-wide',()=>{
 const start=1_800_000_000_000;
 const a=harness([secondary(),ok({})],{start});
 assert.throws(()=>ghApiJson('p',{...a.options,deadline:start+30000}),/installation grant deadline/);assert.deepEqual(a.sleeps,[]);
 const b=harness([secondary(),secondary(),ok({})],{start});
 assert.throws(()=>ghApiJson('p',{...b.options,deadline:start+90000}),/installation grant deadline/);assert.deepEqual(b.sleeps,[60000]);
 const c=harness([secondary(),ok({done:1})],{start});assert.deepEqual(ghApiJson('p',{...c.options,deadline:start+61000}),{done:1});
 assert.equal(ghRetryDeadline(),null);
 try{setGhRetryDeadline(start+1000);const d=harness([secondary(),ok({})],{start});assert.throws(()=>ghApiJson('p',d.options),/installation grant deadline/);}
 finally{setGhRetryDeadline(null);}
 assert.throws(()=>setGhRetryDeadline(NaN));
 const e=harness([ok({fine:true})],{start});setGhRetryDeadline(start-1);try{assert.deepEqual(ghApiJson('p',e.options),{fine:true});}finally{setGhRetryDeadline(null);}
});
test('both operator routes bound retry waiting by the grant across all pre-launch revalidations',()=>{
 const source=readFileSync(new URL('./operator-release.mjs',import.meta.url),'utf8');
 assert.equal(source.split(' setGhRetryDeadline(grantRetryDeadline(grant));\n try{await transferAndLaunchCiBuild({').length,3);
 assert.equal(source.split(' finally{setGhRetryDeadline(null);}').length,3);
});
