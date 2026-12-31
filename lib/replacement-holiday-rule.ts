/** 274894d1 — the rule of the page "Replacement public holidays", as the browser and the server both name it. */
export type ReplacementRestMode='scheduled_rest'|'last_weekly_rest';
export const REPLACEMENT_REST_MODES:readonly ReplacementRestMode[]=['scheduled_rest','last_weekly_rest'];
/** What HR is about to save, for every company (companyId null) or for one:
 *  on      a rule from a date;
 *  follow  the company gives its own rule up and follows the rule for all companies again;
 *  off     nothing new is assigned from a date; what is assigned stays. */
export type ReplacementRuleAction='on'|'follow'|'off';
export type ReplacementRuleChoice={companyId:string|null;action:ReplacementRuleAction;effectiveFrom:string};

/** What a choice does in one calendar year (the year of the public holiday). `given`, `moved` and `takenBack` compare with what is stored. */
export type ReplacementEffectYear={
 /** Employees with at least one replacement public holiday, and how many days that is. */
 employees:number;days:number;
 given:number;moved:number;takenBack:number;
 /** Cases HR decides: recorded attendance, processed payroll, an unclear schedule. */
 review:number;
 /** New days on which the employee already has approved or requested leave. */
 leave:number;
};
export const EMPTY_EFFECT_YEAR:ReplacementEffectYear={employees:0,days:0,given:0,moved:0,takenBack:0,review:0,leave:0};
export type ReplacementEffectYears=Record<string,ReplacementEffectYear>;
export type ReplacementEffectResult={
 choice:ReplacementRuleChoice;
 /** The saved rules it was worked out against. A rule saved since makes it out of date. */
 rules:string;
 /** Employees looked at. */
 employees:number;
 /** One answer for each way to choose the rest days; for `follow`, the one the rule for all companies has. */
 modes:Partial<Record<ReplacementRestMode|'follow',ReplacementEffectYears>>;
 finishedAt:string;
};
/** How long an effect may be used to save the rule: rosters and holidays change every day. */
export const REPLACEMENT_EFFECT_HOURS=24;
export function addEffectYears(into:ReplacementEffectYears,add:ReplacementEffectYears):ReplacementEffectYears{
 for(const [year,own] of Object.entries(add)){
  const sum=into[year]??={...EMPTY_EFFECT_YEAR};
  for(const field of Object.keys(sum) as (keyof ReplacementEffectYear)[])sum[field]+=own[field];
 }
 return into;
}
/** The year a card names: next year when its calendar already has public holidays, otherwise this one. */
export function effectHeadlineYear(modes:ReplacementEffectResult['modes'],today:string):string{
 const next=String(Number(today.slice(0,4))+1);
 return Object.values(modes).some(years=>(years?.[next]?.days??0)>0)?next:today.slice(0,4);
}
export const sameRuleChoice=(a:ReplacementRuleChoice,b:ReplacementRuleChoice)=>a.companyId===b.companyId&&a.action===b.action&&a.effectiveFrom===b.effectiveFrom;
/** What the rule panel's one action answers. `days`: how many assigned days stay when the rule is switched off. */
export type ReplacementRuleReply={ok:true;days?:number}|{ok:false;message:string};
/** What it is asked for: work the effect out, count the days that stay, or save. */
export type ReplacementRuleIntent='effect'|'stay'|'save';
/** What HR's own decision on one case answers. `link`: the page where the next step is taken. */
export type ReplacementAdjustReply={ok:true}|{ok:false;message:string;link?:{href:string;label:string}};
/** adjust: another day; waive: none is required; release: the rule decides again. */
export type ReplacementAdjustIntent='adjust'|'waive'|'release';
