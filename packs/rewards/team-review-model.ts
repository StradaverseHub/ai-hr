/** Reward Desk v42 stage 2: client-safe shapes and pure rules for the Team Review company form, Approvals and Activity
 * (boards 6cf6ad1c, efe64e48, f156ce40; docs/adr/2026-11-30-reward-desk-team-review.md). No money is worked out here. */
import type {RewardRole,RewardStage} from './model';

/** Activity kinds, as the v42 / f156ce40 chips name them. `figures` are recommendation edits; `access` are access and
 *  role-permission changes from the configuration change log. */
export const REWARD_ACTIVITY_KINDS=['submission','approval','return','override','figures','configuration','access','decision','transfer'] as const;
export type RewardActivityKind=typeof REWARD_ACTIVITY_KINDS[number];
export type RewardActivityFilter={kind?:RewardActivityKind;companyId?:string;businessUnitId?:string;subject?:string;actor?:string;from?:string;to?:string;before?:{at:string;id:string}};
export type RewardActivityChange={field:string;before:unknown;after:unknown};
export type RewardActivityRow={id:string;kind:RewardActivityKind;at:string;actorName:string|null;fromStage:string|null;toStage:string|null;action:string|null;
 unitId:string|null;company:string|null;businessUnit:string|null;subjectName:string|null;reason:string|null;changes:RewardActivityChange[];
 config:{area:string;system:boolean;changed:number;lines:{label:string;before:string|null;after:string|null}[]}|null;
 /** 189d139a: a budget transfer step (raised, approved, returned, reversed) with both companies' balances before and after. */
 transfer?:RewardActivityTransfer|null};
export type RewardActivityBalance={company:string|null;poolCents:number;usedCents:number;availableCents:number};
export type RewardActivityTransfer={budget:'salary'|'bonus';plan:'standard'|'h';pool:'merit'|'promotion'|'special'|null;amountCents:number;fromCompany:string|null;toCompany:string|null;
 balances:{from?:{before?:RewardActivityBalance;after?:RewardActivityBalance};to?:{before?:RewardActivityBalance;after?:RewardActivityBalance}}|null};

/** The seat that signs a decision from a stage (v42 names: bu = Company CEO, bg = BU CEO). */
export function rewardActivityActorRole(row:Pick<RewardActivityRow,'kind'|'fromStage'>):RewardRole|null{
 if(row.kind==='configuration'||row.kind==='access')return null;
 const stage=row.fromStage;
 return stage==='draft'?'bu':stage==='bg'||stage==='gr'||stage==='ctro'||stage==='ec'?stage:null;
}

/** Parse the Activity address. Unknown or malformed values are ignored, never trusted. */
export type RewardActivityParams={type?:string;company?:string;bu?:string;person?:string;user?:string;from?:string;to?:string;before?:string;at?:string};
const ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,DATE=/^\d{4}-\d{2}-\d{2}$/,AT=/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d{1,6})?([+-]\d{2}(:?\d{2})?|Z)?$/;
export function rewardActivityFilter(p:RewardActivityParams):RewardActivityFilter{
 const kind=(REWARD_ACTIVITY_KINDS as readonly string[]).includes(p.type??'')?p.type as RewardActivityKind:undefined;
 const text=(v?:string)=>v?.trim().slice(0,120)||undefined;
 return {
  ...(kind?{kind}:{}),...(p.company&&ID.test(p.company)?{companyId:p.company}:{}),...(p.bu&&ID.test(p.bu)?{businessUnitId:p.bu}:{}),
  ...(text(p.person)?{subject:text(p.person)}:{}),...(text(p.user)?{actor:text(p.user)}:{}),
  ...(p.from&&DATE.test(p.from)?{from:p.from}:{}),...(p.to&&DATE.test(p.to)?{to:p.to}:{}),
  ...(p.before&&ID.test(p.before)&&p.at&&AT.test(p.at)?{before:{at:p.at,id:p.before}}:{}),
 };
}
export function rewardActivityQuery(p:RewardActivityParams,over:Partial<Record<keyof RewardActivityParams,string|null>>={}){
 const q=new URLSearchParams();
 for(const [key,value] of Object.entries({...p,...over}))if(value)q.set(key,value);
 const text=q.toString();return text?`?${text}`:'';
}

/** /admin/rewards/change-log addresses open Activity's configuration entries with the same filters. */
export function rewardChangeLogRedirect(p:{area?:string;company?:string;actor?:string;from?:string;to?:string}){
 const access=p.area==='access'||p.area==='group_role'||p.area==='role_permission';
 return `/rewards/activity${rewardActivityQuery({},{type:access?'access':'configuration',company:p.company&&ID.test(p.company)?p.company:null,
  user:p.actor?.trim().slice(0,120)||null,from:p.from&&DATE.test(p.from)?p.from:null,to:p.to&&DATE.test(p.to)?p.to:null})}`;
}

/** v42 approve / send labels per seat (stored codes unchanged: bu = Company CEO, bg = BU CEO). */
export const REWARD_TEAM_ACTION:Readonly<Partial<Record<RewardRole,'submitToBu'|'approve'|'sendToCtro'|'sendToEc'|'finalApprove'>>>={
 bu:'submitToBu',bg:'approve',gr:'sendToCtro',ctro:'sendToEc',ec:'finalApprove'};
/** Where a seat may return the review: the BU CEO to the Company CEO; Group Rewards, CTRO and EC to either. */
export function rewardReturnTargets(stage:RewardStage,roles:readonly RewardRole[]):('bu'|'bg')[]{
 if(stage==='bg'&&roles.includes('bg'))return ['bu'];
 if((stage==='gr'||stage==='ctro'||stage==='ec')&&roles.includes(stage))return ['bg','bu'];
 return [];
}

/** 4f76a39f — the three history years of a review: its own reward year last ("This review", this cycle's calibrated
 *  ratings) and the two before it (final ratings from reward history). Worked out from the review's reward year, never
 *  fixed, and shared by the People table, the person card and the header so they cannot disagree. */
export function rewardReviewYears(year:number):[number,number,number]{
 if(!Number.isInteger(year))throw new Error('Invalid reward year.');
 return [year-2,year-1,year];
}
