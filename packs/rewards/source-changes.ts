/** 40bf44f7 / 182c7136 — what a source refresh changes, by category, as one pure rule shared by the per-review refresh
 * (service.ts planSourceRefreshTx, previewed and confirmed by Group Rewards) and the nightly / 31 December data sync
 * (data-sync-job.ts, the system). No database access and no money worked out: it compares the stored source with the
 * roster as Employee Core stands on the data date. */
import {isDeepStrictEqual} from 'node:util';
import {applyConfidentialityFloor,emptyFacts,type RewardFacts,type RewardSource} from './model';

/** `other` is a source change outside the named categories (for example a newly closed performance review); it is shown
 *  so no person loses verification silently. `exclusion` (182c7136) is a new basic-salary change dated inside the
 *  review's salary-increase exclusion window; it is always also `salary`. */
export const rewardRefreshCategories=['joined','left','confirmed','notice','grade','salary','exclusion','other'] as const;
export type RewardRefreshCategory=typeof rewardRefreshCategories[number];

export type RewardSourceChangeEntry={id:string;employmentId:string;source:RewardSource;facts:RewardFacts};
export type RewardSourceChange<E extends RewardSourceChangeEntry=RewardSourceChangeEntry>={entry:E|null;employmentId:string;source:RewardSource;categories:RewardRefreshCategory[]};
/** Why a person on the review is no longer in the roster: terminated on or before the data date, else the last day of
 *  their assignment to the review's business unit (moved out). */
export type RewardSourceLeaver={terminatedOn:string|null;movedOn:string|null;deletedOn?:string|null};

/** The facts a refresh writes: verification cleared, confidentiality moved with the derived floor (6fd08f37). */
export const rewardRefreshedFacts=(c:RewardSourceChange):RewardFacts=>c.entry&&!c.categories.length?c.entry.facts:c.entry
 ?{...c.entry.facts,confidentiality:applyConfidentialityFloor(c.entry.facts.confidentiality,c.entry.source.confidentialityFloor,c.source.confidentialityFloor),reviewed:false}
 :{...emptyFacts(),confidentiality:c.source.confidentialityFloor??'standard'};

/** The changes from the stored entries to the roster as at `asOf`, in entry order then new joiners in roster order.
 *  A leaver keeps their entry and is marked left; a person whose source did not change is not listed; a snapshot taken
 *  before pay-change history existed gains an empty history silently (listed with no category, verification kept). */
export function rewardSourceChanges<E extends RewardSourceChangeEntry>(entries:readonly E[],roster:ReadonlyMap<string,RewardSource>,asOf:string,
 leaver:(employmentId:string)=>RewardSourceLeaver,window?:{blockedFrom?:string|null;blockedTo?:string|null}):RewardSourceChange<E>[]{
 const changes:RewardSourceChange<E>[]=[];
 const inWindow=(on:string)=>!!window?.blockedFrom&&!!window.blockedTo&&on>=window.blockedFrom&&on<=window.blockedTo;
 for(const entry of entries){
  const old=entry.source,next=roster.get(entry.employmentId);
  if(!next){
   if(old.leftOn)continue;
   const gone=leaver(entry.employmentId);
   changes.push({entry,employmentId:entry.employmentId,source:{...old,leftOn:gone.deletedOn??gone.terminatedOn??gone.movedOn??asOf,leftReason:gone.deletedOn?'deleted':gone.terminatedOn?'terminated':'moved'},categories:['left']});
   continue;
  }
  const source:RewardSource={...next,...(old.onehrFactImport?{onehrFactImport:old.onehrFactImport}:{})};
  if(isDeepStrictEqual(source,old))continue;
  // 8ad87ae8: a snapshot taken before pay-change history was recorded gains an empty history silently.
  const {payChanges,...rest}=source;
  if(old.payChanges===undefined&&!payChanges?.length&&isDeepStrictEqual(rest,old)){changes.push({entry,employmentId:entry.employmentId,source,categories:[]});continue;}
  const categories:RewardRefreshCategory[]=[];
  if(old.leftOn)categories.push('joined');
  if(next.confirmedOn&&next.confirmedOn!==old.confirmedOn)categories.push('confirmed');
  if(next.notice&&!old.notice)categories.push('notice');
  if(next.gradeId!==old.gradeId||next.grade!==old.grade)categories.push('grade');
  if(next.compensationId!==old.compensationId||next.basicCents!==old.basicCents||next.currency!==old.currency||next.payMode!==old.payMode||!isDeepStrictEqual(next.payChanges,old.payChanges))categories.push('salary');
  const before=new Set((old.payChanges??[]).map(change=>`${change.on}:${change.basicCents}`));
  if((next.payChanges??[]).some(change=>inWindow(change.on)&&!before.has(`${change.on}:${change.basicCents}`)))categories.push('exclusion');
  changes.push({entry,employmentId:entry.employmentId,source,categories:categories.length?categories:['other']});
 }
 const existing=new Set(entries.map(entry=>entry.employmentId));
 for(const [employmentId,source] of roster)if(!existing.has(employmentId))changes.push({entry:null,employmentId,source,categories:['joined']});
 return changes;
}

/** People changed per category (a person can be in several). */
export function rewardSourceChangeCounts(changes:readonly RewardSourceChange[]){
 return Object.fromEntries(rewardRefreshCategories.map(category=>[category,changes.filter(change=>change.categories.includes(category)).length])) as Record<RewardRefreshCategory,number>;
}
