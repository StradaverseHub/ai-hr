/** TEMPORARY DIAGNOSTIC (never merged): phase timing plus server, host and Node sampling for one test case. */
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {monitorEventLoopDelay,performance} from 'node:perf_hooks';
import postgres from 'postgres';

const TAG='[contract-stall-probe]';
const log=(kind:string,o:unknown)=>console.log(`${TAG} ${kind} ${JSON.stringify(o)}`);
const readText=(path:string)=>{try{return readFileSync(path,'utf8');}catch{return '';}};
const psiTotals=(name:string)=>{const out:Record<string,number>={};for(const line of readText(`/proc/pressure/${name}`).split('\n')){const [kind]=line.split(' ');const total=/total=(\d+)/.exec(line);if(kind&&total)out[kind]=Number(total[1]);}return out;};
let cgroupDir:string|null|undefined;
function containerCgroup(){
 if(cgroupDir!==undefined)return cgroupDir;
 const id=spawnSync('docker',['ps','--no-trunc','-q','--filter','name=aihr-ci-'],{encoding:'utf8'}).stdout.trim().split('\n')[0];
 cgroupDir=id?`/sys/fs/cgroup/system.slice/docker-${id}.scope`:null;
 return cgroupDir;
}
function cgroupSample(){
 const dir=containerCgroup();if(!dir)return null;
 const events=Object.fromEntries(readText(`${dir}/memory.events`).trim().split('\n').filter(Boolean).map(l=>{const [k,v]=l.split(' ');return [k,Number(v)];}));
 const pressure:Record<string,number>={};for(const line of readText(`${dir}/memory.pressure`).split('\n')){const [kind]=line.split(' ');const total=/total=(\d+)/.exec(line);if(kind&&total)pressure[kind]=Number(total[1]);}
 const cpu=Object.fromEntries(readText(`${dir}/cpu.stat`).trim().split('\n').filter(Boolean).map(l=>{const [k,v]=l.split(' ');return [k,Number(v)];}));
 return {current:Number(readText(`${dir}/memory.current`).trim()),maxEvents:events.max??0,memSome:pressure.some??0,memFull:pressure.full??0,cpuUsage:cpu.usage_usec??0,throttled:cpu.throttled_usec??0};
}

export async function startProbe(label:string){
 const monitor=postgres(process.env.TEST_MIGRATION_DATABASE_URL!,{max:1,onnotice:()=>{}});
 const [{db}]=await monitor<{db:string}[]>`select current_database() as db`;
 let trackAll=false;try{await monitor.unsafe(`alter system set track_functions='all'`);await monitor`select pg_reload_conf()`;trackAll=true;}catch(error){log('track-functions-refused',{error:String(error).slice(0,160)});}
 let phase='start';
 const phases:{name:string;ms:number;loopMaxMs:number;psi:Record<string,number>;cg:Record<string,number>|null}[]=[];
 const counts=new Map<string,number>();const raw:{t:number;phase:string;rows:unknown[];procs:string[]}[]=[];
 const loop=monitorEventLoopDelay({resolution:10});loop.enable();
 let running=true;
 const sampler=(async()=>{
  while(running){
   const t=Math.round(performance.now());
   try{
    const rows=await monitor<{self:boolean;bt:string;wt:string;we:string;q:string;port:number|null;blockers:number[];age:number|null}[]>`select datname=current_database() as self,backend_type as bt,coalesce(wait_event_type,'CPU') as wt,coalesce(wait_event,'') as we,
     left(regexp_replace(coalesce(query,''),'\\s+',' ','g'),60) as q,client_port as port,pg_blocking_pids(pid) as blockers,round(extract(epoch from clock_timestamp()-query_start)*1000)::int as age
     from pg_stat_activity where pid<>pg_backend_pid() and ((backend_type='client backend' and state<>'idle') or backend_type like 'autovacuum worker%' or (backend_type='checkpointer' and coalesce(wait_event,'')<>'CheckpointerMain'))`;
    const ports=rows.filter(r=>r.self&&r.port).map(r=>`(${r.port})`);
    const procs=ports.length?spawnSync('ps',['-eo','stat=,pcpu=,wchan:28=,args='],{encoding:'utf8'}).stdout.split('\n').filter(l=>ports.some(p=>l.includes(p))).map(l=>l.trim().replace(/\s+/g,' ').slice(0,140)):[];
    for(const r of rows){
     const key=`${phase}|${r.self?'self':'other'}|${r.bt}|${r.wt}:${r.we}|${r.bt==='client backend'?r.q.slice(0,40):r.q.slice(0,60)}${r.blockers?.length?'|BLOCKED':''}`;
     counts.set(key,(counts.get(key)??0)+1);
    }
    for(const p of procs){const [stat,,wchan]=p.split(' ');const key=`${phase}|proc|${stat}|${wchan}`;counts.set(key,(counts.get(key)??0)+1);}
    if(raw.length<400)raw.push({t,phase,rows:rows.filter(r=>r.self||r.blockers?.length),procs});
   }catch(error){counts.set(`${phase}|sampler-error|${String(error).slice(0,60)}`,(counts.get(`${phase}|sampler-error`)??0)+1);}
   await new Promise(r=>setTimeout(r,250));
  }
 })();
 const snapshot=()=>({cpu:psiTotals('cpu'),memory:psiTotals('memory'),io:psiTotals('io'),cg:cgroupSample()});
 const delta=(a:ReturnType<typeof snapshot>,b:ReturnType<typeof snapshot>)=>({
  psi:{cpuSome:Math.round(((b.cpu.some??0)-(a.cpu.some??0))/1000),memSome:Math.round(((b.memory.some??0)-(a.memory.some??0))/1000),memFull:Math.round(((b.memory.full??0)-(a.memory.full??0))/1000),ioSome:Math.round(((b.io.some??0)-(a.io.some??0))/1000),ioFull:Math.round(((b.io.full??0)-(a.io.full??0))/1000)},
  cg:a.cg&&b.cg?{memNow:Math.round(b.cg.current/1048576),maxEvents:b.cg.maxEvents-a.cg.maxEvents,memSomeMs:Math.round((b.cg.memSome-a.cg.memSome)/1000),memFullMs:Math.round((b.cg.memFull-a.cg.memFull)/1000),cpuMs:Math.round((b.cg.cpuUsage-a.cg.cpuUsage)/1000)}:null,
 });
 const started=performance.now();
 return {
  db,
  async step<T>(name:string,fn:()=>Promise<T>):Promise<T>{
   phase=name;loop.reset();const before=snapshot();const s=performance.now();
   try{return await fn();}finally{const ms=Math.round(performance.now()-s);const d=delta(before,snapshot());phases.push({name,ms,loopMaxMs:Math.round(loop.max/1e6),...d});}
  },
  async finish(extra:Record<string,unknown>={}){
   running=false;await sampler;loop.disable();
   const total=Math.round(performance.now()-started);
   const slow=phases.filter(p=>p.ms>3000).map(p=>p.name);
   if(trackAll){try{await monitor.unsafe(`alter system reset track_functions`);await monitor`select pg_reload_conf()`;}catch{/* diagnostic only */}}
   log('case',{label,db,total,trackAll,phases});
   log('samples',{label,counts:Object.fromEntries([...counts].sort((a,b)=>b[1]-a[1]).slice(0,80))});
   if(slow.length)log('slow-raw',{label,slow,raw:raw.filter(r=>slow.includes(r.phase)).slice(0,120)});
   for(const [key,value] of Object.entries(extra))log(key,{label,value});
   await monitor.end({timeout:5});
   return {total,phases,slow};
  },
  /** Statistics state of the tables a scale case reads (plan inputs), at one moment. */
  async tableStats(names:string[]){
   const rows=await monitor<{t:string;live:number;mod:number;analyzed:string|null;autoanalyzed:string|null;reltuples:number;relpages:number}[]>`select s.relname as t,s.n_live_tup::int as live,s.n_mod_since_analyze::int as mod,
    to_char(s.last_analyze,'HH24:MI:SS.MS') as analyzed,to_char(s.last_autoanalyze,'HH24:MI:SS.MS') as autoanalyzed,c.reltuples::float8 as reltuples,c.relpages::int as relpages
    from pg_stat_user_tables s join pg_class c on c.oid=s.relid where s.schemaname='public' and s.relname=any(${names}) order by 1`;
   return {at:new Date().toISOString().slice(11,23),rows:rows.map(r=>`${r.t} live=${r.live} mod=${r.mod} reltuples=${r.reltuples} pages=${r.relpages} an=${r.analyzed??'-'} auto=${r.autoanalyzed??'-'}`)};
  },
  /** One statement as a tenant user, timed, with the functions it called (track_functions in this transaction). */
  async profileSql(tenantId:string,userId:string,statement:string){
   return monitor.begin(async tx=>{
    await tx`select set_config('app.tenant_id',${tenantId},true),set_config('app.user_id',${userId},true),set_config('jit','off',true),set_config('track_functions','all',true),set_config('search_path','pg_catalog,public,pg_temp',true)`;
    const s=performance.now();await tx.unsafe(statement);const ms=Math.round(performance.now()-s);
    const fns=await tx`select funcname as f,calls as n,round(total_time::numeric) as total,round(self_time::numeric) as self from pg_stat_xact_user_functions order by self_time desc limit 15`;
    return {ms,fns:fns.map(r=>`${r.f} n=${r.n} total=${r.total} self=${r.self}`)};
   });
  },
  /** pg_stat_user_functions of this database (track_functions=all is set server-wide at probe start). */
  async funcTotals(){
   const rows=await monitor<{f:string;n:number;total:number;self:number}[]>`select schemaname||'.'||funcname as f,calls::int as n,total_time::float8 as total,self_time::float8 as self from pg_stat_user_functions`;
   return new Map(rows.map(r=>[r.f,r]));
  },
  funcDelta(a:Map<string,{n:number;total:number;self:number}>,b:Map<string,{f:string;n:number;total:number;self:number}>,top=25){
   return [...b.values()].map(r=>{const o=a.get(r.f);return {f:r.f,n:r.n-(o?.n??0),total:Math.round(r.total-(o?.total??0)),self:Math.round(r.self-(o?.self??0))};}).filter(r=>r.n>0).sort((x,y)=>y.self-x.self).slice(0,top).map(r=>`${r.f} n=${r.n} total=${r.total} self=${r.self}`);
  },
  /** Per-function calls and times of contract_shared_page as this user (superuser emulation, same body). */
  async profile(tenantId:string,userId:string,limit:number,offset:number){
   const [{src}]=await monitor<{src:string}[]>`select prosrc as src from pg_proc where oid='app.contract_shared_page(text,integer,integer)'::regprocedure`;
   const body=src.replace(/\bp_search\b/g,"''::text").replace(/\bp_limit\b/g,String(limit)).replace(/\bp_offset\b/g,String(offset));
   return monitor.begin(async tx=>{
    await tx`select set_config('app.tenant_id',${tenantId},true),set_config('app.user_id',${userId},true),set_config('jit','off',true),set_config('track_functions','all',true),set_config('search_path','pg_catalog,public,pg_temp',true)`;
    const s=performance.now();const plan=await tx.unsafe(`explain (analyze,buffers,format text) ${body}`);const ms=Math.round(performance.now()-s);
    const fns=await tx`select funcname as f,calls as n,round(total_time::numeric) as total,round(self_time::numeric) as self from pg_stat_xact_user_functions order by self_time desc limit 20`;
    return {ms,plan:plan.map(r=>r['QUERY PLAN'] as string),fns:fns.map(r=>`${r.f} n=${r.n} total=${r.total} self=${r.self}`)};
   });
  },
 };
}
