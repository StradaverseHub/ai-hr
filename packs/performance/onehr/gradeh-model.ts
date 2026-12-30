/**
 * Grade H (operators and drivers): the rules and maths, with no database. Ported function by function from OneHR's
 * app.py; "py N" is the line of the same rule there. Grade H has its OWN bands and points, never the main KPI scale.
 * Figures are worked in exact decimals, as OneHR's Decimal does: every rounding here is HALF UP (py 185158), and a
 * band edge is "value >= cut-off" unless its comment says otherwise. A missing figure blocks the sum and is named; a
 * partial figure is never returned as a total.
 */

export class GradehRefusal extends Error {}

export const GRADEH_PERF_BANDS=['UA','BE','ME','AE','OU'] as const; // py 184586, rating 1..5
export const GRADEH_POT_BANDS=['Low','Mid','High'] as const; // py 184587
export type PerfBand=typeof GRADEH_PERF_BANDS[number];
export type PotBand=typeof GRADEH_POT_BANDS[number];
export const GRADEH_DEFAULT_BAND={perf:'UA',pot:'Low'} as const; // shown, never stored as the line manager's
export const GRADEH_BU_RATED_SCALES:readonly string[]=['OTHER'];
export const GRADEH_MULT_MAX=500; // py 214324
const W_CUR=1,W_NEXT=1.5;
/** The 14 statements as [topic, statement, weight]: 7 at the person's level (1), 7 at the next (1.5). py 185030 */
export const GRADEH_STATEMENTS:readonly (readonly [number,number,number])[]=[
 [1,1,W_NEXT],[1,2,W_CUR],[2,1,W_CUR],[2,2,W_NEXT],[3,1,W_NEXT],[3,2,W_CUR],[4,1,W_CUR],[4,2,W_NEXT],
 [5,1,W_CUR],[5,2,W_NEXT],[6,1,W_NEXT],[6,2,W_CUR],[7,1,W_CUR],[7,2,W_NEXT],
];
/** The 8 line-manager attributes (route B), keys only: their words are in the database. py 184622 */
export const GRADEH_ATTRIBUTES:readonly string[]=[
 'i-qualityofwork','i-quantityofwork','i-jobknowledge','i-servicequality','i-initiative','i-planningorganising',
 'i-workplacecleanlinesshousekeeping','i-attendancepunctuality',
];

// ---- exact decimals (value = c * 10^e), the part of Python's Decimal these rules use
type Dec={c:bigint;e:number};
export type Figure=number|string|null|undefined;
const NUMERIC=/^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;
const ten=(n:number)=>BigInt(10)**BigInt(n);
function parse(v:unknown):Dec|null{
 if(typeof v!=='number'&&typeof v!=='string')return null;
 const s=String(v).trim().replace(/_/g,'');
 if(!NUMERIC.test(s))return null;
 const [mantissa='',exp='0']=s.split(/[eE]/);
 if(Math.abs(Number(exp))>1000)return null;
 const [whole='',fraction='']=mantissa.split('.');
 return{c:BigInt(whole+fraction),e:Number(exp)-fraction.length};
}
const at=(a:Dec,e:number)=>a.c*ten(a.e-e);
function add(a:Dec,b:Dec):Dec{const e=Math.min(a.e,b.e);return{c:at(a,e)+at(b,e),e};}
const mul=(a:Dec,b:Dec):Dec=>({c:a.c*b.c,e:a.e+b.e});
function cmp(a:Dec,b:Dec):number{const e=Math.min(a.e,b.e),x=at(a,e),y=at(b,e);return x<y?-1:x>y?1:0;}
function text(a:Dec):string{
 if(a.e>=0)return String(a.c*ten(a.e));
 const sign=a.c<BigInt(0)?'-':'',digits=String(a.c<BigInt(0)?-a.c:a.c).padStart(1-a.e,'0');
 return `${sign}${digits.slice(0,a.e)}.${digits.slice(a.e)}`;
}
const num=(a:Dec)=>Number(text(a));
const dec=(n:number):Dec=>parse(n) as Dec;
const HUNDRED:Dec={c:BigInt(100),e:0},ZERO:Dec={c:BigInt(0),e:0};
/** py 185158: ROUND_HALF_UP (halves away from zero), not Python's half-to-even round(). */
function halfUp(a:Dec,places:number):Dec{
 if(a.e>=-places)return a;
 const unit=ten(-places-a.e),abs=a.c<BigInt(0)?-a.c:a.c;
 const q=abs/unit+((abs%unit)*BigInt(2)>=unit?BigInt(1):BigInt(0));
 return{c:a.c<BigInt(0)?-q:q,e:-places};
}
/** top / n rounded half up to `places`, for a top of 0 or more (the sum of ratings). */
function ratioHalfUp(top:bigint,n:bigint,places:number):Dec{
 const scaled=top*ten(places);
 return{c:scaled/n+((scaled%n)*BigInt(2)>=n?BigInt(1):BigInt(0)),e:-places};
}
/** Python's "%g". */
const g=(n:number)=>String(Number(n.toPrecision(6)));
const blank=(v:unknown)=>v===null||v===undefined||String(v).trim()==='';

/** py 185146 */
function figure(v:unknown,what:string):Dec{
 const d=parse(v);
 if(!d)throw new GradehRefusal(`${what} is not a number.`);
 return d;
}

// ---- switches (plain inputs; absence is OFF)
export type GradehSwitches={
 /** The server switch ONEHR_GRADEH is "1" (py 185041, and on staging the demo login rule is the caller's). */
 on:boolean;
 cycleId:number|null;
 yearEndCycle:boolean;
 /** The cycle's module row is active; no row is off. */
 moduleActive:boolean;
};
export const gradehCycleOffered=(s:GradehSwitches)=>s.on&&s.yearEndCycle;
/** py 185080. Off means off: the caller answers 404 to a signed-in person (py 185098). */
export const gradehModuleOn=(s:GradehSwitches)=>Boolean(s.on&&s.cycleId&&gradehCycleOffered(s)&&s.moduleActive);

// ---- settings
export const GRADEH_DEFAULTS={ // py 184602
 gradeh_perf_cuts:[1.5,2.5,3.5,4.5],
 gradeh_pot_cuts:[6.5,13],
 gradeh_points:[1,1.5,0,0],
 gradeh_perf_curve_mode:'normal',
 gradeh_perf_curve_custom:[5,10,70,10,5],
 gradeh_perf_curve_normal:[5,10,70,10,5],
 gradeh_pot_curve:[15,70,15],
 gradeh_deemed_on:1,
 gradeh_deemed_mode:'days',
 gradeh_deemed_at:'', // UTC 'YYYY-MM-DD HH:MM:SS'
 gradeh_deemed_days:7,
 hod_fallback_at:'',
 bu_fallback_at:'',
 gradeh_talent_grid:'box9',
};
export type GradehSettingName=keyof typeof GRADEH_DEFAULTS;
export type GradehSettings={[K in GradehSettingName]:typeof GRADEH_DEFAULTS[K]};

/**
 * py 185114: the cycle's own "<name>@<cycleId>", else the org-wide "<name>", else the default. Blank or a value of the
 * wrong type is the default. `stored` holds the raw text by key. (A what-if override is the caller's `stored`.)
 */
export function gradehSetting<K extends GradehSettingName>(name:K,stored:ReadonlyMap<string,string>,cycleId:number|null):GradehSettings[K]{
 const fallback=GRADEH_DEFAULTS[name] as GradehSettings[K];
 const raw=(cycleId!==null?stored.get(`${name}@${cycleId}`):undefined)??stored.get(name);
 if(raw===undefined||raw==='')return fallback;
 if(typeof fallback==='string')return raw as GradehSettings[K];
 let v:unknown;
 try{v=JSON.parse(raw);}catch{return fallback;}
 return (Array.isArray(fallback)?Array.isArray(v):typeof v==='number')?v as GradehSettings[K]:fallback;
}

// ---- weighted achievement and rating
export type Weighted=readonly (readonly [Figure,Figure])[];
function weighted(lines:Weighted,missing:(i:number)=>string,value:(v:Figure,i:number)=>Dec):Dec{
 if(!lines.length)throw new GradehRefusal('There are no KPI lines to calculate from.');
 let total=ZERO,acc=ZERO;
 lines.forEach(([weight,v],index)=>{
  const i=index+1,w=figure(weight,`The weight of KPI ${i}`);
  if(cmp(w,ZERO)<=0)throw new GradehRefusal(`The weight of KPI ${i} must be above 0.`);
  if(blank(v))throw new GradehRefusal(missing(i));
  const a=value(v,i);
  total=add(total,w);acc=add(acc,mul(w,a));
 });
 const off=add(total,{c:-HUNDRED.c,e:0});
 if(cmp(off.c<BigInt(0)?{c:-off.c,e:off.e}:off,{c:BigInt(1),e:-2})>0)throw new GradehRefusal(`The KPI weights total ${totalText(total)}%, not 100%.`);
 return{c:acc.c,e:acc.e-2};
}
/** OneHR prints a whole total through Decimal.normalize(), so 90 reads "9E+1". Copied as it is (see GRADE-H.md). */
function totalText(a:Dec):string{
 const s=text(a);
 if(!/^-?\d+(\.0*)?$/.test(s))return s;
 const whole=s.replace(/\..*$/,''),digits=whole.replace(/0+$/,'');
 if(!digits)return '0';
 if(digits===whole)return whole;
 const first=digits.startsWith('-')?2:1;
 const mantissa=digits.length>first?`${digits.slice(0,first)}.${digits.slice(first)}`:digits;
 return `${mantissa}E+${whole.length-first}`;
}
/** py 185164. Lines are [weight, achievement %]. Whole %, half up, rounded once at the end. */
export function gradehWeightedAchievement(lines:Weighted):number{
 return num(halfUp(weighted(lines,i=>`KPI ${i} has no achievement yet.`,(v,i)=>{
  const a=figure(v,`The achievement of KPI ${i}`);
  if(cmp(a,ZERO)<0)throw new GradehRefusal(`The achievement of KPI ${i} cannot be below 0.`);
  return a;
 }),0));
}
/** py 185289. Lines are [weight, rating 1-5]. 2 places, half up. */
export function gradehWeightedRating(lines:Weighted):number{
 return num(halfUp(weighted(lines,i=>`KPI ${i} has no rating yet.`,(v,i)=>dec(ratingInt(v,`The rating of KPI ${i}`))),2));
}

// ---- the multiplier
export type MultipleLine={groupScale?:string|null;scale?:string|null;buKpiId?:number|null;multiple?:Figure};
/** py 185197: null means counted as typed (a 1-5 line, a BU KPI line, or no multiplier). */
export function gradehMultipleOf(line:MultipleLine):number|null{
 const scale=line.groupScale||line.scale;
 if((scale&&GRADEH_BU_RATED_SCALES.includes(scale))||line.buKpiId||blank(line.multiple))return null;
 const m=parse(line.multiple);
 return m?num(m):null;
}
/** py 185213: "150" or "150%"; a comma is a decimal point; 0 to 500 (both ends in). */
export function gradehMultipleParse(raw:Figure):number|null{
 let v=String(raw??'').trim();
 if(v.endsWith('%'))v=v.slice(0,-1).trim();
 const d=parse(v.replace(/,/g,'.'));
 if(!d)return null;
 const m=num(d);
 return m>=0&&m<=GRADEH_MULT_MAX?m:null;
}
/**
 * py 185233 and pm_apply_multiple py 44936: at or below 0 is 0; up to 100 (inclusive) as typed; only the part above 100
 * is multiplied. No rounding here: 100.33 at 150 stays 100.495. Text that is not a number is returned as typed, so the
 * sum refuses it.
 */
export function gradehCountedPct(line:MultipleLine,typed:Figure):Figure{
 if(blank(typed))return typed;
 const multiple=gradehMultipleOf(line),raw=parse(typed);
 if(multiple===null||!raw)return typed;
 if(cmp(raw,ZERO)<=0)return '0.0';
 if(cmp(raw,HUNDRED)<=0)return text(raw);
 const m=dec(multiple);
 return text(add(HUNDRED,mul(add(raw,{c:-HUNDRED.c,e:0}),{c:m.c,e:m.e-2})));
}

// ---- ratings and performance bands
/**
 * The two ways an achievement % becomes a rating from 1 to 5, by how they work. `rounded`: to a whole % half up first,
 * then each edge belongs to the rating below it. `exact`: no rounding, and each edge belongs to the rating above it.
 * Which company uses which, and the four edges, are loaded into the database: the code holds neither. py 185251
 */
export const GRADEH_SCALE_KINDS=['rounded','exact'] as const;
export type GradehScale={kind:typeof GRADEH_SCALE_KINDS[number];edges:readonly number[]};
export type GradehScales=Readonly<Record<string,GradehScale>>;
export function gradehScaleOf(scales:GradehScales|undefined,company:string|null|undefined):GradehScale{
 const scale=scales&&company&&Object.hasOwn(scales,company)?scales[company]:undefined;
 if(!scale)throw new GradehRefusal('No achievement scale is loaded for this company, so the rating can\'t be worked out.');
 return scale;
}
export function gradehKpiRating(scale:GradehScale,value:Figure):number{
 const v=figure(value,'The achievement');
 if(cmp(v,ZERO)<0)throw new GradehRefusal('The achievement cannot be below 0.');
 const x=scale.kind==='rounded'?halfUp(v,0):v;
 return 1+scale.edges.filter(edge=>{const c=cmp(x,figure(edge,'A scale edge'));return scale.kind==='rounded'?c>0:c>=0;}).length;
}
/** py 185266 */
function ratingInt(value:unknown,what:string):number{
 const d=figure(value,what),x=num(d);
 if(!Number.isInteger(x)||cmp(d,dec(x))!==0||x<1||x>5)throw new GradehRefusal(`${what} must be a whole number from 1 to 5.`);
 return x;
}
/** py 185273: the average of exactly 8 ratings, 2 places, half up. By attribute key, or a list in order. */
export function gradehAttributeAverage(ratings:Readonly<Record<string,Figure>>|readonly Figure[]):number{
 let values:readonly Figure[];
 if(Array.isArray(ratings)){
  if(ratings.length!==GRADEH_ATTRIBUTES.length)throw new GradehRefusal(`Rate all ${GRADEH_ATTRIBUTES.length} attributes first (${ratings.length} rated).`);
  values=ratings;
 }else{
  const byKey=ratings as Readonly<Record<string,Figure>>;
  const missing=GRADEH_ATTRIBUTES.filter(key=>byKey[key]===undefined||byKey[key]===null||byKey[key]==='');
  if(missing.length)throw new GradehRefusal(`Rate every attribute first (${missing.length} not rated).`);
  values=GRADEH_ATTRIBUTES.map(key=>byKey[key]);
 }
 const sum=values.reduce<number>((total,v,i)=>total+ratingInt(v,`Attribute ${i+1}'s rating`),0);
 return num(ratioHalfUp(BigInt(sum),BigInt(values.length),2));
}
/** py 185310: 4 numbers, each 1 to 5 (both in), strictly rising. null is fine. */
export function gradehPerfCutsError(cuts:readonly unknown[]):string|null{
 const parsed=cuts.map(parse);
 if(cuts.length!==4||parsed.some(d=>!d))return cuts.length!==4?'The performance cut-offs must be four numbers (BE, ME, AE, OU).':'The performance cut-offs must be four numbers.';
 const v=(parsed as Dec[]).map(num);
 if(v.some((x,i)=>x<1||x>5||(i>0&&x<=(v[i-1] as number))))return 'The performance cut-offs must rise from one band to the next, between 1 and 5.';
 return null;
}
/** py 185323: the average is rounded to 2 places half up FIRST; band = how many cut-offs it is >= . */
export function gradehPerfBand(average:Figure,cuts:readonly unknown[]=GRADEH_DEFAULTS.gradeh_perf_cuts):PerfBand{
 const error=gradehPerfCutsError(cuts);
 if(error)throw new GradehRefusal(error);
 const v=halfUp(figure(average,'The average'),2);
 if(cmp(v,dec(1))<0||cmp(v,dec(5))>0)throw new GradehRefusal('An average must be between 1.00 and 5.00.');
 return GRADEH_PERF_BANDS[cuts.filter(c=>cmp(v,parse(c) as Dec)>=0).length] as PerfBand;
}
/** py 185337: a whole 1-5 rating (% scales) is its band. */
export function gradehPerfBandOfRating(rating:Figure):PerfBand{
 return GRADEH_PERF_BANDS[ratingInt(rating,'The rating')-1] as PerfBand;
}

// ---- points and potential
export type GradehPoints={dc:number;dn:number;vc:number;vn:number};
/** py 185342: the stored value only when it is four numbers, never half-read. */
export function gradehPoints(value:unknown):GradehPoints{
 const ok=Array.isArray(value)&&value.length===4&&value.every(x=>typeof x==='number'&&Number.isFinite(x));
 const [dc,dn,vc,vn]=(ok?value:GRADEH_DEFAULTS.gradeh_points) as [number,number,number,number];
 return{dc,dn,vc,vn};
}
/** py 185351 and 24247 (17.5 on 1 / 1.5). */
export const gradehLpMax=(p:GradehPoints=gradehPoints(null))=>7*p.dc+7*p.dn;
/** py 185356 and 24252 */
export const gradehLpMin=(p:GradehPoints=gradehPoints(null))=>7*p.vc+7*p.vn;
/** py 185361 */
export const gradehStatementYesPoints=(weight:number,p:GradehPoints)=>weight===W_NEXT?p.dn:p.dc;
export type GradehAnswer='yes'|'Yes'|'not_yet'|'no'|boolean|0|1|''|null|undefined;
/** py 185366: answers by "topic.statement". All 14 or nothing. No rounding. */
export function gradehPotentialScore(answers:Readonly<Record<string,GradehAnswer>>,p:GradehPoints=gradehPoints(null)):number{
 let total=ZERO;
 const gaps:string[]=[];
 for(const [lp,stmt,weight] of GRADEH_STATEMENTS){
  const v=answers[`${lp}.${stmt}`];
  if(v===undefined||v===null||v===''){gaps.push(`${lp}.${stmt}`);continue;}
  const next=weight===W_NEXT;
  if(v===true||v===1||v==='yes'||v==='Yes')total=add(total,dec(next?p.dn:p.dc));
  else if(v===false||v===0||v==='no'||v==='not_yet')total=add(total,dec(next?p.vn:p.vc));
  else throw new GradehRefusal(`Statement ${lp}.${stmt} must be Yes or Not yet.`);
 }
 if(gaps.length)throw new GradehRefusal(`Answer every statement first. Not answered: ${gaps.join(', ')}.`);
 return num(total);
}
/** py 185390: Mid above 0, High at most the top, Mid below High. */
export function gradehPotCutsError(cuts:readonly unknown[],top:number=gradehLpMax()):string|null{
 const parsed=cuts.map(parse);
 if(cuts.length!==2||parsed.some(d=>!d))return cuts.length!==2?'The potential cut-offs must be two numbers (Mid, High).':'The potential cut-offs must be two numbers.';
 const [mid,high]=(parsed as Dec[]).map(num) as [number,number];
 if(mid<=0||high>top||mid>=high)return `The potential cut-offs must rise (Mid below High) and sit between 0 and ${g(top)}.`;
 return null;
}
/** py 185408: no rounding; band = how many cut-offs the score is >= . */
export function gradehPotBand(score:Figure,cuts:readonly unknown[]=GRADEH_DEFAULTS.gradeh_pot_cuts,top:number=gradehLpMax()):PotBand{
 const error=gradehPotCutsError(cuts,top);
 if(error)throw new GradehRefusal(error);
 const v=figure(score,'The score');
 if(cmp(v,ZERO)<0||cmp(v,dec(top))>0)throw new GradehRefusal(`A potential score must be between 0 and ${g(top)}.`);
 return GRADEH_POT_BANDS[cuts.filter(c=>cmp(v,parse(c) as Dec)>=0).length] as PotBand;
}

// ---- the 9-box
export function gradehPerfThird(band:string):'low'|'mid'|'high'{
 if(band==='UA'||band==='BE')return 'low';
 if(band==='ME')return 'mid';
 if(band==='AE'||band==='OU')return 'high';
 throw new GradehRefusal(`'${band}' is not a performance band.`);
}
const PIP='PIP/Improvement';
const TALENT={ // py 45993
 low:{Low:PIP,Mid:PIP,High:'Solid Core'},
 mid:{Low:'Solid Core',Mid:'Solid Core',High:'Star'},
 high:{Low:'Solid Core',Mid:'Star',High:'Super Star'},
} as const;
/** py 185438. Group P&R's own grid has no hook yet, so this is OneHR's table. */
export function gradehTalentLabel(perfBand:string,potBand:string):string{
 if(!(GRADEH_POT_BANDS as readonly string[]).includes(potBand))throw new GradehRefusal(`'${potBand}' is not a potential band.`);
 return TALENT[gradehPerfThird(perfBand)][potBand as PotBand];
}
export function gradehBandValid(axis:string,band:string):boolean{
 const bands:readonly string[]=axis==='perf'?GRADEH_PERF_BANDS:axis==='pot'?GRADEH_POT_BANDS:[];
 return bands.includes(band);
}

// ---- what the server computes for one person (py 185493)
export type GradehLine=MultipleLine&{
 kpiName:string;weight:Figure;groupScale:string;buPct?:Figure;buRating?:Figure;staffPct?:Figure;lmPct?:Figure;lmRating?:Figure;
};
export type GradehPerson={
 /** 'A' is KPI lines; anything else is the line manager's 8 attributes. */
 route:string;
 /** In order (sort_order, id). */
 lines:readonly GradehLine[];
 attributeRatings:Readonly<Record<string,Figure>>;
 answers:Readonly<Record<string,GradehAnswer>>;
};
export type GradehComputed={
 perfValue:number|null;perfRating:number|null;perfBand:PerfBand|null;potScore:number|null;potBand:PotBand|null;
 problems:string[];
 /** KPI lines that follow a BU KPI whose result is not filled: no figure yet, and no block on the line manager. */
 sharedWait:string[];
};
/** py 185608: a filled BU KPI result is the rating on a 1-5 line, else the %. */
export function gradehSharedWait(line:GradehLine):boolean{
 const filled=GRADEH_BU_RATED_SCALES.includes(line.groupScale)?line.buRating:line.buPct;
 return Boolean(line.buKpiId)&&(filled===null||filled===undefined);
}
/** `person` null is "not on this cycle's list". `cuts` and `points` are the cycle's settings (gradehSetting); `scales` are the loaded ones. */
export function gradehComputed(person:GradehPerson|null,settings:{perfCuts?:readonly unknown[];potCuts?:readonly unknown[];points?:unknown;scales?:GradehScales}={}):GradehComputed{
 const out:GradehComputed={perfValue:null,perfRating:null,perfBand:null,potScore:null,potBand:null,problems:[],sharedWait:[]};
 if(!person){out.problems.push('This person is not on the Grade H list for this cycle.');return out;}
 const attempt=(work:()=>void)=>{
  try{work();}catch(error){if(!(error instanceof GradehRefusal))throw error;out.problems.push(error.message);}
 };
 attempt(()=>{
  if(person.route!=='A'){
   const average=gradehAttributeAverage(person.attributeRatings);
   out.perfRating=average;
   out.perfBand=gradehPerfBand(average,settings.perfCuts);
   return;
  }
  const {lines}=person;
  if(!lines.length)throw new GradehRefusal('There are no KPI lines for this person.');
  const scales=[...new Set(lines.map(l=>l.groupScale))].sort();
  if(scales.length>1)throw new GradehRefusal(`The KPI lines mix scales (${scales.join(', ')}): one scale for one person.`);
  const scale=scales[0] as string;
  out.sharedWait=lines.filter(gradehSharedWait).map(l=>l.kpiName);
  if(scale==='OTHER'){
   if(out.sharedWait.length){gradehWeightedRating(lines.map(l=>[l.weight,1]));return;} // weights still held to 100
   const average=gradehWeightedRating(lines.map(l=>[l.weight,l.buKpiId?l.buRating:l.lmRating]));
   out.perfRating=average;
   out.perfBand=gradehPerfBand(average,settings.perfCuts);
   return;
  }
  const kind=gradehScaleOf(settings.scales,scale);
  if(out.sharedWait.length){gradehWeightedAchievement(lines.map(l=>[l.weight,0]));return;}
  const pct=gradehWeightedAchievement(lines.map(l=>[l.weight,l.buKpiId?l.buPct:gradehCountedPct(l,l.lmPct??l.staffPct)]));
  out.perfValue=pct;
  const rating=gradehKpiRating(kind,pct);
  out.perfRating=rating;
  out.perfBand=gradehPerfBandOfRating(rating);
 });
 attempt(()=>{
  const points=gradehPoints(settings.points),score=gradehPotentialScore(person.answers,points);
  out.potScore=score;
  out.potBand=gradehPotBand(score,settings.potCuts,gradehLpMax(points));
 });
 return out;
}

// ---- deemed acknowledged
export type GradehDeemedSettings=Pick<GradehSettings,'gradeh_deemed_on'|'gradeh_deemed_mode'|'gradeh_deemed_at'|'gradeh_deemed_days'>;
const STAMP=/^(\d{4})-(\d{1,2})-(\d{1,2}) (\d{1,2}):(\d{1,2}):(\d{1,2})$/;
/**
 * py 186410 to 186449: the UTC deadline for a line manager's submission time, or null. "fixed" mode is one date for
 * all; any other mode counts whole days from the submission.
 */
export function gradehDeemedDeadline(lmSubmittedAt:string|null|undefined,s:GradehDeemedSettings):string|null{
 if(!lmSubmittedAt||!s.gradeh_deemed_on)return null;
 if(s.gradeh_deemed_mode==='fixed')return s.gradeh_deemed_at||null;
 const days=Math.trunc(Number(s.gradeh_deemed_days));
 const m=STAMP.exec(lmSubmittedAt.slice(0,19));
 if(!m||!Number.isFinite(days))return null;
 const [y,mo,d,h,mi,sec]=m.slice(1).map(Number) as [number,number,number,number,number,number];
 const start=new Date(Date.UTC(y,mo-1,d,h,mi,sec));
 if(start.getUTCMonth()!==mo-1||start.getUTCDate()!==d||h>23||mi>59||sec>59)return null;
 start.setUTCDate(start.getUTCDate()+days);
 return start.toISOString().slice(0,19).replace('T',' ');
}
export type GradehAck={lmSubmittedAt?:string|null;acknowledgedAt?:string|null;deemedAt?:string|null;ackInPerson?:boolean|number|null};
/**
 * py 186450 (the test of one person; the caller has the listed ones): deemed at the deadline itself once it is <= now.
 * Returns the time to store as deemed_at, or null.
 */
export function gradehDeemedAt(row:GradehAck,now:string,s:GradehDeemedSettings):string|null{
 if(row.acknowledgedAt||row.deemedAt||row.ackInPerson)return null;
 const deadline=gradehDeemedDeadline(row.lmSubmittedAt,s);
 return deadline&&deadline<=now?deadline:null;
}
/** py 185625 */
export function gradehBuStage(row:GradehAck):'acknowledged'|'submitted'|'before'{
 if(row.acknowledgedAt||row.ackInPerson||row.deemedAt)return 'acknowledged';
 return row.lmSubmittedAt?'submitted':'before';
}
