import { z } from 'zod';
import { partState } from './access-rules';
import type { AnonymousFeedbackReport } from './feedback-report';
import { scaleError } from './kpi-scale';
import { pctMechanismBBase, pctMechanismBExcellence, ratingMechanismA } from './source-scorers';

/** Native translation of OneHR a644fd6. These are assessment rules, never pay rules. */
export const pmBands = ['UA', 'BE', 'ME', 'AE', 'OU'] as const;
export const potentialBands = ['Low', 'Mid', 'High'] as const;
export type PMBand = typeof pmBands[number];
export type PotentialBand = typeof potentialBands[number];
export const potentialReferenceCurve:Record<PotentialBand,number>={Low:15,Mid:70,High:15};
export type Talent = 'PIP/Improvement' | 'Solid Core' | 'Star' | 'Super Star';
export const assessmentModuleKeys=['pm','tm','idp','evidence','calibration','review'] as const;
export const windowCells = ['pm_setting','pm_setting_approve','pm_results','pm_approve','tc_self','tc_approve','f360','idp_self','idp_review','pm_hod','pot_hod','pm_buceo','pot_buceo','tb_bgceo','gradeh_kpi','gradeh_lm','gradeh_ack','gradeh_hod_pot','gradeh_hod_perf','gradeh_buceo'] as const;
export type WindowCell = typeof windowCells[number];
const finite = z.number().finite();
const text = z.string().trim().max(4000);
const answer = z.enum(['yes','no']);
export const statementSchema = z.object({ id: z.string().min(1).max(100), principle: z.string().min(1).max(200), principleId:z.string().min(1).max(100).optional(),principleDescription:z.string().max(2000).optional(),principleAliases:z.array(z.string().min(1).max(200)).max(200).optional(), text: z.string().min(1).max(2000), future: z.boolean(), skillTitle:z.string().trim().min(1).max(300).optional(),skillLevel:z.number().int().min(0).max(100).optional(),skillCode:z.string().max(100).optional(),skillType:z.string().max(300).optional(),knowledge:z.string().max(10000).optional(),ability:z.string().max(10000).optional() });
export type Statement = z.infer<typeof statementSchema>;
export const scoringSchema = z.discriminatedUnion('mechanism', [
  z.object({ mechanism: z.literal('A'), method: z.enum(['more','less']), target:finite.nullable().optional(), rates: z.tuple([finite,finite,finite,finite,finite]) }).superRefine((v,c)=>{if(v.rates.some((n,i)=>i>0&&(v.method==='more'?n<v.rates[i-1]:n>v.rates[i-1])))c.addIssue({code:'custom',message:'Rate thresholds must follow the direction of the KPI.'});}),
  z.object({ mechanism: z.literal('B'), method: z.enum(['more','less']), variant: z.enum(['base','excellence']), threshold: finite, target: finite.refine(n=>n!==0,'Target cannot be zero.'), multiple: finite.min(0).max(10000), excellence: finite.nullable() }).superRefine((v,c)=>{if(v.variant==='excellence'&&v.excellence==null)c.addIssue({code:'custom',message:'An excellence value is required.'});}),
]);
/** Incomplete numbers belong to the existing draft scorecard; approval uses scoringSchema. */
export const draftScoringSchema=z.discriminatedUnion('mechanism',[
 z.object({mechanism:z.literal('A'),method:z.enum(['more','less']),target:finite.nullable().optional(),rates:z.tuple([finite.nullable(),finite.nullable(),finite.nullable(),finite.nullable(),finite.nullable()])}),
 z.object({mechanism:z.literal('B'),method:z.enum(['more','less']),variant:z.enum(['base','excellence']),threshold:finite.nullable(),target:finite.nullable(),multiple:finite.min(0).max(10000).nullable(),excellence:finite.nullable()}),
]);
export type Scoring = z.infer<typeof draftScoringSchema>;
export function completeScoring(scoring:Scoring){return scoringSchema.parse(scoring.mechanism==='B'?{...scoring,multiple:scoring.multiple??0}:scoring);}

export const checkInAnswers = ['on_track','at_risk','off_track','nothing_yet'] as const;
export const kpiSchema = z.object({ id:z.uuid(), category:text.optional(), hrOwned:z.boolean().optional(), addedOpen:z.boolean().optional(), moderatorSource:z.enum(['line','matrix']).optional(),libraryId:z.uuid().nullable().optional(), buKpiId:z.uuid().nullable().optional(), buPrev:z.object({added:z.boolean().optional(), title:z.string().max(300).optional(), category:text.optional(), description:text.optional(), weightBp:z.number().int().min(0).max(10000).optional(), unit:z.string().max(80).optional(), libraryId:z.uuid().nullable().optional(), scoring:draftScoringSchema.optional()}).optional(), title:z.string().trim().min(1).max(300), description:text, weightBp:z.number().int().min(0).max(10000), unit:z.string().max(80), numberSource:z.enum(['history','spread','library','manual','ai']).optional(), scoring:draftScoringSchema, mid:draftScoringSchema.optional(), checked:z.string().max(64).optional(), moderatorEmploymentId:z.uuid().nullable(), approvalChain:z.array(z.object({employmentId:z.uuid(),actual:finite.nullable(),remark:text,at:z.iso.datetime().nullable()})).max(10).optional(), setting:z.enum(['draft','proposed','approved','returned']), settingApprovals:z.array(z.object({employmentId:z.uuid(),action:z.enum(['approved','returned']),remark:text,at:z.iso.datetime()})).max(10).optional(), settingRemark:text, checkIn:z.object({answer:z.enum(checkInAnswers),note:text,at:z.iso.datetime(),userId:z.uuid()}).optional(), actual:finite.nullable(), note:text, approvedActual:finite.nullable(), moderationRemark:text, locked:z.boolean() });
export type KPI = z.infer<typeof kpiSchema>;
export const kpiSettingInputSchema=kpiSchema.pick({id:true,title:true,category:true,libraryId:true,description:true,weightBp:true,unit:true,numberSource:true,scoring:true,mid:true,moderatorEmploymentId:true}).extend({approverEmploymentIds:z.array(z.uuid()).max(1).optional()});
export type KpiWork=Pick<KPI,'hrOwned'|'addedOpen'|'setting'|'locked'|'moderatorEmploymentId'>&{approvalChain?:{employmentId:string;at:string|null}[];settingApprovals?:{action:'approved'|'returned'}[];checkIn?:unknown};
/** An added line waits for the person's result first: nobody rates it until they submit it. The database sets the mark. */
export function pendingKpiApprover(k:Pick<KpiWork,'locked'|'addedOpen'|'approvalChain'|'moderatorEmploymentId'>):string|null {return k.locked||k.addedOpen?null:k.approvalChain?.length?k.approvalChain.find(s=>!s.at)?.employmentId??null:k.moderatorEmploymentId;}
export function pendingSettingApprover(k:Pick<KpiWork,'setting'|'settingApprovals'|'approvalChain'|'moderatorEmploymentId'>):string|null {return k.setting==='proposed'?kpiApprovers(k)[(k.settingApprovals??[]).filter(s=>s.action==='approved').length]??null:null;}
export function kpiApprovers(k:Pick<KpiWork,'approvalChain'|'moderatorEmploymentId'>):string[]{return k.approvalChain?.length?k.approvalChain.map(s=>s.employmentId):k.moderatorEmploymentId?[k.moderatorEmploymentId]:[];}
/** addedOpen: given to them after they submitted, and still theirs to answer. */
export const competencySchema = z.object({ ...statementSchema.shape, selfRemark:text.optional(), self:answer.nullable(), manager:answer.nullable(), managerRemark:text, addedOpen:z.boolean().optional() });
export type Competency = z.infer<typeof competencySchema>;
export const policySchema = z.object({
  extremes:z.object({enabled:z.boolean(),bonus:z.number().finite().min(0).max(1000),penalty:z.number().finite().min(0).max(1000)}).default({enabled:false,bonus:5,penalty:5}),
  version:z.literal(1), kind:z.enum(['mid_year','year_end','quarterly','early_year']), kpiOneWay:z.boolean().optional(),
 half:z.union([z.literal(0),z.literal(1),z.literal(2)]).nullable().optional(),
  modules:z.object({pm:z.boolean(),tm:z.boolean(),idp:z.boolean(),evidence:z.boolean(),calibration:z.boolean().optional(),review:z.boolean().optional(),gradeh:z.boolean().optional()}),
  // Grade H: people confirmed after this day are held unless the super admin brings them in. None set holds nobody.
  confirmCutoff:z.iso.date().optional(),
  windows:z.partialRecord(z.enum(windowCells),z.object({opensAt:z.iso.datetime({offset:true}).nullable(),closesAt:z.iso.datetime({offset:true}).nullable()}).refine(w=>!w.opensAt||!w.closesAt||Date.parse(w.opensAt)<Date.parse(w.closesAt),'The window must close after it opens.')),
  // Set on every new cycle: a part with no opening date stays shut. Absent (an earlier cycle) means open.
  opensByDate:z.boolean().optional(),
  aBands:z.tuple([finite,finite,finite,finite,finite]),
  bBands:z.array(z.object({companyId:z.uuid(),variant:z.enum(['base','excellence']).optional(),minima:z.tuple([finite,finite,finite,finite,finite])})).max(200),
  lowMaxPct:finite.min(0).max(100),midMaxPct:finite.min(0).max(100),/** Read through panel-rules.ts, which owns both rules. */panelTarget:z.number().int().min(1).max(20).nullable().default(5),raterCap:z.number().int().min(1).max(20).nullable().optional(),minValid:z.number().int().min(1).max(30),
  weights:z.record(z.string().min(1).max(30),z.number().int().min(0).max(10000)), // 360 basis points; rest is competency
  framework:z.array(z.object({gradeMin:z.number().int(),gradeMax:z.number().int(),letters:z.array(z.string().min(1).max(30)),statements:z.array(statementSchema).max(200)})).min(1).max(30),
  leadershipPrinciples:z.array(z.object({id:z.string().min(1).max(100),name:z.string().trim().min(1).max(200),description:z.string().max(2000),archived:z.boolean().optional(),aliases:z.array(z.string().min(1).max(200)).max(200)})).max(200).optional(),
  profiles:z.array(z.object({id:z.uuid(),name:z.string().min(1).max(300),jobTitle:z.string().max(300).optional(),department:z.string().max(300).optional(),track:z.string().max(300).optional(),sector:z.string().max(300).optional(),ssgJobRole:z.string().max(300).optional(),mappingConfidence:z.string().max(300).optional(),proficiencyLevel:z.number().int().min(1).max(100).nullable().optional(),active:z.boolean().optional(),companyId:z.uuid().nullable(),grade:z.string().max(30),employmentIds:z.array(z.uuid()).max(10000).optional(),competencies:z.array(statementSchema).max(200)})).max(1000),
  promotionRules:z.array(z.object({years:z.number().int().min(1).max(100),minimum:z.enum(['PIP/Improvement','Solid Core','Star','Super Star'])})).max(100).optional(),
  skills:z.array(statementSchema).max(10000).optional(),
  careerRoutes:z.array(z.object({fromProfileId:z.uuid(),toProfileId:z.uuid(),kind:z.enum(['pinned','hidden'])})).max(10000).optional(),
  idpMinGoals:z.number().int().min(0).max(100), idpMaxGoals:z.number().int().min(0).max(100).default(6), idpRequireAllActions:z.boolean(),
  curveToleranceMode:z.enum(['people','percent']).default('people'),
  curveTolerancePct:finite.min(0).max(100),curveTolerancePeople:z.number().int().min(1).max(100),curveStrict:z.boolean(),
  // Talent Box layout and the per-unit category-change ceiling. Optional and default-free, so a policy without it
  // parses (and digests) exactly as before; talentBoxSettings() supplies the source defaults (nine cells, no ceiling).
  talentBox:z.object({grid:z.union([z.literal(9),z.literal(15)]).optional(),moveCap:z.object({enabled:z.boolean(),pct:finite.min(0).max(100)}).optional()}).optional(),
}).superRefine((v,c)=>{
  if(v.lowMaxPct>=v.midMaxPct)c.addIssue({code:'custom',message:'Potential cutoffs must increase.'});
  for(const minima of [v.aBands,...v.bBands.map(b=>b.minima)])if(minima.some((n,i)=>i>0&&n<=minima[i-1]))c.addIssue({code:'custom',message:'Performance band cutoffs must increase.'});
  if(new Set(v.bBands.map(b=>b.companyId)).size!==v.bBands.length)c.addIssue({code:'custom',message:'Configure one achievement scale per company.'});
  if(new Set(v.profiles.map(p=>p.id)).size!==v.profiles.length)c.addIssue({code:'custom',message:'Profile IDs must be unique.'});
  if(new Set((v.skills??[]).map(s=>s.id)).size!==(v.skills??[]).length)c.addIssue({code:'custom',message:'Skill IDs must be unique.'});
  for(const route of v.careerRoutes??[])if(route.fromProfileId===route.toProfileId||!v.profiles.some(p=>p.id===route.fromProfileId)||!v.profiles.some(p=>p.id===route.toProfileId))c.addIssue({code:'custom',message:'Career routes must join distinct catalogue profiles.'});
  for(const p of v.profiles)if(new Set(p.competencies.map(s=>s.id)).size!==p.competencies.length)c.addIssue({code:'custom',message:'A profile contains duplicate competency IDs.'});
  for(const tier of v.framework)if(new Set(tier.statements.map(s=>s.id)).size!==tier.statements.length)c.addIssue({code:'custom',message:'A framework contains duplicate statement IDs.'});
  if(v.leadershipPrinciples){
   const principals=v.leadershipPrinciples;if(new Set(principals.map(p=>p.id)).size!==principals.length)c.addIssue({code:'custom',message:'Leadership principle identities must be unique.'});
   for(const statement of v.framework.flatMap(t=>t.statements))if(!principals.some(p=>!p.archived&&p.id===statement.principleId&&p.name===statement.principle))c.addIssue({code:'custom',message:'A leadership behaviour must belong to its current principle.'});
  }
});
export type Policy = z.infer<typeof policySchema>;
/** The one Early Year test (app.py cycle_row_is_early_year). An unknown or missing kind is NOT one. SQL twin: app.onehr_is_early_year. */
export function isEarlyYearCycle(policy:{kind?:unknown}|null|undefined):boolean { return policy?.kind==='early_year'; }
export const LINKED_KPI_REFUSAL='BU KPIs change on the BU KPI page only.';
type KpiDefinition={id:string;title:string;category?:string;description:string;weightBp:number;unit:string;scoring:unknown;libraryId?:string|null;buKpiId?:string|null};
/** A line's KPI details after one parsing, so a value sent back unchanged compares equal: text trimmed, line ends alike,
 *  a blank number the same as none, the multiplier whole as the form posts it. No node imports: client files use this module. */
function kpiDetails(k:KpiDefinition):string {
  const words=(v:string|undefined)=>(v??'').replace(/\r\n?/g,'\n').trim();
  const scoring=k.scoring as {multiple?:number|null}|null;
  const parsed=scoring?.multiple==null?scoring:{...scoring,multiple:Math.trunc(scoring.multiple)};
  return JSON.stringify([words(k.title),words(k.category),words(k.description),k.weightBp,words(k.unit),k.libraryId??'',parsed],
    (_,x:unknown)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).filter(([,v])=>v!=null).sort(([a],[b])=>a.localeCompare(b))):x);
}
/** Every line that came from a BU KPI must still be there with the same definition. */
export function assertLinkedKpisKept(previous:readonly KpiDefinition[],next:readonly KpiDefinition[]):void {
  for(const line of previous.filter(k=>k.buKpiId)){
    const kept=next.find(k=>k.id===line.id);
    if(!kept||kpiDetails(kept)!==kpiDetails(line))throw Error(LINKED_KPI_REFUSAL);
  }
}
/** The save of a scorecard: refuses a changed BU line, and writes an unchanged one with its stored details, not the form's copy. */
export function keepLinkedKpis(previous:readonly KPI[],next:readonly KPI[]):KPI[] {
  assertLinkedKpisKept(previous,next);
  return next.map(k=>{const line=previous.find(p=>p.id===k.id&&p.buKpiId);return line?{...k,title:line.title,category:line.category,description:line.description,weightBp:line.weightBp,unit:line.unit,libraryId:line.libraryId,scoring:line.scoring,numberSource:line.numberSource}:k;});
}
/** An Early Year has no competency, evidence or calibration. One started from the start form (it records its half)
 *  keeps the KPI, plan and guided review switches chosen there; one without a recorded half runs KPI setting only. */
export function earlyYearPolicy<P extends Pick<Policy,'kind'|'modules'|'half'>>(policy:P):P {
  if(!isEarlyYearCycle(policy))return policy;
  return {...policy,modules:{...policy.modules,...(policy.half===0?{}:{pm:true,idp:false,review:false}),tm:false,evidence:false,calibration:false}};
}
export function defaultPolicy(framework: Policy['framework']):Policy {
  return {extremes:{enabled:false,bonus:5,penalty:5},version:1,kind:'year_end',modules:{pm:true,tm:true,idp:true,evidence:false},windows:{},aBands:[1,1.51,2.51,3.51,4.51],bBands:[],lowMaxPct:40,midMaxPct:26/35*100,panelTarget:5,minValid:4,weights:Object.fromEntries([...Array.from({length:12},(_,i)=>String(i+12)),'H'].map(g=>[g,4000])),framework,profiles:[],idpMinGoals:1,idpMaxGoals:6,idpRequireAllActions:false,curveToleranceMode:'people',curveTolerancePct:10,curveTolerancePeople:1,curveStrict:true};
}
export function ratedPerformance(policy:Pick<Policy,'modules'|'kind'>):boolean {return policy.modules.pm&&policy.kind!=='quarterly'&&!isEarlyYearCycle(policy);}
/** A part's dates as the cycle holds them: every check of whether a part is open starts here. A cycle with no entry at all
 * for the line manager's Grade H appraisal was set up before that part had dates, and it stays open there until one is set. */
export function partDates(policy:Pick<Policy,'windows'|'opensByDate'>,cell:WindowCell) {
  const w=policy.windows[cell];
  return {opensAt:w?.opensAt??null,closesAt:w?.closesAt??null,opensByDate:cell==='gradeh_lm'&&!w?false:policy.opensByDate};
}
export function assertWindow(policy:Pick<Policy,'windows'|'opensByDate'|'kind'>,cell:WindowCell,now=new Date()):void {
  if(isEarlyYearCycle(policy)&&cell!=='pm_setting'&&cell!=='pm_setting_approve')throw Error('Only KPI setting runs in an Early Year.');
  const {refusal}=partState(partDates(policy,cell),now);if(refusal)throw Error(refusal);
}
export function frameworkFor(policy:Policy,grade:string):Statement[] {
  const g=grade.replace(/^JG\s*/i,'').trim();const n=/^\d+$/.test(g)?Number(g):null;
  let matches=policy.framework.filter(t=>n==null?t.letters.includes(g):n>=t.gradeMin&&n<=t.gradeMax);
  if(n==null&&!matches.length&&g)matches=policy.framework.filter(t=>t.letters.includes('*'));
  if(matches.length!==1)throw Error('Assign exactly one leadership framework for this grade.');return matches[0].statements;
}
export function scoreKPI(actual:number,s:Scoring):number {
  const ready=completeScoring(s);
  if(!Number.isFinite(actual))throw Error('A result must be a finite number.');
  if(ready.mechanism==='A')return ratingMechanismA(actual,ready.method,...ready.rates);
  if(ready.variant==='base')return pctMechanismBBase(actual,ready.method,ready.threshold,ready.target,ready.multiple);
  if(ready.excellence==null)throw Error('An excellence value is required.');
  return pctMechanismBExcellence(actual,ready.method,ready.threshold,ready.target,ready.excellence);
}
// A score and a band's start are compared at 9 decimals, as OneHR does, so a floating-point tail never costs a band. The score itself is not rounded.
const bandDigits=(n:number)=>Number(n.toFixed(9));
export function bandFor(value:number|null,minima:readonly number[]):PMBand|null {if(value==null)return null;const score=bandDigits(value);let result:PMBand|null=null;minima.forEach((n,i)=>{if(score>=bandDigits(n))result=pmBands[i];});return result;}
/** OneHR's overall (pm_overall_mechanism_a and _b, _kpi_lines_held): weights as percentages, added line by line, so the last
 *  digit agrees. A line with no score is left out; lines on more than one mechanism are never totalled. */
export function overallScore(lines:readonly {mechanism:Scoring['mechanism'];weightBp:number;score:number|null}[]):number|null {
  if(new Set(lines.map(l=>l.mechanism)).size!==1)return null;
  let total=0,weighted=0;for(const l of lines)if(l.score!=null){const weight=l.weightBp/100;total+=weight;weighted+=l.score*weight;}
  return total>0?weighted/total:null;
}
export function scorecard(kpis:KPI[],policy:Pick<Policy,'aBands'|'bBands'>,companyId:string,manager:boolean):{score:number|null;band:PMBand|null} {
  if(!kpis.length||kpis.some(k=>manager?!k.locked:k.actual==null))return {score:null,band:null};
  if(new Set(kpis.map(k=>k.scoring.mechanism)).size!==1)throw Error('A scorecard must use one scoring mechanism.');
  const score=overallScore(kpis.map(k=>({mechanism:k.scoring.mechanism,weightBp:k.weightBp,score:scoreKPI((manager?k.approvedActual:k.actual)!,k.scoring)})));if(score==null)return {score:null,band:null};
  const minima=kpis[0].scoring.mechanism==='A'?policy.aBands:policy.bBands.find(b=>b.companyId===companyId)?.minima;
  if(!minima)throw Error('Configure achievement bands for this company.');return {score,band:bandFor(score,minima)};
}
export function validateScorecard(kpis:KPI[]):void {for(const k of kpis){const wrong=scaleError(k.scoring,k.title);if(wrong)throw Error(wrong);}for(const k of kpis)try{completeScoring(k.scoring);}catch{throw Error(`Complete the required target numbers and check the threshold order for ${k.title}.`);}if(!kpis.length||kpis.reduce((n,k)=>n+k.weightBp,0)!==10000)throw Error('KPI weights must total exactly 100%.');const unweighted=kpis.find(k=>!(k.weightBp>0));if(unweighted)throw Error(`'${unweighted.title}' has no weight yet.`);if(new Set(kpis.map(k=>k.scoring.mechanism)).size!==1)throw Error('A scorecard must use one mechanism.');}
export function scoreAnswers(statements:Statement[],answers:Record<string,'yes'|'no'>):{score:number;max:number} {
  if(Object.keys(answers).length!==statements.length||statements.some(s=>!['yes','no'].includes(answers[s.id])))throw Error('Answer every assigned statement exactly once.');
  return statements.reduce((a,s)=>({score:a.score+(answers[s.id]==='yes'?(s.future?1.5:1):0),max:a.max+(s.future?1.5:1)}),{score:0,max:0});
}
const plainGrade=(grade:string|null|undefined)=>(grade??'').replace(/^\s*JG\s*/i,'').trim();
/** A grade that is no number, such as an operator's: rated by one person. No grade on file is not a lettered one. */
export const letteredGrade=(grade:string|null|undefined)=>{const g=plainGrade(grade);return g!==''&&!/^\d+$/.test(g);};
/** How many raters a 360 needs before anything is worked out from it; `app.onehr_360_minimum` is the same rule in the database. */
export const minimumRaters=(grade:string|null|undefined,policy:Pick<Policy,'minValid'>)=>letteredGrade(grade)?1:Math.max(1,policy.minValid);
/** `count` marks a combined entry: that many raters' percentages already added together, never one rater's. */
export function potential(leadership:{score:number;max:number;count?:number}[],tech:{score:number;max:number}|null,policy:Policy,grade:string):{pct:number|null;band:PotentialBand|null;valid:boolean} {
  const min=minimumRaters(grade,policy);
  const raters=leadership.reduce((n,s)=>n+(s.count??1),0);
  if(raters<min||leadership.some(s=>!Number.isFinite(s.score)||!Number.isFinite(s.max)||s.max<=0))return {pct:null,band:null,valid:false};
  const pct360=leadership.reduce((n,s)=>n+(s.count===undefined?s.score/s.max*100:s.score),0)/raters;
  const w=policy.weights[plainGrade(grade)]??10000;
  const pct=tech&&tech.max>0&&w<10000?(pct360*w+(tech.score/tech.max*100)*(10000-w))/10000:pct360;
  return {pct,band:pct<=policy.lowMaxPct?'Low':pct<=policy.midMaxPct?'Mid':'High',valid:true};
}
const talent15:Record<PotentialBand,readonly Talent[]>={High:['PIP/Improvement','Solid Core','Star','Super Star','Super Star'],Mid:['PIP/Improvement','PIP/Improvement','Solid Core','Star','Star'],Low:['PIP/Improvement','PIP/Improvement','Solid Core','Solid Core','Solid Core']};
export function talentCategory(pm:PMBand|null,pot:PotentialBand|null):Talent|null{return pm&&pot?talent15[pot][pmBands.indexOf(pm)]:null;}
export const talentColumn=(band:PMBand):'low'|'mid'|'high'=>band==='UA'||band==='BE'?'low':band==='ME'?'mid':'high';
export const talentCell=(person:{performance:PMBand|null;potential:PotentialBand|null})=>person.performance&&person.potential?`${talentColumn(person.performance)}|${person.potential}`:null;
export function talentCell9(performance:'low'|'mid'|'high',pot:PotentialBand):Talent {const map:Record<PotentialBand,Talent[]>={High:['Solid Core','Star','Super Star'],Mid:['PIP/Improvement','Solid Core','Star'],Low:['PIP/Improvement','Solid Core','Solid Core']};return map[pot][['low','mid','high'].indexOf(performance)];}
export const tiers=['hod','bu','bg','group','final'] as const;
export type Tier=typeof tiers[number];
export function resolveBand<T>(raw:T|null,decisions:{tier:Tier;band:T|null;locked:boolean}[]):{band:T|null;source:Tier|'manager'} {
  for(const tier of [...tiers].reverse()){const d=decisions.find(d=>d.tier===tier&&d.band!=null&&(d.locked||tier==='final'));if(d)return {band:d.band,source:tier};}return {band:raw,source:'manager'};
}
export function referenceCurve(pbt:number):Record<PMBand,number>{return pbt<70?{UA:10,BE:25,ME:60,AE:5,OU:0}:pbt>130?{UA:0,BE:5,ME:60,AE:25,OU:10}:{UA:5,BE:10,ME:70,AE:10,OU:5};}
export const goalSchema=z.object({id:z.uuid(),area:z.string().trim().max(300),dueOn:z.union([z.iso.date(),z.literal('')]),onJob:text,fromOthers:text,formalLearning:text,status:z.enum(['not_started','in_progress','done','dropped']),managerComment:text,progressNote:text.optional(),progressAt:z.iso.datetime().optional(),checkins:z.array(z.object({status:z.enum(['not_started','in_progress','done','dropped']),note:text,at:z.iso.datetime()})).optional(),editedByName:z.string().max(300).optional(),editedAt:z.iso.datetime().optional()});
export type DevelopmentGoal=z.infer<typeof goalSchema>;
export const careerSchema=z.object({aspiration:text,aspirationNow:text.optional(),aspirationLong:text.optional(),strengths:text.optional(),preferences:text.optional(),mentor:text.optional(),selfProfileId:z.uuid().nullable().optional(),mobility:z.enum(['stay','role_in_unit','company_in_group','other_group','relocate']).nullable(),mobilityNote:text,targetProfileId:z.uuid().nullable()});
export type Career=z.infer<typeof careerSchema>;
export const evidenceResponseSchema=z.object({userId:z.uuid(),stance:z.enum(['endorse','dispute']),note:z.string().trim().max(1200),at:z.iso.datetime()});
export type FrozenResult={version:1;confirmedGrade?:string;confirmedTitle?:string;pipReason?:string;promotionReason?:string;specialRewardReason?:string;anonymousFeedback?:AnonymousFeedbackReport;provenance?:{selfRemark?:string;managerRemark?:string;reviewerRemarks?:{actorUserId:string|null;author:string;remark:string;role:string;legacy:boolean}[];competencySelfRemark?:string;competencyManagerRemark?:string;competencySelfSections?:Record<string,string>;competencyManagerSections?:Record<string,string>;attachmentLinks?:{attachmentId:string;kpiId:string}[];evidence:unknown[];attachments:{id:string;fileName:string;sizeBytes:number}[];kpis:KPI[];competencies:Competency[];leadership:{score:number;max:number}[];decisions:{tier:Tier;mode:string;performance:PMBand|null;potential:PotentialBand|null;locked:boolean;performanceLocked:boolean;potentialLocked:boolean;pip:boolean;promotion:boolean;specialReward:boolean}[]};performance:PMBand|null;potential:PotentialBand|null;performanceSource:Tier|'manager';potentialSource:Tier|'manager';talent:Talent|null;selfScore:number|null;managerScore:number|null;potentialPct:number|null;grade:string;policyDigest:string;feedback:{principle:string;band:PotentialBand}[];pip:boolean;promotion:boolean;specialReward:boolean};
