/** Board 77cc26d7, step 2 — the writes of a close, and the only place that makes them (migration 11230). Each function is one step of the
 * background job and a fixed number of statements, whatever the number of employees.
 *
 * ORDER. The close never holds an employee's lock, and nobody who writes attendance locks a closed date, so the two cannot wait for each
 * other in a circle, and a clocking never waits for a close:
 *  1. mark      the dates become `closing`, in key order, and that commits. From then on the database refuses every new write on them;
 *  2. barrier   the transactions that had already written by then are named (app.attendance_close_writers);
 *  3. wait      until none of those is left. Their changes are committed now, or gone;
 *  4. store     the source rows are read again. Where they are as the check found them, the result of the check is stored and the date is
 *               closed. Where they are not, the employee stays open.
 * Unlocking (close.ts) takes the closed dates in the same key order, and storing an allowance takes a share lock on the dates of its period
 * in that order too, so an allowance is never stored over a date that is being unlocked. */
import {sql} from 'drizzle-orm';
import type {SessionContext,Tx} from '../../db/client';
import {uuidArrayParam} from '../../db/sql-arrays';
import type {AcceptedClock,CheckedAllowance,CheckedEmployee} from '../../lib/attendance-close';
import {attendanceSourceDigestsTx} from './close-check';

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

export type StoredClose={closed:string[];days:number;allowances:number;
 /** The dates whose sources are not as the check found them: these employees stay open. */
 changed:{employmentId:string;dates:string[]}[];
 /** Allowance periods that could not be stored, because another date of the period was unlocked or changed since the check. */
 allowancesLeft:number};
/** Step 4. All dates of an employee are stored, or none. */
export async function storeCloseTx(tx:Tx,ctx:SessionContext,p:Step&{accepted:readonly AcceptedClock[]}):Promise<StoredClose>{
 const ids=uuidArrayParam(p.employmentIds),user=sql`${ctx.userId!}::uuid`;
 const own=sql`c.job_id=${p.checkId}::uuid and c.tenant_id=${ctx.tenantId}::uuid`;
 const days=Array.from(await tx.execute<{employmentId:string;date:string;digest:string;state:string|null;held:boolean}>(sql`select c.employment_id::text as "employmentId",d.v->>'date' as date,d.v->>'digest' as digest,a.state,
   coalesce(a.state='closing' and a.job_id=${p.jobId}::uuid and a.company_id=c.company_id,false) as held
  from attendance_close_check c cross join lateral jsonb_array_elements(c.days) d(v) left join attendance_close a on a.tenant_id=c.tenant_id and a.employment_id=c.employment_id and a.attendance_date=(d.v->>'date')::date
  where ${own} and c.employment_id=any(${ids}) order by c.employment_id,2`));
 const allowances=Array.from(await tx.execute<{employmentId:string;companyId:string;allowance:CheckedAllowance}>(sql`select c.employment_id::text as "employmentId",c.company_id::text as "companyId",a.v as allowance
  from attendance_close_check c cross join lateral jsonb_array_elements(c.allowances) a(v) where ${own} and c.employment_id=any(${ids}) order by c.employment_id,a.v->>'policyId',a.v->>'from'`));
 const at=(employmentId:string,date:string)=>`${employmentId}|${date}`;
 const now=await attendanceSourceDigestsTx(tx,[...new Map([...days,...allowances.flatMap(row=>Object.keys(row.allowance.digests).map(date=>({employmentId:row.employmentId,date})))].map(day=>[at(day.employmentId,day.date),{employmentId:day.employmentId,date:day.date}])).values()]);

 const changed=new Map<string,string[]>();
 for(const day of days)if(day.state!=='closed'&&(!day.held||now.get(at(day.employmentId,day.date))!==day.digest))changed.set(day.employmentId,[...(changed.get(day.employmentId)??[]),day.date]);
 if(changed.size)await releaseClosingTx(tx,ctx,{jobId:p.jobId,employmentIds:[...changed.keys()]});
 const held=days.filter(day=>day.held&&!changed.has(day.employmentId)),closed=[...new Set([...days,...allowances].map(row=>row.employmentId))].filter(id=>!changed.has(id));
 const out:StoredClose={closed,days:held.length,allowances:0,changed:Array.from(changed,([employmentId,dates])=>({employmentId,dates})),allowancesLeft:0};
 if(held.length){
  const who=uuidArrayParam([...new Set(held.map(day=>day.employmentId))]);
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
 const wanted=allowances.filter(row=>!changed.has(row.employmentId));
 if(wanted.length){
  // The dates of the periods, in key order and share-locked: an unlock of one of them waits for this store, or this store for the unlock.
  const dates=wanted.flatMap(row=>Object.keys(row.allowance.digests).map(date=>({employmentId:row.employmentId,date})));
  const standing=new Map(Array.from(await tx.execute<{employmentId:string;date:string;revision:number;digest:string|null}>(sql`select a.employment_id::text as "employmentId",a.attendance_date::text as date,a.revision,
    (select r.source_digest from attendance_close_result r where r.tenant_id=a.tenant_id and r.employment_id=a.employment_id and r.attendance_date=a.attendance_date and r.revision=a.revision) as digest
   from attendance_close a join (select distinct e,d from unnest(${uuidArrayParam(dates.map(day=>day.employmentId))},${`{${dates.map(day=>day.date).join(',')}}`}::date[]) as x(e,d)) x on x.e=a.employment_id and x.d=a.attendance_date
   where a.tenant_id=${ctx.tenantId}::uuid and a.state='closed' order by a.tenant_id,a.employment_id,a.attendance_date for share of a`),row=>[at(row.employmentId,row.date),row.digest] as const));
  const complete=wanted.filter(row=>Object.entries(row.allowance.digests).every(([date,digest])=>standing.get(at(row.employmentId,date))===digest&&now.get(at(row.employmentId,date))===digest));
  out.allowancesLeft=wanted.length-complete.length;
  if(complete.length){
   const inserted=await tx.execute(sql`insert into attendance_close_allowance(tenant_id,employment_id,company_id,policy_id,policy_version,policy_code,policy_name,pay_component_id,effect,period_from,period_to,dates,qualified,amount,evidence,job_id,closed_by)
    select ${ctx.tenantId}::uuid,r."employmentId",r."companyId",(r.a->>'policyId')::uuid,(r.a->>'policyVersion')::int,r.a->>'policyCode',r.a->>'policyName',(r.a->>'payComponentId')::uuid,r.a->>'effect',(r.a->>'from')::date,(r.a->>'to')::date,
     array(select k::date from jsonb_object_keys(r.a->'digests') k order by 1),(r.a->>'qualified')::boolean,(r.a->>'amount')::numeric,r.a->'evidence',${p.jobId}::uuid,${user}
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
