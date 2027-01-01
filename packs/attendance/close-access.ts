/** Board 77cc26d7, step 2 — who may close attendance and who may unlock it, company by company. Two things are needed in a company: the
 * permission (attendance.close or attendance.unlock, adjustable per company) and an HR administrator role there, which the database asks for
 * again on every write. So an HR Admin role counts only in the companies it was given for. */
import type {SessionContext,Tx} from '../../db/client';
import {companiesWithPermissionTx} from '../../core/attendance-on-behalf-permission';
import {isModuleEnabled} from '../../core/entitlements';

export class AttendanceCloseRefused extends Error{
 constructor(readonly reason:'permission'|'range'|'selection'|'reason'|'check_expired'|'check_unfinished'|'payroll_closed'|'nothing'|'busy',message:string){super(message);this.name='AttendanceCloseRefused';}
}
export async function attendanceCloseCompaniesTx(tx:Tx,ctx:SessionContext,purpose:'close'|'unlock'):Promise<Set<string>>{
 const permitted=await companiesWithPermissionTx(tx,ctx,purpose==='close'?'attendance.close':'attendance.unlock',['hr_admin','super_admin']);
 return new Set(permitted.filter(id=>isModuleEnabled(ctx,'attendance',id)));
}
export async function assertMayCloseTx(tx:Tx,ctx:SessionContext,companyIds:readonly string[]):Promise<void>{
 const allowed=await attendanceCloseCompaniesTx(tx,ctx,'close');
 if(!companyIds.length||companyIds.some(id=>!allowed.has(id)))throw new AttendanceCloseRefused('permission','You may not close attendance for one of these companies.');
}
