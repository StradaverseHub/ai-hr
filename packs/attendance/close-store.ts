/** Board 77cc26d7, step 2 — the writes of a close, and the only place that makes them (migration 11230). Each function is one step of the
 * background job and a fixed number of statements, whatever the number of employees.
 *
 * ORDER. A writer never waits for a close, so the two cannot wait for each other in a circle. The close takes no lock that a clocking needs:
 * marking and storing hold a key share lock on the employment and company rows (the foreign keys), which only a transaction that locks such a
 * row for update makes wait, and then it is the close that waits. Nobody who writes attendance locks a closed date; a leave note takes a key
 * share lock on it (the foreign key again), which closing and unlocking leave room for:
 *  1. mark      the dates become `closing`, in key order, and that commits. From then on the database refuses every new write on them;
 *  2. barrier   the transactions that had already written by then are named (app.attendance_close_writers);
 *  3. wait      until none of those is left. Their changes are committed now, or gone;
 *  4. store     the check is asked again for these dates. Where the whole answer is as HR checked it, what HR checked is stored and the date
 *               is closed. Where it is not, the employee stays open, and the reason says whether the attendance changed or a setting did.
 * Unlocking (close.ts) takes the closed dates in the same key order, and storing an allowance takes a share lock on the dates of its period
 * in that order too, so an allowance is never stored over a date that is being unlocked. */
import {sql} from 'drizzle-orm';
import type {SessionContext,Tx} from '../../db/client';
import {uuidArrayParam} from '../../db/sql-arrays';
import type {AcceptedClock,CheckedAllowance,CheckedEmployee,CloseChange} from '../../lib/attendance-close';
import {checkAttendanceCloseTx,leaveChangedSinceClose} from './close-check';
import {compareWithCheck,type CloseDay} from './close-compare';

/** What the check found, kept until HR closes it. Only its author reads it. */
export async function keepCloseCheckTx(tx:Tx,ctx:SessionContext,checkId:string,rows:readonly CheckedEmployee[]):Promise<void>{
 if(!rows.length)return;
 await tx.execute(sql`insert into attendance_close_check(job_id,tenant_id,employment_id,company_id,created_by,days,allowances,open_items)
  select ${checkId}::uuid,${ctx.tenantId}::uuid,r."employmentId",r."companyId",${ctx.userId!}::uuid,r.days,r.allowances,r."openItems"
  from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as r("employmentId" uuid,"companyId" uuid,days jsonb,allowances jsonb,"openItems" jsonb)`);
}
/** The author's own checks that can no longer be closed from. */
export async function forgetOldCloseChecksTx(tx:Tx,ctx:SessionContext,hours:number):Promise<void>{
 await tx.execute(sql`delete from attendance_close_check where tenant_id=${ctx.tenantId}::uuid and created_by=${ctx.userId!}::uuid and created_at<now()-make_interval(hours=>${hours})`);
}

type Step={checkId:string;jobId:string;employmentIds:readonly string[]};
/** Step 1. A date another close holds, or has closed meanwhile, is left as it is. Returns how many dates were marked. */
export async function markClosingTx(tx:Tx,ctx:SessionContext,p:Step):Promise<number>{
 const [row]=await tx.execute<{marked:number}>(sql`with marked as (
   insert into attendance_close(tenant_id,employment_id,attendance_date,company_id,state,revision,job_id)
   select c.tenant_id,c.employment_id,(d.v->>'date')::date,c.company_id,'closing',0,${p.jobId}::uuid from attendance_close_check c cross join lateral jsonb_array_elements(c.days) d(v)
   where c.job_id=${p.checkId}::uuid and c.tenant_id=${ctx.tenantId}::uuid and c.employment_id=any(${uuidArrayParam(p.employmentIds)}) order by c.employment_id,(d.v->>'date')::date
   on conflict(tenant_id,employment_id,attendance_date) do update set state='closing',job_id=excluded.job_id,company_id=excluded.company_id where attendance_close.state in ('open','unlocked')
   returning 1) select count(*)::int as marked from marked`);
 return Number(row?.marked??0);
}
/** Step 2. */
export async function attendanceWritersTx(tx:Tx):Promise<string[]>{
 const [row]=await tx.execute<{writers:string[]}>(sql`select to_jsonb(app.attendance_close_writers()) as writers`);
 return row?.writers??[];
}
/** Step 3: whether one of the writers named then is still at work. */
export async function stillWritingTx(tx:Tx,writers:readonly string[]):Promise<boolean>{
 if(!writers.length)return false;
 const now=new Set(await attendanceWritersTx(tx));
 return writers.some(writer=>now.has(writer));
}

export type StoredClose={closed:string[];/** How many of them had every date closed by somebody else since the check. */already:number;days:number;allowances:number;
 /** The employees for whom the check is no longer right: they stay open. */
 changed:(CloseChange&{employmentId:string})[];
 /** Allowance periods that could not be stored: another date of the period was unlocked, marked or closed since the check. */
 allowancesLeft:number};
/** Step 4. All dates of an employee are stored, or none. */
export async function storeCloseTx(tx:Tx,ctx:SessionContext,p:Step&{companyIds:readonly string[];from:string;to:string;accepted:readonly AcceptedClock[]}):Promise<StoredClose>{
 const ids=uuidArrayParam(p.employmentIds),user=sql`${ctx.userId!}::uuid`;
 const own=sql`c.job_id=${p.checkId}::uuid and c.tenant_id=${ctx.tenantId}::uuid`;
 const checked=Array.from(await tx.execute<CheckedEmployee>(sql`select c.employment_id::text as "employmentId",c.company_id::text as "companyId",c.days,c.allowances,c.open_items as "openItems" from attendance_close_check c where ${own} and c.employment_id=any(${ids}) order by c.employment_id,c.company_id`));
 // The same question as the check asked, over the dates this close holds: nobody can change what was recorded on them any more.
 const now=await checkAttendanceCloseTx(tx,ctx,{employmentIds:p.employmentIds,companyIds:p.companyIds,from:p.from,to:p.to,heldBy:p.jobId});
 const periods=[...checked,...now].flatMap(row=>row.allowances),from=periods.reduce((least,one)=>one.from<least?one.from:least,p.from),to=periods.reduce((most,one)=>one.to>most?one.to:most,p.to);
 const at=(employmentId:string,date:string)=>`${employmentId}|${date}`;
 const days=new Map(Array.from(await tx.execute<{employmentId:string;date:string}&CloseDay>(sql`select a.employment_id::text as "employmentId",a.attendance_date::text as date,
   case when a.state='closing' then 'held' when ${leaveChangedSinceClose(sql`a`)} then 'marked' else 'closed' end as state,
   coalesce(a.state='closed' and a.closed_at>(select min(c.created_at) from attendance_close_check c where ${own} and c.employment_id=a.employment_id),false) as later
  from attendance_close a where a.tenant_id=${ctx.tenantId}::uuid and a.employment_id=any(${ids}) and a.attendance_date between ${from}::date and ${to}::date and (a.state='closed' or a.state='closing' and a.job_id=${p.jobId}::uuid)`),row=>[at(row.employmentId,row.date),row] as const));
 const stored=new Set(periods.length?Array.from(await tx.execute<{k:string}>(sql`select employment_id::text||'|'||policy_id::text||'|'||period_from::text as k from attendance_close_allowance
  where tenant_id=${ctx.tenantId}::uuid and employment_id=any(${ids}) and period_from between ${from}::date and ${to}::date and withdrawn_at is null`),row=>row.k):[]);

 const nowOf=Map.groupBy(now,row=>row.employmentId),out:StoredClose={closed:[],already:0,days:0,allowances:0,changed:[],allowancesLeft:0},wanted:{employmentId:string;companyId:string;allowance:CheckedAllowance}[]=[];
 for(const [employmentId,rows] of Map.groupBy(checked,row=>row.employmentId)){
  const {change,store,left}=compareWithCheck({checked:rows,now:nowOf.get(employmentId)??[],dayOf:date=>days.get(at(employmentId,date)),stored:allowance=>stored.has(`${employmentId}|${allowance.policyId}|${allowance.from}`)});
  if(change){out.changed.push({employmentId,...change});continue;}
  out.closed.push(employmentId);out.allowancesLeft+=left;wanted.push(...store.map(row=>({employmentId,...row})));
  const dates=rows.flatMap(row=>row.days.map(day=>day.date)),held=dates.filter(date=>days.get(at(employmentId,date))?.state==='held').length;
  out.days+=held;if(dates.length&&!held)out.already++;
 }
 if(out.changed.length)await releaseClosingTx(tx,ctx,{jobId:p.jobId,employmentIds:out.changed.map(row=>row.employmentId)});
 if(out.days){
  const who=uuidArrayParam(out.closed);
  const source=sql`from attendance_close_check c cross join lateral jsonb_array_elements(c.days) d(v) join attendance_close a on a.tenant_id=c.tenant_id and a.employment_id=c.employment_id and a.attendance_date=(d.v->>'date')::date and a.state='closing' and a.job_id=${p.jobId}::uuid`;
  await tx.execute(sql`insert into attendance_close_result(tenant_id,employment_id,attendance_date,revision,company_id,job_id,source_digest,late_in,early_out,absent,overtime,payroll,missing_clock,remark,closed_by)
   select a.tenant_id,a.employment_id,a.attendance_date,a.revision+1,a.company_id,a.job_id,d.v->>'digest',(d.v->>'lateIn')::int,(d.v->>'earlyOut')::int,(d.v->>'absent')::boolean,d.v->'overtime',d.v->>'payroll',missing.side,missing.remark,${user}
   ${source} left join lateral (select o.v->>'side' as side,x.remark from jsonb_array_elements(c.open_items) o(v) join jsonb_to_recordset(${JSON.stringify(p.accepted)}::text::jsonb) as x("employmentId" uuid,date date,remark text) on x."employmentId"=c.employment_id and x.date=(o.v->>'date')::date
     where o.v->>'kind'='missing_clock' and (o.v->>'date')::date=a.attendance_date limit 1) missing on true
   where ${own} and c.employment_id=any(${who})`);
  await tx.execute(sql`insert into attendance_close_line(tenant_id,employment_id,attendance_date,revision,line_no,company_id,category,line_key,pay_month,pay_component_id,item_code,item_name,item_state,effect,input_type,quantity,unit,amount_state,amount,unrounded,source)
   select a.tenant_id,a.employment_id,a.attendance_date,a.revision+1,l.n::int,a.company_id,l.v->>'category',l.v->>'key',l.v->>'payMonth',(l.v->'payItem'->>'id')::uuid,l.v->'payItem'->>'code',l.v->'payItem'->>'name',l.v->>'payItemState',l.v->>'effect',l.v->>'inputType',
    l.v->>'quantity',l.v->>'unit',l.v->'amount'->>'state',(l.v->'amount'->>'amount')::numeric,(l.v->>'unrounded')::numeric,l.v->'source'
   ${source} cross join lateral jsonb_array_elements(d.v->'lines') with ordinality l(v,n) where ${own} and c.employment_id=any(${who})`);
  await tx.execute(sql`update attendance_close set state='closed',revision=revision+1,closed_by=${user} where tenant_id=${ctx.tenantId}::uuid and job_id=${p.jobId}::uuid and state='closing' and employment_id=any(${who})`);
 }
 if(wanted.length){
  // The dates of the periods, in key order and share-locked: an unlock of one of them waits for this store, or this store for the unlock.
  const dates=wanted.flatMap(row=>row.allowance.dates.map(date=>({employmentId:row.employmentId,date})));
  const standing=new Set(Array.from(await tx.execute<{employmentId:string;date:string;marked:boolean}>(sql`select a.employment_id::text as "employmentId",a.attendance_date::text as date,a.job_id<>${p.jobId}::uuid and ${leaveChangedSinceClose(sql`a`)} as marked
   from attendance_close a join (select distinct e,d from unnest(${uuidArrayParam(dates.map(day=>day.employmentId))},${`{${dates.map(day=>day.date).join(',')}}`}::date[]) as x(e,d)) x on x.e=a.employment_id and x.d=a.attendance_date
   where a.tenant_id=${ctx.tenantId}::uuid and a.state='closed' order by a.tenant_id,a.employment_id,a.attendance_date for share of a`)).filter(row=>!row.marked).map(row=>at(row.employmentId,row.date)));
  const complete=wanted.filter(row=>row.allowance.dates.every(date=>standing.has(at(row.employmentId,date))));
  out.allowancesLeft+=wanted.length-complete.length;
  if(complete.length){
   const inserted=await tx.execute(sql`insert into attendance_close_allowance(tenant_id,employment_id,company_id,policy_id,policy_version,policy_code,policy_name,pay_component_id,effect,period_from,period_to,dates,qualified,amount,evidence,job_id,closed_by)
    select ${ctx.tenantId}::uuid,r."employmentId",r."companyId",(r.a->>'policyId')::uuid,(r.a->>'policyVersion')::int,r.a->>'policyCode',r.a->>'policyName',(r.a->>'payComponentId')::uuid,r.a->>'effect',(r.a->>'from')::date,(r.a->>'to')::date,
     array(select k::date from jsonb_array_elements_text(r.a->'dates') k order by 1),(r.a->>'qualified')::boolean,(r.a->>'amount')::numeric,r.a->'evidence',${p.jobId}::uuid,${user}
    from jsonb_to_recordset(${JSON.stringify(complete.map(row=>({employmentId:row.employmentId,companyId:row.companyId,a:row.allowance})))}::text::jsonb) as r("employmentId" uuid,"companyId" uuid,a jsonb)
    on conflict(tenant_id,employment_id,policy_id,period_from) where withdrawn_at is null do nothing returning id`);
   out.allowances=inserted.length;
  }
 }
 return out;
}
/** Gives marked dates back: open again, or unlocked as they were before. */
export async function releaseClosingTx(tx:Tx,ctx:SessionContext,p:{jobId:string;employmentIds:readonly string[]}):Promise<void>{
 await tx.execute(sql`update attendance_close set state=case when revision=0 then 'open' else 'unlocked' end where tenant_id=${ctx.tenantId}::uuid and job_id=${p.jobId}::uuid and state='closing' and employment_id=any(${uuidArrayParam(p.employmentIds)})`);
}
