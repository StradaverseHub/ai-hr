/** Board cd72cebb — saving a Schedule Group's Overtime Setting, and what follows from it. The setting itself has one writer
 * (core/attendance-overtime-setting.ts). A waiting auto pre-planned overtime plan is bound to the setting it was filed under
 * (docs/adr/2026-12-22-auto-preplanned-overtime.md, decision 11), so once the save has committed a background run files those
 * plans again. The save never depends on that run: the nightly one does the same work. */
import type {SessionContext,Tx} from '../../db/client';
import {startAutoPreplannedAfterRuleChange} from '../../core/attendance-auto-overtime';
import {saveScheduleGroupOvertimeSetting as saveSetting,type ScheduleOvertimeSettingSaveResult} from '../../core/attendance-overtime-setting';

/** A caller-owned transaction (Add Schedule Group) starts nothing: nobody is in a new group yet, so no plan is bound to it. */
export async function saveScheduleGroupOvertimeSetting(ctx:SessionContext,p:Parameters<typeof saveSetting>[1],existingTx?:Tx):Promise<ScheduleOvertimeSettingSaveResult>{
 const saved=await saveSetting(ctx,p,existingTx);
 if(!existingTx)await startAutoPreplannedAfterRuleChange(ctx);
 return saved;
}
