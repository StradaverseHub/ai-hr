/** Boards 182c7136 + 88e26a6f — the client-safe wording rules of the reward year's data: the "Data as at" value shown on
 * Home and the Data Centre status line. Pure: the server reads are app.reward_year_data_states and
 * app.reward_data_sync_status (migration 8270); dates come from the HR date owner. No pay value. */

/** provisional: before the 31 December data is taken (the nightly sync keeps reviews being prepared up to date);
 *  final: taken as at 31 December in the first run after it; legacy: a year that ended before the sync existed. */
export type RewardYearDataState='provisional'|'final'|'legacy';
export type RewardYearStates=Readonly<Record<string,{state:RewardYearDataState;finalAt:string|null}>>;

export const rewardYearState=(states:RewardYearStates|null|undefined,year:number):RewardYearDataState=>states?.[String(year)]?.state??'provisional';

/** The "Data as at" cell: 31 December of the reward year, provisional (with the date the review's data is really as at)
 *  or final; a legacy year shows the review's own data date. */
export type RewardDataAsAt={date:string;state:RewardYearDataState;using:string|null};
export function rewardDataAsAt(year:number,dataDate:string|null,state:RewardYearDataState):RewardDataAsAt{
 if(state==='legacy')return{date:dataDate??`${year}-12-31`,state,using:null};
 return{date:`${year}-12-31`,state,using:state==='provisional'?dataDate:null};
}

export type RewardDataSyncStatus={
 year:number;state:RewardYearDataState;finalAt:string|null;
 /** 182c7136: whole-group Group Rewards may "Refresh 31 Dec data" (the year's data is final). */
 canCorrect?:boolean;
 latest:{mode:'nightly'|'final';attempt:number;klDay:string;asOf:string;endedAt:string|null;state:'running'|'done'|'partial'|'failed'}|null;
 lastSynced:{at:string;asOf:string;mode:'nightly'|'final';state:'done'|'partial';failedReviews:number;changedRecords:number;notSynced:{company:string;reason:string}[]}|null;
};
/** The attempts a night (the first run and three hourly retries). */
export const REWARD_DATA_SYNC_ATTEMPTS=4;

export type RewardDataSyncLine=
 |{kind:'legacy';tone:'mute'}
 |{kind:'final';tone:'ok';takenAt:string|null}
 |{kind:'failed';tone:'block';failedAt:string;retryAt:string;using:string|null}
 |{kind:'stillFailing';tone:'block';failedAt:string;using:string|null}
 |{kind:'running';tone:'info';lastSynced:string|null}
 |{kind:'partial';tone:'warn';lastSynced:string;companies:number}
 |{kind:'synced';tone:'ok';lastSynced:string}
 |{kind:'none';tone:'mute'};

const plusHour=(iso:string)=>new Date(Date.parse(iso)+3600_000).toISOString();

/** The one status line under the Data Centre title. A failed latest run is shown first (with the next retry, or
 *  "still failing" after the night's last attempt); otherwise a running run, then the last completed run. */
export function rewardDataSyncLine(status:RewardDataSyncStatus|null):RewardDataSyncLine{
 if(!status)return{kind:'none',tone:'mute'};
 if(status.state==='legacy')return{kind:'legacy',tone:'mute'};
 if(status.state==='final')return{kind:'final',tone:'ok',takenAt:status.finalAt};
 const latest=status.latest,last=status.lastSynced;
 if(latest?.state==='failed'&&latest.endedAt){
  const using=last?.asOf??null;
  return latest.attempt>=REWARD_DATA_SYNC_ATTEMPTS?{kind:'stillFailing',tone:'block',failedAt:latest.endedAt,using}:{kind:'failed',tone:'block',failedAt:latest.endedAt,retryAt:plusHour(latest.endedAt),using};
 }
 if(latest?.state==='running')return{kind:'running',tone:'info',lastSynced:last?.at??null};
 if(last&&last.failedReviews>0)return{kind:'partial',tone:'warn',lastSynced:last.at,companies:last.failedReviews};
 if(last)return{kind:'synced',tone:'ok',lastSynced:last.at};
 return{kind:'none',tone:'mute'};
}

/** 182c7136 — Data Centre › What changed (app.reward_data_changes): the runs of the year that changed, compared or could
 *  not update a review, and one keyset page of rows by company or by person. Counts, names and categories only. */
export const REWARD_DATA_CHANGES_BY=['company','person'] as const;
export const REWARD_DATA_CHANGES_OUTCOMES=['all','applied','pending','failed'] as const;
export type RewardDataChangesBy=typeof REWARD_DATA_CHANGES_BY[number];
export type RewardDataChangesOutcome=typeof REWARD_DATA_CHANGES_OUTCOMES[number];
export type RewardDataChangeRun={id:string;mode:'nightly'|'final'|'correction';asOf:string;at:string;actorKind:'system'|'user';changedRecords:number;pendingReviews:number;failedReviews:number};
export type RewardDataChangeCompanyRow={key:string;unitId:string;company:string;runId:string;mode:RewardDataChangeRun['mode'];asOf:string;at:string;
 outcome:'applied'|'pending'|'failed';reason:string|null;stage:string|null;changed:number;counts:Record<string,number>;needsAccept:boolean;acceptedAt:string|null};
export type RewardDataChangePersonRow={key:string;unitId:string;company:string;runId:string;mode:RewardDataChangeRun['mode'];asOf:string;at:string;
 employeeCode:string;name:string;categories:string[];applied:boolean};
export type RewardDataChanges={year:number;size:number;total:number;more:boolean;runs:RewardDataChangeRun[]}&
 ({by:'company';rows:RewardDataChangeCompanyRow[]}|{by:'person';rows:RewardDataChangePersonRow[]});
export const rewardDataChangesBy=(value:unknown):RewardDataChangesBy=>value==='person'?'person':'company';
export const rewardDataChangesOutcome=(value:unknown):RewardDataChangesOutcome=>REWARD_DATA_CHANGES_OUTCOMES.includes(value as RewardDataChangesOutcome)?value as RewardDataChangesOutcome:'all';
/** "1,000+" past the cap (the reader counts at most 1,001 rows). */
export const rewardDataChangesTotal=(total:number)=>total>1000?{count:1000,capped:true}:{count:total,capped:false};

/** fc1ce5ce — one review's sync state (app.reward_unit_sync_state, migration 8860): the year's data state, the review's
 *  last check by a run, its latest "Refresh data" request and what the viewer may do. */
export type RewardSyncMode='nightly'|'final'|'correction'|'catchup'|'request';
export type RewardUnitSyncState={year:number;yearState:RewardYearDataState;finalAt:string|null;dataDate:string|null;
 checkedAt:string|null;checkedMode:RewardSyncMode|null;checkedAsOf:string|null;checkedOutcome:'applied'|'pending'|'unchanged'|null;
 request:{state:'pending'|'running'|'done'|'failed';requestedAt:string;finishedAt:string|null}|null;inScope:boolean;canCorrect:boolean};

/** The Team Review sync line: "Last synced" (the last check, else the review's data date), "Provisional (as at …)"
 *  or "Final snapshot – 31 Dec", and the one Refresh action the viewer has: ask for an update (reviews at draft or
 *  with the BU CEO) or correct with a reason (Group Rewards, the CTRO, HR Admin (Rewards)); none otherwise. */
export type RewardReviewSyncLine={status:RewardYearDataState;asOf:string;lastSynced:string|null;refresh:'request'|'correct'|null;busy:boolean;failed:boolean};
export function rewardReviewSyncLine(state:RewardUnitSyncState|null):RewardReviewSyncLine|null{
 if(!state)return null;
 const status=state.yearState,asOf=status==='final'?`${state.year}-12-31`:state.checkedAsOf??state.dataDate??`${state.year}-12-31`;
 const busy=state.request?.state==='pending'||state.request?.state==='running';
 const failed=state.request?.state==='failed'&&(!state.checkedAt||!!state.request.finishedAt&&state.request.finishedAt>state.checkedAt);
 const refresh=status==='legacy'?null:state.inScope?'request':state.canCorrect?'correct':null;
 return{status,asOf,lastSynced:state.checkedAt,refresh,busy,failed};
}
/** How often the open page asks whether a requested update has finished (one statement each time). */
export const REWARD_SYNC_POLL_MS=5000;
