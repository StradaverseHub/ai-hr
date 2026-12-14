/** Board 189d139a (plan revision 1) — budget sharing within a Business Unit. Pure and client-safe: no database, session
 * or server import. docs/adr/2026-12-14-reward-budget-sharing.md.
 *
 * A Business Unit (the business_unit its companies' year-end reviews share) holding an active "Budget sharing within
 * Business Unit" exemption may move surplus salary-increase or bonus budget from one of its companies to another. Each
 * move is a separate transfer that Group Rewards approves; it is never a combined pool. Money moves only within the
 * same budget, plan (Standard or JG H) and, for salary increase, pool (merit, promotion or special adjustment).
 *
 * One owner per fact:
 *  - the transfers: reward_budget_transfer (migration 9110), read per review by app.reward_unit_budget_transfers;
 *  - every amount: the deterministic engine (calculateRewards). Approved transfers adjust the review's pools
 *    (rewardPoolAdjustments) before every check, so POOL-03 and BUD-01 run on each company's pool after transfers;
 *  - surplus: rewardTransferAvailable over the engine's figures: pool after approved transfers, minus what is
 *    recommended, minus transfers out still waiting for approval. It is never worked out by a model or the browser. */

export const rewardTransferBudgets=['salary','bonus'] as const;
export type RewardTransferBudget=typeof rewardTransferBudgets[number];
export const rewardTransferPlans=['standard','h'] as const;
export type RewardTransferPlan=typeof rewardTransferPlans[number];
export const rewardTransferPools=['merit','promotion','special'] as const;
export type RewardTransferPool=typeof rewardTransferPools[number];
export type RewardTransferStatus='requested'|'approved'|'returned'|'reversed';
/** The largest transfer accepted (RM 1 trillion, in cents): the database check is the same. */
export const REWARD_TRANSFER_MAX_CENTS=100_000_000_000_000;

/** One transfer into or out of a review, as app.reward_unit_budget_transfers returns it. `reason` and `decisionReason`
 *  are given only to a reader who may raise or decide transfers. */
export type RewardUnitTransfer={id:string;direction:'in'|'out';budget:RewardTransferBudget;plan:RewardTransferPlan;pool:RewardTransferPool|null;
 amountCents:number;status:RewardTransferStatus;revision:number;otherUnitId:string;otherCompany:string|null;otherStatus:string;
 raisedAt:string;raisedSeat:'bg'|'gr'|'ctro';decidedAt:string|null;reversedAt:string|null;reason:string|null;decisionReason:string|null};
/** A review's budget-sharing facts: null for every review outside a Business Unit with a sharing row. */
export type RewardUnitTransfers={
 sharing:{id:string;active:boolean;salary:boolean;bonus:boolean;included:boolean};
 /** What the reader may do from this review (the server re-checks each command). */
 seat:{raise:boolean;reverse:boolean;decide:boolean};
 transfers:RewardUnitTransfer[];
 /** The Business Unit's live year-end reviews of the cycle: the Transfer budget form's choices. Empty unless the
  *  reader may raise or decide. */
 units:{unitId:string;companyId:string;company:string;status:string;included:boolean;uploaded:boolean}[];
};

const safe=(value:unknown)=>{const n=typeof value==='string'?Number(value):value;return typeof n==='number'&&Number.isSafeInteger(n)&&n>0&&n<=REWARD_TRANSFER_MAX_CENTS?n:null;};
/** Normalises the database value; anything malformed is dropped (a transfer the engine cannot read moves no money). */
export function rewardUnitTransfersFrom(value:unknown):RewardUnitTransfers|null{
 if(!value||typeof value!=='object')return null;
 const v=value as Partial<RewardUnitTransfers>&{transfers?:unknown[];units?:unknown[]};
 if(!v.sharing||typeof v.sharing!=='object')return null;
 const transfers=(Array.isArray(v.transfers)?v.transfers:[]).flatMap(raw=>{
  const x=raw as Partial<RewardUnitTransfer>,amountCents=safe(x.amountCents);
  if(!x.id||!amountCents||(x.direction!=='in'&&x.direction!=='out')||!rewardTransferBudgets.includes(x.budget as RewardTransferBudget)
   ||!rewardTransferPlans.includes(x.plan as RewardTransferPlan))return [];
  if(x.budget==='salary'?!rewardTransferPools.includes(x.pool as RewardTransferPool):x.pool!=null)return [];
  return [{...x,amountCents,pool:x.budget==='salary'?x.pool!:null,reason:x.reason??null,decisionReason:x.decisionReason??null,otherCompany:x.otherCompany??null} as RewardUnitTransfer];
 });
 return {sharing:{id:String(v.sharing.id),active:!!v.sharing.active,salary:!!v.sharing.salary,bonus:!!v.sharing.bonus,included:!!v.sharing.included},
  seat:{raise:!!v.seat?.raise,reverse:!!v.seat?.reverse,decide:!!v.seat?.decide},transfers,
  units:(Array.isArray(v.units)?v.units:[]) as RewardUnitTransfers['units']};
}

const add=(a:number,b:number)=>{const n=a+b;if(!Number.isSafeInteger(n))throw new Error('Reward total exceeds the supported amount.');return n;};
/** Per plan: the change to each salary pool (merit, promotion, special) and to the bonus pool. */
export type RewardPoolAdjustment={salary:[number,number,number];bonus:number};
export type RewardPoolAdjustments=Record<RewardTransferPlan,RewardPoolAdjustment>;
export const noPoolAdjustments=():RewardPoolAdjustments=>({standard:{salary:[0,0,0],bonus:0},h:{salary:[0,0,0],bonus:0}});
/** Approved transfers only: in adds to the review's pool, out takes from it. Requested, returned and reversed transfers
 *  move no money. */
export function rewardPoolAdjustments(transfers:readonly RewardUnitTransfer[]|null|undefined):RewardPoolAdjustments{
 const out=noPoolAdjustments();
 for(const x of transfers??[]){
  if(x.status!=='approved')continue;
  const signed=x.direction==='in'?x.amountCents:-x.amountCents,plan=out[x.plan];
  if(x.budget==='bonus')plan.bonus=add(plan.bonus,signed);
  else{const i=rewardTransferPools.indexOf(x.pool!);plan.salary[i]=add(plan.salary[i],signed);}
 }
 return out;
}
/** Transfers out of the review still waiting for approval: already held back from its surplus, so the same money cannot
 *  be offered twice. `except` leaves one transfer out (the transfer being approved). */
export function rewardPendingHold(transfers:readonly RewardUnitTransfer[]|null|undefined,budget:RewardTransferBudget,plan:RewardTransferPlan,pool:RewardTransferPool|null,except?:string){
 return (transfers??[]).filter(x=>x.status==='requested'&&x.direction==='out'&&x.id!==except&&x.budget===budget&&x.plan===plan&&(budget==='bonus'||x.pool===pool))
  .reduce((n,x)=>add(n,x.amountCents),0);
}
/** The engine's figures a surplus is worked out from (PlanBudget after approved transfers). */
export type RewardTransferFigures={pools:readonly number[];used:readonly number[];bonusPoolCents:number;bonusUsedCents:number};
/** What the giving company can still move: its pool after approved transfers, minus what is already recommended, minus
 *  its transfers out still waiting for approval. Negative means it is already over (the review is flagged). */
export function rewardTransferAvailable(figures:RewardTransferFigures,transfers:readonly RewardUnitTransfer[]|null|undefined,budget:RewardTransferBudget,plan:RewardTransferPlan,pool:RewardTransferPool|null,except?:string){
 const hold=rewardPendingHold(transfers,budget,plan,pool,except);
 if(budget==='bonus')return figures.bonusPoolCents-figures.bonusUsedCents-hold;
 const i=rewardTransferPools.indexOf(pool!);
 if(i<0)throw new Error('Choose a salary pool.');
 return figures.pools[i]-figures.used[i]-hold;
}

/** The transfer form's input, as the server parses it. Amounts are whole ringgit in cents. */
export type RewardTransferInput={fromUnitId:string;toUnitId:string;budget:RewardTransferBudget;plan:RewardTransferPlan;pool:RewardTransferPool|null;amountCents:number;reason:string};
export function rewardTransferInputProblem(input:RewardTransferInput):'pair'|'pool'|'amount'|'reason'|null{
 if(input.fromUnitId===input.toUnitId)return'pair';
 if(input.budget==='salary'?!input.pool||!rewardTransferPools.includes(input.pool):input.pool!==null)return'pool';
 if(!Number.isSafeInteger(input.amountCents)||input.amountCents<=0||input.amountCents%100!==0||input.amountCents>REWARD_TRANSFER_MAX_CENTS)return'amount';
 const reason=input.reason.trim();
 if(reason.length<10||reason.length>2000)return'reason';
 return null;
}

/** The engine's flag for each approved transfer (POOL-11, exception severity on both reviews): it travels to the
 *  Approvals board counts and needs a reason at submission and approval, like every exception. The message is the
 *  engine's one English sentence; app/rewards/[unitId]/desk/flag-text.ts turns it into the reader's language. */
export function rewardTransferFlagMessage(x:Pick<RewardUnitTransfer,'direction'|'budget'|'plan'|'pool'|'amountCents'|'otherCompany'>){
 const plan=x.plan==='h'?'JG H':'Standard',part=x.budget==='bonus'?'bonus':x.pool==='special'?'special adjustment':x.pool;
 return `Budget transfer approved: ${plan} ${part} pool RM ${Math.floor(x.amountCents/100)} ${x.direction==='in'?'in from':'out to'} ${x.otherCompany??'another company'}.`;
}
export const REWARD_TRANSFER_FLAG=/^Budget transfer approved: (Standard|JG H) (merit|promotion|special adjustment|bonus) pool RM (\d+) (in from|out to) (.+)\.$/;

/** Who may do what (docs/adr/2026-12-14-reward-budget-sharing.md). The database definers of migration 9110 enforce it:
 *  exemption edit and view follow Limit Controls access (app.reward_limit_controls_access); transfers follow the
 *  reader's seats on both reviews (app.reward_roles); the BU line on Home is the BU CEO's. */
export const REWARD_BUDGET_SHARING_PERMISSIONS={
 /** Configuration › Exemptions: add, change or remove a Business Unit's exemption (whole-group full set-up). */
 exemptionEdit:['gr','ctro','hr_admin'],
 /** Configuration › Exemptions: read the exemption and its attachments. */
 exemptionView:['gr','ctro','ec','hr_admin'],
 /** Team Review: raise a transfer, or reverse one, while both reviews are before Group Rewards. */
 transferRaise:['bg','gr','ctro'],
 /** Team Review: approve or return a waiting transfer, until either review passes Group Rewards. */
 transferDecide:['gr'],
 /** Team Review budget boxes: own pool, transferred in / out, available and the transfer list. */
 transferView:['bu','bg','gr','ctro','ec','pbp','payroll'],
 /** Home: the Business Unit line (total pool, used and balance across its companies). */
 homeLine:['bg'],
} as const;

/** The budget box line: own pool, transferred in, transferred out and available, from the engine's figures. */
export type RewardTransferLine={ownCents:number;inCents:number;outCents:number;pendingOutCents:number;availableCents:number};
export function rewardTransferLine(own:number,usedCents:number,transfers:readonly RewardUnitTransfer[],budget:RewardTransferBudget,plan:RewardTransferPlan):RewardTransferLine{
 const mine=transfers.filter(x=>x.budget===budget&&x.plan===plan);
 const total=(direction:'in'|'out',status:RewardTransferStatus)=>mine.filter(x=>x.direction===direction&&x.status===status).reduce((n,x)=>add(n,x.amountCents),0);
 const inCents=total('in','approved'),outCents=total('out','approved'),pendingOutCents=total('out','requested');
 return {ownCents:own,inCents,outCents,pendingOutCents,availableCents:own+inCents-outCents-pendingOutCents-usedCents};
}
