/** 274894d1 — what a roster change does to replacement public holidays: the shape the server answers with and the screens show.
 * Browser-safe. The service is core/roster-replacement-holidays.ts. */
import type {SkippedReplacementDay} from './holiday-replacement';

/** assign: a public holiday gets its replacement public holiday; move: it gets another day; takeBack: it has none any more;
 *  review: nothing is assigned, or the day stays, and HR (or a rule) decides. */
export type RosterReplacementKind='assign'|'move'|'takeBack'|'review';
export type RosterReplacementRow={
 employmentId:string;name:string;code:string|null;
 holidayId:string;holidayName:string;/** The public holiday, and the rest day it falls on. */holidayDate:string;
 kind:RosterReplacementKind;from:string|null;to:string|null;/** The day HR may still choose, when it was not assigned. */proposed:string|null;reason:string;
 skipped:SkippedReplacementDay[];
};
export type RosterReplacementQuestion={
 /** What Confirm saves together with the roster. Empty: nothing to ask. */
 rows:RosterReplacementRow[];
 /** What stays open. It never holds the roster back; the screen says it in one line, or in the list with the others. */
 notes:RosterReplacementRow[];
 /** Names `rows` exactly. It is no permission: the second post is checked like the first, and asked again when the answer differs. */
 digest:string;
 /** How many employees the roster change is for. */
 employees:number;
 /** The answer is no longer the one that was confirmed. */
 changed?:boolean;
};
/** How a background roster job settled the replacement public holidays of its employees. */
export type RosterReplacementResult={
 /** Public holidays saved as the list said, and those HR still decides. */
 saved:number;review:number;
 /** Employees who got another day than the list that was confirmed, because something changed before the job ran. */
 differing:{name:string;code:string|null;holidayDate:string;confirmed:string|null;saved:string|null}[];differingTotal:number;
 /** Employees the minute check settles instead. */
 later:number;
};
/** The hidden field and the name of the digest HR confirmed, on every form that saves roster days. */
export const REPLACEMENT_ANSWER_FIELD='replacementAnswer';
/** The list of replacement public holidays, narrowed to what a roster change left open. */
export const REPLACEMENT_LIST_PATH='/admin/holidays/replacements';
export function replacementListHref(p:{code?:string|null;year?:string}={}){
 const query=new URLSearchParams({...(p.code?{q:p.code}:{}),...(p.year?{year:p.year}:{})}).toString();
 return REPLACEMENT_LIST_PATH+(query?`?${query}`:'');
}
/** The public holiday is before the date public holidays move from: it stays where it is, and nobody has to decide anything. */
export const REPLACEMENT_BEFORE_START='policy_unconfirmed';
/** Reasons that wait for no decision of HR: the public holiday is before the start, or its date is not confirmed yet. */
export const REPLACEMENT_WAITING_REASONS:readonly string[]=[REPLACEMENT_BEFORE_START,'source_unconfirmed'];
