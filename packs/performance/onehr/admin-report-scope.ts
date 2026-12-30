/** What the admin report reads for an administrator who covers part of a group-wide cycle. The database functions (19853) pick the
 * people and hand over counts and yes or no; the wording of each stage stays with progress-model.ts, as for everyone else. */
import {sql} from 'drizzle-orm';
import type {Tx} from '../../../db/client';
import type {AdminReportData,AdminReportParams} from './admin-report-model';
import type {KPI,Policy} from './model';
import {assessmentProgress} from './progress-model';

type Unit={id:string;name:string;group:string};
const unitsById=(companies:readonly Unit[])=>new Map(companies.map(c=>[c.id,c]));

export async function scopedProgressTx(tx:Tx,cycleId:string,base:{policy:Policy;companies:readonly Unit[]},module:Exclude<NonNullable<AdminReportParams['module']>,'f360'>):Promise<NonNullable<AdminReportData['progress']>>{
 const units=unitsById(base.companies);
 const rows=await tx.execute<{name:string;code:string|null;company_id:string;department:string;grade:string|null;lines:{setting:KPI['setting']|null;checkedIn:boolean|null}[];performance_confirmed:boolean;results_submitted:boolean;competency_status:string;competency_count:number;calibration:'none'|'draft'|'locked'}>(sql`select * from app.onehr_report_progress(${cycleId}::uuid)`);
 return rows.flatMap(r=>{
  const unit=units.get(r.company_id);if(!unit)return [];
  // This report has no 360 or Career Plan column here, so neither is read: those two cells stay unasked.
  const cell=assessmentProgress({kpis:r.lines.map(l=>({setting:l.setting??undefined,checkIn:l.checkedIn||undefined})),performanceConfirmed:r.performance_confirmed,resultsSubmitted:r.results_submitted,competencyStatus:r.competency_status,competencyCount:r.competency_count,panelCount:0,panelSubmitted:0,calibration:r.calibration,planStatus:null,grade:r.grade,policy:base.policy})[module];
  return cell?[{name:r.name,code:r.code,company:unit.name,group:unit.group,department:r.department,cell}]:[];
 });
}

/** Rating tasks by assessor. A 360 that is still open is not counted. */
export async function scopedAssessorsTx(tx:Tx,cycleId:string,companies:readonly Unit[]):Promise<NonNullable<AdminReportData['assessors']>>{
 const units=unitsById(companies);
 const rows=await tx.execute<{name:string;code:string|null;company_id:string;department:string;assigned:number;done:number}>(sql`select * from app.onehr_report_assessors(${cycleId}::uuid)`);
 return rows.flatMap(r=>{const unit=units.get(r.company_id);return unit?[{name:r.name,code:r.code,company:unit.name,group:unit.group,department:r.department,assigned:r.assigned,done:r.done}]:[];});
}
