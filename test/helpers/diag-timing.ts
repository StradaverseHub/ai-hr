/** TEMPORARY DIAGNOSTIC ONLY (gate-timeout-reliability). Removed before the final commit. */
import {owner} from '../harness';
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
export type DiagLog={label:string;ms:number;samples:unknown[]}[];
export async function diagInit(minMs=400){
  const [{db}]=await owner.client.unsafe<{db:string}[]>(`select current_database() as db`);
  await owner.client.unsafe(`alter system set track_functions='all'`);
  await owner.client.unsafe(`alter database "${db}" set session_preload_libraries='auto_explain'`);
  await owner.client.unsafe(`alter database "${db}" set auto_explain.log_min_duration='${minMs}ms'`);
  await owner.client.unsafe(`alter database "${db}" set auto_explain.log_analyze=on`);
  await owner.client.unsafe(`alter database "${db}" set auto_explain.log_buffers=on`);
  await owner.client.unsafe(`alter database "${db}" set auto_explain.log_nested_statements=on`);
  await owner.client.unsafe(`select pg_reload_conf()`);
  // Fresh application connections pick the per-database settings up.
  await owner.client.unsafe(`select pg_terminate_backend(pid) from pg_stat_activity where datname=current_database() and pid<>pg_backend_pid() and usename='ai_hr_app'`);
  return db;
}
export async function diagDone(db:string){
  for(const p of ['session_preload_libraries','auto_explain.log_min_duration','auto_explain.log_analyze','auto_explain.log_buffers','auto_explain.log_nested_statements'])
    await owner.client.unsafe(`alter database "${db}" reset ${p}`);
}
export async function diagResetFunctions(){await owner.client.unsafe(`select pg_stat_reset()`);}
export async function diagFunctions(label:string){
  await sleep(1500);
  const rows=await owner.client.unsafe(`select funcname, calls, round(total_time::numeric,1) as total, round(self_time::numeric,1) as self from pg_stat_user_functions order by total_time desc limit 30`);
  console.log('DIAG-FUNCTIONS '+label+' '+JSON.stringify(rows));
}
export async function diagStep<T>(log:DiagLog,label:string,fn:()=>Promise<T>):Promise<T>{
  const t0=performance.now(),samples:unknown[]=[];let done=false;
  const sampler=(async()=>{await sleep(800);while(!done){try{const rows=await owner.client.unsafe(`select datname=current_database() as mine, pid, backend_type, state, wait_event_type, wait_event, round(extract(epoch from clock_timestamp()-query_start)::numeric,2) as age, pg_blocking_pids(pid) as blockers, left(regexp_replace(query,'\\s+',' ','g'),240) as q from pg_stat_activity where pid<>pg_backend_pid() and state is distinct from 'idle' and backend_type in ('client backend','autovacuum worker')`);samples.push({t:Math.round(performance.now()-t0),rows});}catch(e){samples.push({err:String(e)});}await sleep(1000);}})();
  try{return await fn();}finally{done=true;await sampler.catch(()=>undefined);const ms=Math.round(performance.now()-t0);log.push({label,ms,samples:samples.slice(0,40)});console.log('DIAG-STEP '+JSON.stringify({label,ms,samples:samples.slice(0,40)}));}
}
