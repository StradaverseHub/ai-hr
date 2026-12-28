/** Board 07c1e459 — what counts as a change on My Profile, and how a hidden number is typed over. Pure and client-safe: the
 * editor uses it to decide what to mark and what to send; the server compares again for itself (core/profile-edit.ts). */
import type {EssScalar} from './personnel-ess-model';

const isEmpty=(value:EssScalar|undefined)=>value===undefined||value===null||value==='';

/** Whether two values of one field are the same to the person reading them: nothing recorded and an emptied box are the same,
 * numbers compare as numbers ("4200.00" and 4200), everything else as its text. */
export function sameEssValue(field:{readonly type:string},a:EssScalar|undefined,b:EssScalar|undefined):boolean{
 if(isEmpty(a)||isEmpty(b))return isEmpty(a)&&isEmpty(b);
 if((field.type==='number'||field.type==='currency')&&Number.isFinite(Number(a))&&Number.isFinite(Number(b)))return Number(a)===Number(b);
 return String(a)===String(b);
}

const BULLETS=/[•●∙·]/g;
/** What the box of a hidden number holds after an edit, given the hidden form it was drawn with ("•••• 5521").
 *
 * The screen never receives the full number, so the hidden form is only a picture of it: it can be replaced, never corrected.
 *   · the hidden form unchanged, or brought back by the browser's own undo: nothing was changed;
 *   · something was only taken away from it (Backspace, Delete, Cut): the box is emptied. What is left over are digits of the
 *     hidden form that nobody entered, and they are never taken for a number;
 *   · something was entered and no bullet is left: the box says what the person entered. A full number that ends in the same
 *     digits as the hidden one is therefore kept whole;
 *   · something was entered beside bullets that are still there: only what was entered counts.
 * A bullet is never part of the answer. `untouched` says whether the box still showed the hidden form before this edit. */
export function maskedEdit(mask:string,next:string,edit:{untouched:boolean;deleted?:boolean}={untouched:true}):{changed:false}|{changed:true;value:string|null}{
 if(next===mask)return {changed:false};
 const entered=(text:string)=>({changed:true as const,value:text.replace(BULLETS,'').trim()||null});
 if(!edit.untouched)return entered(next);
 if(edit.deleted)return {changed:true,value:null};
 if(next.replace(BULLETS,'')===next)return entered(next);
 const most=Math.min(mask.length,next.length);let start=0,end=0;
 while(start<most&&mask[start]===next[start])start++;
 while(end<most-start&&mask[mask.length-1-end]===next[next.length-1-end])end++;
 return entered(next.slice(start,next.length-end));
}
