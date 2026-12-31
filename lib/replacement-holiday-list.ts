/** 274894d1 — the list of the page "Replacement public holidays": its address and what a row says. Browser-safe. */
import type {SkippedReplacementDay} from './holiday-replacement';

/** What the Result filter offers. `leave` is not a result of its own: a day that was given while leave already covered it. */
export const REPLACEMENT_RESULTS=['assigned','hr','waiting','none','leave'] as const;
export type ReplacementResultFilter=(typeof REPLACEMENT_RESULTS)[number];
export type ReplacementResult=Exclude<ReplacementResultFilter,'leave'>;
export type ReplacementListFilters={q?:string;company?:string;result?:ReplacementResultFilter;year?:string};
export type ReplacementLeave={requestId:string;status:'pending'|'approved';from:string;to:string};
export type ReplacementCaseRow={
 id:string;employmentId:string;name:string;code:string|null;
 /** The public holiday, which is also the rest day. `movedTo` is its date today, when that is another one. */
 sourceDate:string;sourceName:string;movedTo:string|null;
 replacementDate:string|null;proposedDate:string|null;
 result:ReplacementResult;reason:string;manual:boolean;manualReason:string|null;
 /** Assigned, and no rule is on for the date any more: the day stays. */
 ruleOff:boolean;skipped:SkippedReplacementDay[];
 /** When the day was given, or when the case was last checked. */
 at:string;
 leave:ReplacementLeave[];
};
export type ReplacementHistoryEntry={
 id:string;at:string;/** Null: the system. */by:string|null;
 sourceDate:string;sourceName:string;from:string|null;to:string|null;proposed:string|null;
 result:ReplacementResult;reason:string;manual:boolean;manualReason:string|null;skipped:SkippedReplacementDay[];
};
export type ReplacementHistory={id:string;name:string;code:string|null;sourceDate:string;sourceName:string;entries:ReplacementHistoryEntry[]};

const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const REPLACEMENT_HISTORY_PARAM='history';
type Address=Record<string,string|string[]|undefined>;
const one=(sp:Address,key:string)=>{const value=sp[key];return typeof value==='string'?value.trim():'';};
/** The filters of an address. What cannot be read is no filter, as when a field is left empty. */
export function replacementListFilters(sp:Address):ReplacementListFilters{
 const q=one(sp,'q').slice(0,100),company=one(sp,'company').toLowerCase(),result=one(sp,'result'),year=one(sp,'year');
 return {...(q?{q}:{}),...(UUID.test(company)?{company}:{}),...((REPLACEMENT_RESULTS as readonly string[]).includes(result)?{result:result as ReplacementResultFilter}:{}),...(/^20\d\d$/.test(year)?{year}:{})};
}
export const replacementHistoryId=(sp:Address)=>{const id=one(sp,REPLACEMENT_HISTORY_PARAM).toLowerCase();return UUID.test(id)?id:null;};
export const replacementListParams=(filters:ReplacementListFilters):Record<string,string|undefined>=>({q:filters.q,company:filters.company,result:filters.result,year:filters.year});
/** The function came in 2026; no case is older than the first rule or than that year. */
const FIRST_YEAR=2026;
export function replacementListYears(today:string,starts:readonly string[],chosen?:string):string[]{
 const now=Number(today.slice(0,4)),first=Math.min(FIRST_YEAR,now-1,...starts.map(date=>Number(date.slice(0,4))));
 const years=Array.from({length:now+1-first+1},(_,n)=>String(now+1-n));
 return chosen&&!years.includes(chosen)?[...years,chosen].sort((a,b)=>b.localeCompare(a)):years;
}
