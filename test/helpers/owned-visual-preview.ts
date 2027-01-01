/** A loopback-only disposable preview. Signals require the exact detached leader's kernel start time.
 * Turbopack, like `next dev` and `next build` for this app. On hosted runners (focused runs 45213425683 vs 45213462234,
 * 24 Nov 2026) the webpack dev server took 25-37 s to compile the first route of each pair and peaked at 4.6-6.9 GB heap;
 * Turbopack took 14-20 s per pair with a 0.96 GB peak heap and 4.0 GB peak RSS. Pairs are still recycled to bound memory.
 *
 * One preview per checkout at a time. Next 16 refuses a second `next dev` in the same directory ("Another next dev server
 * is already running"), and two rendered files that shared port 3164 let the loser's readiness probe answer from the
 * winner's server, on another worker's fixture database (focused runs 46582241502 and 46585065737, 1 Dec 2026: "expected
 * 500 to be 200" and "stopped before readiness"). So start() first takes a cross-process lock for this checkout. It then
 * refuses a port that is already bound, and accepts readiness only while its own child is still running. */
import {spawn,type ChildProcess} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {createWriteStream,readFileSync,unlinkSync,writeFileSync,type WriteStream} from 'node:fs';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {finished} from 'node:stream/promises';
import type {Page,Response} from 'playwright';
import {performance} from 'node:perf_hooks';
import {setTimeout as delay} from 'node:timers/promises';

/** How long start() waits for another file's preview in this checkout to finish (each runs for about 1.5 minutes). */
const PREVIEW_LOCK_WAIT_MS=10*60_000;
const lockPath=()=>join(tmpdir(),`aihr-visual-preview-${createHash('sha256').update(process.cwd()).digest('hex').slice(0,16)}.lock`);
const alive=(pid:number)=>{try{process.kill(pid,0);return true;}catch(error){return (error as NodeJS.ErrnoException).code!=='ESRCH';}};
async function portFree(host:string,port:number){
 return new Promise<boolean>(done=>{const probe=createServer();probe.once('error',()=>done(false));probe.listen(port,host,()=>probe.close(()=>done(true)));});
}

export class OwnedVisualPreview{
 private child:ChildProcess|undefined;
 private closed=false;
 private failed=false;
 private startTicks:string|undefined;
 private readonly log:WriteStream;
 private logFailed=false;
 private restartsExcused=0;
 private lockToken:string|undefined;
 /** Takes this checkout's preview lock: an exclusive file naming this process and a token. A lock whose process has
  *  ended is stale and is removed; a live one is waited for. */
 private async acquire(){
  if(this.lockToken)return;
  const path=lockPath(),token=randomUUID(),deadline=performance.now()+PREVIEW_LOCK_WAIT_MS;
  while(true){
   this.signal.throwIfAborted();
   try{writeFileSync(path,JSON.stringify({pid:process.pid,token}),{flag:'wx'});this.lockToken=token;return;}
   catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;}
   let holder:{pid?:number}|undefined;try{holder=JSON.parse(readFileSync(path,'utf8'));}catch{}
   if(holder?.pid&&!alive(holder.pid)){try{unlinkSync(path);}catch{}continue;}
   if(performance.now()>=deadline)throw Error(`Visual preview lock held by process ${holder?.pid??'unknown'} past ${PREVIEW_LOCK_WAIT_MS} ms`);
   await delay(1000);
  }
 }
 private release(){
  const token=this.lockToken;if(!token)return;this.lockToken=undefined;
  try{const holder=JSON.parse(readFileSync(lockPath(),'utf8'));if(holder?.token===token)unlinkSync(lockPath());}catch{}
 }
 constructor(readonly origin:string,private readonly logPath:string,private signal:AbortSignal,private readonly evidenceDir:string){
  const url=new URL(origin);
  if(process.platform!=='linux'||!['localhost','127.0.0.1'].includes(url.hostname)||url.protocol!=='http:')throw Error('Visual preview requires a Linux loopback fixture');
  this.log=createWriteStream(logPath);this.log.once('error',()=>{this.logFailed=true;});
 }
 private identity(child:ChildProcess){
  const pid=child.pid;if(!pid||child!==this.child||this.closed||this.failed||child.exitCode!==null||child.signalCode!==null)return;
  let stat:string;try{stat=readFileSync(`/proc/${pid}/stat`,'utf8');}catch{return;}
  const end=stat.lastIndexOf(') '),fields=stat.slice(end+2).trim().split(/\s+/);
  if(end<0||!stat.startsWith(`${pid} (`)||fields[1]!==String(process.pid)||fields[2]!==String(pid)||fields[3]!==String(pid)||!/^\d+$/.test(fields[19]??''))return;
  return fields[19];
 }
 private group(pid:number,signal:0|'SIGTERM'|'SIGKILL'){
  try{process.kill(-pid,signal);return true;}catch(error){if((error as NodeJS.ErrnoException).code==='ESRCH')return false;throw error;}
 }
 /** Starts this file's server and waits until it answers. A server that ends by itself before it has answered anything is started
  * once more: no page was opened yet, so nothing is measured twice. Gate 52423422852 lost one that way and kept no log; the same
  * files passed again on the same SHA (focused 52468392146). How the first one ended is printed; a second end fails with it. */
 async start(){
  try{await this.startOnce();}
  catch(error){
   if(!(error instanceof Error)||!error.message.startsWith('Visual preview stopped before readiness')||!this.closed)throw error;
   console.warn(`${error.message}\nStarting it once more.`);
   const pid=this.child?.pid;if(pid&&this.group(pid,0))throw error;
   await this.startOnce();
  }
 }
 private stopped(){
  let tail='';try{tail=readFileSync(this.logPath,'utf8').slice(-4000);}catch{}
  return Error(`Visual preview stopped before readiness (code ${this.child?.exitCode}, signal ${this.child?.signalCode}). Its log ends:\n${tail}`);
 }
 private async startOnce(){
  this.signal.throwIfAborted();
  if(this.child&&!this.closed)throw Error('Previous visual preview is still running');
  this.closed=false;this.failed=false;this.startTicks=undefined;
  const url=new URL(this.origin);
  await this.acquire();
  if(!await portFree(url.hostname,Number(url.port)))throw Error(`Visual preview port ${url.port} is already in use; another server would answer this file's requests`);
  this.child=spawn(process.execPath,['node_modules/next/dist/bin/next','dev','--hostname',url.hostname,'--port',url.port],{
   detached:true,cwd:process.cwd(),env:{...process.env,NODE_ENV:'development',NEXT_TELEMETRY_DISABLED:'1',AUTH_PROVIDER:'workos',ALLOW_DEMO_SESSION:'true',DEV_USER_ID:'',DATABASE_URL:process.env.TEST_DATABASE_URL!,MIGRATION_DATABASE_URL:process.env.TEST_MIGRATION_DATABASE_URL!,NODE_OPTIONS:`--max-old-space-size=12288 --require ${resolve('test/helpers/heap-peak-preload.cjs')}`,AIHR_HEAP_PEAK_DIR:resolve(this.evidenceDir,'operational-preview-heap')},stdio:['ignore','pipe','pipe']});
  const child=this.child;
  child.once('spawn',()=>{this.startTicks=this.identity(child);});child.once('close',()=>{this.closed=true;});child.once('error',()=>{this.failed=true;});
  child.stdout?.pipe(this.log,{end:false});child.stderr?.pipe(this.log,{end:false});
  const deadline=performance.now()+120000;
  while(performance.now()<deadline){
   this.signal.throwIfAborted();if(this.failed||this.closed)throw this.stopped();
   // One patient request, inside the same overall deadline. The first request compiles the page; cut off every 2 s, a runner
   // that needs longer than that for one answer is asked again and again and never counts as ready.
   try{const response=await fetch(this.origin+'/login',{signal:AbortSignal.timeout(Math.max(1000,Math.min(30000,deadline-performance.now())))});
    // Ready only while this file's own server is still running: a 200 from any other server is not readiness.
    if(response.ok){if(this.failed||this.closed||child.exitCode!==null||child.signalCode!==null)throw this.stopped();return;}}
   catch(error){if(error instanceof Error&&error.message.startsWith('Visual preview stopped before readiness'))throw error;}
   await delay(500);
  }
  // Gate 53108976017 kept no other copy of the log, so why that server gave no answer is not known.
  let tail='';try{tail=readFileSync(this.logPath,'utf8').slice(-4000);}catch{}
  throw Error(`Visual preview readiness deadline exceeded. Its log ends:\n${tail}`);
 }
 /** Opens a page of this preview. `next dev` replaces its own server when its heap fills (the process start() spawned stays),
  * and refuses connections for a moment. A page asked for just as it goes can be cut off instead (ERR_CONNECTION_RESET).
  * Why gate 52258173249 was cut off is not known: no copy of its log was kept. Only such a refusal is tried again, inside the one timeout and only while that process runs; a cut-off
  * page only when the log announces a restart that has not excused one before, so any other cut-off still fails. Any failure says how the process stands and how its log ends: a gate keeps no other copy of it. */
 async goto(page:Page,path:string,options:{waitUntil?:'domcontentloaded'|'load';timeout?:number}={}):Promise<Response|null>{
  const deadline=performance.now()+(options.timeout??180000);
  while(true){
   this.signal.throwIfAborted();
   try{return await page.goto(this.origin+path,{...options,timeout:Math.max(1000,deadline-performance.now())});}
   catch(error){
    const child=this.child,running=!!child&&!this.closed&&!this.failed&&child.exitCode===null&&child.signalCode===null;
    if(running&&/ERR_CONNECTION_REFUSED/.test(String(error))&&performance.now()+750<deadline){await delay(750);continue;}
    if(running&&/ERR_CONNECTION_RESET/.test(String(error))&&performance.now()+3000<deadline&&await this.restartAnnounced())continue;
    let tail='';try{tail=readFileSync(this.logPath,'utf8').slice(-4000);}catch{}
    throw new Error(`${path} did not open. The preview process ${running?'is running':`has ended (code ${child?.exitCode}, signal ${child?.signalCode})`}. Its log ends:\n${tail}`,{cause:error});
   }
  }
 }
 /** One announced restart answers for one cut-off page. The announcement can reach the log a moment after the cut-off. */
 private async restartAnnounced(){
  for(let look=0;look<4;look++){
   let log='';try{log=readFileSync(this.logPath,'utf8');}catch{}
   if(log.split('Server is approaching the used memory threshold, restarting').length-1>this.restartsExcused){this.restartsExcused++;return true;}
   await delay(500);
  }
  return false;
 }
 async stop(){
  const child=this.child;if(!child){this.release();return;}
  const pid=child.pid;if(!pid&&!this.failed)throw Error('Visual preview process identity unavailable');
  const deadline=performance.now()+20000;
  const signalOwned=(signal:'SIGTERM'|'SIGKILL')=>{if(!pid||!this.startTicks||this.identity(child)!==this.startTicks)return false;return this.group(pid,signal);};
  let present=pid?this.group(pid,0):false;
  const term=present&&signalOwned('SIGTERM'),termEnd=performance.now()+5000;
  let escalated=false;
  while(present||!this.closed){
   if(performance.now()>=deadline)throw Error('Visual preview owned cleanup deadline exceeded');
   await delay(100);present=pid?this.group(pid,0):false;
   if(present&&term&&!escalated&&performance.now()>=termEnd){escalated=true;signalOwned('SIGKILL');}
  }
  // Released only once this file's server has gone. A server that outlived cleanup keeps the checkout busy anyway.
  this.release();
 }
 async close(){
  await this.stop();const drained=finished(this.log,{cleanup:true});this.log.end();await drained;
  if(this.logFailed)throw Error('Visual preview log write failed');
 }
}
