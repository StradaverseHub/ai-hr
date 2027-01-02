/** One arithmetic coordinator for dated group policies. Every interval and approval reference must
 * first be established by canonical Attendance owners. This proposal cannot authorize a final effect,
 * price a formula, record attendance, or reserve cash/TOIL. Legacy calculations do not enter here. */
import {attendancePolicyRules,validateStoredAttendanceGroupPolicy,type AttendanceGroupPolicy,type AttendanceGroupPolicyV2,type AttendancePolicyDayClass,type StoredAttendanceGroupPolicy} from '../../lib/attendance-group-policy';
import {attendancePolicyIntervalMinutes as minutes,unionAttendancePolicyIntervals as union,
 intersectAttendancePolicyIntervals as intersect,subtractAttendancePolicyIntervals as subtract,
 offsetAttendancePolicyIntervals as offset,type AttendancePolicyInterval} from '../../lib/attendance-policy-intervals';
import {partitionAttendancePolicyWork,type AttendancePolicyPart,type PolicyCalendarProof} from './policy-partition';
import {attendancePolicyClockSecondEvidence,type PolicyClockSecond,type PolicyClockSecondEvidence} from '../../lib/attendance-policy-clocks';
import {overtimeDate,overtimeUuid} from '../../lib/overtime-pattern-schema';
import {finalizePolicyOvertimeDuration,limitPolicyOvertimeDuration,type PolicyOvertimeDurationStep} from '../../core/attendance-calc';
import type {OvertimePatternRange,OvertimeSelectedRange} from '../../lib/overtime-pattern-ranges';
import {overtimeMinutesToDeduct,type OvertimeDeductionFigures} from '../../lib/overtime-minute-deduction';

export type PolicyDurationMethod='actual'|'preApproved'|'intersect';
/** Board 24f1f0c9 — the Overtime Pattern resolved for the source day (the day the work starts, HR question 1) through
 * its Eligibility and Day Types Included, with its Step 3 Calculation Rules. Read ONLY for a version-2 revision. */
export type PolicyPatternRules={rules:unknown;patternVersionIds?:Partial<Record<AttendancePolicyDayClass,string>>};
export type PolicyDurationProposalInput={
 sourceDate:string;companyId:string;periodMinutes:number;policy:AttendanceGroupPolicy;
 /** Ignored for a version-1 revision (its own rules apply, byte-identically). Required for an enabled version 2. */
 patternRules?:PolicyPatternRules|null;
 /** Null is missing/incomplete evidence; an empty set is a known empty result. */
 workedIntervals:readonly AttendancePolicyInterval[]|null;
 eligibleActualIntervals:readonly AttendancePolicyInterval[]|null;
 eligiblePlannedIntervals:readonly AttendancePolicyInterval[]|null;
 unpaidIntervals:readonly AttendancePolicyInterval[];
 /** Measured lateness placement under the canonical grace rule, not an inferred duration window. */
 lateOffsetIntervals:readonly AttendancePolicyInterval[]|null;
 calendar:readonly PolicyCalendarProof[];
 /** A manual workflow supplies its frozen method. Auto must match the selected policy version. */
 manualApprovedIntervals?:readonly AttendancePolicyInterval[];
 method:PolicyDurationMethod;approval:'approved'|'policyAuto'|'pending'|'rejected'|'unknown';
 allocationByClass:Partial<Record<AttendancePolicyDayClass,'earliest'|'latest'>>;
};
/** Board 94b2edd0 — the range table of the pattern that applies to each calendar date, for the dates whose pattern has ranges.
 * Only a version-2 revision reads it: a version-1 setting still refuses such a pattern when the day is priced. */
export type PolicyDurationRanges=Partial<Record<string,readonly OvertimePatternRange[]>>;
/** A version-2 revision ("rules from pattern"): policy-execution-proposal.ts passes the group's own fields and the resolved pattern. */
export type PolicyDurationProposalInputV2=Omit<PolicyDurationProposalInput,'policy'>&{policy:AttendanceGroupPolicyV2;rangesByDate?:PolicyDurationRanges;
 /** 67038202: break minutes the day's overtime has already lost (attendancePolicyBreakAlreadyOut). Needed, and read, only when
  * the pattern's Overtime Minute Deduction is on. */
 breakAlreadyOutMinutes?:number};
export type PolicyDurationSelectionStep=
 |{kind:'disabled';before:number;after:0}
 |{kind:'breaks';basis:'actual'|'approvedPlan';before:number;after:number}
 |{kind:'lateOffset';before:number;after:number;requested:number;applied:number}
 |{kind:'method';method:PolicyDurationMethod;before:number;after:number}
 |{kind:'manualCount';before:number;after:number};
/** A rounded quantity belongs to an existing selected dated source. The anchor identifies
 * that source; it is never extra elapsed work or an extension of a captured endpoint. */
export type PolicyRoundingCountAttribution={kind:'roundingCount';minutes:number;direction:'earliest'|'latest';
 partSequence:number;calendarDate:string;dayClass:AttendancePolicyDayClass;anchor:AttendancePolicyInterval};
export type PolicyDurationProposal=
 |{status:'unavailable';reason:'workedEvidenceUnavailable'|'eligibleEvidenceUnavailable'|'approvalUnavailable'|'plannedEvidenceUnavailable'|'lateEvidenceUnavailable'|'calendarUnavailable'|'holidayDesignationUnavailable'|'durationLimitExceeded'|'formulaAllocationUnavailable'|'patternRulesUnavailable'
   /** 94b2edd0: the minutes lie in no range of the day's pattern, so neither minutes nor money are guessed. */
   |'rangeNotCovered';date?:string;authority:'proposalOnly'}
 |{status:'calculated';authority:'proposalOnly';intervalBasis:'actual'|'approvedPlan';lateOffsetMinutes:number;selectionSteps:PolicyDurationSelectionStep[];
   parts:(AttendancePolicyPart&{allocatedPayableMinutes:number;allocations:AttendancePolicyInterval[]})[];
   classes:{dayClass:AttendancePolicyDayClass;
     /** 2f803985: rounding is finalized per calendar date (one part per date). Absent on proposals
      * recorded before per-date rounding, which finalized once per classification. */
     calendarDate?:string;eligibleMinutes:number;payableMinutes:number;
     /** Explicit count with no fabricated clock/date placement; pricing needs a separate bound contract. */
     unplacedPayableMinutes:number;steps:PolicyOvertimeDurationStep[];
     /** 94b2edd0: present only when the date's pattern has ranges under a version-2 setting and the date has minutes. Payroll
      * prices this range; it is never chosen again from the rounded minutes. */
     range?:OvertimeSelectedRange;
     /** Present only for a positive rounding remainder; physical allocations stay unchanged. */
     roundingCountAttribution?:PolicyRoundingCountAttribution}[];payableMinutes:number;
   /** 67038202: present only when the pattern's Overtime Minute Deduction is on. Its figures are those of the whole day, before the
    * range and the rounding; each date's own share is the `minuteDeduction` step of its class. */
   minuteDeduction?:OvertimeDeductionFigures};

/** Shared eligibility selection before any class threshold, rounding or maximum. It neither
 * approves a request nor supplies payable minutes. Manual comparisons and final duration use
 * this same break/late-offset owner so group duration rules cannot be applied twice. */
export function selectAttendancePolicyCandidate(input:{eligibleIntervals:readonly AttendancePolicyInterval[];
 unpaidIntervals:readonly AttendancePolicyInterval[];lateOffsetIntervals:readonly AttendancePolicyInterval[]|null;
 offsetLateness:boolean;periodMinutes:number}){
 const bound=input.periodMinutes,breaks=union(input.unpaidIntervals,bound);
 if(input.offsetLateness&&input.lateOffsetIntervals===null)return {state:'unavailable' as const,reason:'lateEvidenceUnavailable' as const};
 const lateMinutes=input.offsetLateness?minutes(subtract(input.lateOffsetIntervals!,breaks,bound),bound):0;
 const candidate=subtract(input.eligibleIntervals,breaks,bound),afterOffset=offset(candidate,lateMinutes,bound);
 return {state:'known' as const,candidate,afterOffset,lateMinutes};
}

export function deriveAttendancePolicyDurationProposal(input:PolicyDurationProposalInput|PolicyDurationProposalInputV2):PolicyDurationProposal{
 overtimeDate(input.sourceDate,'sourceDate');overtimeUuid(input.companyId,'companyId');
 const bound=input.periodMinutes,rules=attendancePolicyRules(input.policy,bound,input.patternRules);
 if(!['actual','preApproved','intersect'].includes(input.method))throw Error('Choose an explicit evidenced approval method.');
 const refuse=(reason:Extract<PolicyDurationProposal,{status:'unavailable'}>['reason']):PolicyDurationProposal=>({status:'unavailable',reason,authority:'proposalOnly'});
 // 24f1f0c9: version 1 is the revision exactly as validated before; version 2 takes its rules from the resolved pattern.
 if(rules.state!=='known')return refuse(rules.reason);
 const policy=rules.policy;
 if(input.workedIntervals===null)return refuse('workedEvidenceUnavailable');
 const work=union(input.workedIntervals,bound),breaks=union(input.unpaidIntervals,bound);
 if(input.eligibleActualIntervals===null)return refuse('eligibleEvidenceUnavailable');
 const actual=union(input.eligibleActualIntervals,bound);
 if(subtract(actual,work,bound).length)throw Error('Eligible actual intervals require complete worked coverage.');
 const empty=():PolicyDurationProposal=>({status:'calculated',authority:'proposalOnly',intervalBasis:input.method==='preApproved'?'approvedPlan':'actual',lateOffsetMinutes:0,selectionSteps:[{kind:'disabled',before:minutes(actual,bound),after:0}],parts:[],classes:[],payableMinutes:0});
 if(!policy.overtime.enabled)return empty();
 if(policy.overtime.approval==='manual'?input.approval!=='approved':input.approval!=='policyAuto'||input.method!==policy.overtime.autoMethod)return refuse('approvalUnavailable');
 // An approved plan cannot establish that any work happened; a missing-clock HR exception must have
 // its separate immutable attestation before the canonical owner supplies worked-period evidence.
 if(input.method==='preApproved'&&!work.length)return refuse('workedEvidenceUnavailable');
 let planned:AttendancePolicyInterval[]|null=null;
 if(input.method!=='actual'){
  if(input.eligiblePlannedIntervals===null)return refuse('plannedEvidenceUnavailable');
  planned=subtract(input.eligiblePlannedIntervals,breaks,bound);
 }
 const basis=input.method==='preApproved'?input.eligiblePlannedIntervals!:actual;
 const breakStep:PolicyDurationSelectionStep={kind:'breaks',basis:input.method==='preApproved'?'approvedPlan':'actual',
  before:minutes(basis,bound),after:minutes(subtract(basis,breaks,bound),bound)};
 let selected:AttendancePolicyInterval[],methodSelected:AttendancePolicyInterval[],removedLateMinutes:number;
 let selectionSteps:PolicyDurationSelectionStep[];
 if(policy.overtime.approval==='manual'){
  // Frozen Manual workflows keep their recorded order: their approved positions were chosen
  // from the offset actual coverage, so the offset is consumed once before that subset check.
  const selection=selectAttendancePolicyCandidate({eligibleIntervals:basis,unpaidIntervals:breaks,
   lateOffsetIntervals:input.lateOffsetIntervals,offsetLateness:policy.overtime.offsetLateness,periodMinutes:bound});
  if(selection.state!=='known')return refuse(selection.reason);
  const {candidate,afterOffset,lateMinutes}=selection;
  methodSelected=input.method==='intersect'?intersect(afterOffset.intervals,planned!,bound):afterOffset.intervals;
  selected=input.manualApprovedIntervals===undefined?methodSelected:union(input.manualApprovedIntervals,bound);
  if(input.manualApprovedIntervals!==undefined&&(input.approval!=='approved'
   ||subtract(selected,methodSelected,bound).length))throw Error('Manual approved positions require complete eligible captured coverage.');
  removedLateMinutes=afterOffset.removedMinutes;
  selectionSteps=[breakStep,
   {kind:'lateOffset',before:minutes(candidate,bound),after:minutes(afterOffset.intervals,bound),requested:lateMinutes,applied:afterOffset.removedMinutes},
   {kind:'method',method:input.method,before:minutes(afterOffset.intervals,bound),after:minutes(selected,bound)}];
 }else{
  if(input.manualApprovedIntervals!==undefined)throw Error('Manual approved positions require complete eligible captured coverage.');
  // 2f803985 (approved plan revision 2): eligibility, then the approval method, then the lateness
  // offset, then the midnight split and rounding below. The method chooses the eligible OT
  // (Intersect keeps actual work inside the approved plan; Approved Overtime uses the plan);
  // the offset then consumes measured lateness from the earliest of those selected minutes.
  const candidate=subtract(basis,breaks,bound);
  methodSelected=input.method==='intersect'?intersect(candidate,planned!,bound):candidate;
  const selection=selectAttendancePolicyCandidate({eligibleIntervals:methodSelected,unpaidIntervals:breaks,
   lateOffsetIntervals:input.lateOffsetIntervals,offsetLateness:policy.overtime.offsetLateness,periodMinutes:bound});
  if(selection.state!=='known')return refuse(selection.reason);
  selected=selection.afterOffset.intervals;removedLateMinutes=selection.afterOffset.removedMinutes;
  selectionSteps=[breakStep,
   {kind:'method',method:input.method,before:minutes(candidate,bound),after:minutes(methodSelected,bound)},
   {kind:'lateOffset',before:minutes(methodSelected,bound),after:minutes(selected,bound),requested:selection.lateMinutes,applied:removedLateMinutes}];
 }
 const partition=(intervals:readonly AttendancePolicyInterval[])=>partitionAttendancePolicyWork({sourceDate:input.sourceDate,companyId:input.companyId,
  periodMinutes:bound,splitAtMidnight:policy.overtime.splitAtMidnight,intervals,calendar:input.calendar});
 const grouped=partition(selected);
 if(grouped.status==='unavailable')return {status:'unavailable',authority:'proposalOnly',date:grouped.date,reason:grouped.reason};
 const plannedParts=planned===null?null:partition(planned);
 if(plannedParts?.status==='unavailable')return {status:'unavailable',authority:'proposalOnly',date:plannedParts.date,reason:plannedParts.reason};
 if(input.manualApprovedIntervals!==undefined)selectionSteps.push({kind:'manualCount',before:minutes(methodSelected,bound),after:minutes(selected,bound)});
 const parts=grouped.parts.map(part=>({...part,allocatedPayableMinutes:0,allocations:[] as AttendancePolicyInterval[]}));
 const classes:Extract<PolicyDurationProposal,{status:'calculated'}>['classes']=[];
 // 2f803985 (approved order): the selected minutes are already split into per-date portions; the
 // threshold, maximum and rounding are finalized LAST and separately for each date's portion, so the
 // shift date and the next date's early overtime each round on their own minutes.
 const groups=[...new Map(parts.map(part=>[part.dayClass+'|'+part.date,{dayClass:part.dayClass,date:part.date}])).values()].map(({dayClass,date})=>{
  const indexes=parts.map((part,index)=>({part,index})).filter(row=>row.part.dayClass===dayClass&&row.part.date===date);
  return {dayClass,date,indexes,eligibleMinutes:indexes.reduce((sum,row)=>sum+row.part.minutes,0),
   plannedLimit:plannedParts?.status==='ready'?plannedParts.parts.filter(part=>part.dayClass===dayClass&&part.date===date).reduce((sum,part)=>sum+part.minutes,0):null};
 });
 // 67038202 (D2 to D4): the Overtime Minute Deduction is decided once, from the day's total after each date's limits, and taken from
 // the earliest date first. Without it `deductOn` is empty and nothing below differs.
 const deductOn=new Map<string,number>();let minuteDeduction:OvertimeDeductionFigures|undefined;
 if(rules.minuteDeduction){
  const setting=rules.minuteDeduction,breakAlreadyOut='breakAlreadyOutMinutes' in input?input.breakAlreadyOutMinutes:undefined;
  if(breakAlreadyOut===undefined||!Number.isSafeInteger(breakAlreadyOut)||breakAlreadyOut<0||breakAlreadyOut>bound)throw Error('The Overtime Minute Deduction needs the break minutes already taken off.');
  const limited=groups.map(({dayClass,date,eligibleMinutes,plannedLimit})=>{
   const row=limitPolicyOvertimeDuration({policy:policy.overtime,dayClass,approvedEligibleMinutes:eligibleMinutes,preApprovedLimitMinutes:plannedLimit,periodMinutes:bound});
   if(row.status!=='known')throw Error('Known selected intervals must produce a known duration.');
   return {key:dayClass+'|'+date,date,minutes:row.minutes};
  }).sort((a,b)=>a.date<b.date?-1:a.date>b.date?1:0);
  const eligible=limited.reduce((sum,row)=>sum+row.minutes,0),deducted=overtimeMinutesToDeduct(setting,eligible,breakAlreadyOut);
  let left=deducted;
  for(const row of limited){const taken=Math.min(left,row.minutes);left-=taken;if(taken)deductOn.set(row.key,taken);}
  minuteDeduction={condition:setting.condition,configured:setting.minutes,upTo:setting.condition==='upTo'?setting.upToMinutes:null,
   actual:minutes(subtract(actual,breaks,bound),bound),eligible,breakAlreadyOut,deducted,result:eligible-deducted};
 }
 for(const {dayClass,date,indexes,eligibleMinutes,plannedLimit} of groups){
  const direction=input.allocationByClass[dayClass];
  if(direction===undefined)return refuse('formulaAllocationUnavailable');
  if(!['earliest','latest'].includes(direction))throw Error('The selected central version must supply explicit count allocation.');
  const ranges=rules.source==='pattern'&&'rangesByDate' in input?input.rangesByDate?.[date]:undefined;
  const finalized=finalizePolicyOvertimeDuration({policy:policy.overtime,dayClass,approvedEligibleMinutes:eligibleMinutes,preApprovedLimitMinutes:plannedLimit,periodMinutes:bound,deductMinutes:deductOn.get(dayClass+'|'+date)??0,ranges});
  if(finalized.status!=='known'){
   if(finalized.reason==='rangeNotCovered')return {status:'unavailable',authority:'proposalOnly',date,reason:'rangeNotCovered'};
   throw Error('Known selected intervals must produce a known duration.');
  }
  const slots=indexes.flatMap(({part,index})=>part.intervals.map(interval=>({index,interval}))).sort((a,b)=>a.interval.from-b.interval.from||a.interval.to-b.interval.to);
  if(direction==='latest')slots.reverse();
  let remaining=finalized.minutes;
  for(const {index,interval} of slots){
   const count=Math.min(remaining,interval.to-interval.from);remaining-=count;
   if(!count)continue;
   parts[index].allocations.push(direction==='earliest'?{from:interval.from,to:interval.from+count}:{from:interval.to-count,to:interval.to});
   parts[index].allocatedPayableMinutes+=count;
  }
  // Reuse the immutable formula's existing count-allocation direction. The first selected
  // source in that order owns this date portion's rounding remainder (never another date's).
  // Never split the rounding operation per date or manufacture a minute outside the source.
  const anchor=slots[0];
  if(remaining>0&&(!anchor||!finalized.steps.some(step=>step.kind==='rounding'&&step.after>step.before)))
   return refuse('formulaAllocationUnavailable');
  classes.push({dayClass,calendarDate:date,eligibleMinutes,payableMinutes:finalized.minutes,unplacedPayableMinutes:remaining,steps:finalized.steps,
   ...(finalized.range?{range:finalized.range}:{}),
   ...(remaining>0?{roundingCountAttribution:{kind:'roundingCount' as const,minutes:remaining,direction,
    partSequence:anchor.index,calendarDate:parts[anchor.index].date,dayClass,anchor:{...anchor.interval}}}:{})});
 }
 const payableMinutes=classes.reduce((sum,row)=>sum+row.payableMinutes,0);
 if(payableMinutes>bound)return refuse('durationLimitExceeded');
 for(const part of parts)part.allocations.sort((a,b)=>a.from-b.from||a.to-b.to);
 return {status:'calculated',authority:'proposalOnly',intervalBasis:input.method==='preApproved'?'approvedPlan':'actual',lateOffsetMinutes:removedLateMinutes,
  selectionSteps,parts,classes,payableMinutes,...(minuteDeduction?{minuteDeduction}:{})};
}

export type PolicyClockDurationProposalInput=Omit<PolicyDurationProposalInput,'workedIntervals'|'eligibleActualIntervals'>&{
 /** Already resolved absolute source-day seconds. Missing placement never becomes a guessed clock. */
 clocks:readonly PolicyClockSecond[]|null;
 /** Resolved schedule eligibility windows, before intersecting with actual closed work and breaks. */
 actualEligibilityWindows:readonly AttendancePolicyInterval[]|null;
};
export type PolicyClockDurationProposal={authority:'proposalOnly';clockEvidence:PolicyClockSecondEvidence|null;duration:PolicyDurationProposal};
/** Entry point for captured-clock policy arithmetic. Closed work is derived from clock evidence;
 * a caller cannot substitute a worked envelope while selecting Auto or suppress close-event flags.
 * A missing-clock exception must use its separate attestation owner, not this capture adapter. */
export function deriveAttendancePolicyClockDurationProposal(input:PolicyClockDurationProposalInput):PolicyClockDurationProposal{
 const policy=validateStoredAttendanceGroupPolicy(input.policy,input.periodMinutes);
 const clockEvidence=input.clocks===null?null:attendancePolicyClockSecondEvidence(input.clocks,policy.clock,input.periodMinutes);
 const workedIntervals=clockEvidence?.complete?clockEvidence.minuteIntervals.map(interval=>({from:interval.inAbs,to:interval.outAbs})):null;
 const eligibleActualIntervals=workedIntervals===null||input.actualEligibilityWindows===null?null:
  intersect(workedIntervals,input.actualEligibilityWindows,input.periodMinutes);
 return {authority:'proposalOnly',clockEvidence,duration:deriveAttendancePolicyDurationProposal({...input,workedIntervals,eligibleActualIntervals})};
}

/** 2f803985 — Show Lateness Exception After Offset. The lateness the overtime offset could not absorb
 * (20 late against 10 eligible leaves 10). Recorded lateness and clocks are unchanged; this is only the
 * remaining figure the exception reports. Null when the setting is off or the proposal is not calculated. */
export function attendancePolicyLatenessAfterOffset(stored:StoredAttendanceGroupPolicy,duration:PolicyDurationProposal|undefined,
 patternRules?:PolicyPatternRules|null):{lateMinutes:number;offsetMinutes:number;remainingMinutes:number}|null{
 // 24f1f0c9: a version-1 revision is read exactly as before; version 2 reads the resolved pattern's rules.
 let policy:AttendanceGroupPolicy;
 if(stored.version===2){const rules=attendancePolicyRules(stored,3*1440,patternRules);if(rules.state!=='known')return null;policy=rules.policy;}
 else policy=stored;
 if(!policy.overtime.enabled||!policy.overtime.offsetLateness||policy.overtime.showLatenessExceptionAfterOffset!==true
  ||duration?.status!=='calculated')return null;
 const step=duration.selectionSteps.find(row=>row.kind==='lateOffset');
 if(!step||step.kind!=='lateOffset')return null;
 return {lateMinutes:step.requested,offsetMinutes:step.applied,remainingMinutes:Math.max(0,step.requested-step.applied)};
}

/** 67038202 — break minutes a day with the Overtime Minute Deduction has lost in all: what the rule took off, and what was out before
 * it. Replacement Credit takes its own break off the same minutes and must leave out this part. Zero when the setting is off. */
export function attendancePolicyBreakTaken(duration:PolicyDurationProposal|undefined):number{
 return duration?.status==='calculated'&&duration.minuteDeduction?duration.minuteDeduction.deducted+duration.minuteDeduction.breakAlreadyOut:0;
}
/** 67038202 — the salary-free figures a day's mark keeps of its Overtime Minute Deduction (packs/attendance/overtime-calculation.ts).
 * Null when the setting is off, or when the day had no overtime left to take a break from. */
export function attendancePolicyMinuteDeduction(duration:PolicyDurationProposal|undefined):OvertimeDeductionFigures|null{
 return duration?.status==='calculated'&&duration.minuteDeduction&&duration.minuteDeduction.eligible>0?{...duration.minuteDeduction}:null;
}
