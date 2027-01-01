import type { AnonymousFeedbackReport } from './feedback-report';
import { goalSchema, type PMBand } from './model';

export function agreementWords(pct:number):'consistent'|'most'|'some'|'few' {
 return pct>=90?'consistent':pct>=75?'most':pct>=40?'some':'few';
}

/** Historical records publish manager remarks at closure or after the planning year advances. */
export function personalPlan<T extends {status:string;planYear:number;goals:unknown;managerComment:string;conversation:string}>(plan:T,activePlanningYear:number|null) {
 const published=plan.status==='closed'||activePlanningYear!==null&&plan.planYear<activePlanningYear;
 return {...plan,goals:goalSchema.array().parse(plan.goals).map(g=>({...g,managerComment:published?g.managerComment:''})),managerComment:published?plan.managerComment:'',managerRemarksPublished:published};
}

/** The source record uses words and principle aggregates, never rater counts or raw scores,
 * and none of the raters' overall remarks: those are never the person's to read. */
export function personalFeedback(report:AnonymousFeedbackReport|null) {
 if(!report)return null;
 const principles=(report.principles??[]).filter((p):p is {principle:string;agreementPct:number}=>p.agreementPct!==null)
  .map((p,index)=>({...p,index})).sort((a,b)=>b.agreementPct-a.agreementPct||a.index-b.index);
 const top=principles[0]?.agreementPct;
 const words=(p:typeof principles[number])=>({principle:p.principle,words:agreementWords(p.agreementPct)});
 const strong=principles.filter(p=>p.agreementPct===top).slice(0,2).map(words);
 const grow=[...principles].reverse().filter(p=>p.agreementPct!==top).slice(0,2).map(words);
 return {strong,grow,even:principles.length>0&&grow.length===0,
  statements:report.statements.map(s=>({id:s.id,principle:s.principle,text:s.text,words:s.agreementPct===null?null:agreementWords(s.agreementPct)})),
  comments:report.comments,remarks:[] as string[]};
}

export type ReleaseStamps={performanceReleasedAt:string|null;potentialReleasedAt:string|null;feedbackReleasedAt:string|null};
/** OneHR own_view_before_release: until a result is released, the person's own record holds only what they entered themself.
 * Where Year-End holds the cycle its release decides the two bands; the 360 report keeps its own stamp. */
export function ownReleased(card:ReleaseStamps|null|undefined,yearEnd?:{performance:unknown;potential:unknown}){
 const feedback=!!card?.feedbackReleasedAt;
 return yearEnd?{performance:yearEnd.performance!==null,potential:yearEnd.potential!==null,feedback}:{performance:!!card?.performanceReleasedAt,potential:!!card?.potentialReleasedAt,feedback};
}

export type YearCycle={id:string;status:string;periodStart:string;periodEnd:string;year:number;half:1|2|null};
export type YearRow={id:string;name:string;year:number;half:1|2|null;current:boolean;performance:string|null;potential:string|null};
export type YearState='final'|'pending'|'running'|'coming'|'none';
/** OneHR _record_years: the record by year, newest first, the Year-End deciding each year. It takes only the record's
 * own rows (released bands only); the tenant's cycles say whether an absent Year-End is running, coming or none. */
export function recordYears<R extends YearRow>(rows:R[],cycles:YearCycle[],today:string) {
 const active=cycles.filter(c=>c.status==='open'||c.status==='calibration').sort((a,b)=>b.periodEnd.localeCompare(a.periodEnd))[0];
 const later=(c:YearCycle)=>!!active&&(c.year-active.year||(c.half??0)-(active.half??0))>0||c.periodStart>today;
 return [...new Set(rows.map(r=>r.year))].sort((a,b)=>b-a).map(year=>{
  const own=rows.filter(r=>r.year===year);
  const ye=own.find(r=>r.half===2)??null,mids=own.filter(r=>r.half===1),rest=own.filter(r=>r!==ye&&r.half!==1);
  const yearEnds=cycles.filter(c=>c.year===year&&c.half===2);
  const state:YearState=ye?(ye.performance||ye.potential?'final':'pending'):yearEnds.some(c=>c.id===active?.id)?'running':!yearEnds.length||yearEnds.some(later)?'coming':'none';
  return {year,state,ye,check:ye?null:mids[0]??rest[0]??null,mids,rest,closes:state==='running'?active!.periodEnd:null};
 });
}

type TrendResult={performance:string|null;talent?:{name:string}|null};
export type TrendYear<R extends TrendResult=TrendResult>={year:number;state:YearState;ye:R|null;mids:R[];rest:R[]};
/** OneHR _record_trend_lines, oldest first: each of the four newest years' released Year-End result and, for the newest
 * year while its Year-End is still to come, its Mid-Year checkpoint, which is never that year's result. One line is no trend. */
export function personalTrend<R extends TrendResult>(years:TrendYear<R>[]) {
 const lines:{kind:'yearEnd'|'checkpoint';year:number;row:R}[]=years.slice(0,4).reverse().flatMap(y=>y.ye?.performance?[{kind:'yearEnd' as const,year:y.year,row:y.ye}]:[]);
 const top=years[0],check=top&&['pending','running','coming'].includes(top.state)&&!top.ye?.performance?top.mids[0]??top.rest[0]:undefined;
 if(check?.performance)lines.push({kind:'checkpoint',year:top.year,row:check});
 return lines.length<2?null:lines;
}

type CardSource={
 kpis:{locked?:boolean;approvalChain?:{remark:string}[]}[];
 competencies:{text:string;skillTitle?:string;knowledge?:string;ability?:string;future:boolean;self:string|null;manager:string|null}[];
 competencyStatus:string;competencyManagerRemark:string;competencyManagerSections:Record<string,string>;
};
const lines=(value:string|undefined)=>(value??'').split('\n').map(line=>line.trim()).filter(Boolean);
/** OneHR _s27_card, released parts only: the line manager's two remarks and, on the newest Year-End alone, the
 * competencies still developing with their pop-out. It holds no band, no level, no talent status, and of the KPI
 * approval chain only the first step, the line manager's. */
export function yearEndCard(v:CardSource,out:{performance:boolean;potential:boolean},latest:boolean) {
 const reviewed=out.potential&&v.competencyStatus==='reviewed';
 const kpiRemark=out.performance&&v.kpis.length&&v.kpis.every(k=>k.locked)?[...new Set(v.kpis.map(k=>k.approvalChain?.[0]?.remark.trim()??'').filter(Boolean))].join('\n'):'';
 const competencyRemark=reviewed?[v.competencyManagerRemark,...Object.values(v.competencyManagerSections)].map(text=>text.trim()).filter(Boolean).join('\n'):'';
 const title=(c:CardSource['competencies'][number])=>c.skillTitle??c.text;
 const gaps=latest&&reviewed?[...new Map(v.competencies.filter(c=>!c.future&&(c.manager??c.self)==='no').map(c=>[title(c),c])).values()].map(current=>{
  const shown=v.competencies.find(c=>c.future&&title(c)===title(current))??current;
  return {name:title(current),what:shown.text,abilities:lines(shown.ability),knowledge:lines(shown.knowledge)};
 }):[];
 return {kpiRemark,competencyRemark,gaps};
}
