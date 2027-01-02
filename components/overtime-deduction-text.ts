/** Board 67038202 — the words for the Overtime Minute Deduction, for server and client screens alike: the sentence beside a day's
 * payable overtime, and the rule in words for a request that still waits. Both read recorded or configured figures; nothing is worked
 * out here. `t` is the translator of `attendance.minuteDeduction`. */
import {overtimeDeductionNote,type OvertimeDeductionFigures} from '@/lib/overtime-minute-deduction';
import type {OvertimeMinuteDeduction} from '@/lib/overtime-pattern-calculation-rules';
import {fmtMin} from './attendance-format';

export type OvertimeDeductionTranslate=(key:string,values?:Record<string,string|number>)=>string;

/** Why the day's payable overtime is shorter than the time worked, or why no break was taken off. Null when there is nothing to say. */
export function overtimeDeductionText(t:OvertimeDeductionTranslate,figures:OvertimeDeductionFigures,payableMinutes:number|null):string|null{
 const note=overtimeDeductionNote(figures,payableMinutes);
 if(!note)return null;
 if(note.kind==='overLimit')return t('overLimit',{limit:note.upTo});
 if(note.kind==='alreadyOut')return t('alreadyOut',{out:note.breakAlreadyOut});
 const values={eligible:fmtMin(note.eligible),minutes:note.deducted,rounded:note.rounded?'yes':'no'};
 return note.breakAlreadyOut>0?t('lessRest',{...values,out:note.breakAlreadyOut}):t('less',values);
}
/** The rule itself, for the person who decides a request before the day's result exists. */
export function overtimeDeductionRuleText(t:OvertimeDeductionTranslate,rule:OvertimeMinuteDeduction):string{
 return rule.condition==='upTo'?t('ruleUpTo',{minutes:rule.minutes,limit:rule.upToMinutes}):t('ruleAlways',{minutes:rule.minutes});
}
