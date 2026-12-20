/** Board efe64e48 — v42's Rules view (RULES): the rules the engine applies this cycle, grouped by category, each with what
 * it does, its limit or control (hard: blocks submission · soft: travels as a warning or exception · note · rule) and its
 * reference. Pure and client-safe. Words are in the `rewardDeskRules` messages (rows.<key>.title / what / limit), with
 * the cycle's own values filled in (rewardRulesValues). */
import type {RewardLimitValues} from '@/packs/rewards/limit-controls-model';

export type RewardRuleControl='hard'|'soft'|'note'|'rule';
export type RewardRuleRow={key:string;ref:string;control:RewardRuleControl};
export type RewardRuleCategory={key:string;rows:readonly RewardRuleRow[]};
const r=(key:string,ref:string,control:RewardRuleControl):RewardRuleRow=>({key,ref,control});
/** v42's seven categories and 34 rules, in v42's order, with boards 8144aa3b + 5932fc04's two eligibility rows (36): IR / ER
 * cases (ELIG-02) are applied automatically, PIP cases (ELIG-06) block the company form from opening until decided, and
 * Bonus eligibility (ELIG-07; ELIG-05 stays the off-cycle Year-end review row). */
export const REWARD_RULE_CATEGORIES:readonly RewardRuleCategory[]=[
 {key:'pools',rows:[r('merit','POOL-01','hard'),r('promotion','PRO-01','soft'),r('adhoc','PRO-02','soft'),r('successor','PRO-03','hard'),r('special','POOL-04b','hard'),
  r('separate','POOL-03','hard'),r('sharing','POOL-11','rule'),r('jgh','POOL-10','hard'),r('ecReports','POOL-09','rule')]},
 {key:'limits',rows:[r('without','§5','soft'),r('with','§5','soft'),r('range','§5','note')]},
 {key:'bonus',rows:[r('budget','BUD-01','hard'),r('lump','BUD-05','soft'),r('perPerson','BUD-02','soft'),r('structure','MTX-04','rule'),r('senior','DATA-02','rule')]},
 {key:'eligibility',rows:[r('cases','ELIG-02','rule'),r('notEligible','ELIG-03','rule'),r('pipCases','ELIG-06','hard'),r('bonusEligibility','ELIG-07','rule')]},
 {key:'offcycle',rows:[r('ocBudget','OC-01','hard'),r('ocException','OC-07','soft'),r('ocLimits','OC-04','soft'),r('ocAdhoc','OC-06','rule'),r('ocMidyear','OC-05','rule'),
  r('ocJds','OC-03','hard'),r('ocRoute','OC-02','rule'),r('ocYearEnd','ELIG-05','rule')]},
 {key:'configuration',rows:[r('exempt','CFG-01','rule')]},
 {key:'data',rows:[r('dataCentre','DATA-01','rule'),r('ratings','DATA-03','rule'),r('salaryStructure','PAY-01','rule'),r('own','ACC-01','hard'),r('buReports','ACC-03','rule'),
  r('override','ACC-04','rule'),r('access','ACC-02','rule')]},
];
/** The Executive Chairman's off-cycle threshold grade, as the route enforces it today (packs/rewards/offcycle.ts
 * offcycleRoute). Organisation & route (board ae15b9d4) becomes its owner. */
export const REWARD_OFFCYCLE_EC_GRADE=22;

/** The values the rule texts name: the cycle's limits (percent and CR as display numbers), its year and its eligibility
 * dates as display text. */
export function rewardRulesValues(values:RewardLimitValues,year:number,dates:{joinedBefore:string;confirmedBy:string;blockedFrom:string;blockedTo:string},number:(n:number,digits?:number)=>string){
 const pct=(key:keyof RewardLimitValues)=>number((values[key].value??0)/100);
 const total=(plan:'standard'|'h')=>number(((values[`pool.${plan}.merit`].value??0)+(values[`pool.${plan}.promotion`].value??0)+(values[`pool.${plan}.special`].value??0))/100);
 return{
  merit:pct('pool.standard.merit'),promotion:pct('pool.standard.promotion'),special:pct('pool.standard.special'),pool:total('standard'),
  hMerit:pct('pool.h.merit'),hPromotion:pct('pool.h.promotion'),hSpecial:pct('pool.h.special'),
  increment:pct('promotion.increment'),maxGrades:String(values['promotion.maxGrades'].value??3),successor:String(values['promotion.successorFrom'].value??16),
  crFloor:number((values['catchUp.crFloor'].value??9000)/10000,2),without:pct('increase.withoutPromotion'),with:pct('increase.withPromotion'),
  cap:pct('bonus.poolCap'),floor:pct('bonus.underUse'),months:number(2,1),
  year:String(year),nextYear:String(year+1),firstYear:String(year-2),ecGrade:String(REWARD_OFFCYCLE_EC_GRADE),...dates,
 };
}
