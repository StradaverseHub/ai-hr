/** Reward Desk v42 Budget (board efe64e48, stage 4; docs/adr/2026-11-30-reward-desk-offcycle-analytics-budget.md).
 * Pure shapes and sums for the Budget page. Every amount is an engine output (packs/rewards/engine.ts PlanBudget) of
 * one company review; this module only adds companies together and classifies a bonus utilisation against the
 * review's own Limit Controls (pool cap and under-use), as v42 budAll does. No database, no model. */
import {sum,type PlanBudget} from './engine';

export type RewardBudgetPlan={
 people:number;payrollCents:number;pools:[number,number,number];used:[number,number,number];
 bonusPoolCents:number;standardBonusCents:number;increasesCents:number;reductionsCents:number;lumpCents:number;bonusUsedCents:number;
};
export type RewardBudgetBand='warn'|'ok'|'exc'|'block';
export type RewardBudgetRow={
 unitId:string;companyId:string;company:string;businessUnitId:string;businessUnit:string;exempt:boolean;
 /** The review's Limit Controls: bonus under-use and pool cap, in basis points of the pool. */
 underUseBp:number;poolCapBp:number;
 standard:RewardBudgetPlan;h:RewardBudgetPlan|null;
 /** The review's own salary pool percentages (basis points of eligible payroll), merit · promotion · special. */
 standardPoolBp:[number,number,number];hPoolBp:[number,number,number];
};
export type RewardBudget={
 allowed:boolean;year:number|null;cycle:string|null;snapshot:string|null;
 businessUnits:{id:string;label:string;companies:number}[];businessUnit:string|null;
 companies:{id:string;label:string;people:number|null}[];company:string|null;
 rows:RewardBudgetRow[];
 /** Companies in the selection whose budget is withheld: a restricted record the viewer may not see, or an uploaded review. */
 withheld:{company:string;reason:'restricted'|'uploaded'}[];
 preparing:{unitId:string;company:string;expectedRelease:string|null}[];
};

export function rewardBudgetPlan(b:PlanBudget,people:number):RewardBudgetPlan{
 const three=(v:readonly number[]):[number,number,number]=>[v[0]??0,v[1]??0,v[2]??0];
 return {people,payrollCents:b.payrollCents,pools:three(b.pools),used:three(b.used),bonusPoolCents:b.bonusPoolCents,standardBonusCents:b.standardBonusCents,
  increasesCents:b.increasesCents,reductionsCents:b.reductionsCents,lumpCents:b.lumpCents,bonusUsedCents:b.bonusUsedCents};
}
export const emptyRewardBudgetPlan=():RewardBudgetPlan=>({people:0,payrollCents:0,pools:[0,0,0],used:[0,0,0],bonusPoolCents:0,standardBonusCents:0,increasesCents:0,reductionsCents:0,lumpCents:0,bonusUsedCents:0});
/** Several companies' figures for one plan, added together (integer cents). */
export function addRewardBudgetPlans(plans:readonly RewardBudgetPlan[]):RewardBudgetPlan{
 const pick=(f:(p:RewardBudgetPlan)=>number)=>sum(plans.map(f));
 return {people:pick(p=>p.people),payrollCents:pick(p=>p.payrollCents),pools:[0,1,2].map(i=>pick(p=>p.pools[i])) as [number,number,number],
  used:[0,1,2].map(i=>pick(p=>p.used[i])) as [number,number,number],bonusPoolCents:pick(p=>p.bonusPoolCents),standardBonusCents:pick(p=>p.standardBonusCents),
  increasesCents:pick(p=>p.increasesCents),reductionsCents:pick(p=>p.reductionsCents),lumpCents:pick(p=>p.lumpCents),bonusUsedCents:pick(p=>p.bonusUsedCents)};
}
export const rewardBudgetPoolTotal=(p:RewardBudgetPlan)=>sum(p.pools);
export const rewardBudgetUsedTotal=(p:RewardBudgetPlan)=>sum(p.used);
/** Display share (0..n), null when the whole is zero. */
export const rewardBudgetShare=(part:number,whole:number)=>whole>0?part/whole:null;
/** v42 budAll: under the under-use line amber, up to the pool cap green, over it purple when the company is exempt, else red. */
export function rewardBudgetBand(usedCents:number,poolCents:number,underUseBp:number,poolCapBp:number,exempt:boolean):RewardBudgetBand{
 const used=BigInt(usedCents)*BigInt(10000),pool=BigInt(poolCents);
 if(poolCents<=0)return usedCents>0?(exempt?'exc':'block'):'warn';
 if(used<pool*BigInt(underUseBp))return 'warn';
 if(used<=pool*BigInt(poolCapBp))return 'ok';
 return exempt?'exc':'block';
}
/** One common value across rows, or null when they differ (the plan heading shows the pool percentages only then). */
export function rewardBudgetCommonPools(rows:readonly [number,number,number][]):[number,number,number]|null{
 if(!rows.length)return null;
 const first=rows[0];
 return rows.every(r=>r[0]===first[0]&&r[1]===first[1]&&r[2]===first[2])?first:null;
}
