/** Board 606b13aa: the pure Off-Cycle rules (packs/rewards/offcycle.ts additions and offcycle-desk-model.ts). */
import {describe,expect,it} from 'vitest';
import {calculateOffcycle,offcycleCostRestOfYear,offcycleEntryEffectiveFrom,offcycleRoute,offcycleUnitYearEndExclusion,OFFCYCLE_EC_GRADE} from '../packs/rewards/offcycle';
import {offcycleDeskStatus,offcycleDueDays,offcycleEffectiveMonths,offcycleRouteStrip,offcycleSection,offcycleSla,offcycleWaitsOn} from '../packs/rewards/offcycle-desk-model';
import {defaultPolicy,emptyFacts,emptyRecommendation,recommendationSchema,type RewardEntry} from '../packs/rewards/model';

const entry=(grade:string,promotionGrade:string|null=null,extra:Partial<RewardEntry['recommendation']>={}):RewardEntry=>({id:`e-${grade}`,source:{employmentId:`m-${grade}`,personId:'p',compensationId:'c',gradeId:'g',name:'Fictional',employeeCode:'F1',grade,
 basicCents:500000,currency:'MYR',payMode:'monthly',hiredOn:'2020-01-01',confirmedOn:'2020-04-01',notice:false,lastPayChange:null,confirmationPayChange:false,performanceReviewId:null,performanceRating:null},
 facts:{...emptyFacts(),reviewed:true},recommendation:{...emptyRecommendation(),promotionGrade,promotionBp:promotionGrade?1000:null,meritBp:promotionGrade?null:300,reason:'Fictional business case covering the change of job scope',...extra}});
const details={exceptionReason:'',bgOrigin:false};

describe('606b13aa off-cycle rules',()=>{
 it('routes JG 22 by current or new grade to the Executive Chairman, and keeps the threshold pinned at submission',()=>{
  expect(OFFCYCLE_EC_GRADE).toBe(22);
  expect(offcycleRoute('adhoc',details,[entry('22')])).toEqual(['bu','bg','gr','ctro','ec']);
  expect(offcycleRoute('adhoc',details,[entry('21','22')])).toEqual(['bu','bg','gr','ctro','ec']);
  expect(offcycleRoute('adhoc',details,[entry('21')])).toEqual(['bu','bg','gr','ctro']);
  // A request submitted under a threshold of 23 keeps its route when the setting changes.
  expect(offcycleRoute('adhoc',{...details,ecFromGrade:23},[entry('22')])).toEqual(['bu','bg','gr','ctro']);
  expect(offcycleRoute('adhoc',{exceptionReason:'Fictional reason that is long enough to count',bgOrigin:false},[entry('12')])).toEqual(['bg','gr','ctro','ec']);
  expect(offcycleRoute('midyear',details,[entry('22')])).toEqual(['bu','bg','gr']);
 });
 it('accepts the single role change summary for a promotion and still accepts the two legacy summaries',()=>{
  const balance={frozenCents:1_000_000,committedCents:0,availableCents:1_000_000};
  const summary={fromTitle:'Fictional executive',toTitle:'Fictional lead',whatChanges:'Leads the team of eleven instead of working in it.',newInRole:''};
  const ok=calculateOffcycle([entry('12','13',{roleChange:summary})],defaultPolicy(2026),'adhoc',details,balance);
  expect(ok.flags.filter(f=>f.code==='OC-07')).toEqual([]);
  const thin=calculateOffcycle([entry('12','13',{roleChange:{...summary,whatChanges:'Leads'}})],defaultPolicy(2026),'adhoc',details,balance);
  expect(thin.flags.find(f=>f.code==='OC-07')?.severity).toBe('block');
  const legacy=calculateOffcycle([entry('12','13',{currentRoleSummary:'Fictional executive working in the outbound team daily',proposedRoleSummary:'Fictional lead running the outbound team of eleven staff'})],defaultPolicy(2026),'adhoc',details,balance);
  expect(legacy.flags.filter(f=>f.code==='OC-07')).toEqual([]);
  expect(recommendationSchema.safeParse({...emptyRecommendation(),reasonCategory:'retention',effectiveFrom:'2027-03-01',roleChange:summary}).success).toBe(true);
  expect(recommendationSchema.safeParse({...emptyRecommendation(),reasonCategory:'bonus'}).success).toBe(false);
 });
 it('keeps each recommendation’s own effective date, year-end exclusion and cost for the rest of the year',()=>{
  const policy={effectiveFrom:'2027-02-01'};
  expect(offcycleEntryEffectiveFrom(policy,{})).toBe('2027-02-01');
  expect(offcycleEntryEffectiveFrom(policy,{effectiveFrom:'2027-05-01'})).toBe('2027-05-01');
  expect(offcycleUnitYearEndExclusion(policy,[{recommendation:{effectiveFrom:'2027-04-01'}},{recommendation:{effectiveFrom:'2027-10-01'}}])).toBe(2027);
  expect(offcycleUnitYearEndExclusion(policy,[{recommendation:{effectiveFrom:'2027-04-01'}}])).toBeNull();
  expect(offcycleUnitYearEndExclusion({effectiveFrom:'2027-11-01'},[{recommendation:{}}])).toBe(2027);
  expect(offcycleCostRestOfYear(34400,'2027-04-01')).toEqual({months:9,cents:309600});
  expect(offcycleCostRestOfYear(10000,'2027-12-01')).toEqual({months:1,cents:10000});
 });
 it('maps stages, due days, waiting, sections and the route strip as v42',()=>{
  expect(offcycleDeskStatus('draft',true)).toBe('returned');
  expect(offcycleDeskStatus('withdrawn',false)).toBeNull();
  const sla=offcycleSla({bg:null,gr:4,ctro:null,ec:null,returned:null});
  expect([offcycleDueDays('bg',sla),offcycleDueDays('gr',sla),offcycleDueDays('returned',sla),offcycleDueDays('draft',sla)]).toEqual([5,4,5,null]);
  expect(offcycleWaitsOn({status:'bg',roles:['bg'],decide:true,raise:false,details})).toBe(true);
  expect(offcycleWaitsOn({status:'bg',roles:['bg'],decide:false,raise:false,details})).toBe(false);
  expect(offcycleWaitsOn({status:'returned',roles:['bu'],decide:false,raise:true,details})).toBe(true);
  expect(offcycleWaitsOn({status:'returned',roles:['bu'],decide:false,raise:true,details:{...details,bgOrigin:true}})).toBe(false);
  expect(offcycleWaitsOn({status:'draft',roles:['bu'],decide:true,raise:true,details})).toBe(false);
  expect([offcycleSection('bg',true),offcycleSection('gr',false),offcycleSection('approved',false)]).toEqual(['waiting','open','done']);
  expect(offcycleRouteStrip(['bu','bg','gr','ctro'],'bg').map(s=>s.state)).toEqual(['done','current','next','next']);
  expect(offcycleRouteStrip(['bu','bg','gr','ctro'],'draft').map(s=>s.state)).toEqual(['current','next','next','next']);
  expect(offcycleRouteStrip(['bu','bg','gr'],'approved').map(s=>s.state)).toEqual(['done','done','done']);
  expect(offcycleEffectiveMonths(2027,'2027-01-01')).toEqual(['02','03','04','05','06','07','08','09','10','11','12'].map(m=>`2027-${m}-01`));
 });
});
