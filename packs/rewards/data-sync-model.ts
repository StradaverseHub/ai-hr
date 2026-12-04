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
