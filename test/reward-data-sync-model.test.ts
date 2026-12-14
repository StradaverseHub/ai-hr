/** Boards 182c7136 + 88e26a6f — the pure rules of the reward year's data: the Data Centre status line in every state
 * (synced, running, partial, failed with the next retry, still failing after the night's fourth attempt, final, legacy,
 * none), the Home "Data as at" cell (provisional with the date really used, final, legacy), the year Home opens on, the
 * fixed 31 December snapshot date, and the shared source-change rule (including the new exclusion-window category).
 * Fictional values only; no pay is worked out. */
import {describe,expect,it} from 'vitest';
import {REWARD_DATA_SYNC_ATTEMPTS,REWARD_SYNC_POLL_MS,rewardDataAsAt,rewardDataSyncLine,rewardReviewSyncLine,rewardYearState,type RewardDataSyncStatus,type RewardUnitSyncState} from '../packs/rewards/data-sync-model';
import {rewardHomeYear} from '../packs/rewards/home-model';
import {rewardCycleSettingsDefaults,rewardEffectiveSettings,rewardYearSnapshotDate} from '../packs/rewards/organisation-model';
import {rewardRefreshCategories,rewardSourceChangeCounts,rewardSourceChanges,type RewardSourceChangeEntry} from '../packs/rewards/source-changes';
import {emptyFacts,rewardDataChangeUnchecked,rewardRecommendationEntered,type RewardSource} from '../packs/rewards/model';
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

describe('fc1ce5ce — a deleted record leaves the review with its own reason',()=>{
 it('names the deletion before a termination or a move, on the day it was deleted',()=>{
  const source=(id:string):RewardSource=>({employmentId:id,personId:`p-${id}`,compensationId:`c-${id}`,employeeCode:id,name:`Fictional ${id}`,
   grade:'12',gradeId:null,basicCents:500000,currency:'MYR',payMode:'monthly',hiredOn:'2020-01-01',confirmedOn:'2020-04-01',notice:false,lastPayChange:null,
   confirmationPayChange:false,performanceReviewId:null,performanceRating:null,payChanges:[]});
  const entries=['a','b','c'].map(id=>({id:`e-${id}`,employmentId:id,source:source(id),facts:{...emptyFacts(),reviewed:true}}));
  const gone={a:{terminatedOn:'2026-11-30',movedOn:null,deletedOn:'2026-12-02'},b:{terminatedOn:'2026-11-30',movedOn:null},c:{terminatedOn:null,movedOn:'2026-10-31',deletedOn:null}} as const;
  const changes=rewardSourceChanges(entries,new Map(),'2026-12-04',id=>gone[id as keyof typeof gone]);
  expect(changes.map(c=>[c.employmentId,c.source.leftOn,c.source.leftReason])).toEqual([['a','2026-12-02','deleted'],['b','2026-11-30','terminated'],['c','2026-10-31','moved']]);
 });
});

describe('fc1ce5ce — the Team Review sync line',()=>{
 const state=(over:Partial<RewardUnitSyncState>={}):RewardUnitSyncState=>({year:2026,yearState:'provisional',finalAt:null,dataDate:'2026-12-01',checkedAt:'2026-12-04T18:30:00Z',
  checkedMode:'nightly',checkedAsOf:'2026-12-05',checkedOutcome:'unchanged',request:null,inScope:true,canCorrect:false,...over});
 it('is provisional as at the last check, or the final 31 December snapshot, and absent without a view',()=>{
  expect(rewardReviewSyncLine(null)).toBeNull();
  expect(rewardReviewSyncLine(state())).toEqual({status:'provisional',asOf:'2026-12-05',lastSynced:'2026-12-04T18:30:00Z',refresh:'request',busy:false,failed:false});
  expect(rewardReviewSyncLine(state({checkedAt:null,checkedAsOf:null}))).toMatchObject({asOf:'2026-12-01',lastSynced:null});
  expect(rewardReviewSyncLine(state({checkedAt:null,checkedAsOf:null,dataDate:null}))).toMatchObject({asOf:'2026-12-31'});
  expect(rewardReviewSyncLine(state({yearState:'final',checkedAsOf:'2026-12-31'}))).toMatchObject({status:'final',asOf:'2026-12-31'});
 });
 it('offers a request at draft or the BU CEO, a correction past it to those allowed, and nothing for a legacy year',()=>{
  expect(rewardReviewSyncLine(state({inScope:false,canCorrect:true}))!.refresh).toBe('correct');
  expect(rewardReviewSyncLine(state({inScope:false,canCorrect:false}))!.refresh).toBeNull();
  expect(rewardReviewSyncLine(state({inScope:true,canCorrect:true}))!.refresh).toBe('request');
  expect(rewardReviewSyncLine(state({yearState:'legacy',inScope:true,canCorrect:true}))!.refresh).toBeNull();
 });
 it('is busy while a request is open and failed only when the failure is newer than the last check',()=>{
  const req=(s:'pending'|'running'|'done'|'failed',finishedAt:string|null=null)=>({state:s,requestedAt:'2026-12-05T01:00:00Z',finishedAt});
  expect(rewardReviewSyncLine(state({request:req('pending')}))).toMatchObject({busy:true,failed:false});
  expect(rewardReviewSyncLine(state({request:req('running')}))).toMatchObject({busy:true,failed:false});
  expect(rewardReviewSyncLine(state({request:req('done','2026-12-05T01:02:00Z')}))).toMatchObject({busy:false,failed:false});
  expect(rewardReviewSyncLine(state({request:req('failed','2026-12-05T01:02:00Z')}))).toMatchObject({busy:false,failed:true});
  expect(rewardReviewSyncLine(state({checkedAt:'2026-12-05T02:30:00Z',request:req('failed','2026-12-05T01:02:00Z')}))).toMatchObject({failed:false});
  expect(REWARD_SYNC_POLL_MS).toBeGreaterThanOrEqual(1000);
 });
});

describe('fc1ce5ce — "Data changed since recommendation" (DATA-06)',()=>{
 it('asks for a check only when a recommendation was entered and the grade, salary, company or exclusion changed',()=>{
  const update=(over:Record<string,unknown>={})=>({dataUpdate:{runId:'00000000-0000-4000-8000-000000000001',asOf:'2026-12-05',categories:['grade'] as string[],recommended:true,...over}}) as never;
  expect(rewardDataChangeUnchecked(update())).toBe(true);
  for(const c of ['salary','joined','exclusion'])expect(rewardDataChangeUnchecked(update({categories:[c]}))).toBe(true);
  expect(rewardDataChangeUnchecked(update({categories:['confirmed','notice']}))).toBe(false);
  expect(rewardDataChangeUnchecked(update({recommended:undefined}))).toBe(false);
  expect(rewardDataChangeUnchecked(update({checkedAt:'2026-12-05T03:00:00Z',checkedHow:'kept'}))).toBe(false);
  expect(rewardDataChangeUnchecked({} as never)).toBe(false);
  expect(rewardRecommendationEntered(null)).toBe(false);
  expect(rewardRecommendationEntered({meritBp:null,reason:'  '} as never)).toBe(false);
  expect(rewardRecommendationEntered({meritBp:300} as never)).toBe(true);
  expect(rewardRecommendationEntered({reason:'Fictional reason'} as never)).toBe(true);
 });
});
