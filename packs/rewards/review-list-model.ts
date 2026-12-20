import type {RewardReviewListRow} from './service';
export type RewardReviewFilters={plan?:string;cycle?:string;company?:string;unit?:string;businessGroup?:string;stage?:string;waiting?:string};
/** Filters only narrow rows already admitted by the native read; unknown values show an empty result. */
export function filterRewardReviews(rows:readonly RewardReviewListRow[],filters:RewardReviewFilters,groups:Readonly<Record<string,{groupId:string}>>={}){
 return rows.filter(row=>(!filters.plan||row.creationPlanVersionId===filters.plan)&&(!filters.businessGroup||groups[row.companyId]?.groupId===filters.businessGroup)&&(!filters.cycle||row.cycleId===filters.cycle)&&(!filters.company||row.companyId===filters.company)&&(!filters.unit||row.businessUnitId===filters.unit)&&(!filters.stage||(filters.stage==='returned'?!!row.returnedTo:row.status===filters.stage))&&(filters.waiting!=='1'||row.waiting));
}
export function rewardReviewUpcoming(rows:readonly RewardReviewListRow[]){
 const counts=new Map<string,number>();
 for(const row of rows)if(!row.waiting)for(const seat of new Set(row.laterSeats))counts.set(seat,(counts.get(seat)??0)+1);
 return [...counts].map(([seat,count])=>({seat,count}));
}
export function rewardReviewHref(filters:RewardReviewFilters){
 const query=new URLSearchParams(Object.entries(filters).filter(([,value])=>!!value) as [string,string][]).toString();
 return query?`/rewards/reviews?${query}`:'/rewards/reviews';
}

/** Board ab2ec873: All reviews is removed. Its address (and the legacy review-list filters on Home) opens Approvals in
 *  List view with the same filters: company → co, business unit (or, without one, business group) → bu, and cycle,
 *  stage, waiting and plan as they are. A cancel or delete outcome travels with it. Approvals checks every value
 *  against what the viewer may see. */
export function rewardReviewsRedirect(filters:RewardReviewFilters&{error?:string;deleted?:string;cancelled?:string;deletionError?:string}){
 const text=(value:unknown)=>typeof value==='string'&&value.length>0&&value.length<=500?value:null;
 const pairs:[string,string|null][]=[['view','list'],['co',text(filters.company)],['bu',text(filters.unit)??text(filters.businessGroup)],
  ['cycle',text(filters.cycle)],['stage',text(filters.stage)],['waiting',text(filters.waiting)],['plan',text(filters.plan)],
  ['error',text(filters.error)],['deleted',text(filters.deleted)],['cancelled',text(filters.cancelled)],['deletionError',text(filters.deletionError)]];
 return `/rewards/approvals?${new URLSearchParams(pairs.filter((pair):pair is [string,string]=>pair[1]!==null))}`;
}
