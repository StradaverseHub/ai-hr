/* Panel size by grade. The figures themselves come from panel-rules.ts; null = no maximum. */
import { letteredGrade } from './model';

/** A letter-grade subject has one rater (the line manager); anyone else the cycle's panel size. */
export const panelSizeFor=(grade:string,panelTarget:number|null):number|null=>letteredGrade(grade)?1:panelTarget;
export function overPanelSize(grade:string,panelTarget:number|null,count:number){const size=panelSizeFor(grade,panelTarget);return size!==null&&count>size;}
export const selfRating=(subject:{personId:string|null},rater:{personId:string|null})=>subject.personId===rater.personId;
