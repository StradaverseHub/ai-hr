/** Board cd72cebb — the two ways a company's dated Overtime Setting changes, and what follows from either: a save of a Schedule
 * Group's Overtime Setting (core/attendance-overtime-setting.ts), and the switch-over of a company's overtime rules to Overtime
 * Patterns (core/overtime-rules-switch.ts, board 94b2edd0). Each keeps its one writer. A waiting auto pre-planned overtime plan is
 * bound to the setting it was filed under (docs/adr/2026-12-22-auto-preplanned-overtime.md, decision 11), so once the change has
 * committed a background run files those plans again. The change never depends on that run: the nightly one does the same work. */
import type {SessionContext,Tx} from '../../db/client';
import {startAutoPreplannedAfterRuleChange} from '../../core/attendance-auto-overtime';
import {saveScheduleGroupOvertimeSetting as saveSetting,type ScheduleOvertimeSettingSaveResult} from '../../core/attendance-overtime-setting';
import {switchOvertimeRules as switchRules} from '../../core/overtime-rules-switch';

/** A caller-owned transaction (Add Schedule Group) starts nothing: nobody is in a new group yet, so no plan is bound to it. */
export async function saveScheduleGroupOvertimeSetting(ctx:SessionContext,p:Parameters<typeof saveSetting>[1],existingTx?:Tx):Promise<ScheduleOvertimeSettingSaveResult>{
 const saved=await saveSetting(ctx,p,existingTx);
 if(!existingTx)await startAutoPreplannedAfterRuleChange(ctx);
 return saved;
}
/** The switch writes a new revision for every Schedule Group of the company, so the plans from its start date are outdated too. */
export async function switchOvertimeRules(ctx:SessionContext,p:Parameters<typeof switchRules>[1]):ReturnType<typeof switchRules>{
 const switched=await switchRules(ctx,p);
 await startAutoPreplannedAfterRuleChange(ctx);
 return switched;
}
