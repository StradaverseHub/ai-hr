/** Board efe64e48 / f156ce40 — Reward Desk › Configuration › Approval Matrix, as v42's approvalMatrix(): for the year-end,
 * mid-year and ad hoc cycles, who recommends, submits, approves, checks and sends on, gives final approval, can override
 * and sets, per seat. Pure and client-safe.
 *
 * The cells are DERIVED from the routes the system enforces, never stored: the annual route (bu → bg → gr → ctro → ec,
 * packs/rewards/service.ts ANNUAL_ROUTE) and packs/rewards/offcycle.ts offcycleRoute (mid-year set, ad hoc with the
 * JG 22 Executive Chairman threshold, BU CEO-originated requests and budget exceptions). "Can override" follows the live
 * Role permissions grid's override rows (f156ce40, migration 7830): "Override any input across BUs, until payroll"
 * (override.annual) for year-end, "Override mid-year and ad hoc requests" (override.midyear) for the off-cycle rows. Nothing
 * here is editable: the approval order is fixed so no step can be skipped; access types and the override switches are
 * set on Access › Role permissions. */
import {offcycleRoute} from './offcycle';
import {emptyFacts,emptyRecommendation,type RewardEntry,type RewardRole} from './model';

export const REWARD_MATRIX_SEATS=['bu','bg','gr','ctro','ec'] as const;
export type RewardMatrixSeat=typeof REWARD_MATRIX_SEATS[number];
/** v42's cell codes: Recommends, Submits, Approves, Final approval, Checks · sends on, Can override, Sets, Final
 * (exception), Final · below JG 22, Approves · JG 22+, Final · JG 22 and above. */
export const REWARD_MATRIX_CODES=['R','S','A','F','X','O','N','Z','T','U','E'] as const;
export type RewardMatrixCode=typeof REWARD_MATRIX_CODES[number];
export const REWARD_MATRIX_TONE:Record<RewardMatrixCode,'mute'|'info'|'ok'|'exc'>={R:'mute',S:'info',A:'info',F:'ok',X:'info',O:'exc',N:'ok',Z:'ok',T:'ok',U:'info',E:'ok'};
export type RewardMatrixCycle='yearEnd'|'midYear'|'adhoc';
export type RewardMatrixRow={cycle:RewardMatrixCycle;key:string;cells:Record<RewardMatrixSeat,RewardMatrixCode[]>};
/** The year-end route (packs/rewards/service.ts ANNUAL_ROUTE). */
export const REWARD_ANNUAL_ROUTE:readonly RewardRole[]=['bu','bg','gr','ctro','ec'];
/** The grade from which ad hoc requests go on to the Executive Chairman (offcycleRoute). */
export const REWARD_MATRIX_EC_GRADE=22;

const blank=():Record<RewardMatrixSeat,RewardMatrixCode[]>=>({bu:[],bg:[],gr:[],ctro:[],ec:[]});
const seat=(role:RewardRole)=>(REWARD_MATRIX_SEATS as readonly string[]).includes(role)?role as RewardMatrixSeat:null;
/** One route as cells: the first seat recommends and submits (or only recommends when someone else submits the pack),
 * Group Rewards checks and sends on, the last seat gives final approval (Z for a budget exception), the rest approve. */
function routeCells(route:readonly RewardRole[],opts:{recommendOnly?:boolean;exception?:boolean}={}){
 const cells=blank();
 route.forEach((role,i)=>{const s=seat(role);if(!s)return;
  if(i===0)cells[s]=opts.recommendOnly?['R']:['R','S'];
  else if(i===route.length-1)cells[s]=[opts.exception?'Z':'F'];
  else cells[s]=[role==='gr'?'X':'A'];});
 return cells;
}
/** Ad hoc: the route below the Executive Chairman threshold and the route from it. A seat that is final below the
 * threshold and approves above it is "Final · below JG 22 + Approves · JG 22+"; the seat that only the higher route reaches
 * is "Final · JG 22 and above". */
function thresholdCells(below:readonly RewardRole[],above:readonly RewardRole[]){
 const cells=routeCells(below);
 above.forEach((role,i)=>{const s=seat(role);if(!s)return;
  const last=i===above.length-1,inBelow=below.includes(role),lastBelow=below[below.length-1]===role;
  if(!inBelow)cells[s]=[last?'E':'A'];
  else if(lastBelow&&!last)cells[s]=['T','U'];});
 return cells;
}
const person=(grade:string,promotionGrade:string|null=null):RewardEntry=>({id:'x',source:{employmentId:'x',personId:'x',compensationId:'x',gradeId:null,employeeCode:'x',name:'x',grade,basicCents:0,currency:'MYR',payMode:'monthly',
 hiredOn:'2020-01-01',confirmedOn:'2020-01-01',notice:false,lastPayChange:null,confirmationPayChange:false,performanceReviewId:null,performanceRating:null} as RewardEntry['source'],
 facts:emptyFacts(),recommendation:{...emptyRecommendation(),promotionGrade}} as RewardEntry);

/** Whether CTRO and EC may override, per cycle kind: their effective override.annual and override.midyear levels. */
export type RewardMatrixOverrides={annual:{ctro:boolean;ec:boolean};offcycle:{ctro:boolean;ec:boolean}};
/** The matrix, in v42's row order. */
export function rewardApprovalMatrix(overrides:RewardMatrixOverrides):RewardMatrixRow[]{
 const below=String(REWARD_MATRIX_EC_GRADE-1),at=String(REWARD_MATRIX_EC_GRADE);
 const plain={exceptionReason:'',bgOrigin:false},fromBg={exceptionReason:'',bgOrigin:true},exception={exceptionReason:'Fictional reason',bgOrigin:false};
 // As v42 marks it: year-end, CTRO and EC on the pack's route; mid-year, CTRO and EC (off the route, "Can override"
 // alone); ad hoc, the Executive Chairman only.
 const withOverride=(cells:Record<RewardMatrixSeat,RewardMatrixCode[]>,kind:'annual'|'offcycle'='annual',seats:readonly ('ctro'|'ec')[]=['ctro','ec'])=>{
  for(const s of seats)if(overrides[kind][s]&&(kind==='offcycle'||cells[s].length))cells[s]=[...cells[s],'O'];return cells;};
 const ecSets=blank();ecSets.ec=['N'];
 const midYear=offcycleRoute('midyear',plain,[person(below)]);
 return[
  {cycle:'yearEnd',key:'pack',cells:withOverride(routeCells(REWARD_ANNUAL_ROUTE))},
  {cycle:'yearEnd',key:'buReports',cells:withOverride(routeCells(REWARD_ANNUAL_ROUTE.slice(1),{recommendOnly:true}))},
  {cycle:'yearEnd',key:'ecReports',cells:ecSets},
  {cycle:'midYear',key:'set',cells:withOverride(routeCells(midYear),'offcycle')},
  {cycle:'midYear',key:'buReports',cells:withOverride(routeCells(midYear.slice(1),{recommendOnly:true}),'offcycle')},
  {cycle:'adhoc',key:'increment',cells:withOverride(thresholdCells(offcycleRoute('adhoc',plain,[person(below)]),offcycleRoute('adhoc',plain,[person(at)])),'offcycle',['ec'])},
  {cycle:'adhoc',key:'promotion',cells:withOverride(thresholdCells(offcycleRoute('adhoc',plain,[person('20',below)]),offcycleRoute('adhoc',plain,[person(below,at)])),'offcycle',['ec'])},
  {cycle:'adhoc',key:'buReports',cells:withOverride(thresholdCells(offcycleRoute('adhoc',fromBg,[person(below)]),offcycleRoute('adhoc',fromBg,[person(at)])),'offcycle',['ec'])},
  {cycle:'adhoc',key:'exception',cells:withOverride(routeCells(offcycleRoute('adhoc',exception,[person(below)]),{exception:true}),'offcycle',['ec'])},
 ];
}
