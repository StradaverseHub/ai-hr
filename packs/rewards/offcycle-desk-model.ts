/** Reward Desk v42 Off-Cycle (board 606b13aa, umbrella efe64e48): the pure rules of the Off-Cycle page. No money is
 * computed here; amounts come from the off-cycle engine (packs/rewards/offcycle.ts) and the database balances. */
import type {RewardRole} from './model';
import type {RewardHomeTone} from './home-model';
import {offcycleReturnSeat,type OffcycleDetails} from './offcycle';

export type OffcycleDeskStatus='draft'|'returned'|'bg'|'gr'|'ctro'|'ec'|'approved'|'posted'|'rejected';
/** v42 OC_ST colours. */
export const OFFCYCLE_STATUS_TONE:Readonly<Record<OffcycleDeskStatus,RewardHomeTone>>={
 draft:'mute',returned:'warn',bg:'info',gr:'info',ctro:'info',ec:'exc',approved:'ok',posted:'ok',rejected:'block'};
/** v42 OC_SLA (days allowed at each step); a company's reward calendar may set its own (reward_calendar.offcycle_*_days). */
export const OFFCYCLE_SLA_DAYS={bg:5,gr:3,ctro:3,ec:3,returned:5} as const;
export type OffcycleSla={bg:number;gr:number;ctro:number;ec:number;returned:number};
export const offcycleSla=(calendar:Partial<Record<keyof OffcycleSla,number|null>>|null):OffcycleSla=>({
 bg:calendar?.bg??OFFCYCLE_SLA_DAYS.bg,gr:calendar?.gr??OFFCYCLE_SLA_DAYS.gr,ctro:calendar?.ctro??OFFCYCLE_SLA_DAYS.ctro,
 ec:calendar?.ec??OFFCYCLE_SLA_DAYS.ec,returned:calendar?.returned??OFFCYCLE_SLA_DAYS.returned});

export function offcycleDeskStatus(status:string,returned:boolean):OffcycleDeskStatus|null{
 if(status==='draft')return returned?'returned':'draft';
 return (['bg','gr','ctro','ec','approved','posted','rejected'] as const).find(s=>s===status)??null;
}
/** Open requests are on their route or being prepared; drafts and returned requests hold no budget. */
export const offcycleOpen=(status:OffcycleDeskStatus)=>['draft','returned','bg','gr','ctro','ec'].includes(status);
export const offcycleHolds=(status:OffcycleDeskStatus)=>['bg','gr','ctro','ec','approved','posted'].includes(status);

/** Days after the step was entered that it falls due (v42 addDays(TODAY, OC_SLA[step])). */
export function offcycleDueDays(status:OffcycleDeskStatus,sla:OffcycleSla):number|null{
 return status==='returned'?sla.returned:status==='bg'||status==='gr'||status==='ctro'||status==='ec'?sla[status]:null;
}

/** Whether the request waits on the viewer: at a step the viewer holds (with the decide capability), or returned to the
 * viewer's seat (with the raise capability). The subject of a request never sees it, so never waits on it. */
export function offcycleWaitsOn(input:{status:OffcycleDeskStatus;roles:readonly string[];decide:boolean;raise:boolean;details:OffcycleDetails|null}):boolean{
 const {status,roles}=input;
 if(status==='bg'||status==='gr'||status==='ctro'||status==='ec')return input.decide&&roles.includes(status);
 if(status==='returned')return input.raise&&roles.includes(offcycleReturnSeat(input.details));
 return false;
}

export type OffcycleRouteStep={seat:RewardRole;state:'done'|'current'|'next'};
/** The route strip of a request: every seat before the current step is done; the requester's seat is current while the
 * request is being prepared or returned; everything is done once approved. */
export function offcycleRouteStrip(route:readonly RewardRole[],status:OffcycleDeskStatus):OffcycleRouteStep[]{
 if(status==='approved'||status==='posted')return route.map(seat=>({seat,state:'done'}));
 const at=status==='draft'||status==='returned'||status==='rejected'?0:route.indexOf(status as RewardRole);
 return route.map((seat,i)=>({seat,state:status==='rejected'?'next':i<at?'done':i===at?'current':'next'}));
}

/** v42 sections of the list: waiting on the viewer, everything else open, then completed. */
export type OffcycleSection='waiting'|'open'|'done';
export const offcycleSection=(status:OffcycleDeskStatus,waiting:boolean):OffcycleSection=>waiting?'waiting':offcycleOpen(status)?'open':'done';

/** Effective-date choices of a request: the first of each month of the budget year after the annual award's date. */
export function offcycleEffectiveMonths(budgetYear:number,annualFrom:string):string[]{
 return Array.from({length:12},(_,i)=>`${budgetYear}-${String(i+1).padStart(2,'0')}-01`).filter(day=>day>annualFrom);
}
/** v42: an effective date from 1 October makes the person ineligible for the next year-end increment (note only). */
export const offcycleInsideYearEndWindow=(effectiveFrom:string)=>Number(effectiveFrom.slice(5,7))>=10;
