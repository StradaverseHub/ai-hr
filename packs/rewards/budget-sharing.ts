/** Board 189d139a (plan revision 1): budget sharing within a Business Unit. docs/adr/2026-12-14-reward-budget-sharing.md.
 *
 * Two owners, both reached only through the SECURITY DEFINER functions of migration 9110:
 *  - the exemption (reward_budget_sharing and its companies and attachments): Configuration › Exemptions, Limit Controls
 *    edit authority (Group Rewards, CTRO and HR Admin (Rewards) with whole-group full set-up). Each change goes through
 *    the configuration change seam (preview summary and digest, "Review before saving", change log area 'exemption');
 *  - the transfers (reward_budget_transfer and its event history): Team Review, raised or reversed by the BU CEO, Group
 *    Rewards or CTRO, approved or returned by Group Rewards.
 *
 * Money rule (the brief's step 4): a command first takes the Business Unit's transfer lock and share-locks both reviews
 * (app.reward_budget_transfer_lock), then works out both companies' budgets with the deterministic engine
 * (rewardUnitBudgetsTx, the set-based reader) and refuses any amount above the giving company's surplus
 * (rewardTransferAvailable). Two transfers can therefore never spend the same surplus, and no review figure can change
 * while one is being checked. The command definer rechecks every non-money rule and records the before and after
 * balances of both companies in the transfer's history. No model and no browser value takes part. */
import 'server-only';
import {sql} from 'drizzle-orm';
import {z} from 'zod';
import type {SessionContext,Tx} from '../../db/client';
import {withRewardsTenant} from '../../core/module-gate';
import {setupLock,setupReadTenant,setupTenant} from './setup-data';
import {RewardSetupError} from './setup-model';
import {assertRewardConfigReviewed,recordRewardConfigChangeTx,rewardConfigLines,rewardConfigSummary,rewardConfigSummaryDigest,rewardConfigDigest} from './config-change';
import {rewardLimitControlsAccessTx,type RewardExemptionPage} from './limit-controls';
import {RewardError,rewardUnitBudgetsTx} from './service';
import {assertRewardWritableTx} from './access-policy';
import {
 REWARD_TRANSFER_MAX_CENTS,rewardTransferAvailable,rewardTransferBudgets,rewardTransferInputProblem,rewardTransferPlans,rewardTransferPools,rewardUnitTransfersFrom,
 type RewardTransferBudget,type RewardTransferPlan,type RewardTransferPool,type RewardUnitTransfer,
} from './budget-sharing-model';
import type {PlanBudget} from './engine';

/* ---------- Configuration › Exemptions: the "Budget sharing within Business Unit" type ---------- */

export type RewardBudgetSharingCompany={id:string;name:string;status:string;released:boolean};
export type RewardBudgetSharingUnit={id:string;name:string;code:string;companies:RewardBudgetSharingCompany[]};
export type RewardBudgetSharingEvidence={id:string;name:string;mime:string;size:number};
export type RewardBudgetSharingRow={id:string;businessUnitId:string;salary:boolean;bonus:boolean;companies:string[];approvedBy:string;approvalDate:string;
 approvalReference:string;reason:string;active:boolean;revision:number;changedAt:string;changedBy:string|null;evidence:RewardBudgetSharingEvidence[]};
export type RewardBudgetSharingSection={businessUnits:RewardBudgetSharingUnit[];rows:RewardBudgetSharingRow[]};
/** The page's sharing section (null when the database has not yet applied migration 9110, or the reader has no access). */
export function rewardBudgetSharingOf(page:RewardExemptionPage|null):RewardBudgetSharingSection|null{
 const value=page?.sharing;
 if(!value||typeof value!=='object')return null;
 return {businessUnits:Array.isArray(value.businessUnits)?value.businessUnits.map(b=>({...b,companies:Array.isArray(b.companies)?b.companies:[]})):[],
  rows:Array.isArray(value.rows)?value.rows.map(r=>({...r,companies:Array.isArray(r.companies)?r.companies.map(String):[],evidence:Array.isArray(r.evidence)?r.evidence:[]})):[]};
}

const sharingSchema=z.object({cycleId:z.uuid(),businessUnitId:z.uuid(),active:z.boolean(),salary:z.boolean().default(false),bonus:z.boolean().default(false),
 companyIds:z.array(z.uuid()).max(500).default([]),approvedBy:z.string().max(400).default(''),approvalDate:z.iso.date().nullable().default(null),
 approvalReference:z.string().max(400).default(''),reason:z.string().max(4000).default(''),expectedRevision:z.number().int().min(0),
 summaryDigest:rewardConfigDigest.nullable().optional()}).strict();
type SharingInput=z.output<typeof sharingSchema>;

async function sharingPageTx(tx:Tx,cycleId:string){
 const [page]=await tx.execute<{value:RewardExemptionPage|null}>(sql`select app.reward_budget_exemption_page(${cycleId}::uuid) as value`);
 const value=page?.value??null;
 if(!value||value.access!=='edit')throw new RewardSetupError('forbidden','Exemptions are not available to you.');
 if(value.cycle?.id!==cycleId)throw new RewardSetupError('invalid','Choose a year-end cycle.');
 const sharing=rewardBudgetSharingOf(value);
 if(!sharing)throw new RewardSetupError('invalid','Budget sharing is not available yet.');
 return {page:value,sharing};
}
const budgetsLabel=(salary:boolean,bonus:boolean)=>salary&&bonus?'Salary increase and bonus':salary?'Salary increase':bonus?'Bonus':'None';
/** The decision as the change log keeps it: one line per field that changes, never a pay figure. */
async function sharingSummaryTx(tx:Tx,p:SharingInput){
 const {page,sharing}=await sharingPageTx(tx,p.cycleId);
 const unit=sharing.businessUnits.find(b=>b.id===p.businessUnitId);
 if(!unit)throw new RewardSetupError('invalid','This Business Unit has no year-end reviews of two or more companies in this cycle.');
 const before=sharing.rows.find(r=>r.businessUnitId===p.businessUnitId)??null;
 if((before?.revision??0)!==p.expectedRevision)throw new RewardSetupError('changed','The exemptions changed. Reload before saving.');
 const names=new Map(unit.companies.map(c=>[c.id,c.name]));
 const companies=[...new Set(p.companyIds)].sort();
 if(p.active){
  if(!p.salary&&!p.bonus)throw new RewardSetupError('invalid','Choose the budgets the exemption covers.');
  if(companies.length<2)throw new RewardSetupError('invalid','Include at least two companies.');
  if(companies.some(id=>!names.has(id)))throw new RewardSetupError('invalid','Every company must have a year-end review in this Business Unit and cycle.');
  if(p.approvedBy.trim().length<2||!p.approvalDate||!p.approvalReference.trim())throw new RewardSetupError('invalid','Record who approved the exemption, when, and the approval reference.');
 }else if(!before?.active)throw new RewardSetupError('invalid','This Business Unit has no budget-sharing exemption.');
 const show=(row:{active:boolean;salary:boolean;bonus:boolean;companies:readonly string[];approvedBy:string;approvalDate:string|null;approvalReference:string}|null)=>row?.active?{
  state:'Active',budgets:budgetsLabel(row.salary,row.bonus),companies:[...row.companies].map(id=>names.get(id)??id).sort().join(', '),
  approvedBy:row.approvedBy.trim(),approvalDate:row.approvalDate??'',approvalReference:row.approvalReference.trim()}:{state:'Not active',budgets:null,companies:null,approvedBy:null,approvalDate:null,approvalReference:null};
 const after=p.active?{active:true,salary:p.salary,bonus:p.bonus,companies,approvedBy:p.approvedBy,approvalDate:p.approvalDate,approvalReference:p.approvalReference}:null;
 const labels:Record<string,string>={state:'Budget sharing',budgets:'Budgets covered',companies:'Companies included',approvedBy:'Approved by',approvalDate:'Approval date',approvalReference:'Approval reference'};
 const lines=rewardConfigLines(show(before),show(after),key=>labels[key]??key);
 const reasonChanged=p.active&&!!before?.active&&before.reason!==p.reason.trim();
 if(!lines.length&&!reasonChanged)throw new RewardSetupError('invalid','Nothing changed.');
 // The companies' reviews of the cycle in the Business Unit: one bounded read. Their pools change only when a transfer is
 // approved, so the exemption itself reprices nothing.
 const reviews=await tx.execute<{reviewId:string;label:string;stage:string}>(sql`select u.id as "reviewId",coalesce(c.legal_name,'Review')||' · '||coalesce(b.code,'') as label,u.status as stage
  from reward_unit u left join company c on c.id=u.company_id and c.tenant_id=u.tenant_id left join business_unit b on b.id=u.business_unit_id and b.tenant_id=u.tenant_id
  where u.tenant_id=app.current_tenant_id() and u.cycle_id=${p.cycleId}::uuid and u.business_unit_id=${p.businessUnitId}::uuid and u.kind='annual' and u.deleted_at is null
   and u.status not in('withdrawn','rejected') order by 2,1 limit 50`);
 const summary=rewardConfigSummary({area:'exemption',itemLabel:`Budget sharing within Business Unit · ${unit.name} · ${page.cycle!.name}`,
  lines:lines.length?lines:[{key:'reason',label:'Reason',before:'Recorded',after:'Changed'}],
  affected:reviews.map(r=>({...r,consequence:'recalculation-required' as const}))});
 const action=!p.active?'sharing-removed':before?.active?'sharing-changed':'sharing-granted';
 return {summary,action,unit,companies:p.active?companies:before?.companies??[]};
}
/** Read-only preview for "Review before saving". */
export async function previewRewardBudgetSharing(ctx:SessionContext,raw:unknown){
 const p=sharingSchema.parse(raw);
 return setupReadTenant(ctx,async tx=>{const {summary}=await sharingSummaryTx(tx,p);return {summary,digest:rewardConfigSummaryDigest(summary)};});
}
/** Grant, change or remove a Business Unit's budget-sharing exemption. Removing stops new transfers and the approval
 *  of waiting ones; approved transfers stay until reversed. */
export async function saveRewardBudgetSharing(ctx:SessionContext,raw:unknown){
 const p=sharingSchema.parse(raw);
 return setupTenant(ctx,async tx=>{
  const access=await rewardLimitControlsAccessTx(tx);
  if(access!=='edit')throw new RewardSetupError('forbidden','Exemptions are not available to you.');
  await setupLock(tx,ctx,`budget-sharing:${p.cycleId}:${p.businessUnitId}`);
  const {summary,action,companies}=await sharingSummaryTx(tx,p);
  const reason=assertRewardConfigReviewed(summary,{reason:p.reason,digest:p.summaryDigest});
  const ids=companies.length?sql`ARRAY[${sql.join(companies.map(id=>sql`${id}::uuid`),sql`, `)}]::uuid[]`:sql`'{}'::uuid[]`;
  const [saved]=await tx.execute<{value:{id:string;revision:number;active:boolean}}>(sql`select app.reward_save_budget_sharing(${p.cycleId}::uuid,${p.businessUnitId}::uuid,${p.active},
   ${p.salary},${p.bonus},${ids},${p.approvedBy},${p.approvalDate}::date,${p.approvalReference},${reason},${p.expectedRevision}) as value`);
  await recordRewardConfigChangeTx(tx,ctx,{area:'exemption',action,itemId:saved.value.id,itemLabel:summary.itemLabel,companyIds:companies,versionRef:String(saved.value.revision),reason,summary});
  return saved.value;
 });
}

/** The approval's attachments: PDF, PNG or JPEG, at most 10 MB and five per exemption (the definer enforces the count
 *  and the encoded size). */
export const REWARD_SHARING_EVIDENCE_TYPES=['application/pdf','image/png','image/jpeg'] as const;
const evidenceSchema=z.object({sharingId:z.uuid(),name:z.string().trim().min(1).max(200),mime:z.enum(REWARD_SHARING_EVIDENCE_TYPES),
 content:z.string().min(1).max(14_000_000).regex(/^[A-Za-z0-9+/]+={0,2}$/)}).strict();
export async function addRewardBudgetSharingEvidence(ctx:SessionContext,raw:unknown){
 const p=evidenceSchema.parse(raw);
 return setupTenant(ctx,async tx=>{
  const [row]=await tx.execute<{id:string}>(sql`select app.reward_budget_sharing_evidence_add(${p.sharingId}::uuid,${p.name},${p.mime},${p.content}) as id`);
  const summary=rewardConfigSummary({area:'exemption',itemLabel:'Budget sharing within Business Unit · approval attachment',
   lines:[{key:'attachment',label:'Approval attachment',before:null,after:p.name}]});
  await recordRewardConfigChangeTx(tx,ctx,{area:'exemption',action:'sharing-attachment-added',itemId:p.sharingId,itemLabel:summary.itemLabel,companyIds:[],versionRef:null,
   reason:`Approval attachment added: ${p.name}`.slice(0,2000),summary});
  return {id:row.id};
 });
}
export async function readRewardBudgetSharingEvidence(ctx:SessionContext,evidenceId:string){
 z.uuid().parse(evidenceId);
 return setupReadTenant(ctx,async tx=>{
  const [row]=await tx.execute<{value:{name:string;mime:string;content:string}|null}>(sql`select app.reward_budget_sharing_evidence_read(${evidenceId}::uuid) as value`);
  if(!row?.value)throw new RewardSetupError('forbidden','This attachment is not available.');
  return row.value;
 });
}

/* ---------- Team Review: transfers ---------- */

type PairSide={unitId:string;companyId:string;status:string;uploaded:boolean};
type Pair={tenant:string;cycleId:string;businessUnitId:string;seat:'bg'|'gr'|'ctro';from:PairSide;to:PairSide;
 sharing:{id:string;active:boolean;salary:boolean;bonus:boolean;fromIncluded:boolean;toIncluded:boolean}|null};
type TransferRow={id:string;fromUnitId:string;toUnitId:string;budget:RewardTransferBudget;plan:RewardTransferPlan;pool:RewardTransferPool|null;
 amountCents:number|string;status:RewardUnitTransfer['status'];revision:number;reason:string};

/** One company's position on a budget line, as the history keeps it. */
export type RewardTransferBalance={unitId:string;companyId:string;company:string|null;poolCents:number;usedCents:number;availableCents:number};
export type RewardTransferBalances={budget:RewardTransferBudget;plan:RewardTransferPlan;pool:RewardTransferPool|null;amountCents:number;
 from:{before:RewardTransferBalance;after:RewardTransferBalance};to:{before:RewardTransferBalance;after:RewardTransferBalance}};

const line=(b:PlanBudget,budget:RewardTransferBudget,pool:RewardTransferPool|null)=>budget==='bonus'
 ?{poolCents:b.bonusPoolCents,usedCents:b.bonusUsedCents}:{poolCents:b.pools[rewardTransferPools.indexOf(pool!)],usedCents:b.used[rewardTransferPools.indexOf(pool!)]};

/** Both companies' engine figures on the transfer's budget line, read after the lock: the pool after approved
 *  transfers, what is recommended, and what is left after transfers out still waiting. A fixed number of statements. */
async function positionsTx(tx:Tx,ctx:SessionContext,pair:Pair,budget:RewardTransferBudget,plan:RewardTransferPlan,pool:RewardTransferPool|null,except?:string){
 const ids=[pair.from.unitId,pair.to.unitId];
 const budgets=await rewardUnitBudgetsTx(tx,ctx,ids);
 const [facts]=await tx.execute<{from:unknown;to:unknown;names:Record<string,string>|null}>(sql`select app.reward_unit_budget_transfers(${pair.from.unitId}::uuid) as "from",
  app.reward_unit_budget_transfers(${pair.to.unitId}::uuid) as "to",
  (select jsonb_object_agg(c.id::text,c.legal_name) from company c where c.tenant_id=app.current_tenant_id() and c.id in(${pair.from.companyId}::uuid,${pair.to.companyId}::uuid)) as names`);
 const side=(s:PairSide,raw:unknown):RewardTransferBalance&{transfers:RewardUnitTransfer[]}=>{
  const calc=budgets.get(s.unitId);
  if(!calc)throw new RewardError('Reward unit not found or access has been removed.');
  const transfers=rewardUnitTransfersFrom(raw)?.transfers??[],b=calc.budgets[plan],{poolCents,usedCents}=line(b,budget,pool);
  return {unitId:s.unitId,companyId:s.companyId,company:facts?.names?.[s.companyId]??null,poolCents,usedCents,transfers,
   availableCents:rewardTransferAvailable(b,transfers,budget,plan,pool,except)};
 };
 return {from:side(pair.from,facts?.from),to:side(pair.to,facts?.to)};
}
const balance=({transfers:_,...b}:RewardTransferBalance&{transfers?:unknown},change:{pool?:number;available:number}):RewardTransferBalance=>
 ({...b,poolCents:b.poolCents+(change.pool??0),availableCents:b.availableCents+change.available});
const strip=({transfers:_,...b}:RewardTransferBalance&{transfers?:unknown}):RewardTransferBalance=>b;
const money=(cents:number)=>`RM ${Math.floor(cents/100).toLocaleString('en-MY')}`;

/** The command errors a reader can act on, in English; the action layer turns them into the reader's language. */
export class RewardTransferError extends RewardError{constructor(readonly code:'surplus'|'exemption'|'stage'|'uploaded'|'included'|'budget'|'changed'|'input',message:string,readonly availableCents:number|null=null){super(message);this.name='RewardTransferError';}}

const raiseSchema=z.object({fromUnitId:z.uuid(),toUnitId:z.uuid(),budget:z.enum(rewardTransferBudgets),plan:z.enum(rewardTransferPlans),
 pool:z.enum(rewardTransferPools).nullable(),amountCents:z.number().int().positive().max(REWARD_TRANSFER_MAX_CENTS),reason:z.string().max(4000)}).strict();
/** Raise a transfer of surplus budget from one company's review to another's. Waits for Group Rewards' approval; until
 *  then it is held back from the giving company's surplus and moves no money. */
export async function raiseRewardBudgetTransfer(ctx:SessionContext,raw:unknown){
 const p=raiseSchema.parse(raw);
 const problem=rewardTransferInputProblem(p);
 if(problem==='pair')throw new RewardTransferError('input','Choose two different companies.');
 if(problem==='pool')throw new RewardTransferError('input','Choose the budget, plan and pool.');
 if(problem==='amount')throw new RewardTransferError('input','Enter a whole ringgit amount above zero.');
 if(problem==='reason')throw new RewardTransferError('input','Give a reason of at least 10 characters.');
 return withRewardsTenant(ctx,async tx=>{
  await assertRewardWritableTx(tx);
  const [locked]=await tx.execute<{value:Pair}>(sql`select app.reward_budget_transfer_lock(${p.fromUnitId}::uuid,${p.toUnitId}::uuid,'raise') as value`);
  const pair=locked.value;
  if(!pair.sharing?.active)throw new RewardTransferError('exemption','This Business Unit has no active budget-sharing exemption.');
  if(!pair.sharing[p.budget])throw new RewardTransferError('budget','The exemption does not cover this budget.');
  if(!pair.sharing.fromIncluded||!pair.sharing.toIncluded)throw new RewardTransferError('included','Both companies must be included in the exemption.');
  if(!['draft','bg'].includes(pair.from.status)||!['draft','bg'].includes(pair.to.status))throw new RewardTransferError('stage','A transfer can be raised only before either review reaches Group Rewards.');
  if(pair.from.uploaded||pair.to.uploaded)throw new RewardTransferError('uploaded','Uploaded reviews cannot share budget.');
  const at=await positionsTx(tx,ctx,pair,p.budget,p.plan,p.pool);
  if(p.amountCents>at.from.availableCents)
   throw new RewardTransferError('surplus',`Only ${money(Math.max(0,at.from.availableCents))} is available to move from this company.`,Math.max(0,at.from.availableCents));
  const balances:RewardTransferBalances={budget:p.budget,plan:p.plan,pool:p.pool,amountCents:p.amountCents,
   from:{before:strip(at.from),after:balance(at.from,{available:-p.amountCents})},to:{before:strip(at.to),after:strip(at.to)}};
  const [saved]=await tx.execute<{value:{id:string;revision:number;status:string}}>(sql`select app.reward_budget_transfer_raise(${p.fromUnitId}::uuid,${p.toUnitId}::uuid,
   ${p.budget},${p.plan},${p.pool},${p.amountCents}::bigint,${p.reason},${JSON.stringify(balances)}::jsonb) as value`);
  return {...saved.value,balances};
 });
}

async function lockedTransferTx(tx:Tx,transferId:string,purpose:'raise'|'decide'){
 const [row]=await tx.execute<{value:{transfer:TransferRow;pair:Pair}}>(sql`select app.reward_budget_transfer_locked(${transferId}::uuid,${purpose}) as value`);
 const x=row.value.transfer;
 return {pair:row.value.pair,transfer:{...x,amountCents:Number(x.amountCents)}};
}
const decideSchema=z.object({transferId:z.uuid(),action:z.enum(['approve','return']),reason:z.string().max(4000).default(''),expectedRevision:z.number().int().min(1)}).strict();
/** Group Rewards approves (the money moves: both reviews' pools change and each shows the POOL-11 exception) or returns
 *  (nothing moves; the hold on the giving company's surplus ends) a waiting transfer. Approval is refused when the
 *  giving company no longer has the surplus, worked out again now. */
export async function decideRewardBudgetTransfer(ctx:SessionContext,raw:unknown){
 const p=decideSchema.parse(raw);
 if(p.action==='return'&&p.reason.trim().length<10)throw new RewardTransferError('input','Give a reason of at least 10 characters.');
 return withRewardsTenant(ctx,async tx=>{
  await assertRewardWritableTx(tx);
  const {pair,transfer:x}=await lockedTransferTx(tx,p.transferId,'decide');
  if(x.status!=='requested'||x.revision!==p.expectedRevision)throw new RewardTransferError('changed','This transfer changed. Reload before deciding.');
  if(!['draft','bg','gr'].includes(pair.from.status)||!['draft','bg','gr'].includes(pair.to.status))throw new RewardTransferError('stage','A review has passed Group Rewards. Return it first.');
  if(p.action==='approve'&&(!pair.sharing?.active||!pair.sharing[x.budget]||!pair.sharing.fromIncluded||!pair.sharing.toIncluded))
   throw new RewardTransferError('exemption','The budget-sharing exemption no longer covers this transfer. Return it instead.');
  // The transfer's own hold is left out: approving turns the hold into a reduced pool of the same amount.
  const at=await positionsTx(tx,ctx,pair,x.budget,x.plan,x.pool,x.id);
  if(p.action==='approve'&&x.amountCents>at.from.availableCents)
   throw new RewardTransferError('surplus',`The giving company now has only ${money(Math.max(0,at.from.availableCents))} available. Return the transfer instead.`,Math.max(0,at.from.availableCents));
  // "Before" is the position as it stood with the transfer waiting (held back from the giving company).
  const fromBefore=balance(at.from,{available:-x.amountCents});
  const balances:RewardTransferBalances={budget:x.budget,plan:x.plan,pool:x.pool,amountCents:x.amountCents,
   from:{before:fromBefore,after:p.action==='approve'?balance(at.from,{pool:-x.amountCents,available:-x.amountCents}):strip(at.from)},
   to:{before:strip(at.to),after:p.action==='approve'?balance(at.to,{pool:x.amountCents,available:x.amountCents}):strip(at.to)}};
  const [saved]=await tx.execute<{value:{id:string;revision:number;status:string}}>(sql`select app.reward_budget_transfer_decide(${x.id}::uuid,${p.action},${p.reason},${p.expectedRevision},${JSON.stringify(balances)}::jsonb) as value`);
  return {...saved.value,balances};
 });
}

const reverseSchema=z.object({transferId:z.uuid(),reason:z.string().max(4000),expectedRevision:z.number().int().min(1)}).strict();
/** The BU CEO, Group Rewards or CTRO reverses a waiting or approved transfer while both reviews are before Group
 *  Rewards. An approved transfer's money goes back: the receiving company may then be over its pool, which is flagged
 *  and blocks its submission as any other overspend. */
export async function reverseRewardBudgetTransfer(ctx:SessionContext,raw:unknown){
 const p=reverseSchema.parse(raw);
 if(p.reason.trim().length<10)throw new RewardTransferError('input','Give a reason of at least 10 characters.');
 return withRewardsTenant(ctx,async tx=>{
  await assertRewardWritableTx(tx);
  const {pair,transfer:x}=await lockedTransferTx(tx,p.transferId,'raise');
  if(!['requested','approved'].includes(x.status)||x.revision!==p.expectedRevision)throw new RewardTransferError('changed','This transfer changed. Reload before deciding.');
  if(!['draft','bg'].includes(pair.from.status)||!['draft','bg'].includes(pair.to.status))throw new RewardTransferError('stage','A transfer can be reversed only before either review reaches Group Rewards.');
  const at=await positionsTx(tx,ctx,pair,x.budget,x.plan,x.pool);
  const approved=x.status==='approved';
  const balances:RewardTransferBalances={budget:x.budget,plan:x.plan,pool:x.pool,amountCents:x.amountCents,
   from:{before:strip(at.from),after:balance(at.from,{pool:approved?x.amountCents:0,available:x.amountCents})},
   to:{before:strip(at.to),after:approved?balance(at.to,{pool:-x.amountCents,available:-x.amountCents}):strip(at.to)}};
  const [saved]=await tx.execute<{value:{id:string;revision:number;status:string}}>(sql`select app.reward_budget_transfer_reverse(${x.id}::uuid,${p.reason},${p.expectedRevision},${JSON.stringify(balances)}::jsonb) as value`);
  return {...saved.value,balances};
 });
}

/* ---------- Home: the Business Unit line (BU CEO) ---------- */

export type RewardBusinessUnitLine={businessUnitId:string;companies:number;
 salary:{poolCents:number;usedCents:number;balanceCents:number}|null;bonus:{poolCents:number;usedCents:number;balanceCents:number}|null};
/** For each Business Unit with an active budget-sharing exemption where the reader is BU CEO on two or more of its
 *  companies' live year-end reviews: the total pool, used and balance across them, salary increase (Standard and JG H,
 *  every pool) and bonus, as each review's engine works them out (pools after approved transfers, so the total equals
 *  the sum of the companies' own pools). Statements: one to find the reviews, then the set-based reader's fixed number. */
export async function rewardBusinessUnitLines(ctx:SessionContext,unitIds:readonly string[]):Promise<RewardBusinessUnitLine[]>{
 const ids=[...new Set(unitIds)].filter(id=>z.uuid().safeParse(id).success);
 if(!ids.length)return [];
 return withRewardsTenant(ctx,async tx=>{
  const rows=[...await tx.execute<{id:string;businessUnitId:string;salary:boolean;bonus:boolean}>(sql`select u.id::text as id,u.business_unit_id::text as "businessUnitId",s.salary,s.bonus
   from reward_unit u
   join lateral (select (t->'sharing'->>'active')::boolean as active,(t->'sharing'->>'salary')::boolean as salary,(t->'sharing'->>'bonus')::boolean as bonus,
    (t->'sharing'->>'included')::boolean as included from (select app.reward_unit_budget_transfers(u.id) as t) z) s on true
   where u.tenant_id=app.current_tenant_id() and u.id=any(string_to_array(${ids.join(',')},',')::uuid[]) and u.kind='annual'
    and s.active and s.included and 'bg' in (select app.reward_roles(u.id))
    and not exists(select 1 from reward_uploaded_review x where x.unit_id=u.id and x.tenant_id=u.tenant_id)`)];
  const groups=new Map<string,typeof rows>();
  for(const r of rows)groups.set(r.businessUnitId,[...(groups.get(r.businessUnitId)??[]),r]);
  const wanted=[...groups.values()].filter(g=>g.length>=2).flat();
  if(!wanted.length)return [];
  const budgets=await rewardUnitBudgetsTx(tx,ctx,wanted.map(r=>r.id));
  return [...groups.entries()].filter(([,g])=>g.length>=2).map(([businessUnitId,g])=>{
   const plans=g.flatMap(r=>{const b=budgets.get(r.id)?.budgets;return b?[b.standard,b.h]:[];});
   const total=(pick:(b:PlanBudget)=>number)=>plans.reduce((n,b)=>n+pick(b),0);
   const of=(pool:number,used:number)=>({poolCents:pool,usedCents:used,balanceCents:pool-used});
   return {businessUnitId,companies:g.length,
    salary:g[0].salary?of(total(b=>b.pools.reduce((n,x)=>n+x,0)),total(b=>b.used.reduce((n,x)=>n+x,0))):null,
    bonus:g[0].bonus?of(total(b=>b.bonusPoolCents),total(b=>b.bonusUsedCents)):null};
  }).sort((a,b)=>a.businessUnitId.localeCompare(b.businessUnitId));
 });
}
