/** Board 189d139a — budget sharing within a Business Unit on a real database (migration 9110,
 * packs/rewards/budget-sharing.ts). A fictional group: companies X, Y and Z share one global Business Unit; company W has
 * its own. Each company has one draft year-end review from one shared plan. Checks:
 *  - the exemption: Limit Controls edit authority only, at least two companies, logged under 'exemption';
 *  - eligibility: a Business Unit without the exemption, a company left out, another Business Unit, a missing review;
 *  - permissions per seat: the Company CEO cannot raise; the BU CEO and CTRO raise; only Group Rewards decides;
 *  - the surplus: a raise above it is refused, a waiting transfer holds it, and two concurrent raises of the whole
 *    surplus leave exactly one waiting transfer (the Business Unit's transfer lock);
 *  - approval moves both pools by the same amount, shows POOL-11 on both and keeps the Business Unit total;
 *  - audit: every step has an event with both companies' balances before and after, shown in Activity;
 *  - timing: no raise once a review reaches Group Rewards; a review cannot pass Group Rewards with a waiting transfer;
 *  - reversal returns the money; removing the exemption stops new transfers and approvals, approved ones stay;
 *  - the BU CEO's Home line totals the companies sharing budget, and Home flags only reviews in an active exemption;
 *  - read budgets (ADR 0181; test/read-cost-ratchets/read-budget-registry.json): the six server actions
 *    (previewSharingAction, saveSharingAction, addSharingEvidenceAction, raiseTransferAction, decideTransferAction,
 *    reverseTransferAction) are called as the browser would, measured with observeStatements against ACTION_BUDGETS and
 *    checked for their effect. Budgets only go down. Each measurement prints one `BUDGET_SHARING_ACTION {json}` line.
 * All names are invented. */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

// The server actions read the browser session and translations at the Next.js edge only; everything else is real.
const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next-intl/server',()=>{
 const translator=(namespace?:string)=>Object.assign((key:string,values?:Record<string,unknown>)=>`${namespace?namespace+'.':''}${key}${values?JSON.stringify(values):''}`,{has:()=>true});
 return {getLocale:async()=>'en',getTranslations:async(arg?:string|{namespace?:string})=>translator(typeof arg==='string'?arg:arg?.namespace)};
});
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));
import {eq,sql} from 'drizzle-orm';
import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {createBusinessUnit} from '../core/admin';
import {setLabelGlobal} from '../core/system-labels';
import {decideRewardUnit,getRewardUnit,saveRewardEntry} from '../packs/rewards/service';
import {
 decideRewardBudgetTransfer,previewRewardBudgetSharing,raiseRewardBudgetTransfer,reverseRewardBudgetTransfer,rewardBudgetSharingOf,rewardBusinessUnitLines,saveRewardBudgetSharing,
} from '../packs/rewards/budget-sharing';
import {rewardBudgetExemptions} from '../packs/rewards/limit-controls';
import {rewardActivity} from '../packs/rewards/team-review';
import {defaultPolicy,emptyFacts,type RewardRole} from '../packs/rewards/model';
import {todayInKualaLumpur} from '../lib/hr-date';
import {createApprovedRewardUnit} from './rewards-setup-fixture';
import {configureRewardFixture,refreshRewardFixtureBudget} from './rewards-governance-fixture';
import {setRewardMember} from './rewards-access-fixture';
import {migrateRewardMembershipFixture} from './rewards-shared-policy-fixture';
import {rewardHome} from '../packs/rewards/home';
import {addSharingEvidenceAction,previewSharingAction,saveSharingAction} from '../app/admin/rewards/exemptions/actions';
import {decideTransferAction,raiseTransferAction,reverseTransferAction} from '../app/rewards/[unitId]/team/transfer-actions';
import {observeStatements} from './helpers/statement-observer';
import {closeAll,createAppUser,entitledCtx,owner,resetDb,seedBase,setModule,type Base} from './harness';

type Key='X'|'Y'|'Z'|'W';
const today=todayInKualaLumpur(),year=Number(today.slice(0,4));
let b:Base,admin:SessionContext,cycleId:string,sharedUnit:string;
const units={} as Record<Key,{id:string;companyId:string;company:string}>;
const who={} as Record<'ceoX'|'ceoY'|'buCeo'|'ctro'|'ec'|'payroll',SessionContext>;

const refused=async(work:Promise<unknown>)=>{try{await work;}catch(error){return String((error as {cause?:{message?:string}})?.cause?.message??(error as Error)?.message??error);}throw new Error('Expected a refusal');};
const view=(key:Key)=>getRewardUnit(admin,units[key].id);
/** The Standard merit surplus as the engine works it out for Group Rewards: pool after approved transfers, less what is
 *  recommended, less transfers out still waiting. */
const surplus=async(key:Key)=>{const v=await view(key),s=v.budgetTransfers;
 const hold=(s?.transfers??[]).filter(x=>x.status==='requested'&&x.direction==='out'&&x.budget==='salary'&&x.plan==='standard'&&x.pool==='merit').reduce((n,x)=>n+x.amountCents,0);
 return v.budgets.standard.pools[0]-v.budgets.standard.used[0]-hold;};
const transfersOf=async(key:Key)=>(await view(key)).budgetTransfers?.transfers??[];
const raise=(ctx:SessionContext,from:Key,to:Key,amountCents:number,over:Record<string,unknown>={})=>raiseRewardBudgetTransfer(ctx,{fromUnitId:units[from].id,toUnitId:units[to].id,
 budget:'salary',plan:'standard',pool:'merit',amountCents,reason:'Fictional surplus moved to the receiving company',...over});
const sharingInput=(over:Record<string,unknown>={})=>({cycleId,businessUnitId:sharedUnit,active:true,salary:true,bonus:true,companyIds:[units.X.companyId,units.Y.companyId],
 approvedBy:'Fictional Group CEO',approvalDate:today,approvalReference:'FIC-REF-001',reason:'Fictional special approval to balance budgets in the unit',expectedRevision:0,...over});
const saveSharing=async(ctx:SessionContext,input:ReturnType<typeof sharingInput>)=>{const p=await previewRewardBudgetSharing(ctx,input);return saveRewardBudgetSharing(ctx,{...input,summaryDigest:p.digest});};
const events=(transferId:string)=>owner.db.execute<{action:string;balances:{from:{before:{availableCents:number};after:{availableCents:number}};to:{before:{availableCents:number};after:{availableCents:number}}}}>(
 sql`select action,balances from reward_budget_transfer_event where tenant_id=${b.tenantId}::uuid and transfer_id=${transferId}::uuid order by at,id`);

beforeAll(async()=>{
 await migrateRewardMembershipFixture();
 await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');
 admin=await entitledCtx(b);
 const person=async(label:string)=>(await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:`Fictional ${label}`,primaryEmail:`${randomUUID()}@budget-sharing.test`}).returning())[0];
 const adminPerson=await person('Group Rewards officer');
 await owner.db.update(schema.appUser).set({personId:adminPerson.id}).where(eq(schema.appUser.id,admin.userId!));admin={...admin,personId:adminPerson.id};
 const account=async(label:string):Promise<SessionContext>=>{const id=(await person(label)).id,userId=await createAppUser(b.tenantId,id,'employee');
  return {...admin,userId,personId:id,roles:['employee'],grants:[{role:'employee',companyId:null}]};};
 const [grade]=await owner.db.insert(schema.jobGrade).values({tenantId:b.tenantId,code:'12',name:'Fictional grade 12'}).returning();
 // X, Y and Z share one global Business Unit; W has its own.
 sharedUnit=(await createBusinessUnit(admin,{companyId:b.companyId,code:'SHARE',name:'Fictional Sharing Unit'})).id;
 await setLabelGlobal(admin,{kind:'business_unit',labelId:sharedUnit,isGlobal:true});
 const names:Record<Key,string>={X:'Fictional Sharing Company X',Y:'Fictional Sharing Company Y',Z:'Fictional Sharing Company Z',W:'Fictional Other Company W'};
 await owner.db.update(schema.company).set({legalName:names.X}).where(eq(schema.company.id,b.companyId));
 const businessUnits={} as Record<Key,string>;
 for(const key of ['X','Y','Z','W'] as Key[]){
  let companyId=b.companyId,departmentId=b.deptA;
  if(key!=='X'){
   const [company]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:names[key]}).returning();companyId=company.id;
   const [department]=await owner.db.insert(schema.department).values({tenantId:b.tenantId,companyId,name:`Fictional department ${key}`}).returning();departmentId=department.id;
  }
  businessUnits[key]=key==='W'?(await owner.db.insert(schema.businessUnit).values({tenantId:b.tenantId,companyId,code:'OTHER-W',name:'Fictional Other Unit',label:'Fictional Other Unit'}).returning())[0].id:sharedUnit;
  for(let i=0;i<2;i++){
   const h=await hireEmployee(admin,{person:{fullName:`Fictional Sharing Employee ${key}${i}`,primaryEmail:`${randomUUID()}@budget-sharing.test`},companyId,departmentId,businessUnitId:businessUnits[key],employmentType:'full_time',hiredOn:`${year-2}-01-01`});
   await owner.db.update(schema.employment).set({gradeId:grade.id,confirmationDate:`${year-2}-04-01`}).where(eq(schema.employment.id,h.employmentId));
   await setCompensation(admin,{employmentId:h.employmentId,basicSalary:5000,effectiveFrom:`${year-2}-01-01`});
  }
  units[key]={id:'',companyId,company:names[key]};
 }
 const targets=(['X','Y','Z','W'] as Key[]).map(k=>({companyId:units[k].companyId,businessUnitId:businessUnits[k]}));
 let planVersion:string|undefined;
 for(const key of ['X','Y','Z','W'] as Key[]){
  units[key].id=await createApprovedRewardUnit(admin,{name:`Fictional Sharing Cycle ${year}`,year,companyId:units[key].companyId,businessUnitId:businessUnits[key],snapshotDate:today,
   ...(planVersion?{sharedPolicyVersionId:planVersion}:{})},undefined,planVersion?undefined:targets);
  if(!planVersion){const [row]=await owner.db.select({version:schema.rewardUnit.policyGroupVersionId}).from(schema.rewardUnit).where(eq(schema.rewardUnit.id,units[key].id));planVersion=row.version!;}
 }
 const [unit]=await owner.db.select({cycleId:schema.rewardUnit.cycleId,businessUnitId:schema.rewardUnit.businessUnitId}).from(schema.rewardUnit).where(eq(schema.rewardUnit.id,units.Y.id));
 cycleId=unit.cycleId;expect(unit.businessUnitId).toBe(sharedUnit);
 for(const p of ['ceoX','ceoY','buCeo','ctro','ec','payroll'] as const)who[p]=await account(p);
 const seats:[Key,keyof typeof who,RewardRole][]=[['X','ceoX','bu'],['Y','ceoY','bu'],...(['X','Y','Z','W'] as Key[]).flatMap(k=>[[k,'buCeo','bg'],[k,'ctro','ctro'],[k,'ec','ec'],[k,'payroll','payroll']] as [Key,keyof typeof who,RewardRole][])];
 for(const [key,p,role] of seats)await setRewardMember(admin,units[key].id,(await view(key)).unit.revision,who[p].userId!,role);
 // A real budget basis and reviewed recommendations: one person in each company on a 2% merit, leaving surplus to move.
 for(const key of ['X','Y','Z','W'] as Key[]){
  const id=units[key].id;let v=await view(key);
  await configureRewardFixture(admin,id,v.unit.revision,{...defaultPolicy(year),...v.unit.policy,effectiveFrom:today,patActual:100,patTarget:100,targetMonthsBp:20000,
   ranges:{...v.unit.policy.ranges,'12':[300000,500000,700000]}});
  v=await view(key);
  for(const [index,row] of v.rows.entries()){
   v=await view(key);
   await saveRewardEntry(admin,id,v.unit.revision,row.id,{...row.recommendation,meritBp:index===0?200:0},{...emptyFacts(),reviewed:true,talent:'SCORE',performance:'ME'});
  }
  await refreshRewardFixtureBudget(admin,id);
 }
},600_000);
afterAll(async()=>{await closeAll();});

describe('the exemption',()=>{
 it('refuses a transfer before the Business Unit holds an exemption, then lets Group Rewards grant one for two companies',async()=>{
  expect(await refused(raise(who.buCeo,'X','Y',10000))).toMatch(/no active budget-sharing exemption/);
  // Only Limit Controls edit authority may grant it; at least two companies.
  expect(await refused(previewRewardBudgetSharing(who.buCeo,sharingInput()))).toMatch(/not available/);
  expect(await refused(previewRewardBudgetSharing(admin,sharingInput({companyIds:[units.X.companyId]})))).toMatch(/at least two companies/);
  // A company of another Business Unit cannot be included.
  expect(await refused(previewRewardBudgetSharing(admin,sharingInput({companyIds:[units.X.companyId,units.W.companyId]})))).toMatch(/Every company must have a year-end review/);
  const saved=await saveSharing(admin,sharingInput());
  expect(saved).toMatchObject({active:true,revision:1});
  const page=rewardBudgetSharingOf(await rewardBudgetExemptions(admin,cycleId));
  expect(page?.businessUnits.find(u=>u.id===sharedUnit)?.companies.map(c=>c.name)).toEqual([units.X.company,units.Y.company,units.Z.company]);
  expect(page?.rows).toEqual([expect.objectContaining({businessUnitId:sharedUnit,active:true,salary:true,bonus:true,companies:[units.X.companyId,units.Y.companyId].sort(),
   approvedBy:'Fictional Group CEO',approvalReference:'FIC-REF-001',revision:1})]);
  const [log]=await owner.db.execute<{action:string;area:string}>(sql`select action,area from reward_config_change where tenant_id=${b.tenantId}::uuid and area='exemption' order by at desc,id desc limit 1`);
  expect(log).toEqual({action:'sharing-granted',area:'exemption'});
 },120_000);
});

describe('transfers',()=>{
 let first:string;
 it('refuses a company left out, another Business Unit, a missing review and a seat without authority',async()=>{
  expect(await refused(raise(who.buCeo,'X','Z',10000))).toMatch(/Both companies must be included/);
  expect(await refused(raise(who.buCeo,'X','W',10000))).toMatch(/same Business Unit/);
  expect(await refused(raiseRewardBudgetTransfer(who.buCeo,{fromUnitId:units.X.id,toUnitId:randomUUID(),budget:'salary',plan:'standard',pool:'merit',amountCents:10000,
   reason:'Fictional transfer to a review that does not exist'}))).toMatch(/year-end review in this cycle/);
  // The Company CEO holds no transfer seat.
  expect(await refused(raise(who.ceoX,'X','Y',10000))).toMatch(/authority required/);
  // Same budget, plan and pool by construction: a bonus transfer names no pool, a salary transfer needs one.
  expect(await refused(raise(who.buCeo,'X','Y',10000,{budget:'bonus'}))).toMatch(/budget, plan and pool/);
  expect(await refused(raise(who.buCeo,'X','Y',10050))).toMatch(/whole ringgit/);
 },120_000);
 it('refuses more than the surplus, and a waiting transfer holds the surplus back',async()=>{
  const before=await surplus('X');
  expect(before).toBeGreaterThan(10000);
  expect(await refused(raise(who.buCeo,'X','Y',Math.floor(before/100)*100+100))).toMatch(/available to move/);
  const raised=await raise(who.buCeo,'X','Y',10000);first=raised.id;
  expect(raised).toMatchObject({status:'requested',revision:1});
  expect(await surplus('X')).toBe(before-10000);
  // Nothing moves until Group Rewards approves.
  expect((await view('Y')).budgets.standard.pools[0]).toBe((await view('Y')).budgets.standard.ownPools?.[0]);
  const [event]=await events(first);
  expect(event.action).toBe('raised');
  expect(event.balances.from.before.availableCents-event.balances.from.after.availableCents).toBe(10000);
  expect(event.balances.to.after.availableCents).toBe(event.balances.to.before.availableCents);
 },120_000);
 it('lets only one of two concurrent raises spend the same surplus',async()=>{
  const left=await surplus('X'),amount=Math.floor(left/100)*100;
  expect(amount).toBeGreaterThan(0);
  const results=await Promise.allSettled([raise(who.buCeo,'X','Y',amount),raise(who.ctro,'X','Y',amount)]);
  expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
  const failed=results.find(r=>r.status==='rejected') as PromiseRejectedResult;
  expect(String(failed.reason)).toMatch(/available to move/);
  expect(await surplus('X')).toBeGreaterThanOrEqual(0);
  // Return the winner so the later checks start from the first transfer only.
  const winner=(await transfersOf('X')).find(x=>x.status==='requested'&&x.id!==first)!;
  expect(await refused(decideRewardBudgetTransfer(who.buCeo,{transferId:winner.id,action:'return',reason:'Fictional return by a seat that cannot decide',expectedRevision:1}))).toMatch(/authority required/);
  await decideRewardBudgetTransfer(admin,{transferId:winner.id,action:'return',reason:'Fictional return of the concurrent transfer',expectedRevision:1});
  expect((await transfersOf('X')).find(x=>x.id===winner.id)?.status).toBe('returned');
 },120_000);
 it('approves: both pools move by the same amount, POOL-11 shows on both and the Business Unit total stays',async()=>{
  const x0=await view('X'),y0=await view('Y');
  const total=(v:typeof x0)=>v.budgets.standard.pools.reduce((n,a)=>n+a,0);
  await decideRewardBudgetTransfer(admin,{transferId:first,action:'approve',reason:'',expectedRevision:1});
  const x1=await view('X'),y1=await view('Y');
  expect(x1.budgets.standard.pools[0]).toBe(x0.budgets.standard.pools[0]-10000);
  expect(y1.budgets.standard.pools[0]).toBe(y0.budgets.standard.pools[0]+10000);
  expect(total(x1)+total(y1)).toBe(total(x0)+total(y0));
  expect(x1.budgets.standard.ownPools).toEqual(x0.budgets.standard.ownPools);
  for(const v of [x1,y1])expect(v.flags).toContainEqual(expect.objectContaining({code:'POOL-11',severity:'exception'}));
  expect((await events(first)).map(e=>e.action)).toEqual(['raised','approved']);
  // A decided transfer cannot be decided again.
  expect(await refused(decideRewardBudgetTransfer(admin,{transferId:first,action:'approve',reason:'',expectedRevision:1}))).toMatch(/changed\. Reload/);
  // Activity shows every step to Group Rewards.
  const activity=await rewardActivity(admin,{kind:'transfer'});
  expect(activity.rows.map(r=>r.action)).toEqual(expect.arrayContaining(['raised','approved','returned']));
  expect(activity.rows.every(r=>r.kind==='transfer'&&r.transfer?.fromCompany===units.X.company&&r.transfer?.toCompany===units.Y.company)).toBe(true);
 },120_000);
 it('totals the companies sharing budget on the BU CEO\'s Home',async()=>{
  const lines=await rewardBusinessUnitLines(who.buCeo,[units.X.id,units.Y.id,units.Z.id,units.W.id]);
  expect(lines).toHaveLength(1);
  const [x,y]=[await view('X'),await view('Y')];
  const own=(v:typeof x)=>(v.budgets.standard.ownPools??v.budgets.standard.pools).reduce((n,a)=>n+a,0)+(v.budgets.h.ownPools??v.budgets.h.pools).reduce((n,a)=>n+a,0);
  expect(lines[0]).toMatchObject({businessUnitId:sharedUnit,companies:2});
  expect(lines[0].salary?.poolCents).toBe(own(x)+own(y));
  // Home reads the line only for reviews flagged as sharing budget: X and Y (included), not Z (left out) or W.
  const home=await rewardHome(who.buCeo,[units.X.companyId,units.Y.companyId,units.Z.companyId,units.W.companyId]);
  expect(home.rows.filter(r=>r.sharesBudget).map(r=>r.id).sort()).toEqual([units.X.id,units.Y.id].sort());
  expect(home.rows.map(r=>r.id).sort()).toEqual([units.X.id,units.Y.id,units.Z.id,units.W.id].sort());
  // Group Rewards holds no BU CEO seat: no line.
  expect(await rewardBusinessUnitLines(admin,[units.X.id,units.Y.id])).toEqual([]);
 },120_000);
 it('reverses an approved transfer with a reason, returning the money',async()=>{
  const y0=await view('Y');
  expect(await refused(reverseRewardBudgetTransfer(who.buCeo,{transferId:first,reason:'short',expectedRevision:2}))).toMatch(/at least 10 characters/);
  await reverseRewardBudgetTransfer(who.buCeo,{transferId:first,reason:'Fictional reversal after the plan changed',expectedRevision:2});
  expect((await view('Y')).budgets.standard.pools[0]).toBe(y0.budgets.standard.pools[0]-10000);
  expect((await view('X')).flags.some(f=>f.code==='POOL-11')).toBe(false);
  const reversed=await events(first);
  expect(reversed.map(e=>e.action)).toEqual(['raised','approved','reversed']);
  expect(reversed[2].balances.to.before.availableCents-reversed[2].balances.to.after.availableCents).toBe(10000);
 },120_000);
});

/** First-measurement budgets (transactions, statements) for the six server actions; lowered to the CI values. Only down. */
const ACTION_BUDGETS={
 previewSharingAction:{transactions:2,statements:30},
 saveSharingAction:{transactions:2,statements:40},
 addSharingEvidenceAction:{transactions:2,statements:20},
 raiseTransferAction:{transactions:2,statements:60},
 decideTransferAction:{transactions:2,statements:60},
 reverseTransferAction:{transactions:2,statements:60},
} as const;
async function measured<T>(key:keyof typeof ACTION_BUDGETS,ctx:SessionContext,work:()=>Promise<T>){
 state.session=ctx;
 const o=await observeStatements(work);
 const row={key,transactions:o.transactions,statements:o.statements.length,ms:Math.round(o.ms)};
 console.log('BUDGET_SHARING_ACTION '+JSON.stringify(row));
 expect(row.transactions,`${key} transactions`).toBeGreaterThan(0);
 expect(row.transactions,`${key} transactions`).toBeLessThanOrEqual(ACTION_BUDGETS[key].transactions);
 expect(row.statements,`${key} statements`).toBeLessThanOrEqual(ACTION_BUDGETS[key].statements);
 // No per-company or per-transfer loop: a command reads a fixed set, never one statement per review of the cycle.
 return o.result;
}

describe('server actions within their read budgets',()=>{
 it('previews, saves and attaches evidence to the exemption',async()=>{
  const row=rewardBudgetSharingOf(await rewardBudgetExemptions(admin,cycleId))!.rows[0];
  const input={...sharingInput({expectedRevision:row.revision,reason:'Fictional special approval reconfirmed for the year'})};
  const preview=await measured('previewSharingAction',admin,()=>previewSharingAction(input));
  expect(preview.error).toBe('');
  expect(preview.review?.digest).toMatch(/\S/);
  const saved=await measured('saveSharingAction',admin,()=>saveSharingAction(input,input.reason,preview.review!.digest));
  expect(saved).toMatchObject({ok:true,revision:row.revision+1,id:row.id});
  // A one-pixel PNG, base64.
  const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
  expect(await measured('addSharingEvidenceAction',admin,()=>addSharingEvidenceAction(row.id,{name:'fictional-approval.png',mime:'image/png',content:png}))).toEqual({ok:true});
  const after=rewardBudgetSharingOf(await rewardBudgetExemptions(admin,cycleId))!.rows[0];
  expect(after.revision).toBe(row.revision+1);
  expect(after.evidence.map(e=>e.name)).toContain('fictional-approval.png');
  // The seat check holds through the action: the BU CEO cannot preview the exemption.
  state.session=who.buCeo;
  expect((await previewSharingAction(input)).error).not.toBe('');
 },180_000);
 it('raises, approves and reverses a transfer',async()=>{
  const y0=await view('Y');
  const raised=await measured('raiseTransferAction',who.buCeo,()=>raiseTransferAction({fromUnitId:units.X.id,toUnitId:units.Y.id,budget:'salary',plan:'standard',pool:'merit',
   amountRinggit:50,reason:'Fictional surplus moved for the read budget'}));
  expect(raised).toEqual({ok:true});
  const transfer=(await transfersOf('X')).find(x=>x.status==='requested'&&x.amountCents===5000)!;
  expect(transfer).toBeDefined();
  // The BU CEO cannot decide: the action returns the translated refusal, nothing moves.
  state.session=who.buCeo;
  expect(await decideTransferAction(transfer.id,'approve','',transfer.revision)).toEqual({ok:false,error:'rewardTeamReview.transfers.errors.forbidden'});
  expect(await measured('decideTransferAction',admin,()=>decideTransferAction(transfer.id,'approve','',transfer.revision))).toEqual({ok:true});
  expect((await view('Y')).budgets.standard.pools[0]).toBe(y0.budgets.standard.pools[0]+5000);
  expect(await measured('reverseTransferAction',who.buCeo,()=>reverseTransferAction(transfer.id,'Fictional reversal for the read budget',transfer.revision+1))).toEqual({ok:true});
  expect((await view('Y')).budgets.standard.pools[0]).toBe(y0.budgets.standard.pools[0]);
  expect((await events(transfer.id)).map(e=>e.action)).toEqual(['raised','approved','reversed']);
 },180_000);
});

describe('timing and removal',()=>{
 it('refuses raising once a review reaches Group Rewards, and holds the review there while a transfer waits',async()=>{
  const waiting=await raise(who.buCeo,'Y','X',10000);
  const reason='Fictional reviewed recommendations for the sharing checks';
  expect(await decideRewardUnit(who.ceoX,units.X.id,(await view('X')).unit.revision,'submit',reason,true)).toBe('bg');
  expect(await decideRewardUnit(who.buCeo,units.X.id,(await view('X')).unit.revision,'approve',reason,true)).toBe('gr');
  expect(await refused(raise(who.buCeo,'Y','X',10000))).toMatch(/before either review reaches Group Rewards/);
  expect(await refused(reverseRewardBudgetTransfer(who.buCeo,{transferId:waiting.id,reason:'Fictional reversal too late',expectedRevision:1}))).toMatch(/before either review reaches Group Rewards/);
  expect(await refused(decideRewardUnit(admin,units.X.id,(await view('X')).unit.revision,'approve',reason,true))).toMatch(/waiting budget transfer/);
  // Group Rewards may still decide it while X is with Group Rewards.
  await decideRewardBudgetTransfer(admin,{transferId:waiting.id,action:'return',reason:'Fictional return before approving the review',expectedRevision:1});
  const after=await refused(decideRewardUnit(admin,units.X.id,(await view('X')).unit.revision,'approve',reason,true)).catch(()=>'');
  expect(after).not.toMatch(/waiting budget transfer/);
 },180_000);
 it('stops new transfers and approvals when the exemption is removed, keeping approved ones',async()=>{
  // Y and Z are still Draft; include Z and approve one Y→Z transfer first.
  const page=rewardBudgetSharingOf(await rewardBudgetExemptions(admin,cycleId));
  const row=page!.rows[0];
  await saveSharing(admin,sharingInput({companyIds:[units.X.companyId,units.Y.companyId,units.Z.companyId],expectedRevision:row.revision,reason:'Fictional special approval now covering company Z'}));
  const kept=await raise(who.buCeo,'Y','Z',10000);
  await decideRewardBudgetTransfer(admin,{transferId:kept.id,action:'approve',reason:'',expectedRevision:1});
  const pending=await raise(who.buCeo,'Y','Z',10000);
  const current=rewardBudgetSharingOf(await rewardBudgetExemptions(admin,cycleId))!.rows[0];
  await saveSharing(admin,sharingInput({active:false,companyIds:[],expectedRevision:current.revision,reason:'Fictional approval withdrawn by the Group'}));
  expect(await refused(raise(who.buCeo,'Y','Z',10000))).toMatch(/no active budget-sharing exemption/);
  expect(await refused(decideRewardBudgetTransfer(admin,{transferId:pending.id,action:'approve',reason:'',expectedRevision:1}))).toMatch(/no longer covers this transfer/);
  const z=await view('Z');
  expect(z.budgetTransfers?.transfers.find(x=>x.id===kept.id)?.status).toBe('approved');
  expect(z.budgets.standard.pools[0]).toBe((z.budgets.standard.ownPools?.[0]??0)+10000);
  expect(z.flags).toContainEqual(expect.objectContaining({code:'POOL-11'}));
 },180_000);
});
