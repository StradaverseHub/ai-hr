/** Reward Desk Home (board 2a0572ae, v42 stage 1): the client-safe shapes and pure rules of the role Home. The server
 * read is packs/rewards/home.ts; decisions are in docs/adr/2026-11-30-reward-desk-home.md. No money is worked out
 * here: the year-end table carries no amount, and the off-cycle shares divide database aggregates for display only. */
import type {RewardTimelineReminder} from './timeline-model';
import {rewardDaysUntil} from './calendar';
import type {RewardRole} from './model';
import type {RewardYearDataState} from './data-sync-model';

/** A row's place on the year-end route, as v42 names it (ST map). `preparing` is a review Group Rewards has not
 * released yet; `returned` is a draft whose latest decision was a return. */
export const REWARD_HOME_STAGES=['preparing','draft','returned','bg','gr','ctro','ec','approved','posted'] as const;
export type RewardHomeStage=typeof REWARD_HOME_STAGES[number];
/** v42 pill colours: mute (grey), warn (amber), info (accent), exc (purple), ok (green), block (red). */
export type RewardHomeTone='mute'|'warn'|'info'|'exc'|'ok'|'block';
export const REWARD_HOME_STAGE_TONE:Readonly<Record<RewardHomeStage,RewardHomeTone>>={
 preparing:'mute',draft:'mute',returned:'warn',bg:'info',gr:'info',ctro:'info',ec:'exc',approved:'ok',posted:'ok'};

/** The stored review status, the derived return and the release state, as one Home stage. */
export function rewardHomeStage(status:string,returned:boolean,released:boolean):RewardHomeStage|null{
 if(!released)return 'preparing';
 if(status==='draft')return returned?'returned':'draft';
 return (['bg','gr','ctro','ec','approved','posted'] as const).find(stage=>stage===status)??null;
}
/** The seat that acts at a year-end stage (the annual route is bu → bg → gr → ctro → ec, then Payroll). */
export function rewardHomeStepSeat(stage:RewardHomeStage):RewardRole|null{
 if(stage==='draft'||stage==='returned')return 'bu';
 if(stage==='bg'||stage==='gr'||stage==='ctro'||stage==='ec')return stage;
 return null;
}

/** v42 duePill: overdue (red) below zero days, amber today or tomorrow, grey otherwise. `today` comes from the HR
 * date owner (todayInKualaLumpur); both are ISO dates. */
export type RewardHomeDue={date:string;days:number;tone:'block'|'warn'|'mute';wording:'overdue'|'today'|'tomorrow'|'in'};
export function rewardHomeDue(date:string|null,today:string):RewardHomeDue|null{
 if(!date)return null;
 const days=rewardDaysUntil(date,today);
 return {date,days,tone:days<0?'block':days<=1?'warn':'mute',wording:days<0?'overdue':days===0?'today':days===1?'tomorrow':'in'};
}

/** The order roles are named in, widest scope first; the first one held is the viewer's headline role. */
export const REWARD_HOME_ROLE_ORDER:readonly RewardRole[]=['gr','ctro','ec','bg','bu','pbp','payroll'];
export const rewardHomeRoles=(roles:Iterable<string>)=>REWARD_HOME_ROLE_ORDER.filter(role=>[...roles].includes(role));
/** Payroll alone sees only packs approved for payroll and has no off-cycle side (agreed exception to v42). */
export const rewardHomePayrollOnly=(roles:readonly string[])=>roles.length>0&&roles.every(role=>role==='payroll');

export type RewardHomeRow={
 id:string;companyId:string;company:string;businessUnitId:string;businessUnit:string;
 stage:RewardHomeStage;exempt:boolean;
 /** Due date of the current step from reward_calendar (Payroll date once approved); null when none is set. */
 due:string|null;payrollDue:string|null;expectedRelease:string|null;
 /** Visible people, by the same rules as the review itself; null where the review list would show none. */
 headcount:number|null;
 /** 189d139a: a BU CEO's review included in an active budget-sharing exemption (absent on preparing rows). */
 sharesBudget?:boolean;
 /** The viewer holds the current step and may decide it. */
 waiting:boolean;
 roles:RewardRole[];
 /** 182c7136: the date the review's employee data is as at (reward_unit.snapshot_date; null for a notice only). */
 dataDate?:string|null;
 /** 182c7136: "Updated to 31 Dec data – N people changed" (the final data or a late correction changed this review),
  *  and whether its approver must still accept the update. Null when no update changed it. */
 dataUpdate?:RewardHomeDataUpdate|null;
};
export type RewardHomeDataUpdate={changed:number;pendingAccept:boolean;at:string};
/** The flag from the reader's value (app.reward_data_update_flags); a missing or empty value is no flag. */
export function rewardHomeDataUpdate(value:{changed?:unknown;pendingAccept?:unknown;at?:unknown}|null|undefined):RewardHomeDataUpdate|null{
 if(!value||typeof value.changed!=='number'||value.changed<=0)return null;
 return {changed:value.changed,pendingAccept:value.pendingAccept===true,at:typeof value.at==='string'?value.at:''};
}

/** 182c7136 — every column of the Companies table sorts (URL `sort` and `dir`, as the Approvals list); a sorted table is
 *  one flat list. Ties keep the reading order (business unit, then company). */
export const REWARD_HOME_SORTS=['company','year','dataAsAt','status','due','headcount','waiting'] as const;
export type RewardHomeSort=typeof REWARD_HOME_SORTS[number];
export const rewardHomeSort=(value:unknown):RewardHomeSort|null=>REWARD_HOME_SORTS.includes(value as RewardHomeSort)?value as RewardHomeSort:null;
export function sortRewardHomeRows<R extends RewardHomeRow>(rows:readonly R[],sort:RewardHomeSort|null,dir:'asc'|'desc'):R[]{
 if(!sort)return [...rows];
 const sign=dir==='desc'?-1:1,stage=(row:R)=>REWARD_HOME_STAGES.indexOf(row.stage);
 const value=(row:R):string|number|null=>sort==='company'?row.company.toLocaleLowerCase():sort==='status'?stage(row):sort==='due'?row.due:sort==='headcount'?row.headcount
  :sort==='waiting'?(row.waiting?0:1):sort==='dataAsAt'?row.dataDate??null:0;
 return [...rows].sort((a,b)=>{const x=value(a),y=value(b);
  // Empty values (no due date, no headcount) always come last.
  if(x===null||y===null)return x===y?compareRewardHomeRows(a,b):x===null?1:-1;
  return (x<y?-1:x>y?1:0)*sign||compareRewardHomeRows(a,b);});
}
export type RewardHomeBusinessUnit={id:string;label:string;companies:number};
export type RewardHome={
 today:string;
 cycle:{year:number;names:string[]}|null;
 /** Latest snapshot date of the released reviews in view (companies can differ; each form shows its own). */
 snapshot:string|null;
 /** 182c7136: the reward years in view (newest first) and the picked year's data state (provisional until the
  *  31 December data is taken, then final; legacy for a year that ended before the nightly sync). */
 years?:number[];
 yearData?:{state:RewardYearDataState;finalAt:string|null};
 roles:RewardRole[];
 /** Group Rewards, CTRO or EC through a whole-group grant. */
 wholeGroup:boolean;
 businessUnits:RewardHomeBusinessUnit[];
 /** The picked business unit (URL), or null for all of them. */
 businessUnit:string|null;
 rows:RewardHomeRow[];
 /** Every company of the year in view with the viewer's roles on it, before the business-unit filter (role line). */
 scope:{company:string;businessUnit:string;roles:RewardRole[]}[];
 waiting:number;approved:number;
 /** Off-cycle requests at the viewer's step, by company: the red dot on the switch and the company pills. */
 offcycleWaiting:{id:string;companyId:string}[];
 /** Board ab2ec873: the viewer may open Approvals › Promotions in these companies (Group Rewards with the Promotion
  *  nominations row), the same predicate as the nominations read. */
 promotions:boolean;
 /** Board 0015f666: the cycle timeline's activities and milestones whose owner role the viewer holds, from 7 days
  *  before they start until they are marked done (app.reward_timeline_reminders). */
 reminders?:RewardTimelineReminder[];
};

/** 182c7136 — the reward year Home opens on: the one asked for (URL) when it is in view, else the current year (the
 *  HR date owner's today), else the latest year in view. */
export function rewardHomeYear(years:readonly number[],today:string,requested?:number|null){
 if(requested&&years.includes(requested))return requested;
 const current=Number(today.slice(0,4));
 return years.includes(current)?current:Math.max(...years);
}

/** Rows under their business-unit heading, in reading order (business unit, then company). */
export function rewardHomeGroups(rows:readonly RewardHomeRow[]){
 const groups=new Map<string,{id:string;label:string;rows:RewardHomeRow[]}>();
 for(const row of rows){const group=groups.get(row.businessUnitId)??{id:row.businessUnitId,label:row.businessUnit,rows:[]};group.rows.push(row);groups.set(row.businessUnitId,group);}
 return [...groups.values()];
}
export const compareRewardHomeRows=(a:RewardHomeRow,b:RewardHomeRow)=>a.businessUnit.localeCompare(b.businessUnit)||a.businessUnitId.localeCompare(b.businessUnitId)
 ||a.company.localeCompare(b.company)||a.id.localeCompare(b.id);

/** Distinct companies of the rows, with the visible people of each (summed over its reviews; null when none is known). */
export function rewardHomeCompanies(rows:readonly RewardHomeRow[]){
 const out=new Map<string,{id:string;label:string;headcount:number|null}>();
 for(const row of rows){const company=out.get(row.companyId)??{id:row.companyId,label:row.company,headcount:null};
  if(row.headcount!==null)company.headcount=(company.headcount??0)+row.headcount;out.set(row.companyId,company);}
 return [...out.values()].sort((a,b)=>a.label.localeCompare(b.label)||a.id.localeCompare(b.id));
}

/** Off-cycle side (v42 ocHome). Counts by status; share of the year-end remainder in basis points (display only). */
export type RewardHomeOffcycleRequest={id:string;kind:'adhoc'|'midyear';exception:boolean;status:string;returned:boolean;company:string;unit:string;due:string|null;people:number|null};
export function rewardHomeOffcycleSummary(requests:readonly RewardHomeOffcycleRequest[],waitingIds:ReadonlySet<string>,kind:'adhoc'|'midyear'){
 const mine=requests.filter(r=>r.kind===kind),open=mine.filter(r=>r.status!=='approved');
 const count=(statuses:readonly string[])=>open.filter(r=>statuses.includes(r.status)).length;
 const nextDue=open.map(r=>r.due).filter((d):d is string=>!!d).sort()[0]??null;
 return {open,waiting:open.filter(r=>waitingIds.has(r.id)).length,withBg:count(['bg']),withGr:count(['gr']),withCtroEc:count(['ctro','ec']),draft:count(['draft']),nextDue};
}
export function rewardHomeShareBp(part:number,whole:number){return whole>0?Math.round(part*10000/whole):null;}
