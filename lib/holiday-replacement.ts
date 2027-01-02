/** Deterministic allocation from original holidays and the raw dated schedule. No effective-holiday recursion. */
export type ReplacementDayKind='full'|'half'|'off'|'rest'|'unknown';
/** One immutable version of a rule. No company = the organisation's rule (274894d1). followsOrganisation = from this date the
 *  company has no rule of its own again. Since revision 2 nobody saves one: they are the history of the dates before ALWAYS_ON_FROM. */
export type ReplacementPolicy={id:string;companyId?:string|null;followsOrganisation?:boolean;effectiveFrom:string;regime:'MY_EA_60D'|'MY_SABAH_103'|'company_confirmed';confirmed:boolean;restMode:'scheduled_rest'|'last_weekly_rest';halfEligible:boolean;searchDays:number};
export type OriginalHoliday={id:string;companyId?:string;date:string;name:string;holidayType:string;tentative:boolean;active:boolean};
/** A day the search passed over, and why it could not become the replacement public holiday. */
export type SkippedReplacementDay={date:string;kind:'holiday'|'replacement'|'rest'|'off'|'half'};
export type ReplacementDecision={source:OriginalHoliday;policyId:string|null;status:'allocated'|'review'|'not_required';date:string|null;reason:string;skipped?:SkippedReplacementDay[]};
export const addHolidayDays=(date:string,n:number)=>new Date(Date.parse(date+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
const latestOn=<P extends Pick<ReplacementPolicy,'effectiveFrom'>>(policies:readonly P[],date:string)=>policies.filter(p=>p.effectiveFrom<=date).reduce<P|null>((a,b)=>!a||b.effectiveFrom>a.effectiveFrom?b:a,null);
/** 274894d1, revision 2 — the first public holiday that always moves when it falls on a rest day: every company, every employee, every
 *  rest day, half days count, the search looks a year ahead. Nothing switches it off and no company has a rule of its own from here on. */
export const ALWAYS_ON_FROM='2026-11-01';
/** The reason of a public holiday that no rule was on for: to HR it says "Not required", and nobody has to decide anything. */
export const REPLACEMENT_BEFORE_START='policy_unconfirmed';
const ALWAYS_ON={regime:'company_confirmed',restMode:'scheduled_rest',halfEligible:true,searchDays:366} as const satisfies Partial<ReplacementPolicy>;
/** The version that decides a holiday on `date`. From ALWAYS_ON_FROM: the organisation's latest confirmed one, which every organisation
 *  has (migration 11200), with the terms above whatever it was saved with. Before it, as it was saved: the company's own latest version,
 *  also when that version is switched off; without one, or when the company follows the organisation again, the organisation's. */
export function policyOn<P extends ReplacementPolicy>(policies:readonly P[],date:string,companyId?:string|null):P|null{
 if(date>=ALWAYS_ON_FROM){const version=latestOn(policies.filter(p=>!p.companyId&&p.confirmed),date);return version&&{...version,...ALWAYS_ON};}
 if(!companyId)return latestOn(policies,date);
 const own=latestOn(policies.filter(p=>p.companyId===companyId),date);
 return own&&!own.followsOrganisation?own:latestOn(policies.filter(p=>!p.companyId),date);
}
/** No version of a rule, switched on or off, says anything about a public holiday on this date: then it stays where it is, whatever is not
 *  known about that time (ADR-0120). Without a known company of the date, every company the employee is recorded in counts. */
function beforeEveryRule(policies:readonly ReplacementPolicy[],date:string,companyId:string|undefined,recordedCompanies:Iterable<string>):boolean{
 return date<ALWAYS_ON_FROM&&!policyOn(policies,date,companyId)&&![...recordedCompanies].some(id=>policyOn(policies,date,id));
}
/** Since when public holidays on a rest day move without a gap, for what the page says: ALWAYS_ON_FROM, or the earlier date HR had switched
 *  the organisation's rule on. Null without a version, which migration 11200 and a new organisation's set-up leave nobody with. */
export function alwaysOnSince(policies:readonly ReplacementPolicy[]):string|null{
 let since:string|null=null;
 // A version that was switched off says nothing about a date the rule is always on for.
 for(const version of policies.filter(p=>!p.companyId&&(p.confirmed||p.effectiveFrom<ALWAYS_ON_FROM)).sort((a,b)=>b.effectiveFrom.localeCompare(a.effectiveFrom))){
  if(!version.confirmed)break;
  since=version.effectiveFrom;
 }
 return since;
}
export function replacementPolicyMatches(regime:ReplacementPolicy['regime'],country:string,state:string|null,knownState=false):boolean {
 if(regime==='company_confirmed')return true;
 if(country!=='MY'||!state||!knownState)return false;
 const value=state.trim().toUpperCase();
 const sabah=['SABAH','SBH','MY-12','12'].includes(value),sarawak=['SARAWAK','SWK','MY-13','13'].includes(value);
 return regime==='MY_SABAH_103'?sabah:!sabah&&!sarawak;
}
export function allocateReplacementHolidays(p:{sources:readonly OriginalHoliday[];/** Holiday dates of the calendar outside `sources`: never a replacement date. */otherHolidays?:ReadonlySet<string>;policies:readonly ReplacementPolicy[];days:ReadonlyMap<string,ReplacementDayKind>;reserved:ReadonlySet<string>;existingDates?:ReadonlyMap<string,string>;retained?:ReadonlyMap<string,string|null>;companyCountry:string;state:string|null;knownState:boolean;companyContexts?:ReadonlyMap<string,{country:string;state:string|null;knownState:boolean}>;sourceContexts?:ReadonlyMap<string,{country:string;state:string|null;knownState:boolean}>;companyCoverage?:ReadonlyMap<string,{companyId:string|null;reason:string|null}>;/** Every company the employee is recorded in, at any time. */recordedCompanies?:ReadonlySet<string>;scheduleUnknownReasons?:ReadonlyMap<string,string>;employmentFrom:string;employmentTo:string|null}):ReplacementDecision[]{
 const originals=new Set([...p.sources.map(h=>h.date),...p.otherHolidays??[]]),occupied=new Set(p.reserved),assigned=new Set<string>(),out:ReplacementDecision[]=[];
 const publicSourcesByDate=new Map<string,Set<string>>();
 for(const source of p.sources)if(source.holidayType==='public'){const ids=publicSourcesByDate.get(source.date)??new Set<string>();ids.add(source.id);publicSourcesByDate.set(source.date,ids);}
 for(const source of [...p.sources].sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id))){
  if(source.holidayType!=='public'||source.date<p.employmentFrom||p.employmentTo&&source.date>p.employmentTo)continue;
  const policy=policyOn(p.policies,source.date,source.companyId),kind=p.days.get(source.date)??'unknown';
  const context=p.sourceContexts?.get(source.id)??(source.companyId?p.companyContexts?.get(source.companyId):null);
  const skipped:SkippedReplacementDay[]=[];
  const emit=(status:ReplacementDecision['status'],date:string|null,reason:string)=>out.push({source,policyId:policy?.id??null,status,date,reason,...(skipped.length?{skipped}:{})});
  if(p.retained?.has(source.id)){const retained=p.retained.get(source.id)??null;if(retained){occupied.add(retained);assigned.add(retained);}emit(retained?'allocated':'not_required',retained,retained?'manual_retained':'manual_waived');continue;}
  if(kind==='full'||kind==='half'){emit('not_required',null,'original_working_day');continue;}
  if(kind==='off'){emit('not_required',null,'original_off_day');continue;}
  const coverage=p.companyCoverage?.get(source.date),companyUnknown=!!p.companyCoverage&&(!coverage||!!coverage.reason||coverage.companyId!==source.companyId);
  if(beforeEveryRule(p.policies,source.date,source.companyId,companyUnknown&&p.recordedCompanies||[])){emit('review',null,REPLACEMENT_BEFORE_START);continue;}
  if(kind==='unknown'){emit('review',null,p.scheduleUnknownReasons?.get(source.date)??'unknown_schedule');continue;}
  if(companyUnknown){emit('review',null,'company_coverage_unknown');continue;}
  if(!policy||!policy.confirmed){emit('review',null,REPLACEMENT_BEFORE_START);continue;}
  if(!replacementPolicyMatches(policy.regime,context?.country??p.companyCountry,context?.state??p.state,context?.knownState??p.knownState)){emit('review',null,'jurisdiction_unclear');continue;}
  if(!source.active||source.tentative){emit('review',null,'source_unconfirmed');continue;}
  // Distinct gazette rows on one date can describe one occasion or several entitlements. The policy
  // does not settle that identity, so do not silently issue two replacement days or collapse originals.
  if((publicSourcesByDate.get(source.date)?.size??0)>1){emit('review',null,'source_collision_unclear');continue;}
  if(policy.restMode==='last_weekly_rest'){
   const dow=new Date(source.date+'T00:00:00Z').getUTCDay()||7;
   let laterRest=false,unknown=false;
   for(let n=1;n<=7-dow;n++){const next=p.days.get(addHolidayDays(source.date,n));if(next==='rest')laterRest=true;if(!next||next==='unknown')unknown=true;}
   if(unknown){emit('review',null,'unknown_weekly_rest');continue;}
   if(laterRest){emit('not_required',null,'not_designated_weekly_rest');continue;}
  }
  let chosen:string|null=null,unknown=false,coverageUnknown=false,unknownReason='unknown_schedule';
  for(let n=1;n<=policy.searchDays;n++){
   const date=addHolidayDays(source.date,n);
   if(p.employmentTo&&date>p.employmentTo)break;
   if(p.companyCoverage){const coverage=p.companyCoverage.get(date);if(!coverage||coverage.reason||coverage.companyId!==source.companyId){unknown=true;coverageUnknown=true;break;}}
   const candidate=p.days.get(date)??'unknown';
   if(candidate==='unknown'){unknown=true;unknownReason=p.scheduleUnknownReasons?.get(date)??'unknown_schedule';break;}
   // An owner can retain its protected old date, but cannot reclaim that date after an earlier
   // source has selected it in this pass. Old projections may move together after a schedule change.
   if(originals.has(date)){skipped.push({date,kind:'holiday'});continue;}
   if(assigned.has(date)||occupied.has(date)&&p.existingDates?.get(source.id)!==date){skipped.push({date,kind:'replacement'});continue;}
   if(candidate==='full'||candidate==='half'&&policy.halfEligible){chosen=date;break;}
   skipped.push({date,kind:candidate as 'half'|'off'|'rest'});
  }
  if(chosen){occupied.add(chosen);assigned.add(chosen);emit('allocated',chosen,'public_holiday_on_rest');}
  else emit('review',null,coverageUnknown?'company_coverage_unknown':unknown?unknownReason:'search_exhausted');
 }
 return out;
}
