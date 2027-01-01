import {z} from 'zod';
import reference from './record-insight-source.json';
import {insightTextGroundingError} from './insight-grounding';
import type {getAssessmentPersonalRecordTx} from './personal-record-service';
import {personalTrend,type TrendYear} from './personal-record-model';
export const recordInsightKindSchema=z.enum(['present','cycle','trend']);
export type RecordInsightKind=z.infer<typeof recordInsightKindSchema>;
type Feedback={strong:{name:string;words?:string}[];grow:{name:string;words?:string}[];even?:boolean};
type Plan={year:number;status_label:string;goals:{area:string}[];lm_remark?:string|null};
export type CyclePanel={name:string;final:{pm:{band:string;name:string}|null;pot:string|null};talent:{name:string}|null;report:Feedback|null;plan:Plan|null};
/** own_only: nothing of the line manager's call is the person's to read until the matching result is released to them. */
export type PresentPanel={name:string;own_only?:boolean;perf:{lines:{name:string;unit:string;weightage:number;self:number|null;locked:boolean;moderated:number|null;label:string|null}[];overall:{label_name:string}|null};competency:{status:string;own_only?:boolean;reviewed:boolean;total:number;lm_yes:number|null;items:{title:string;you:(string|null)[];lm:(string|null)[]}[]}|null;report:Feedback|null;plan:Plan|null;plan_year:number};
export type TrendRow={performance:string|null;talent?:{name:string}|null};
const bandName=(b:string)=>(reference.PM_LABEL_NAMES as Record<string,string>)[b]??b;
/** Python %g displays six significant digits and keeps small KPI fractions intact. */
export function recordFigure(n:number):string{
 if(!Number.isFinite(n))throw Error('Invalid record figure.');if(n===0)return Object.is(n,-0)?'-0':'0';
 const places=5-Math.floor(Math.log10(Math.abs(n))),view=new DataView(new ArrayBuffer(8));view.setFloat64(0,Math.abs(n),false);const bits=view.getBigUint64(0,false),eb=Number((bits>>BigInt(52))&BigInt(2047)),fraction=bits&((BigInt(1)<<BigInt(52))-BigInt(1)),mantissa=eb===0?fraction:fraction+(BigInt(1)<<BigInt(52)),exponent=(eb||1)-1023-52;
 let numerator=mantissa,denominator=BigInt(1);if(exponent>=0)numerator<<=BigInt(exponent);else denominator<<=BigInt(-exponent);if(places>=0)numerator*=BigInt(10)**BigInt(places);else denominator*=BigInt(10)**BigInt(-places);
 let whole=numerator/denominator;const remainder=numerator%denominator;if(remainder*BigInt(2)>denominator||remainder*BigInt(2)===denominator&&whole%BigInt(2)!==BigInt(0))whole++;
 const raw=whole.toString().padStart(Math.max(1,places+1),'0'),decimal=places>0?`${raw.slice(0,-places)}.${raw.slice(-places)}`:raw+'0'.repeat(-places),digits=whole.toString(),exp=digits.length-1-places,sign=n<0?'-':'';
 const fractional=digits.slice(1).replace(/0+$/,'');return exp<-4||exp>=6?`${sign}${digits[0]}${fractional?'.'+fractional:''}e${exp>=0?'+':'-'}${String(Math.abs(exp)).padStart(2,'0')}`:sign+decimal.replace(/(\.\d*?)0+$/,'$1').replace(/\.$/,'');
}
const count=(n:number)=>n>=0&&n<reference._NUM_WORDS.length?`${n} (${reference._NUM_WORDS[n]})`:String(n);
const lower=(t:string)=>t.slice(0,2)!==t.slice(0,2).toUpperCase()?t.slice(0,1).toLowerCase()+t.slice(1):t;
export function recordCycleSource(p:CyclePanel){
 const out=[`Cycle: ${p.name}`];if(p.final.pm)out.push(`Your final performance band after calibration (released to you): ${p.final.pm.name}.`);if(p.final.pot)out.push(`Your final potential band after calibration (released to you): ${p.final.pot}.`);if(p.talent)out.push(`Your talent status (released to you): ${p.talent.name}.`);
 const r=p.report;if(r){if(r.strong.length)out.push(`Your 360 (released to you), strongest: ${r.strong.map(x=>`${x.name} (${x.words})`).join('; ')}`);if(r.grow.length)out.push(`Your 360, where colleagues would like to see more: ${r.grow.map(x=>`${x.name} (${x.words})`).join('; ')}`);if(r.even)out.push('Your 360: your colleagues saw every principle about the same.');if(!r.strong.length&&!r.grow.length&&!r.even)out.push('Your 360 report was released to you.');}
 if(p.plan?.goals.length){out.push(`Your development plan for ${p.plan.year} (${p.plan.status_label.toLowerCase()}): ${p.plan.goals.slice(0,5).map(g=>g.area).join('; ')}.`);if(p.plan.lm_remark)out.push(`Your line manager's remark on the plan: "${p.plan.lm_remark.slice(0,600)}"`);}return out.join('\n');
}
export function plainRecordCycle(p:CyclePanel){const bits:string[]=[];if(p.final.pm)bits.push(`After calibration your final performance band was ${p.final.pm.name}.`);if(p.final.pot)bits.push(`Your final potential band was ${p.final.pot}.`);if(p.talent)bits.push(`Your talent status was ${p.talent.name}.`);if(p.report?.strong.length)bits.push(`Your colleagues saw ${p.report.strong[0].name} most.`);else if(p.report)bits.push('Your 360 report was released to you.');if(p.plan?.goals.length)bits.push(`Your ${p.plan.year} plan had ${p.plan.goals.length} goal${p.plan.goals.length===1?'':'s'}.`);return bits.join(' ')||'Nothing from this cycle has been released to you yet.';}
const ownYes=(c:NonNullable<PresentPanel['competency']>)=>c.items.flatMap(i=>i.you).filter(x=>x==='yes').length;
export function recordPresentSource(p:PresentPanel){
 const out=[`Cycle in progress: ${p.name}.`],lines=p.perf.lines;
 for(const l of lines){const unit=l.unit?` ${l.unit}`:'';let bit=`KPI '${l.name}' (weight ${recordFigure(l.weightage)}%): you entered ${l.self===null?'nothing yet':recordFigure(l.self)+unit}.`;if(!p.own_only)bit+=l.locked?` Your line manager approved ${l.moderated===null?'it':recordFigure(l.moderated)+unit}${l.label?`, rating ${bandName(l.label)}`:''}.`:" Waiting for your line manager's approval.";out.push(bit);}
 if(lines.length)out.push(p.own_only?`You entered results for ${count(lines.filter(l=>l.self!==null).length)} of ${count(lines.length)} KPI lines.`:`Your line manager has approved ${count(lines.filter(l=>l.locked).length)} of your ${count(lines.length)} KPI lines.`);if(!p.own_only&&p.perf.overall)out.push(`The overall your line manager approved: ${p.perf.overall.label_name}.`);
 const c=p.competency;if(c){if(c.reviewed){const dev=c.items.filter(i=>i.lm.some(x=>x!=='yes')).map(i=>i.title);out.push(`Competency review by your line manager: ${count(c.lm_yes??0)} of ${count(c.total)} demonstrated${dev.length?`; to develop: ${dev.slice(0,4).join(', ')}`:''}.`);}else if(c.own_only&&c.status==='submitted')out.push(`In your self-assessment you marked ${count(ownYes(c))} of ${count(c.total)} competencies as demonstrated.`);else if(c.status==='submitted')out.push("Your competency self-assessment is submitted and waiting for your line manager's review.");else out.push(`Your competency self-assessment is not submitted yet: ${count(c.items.flatMap(i=>i.you).filter(x=>x==='yes'||x==='no').length)} of ${count(c.total)} answered.`);}
 if(p.report){if(p.report.strong.length)out.push(`Your 360 (released to you): colleagues saw these as your strengths: ${p.report.strong.map(x=>x.name).join(', ')}.`);if(p.report.grow.length)out.push(`Where colleagues would like to see more: ${p.report.grow.map(x=>x.name).join(', ')}.`);}else out.push('Your 360 report for this cycle is released by Group People after calibration.');
 out.push(p.plan?`Your ${p.plan.year} development plan is ${lower(p.plan.status_label)||'started'}, with ${count(p.plan.goals.length)} goal(s): ${p.plan.goals.slice(0,4).map(g=>g.area).join('; ')}.`:`Your ${p.plan_year} development plan is not started yet.`);return out.join('\n');
}
export function plainRecordPresent(p:PresentPanel){const bits:string[]=[],lines=p.perf.lines,n=lines.filter(l=>l.locked).length;if(lines.length)bits.push(p.own_only?`You entered results for ${lines.filter(l=>l.self!==null).length} of ${lines.length} KPI lines.`:n?`Your line manager has approved ${n} of your ${lines.length} KPI lines.`:`Your ${lines.length} KPI lines are with your line manager.`);const c=p.competency;if(c)bits.push(c.own_only&&c.status==='submitted'?`In your self-assessment you marked ${ownYes(c)} of ${c.total} competencies as demonstrated.`:c.reviewed?`Your competency review is back: ${c.lm_yes} of ${c.total} demonstrated.`:c.status==='submitted'?'Your competency self-assessment is with your line manager.':'Your competency self-assessment is still to submit.');bits.push(p.report?'Your 360 report is released.':'Group People releases your 360 after calibration.');bits.push(p.plan?`Your ${p.plan.year} plan is ${lower(p.plan.status_label)||'started'}, with ${p.plan.goals.length} goal${p.plan.goals.length===1?'':'s'}.`:`Your ${p.plan_year} plan isn't started yet.`);return bits.join(' ');}
const trendBand=(r:TrendRow)=>`final performance band ${bandName(r.performance!)}${r.talent?`; talent status ${r.talent.name}`:''}`;
export function recordTrendSource(years:TrendYear<TrendRow>[]){const lines=personalTrend(years);return lines?`Your review years, oldest to newest. A Year-End result is that year's final result; a Mid-Year is only a checkpoint on the way:\n${lines.map(l=>l.kind==='yearEnd'?`- ${l.year} Year-End, the year's final result: ${trendBand(l.row)}`:`- ${l.year} Mid-Year checkpoint, not a final result (the ${l.year} Year-End result is still to come): ${trendBand(l.row)}`).join('\n')}`:'';}
export function plainRecordTrend(years:TrendYear<TrendRow>[]){
 const lines=personalTrend(years);if(!lines)return null;
 const ends=lines.filter(l=>l.kind==='yearEnd'),check=lines.find(l=>l.kind==='checkpoint'),out:string[]=[],a=ends[0],b=ends[ends.length-1];
 if(ends.length>1){const la=bandName(a.row.performance!),lb=bandName(b.row.performance!),ta=a.row.talent,tb=b.row.talent,tail=ta&&tb&&ta.name!==tb.name?`, and your talent status from ${ta.name} to ${tb.name}`:'';
  out.push(la===lb?`Your Year-End result has held at ${la} from ${a.year} to ${b.year}${tail}.`:`Your Year-End result went from ${la} in ${a.year} to ${lb} in ${b.year}${tail}.`);
 }else if(a)out.push(`Your ${a.year} Year-End result was ${bandName(a.row.performance!)}.`);
 if(check)out.push(`Your ${check.year} Mid-Year checkpoint is ${bandName(check.row.performance!)}; the Year-End result is still to come.`);
 return out.join(' ');
}
const escape=(s:string)=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
export const tidyRecordInsight=(text:string)=>text.trim().split(/(?<=[.!?])\s+/).filter(s=>s&&!new RegExp(reference._RECORD_MISSING_RE,'i').test(s)).join(' ').trim();
export function recordInsightError(source:string,text:string,kind:RecordInsightKind){const t=text.trim().replace(/[‘’]/g,"'"),low=source.toLowerCase();
 if(t.split(/\s+/).length>(kind==='trend'?50:75))return 'Too long.';
 for(const name of [...Object.values(reference.PM_LABEL_NAMES),...Object.keys(reference.TALENT_CATEGORY_SLUG)])if(new RegExp(`\\b${escape(name.toLowerCase())}\\b`).test(t.toLowerCase())&&!low.includes(name.toLowerCase()))return 'An unreleased rating or talent status.';
 if(/\b(low|mid|medium|high)[- ]potential\b|\bpotential (?:band )?(?:was |is |of |at )?(low|mid|medium|high)\b/i.test(t)&&!low.includes('potential band'))return 'An unreleased potential band.';
 if(new RegExp(reference._RECORD_ADVICE_RE,'i').test(t))return 'Advice on pay, promotion or a rating.';
 return insightTextGroundingError(source,'',t,{vocabulary:reference._RECORD_VOCAB,starters:reference._RECORD_STARTERS});
}
type PersonalRecord=Omit<Awaited<ReturnType<typeof getAssessmentPersonalRecordTx>>,'currentCycleId'>;
export function personalRecordInsightFacts(v:PersonalRecord,kind:RecordInsightKind){
 const report=(r:PersonalRecord['history'][number]['report']):Feedback|null=>r?{strong:r.strong.map(x=>({name:x.principle,words:{consistent:'seen consistently',most:'seen by most',some:'seen by some',few:'seen by few'}[x.words]})),grow:r.grow.map(x=>({name:x.principle,words:{consistent:'seen consistently',most:'seen by most',some:'seen by some',few:'seen by few'}[x.words]})),even:r.even}:null;
 const plan=(p:PersonalRecord['selectedPlan']):Plan|null=>p?{year:p.planYear,status_label:p.status==='shared'?'Shared with your manager':p.status==='closed'?'Closed':'Draft',goals:p.goals.filter(g=>g.area.trim()).map(g=>({area:g.area})),lm_remark:p.managerComment}:null;
 if(kind==='trend'){return {source:recordTrendSource(v.years),plain:plainRecordTrend(v.years)};}
 if(kind==='cycle'){const r=v.selected;if(!r)throw Error('This historical record is not available.');const p:CyclePanel={name:r.name,final:{pm:r.performance?{band:r.performance,name:bandName(r.performance)}:null,pot:r.potential},talent:null,report:report(r.report),plan:plan(r.plan)};return {source:recordCycleSource(p),plain:plainRecordCycle(p)};}
 const r=v.current;if(!r)throw Error('This current record is not available.');const groups=new Map<string,NonNullable<PresentPanel['competency']>['items'][number]>();for(const c of r.competencies){const key=`${c.principle}\n${c.title}`,group=groups.get(key)??{title:c.title,you:[],lm:[]};group.you.push(c.self);if(r.competencyStatus==='reviewed')group.lm.push(c.manager);groups.set(key,group);}
 const p:PresentPanel={name:r.name,own_only:r.held.performance,perf:{lines:r.kpis.map(k=>({name:k.title,unit:k.unit,weightage:k.weightBp/100,self:k.actual,locked:k.locked,moderated:k.approvedActual,label:k.band})),overall:r.performance?{label_name:bandName(r.performance)}:null},competency:r.competencies.length?{status:r.competencyStatus,own_only:r.held.potential,reviewed:r.competencyStatus==='reviewed',total:r.competencies.length,lm_yes:r.competencyStatus==='reviewed'?r.competencies.filter(c=>c.manager==='yes').length:null,items:[...groups.values()]}:null,report:report(r.report),plan:plan(r.plan),plan_year:r.planYear};return {source:recordPresentSource(p),plain:plainRecordPresent(p)};
}
