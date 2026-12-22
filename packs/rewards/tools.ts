/**
 * The Rewards pack's tool contracts (AI-native rebuild, phase 4 slice P4-2 — docs/adr/2026-12-14-ai-native-rebuild.md).
 *
 * One read, through the owner a current screen renders: `pendingRewardReviews`, the Rewards card of Approvals
 * (/approvals), which lists the reward reviews waiting at the caller's own approval step. The owner answers as the
 * caller, and the database decides what waits for whom (`app.reward_roles`: a review at the BG CEO, Group Rewards, CTRO
 * or Executive Chairman step is listed only for the person who holds that step on it), under the Rewards module gate
 * and row-level security. The companies are the caller's own company list, as the Approvals page passes it
 * (`allowedCompanies`, the page's own scope when no company is picked).
 *
 * rewards.reviews_waiting gives where each review stands and when its step is due, nothing about pay. Rewards is pay,
 * so no salary, increase, bonus, budget, band, rating, recommendation, typed justification or return reason is read
 * or sent: the owner selects none of them, and the contract declares only the fields below. The business unit, the
 * review cycle and the company are company wording, held (`minimum`) and screened as sensitive labels; the due date
 * is held. The step, the kind of review, whether the step is overdue and the count are sent as written.
 *
 * Every other function of the facade is pending (test/tool-contract-coverage/rewards-pending.json) or marked internal
 * below by name. Server-only, like `./service`; packs/register-tools.ts is the one importer.
 */
import {z} from 'zod';
import {allowedCompanies} from '../../core/read';
import {defineTool,registerPackTools,type ToolContract,type ToolField,type ToolInternalRule} from '../../core/tool-contract';
import type {DisclosureClass,FieldType} from '../../core/semantic-model/types';
import {todayInKualaLumpur} from '../../lib/hr-date';
import {pendingRewardReviews} from './service';

const f=(name:string,type:FieldType,disclosure:DisclosureClass,meaning:string,extra:Partial<Pick<ToolField,'values'|'of'|'screen'>>={}):ToolField=>
 ({name,type,disclosure,meaning,...extra});

/** The kinds of reward review: the annual review, an ad hoc off-cycle request and a company's mid-year set. */
export const REWARD_REVIEW_KINDS=Object.freeze(['annual','adhoc','midyear'] as const);
/** The approval steps the owner lists: BG CEO, Group Rewards, CTRO and Executive Chairman. */
export const REWARD_APPROVAL_STEPS=Object.freeze(['bg','gr','ctro','ec'] as const);
/** The most reviews rewards.reviews_waiting lists. */
export const REVIEWS_WAITING_MAX=50;

const ISO_DATE=/^\d{4}-\d{2}-\d{2}$/;
const dateOf=(value:unknown):string|null=>typeof value==='string'&&ISO_DATE.test(value)?value:null;
const textOf=(value:unknown):string=>typeof value==='string'?value:'';

type WaitingRow=Readonly<{kind:string;status:string;name:string|null;cycle:string|null;company?:string|null;due?:string|null}>;
/** The owner's rows as rewards.reviews_waiting describes them, in the owner's order (oldest first), at most
 * REVIEWS_WAITING_MAX. "Overdue" is counted from the HR date: every listed review still waits at its step. */
export function reviewsWaiting(rows:readonly WaitingRow[],today:string){
 return {reviews:rows.slice(0,REVIEWS_WAITING_MAX).map(row=>{
  const dueOn=dateOf(row.due);
  return {kind:row.kind,stage:row.status,businessUnit:textOf(row.name),cycle:textOf(row.cycle),company:textOf(row.company),dueOn,
   overdue:dueOn!==null&&dueOn<today};
 }),waiting:rows.length};
}

const waitingReviews=defineTool({
 name:'rewards.reviews_waiting',pack:'rewards',effect:'read',
 purpose:'The reward reviews waiting at the caller\'s own approval step, as the Rewards card of Approvals lists them: each review\'s kind, step, business unit, cycle, company and step due date, oldest first, at most fifty. No pay, budget, recommendation, person or typed reason.',
 owner:'packs/rewards/service.ts#pendingRewardReviews',ownerFunction:pendingRewardReviews,
 input:z.strictObject({}),
 call:async(owner,ctx)=>{
  const companyIds=(await allowedCompanies(ctx)).map(company=>company.id);
  return reviewsWaiting(await owner(ctx,companyIds),todayInKualaLumpur());
 },
 output:{shape:'object',audience:'assigned_approver',fields:[
  f('reviews','list','full','The reviews waiting at the caller\'s step, oldest first, at most fifty.',{of:[
   f('kind','enum','full','The annual review, an ad hoc off-cycle request or a company\'s mid-year set.',{values:REWARD_REVIEW_KINDS}),
   f('stage','enum','full','The approval step it waits at: BG CEO, Group Rewards, CTRO or Executive Chairman.',{values:REWARD_APPROVAL_STEPS}),
   f('businessUnit','label','minimum','The business unit under review, as the company names it.',{screen:'sensitive_label'}),
   f('cycle','label','minimum','The review cycle, as the company names it.',{screen:'sensitive_label'}),
   f('company','label','minimum','The company of the review.',{screen:'sensitive_label'}),
   f('dueOn','date','minimum','When the step is due, from the company\'s reward calendar, or none.'),
   f('overdue','boolean','full','Whether the step\'s due date has passed.')]}),
  f('waiting','integer','full','How many reviews wait at the caller\'s step in all.')]},
});

export const REWARDS_TOOLS:readonly ToolContract[]=Object.freeze([waitingReviews]);

/** Facade functions that are not tools, by name with the reason (see LEAVE_TOOL_INTERNAL): there is no pattern form. */
export const REWARDS_TOOL_INTERNAL:readonly ToolInternalRule[]=Object.freeze([
 {reason:'A query fragment or its reader for the shared task bundle (core/account-task-bundle.ts); it is not a read on its own.',names:[
  'pendingRewardTasksBundleSql','pendingRewardTasksFromBundle']},
]);

registerPackTools({pack:'rewards',contracts:REWARDS_TOOLS,internal:REWARDS_TOOL_INTERNAL});
