/** What the admin report reads for an administrator whose role covers part of a group-wide cycle, and its 360 count for everyone. The database functions (20021) pick the
 * people and hand over counts and yes or no; the wording of each stage stays with progress-model.ts, as for everyone else. */
import {sql} from 'drizzle-orm';
import type {Tx} from '../../../db/client';
import type {AdminReportData,AdminReportParams} from './admin-report-model';
import type {KPI,Policy} from './model';
import {assessmentProgress} from './progress-model';

export async function scopedProgressTx(tx:Tx,cycleId:string,policy:Policy,module:Exclude<NonNullable<AdminReportParams['module']>,'f360'>):Promise<NonNullable<AdminReportData['progress']>>{
 const rows=await tx.execute<{name:string;code:string|null;company:string;group_name:string;department:string;grade:string|null;lines:{setting:KPI['setting']|null;checkedIn:boolean|null}[];performance_confirmed:boolean;results_submitted:boolean;competency_status:string;competency_count:number;calibration:'none'|'draft'|'locked'}>(sql`select * from app.onehr_report_progress(${cycleId}::uuid)`);
 return rows.flatMap(r=>{
  // This report has no 360 or Career Plan column here, so neither is read: those two cells stay unasked.
  const cell=assessmentProgress({kpis:r.lines.map(l=>({setting:l.setting??undefined,checkIn:l.checkedIn||undefined})),performanceConfirmed:r.performance_confirmed,resultsSubmitted:r.results_submitted,competencyStatus:r.competency_status,competencyCount:r.competency_count,panelCount:0,panelSubmitted:0,calibration:r.calibration,planStatus:null,grade:r.grade,policy})[module];
  return cell?[{name:r.name,code:r.code,company:r.company,group:r.group_name,department:r.department,cell}]:[];
 });
}

/** Rating tasks by assessor. Open tasks count, and the people rated are never named. */
export async function scopedAssessorsTx(tx:Tx,cycleId:string):Promise<NonNullable<AdminReportData['assessors']>>{
 const rows=await tx.execute<{name:string;code:string|null;company:string;group_name:string;department:string;assigned:number;done:number}>(sql`select * from app.onehr_report_assessors(${cycleId}::uuid)`);
 return rows.map(r=>({name:r.name,code:r.code,company:r.company,group:r.group_name,department:r.department,assigned:r.assigned,done:r.done}));
}
