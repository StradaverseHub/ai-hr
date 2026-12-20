/** Board f156ce40 (Reward Desk v42 Access · Role permissions): the existing permission catalogue
 * (packs/rewards/access-policy-model.ts, mirrored in SQL) laid out as v42 does it — one column per role in v42's order,
 * rows grouped by process. Presentation only: rows, defaults, options and locks are unchanged. */
import {permissionRows,type RewardAccessRole,type RewardCapability} from '@/packs/rewards/access-policy-model';

/** v42 column order (Company CEO, BU CEO, Group Rewards, CTRO, Executive Chairman, PBP team, Payroll), then the two AIHR
 * seats v42 has no column for (the BU CEO's authorised proxy and the company HR administrator). */
export const V42_ROLE_ORDER:readonly RewardAccessRole[]=['bu','bg','gr','ctro','ec','pbp','payroll','proxy_bg','hr_admin','er_contact'];
export const V42_ROLE_INITIALS:Record<RewardAccessRole,string>={bu:'CO',bg:'BU',gr:'GR',ctro:'CT',ec:'EC',pbp:'PB',payroll:'PY',proxy_bg:'PX',hr_admin:'HR',er_contact:'ER'};
export const V42_GROUPS=[
 {key:'scopeRoute',rows:['scope','route']},
 {key:'apps',rows:['review.view','offcycle.view','budget.view','approvals.view','datacentre.view','rules.view','activity.view','analytics.view','approvalmatrix.view','promotions.view']},
 {key:'yearEnd',rows:['figures.edit','review.decide','review.batch','override.annual','cases.decide','notes.add','senior.manage','restricted.view']},
 {key:'offcycle',rows:['offcycle.raise','offcycle.decide','override.midyear']},
 {key:'configuration',rows:['readiness.manage','plans.manage','pat.manage','salary.view','bonus.view','limits.view','eligibility.manage','access.manage']},
 {key:'data',rows:['data.check','snapshot.refresh','ercases.manage']},
 {key:'governance',rows:['own.never','audit.always']},
] as const satisfies readonly {key:string;rows:readonly RewardCapability[]}[];
/** Message key of a row's v42 label (rewardDeskAccess.rows.<key>). */
export const v42RowKey=(capability:string)=>capability.replace(/\./g,'_');
/** Every catalogue row the grid shows sits in exactly one group (checked by test/reward-desk-limits-model.test.ts). */
export const v42GroupedRows=()=>V42_GROUPS.flatMap(g=>g.rows as readonly string[]).filter(id=>permissionRows.some(r=>r.id===id));
