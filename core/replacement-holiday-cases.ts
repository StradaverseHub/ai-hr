/** 274894d1 — the list of the page "Replacement public holidays": one keyset page of the cases the caller administers, and the history of
 *  one. Reads only.
 *
 * The database decides which cases (app.replacement_holiday_cases, 11180): the employees the caller administers, by the date of the public
 * holiday and the name. Everything a row shows comes with the page, whatever its size, in one statement each. */
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext,type Tx} from '../db/client';
import {isAdmin} from '../lib/authz-model';
import {REPLACEMENT_BEFORE_START,type SkippedReplacementDay} from '../lib/holiday-replacement';
import {cappedTotal,keysetReadLimit,keysetSlice,listCountCap,type KeysetPageQuery,type KeysetRead} from '../lib/pagination';
import {replacementCaseDays,type ReplacementCaseRow,type ReplacementHistory,type ReplacementLeave,type ReplacementResult,type ReplacementResultFilter} from '../lib/replacement-holiday-list';
import {REPLACEMENT_WAITING_REASONS} from '../lib/roster-replacement';
import {actorDisplayNameSql} from './actor-display-names';
import {replacementHolidayProjectionCoverageTx} from './holiday-replacement-read';

export type ReplacementCaseQuery={search?:string;/** Null: every company the caller administers. */companyIds:readonly string[]|null;result?:ReplacementResultFilter;year?:string};
export type ReplacementCasePage=KeysetRead&{rows:ReplacementCaseRow[]};
type Place=Pick<KeysetPageQuery,'after'|'before'|'last'>;
type Stored={
 id:string;employment_id:string;company_id:string;full_name:string;employee_code:string|null;source_date:string;source_name:string;current_date_of_source:string|null;
 replacement_date:string|null;proposed_date:string|null;status:'allocated'|'review'|'not_required';reason:string;manual:boolean;manual_reason:string|null;
 given_at:string|null;skipped:SkippedReplacementDay[]|null;checked_at:string;
};
const skippedOf=(value:unknown):SkippedReplacementDay[]=>Array.isArray(value)?value as SkippedReplacementDay[]:[];
/** A case waits for a holiday date to be confirmed; a public holiday before the start gets no replacement; every other open one is HR's.
 *  app.replacement_holiday_cases (11200) filters by the same answer. */
export function replacementResultOf(row:{status:string;reason:string;replacementDate:string|null}):ReplacementResult{
 if(row.status==='allocated')return 'assigned';
 if(row.status==='not_required'||!row.replacementDate&&row.reason===REPLACEMENT_BEFORE_START)return 'none';
 return !row.replacementDate&&REPLACEMENT_WAITING_REASONS.includes(row.reason)?'waiting':'hr';
}
const iso=(column:ReturnType<typeof sql>)=>sql`to_char(${column} at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
const uuids=(ids:readonly string[])=>sql`${`{${ids.join(',')}}`}::uuid[]`;

export async function replacementCasesPage(ctx:SessionContext,query:ReplacementCaseQuery,page:Pick<KeysetPageQuery,'size'|'limit'|'after'|'before'|'last'|'exactCount'>):Promise<ReplacementCasePage>{
 if(!isAdmin(ctx))return {rows:[],total:{count:0,capped:false},hasPrev:false,hasNext:false,anchorFound:true};
 const cases=(at:Place,limit:number|null)=>sql`app.replacement_holiday_cases(${query.search??null},${query.companyIds?uuids(query.companyIds):sql`null`}::uuid[],${query.result??null},${query.year?`${query.year}-01-01`:null}::date,${query.year?`${query.year}-12-31`:null}::date,${at.after??at.before??null}::uuid,${at.before!==undefined||at.last},${limit}::integer)`;
 return withTenant(ctx,async tx=>{
  const read=async(at:Place)=>[...await tx.execute<Stored>(sql`
   with page as materialized (select c.id,c.employment_id,c.n from ${cases(at,keysetReadLimit(page))} with ordinality c(id,employment_id,n))
   select r.id,r.employment_id,r.company_id,person.full_name,e.employee_code,r.source_date::text as source_date,r.source_name,h.holiday_date::text as current_date_of_source,
    r.replacement_date::text as replacement_date,r.proposed_date::text as proposed_date,r.status,r.reason,r.manual,r.manual_reason,
    ${iso(sql`given.created_at`)} as given_at,given.skipped,${iso(sql`greatest(r.updated_at,q.reconciled_at)`)} as checked_at
   from page join app.replacement_holiday_rows(array(select distinct p.employment_id from page p)) r on r.id=page.id
   join employment e on e.id=r.employment_id join person on person.id=e.person_id
   left join holiday h on h.id=r.source_holiday_id
   left join replacement_holiday_queue q on q.tenant_id=r.tenant_id and q.employment_id=r.employment_id
   left join lateral (select v.created_at,v.snapshot->'basis'->'skipped' as skipped from replacement_holiday_revision v
     where v.allocation_id=r.id and v.snapshot->'after'->>'replacementDate'=r.replacement_date::text and v.snapshot->'before'->>'replacementDate' is distinct from r.replacement_date::text
     order by v.created_at desc,v.id desc limit 1) given on true
   order by page.n`)];
  let at:Place={after:page.after,before:page.before,last:page.last},found=await read(at),anchorFound=true;
  if(!found.length&&(at.after||at.before)){anchorFound=false;at={last:false};found=await read(at);}
  const {rows,hasPrev,hasNext}=keysetSlice(found,{...at,limit:page.limit},anchorFound);
  const ids=rows.map(row=>row.id),given=rows.filter(row=>row.replacement_date),cap=listCountCap(page.size);
  const leave=await leaveOnTheDayTx(tx,given.map(row=>row.id));
  // The same proof as every calendar: a day whose company is not clear is not counted, so the list does not call it assigned.
  const coverage=await replacementHolidayProjectionCoverageTx(tx,given.map(row=>({id:row.id,employmentId:row.employment_id,companyId:row.company_id,sourceDate:row.source_date,replacementDate:row.replacement_date})));
  const [count]=await tx.execute<{seen:number}>(sql`select count(*)::int as seen from ${cases({last:false},page.exactCount?null:cap+1)}`);
  return {
   rows:rows.map((row):ReplacementCaseRow=>{
    const unclear=coverage.get(row.id)??null,result=unclear?'hr':replacementResultOf({status:row.status,reason:row.reason,replacementDate:row.replacement_date});
    return {
     id:row.id,employmentId:row.employment_id,name:row.full_name,code:row.employee_code,sourceDate:row.source_date,sourceName:row.source_name,
     movedTo:row.current_date_of_source&&row.current_date_of_source!==row.source_date?row.current_date_of_source:null,
     replacementDate:row.replacement_date,proposedDate:row.proposed_date,result,reason:unclear??row.reason,manual:row.manual,manualReason:row.manual?row.manual_reason:null,
     days:replacementCaseDays({sourceDate:row.source_date,replacementDate:unclear?null:row.replacement_date,reason:row.reason,gone:!!row.current_date_of_source&&row.current_date_of_source!==row.source_date}),
     skipped:skippedOf(row.skipped),at:result==='assigned'&&row.given_at?row.given_at:row.checked_at,leave:leave.get(row.id)??[],
    };
   }),
   total:cappedTotal(Number(count?.seen??0),cap,page.exactCount),hasPrev,hasNext,anchorFound,
  };
 },{readOnlySnapshot:true});
}
/** Leave that was sent before its day became a replacement public holiday, and so still counts that day. */
async function leaveOnTheDayTx(tx:Tx,ids:readonly string[]){
 const out=new Map<string,ReplacementLeave[]>();if(!ids.length)return out;
 for(const row of await tx.execute<{allocation_id:string;leave_request_id:string;status:'pending'|'approved';start_date:string;end_date:string}>(sql`select l.allocation_id,l.leave_request_id,l.status,l.start_date::text as start_date,l.end_date::text as end_date from app.replacement_holiday_leave(${uuids(ids)}) l order by l.start_date,l.leave_request_id`)){
  const own=out.get(row.allocation_id)??[];own.push({requestId:row.leave_request_id,status:row.status,from:row.start_date,to:row.end_date});out.set(row.allocation_id,own);
 }
 return out;
}

type Snapshot={before:Side|null;after:Side;basis?:{skipped?:unknown}|null};
type Side={sourceDate:string;sourceName:string;replacementDate:string|null;proposedDate:string|null;status:string;reason:string;manual:boolean;manualReason:string|null};
/** Every version of one case, newest first; null for a case the caller does not administer. */
export async function replacementCaseHistory(ctx:SessionContext,id:string):Promise<ReplacementHistory|null>{
 if(!isAdmin(ctx))return null;
 return withTenant(ctx,async tx=>{
  const rows=[...await tx.execute<{id:string;at:string;by:string|null;snapshot:Snapshot;full_name:string;employee_code:string|null;source_date:string;source_name:string}>(sql`
   select v.id,${iso(sql`v.created_at`)} as at,${actorDisplayNameSql(sql`(case when v.created_by ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then v.created_by::uuid end)`)} as by,v.snapshot,
    person.full_name,e.employee_code,r.source_date::text as source_date,r.source_name
   from app.replacement_holiday_rows(array(select x.employment_id from replacement_holiday x where x.id=${id}::uuid)) r
   join replacement_holiday_revision v on v.allocation_id=r.id join employment e on e.id=r.employment_id join person on person.id=e.person_id
   where r.id=${id}::uuid order by v.created_at desc,v.id desc`)];
  if(!rows.length)return null;
  const [head]=rows;
  return {id,name:head.full_name,code:head.employee_code,sourceDate:head.source_date,sourceName:head.source_name,entries:rows.map(({id:entry,at,by,snapshot:{before,after,basis}})=>({
   id:entry,at,by,sourceDate:after.sourceDate,sourceName:after.sourceName,from:before?.replacementDate??null,to:after.replacementDate,proposed:after.proposedDate,
   result:replacementResultOf({status:after.status,reason:after.reason,replacementDate:after.replacementDate}),reason:after.reason,manual:after.manual,manualReason:after.manual?after.manualReason:null,
   days:replacementCaseDays({sourceDate:after.sourceDate,replacementDate:after.replacementDate,reason:after.reason}),skipped:skippedOf(basis?.skipped),
  }))};
 },{readOnlySnapshot:true});
}
