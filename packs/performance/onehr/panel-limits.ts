/* The 360's limits, one function per rule. null = no maximum. */
import { letteredGrade } from './model';

/** The most people one person rates in a cycle, in any relationship, when the cycle names none. */
export const DEFAULT_RATER_CAP=4;
export const raterCapOf=(policy:{raterCap?:number|null}):number|null=>policy.raterCap===undefined?DEFAULT_RATER_CAP:policy.raterCap;
/** A letter-grade subject has one rater (the line manager); anyone else the cycle's panel size. */
export const panelSizeFor=(grade:string,panelTarget:number|null):number|null=>letteredGrade(grade)?1:panelTarget;
export function overPanelSize(grade:string,panelTarget:number|null,count:number){const size=panelSizeFor(grade,panelTarget);return size!==null&&count>size;}
/** Why this person can't be given one more person to rate, or null. It holds for every administrator. */
export function raterCapRefusal(name:string|null,load:number,cap:number|null):string|null{
 if(cap===null||load<cap)return null;
 return `${name||'This person'} already rates ${load} ${load===1?'person':'people'} this cycle, the most allowed. The super admin sets that limit in the cycle's 360 rules.`;
}
export const selfRating=(subject:{personId:string|null},rater:{personId:string|null})=>subject.personId===rater.personId;
