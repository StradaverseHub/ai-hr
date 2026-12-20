/** Board c0085e6b: the pure parts of Eligibility & dates › Off-cycle and of the stored off-cycle rules. Fictional data. */
import {describe,expect,it} from 'vitest';
import {offcycleBlackout,offcycleBudgetYear,OFFCYCLE_EC_GRADE} from '../packs/rewards/offcycle';
import {rewardOffcycleBlockedWindow,rewardOffcycleEcGrade} from '../packs/rewards/organisation-offcycle';
import {rewardCycleSettingsDefaults} from '../packs/rewards/organisation-model';
import {rewardOffcycleSectionFrom,type RewardOffcycleSectionRaw} from '../packs/rewards/offcycle-section';
import {createNotificationRegistry,type NotificationRecipientReaders,type NotificationSpec} from '../core/notification-registry';
import {nativeNotificationReaderSupport} from '../lib/notification-worker/projection';

const days=(from:string,to:string)=>{const out:string[]=[];for(let d=new Date(`${from}T00:00:00Z`);d<=new Date(`${to}T00:00:00Z`);d.setUTCDate(d.getUTCDate()+1))out.push(d.toISOString().slice(0,10));return out;};

describe('stored off-cycle rules',()=>{
 it('with nothing saved, blocks exactly the fixed 1 October - 31 January months, naming the window',()=>{
  for(const day of days('2026-01-01','2028-02-29'))expect(!!rewardOffcycleBlockedWindow(null,day),day).toBe(offcycleBlackout(day));
  expect(rewardOffcycleBlockedWindow({windows:[]},'2027-01-15')).toEqual({from:'2026-10-01',to:'2027-01-31'});
  expect(rewardOffcycleBlockedWindow(undefined,'2027-11-15')).toEqual({from:'2027-10-01',to:'2028-01-31'});
 });
 it('uses a reward year\'s saved window in place of that year\'s default, and keeps the other year\'s default',()=>{
  const rules={ecGrade:21,windows:[{year:2026,from:'2026-11-01',to:'2027-02-28'}]};
  expect(rewardOffcycleBlockedWindow(rules,'2026-10-15')).toBeNull();
  expect(rewardOffcycleBlockedWindow(rules,'2027-02-15')).toEqual({from:'2026-11-01',to:'2027-02-28'});
  expect(rewardOffcycleBlockedWindow(rules,'2027-03-01')).toBeNull();
  // 2027 has no saved window: its default applies from 1 October 2027.
  expect(rewardOffcycleBlockedWindow(rules,'2027-10-01')).toEqual({from:'2027-10-01',to:'2028-01-31'});
  // Two saved cycles in one year: either window blocks.
  const two={ecGrade:null,windows:[{year:2027,from:'2027-06-10',to:'2027-06-20'},{year:2027,from:'2027-12-01',to:'2027-12-31'}]};
  expect(rewardOffcycleBlockedWindow(two,'2027-06-15')).toEqual({from:'2027-06-10',to:'2027-06-20'});
  expect(rewardOffcycleBlockedWindow(two,'2027-12-15')).toEqual({from:'2027-12-01',to:'2027-12-31'});
  expect(rewardOffcycleBlockedWindow(two,'2027-10-15')).toBeNull();
  // A malformed saved row is ignored, never trusted.
  expect(rewardOffcycleBlockedWindow({windows:[{year:2027,from:'soon',to:'2027-12-31'}]},'2027-10-15')).toEqual({from:'2027-10-01',to:'2028-01-31'});
 });
 it('pins the cycle\'s saved Executive Chairman grade, else JG 22',()=>{
  expect(rewardOffcycleEcGrade({ecGrade:21})).toBe(21);
  expect(rewardOffcycleEcGrade({ecGrade:null})).toBe(OFFCYCLE_EC_GRADE);
  expect(rewardOffcycleEcGrade(null)).toBe(22);
 });
 it('names the budget year from the posted year-end effective date, else the next year',()=>{
  expect(offcycleBudgetYear(2026,'2027-01-01')).toBe(2027);expect(offcycleBudgetYear(2026,'2026-12-01')).toBe(2026);
  expect(offcycleBudgetYear(2026,null)).toBe(2027);expect(offcycleBudgetYear(2026,'')).toBe(2027);
 });
});

describe('Off-cycle section model',()=>{
 const settings=rewardCycleSettingsDefaults(2026);
 const raw=(extra:Partial<RewardOffcycleSectionRaw>={}):RewardOffcycleSectionRaw=>({cycleId:'c-2026',year:2026,annualFrom:'2027-01-01',earlier:false,canEdit:true,
  readiness:{total:52,posted:49},opened:null,
  balances:[{companyId:'a',company:'Fictional Company 01',frozenCents:94340},{companyId:'b',company:'Fictional Company 02',frozenCents:'61200'},{companyId:'c',company:'Fictional Company 04',frozenCents:0}],...extra});
 it('shows readiness, the budget year, the stored window and grade, and the starting balances with their total',()=>{
  expect(rewardOffcycleSectionFrom(raw(),{...settings,offcycleEcGrade:21})).toEqual({cycleId:'c-2026',year:2026,budgetYear:2027,readiness:{total:52,posted:49,inProgress:3},opened:null,
   blocked:{from:'2026-10-01',to:'2027-01-31'},ecGrade:21,
   balances:[{companyId:'a',company:'Fictional Company 01',startCents:94340},{companyId:'b',company:'Fictional Company 02',startCents:61200},{companyId:'c',company:'Fictional Company 04',startCents:0}],
   totalCents:155540,earlier:false,canEdit:true,canOpen:false});
 });
 it('enables opening only when every year-end review is handed to Payroll, the year is not open and it is not an earlier year',()=>{
  expect(rewardOffcycleSectionFrom(raw({readiness:{total:52,posted:52}}),settings)!.canOpen).toBe(true);
  expect(rewardOffcycleSectionFrom(raw({readiness:{total:0,posted:0}}),settings)!.canOpen).toBe(false);
  expect(rewardOffcycleSectionFrom(raw({readiness:{total:52,posted:52},canEdit:false}),settings)!.canOpen).toBe(false);
  const earlier=rewardOffcycleSectionFrom(raw({readiness:{total:52,posted:52},earlier:true}),settings)!;
  expect([earlier.canEdit,earlier.canOpen,earlier.earlier]).toEqual([false,false,true]);
  const open=rewardOffcycleSectionFrom(raw({readiness:{total:52,posted:52},opened:{openedAt:'2027-02-15T09:00:00+08:00',revision:2,midyearFrom:'2027-06-01',midyearTo:'2027-06-30'}}),settings)!;
  expect([open.canOpen,open.canEdit,open.opened?.revision]).toEqual([false,true,2]);
  expect(rewardOffcycleSectionFrom(null,settings)).toBeNull();
 });
});

describe('off-cycle opened notice',()=>{
 const none=async()=>[] as string[];
 const readers=Object.fromEntries(Object.keys(nativeNotificationReaderSupport).map(port=>[port,port==='approvalChase'?()=>none:none])) as unknown as NotificationRecipientReaders<unknown>;
 const spec=createNotificationRegistry(readers)['reward-offcycle.opened'] as NotificationSpec<unknown>;
 it('names the company and the budget year, links to its balance on Off-Cycle and carries no amount',()=>{
  expect(spec).toMatchObject({recipientAudience:'reader',recipientPort:'rewardOffcycleOpened',kind:'rewards.offcycle-opened',category:'rewards'});
  const companyId='aaaaaaaa-0000-4000-8000-000000000001';
  const r=spec.render({cycleId:'x',companyId,company:'Fictional Company 01',cycle:'Fictional 2026 year-end',budgetYear:2027},{aggregateId:'x',subjectEmploymentId:null});
  expect(r).toEqual({severity:'action',title:'Off-cycle 2027 is open',linkPath:`/rewards/offcycle?co=${companyId}`,
   body:'Fictional Company 01 starts the off-cycle year with its year-end remainder. Open Off-Cycle to see the starting balance and raise mid-year or ad hoc recommendations.'});
  expect(r.body+r.title).not.toMatch(/MYR|RM|\d+\.\d{2}/);
  // A malformed payload never builds a link from it.
  expect(spec.render({companyId:'/evil',budgetYear:'2027'},{aggregateId:'x',subjectEmploymentId:null})).toMatchObject({title:'Off-cycle is open',linkPath:'/rewards/offcycle'});
 });
});
