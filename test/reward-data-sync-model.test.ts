/** Boards 182c7136 + 88e26a6f — the pure rules of the reward year's data: the Data Centre status line in every state
 * (synced, running, partial, failed with the next retry, still failing after the night's fourth attempt, final, legacy,
 * none), the Home "Data as at" cell (provisional with the date really used, final, legacy), the year Home opens on, the
 * fixed 31 December snapshot date, and the shared source-change rule (including the new exclusion-window category).
 * Fictional values only; no pay is worked out. */
import {describe,expect,it} from 'vitest';
import {REWARD_DATA_SYNC_ATTEMPTS,rewardDataAsAt,rewardDataSyncLine,rewardYearState,type RewardDataSyncStatus} from '../packs/rewards/data-sync-model';
import {rewardHomeYear} from '../packs/rewards/home-model';
import {rewardCycleSettingsDefaults,rewardEffectiveSettings,rewardYearSnapshotDate} from '../packs/rewards/organisation-model';
import {rewardRefreshCategories,rewardSourceChangeCounts,rewardSourceChanges,type RewardSourceChangeEntry} from '../packs/rewards/source-changes';
import {emptyFacts,type RewardSource} from '../packs/rewards/model';
import en from '../messages/en.json';

const status=(over:Partial<RewardDataSyncStatus>={}):RewardDataSyncStatus=>({year:2026,state:'provisional',finalAt:null,latest:null,lastSynced:null,...over});
const done={at:'2026-12-03T18:00:40Z',asOf:'2026-12-04',mode:'nightly' as const,state:'done' as const,failedReviews:0,changedRecords:3,notSynced:[]};

describe('Data Centre status line (88e26a6f)',()=>{
 it('reads synced, running and partial from the latest and last completed runs',()=>{
  expect(rewardDataSyncLine(null)).toEqual({kind:'none',tone:'mute'});
  expect(rewardDataSyncLine(status())).toEqual({kind:'none',tone:'mute'});
  expect(rewardDataSyncLine(status({lastSynced:done,latest:{mode:'nightly',attempt:1,klDay:'2026-12-04',asOf:'2026-12-04',endedAt:done.at,state:'done'}})))
   .toEqual({kind:'synced',tone:'ok',lastSynced:done.at});
  expect(rewardDataSyncLine(status({lastSynced:done,latest:{mode:'nightly',attempt:1,klDay:'2026-12-05',asOf:'2026-12-05',endedAt:null,state:'running'}})))
   .toEqual({kind:'running',tone:'info',lastSynced:done.at});
  expect(rewardDataSyncLine(status({lastSynced:{...done,state:'partial',failedReviews:2,notSynced:[{company:'Fictional A',reason:'structure_pending'}]}})))
   .toEqual({kind:'partial',tone:'warn',lastSynced:done.at,companies:2});
 });
 it('shows a failed night with the retry an hour later, then still failing after the fourth attempt',()=>{
  const failed=(attempt:number)=>status({lastSynced:done,latest:{mode:'nightly',attempt,klDay:'2026-12-05',asOf:'2026-12-05',endedAt:'2026-12-04T18:00:00.000Z',state:'failed'}});
  expect(rewardDataSyncLine(failed(1))).toEqual({kind:'failed',tone:'block',failedAt:'2026-12-04T18:00:00.000Z',retryAt:'2026-12-04T19:00:00.000Z',using:'2026-12-04'});
  expect(rewardDataSyncLine(failed(REWARD_DATA_SYNC_ATTEMPTS-1)).kind).toBe('failed');
  expect(rewardDataSyncLine(failed(REWARD_DATA_SYNC_ATTEMPTS))).toEqual({kind:'stillFailing',tone:'block',failedAt:'2026-12-04T18:00:00.000Z',using:'2026-12-04'});
  expect(REWARD_DATA_SYNC_ATTEMPTS).toBe(4);
 });
 it('says final once the 31 December data is taken, and nothing about syncing for a legacy year',()=>{
  expect(rewardDataSyncLine(status({state:'final',finalAt:'2026-12-31T18:00:12Z',lastSynced:done}))).toEqual({kind:'final',tone:'ok',takenAt:'2026-12-31T18:00:12Z'});
  expect(rewardDataSyncLine(status({state:'legacy'}))).toEqual({kind:'legacy',tone:'mute'});
 });
 it('has the plan wording in English',()=>{
  const s=en.rewardDataCentre.sync;
  expect(s.asAt).toBe('Data as at 31 Dec {year}');
  expect(s.failed).toBe('Sync failed {at} – retrying at {retry}');
  expect(s.stillFailing).toBe('Still failing – we’ll try again tonight. Contact support if this continues.');
  expect(en.rewardDataCentre.sets.note).toBe('Employee and company data sync automatically from Employee Core and Organisation & route. Only the salary structure is maintained here.');
  expect('employee' in en.rewardDataCentre.sets||'company' in en.rewardDataCentre.sets).toBe(false);
 });
});

describe('Home "Data as at" and the reward year (182c7136)',()=>{
 it('shows 31 December of the year, provisional with the date really used, or final',()=>{
  expect(rewardDataAsAt(2026,'2026-12-04','provisional')).toEqual({date:'2026-12-31',state:'provisional',using:'2026-12-04'});
  expect(rewardDataAsAt(2026,null,'provisional')).toEqual({date:'2026-12-31',state:'provisional',using:null});
  expect(rewardDataAsAt(2026,'2026-12-31','final')).toEqual({date:'2026-12-31',state:'final',using:null});
  expect(rewardDataAsAt(2025,'2025-10-31','legacy')).toEqual({date:'2025-10-31',state:'legacy',using:null});
  expect(rewardYearState({'2025':{state:'legacy',finalAt:null},'2026':{state:'final',finalAt:'2027-01-01T02:00:00Z'}},2026)).toBe('final');
  expect(rewardYearState({},2027)).toBe('provisional');
  expect(rewardYearState(null,2027)).toBe('provisional');
  expect(en.rewardHome.dataAsAtProvisional).toBe('Data as at {date} (provisional until then)');
 });
 it('opens on the current year around 31 December and 1 January, else the latest; a picked year in view wins',()=>{
  expect(rewardHomeYear([2027,2026,2025],'2026-12-31')).toBe(2026);
  expect(rewardHomeYear([2027,2026,2025],'2027-01-01')).toBe(2027);
  expect(rewardHomeYear([2026,2025],'2027-01-01')).toBe(2026);
  expect(rewardHomeYear([2026,2025],'2026-06-01',2025)).toBe(2025);
  expect(rewardHomeYear([2026,2025],'2026-06-01',2019)).toBe(2026);
 });
 it('fixes the snapshot date at 31 December of the reward year',()=>{
  expect(rewardYearSnapshotDate(2026)).toBe('2026-12-31');
  expect(rewardCycleSettingsDefaults(2027).snapshotDate).toBe('2027-12-31');
  expect(rewardEffectiveSettings(2026,{...rewardCycleSettingsDefaults(2026),snapshotDate:'2026-10-31'},null).settings.snapshotDate).toBe('2026-12-31');
  expect(rewardEffectiveSettings(2026,null,{snapshotDate:'2026-10-31'}).settings.snapshotDate).toBe('2026-12-31');
 });
});

describe('the shared source-change rule (manual refresh and nightly sync)',()=>{
 const source=(id:string,over:Partial<RewardSource>={}):RewardSource=>({employmentId:id,personId:`p-${id}`,compensationId:`c-${id}`,employeeCode:id,name:`Fictional ${id}`,
  grade:'12',gradeId:null,basicCents:500000,currency:'MYR',payMode:'monthly',hiredOn:'2020-01-01',confirmedOn:'2020-04-01',notice:false,lastPayChange:null,
  confirmationPayChange:false,performanceReviewId:null,performanceRating:null,payChanges:[],...over});
 const entry=(id:string,over:Partial<RewardSource>={}):RewardSourceChangeEntry=>({id:`e-${id}`,employmentId:id,source:source(id,over),facts:{...emptyFacts(),reviewed:true}});
 const none=()=>({terminatedOn:null,movedOn:null});
 it('names joiners, leavers, grade and salary changes, and leaves the unchanged out',()=>{
  const entries=[entry('a'),entry('b'),entry('c'),entry('d')];
  const roster=new Map([['a',source('a')],['b',source('b',{grade:'13'})],['c',source('c',{basicCents:520000,compensationId:'c-c2',payChanges:[{on:'2026-06-01',basicCents:520000,kind:null}]})],['e',source('e')]]);
  const changes=rewardSourceChanges(entries,roster,'2026-12-04',id=>id==='d'?{terminatedOn:'2026-11-30',movedOn:null}:none());
  expect(changes.map(c=>[c.employmentId,c.categories])).toEqual([['b',['grade']],['c',['salary']],['d',['left']],['e',['joined']]]);
  expect(changes.find(c=>c.employmentId==='d')!.source).toMatchObject({leftOn:'2026-11-30',leftReason:'terminated'});
  expect(rewardSourceChangeCounts(changes)).toEqual({joined:1,left:1,confirmed:0,notice:0,grade:1,salary:1,exclusion:0,other:0});
  expect(rewardRefreshCategories).toContain('exclusion');
 });
 it('flags a new salary change dated inside the review’s exclusion window as exclusion as well as salary',()=>{
  const window={blockedFrom:'2026-10-01',blockedTo:'2026-12-31'};
  const roster=new Map([['a',source('a',{basicCents:530000,payChanges:[{on:'2026-11-15',basicCents:530000,kind:null}]})],['b',source('b',{basicCents:510000,payChanges:[{on:'2026-07-01',basicCents:510000,kind:null}]})]]);
  const changes=rewardSourceChanges([entry('a'),entry('b')],roster,'2026-12-04',none,window);
  expect(changes.map(c=>[c.employmentId,c.categories])).toEqual([['a',['salary','exclusion']],['b',['salary']]]);
  // Already known before the refresh: not new, so not flagged again.
  const known=rewardSourceChanges([entry('a',{basicCents:530000,payChanges:[{on:'2026-11-15',basicCents:530000,kind:null}]})],new Map([['a',source('a',{basicCents:530000,payChanges:[{on:'2026-11-15',basicCents:530000,kind:null}],grade:'13'})]]),'2026-12-04',none,window);
  expect(known.map(c=>c.categories)).toEqual([['grade']]);
  // Without a window nothing is an exclusion.
  expect(rewardSourceChanges([entry('a'),entry('b')],roster,'2026-12-04',none).map(c=>c.categories)).toEqual([['salary'],['salary']]);
 });
});
