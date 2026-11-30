/**
 * Board 2f9404ea — WHICH RECORD blocks a termination through a later reporting line.
 *
 * A termination dated before an OPEN administrative reporting line that starts later is refused
 * (ReportingLineAfterTerminationError, core/org.ts terminateEmploymentTx): saving it would leave someone reporting to
 * a person who left before the line began. The line may be the employee's OWN (their Direct Superior changes later)
 * or one where they are the MANAGER (another employee starts reporting to them later). Until this item the refusal
 * named only a date and said "a reporting line for this employee", so HR could not find a line saved in ANOTHER
 * employee's history (production 100805: a joiner whose Direct Superior is 100805 from 16-Nov-2026).
 *
 * This module answers, for every blocking line, what created it:
 *   - hire                 — the line the hire wrote (a reporting-line.set tagged `hired`), or an untagged set that
 *                            starts on the subordinate's hire date (the employee import writes it that way);
 *   - directSuperiorChange — a reporting-line.set carrying any other Movement tag (a Changed Direct Superior event,
 *                            or the Direct Superior leg of a comparison movement);
 *   - correction           — anything else: a Direct Superior period correction or amendment, a hire correction or an
 *                            information correction re-inserted the line under a new id without a set event.
 * The Effective Date is always the line's own valid_from. A recorded_at, a correction date or today is never used.
 *
 * Read-only and set-based, bounded by ONE employee's later lines: one read of the lines (with the other employee's
 * code and the view decision in the same statement), one read of their set events, and at most one name read and
 * one Movement-row read. Another employee's code and name are returned only when the actor may view that employee
 * (app.is_admin_for(company) and app.access_workforce_employment(id,'workforce.view'), evaluated in the statement).
 * The caller owns authorization and locks (terminateEmploymentTx reads after lockOrgReportingTx). It imports only the
 * schema so core/org.ts can use it without an import cycle.
 */
import {and,asc,eq,sql} from 'drizzle-orm';
import type {Tx} from '../db/client';
import {domainEvent,employment,person} from '../db/schema';
import {anyUuid} from '../db/sql-arrays';

export type ReportingLineBlockerRole='own'|'reports';
export type ReportingLineBlockerKind='hire'|'directSuperiorChange'|'correction';
export type ReportingLineBlocker={
 lineId:string;
 /** 'own' — this employee's Direct Superior line; 'reports' — another employee reports to this employee. */
 role:ReportingLineBlockerRole;
 kind:ReportingLineBlockerKind;
 /** The line's start (valid_from): the day the record takes effect. */
 effectiveDate:string;
 /** The other employee (the subordinate for 'reports', the Direct Superior for 'own'). Null when the actor may not view them. */
 otherEmploymentId:string|null;
 otherCode:string|null;
 otherName:string|null;
 /** False when the other employee is outside what the actor may view: no id, code or name is disclosed. */
 otherVisible:boolean;
 /** 'own' + 'directSuperiorChange': the Employment History row that recorded it (its row id), when known. */
 movementId:string|null;
};

/** At most this many blockers are read and named; `total` still counts every one. */
export const REPORTING_LINE_BLOCKER_LIMIT=50;

type Rec=Record<string,unknown>;
const obj=(value:unknown):Rec=>value&&typeof value==='object'&&!Array.isArray(value)?value as Rec:{};
const str=(value:unknown):string|null=>typeof value==='string'&&value?value:null;

export type ReportingLineSetEvent={id:string;aggregateId:string;payload:unknown;sequence:number};
/** Pure: the creator of one line from its set events (any order) and the subordinate's hire date. */
export function reportingLineBlockerKind(effectiveDate:string,subordinateHiredOn:string|null,events:readonly ReportingLineSetEvent[]):{kind:ReportingLineBlockerKind;event:ReportingLineSetEvent|null}{
 const ordered=[...events].sort((a,b)=>b.sequence-a.sequence);
 const tagged=ordered.find(e=>str(obj(obj(e.payload).movement).type)!==null);
 if(tagged)return {kind:str(obj(obj(tagged.payload).movement).type)==='hired'?'hire':'directSuperiorChange',event:tagged};
 if(ordered.length&&subordinateHiredOn!==null&&effectiveDate===subordinateHiredOn)return {kind:'hire',event:ordered[0]};
 return {kind:'correction',event:null};
}

type LineRow={lineId:string;effectiveDate:string;role:ReportingLineBlockerRole;otherId:string|null;otherCode:string|null;subordinateHiredOn:string|null;canView:boolean;total:number};

/** Every open administrative line involving `employmentId` that starts after `after`, earliest first (then by the
 *  other employee's code), with what created it. `total` counts all of them; at most REPORTING_LINE_BLOCKER_LIMIT are returned. */
export async function reportingLineBlockersTx(tx:Tx,tenantId:string,employmentId:string,after:string):Promise<{blockers:ReportingLineBlocker[];total:number}>{
 const rows=Array.from(await tx.execute<LineRow>(sql`
  select rl.id as "lineId", rl.valid_from::text as "effectiveDate",
   case when rl.subordinate_employment_id = ${employmentId}::uuid then 'own' else 'reports' end as role,
   other.id as "otherId", other.employee_code as "otherCode", sub.hired_on::text as "subordinateHiredOn",
   coalesce(other.id is not null and app.is_admin_for(other.company_id) and app.access_workforce_employment(other.id,'workforce.view'), false) as "canView",
   (count(*) over ())::int as total
  from reporting_line rl
  left join employment other on other.tenant_id = rl.tenant_id
   and other.id = case when rl.subordinate_employment_id = ${employmentId}::uuid then rl.manager_employment_id else rl.subordinate_employment_id end
  left join employment sub on sub.tenant_id = rl.tenant_id and sub.id = rl.subordinate_employment_id
  where rl.tenant_id = ${tenantId}::uuid and rl.line_type = 'administrative' and rl.valid_to is null and rl.superseded_at is null
   and rl.valid_from > ${after}::date
   and (rl.manager_employment_id = ${employmentId}::uuid or rl.subordinate_employment_id = ${employmentId}::uuid)
  order by rl.valid_from, other.employee_code nulls last, rl.id
  limit ${REPORTING_LINE_BLOCKER_LIMIT}`));
 if(!rows.length)return {blockers:[],total:0};
 const lineIds=rows.map(r=>r.lineId);
 const events:ReportingLineSetEvent[]=await tx.select({id:domainEvent.id,aggregateId:domainEvent.aggregateId,payload:domainEvent.payload,sequence:domainEvent.sequence})
  .from(domainEvent).where(and(eq(domainEvent.tenantId,tenantId),eq(domainEvent.aggregateType,'reporting-line'),eq(domainEvent.eventType,'reporting-line.set'),anyUuid(domainEvent.aggregateId,lineIds)))
  .orderBy(asc(domainEvent.sequence));
 const byLine=new Map<string,ReportingLineSetEvent[]>();
 for(const e of events)byLine.set(e.aggregateId,[...(byLine.get(e.aggregateId)??[]),e]);
 const visibleIds=[...new Set(rows.filter(r=>r.canView&&r.otherId).map(r=>r.otherId!))];
 const names=visibleIds.length?await tx.select({id:employment.id,name:person.fullName}).from(employment)
  .innerJoin(person,and(eq(person.id,employment.personId),eq(person.tenantId,employment.tenantId)))
  .where(and(eq(employment.tenantId,tenantId),anyUuid(employment.id,visibleIds))):[];
 const nameById=new Map(names.map(n=>[n.id,n.name]));
 const resolved=rows.map(r=>({row:r,...reportingLineBlockerKind(r.effectiveDate,r.subordinateHiredOn,byLine.get(r.lineId)??[])}));
 // The Employment History row of an own Changed Direct Superior: the set event itself when it is the movement's
 // primary leg, otherwise the primary leg of the same movement group (one read, this employee's events only).
 const groups=[...new Set(resolved.filter(x=>x.row.role==='own'&&x.kind==='directSuperiorChange'&&x.event&&obj(obj(x.event.payload).movement).secondary===true)
  .map(x=>str(obj(obj(x.event!.payload).movement).groupId)).filter((g):g is string=>g!==null))];
 const primaryByGroup=new Map<string,string>();
 if(groups.length){
  const primaries=Array.from(await tx.execute<{id:string;groupId:string}>(sql`
   select distinct on (payload->'movement'->>'groupId') id, payload->'movement'->>'groupId' as "groupId"
   from domain_event
   where tenant_id = ${tenantId}::uuid and subject_employment_id = ${employmentId}::uuid
    and payload->'movement'->>'groupId' in (${sql.join(groups.map(g=>sql`${g}`),sql`, `)})
    and coalesce(payload->'movement'->>'secondary','false') <> 'true'
   order by payload->'movement'->>'groupId', sequence`));
  for(const p of primaries)primaryByGroup.set(p.groupId,p.id);
 }
 const blockers=resolved.map(({row:r,kind,event}):ReportingLineBlocker=>{
  const tag=event?obj(obj(event.payload).movement):{};
  const movementId=r.role==='own'&&kind==='directSuperiorChange'&&event
   ?tag.secondary===true?primaryByGroup.get(str(tag.groupId)??'')??null:event.id:null;
  const visible=r.canView&&!!r.otherId;
  return {lineId:r.lineId,role:r.role,kind,effectiveDate:r.effectiveDate,
   otherEmploymentId:visible?r.otherId:null,otherCode:visible?r.otherCode:null,otherName:visible?nameById.get(r.otherId!)??null:null,
   otherVisible:visible,movementId};
 });
 return {blockers,total:rows[0].total};
}
