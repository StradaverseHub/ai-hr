/** THROWAWAY measurement, never to be merged: where the time of an overtime application for 14 dates goes, on behalf of an employee
 * and for oneself, at the fixture of test/overtime-application-lock-budget-9f7e15ef.test.ts. All names are invented. */
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import {sql} from 'drizzle-orm';
import {client,withTenant} from '../db/client';
import {submitOvertimeApplication} from '../packs/attendance/service';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,setModule,type Base} from './harness';
import {seedAttendanceSubmissionBase} from './helpers/attendance-submission-fixture';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {REASON,actor,day,reports,shifts,ticked,worker,type Actor} from './helpers/overtime-application-fixture';
import {template} from './helpers/overtime-claim-fixture';

const FILE={fileName:'fictional.pdf',mimeType:'application/pdf',content:Buffer.concat([Buffer.from('%PDF-1.4 '),Buffer.alloc(1_000_000,1)])};
let b:Base,f:ScaleFixture,shiftId:string,hr:Actor,hrBase:Actor,manager:Actor,db:string,serial=0;
beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedAttendanceSubmissionBase();await setModule(b.tenantId,'attendance','active');
 f=await buildScaleFixture(b,{employments:1000,events:200});
 shiftId=(await shifts(b)).day.id;
 hr=await actor(b,'Fictional lock HR',{role:'hr_admin'});
 hrBase=await actor(b,'Fictional lock HR of one company',{role:'hr_admin',roleCompanyId:b.companyId});
 manager=await actor(b,'Fictional lock manager',{role:'manager'});
 for(let i=0;i<99;i++)await template(adminCtx(b),{entitlement:'none',criteria:{departmentIds:[b.deptA],employmentTypes:['full_time']},shiftIds:[shiftId],salaryFrom:'1000'});
 await template(adminCtx(b),{entitlement:'leave'});
 db=(await owner.client<{db:string}[]>`select current_database() as db`)[0].db;
},300_000);
afterAll(closeAll);

const person=()=>worker(b,`Fictional lock employee ${++serial}`,shiftId);
type Case='own'|'ownHr'|'behalf'|'behalfOneCompany'|'behalfMulti'|'behalfManager';
const CASES:Case[]=['own','behalf','ownHr'];
type Sent={ms:number;wallStatements:number;from:number};
let onLock:(()=>void)|null=null;
async function submit(kind:Case,dates=14):Promise<Sent>{
 const who=kind==='ownHr'?await worker(b,`Fictional lock HR employee ${++serial}`,shiftId,{role:'hr_admin'}):await person();
 if(kind==='behalfManager')await reports(b,who,manager);
 const ctx=kind==='behalf'?hr.ctx:kind==='behalfOneCompany'?hrBase.ctx:kind==='behalfMulti'?{...f.personas.multi,entitlements:adminCtx(b).entitlements}:kind==='behalfManager'?manager.ctx:who.ctx;
 const onBehalf=kind.startsWith('behalf'),from=day(20),to=day(19+dates);
 const sent=await ticked(ctx,who.employmentId,from,to,Array.from({length:dates},(_,i)=>day(20+i)),undefined,onBehalf);
 const options=(client as unknown as {options:{debug?:unknown}}).options,previous=options.debug;
 let first:number|null=null,statements=0;
 options.debug=(_c:number,_text:string,params:unknown[])=>{
  statements++;
  if(first===null&&(params??[]).some(v=>typeof v==='string'&&v.startsWith('access-configuration:'))){first=performance.now();onLock?.();}
 };
 try{
  const result=await submitOvertimeApplication(ctx,{employmentId:who.employmentId,onBehalf,from,to,dates:sent,reason:REASON,attachment:FILE});
  const ms=performance.now()-first!;
  if(result.state!=='submitted')throw new Error(`Refused: ${JSON.stringify(result.changed)}`);
  return{ms,wallStatements:statements,from:first!};
 }finally{options.debug=previous;}
}
const r1=(n:number)=>Math.round(n*10)/10,r3=(n:number)=>Math.round(n*1000)/1000;
const med=(xs:number[])=>[...xs].sort((x,y)=>x-y)[Math.floor((xs.length-1)/2)];
const out=(tag:string,value:unknown)=>console.info(`OBLH ${tag} ${typeof value==='string'?value:JSON.stringify(value)}`);

/** Gives the application role these settings at login and makes every pooled session new. */
async function withRole(settings:Record<string,string>,run:()=>Promise<void>){
 const fresh=()=>owner.client`select pg_terminate_backend(pid) from pg_stat_activity where datname=current_database() and usename='ai_hr_app' and pid<>pg_backend_pid()`;
 const wake=async()=>{for(let i=0;i<8;i++){try{await withTenant(adminCtx(b),tx=>tx.execute(sql`select 1`));}catch{await new Promise(r=>setTimeout(r,200));}}};
 for(const [k,v] of Object.entries(settings))await owner.client.unsafe(`alter role ai_hr_app in database "${db}" set ${k}='${v}'`);
 await fresh();await new Promise(r=>setTimeout(r,300));await wake();
 try{await run();}finally{await owner.client.unsafe(`alter role ai_hr_app in database "${db}" reset all`);await fresh();await new Promise(r=>setTimeout(r,300));await wake();}
}
type Notice={message:string;detail?:string;where?:string};
async function noticed(run:()=>Promise<void>){
 const got:Notice[]=[],log=console.log;
 const spy=vi.spyOn(console,'log').mockImplementation((...args:unknown[])=>{
  const n=args[0] as Notice|undefined;
  if(n&&typeof n==='object'&&typeof n.message==='string'){got.push(n);return;}
  log(...args);
 });
 onLock=()=>{got.length=0;};
 try{await run();}finally{spy.mockRestore();onLock=null;}
 return got;
}
const norm=(text:string)=>text.replace(/\s+/g,' ').trim();

describe('where the time goes',()=>{
 it('1 the hold, nothing recorded',async()=>{
  for(const kind of CASES){await submit(kind);await submit(kind);}
  const ms:Record<string,number[]>={};let statements:Record<string,number>={};
  for(let round=0;round<9;round++)for(const kind of round%2?[...CASES].reverse():CASES){const s=await submit(kind);(ms[kind]??=[]).push(r1(s.ms));statements[kind]=s.wallStatements;}
  for(const kind of CASES)out('HOLD',{kind,median:med(ms[kind]),max:Math.max(...ms[kind]),statements:statements[kind],all:ms[kind]});
  for(const kind of ['behalfOneCompany','behalfMulti','behalfManager'] as Case[]){
   try{const xs:number[]=[];let n=0;for(let i=0;i<5;i++){const s=await submit(kind);xs.push(r1(s.ms));n=s.wallStatements;}out('HOLD',{kind,median:med(xs),max:Math.max(...xs),statements:n,all:xs});}
   catch(error){out('HOLD_ERROR',{kind,error:String((error as Error).message).slice(0,300)});}
  }
 },600_000);

 it('2 every statement: planning and running, as the server times them',async()=>{
  await withRole({client_min_messages:'log',log_min_duration_statement:'0',log_parameter_max_length:'0'},async()=>{
   for(const kind of CASES){await noticed(async()=>{await submit(kind);await submit(kind);});}
   type Row={n:number;plan:number[];exec:number[]};
   const table=new Map<string,Partial<Record<Case,Row>>>(),walls:Partial<Record<Case,number[]>>={},servers:Partial<Record<Case,number[]>>={};
   const ROUNDS=6;
   for(let round=0;round<ROUNDS;round++)for(const kind of round%2?[...CASES].reverse():CASES){
    let wall=0;const got=await noticed(async()=>{wall=(await submit(kind)).ms;});
    const one=new Map<string,{n:number;plan:number;exec:number}>();let server=0;
    for(const {message} of got){
     const m=/^duration: ([0-9.]+) ms\s+(parse|bind|execute|statement)(?: [^:]*)?: ([\s\S]*)$/.exec(message);if(!m)continue;
     const ms=Number(m[1]),key=norm(m[3]),row=one.get(key)??{n:0,plan:0,exec:0};
     server+=ms;if(m[2]==='parse'||m[2]==='bind')row.plan+=ms;else{row.exec+=ms;row.n++;}
     one.set(key,row);
    }
    (walls[kind]??=[]).push(r1(wall));(servers[kind]??=[]).push(r1(server));
    for(const [key,row] of one){const all=table.get(key)??{};const t=all[kind]??={n:row.n,plan:[],exec:[]};t.n=row.n;t.plan.push(row.plan);t.exec.push(row.exec);table.set(key,all);}
   }
   out('SERVER',{walls,servers});
   const sum=(row?:Row)=>row?{n:row.n,plan:r3(med(row.plan)),exec:r3(med(row.exec))}:{n:0,plan:0,exec:0};
   const rows=[...table].map(([text,v])=>{const own=sum(v.own),behalf=sum(v.behalf),ownHr=sum(v.ownHr);return{diff:r3(behalf.plan+behalf.exec-own.plan-own.exec),own,ownHr,behalf,text};}).sort((x,y)=>y.diff-x.diff);
   const total=(k:'own'|'behalf'|'ownHr')=>({n:rows.reduce((s,r)=>s+r[k].n,0),plan:r1(rows.reduce((s,r)=>s+r[k].plan,0)),exec:r1(rows.reduce((s,r)=>s+r[k].exec,0))});
   out('STMT_TOTAL',{own:total('own'),ownHr:total('ownHr'),behalf:total('behalf')});
   for(const r of rows)if(Math.abs(r.diff)>=0.3||r.behalf.plan+r.behalf.exec>=3)out('STMT',{...r,text:r.text.slice(0,420)});
  });
 },600_000);

 it('3 every function: calls and time',async()=>{
  await withRole({track_functions:'all'},async()=>{
   for(const kind of CASES){await submit(kind);await submit(kind);}
   type F={name:string;calls:number;total:number;self:number};
   const snap=async()=>{await new Promise(r=>setTimeout(r,1600));await owner.client`select pg_stat_clear_snapshot()`;
    return new Map((await owner.client<F[]>`select funcid::regprocedure::text as name,calls::int as calls,total_time::float8 as total,self_time::float8 as self from pg_stat_user_functions`).map(r=>[r.name,r]));};
   const sums=new Map<string,Partial<Record<Case,{calls:number;total:number;self:number}>>>(),ROUNDS=3;
   for(let round=0;round<ROUNDS;round++)for(const kind of CASES){
    // The preview before the submission asks the same functions, so it is taken out by measuring it alone.
    const who=kind==='ownHr'?await worker(b,`Fictional lock HR employee ${++serial}`,shiftId,{role:'hr_admin'}):await person();
    const ctx=kind==='behalf'?hr.ctx:who.ctx,onBehalf=kind==='behalf',from=day(20),to=day(33);
    const sent=await ticked(ctx,who.employmentId,from,to,Array.from({length:14},(_,i)=>day(20+i)),undefined,onBehalf);
    const before=await snap();
    await submitOvertimeApplication(ctx,{employmentId:who.employmentId,onBehalf,from,to,dates:sent,reason:REASON,attachment:FILE});
    const after=await snap();
    for(const [name,a] of after){const p=before.get(name),calls=a.calls-(p?.calls??0);if(!calls)continue;
     const all=sums.get(name)??{},row=all[kind]??={calls:0,total:0,self:0};row.calls+=calls/ROUNDS;row.total+=(a.total-(p?.total??0))/ROUNDS;row.self+=(a.self-(p?.self??0))/ROUNDS;sums.set(name,all);}
   }
   const z={calls:0,total:0,self:0},round=(x=z)=>({calls:r1(x.calls),total:r1(x.total),self:r1(x.self)});
   const rows=[...sums].map(([name,v])=>({name,own:round(v.own),ownHr:round(v.ownHr),behalf:round(v.behalf),diff:r1((v.behalf?.self??0)-(v.own?.self??0))})).sort((x,y)=>y.diff-x.diff);
   out('FN_TOTAL',{ownSelf:r1(rows.reduce((s,r)=>s+r.own.self,0)),ownHrSelf:r1(rows.reduce((s,r)=>s+r.ownHr.self,0)),behalfSelf:r1(rows.reduce((s,r)=>s+r.behalf.self,0))});
   for(const r of rows)out('FN',r);
   const names=rows.slice(0,45).map(r=>r.name);
   for(const name of names){const [d]=await owner.client<{def:string}[]>`select pg_get_functiondef(${name}::regprocedure) as def`;out('DEF',`${name}\n${d.def}`);}
  });
 },600_000);

 it('4 the plans, statements inside functions and triggers included',async()=>{
  await withRole({session_preload_libraries:'auto_explain','auto_explain.log_min_duration':'1','auto_explain.log_analyze':'on','auto_explain.log_buffers':'on',
   'auto_explain.log_nested_statements':'on','auto_explain.log_level':'notice','auto_explain.log_timing':'on','auto_explain.log_triggers':'on','auto_explain.log_format':'text'},async()=>{
   const [loaded]=await withTenant(adminCtx(b),tx=>tx.execute<{v:string|null}>(sql`select current_setting('auto_explain.log_min_duration',true) as v`));
   out('AUTO_EXPLAIN',loaded);
   for(const kind of CASES){await noticed(async()=>{await submit(kind);await submit(kind);});}
   for(const kind of ['own','behalf'] as Case[]){
    const got=await noticed(async()=>{await submit(kind);});
    const plans=new Map<string,{n:number;sum:number;max:number;nested:number;text:string;where:string}>();
    for(const n of got){
     const m=/^duration: ([0-9.]+) ms\s+plan:\s*([\s\S]*)$/.exec(n.message);if(!m)continue;
     const ms=Number(m[1]),body=m[2],cut=body.search(/\n[^\n]*\(cost=/),key=norm(body.slice(0,cut<0?300:cut)),where=norm(n.where??'');
     const row=plans.get(key)??{n:0,sum:0,max:0,nested:0,text:'',where:''};row.n++;row.sum+=ms;if(where)row.nested++;if(ms>row.max){row.max=ms;row.text=body;row.where=where;}plans.set(key,row);
    }
    const rows=[...plans].sort((x,y)=>y[1].sum-x[1].sum);
    for(const [key,row] of rows.slice(0,70))out('PLAN_SUM',{kind,n:row.n,nested:row.nested,sum:r1(row.sum),max:r1(row.max),where:row.where.slice(0,260),text:key.slice(0,260)});
    for(const [,row] of rows.slice(0,kind==='behalf'?34:14))out('PLAN',`${kind} n=${row.n} sum=${r1(row.sum)} max=${r1(row.max)} where=${row.where.slice(0,300)}\n${row.text.slice(0,9000)}\nOBLH PLAN_END`);
   }
  });
 },600_000);

 it('5 the rules and triggers of the tables concerned, as installed',async()=>{
  const tables=['attendance_correction','overtime_application','attendance_workflow_request','attendance_correction_attachment','overtime_claim_decision','domain_event','employment'];
  for(const p of await owner.client<Record<string,unknown>[]>`select tablename,policyname,permissive,roles::text,cmd,qual,with_check from pg_policies where schemaname='public' and tablename=any(${tables}) order by 1,2`)out('POLICY',p);
  for(const t of await owner.client<Record<string,unknown>[]>`select tgrelid::regclass::text as tab,tgname,pg_get_triggerdef(t.oid) as def,p.prosrc as body from pg_trigger t join pg_proc p on p.oid=t.tgfoid where not tgisinternal and tgrelid::regclass::text=any(${tables.filter(t=>t!=='employment')}) order by 1,2`)out('TRIGGER',`${t.tab} ${t.tgname} ${t.def}\n${t.body}`);
  expect(true).toBe(true);
 },120_000);
});
