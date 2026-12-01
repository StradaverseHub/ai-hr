/** Compile-to-typecheck memory handoff for an owned `next build`. Scheduling only: never an acceptance, release
 * or capacity authority, and it changes no compiler input, flag, check or output.
 *
 * Measured on hosted 16 GB runners (no swap; build-only run 45865756865, candidate 3539e91e): after Turbopack
 * prints "Compiled successfully", the `next build` process keeps ~9.6–10.4 GiB resident for ~10 s while its
 * unawaited project shutdown frees the compiler graph, and Next spawns the TypeScript CLI immediately. `tsc` ramps
 * at ~250 MB/s, so the two overlap: MemFree reached 0.16 GiB and sampled MemAvailable bottomed at the moment
 * `next` dropped to 0.29 GiB. That overlap, not the long type-check phase, sets the minimum the reviewed floor
 * guards, and its length varies with teardown time.
 *
 * The handoff pauses (SIGSTOP) only a `tsc` whose parent is a `next` process inside the owned build tree, only
 * while that parent is still above RELEASE_KIB, and resumes it (SIGCONT) once the parent has released its memory,
 * the parent is gone, or MAX_HOLD_MS elapses. Every identity is re-proven (pid + starttime) before a signal, and
 * `release()` always resumes a held process. The GNU time RSS budget and the MemAvailable floor are unchanged.
 *
 * Measured with the handoff (build-only runs 45867939773, 45867944324, 45867948202, same candidate): tsc held
 * 10.0–13.3 s at <=22 MB, next released to 0.28–0.64 GiB, min sampled MemAvailable 3.46/3.71/3.49 GiB (at compile end,
 * next alone) versus 1.35–1.49 GiB on the failed gates and 2.01 GiB on the unchanged baseline 45865756865.
 *
 * ADR-0184 (1 Dec 2026): a delegated build runs no `tsc`, so the same overlap moved to Next's page-data worker (a
 * jest-worker `processChild.js` child of `next`, ~2.5–3.0 GiB), which starts within 0.5 s of compile end. Canonical
 * builds of the combined Rewards candidate c2a212c3 then reached 0.89/1.10 GiB available (46496645351, 46491007804).
 * The handoff therefore also holds that worker, for at most WORKER_MAX_HOLD_MS (well under Next's 60 s static worker
 * timeout), with the same identity re-proof and release rules. A worker first seen while `next` is still small (an
 * early helper) is ignored, not taken as "not needed", so the page-data worker is still held. One hold per build.
 *
 * ADR-0184 decision 4, amended 1 Dec 2026 (owner: "Worker threads" / "Threads flag"): delegated CI builds run page data
 * as one worker THREAD inside `next` (experimental.cpus: 1, workerThreads: true), so there is no `tsc` and no
 * page-data worker process to hold. The handoff then stays a watching no-op and ends `not_observed` with the recorded
 * reason NOT_OBSERVED_REASON; it never fails the build, and the floor and RSS budget still decide. */
import assert from 'node:assert/strict';
import {readdirSync,readFileSync,openSync,readSync,closeSync} from 'node:fs';
import {parseProcessStat,parseProcessMemory,buildProcessKind} from './build-process-memory.mjs';

export const HANDOFF_RELEASE_KIB=2*1024**2;
export const HANDOFF_MAX_HOLD_MS=90000;
export const HANDOFF_POLL_MS=250;
export const HANDOFF_WORKER_MAX_HOLD_MS=30000;
/** Nothing to hold: no `tsc` and no page-data worker process (a delegated build runs page data in a worker thread). */
export const NOT_OBSERVED_REASON='no_typecheck_or_page_data_worker_process';
const NEXT_WORKER=/\/next\/dist\/compiled\/jest-worker\/processChild\.js$/;
// Next 16 replaces its argv with the fixed title `next-build (vX)` shortly after start.
export function handoffProcessKind(cmdline){
 assert(Buffer.isBuffer(cmdline)&&cmdline.length<=4096);
 if(/^next-build \(v\d/.test(cmdline.toString('utf8')))return 'next';
 const args=cmdline.toString('utf8').split('\0'),base=args[0]?.split('/').at(-1);
 if(['node','nodejs'].includes(base)&&args.slice(1).some(a=>NEXT_WORKER.test(a)))return 'next-worker';
 return buildProcessKind(cmdline);
}
const systemIo={
 pids:()=>readdirSync('/proc').filter(x=>/^[1-9]\d*$/.test(x)).map(Number),
 stat:pid=>readFileSync('/proc/'+pid+'/stat','utf8'),
 status:pid=>readFileSync('/proc/'+pid+'/status','utf8'),
 cmdline:pid=>{const fd=openSync('/proc/'+pid+'/cmdline','r');try{const b=Buffer.alloc(4097),n=readSync(fd,b,0,b.length,0);assert(n<=4096);return b.subarray(0,n);}finally{closeSync(fd);}},
 kill:(pid,signal)=>process.kill(pid,signal),
};
/** Injected IO and clock permit pure fixtures without launching or signalling any process. */
export function createTypecheckHandoff(rootPid,{io=systemIo,now=Date.now,releaseKiB=HANDOFF_RELEASE_KIB,maxHoldMs=HANDOFF_MAX_HOLD_MS,workerMaxHoldMs=HANDOFF_WORKER_MAX_HOLD_MS}={}){
 assert(Number.isSafeInteger(rootPid)&&rootPid>1);
 const issues={},kinds=new Map(),identity=p=>p.pid+':'+p.starttime;
 const issue=key=>{issues[key]=(issues[key]??0)+1;};
 const report={kind:'NEXT_TYPECHECK_MEMORY_HANDOFF_NOT_ACCEPTANCE',releaseAuthorized:false,releaseKiB,maxHoldMs,workerMaxHoldMs,state:'watching',polls:0,ignoredWorkers:0,issues};
 const ignored=new Set();
 let held=null;
 const stat=pid=>{const p=parseProcessStat(io.stat(pid));assert(p.pid===pid);return p;};
 const rss=pid=>parseProcessMemory(io.status(pid)).rssKiB;
 const same=(pid,key)=>{try{return identity(stat(pid))===key;}catch{return false;}};
 function tree(){
  const all=new Map();
  for(const pid of io.pids().slice(0,4096)){try{const p=stat(pid);if(!['Z','X'].includes(p.state))all.set(pid,p);}catch{}}
  const root=all.get(rootPid);if(!root)return [];
  const children=new Map();for(const p of all.values()){const list=children.get(p.parentPid)??[];list.push(p);children.set(p.parentPid,list);}
  const owned=[root];for(let i=0;i<owned.length;i++)owned.push(...(children.get(owned[i].pid)??[]));
  return owned;
 }
 const kindOf=p=>{const key=identity(p);if(!kinds.has(key)){try{const cmd=io.cmdline(p.pid);kinds.set(key,same(p.pid,key)?handoffProcessKind(cmd):'other');}catch{issue('classification_gap');return 'other';}}return kinds.get(key);};
 function resume(reason){
  if(!held)return;
  const at=now();
  if(same(held.child.pid,held.childKey))try{io.kill(held.child.pid,'SIGCONT');}catch{issue('resume_signal_gap');}
  else issue('held_process_gone');
  let parentRssKiB=null;try{if(same(held.next.pid,held.nextKey))parentRssKiB=rss(held.next.pid);}catch{}
  Object.assign(report,{state:'released',releaseReason:reason,holdMs:at-held.at,parentRssAtReleaseKiB:parentRssKiB});held=null;
 }
 function poll(){
  report.polls++;
  if(report.state==='released'||report.state==='not_needed')return;
  try{
   if(held){
    let parentRss=null;try{if(same(held.next.pid,held.nextKey))parentRss=rss(held.next.pid);}catch{}
    if(!same(held.child.pid,held.childKey))return resume(held.kind==='tsc'?'typecheck_exited':'worker_exited');
    if(parentRss===null)return resume('parent_exited');
    if(parentRss<=releaseKiB)return resume('parent_released');
    if(now()-held.at>=(held.kind==='tsc'?maxHoldMs:workerMaxHoldMs))return resume('max_hold');
    return;
   }
   const owned=tree(),byPid=new Map(owned.map(p=>[p.pid,p]));
   for(const p of owned){
    const kind=kindOf(p);
    if(kind!=='tsc'&&kind!=='next-worker')continue;
    const parent=byPid.get(p.parentPid);if(!parent||kindOf(parent)!=='next')continue;
    const childKey=identity(p),nextKey=identity(parent);
    if(ignored.has(childKey))continue;
    const parentRss=rss(parent.pid);
    if(parentRss<=releaseKiB){
     if(kind==='tsc'){Object.assign(report,{state:'not_needed',parentRssAtSpawnKiB:parentRss});return;}
     // An early worker while next is still small is not the page-data worker that overlaps the compile peak.
     ignored.add(childKey);report.ignoredWorkers=ignored.size;continue;
    }
    // Re-prove both identities immediately before the only pause signal.
    if(!same(p.pid,childKey)||!same(parent.pid,nextKey)){issue('identity_changed');return;}
    const childRss=(()=>{try{return rss(p.pid);}catch{return null;}})();
    const treeRss=owned.reduce((sum,q)=>{try{return sum+rss(q.pid);}catch{return sum;}},0);
    io.kill(p.pid,'SIGSTOP');
    held={child:p,childKey,kind,next:parent,nextKey,at:now()};
    // A wrapper that exits while holding still resumes the paused process.
    if(io===systemIo)process.once('exit',()=>release('wrapper_exit'));
    Object.assign(report,{state:'holding',heldKind:kind,parentRssAtHoldKiB:parentRss,ownedTreeRssAtHoldKiB:treeRss,
     ...(kind==='tsc'?{typecheckRssAtHoldKiB:childRss}:{workerRssAtHoldKiB:childRss})});
    return;
   }
  }catch{issue('poll_gap');}
 }
 /** Always safe to call; resumes a held process. */
 function release(reason='finished'){try{resume(reason);}catch{issue('release_gap');}if(report.state==='watching')Object.assign(report,{state:'not_observed',releaseReason:NOT_OBSERVED_REASON});return report;}
 return {poll,release,report:()=>report};
}
