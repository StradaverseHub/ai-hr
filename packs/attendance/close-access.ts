/** Board 77cc26d7, step 2 — who may close attendance and who may unlock it, company by company. Two things are needed in a company: the
 * permission (attendance.close or attendance.unlock, adjustable per company) and an HR administrator role there, which the database asks for
 * again on every write. So an HR Admin role counts only in the companies it was given for. */
import type {SessionContext,Tx} from '../../db/client';
import {companiesWithPermissionsTx} from '../../core/attendance-on-behalf-permission';
import {isModuleEnabled} from '../../core/entitlements';
import type {AttendanceCloseRefusal} from '../../lib/attendance-close';

/** `dates`: the dates the refusal is about, where the sentence of a screen names them. */
export class AttendanceCloseRefused extends Error{
 constructor(readonly reason:AttendanceCloseRefusal,message:string,readonly dates:readonly string[]=[]){super(message);this.name='AttendanceCloseRefused';}
}
/** Both answers from one statement. */
export async function attendanceCloseAccessTx(tx:Tx,ctx:SessionContext):Promise<{close:Set<string>;unlock:Set<string>}>{
 const permitted=await companiesWithPermissionsTx(tx,ctx,['attendance.close','attendance.unlock'],['hr_admin','super_admin']);
 const at=(ids:readonly string[])=>new Set(ids.filter(id=>isModuleEnabled(ctx,'attendance',id)));
 return {close:at(permitted.get('attendance.close')!),unlock:at(permitted.get('attendance.unlock')!)};
}
export const attendanceCloseCompaniesTx=async(tx:Tx,ctx:SessionContext,purpose:'close'|'unlock'):Promise<Set<string>>=>(await attendanceCloseAccessTx(tx,ctx))[purpose];
export async function assertMayCloseTx(tx:Tx,ctx:SessionContext,companyIds:readonly string[]):Promise<void>{
 const allowed=await attendanceCloseCompaniesTx(tx,ctx,'close');
 if(!companyIds.length||companyIds.some(id=>!allowed.has(id)))throw new AttendanceCloseRefused('permission','You may not close attendance for one of these companies.');
}
