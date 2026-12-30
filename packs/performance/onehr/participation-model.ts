import { belowMinGrade, isGradeH } from './core-participation';

/** Source participation(): adding/removing somebody never changes their right to rate colleagues. */
export type ParticipationOverride = 'add' | 'remove' | null;
/** D-P1-22: 'unit_out' is the cycle exclusion rule (company or exact department not taking part). */
export type ParticipationReason = 'added' | 'removed' | 'confirmed' | 'not_confirmed' | 'confirmed_after_open' | 'left' | 'native_rule' | 'existing_review' | 'unit_out' | 'grade_h' | 'below_min_grade';
/** Precedence (ADR-0150): left, then Grade H (never in the normal review, whatever was added), then the cycle's lowest job grade, then the unit rule, then the per-person override, then the opening rule. */
export function assessmentParticipation(input:{left:boolean;yearsOfService:number|null;confirmationDate:string|null;override?:ParticipationOverride;unitOut?:boolean;jobGrade?:string|null;minJobGrade?:number|null},openedOn:string):{takingPart:boolean;reason:ParticipationReason} {
 if(input.left)return {takingPart:false,reason:'left'};
 if(gradeHOutside(input.jobGrade))return {takingPart:false,reason:'grade_h'};
 if(belowFloor(input.jobGrade,input.minJobGrade))return {takingPart:false,reason:'below_min_grade'};
 if(input.unitOut)return {takingPart:false,reason:'unit_out'};
 if(input.override)return {takingPart:input.override==='add',reason:input.override==='add'?'added':'removed'};
 if((input.yearsOfService??0)>1)return {takingPart:true,reason:'confirmed'};
 if(!input.confirmationDate)return {takingPart:false,reason:'not_confirmed'};
 if(openedOn&&input.confirmationDate.slice(0,10)>openedOn)return {takingPart:false,reason:'confirmed_after_open'};
 return {takingPart:true,reason:'confirmed'};
}
/** Native employment owns service dates. A one-year anniversary is not MORE than one year.
 * The source package has no employee export; imported historical service values cannot be inferred. */
export function serviceBeyondYear(hiredOn:string,asOf:string):boolean {
 const anniversary=`${Number(hiredOn.slice(0,4))+1}${hiredOn.slice(4)}`;
 return asOf>anniversary;
}
/** The letter grade H, stored with or without the "JG" prefix. */
export function gradeHOutside(jobGrade:string|null|undefined):boolean {
 return isGradeH((jobGrade??'').trim().replace(/^JG\s*/i,''));
}

/** Letter and blank grades are below any lowest job grade; no lowest grade means everyone. */
export function belowFloor(jobGrade:string|null|undefined,minJobGrade:number|null|undefined):boolean {
 return belowMinGrade((jobGrade??'').trim().replace(/^JG\s*/i,''),minJobGrade??null);
}

export type ParticipantShow = 'out' | 'moved' | 'changed' | 'below' | 'gradeh' | 'unit' | 'all';
/** One rule per filter: the screen's counts and the rows it lists both come from here. */
const participantFilters:Record<ParticipantShow,(p:{takingPart:boolean;reason:ParticipationReason;override:ParticipationOverride|undefined;moved?:'in'|'out'|null})=>boolean>={
 out:p=>!p.takingPart&&p.reason!=='grade_h'&&p.reason!=='unit_out'&&p.reason!=='below_min_grade',
 moved:p=>!!p.moved,
 below:p=>p.reason==='below_min_grade',
 changed:p=>!!p.override,
 gradeh:p=>p.reason==='grade_h',
 unit:p=>p.reason==='unit_out',
 all:()=>true,
};
export function participantList<P extends {takingPart:boolean;reason:ParticipationReason;override:ParticipationOverride|undefined;moved?:'in'|'out'|null}>(people:P[],show:ParticipantShow){
 const counts=Object.fromEntries(Object.entries(participantFilters).map(([k,f])=>[k,people.filter(f).length])) as Record<ParticipantShow,number>;
 return {counts,takingPart:people.filter(p=>p.takingPart).length,rows:people.filter(participantFilters[show])};
}
