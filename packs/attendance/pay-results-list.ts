/** Board 77cc26d7 — the reads behind Attendance Payroll Results: one page of employees with their results, one employee, the
 * dates of one employee, and the approved overtime that Payroll does not have. The results themselves come from
 * attendancePayResultsTx; this file decides only in which companies, and who is on the page. Filters, order and counts are made in the
 * database, under the reader's own access, and a page is a fixed number of statements (docs/SCALE-AND-RELEASE-RULES.md rules 1 to 3). */
import {and,asc,desc,eq,inArray,isNull,lte,or,sql,type SQL} from 'drizzle-orm';
import type {SessionContext,Tx} from '../../db/client';
import {assignment,company,department,employment,person} from '../../db/schema';
import {uuidArrayParam} from '../../db/sql-arrays';
import {employedByAnyCompanyDuring} from '../../core/employment-company';
import {employmentSearchNarrowingTx} from '../../core/employment-search';
import {isModuleEnabled} from '../../core/entitlements';
import {withAttendanceTenant} from '../../core/module-gate';
import {adminCompaniesTx,currentAssignmentJoin} from '../../core/read';
import {closePeriodOf,type AttendanceCloseState,type ClosePeriod,type CloseStatus} from '../../lib/attendance-close';
import type {AttendancePayResult} from '../../lib/attendance-pay-results';
import {isStatementTimeout} from '../../lib/db-error';
import {organisationFilterChoices} from '../../lib/organisation-choice-label';
import {cappedTotal,keysetReadLimit,keysetSlice,listCountCap,type KeysetPageQuery,type KeysetRead} from '../../lib/pagination';
import {addCalendarDays,calendarDaysBetween} from '../../lib/hr-date-calendar';
import {monthBoundsOf} from '../../lib/payroll-exclusion-dates';
import {addMonths} from '../../lib/roster-month';
import {companyCutOffPeriodsTx,companyPaidDaysTx,employmentCutOffPeriodsTx,payrollEmploymentEnd,payrollPairKey,type PaidDaysEmployee} from '../payroll/service';
import {attendanceCloseAccessTx} from './close-access';
import {closeStatesOfTx,manyRequestsTx,type CloseSpan} from './close-states';
import {attendancePayMonthsFor,attendancePayResultsTx,coveredSpans,paidDaysFields,spanOf} from './pay-results';

/** The most employees one page reads: every employee on it costs the work of a month of attendance. */
export const ATTENDANCE_PAY_PAGE_MAX=200;
/** The most employees whose closing status is told at once, for its filter and its counts, and the most that one close takes from a narrowed list. */
export const CLOSE_STATUS_EMPLOYEES_MAX=10_000,CLOSE_LIST_EMPLOYEES_MAX=5_000;
export type AttendancePayFilter={
 /** The companies asked for. Each read keeps those where the reader is an HR administrator (attendancePayCompaniesTx). */
 companyIds:readonly string[];payMonth:string;from?:string;to?:string;departmentId?:string;q?:string;
 /** Only employees with approved overtime that was not sent to Payroll. */
 unsentOnly?:boolean;
 /** Only employees with this closing status at one of the companies. */
 status?:CloseStatus};
export type AttendancePayEmployee={employmentId:string;name:string;employeeCode:string|null;department:string|null};
export type AttendancePayListRow=AttendancePayEmployee&{results:AttendancePayResult[]};
const MONTH=/^\d{4}-(0[1-9]|1[0-2])$/,like=(text:string)=>'%'+text.replace(/[\\%_]/g,'\\$&')+'%';

/** Of these companies, by name, the ones where the reader is HR Admin or Super Admin by a role that covers the company: the set of
 * app.admin_company_ids(), read once however many there are. No other role brings a company, also not for somebody who is HR in another one
 * (docs/adr/2026-12-22-hr-role-counts-in-its-own-companies.md): a manager or a payroll partner cannot read the cut-off days, and would be
 * shown the calendar month instead. The page, its filters, one employee, one date, the warning and every step of the file start here,
 * whatever their caller asked for. */
export async function attendancePayCompaniesTx(tx:Tx,companyIds:readonly string[]):Promise<{id:string;name:string}[]>{
 if(!companyIds.length)return [];
 const asked=new Set(companyIds);return (await adminCompaniesTx(tx)).filter(row=>asked.has(row.id));
}
/** The question with only those companies in it; null when none is left. */
async function inOwnCompaniesTx<T extends {companyIds:readonly string[]}>(tx:Tx,asked:T):Promise<T|null>{
 const own=await attendancePayCompaniesTx(tx,asked.companyIds);return own.length?{...asked,companyIds:own.map(row=>row.id)}:null;
}

/** Everybody whose payroll month includes a day at one of these companies: the population Payroll itself starts from. */
const population=(p:Pick<AttendancePayFilter,'companyIds'|'payMonth'>)=>{const month=monthBoundsOf(p.payMonth+'-01');
 return and(employedByAnyCompanyDuring(p.companyIds,month.start,month.end),lte(employment.hiredOn,month.end),or(isNull(payrollEmploymentEnd),sql`${payrollEmploymentEnd}>=${month.start}::date`));};
async function whereTx(tx:Tx,ctx:SessionContext,p:AttendancePayFilter){
 const q=p.q?.trim().slice(0,100);
 return and(eq(employment.tenantId,ctx.tenantId),population(p),p.departmentId?eq(assignment.departmentId,p.departmentId):undefined,
  q?sql`(${person.fullName} ilike ${like(q)} or ${employment.employeeCode} ilike ${like(q)})`:undefined,q?await employmentSearchNarrowingTx(tx,ctx,sql`${employment.id}`,q,p.companyIds,{email:false}):undefined);
}
const among=(employmentIds:Iterable<string>)=>sql`${employment.id}=any(${uuidArrayParam([...new Set(employmentIds)])})`;
const FIELDS={employmentId:employment.id,name:person.fullName,employeeCode:employment.employeeCode,department:sql<string|null>`coalesce(nullif(trim(${department.label}),''),${department.name})`};
/** A person of the list, with what bounds their payroll days, so that the reader of the results does not read them again. */
const people=(tx:Tx)=>tx.select({...FIELDS,...paidDaysFields()}).from(employment).innerJoin(person,eq(person.id,employment.personId)).leftJoin(assignment,currentAssignmentJoin()).leftJoin(department,eq(department.id,assignment.departmentId));
const shown=({employmentId,name,employeeCode,department:unit}:AttendancePayEmployee):AttendancePayEmployee=>({employmentId,name,employeeCode,department:unit});
const resultsOf=(tx:Tx,ctx:SessionContext,p:Omit<AttendancePayFilter,'unsentOnly'|'status'>,rows:readonly PaidDaysEmployee[])=>attendancePayResultsTx(tx,ctx,{employmentIds:rows.map(row=>row.employmentId),employees:rows,companyIds:p.companyIds,payMonths:[p.payMonth],from:p.from,to:p.to});

/** An answer about the whole list that a page does not wait for any longer, or that is about too many employees. Its own error, so that the read
 * is not tried again; the screen says in words that it does not know. */
class ListUnknown extends Error{constructor(readonly unknown:'unsent'|'status'|'status_many'){super(`Attendance Payroll Results could not tell: ${unknown}`);this.name='ListUnknown';}}
const ANSWER_WAIT_MS=4_000;
/** Work whose statements may take ANSWER_WAIT_MS each. It is a part of the transaction of its own, so the rest of the page goes on without it. */
async function withinWaitTx<T>(tx:Tx,unknown:ListUnknown['unknown'],work:(part:Tx)=>Promise<T>):Promise<T>{
 return tx.transaction(async part=>{
  const [{was}]=await part.execute<{was:string}>(sql`select setting as was,set_config('statement_timeout',least(coalesce(nullif(setting::int,0),${ANSWER_WAIT_MS}::int),${ANSWER_WAIT_MS}::int)::text,true) from pg_catalog.pg_settings where name='statement_timeout'`);
  const found=await work(part as unknown as Tx);
  await part.execute(sql`select set_config('statement_timeout',${was},true)`);
  return found;
 }).catch(error=>{throw isStatementTimeout(error)?new ListUnknown(unknown):error;});
}

/** The closing status of everybody in `where`, one line for each of these companies, as the list shows it. A fixed number of statements. */
async function closeStatesWhereTx(tx:Tx,ctx:SessionContext,p:AttendancePayFilter,where:SQL|undefined):Promise<AttendanceCloseState[]>{
 const employees=await tx.select({employmentId:employment.id,...paidDaysFields()}).from(employment).innerJoin(person,eq(person.id,employment.personId)).leftJoin(assignment,currentAssignmentJoin()).where(where).orderBy(asc(employment.id)).limit(CLOSE_STATUS_EMPLOYEES_MAX+1);
 if(employees.length>CLOSE_STATUS_EMPLOYEES_MAX)throw new ListUnknown('status_many');
 const paid=[...(await companyPaidDaysTx(tx,{employees,companyIds:p.companyIds,payPeriod:p.payMonth,from:monthBoundsOf(addMonths(p.payMonth,-1)+'-01').start,to:monthBoundsOf(addMonths(p.payMonth,1)+'-01').end})).values()];
 const periods=await employmentCutOffPeriodsTx(tx,{pairs:paid,payPeriod:p.payMonth,types:['overtime','attendance']});
 const spans=paid.flatMap((days):CloseSpan[]=>{const own=coveredSpans(days,periods.get(payrollPairKey(days))!,p.from,p.to),span=spanOf([...own.overtime,...own.attendance]);return span?[{employmentId:days.employmentId,...span}]:[];});
 await manyRequestsTx(tx);return (await closeStatesOfTx(tx,ctx,spans)).flatMap(state=>state??[]);
}
const closeStatesOfList=(tx:Tx,ctx:SessionContext,p:AttendancePayFilter,where:SQL|undefined)=>withinWaitTx(tx,'status',part=>closeStatesWhereTx(part,ctx,p,where));
const withStatus=(states:readonly AttendanceCloseState[],status:CloseStatus)=>states.filter(state=>state.status===status).map(state=>state.employmentId);
/** Who is on the list, as a condition. The two questions about everybody, overtime that was not sent and the closing status, are asked first. */
async function listWhereTx(tx:Tx,ctx:SessionContext,p:AttendancePayFilter):Promise<SQL|undefined>{
 const chosen=await whereTx(tx,ctx,p),unsent=p.unsentOnly?await unsentWithinWaitTx(tx,ctx,{...p,
  // A department or a name makes the question smaller, so that it is answered sooner.
  employees:p.departmentId||p.q?.trim()?inArray(employment.id,tx.select({id:employment.id}).from(employment).innerJoin(person,eq(person.id,employment.personId)).leftJoin(assignment,currentAssignmentJoin()).where(chosen)):undefined}):null;
 const where=unsent?and(chosen,among([...unsent.values()].map(row=>row.employmentId))):chosen;
 return p.status?and(where,among(withStatus(await closeStatesOfList(tx,ctx,p,where),p.status))):where;
}

/** What the filters offer: the departments of the employees on the list, and the cut-off period of each payroll month as the companies set it (null
 * where they differ; the results carry each employee's own periods). */
export type AttendancePayChoices={departments:{id:string;name:string}[];periods:Map<string,{start:string;end:string}|null>};
/** Closing and unlocking from the list: the companies of the filter where the reader may close, those where they may unlock, and the dates it
 * starts from. */
export type AttendancePayClosing={companyIds:string[];unlock:string[];period:ClosePeriod};
export type AttendancePayPageRow=AttendancePayListRow&{/** The closing status of each result, in the same order. Null: the result has no date. */close:(AttendanceCloseState|null)[]};
export type AttendancePayList=KeysetRead&AttendancePayChoices&{rows:AttendancePayPageRow[];closing:AttendancePayClosing;
 /** Something about the whole list could not be told in the time a page waits, or for so many employees, so there is no list. */
 unknown?:'unsent'|'status'|'status_many'};

/** One page of employees in name order, each with a result for every company of the filter that employed them in the month and its closing status;
 * with what the filters offer. One transaction, so that the page is one moment. */
export async function attendancePayListPage(ctx:SessionContext,asked:AttendancePayFilter&{payMonths?:readonly string[];page:Pick<KeysetPageQuery,'limit'|'after'|'before'|'last'|'exactCount'|'size'>}):Promise<AttendancePayList>{
 if(!MONTH.test(asked.payMonth))throw new RangeError('Invalid payroll month');
 const limit=Math.min(asked.page.limit,ATTENDANCE_PAY_PAGE_MAX),empty=()=>({rows:[],total:{count:0,capped:false},hasPrev:false,hasNext:false,anchorFound:true});
 const nobody=():AttendancePayList=>({...empty(),departments:[],periods:new Map(),closing:{companyIds:[],unlock:[],period:{problem:'companies_differ'}}});
 if(!asked.companyIds.length)return nobody();
 return withAttendanceTenant(ctx,async tx=>{
  await tx.execute(sql`set local jit=off`);
  const p=await inOwnCompaniesTx(tx,asked);if(!p)return nobody();
  const choices=await choicesTx(tx,ctx,p),where=await listWhereTx(tx,ctx,p).catch(error=>{if(error instanceof ListUnknown)return error;throw error;});
  if(where instanceof ListUnknown)return {...empty(),...choices,unknown:where.unknown};
  const anchor=(id:string)=>sql`(select anchor_person.full_name,anchor_employment.id from employment anchor_employment join person anchor_person on anchor_person.id=anchor_employment.person_id where anchor_employment.id=${id}::uuid)`;
  const read=(cursor:Pick<KeysetPageQuery,'after'|'before'|'last'>)=>{const backwards=cursor.before!==undefined||cursor.last;
   return people(tx).where(and(where,cursor.after?sql`(${person.fullName},${employment.id})>${anchor(cursor.after)}`:cursor.before?sql`(${person.fullName},${employment.id})<${anchor(cursor.before)}`:undefined))
    .orderBy(...(backwards?[desc(person.fullName),desc(employment.id)]:[asc(person.fullName),asc(employment.id)])).limit(keysetReadLimit({limit}));};
  const cursor={after:p.page.after,before:p.page.before,last:p.page.last};
  let fetched=await read(cursor),anchorFound=true;
  // The row the page continued from is gone, or no longer visible to this reader: open the first page.
  if(!fetched.length&&(cursor.after||cursor.before)){anchorFound=false;fetched=await read({last:false});}
  const page=keysetSlice(fetched,{...(anchorFound?cursor:{last:false}),limit},anchorFound),cap=listCountCap(p.page.size);
  const bounded=tx.select({one:sql`1`.as('one')}).from(employment).innerJoin(person,eq(person.id,employment.personId)).leftJoin(assignment,currentAssignmentJoin()).where(where);
  const [{count}]=await tx.select({count:sql<number>`count(*)::int`}).from((p.page.exactCount?bounded:bounded.limit(cap+1)).as('attendance_pay_population'));
  const found=await resultsOf(tx,ctx,p,page.rows),states=await closeStatesOfResultsTx(tx,ctx,found),results=Map.groupBy(found.map((result,index)=>({result,state:states[index]})),row=>row.result.employmentId);
  return {...choices,rows:page.rows.map(row=>{const own=results.get(row.employmentId)??[];return {...shown(row),results:own.map(one=>one.result),close:own.map(one=>one.state)};}),
   total:cappedTotal(Number(count),cap,p.page.exactCount),hasPrev:page.hasPrev,hasNext:page.hasNext,anchorFound};
 },{readOnlySnapshot:true});
}
/** The closing status of each result, in the same order. */
async function closeStatesOfResultsTx(tx:Tx,ctx:SessionContext,results:readonly AttendancePayResult[]):Promise<(AttendanceCloseState|null)[]>{
 const states=await closeStatesOfTx(tx,ctx,results.flatMap(({employmentId,covered})=>covered?[{employmentId,...covered}]:[]));let at=0;
 return results.map(({covered})=>covered?states[at++]:null);
}
async function choicesTx(tx:Tx,ctx:SessionContext,p:AttendancePayFilter&{payMonths?:readonly string[]}):Promise<AttendancePayChoices&{closing:AttendancePayClosing}>{
 const departments=await tx.selectDistinct({id:department.id,name:sql<string>`coalesce(nullif(trim(${department.label}),''),${department.name})`,code:company.legalName}).from(employment)
  .innerJoin(assignment,currentAssignmentJoin()).innerJoin(department,eq(department.id,assignment.departmentId)).innerJoin(company,eq(company.id,department.companyId)).where(and(eq(employment.tenantId,ctx.tenantId),population(p)));
 const periodOf=await companyCutOffPeriodsTx(tx,p.companyIds),{close,unlock}=await attendanceCloseAccessTx(tx,ctx),may=(at:ReadonlySet<string>)=>p.companyIds.filter(id=>at.has(id)),companyIds=may(close),dated=companyIds.length?companyIds:may(unlock);
 return {departments:organisationFilterChoices(departments),periods:new Map((p.payMonths??[p.payMonth]).map(month=>[month,periodOf('attendance',month)])),
  closing:{companyIds,unlock:may(unlock),period:closePeriodOf({overtime:periodOf('overtime',p.payMonth,dated),attendance:periodOf('attendance',p.payMonth,dated),from:p.from,to:p.to})}};
}

/** How many employees of the list have each closing status: the same answer as its filter gives. Null: it could not be told in time (`slow`) or is
 * about too many employees (`many`). Somebody with a line at two companies can count under two. A status in the filter is left out. */
export async function attendancePayCloseCounts(ctx:SessionContext,asked:AttendancePayFilter):Promise<{counts:Record<CloseStatus,number>}|{unknown:'slow'|'many'}>{
 const none=()=>({counts:{open:0,pending:0,closed:0,unlocked:0}});
 if(!MONTH.test(asked.payMonth)||!asked.companyIds.length)return none();
 return withAttendanceTenant(ctx,async tx=>{
  await tx.execute(sql`set local jit=off`);
  const p=await inOwnCompaniesTx(tx,{...asked,status:undefined});if(!p)return none();
  const states=await closeStatesOfList(tx,ctx,p,await listWhereTx(tx,ctx,p)),{counts}=none();
  for(const key of new Set(states.map(state=>`${state.status}|${state.employmentId}`)))counts[key.slice(0,key.indexOf('|')) as CloseStatus]++;
  return {counts};
 },{readOnlySnapshot:true}).catch(error=>{if(error instanceof ListUnknown)return {unknown:error.unknown==='status_many'?'many' as const:'slow' as const};throw error;});
}

/** The employees of a narrowed list, for closing all of them. Null: there are more than one close takes from it, or it could not be told in time. */
export async function attendancePayListIds(ctx:SessionContext,asked:AttendancePayFilter):Promise<string[]|null>{
 if(!MONTH.test(asked.payMonth)||!asked.companyIds.length)return [];
 return withAttendanceTenant(ctx,async tx=>{
  await tx.execute(sql`set local jit=off`);
  const p=await inOwnCompaniesTx(tx,asked);if(!p)return [];
  const rows=await tx.select({id:employment.id}).from(employment).innerJoin(person,eq(person.id,employment.personId)).leftJoin(assignment,currentAssignmentJoin()).where(await listWhereTx(tx,ctx,p)).orderBy(asc(employment.id)).limit(CLOSE_LIST_EMPLOYEES_MAX+1);
  return rows.length>CLOSE_LIST_EMPLOYEES_MAX?null:rows.map(row=>row.id);
 },{readOnlySnapshot:true}).catch(error=>{if(error instanceof ListUnknown)return null;throw error;});
}

/** Who is in the file where a filter asks about everybody: approved overtime that was not sent, or the closing status. Null: no such filter. The
 * file asks once, before its first step, and no screen waits for the answer, so it may take longer than on the page. */
export async function attendancePayFileEmployeesTx(tx:Tx,ctx:SessionContext,asked:AttendancePayFilter):Promise<string[]|null>{
 if(!asked.unsentOnly&&!asked.status)return null;
 const p=await inOwnCompaniesTx(tx,asked);if(!p)return [];
 const unsent=p.unsentOnly?[...new Set([...(await attendancePayUnsentTx(tx,ctx,p)).values()].map(row=>row.employmentId))]:null;
 return p.status?[...new Set(withStatus(await closeStatesWhereTx(tx,ctx,p,and(await whereTx(tx,ctx,p),unsent?among(unsent):undefined)),p.status))]:unsent;
}
/** The next employees of the same list for the file, in order, without a count. `only`: the answer of attendancePayFileEmployeesTx. */
export async function attendancePayChunkTx(tx:Tx,ctx:SessionContext,asked:Omit<AttendancePayFilter,'unsentOnly'|'status'>&{only:readonly string[]|null;after:string|null;limit:number}):Promise<AttendancePayListRow[]>{
 const p=await inOwnCompaniesTx(tx,asked);if(!p)return [];
 const where=and(await whereTx(tx,ctx,p),p.only?among(p.only):undefined);
 const rows=await people(tx).where(and(where,p.after?sql`(${person.fullName},${employment.id})>(select anchor_person.full_name,anchor_employment.id from employment anchor_employment join person anchor_person on anchor_person.id=anchor_employment.person_id where anchor_employment.id=${p.after}::uuid)`:undefined))
  .orderBy(asc(person.fullName),asc(employment.id)).limit(Math.min(p.limit,ATTENDANCE_PAY_PAGE_MAX));
 const results=Map.groupBy(await resultsOf(tx,ctx,p,rows),row=>row.employmentId);
 return rows.map(row=>({...shown(row),results:results.get(row.employmentId)??[]}));
}

export type AttendancePayOne=AttendancePayPageRow&{
 /** The closing status of each date that is over, by date. */
 dates:Map<string,AttendanceCloseState>;
 /** The companies where the reader may unlock attendance. */
 unlock:string[]};
/** One employee of the list, or null when the reader may not see them at these companies in that month. */
export async function attendancePayEmployee(ctx:SessionContext,asked:{employmentId:string;companyIds:readonly string[];payMonth:string;from?:string;to?:string}):Promise<AttendancePayOne|null>{
 if(!MONTH.test(asked.payMonth)||!asked.companyIds.length)return null;
 return withAttendanceTenant(ctx,async tx=>{
  const p=await inOwnCompaniesTx(tx,asked);if(!p)return null;
  const [row]=await people(tx).where(and(eq(employment.tenantId,ctx.tenantId),eq(employment.id,p.employmentId),population(p))).limit(1);if(!row)return null;
  const results=await resultsOf(tx,ctx,p,[row]),spans=results.flatMap(({covered})=>covered??[]),days=[...new Set(spans.flatMap(datesOf))].sort();
  // The whole months and every date, in one statement.
  const states=await closeStatesOfTx(tx,ctx,[...spans,...days.map(day=>({from:day,to:day}))].map(span=>({employmentId:row.employmentId,...span})));let at=0;
  const close=results.map(({covered})=>covered?states[at++]:null),dates=new Map(days.flatMap((day,index)=>{const state=states[at+index];return state?.days?[[day,state] as const]:[];}));
  return {...shown(row),results,close,dates,unlock:[...(await attendanceCloseAccessTx(tx,ctx)).unlock].sort()};
 },{readOnlySnapshot:true});
}
const datesOf=({from,to}:{from:string;to:string})=>Array.from({length:calendarDaysBetween(from,to)+1},(_,index)=>addCalendarDays(from,index));

/** What attendance gives to Payroll on the dates from..to of one employee. Each date has its own payroll month, by the cut-off. Nothing at
 * all when none of these companies is the reader's: the screens of the day then have no such part, as for a manager. */
export async function attendancePayForDates(ctx:SessionContext,asked:{employmentId:string;companyIds:readonly string[];from:string;to:string}):Promise<AttendancePayResult[]>{
 if(!asked.companyIds.length||asked.to<asked.from)return [];
 return withAttendanceTenant(ctx,async tx=>{const p=await inOwnCompaniesTx(tx,asked);
  return p?attendancePayResultsTx(tx,ctx,{employmentIds:[p.employmentId],companyIds:p.companyIds,payMonths:attendancePayMonthsFor(p.from,p.to),from:p.from,to:p.to}):[];},{readOnlySnapshot:true});
}

/** One date of one employee on their Attendance screen: the results, its closing status, and whether the reader may unlock it. Empty when none of
 * these companies is the reader's. */
export async function attendancePayDay(ctx:SessionContext,asked:{employmentId:string;companyIds:readonly string[];date:string}):Promise<{results:AttendancePayResult[];state:AttendanceCloseState|null;mayUnlock:boolean}>{
 const none={results:[],state:null,mayUnlock:false};if(!asked.companyIds.length)return none;
 return withAttendanceTenant(ctx,async tx=>{
  const p=await inOwnCompaniesTx(tx,asked);if(!p)return none;
  const day={from:p.date,to:p.date},results=await attendancePayResultsTx(tx,ctx,{employmentIds:[p.employmentId],companyIds:p.companyIds,payMonths:attendancePayMonthsFor(p.date,p.date),...day});
  // A date of another company's payroll has no status here, as it has no line on the list.
  const covered=results.filter(result=>result.covered);if(!covered.length)return {...none,results};
  const [state]=await closeStatesOfTx(tx,ctx,[{employmentId:p.employmentId,...day}]),{unlock}=await attendanceCloseAccessTx(tx,ctx);
  return {results,state:state?.days?state:null,mayUnlock:covered.some(result=>unlock.has(result.companyId))};
 },{readOnlySnapshot:true});
}

export type AttendancePayUnsent={employmentId:string;companyId:string;days:number};
/** Approved overtime that only HR's transfer pays (an Overtime Pattern day), and that nobody transferred: recorded, ready, approved,
 * more than zero, in no payroll and not kept as time off. The same days the results show as counted and not sent. */
const unsentDay=sql`calc.outcome='ready' and calc.duration_outcome<>'refused' and calc.transferable and calc.approval_status in ('approved','notRequired') and calc.payable_numerator ~ '[1-9]'
  and not exists(select 1 from overtime_source_settlement st where st.source_id=src.id and st.released_at is null)
  and not exists(select 1 from toil_accrual credit where credit.employment_id=src.employment_id and credit.worked_date=src.attendance_date and credit.status<>'reversed')`;
/** Those days in each employee's own overtime cut-off of the month, by payrollPairKey. One statement when there are none. It goes from
 * the employees of the companies to their own dates, so that the overtime kept from earlier years does not matter. `employees` is a
 * condition on the employment that makes them fewer. Like attendancePayResultsTx it takes the companies as given: its callers limit them. */
export async function attendancePayUnsentTx(tx:Tx,ctx:SessionContext,p:{companyIds:readonly string[];payMonth:string;from?:string;to?:string;employees?:SQL}):Promise<Map<string,AttendancePayUnsent>>{
 const out=new Map<string,AttendancePayUnsent>();if(!p.companyIds.length)return out;
 // The two calendar months that the overtime cut-off of a payroll month can touch.
 const first=monthBoundsOf(addMonths(p.payMonth,-1)+'-01').start,last=monthBoundsOf(p.payMonth+'-01').end;
 const candidates=Array.from(await tx.execute<{id:string}>(sql`select distinct src.employment_id::text as id from ${employment} join attendance_overtime_source src on src.tenant_id=${employment.tenantId} and src.employment_id=${employment.id}
  join attendance_overtime_calculation calc on calc.id=src.current_calculation_id
  where ${employment.tenantId}=${ctx.tenantId}::uuid and ${employedByAnyCompanyDuring(p.companyIds,first,last)} and src.company_id=any(${uuidArrayParam(p.companyIds)}) and src.attendance_date between ${first}::date and ${last}::date and ${unsentDay} ${p.employees?sql`and ${p.employees}`:sql``}`),row=>row.id);
 if(!candidates.length)return out;
 const employees=await tx.select({employmentId:employment.id,currentCompanyId:employment.companyId,hiredOn:employment.hiredOn,terminatedOn:payrollEmploymentEnd}).from(employment)
  .where(and(eq(employment.tenantId,ctx.tenantId),sql`${employment.id}=any(${uuidArrayParam(candidates)})`));
 const paid=[...(await companyPaidDaysTx(tx,{employees,companyIds:p.companyIds,payPeriod:p.payMonth,from:first,to:last})).values()];
 const periods=await employmentCutOffPeriodsTx(tx,{pairs:paid,payPeriod:p.payMonth,types:['overtime']});
 const spans=paid.flatMap(days=>days.within(periods.get(payrollPairKey(days))!.overtime).flatMap(span=>{const from=p.from&&p.from>span.from?p.from:span.from,to=p.to&&p.to<span.to?p.to:span.to;
  return from<=to?[{employmentId:days.employmentId,companyId:days.companyId,from,to}]:[];}));
 if(!spans.length)return out;
 const dates=(pick:(span:typeof spans[number])=>string)=>sql`${`{${spans.map(pick).join(',')}}`}::date[]`;
 const rows=await tx.execute<{employmentId:string;companyId:string;days:number}>(sql`select w.employment_id::text as "employmentId",w.company_id::text as "companyId",count(*)::int as days
  from unnest(${uuidArrayParam(spans.map(span=>span.employmentId))},${uuidArrayParam(spans.map(span=>span.companyId))},${dates(span=>span.from)},${dates(span=>span.to)}) as w(employment_id,company_id,first_day,last_day)
  join attendance_overtime_source src on src.tenant_id=${ctx.tenantId}::uuid and src.employment_id=w.employment_id and src.company_id=w.company_id and src.attendance_date between w.first_day and w.last_day
  join attendance_overtime_calculation calc on calc.id=src.current_calculation_id where ${unsentDay} group by w.employment_id,w.company_id`);
 for(const row of rows)out.set(payrollPairKey(row),{employmentId:row.employmentId,companyId:row.companyId,days:Number(row.days)});
 return out;
}

/** The same within the time a screen waits. The row rules of the overtime tables are asked again for every date, so for some thousand
 * employees who all work by an Overtime Pattern the answer can take minutes (docs/adr/2027-01-02-attendance-payroll-results-one-reader.md). */
const unsentWithinWaitTx=(tx:Tx,ctx:SessionContext,p:Parameters<typeof attendancePayUnsentTx>[2])=>withinWaitTx(tx,'unsent',part=>attendancePayUnsentTx(part,ctx,p));

/** The same, counted for each company: the warning of Payroll Process and of closing a payroll. Companies without any are left out;
 * `employmentIds` narrows it to the employees a run was asked for. Null when the reader is not HR in every one of these companies: without
 * its cut-off days the check cannot be made, and a payroll partner would be told about the calendar month. An answer that takes too long is
 * an error. The warning says both in words. */
export type AttendancePayUnsentCompany={companyId:string;company:string;employees:number;days:number};
export async function attendancePayUnsentCompanies(ctx:SessionContext,p:{companyIds:readonly string[];payMonth:string;employmentIds?:readonly string[]}):Promise<AttendancePayUnsentCompany[]|null>{
 if(!MONTH.test(p.payMonth)||!p.companyIds.length||!isModuleEnabled(ctx,'attendance'))return [];
 return withAttendanceTenant(ctx,async tx=>{
  const own=await attendancePayCompaniesTx(tx,p.companyIds);if(own.length<new Set(p.companyIds).size)return null;
  const unsent=Map.groupBy((await unsentWithinWaitTx(tx,ctx,{companyIds:own.map(row=>row.id),payMonth:p.payMonth,employees:p.employmentIds?.length?among(p.employmentIds):undefined})).values(),row=>row.companyId);
  return own.flatMap(({id,name})=>{const found=unsent.get(id);return found?[{companyId:id,company:name,employees:found.length,days:found.reduce((sum,one)=>sum+one.days,0)}]:[];});
 },{readOnlySnapshot:true});
}
