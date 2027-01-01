/** 274894d1 — what the page "Replacement public holidays" says above its list: since when public holidays on a rest day move, and how far the
 *  check of existing records is. Reads only; the database answers for the employees the caller administers. */
import {asc,sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import {replacementHolidayPolicy} from '../db/schema';
import {isAdmin} from '../lib/authz-model';
import {todayInKualaLumpur} from '../lib/hr-date';
import {ALWAYS_ON_FROM,alwaysOnSince} from '../lib/holiday-replacement';

export type ReplacementCheck={
 today:string;/** Public holidays from this date move. */since:string;/** The start of every version that was ever saved. */starts:string[];
 /** Employees with a change that is not worked out yet. `failed`: something went wrong; it is tried again. */
 progress:{employees:number;checked:number;failed:number;active:boolean;
  /** The first of the employees somebody has to look at; `unsettled`: how many there are. */
  unsettled:number;attention:{employmentId:string;name:string;code:string|null;error:string|null;days:string[]}[]};
};
type Counts={employees:number;checked:number;failed:number;unsettled:number;attention:ReplacementCheck['progress']['attention']|null};
/** Null for somebody who administers no company. */
export async function replacementCheck(ctx:SessionContext):Promise<ReplacementCheck|null>{
 if(!isAdmin(ctx))return null;
 return withTenant(ctx,async tx=>{
  const versions=await tx.select().from(replacementHolidayPolicy).orderBy(asc(replacementHolidayPolicy.effectiveFrom));
  const [check]=await tx.execute<Counts>(sql`select p.employees,p.checked,p.failed,p.unsettled,
    (select jsonb_agg(jsonb_build_object('employmentId',e.id,'name',person.full_name,'code',e.employee_code,'error',q.last_error,'days',(select coalesce(jsonb_agg(c.value->>'date' order by c.value->>'date'),'[]'::jsonb) from jsonb_array_elements(q.calendar_conflicts) c)) order by q.last_error is null,person.full_name)
      from replacement_holiday_queue q join employment e on e.id=q.employment_id join person on person.id=e.person_id where q.employment_id=any(p.attention)) as attention
   from app.replacement_holiday_check_progress() p`);
  const [employees,checked,failed,unsettled]=[check?.employees,check?.checked,check?.failed,check?.unsettled].map(count=>Number(count??0));
  return {today:todayInKualaLumpur(),since:alwaysOnSince(versions)??ALWAYS_ON_FROM,starts:versions.map(version=>version.effectiveFrom),
   progress:{employees,checked,failed,active:checked+failed<employees,unsettled,attention:check?.attention??[]}};
 });
}
