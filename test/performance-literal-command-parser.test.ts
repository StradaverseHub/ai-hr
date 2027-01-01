import {describe,expect,it} from 'vitest';
import {ownClosed} from '../packs/performance/onehr/own-closed';
import {literalCareerProposal,literalSettingProposal,literalReviewProposal,literalEvidenceProposal} from '../packs/performance/onehr/literal-command-parser';
import {adjudicateSettingCommands,type SettingCommandFacts} from '../packs/performance/onehr/setting-command-model';
import {adjudicateCareerCommands,type CareerCommandFacts} from '../packs/performance/onehr/career-command-model';
import {adjudicateReviewCommands,type ReviewCommandFacts} from '../packs/performance/onehr/review-command-model';
import {adjudicateEvidenceCommands,type EvidenceCommandFacts} from '../packs/performance/onehr/evidence-command-model';
import {keepsReflection,signOffCommand} from '../packs/performance/onehr/signoff-command-model';
import {kpiSchema,careerSchema} from '../packs/performance/onehr/model';
const id='00000000-0000-4000-8000-000000000001';
const kpi=()=>kpiSchema.parse({id,title:'Delivery 🧑🏽‍💻 100',description:'',weightBp:10000,unit:'units',scoring:{mechanism:'A',method:'more',rates:[0,50,100,150,200]},moderatorEmploymentId:null,setting:'draft',settingRemark:'',actual:null,note:'',approvedActual:null,moderationRemark:'',locked:false});
const setting=(text:string):SettingCommandFacts=>({text,kpis:[kpi()],library:[],moderatorEmploymentId:null});
const career=(text:string):CareerCommandFacts=>({text,career:careerSchema.parse({aspiration:'',mobility:null,mobilityNote:'',targetProfileId:null}),careerRevision:null,planRevision:null,goals:[],roles:[],canEditCareer:true,canEditGoals:true});
const review=(text:string):ReviewCommandFacts=>({text,draft:{kind:'results',lines:[{id,actual:null,note:''}],remark:''},targets:[{id,label:kpi().title}]});
describe('explicit local Performance command grammar and original adjudicators',()=>{
 it('retains original Unicode spans and the actual numeric value after a title containing the same number',()=>{
  const facts=review('Record Delivery 🧑🏽‍💻 100 at 100'),proposal=literalReviewProposal(facts)!;expect(proposal).toBeTruthy();const checked=adjudicateReviewCommands(JSON.stringify(proposal),facts);expect(checked).toMatchObject({ok:true,changed:true,draft:{kind:'results',lines:[{id,actual:100}]}});const actual=proposal.commands[0].actual as {start:number;end:number};expect(actual.start).toBe(facts.text.lastIndexOf('100'));expect(facts.text.slice(actual.start,actual.end)).toBe('100');
 });
 it.each(['Set','Tetapkan','设置','Đặt','அமை','ตั้งค่า'])('accepts explicit %s command prefix against one actual assigned target',verb=>{
  const facts=setting(`${verb} Delivery 🧑🏽‍💻 100 weight to 35`),proposal=literalSettingProposal(facts)!;expect(adjudicateSettingCommands(JSON.stringify(proposal),facts)).toMatchObject({ok:true,kpis:[{weightBp:3500}]});
 });
 it('restores compound explicit career fields and goal actions atomically from the human message',()=>{
  const facts=career('Aspiration: Lead operations. Goal: Facilitation. On the job: Run a workshop.'),proposal=literalCareerProposal(facts)!;expect(adjudicateCareerCommands(JSON.stringify(proposal),facts)).toMatchObject({ok:true,career:{aspirationNow:'Lead operations.'},goals:[{area:'Facilitation',onJob:'Run a workshop.',dueOn:''}]});
 });
 it('honors actual shared-plan edit capabilities before producing any career command',()=>{
  expect(literalCareerProposal({...career('Strengths: Patient facilitation.'),canEditCareer:false})).toBeNull();expect(literalCareerProposal({...career('Goal: Facilitation'),canEditGoals:false})).toBeNull();
 });
 it('retains explicit private feedback answers/comments without introducing submission or ratings',()=>{
  const text='Record Supports the team as yes. Collaboration comment: Clear follow-through.',facts:ReviewCommandFacts={text,draft:{kind:'feedback',answers:{},comments:{},remark:''},targets:[{id:'statement-1',label:'Supports the team'},{id:'principle:Collaboration',label:'Collaboration'}]},proposal=literalReviewProposal(facts)!;expect(adjudicateReviewCommands(JSON.stringify(proposal),facts)).toMatchObject({ok:true,draft:{kind:'feedback',answers:{'statement-1':'yes'},comments:{Collaboration:'Clear follow-through.'}}});
 });
 it('keeps actual explicit evidence/check-in permission and native validation',()=>{
  const facts:EvidenceCommandFacts={text:'Log evidence: I resolved the deployment issue with the team.',canLog:true,canCheckIn:false,kpis:[]};expect(adjudicateEvidenceCommands(JSON.stringify(literalEvidenceProposal(facts)),facts)).toMatchObject({ok:true,commands:[{action:'log_evidence',fields:{body:'I resolved the deployment issue with the team.'}}]});expect(literalEvidenceProposal({...facts,canLog:false})).toBeNull();
  const check:EvidenceCommandFacts={text:'Set Delivery 🧑🏽‍💻 100 to off track',canLog:false,canCheckIn:true,kpis:[{id,label:kpi().title,approved:true,note:'Preserve own note'}]};expect(adjudicateEvidenceCommands(JSON.stringify(literalEvidenceProposal(check)),check)).toMatchObject({ok:true,commands:[{action:'checkin',answer:'off_track',note:'Preserve own note'}]});expect(literalEvidenceProposal({...check,kpis:[{...check.kpis[0],approved:false}]})).toBeNull();
 });
 it.each(['Do not set Delivery 🧑🏽‍💻 100 weight to 35','Set Alice weight to 35','Set Delivery 🧑🏽‍💻 100 weight to 35 and approve','Record Delivery 🧑🏽‍💻 100 at 50+50','What if I record Delivery 🧑🏽‍💻 100 at 100?','Approve my career plan'])('does not infer effects, polarity, identity or arithmetic: %s',text=>{
  expect(literalSettingProposal(setting(text))).toBeNull();expect(literalReviewProposal(review(text))).toBeNull();expect(literalCareerProposal(career(text))).toBeNull();
 });
 it('refuses ambiguous exact labels rather than picking an assigned item',()=>{
  const facts=setting('Set Delivery 🧑🏽‍💻 100 weight to 35');facts.kpis.push({...kpi(),id:'00000000-0000-4000-8000-000000000002'});expect(literalSettingProposal(facts)).toBeNull();
 });
 it.each(['confirm & submit','Yes, submit it','go ahead and submit my kpi','save & submit','Review and submit','SUBMIT'])('reads "%s" as the sign-off of the part they are on',words=>{expect(signOffCommand(words,'results')).toBe(true);});
 it.each(['confirm & submit later','submit?',"don't submit",'confirm my rating is 5','submit my competency','how do I submit','I submitted it','submit a question','review and submit later',''])('never reads "%s" as the sign-off of the KPI part',words=>{expect(signOffCommand(words,'results')).toBe(false);});
 it.each(['Yes, confirm','yes, save and submit','ok submit','Looks good, submit it','Save it and submit'])('reads "%s" as a yes to the words just proposed',words=>expect(keepsReflection(words)).toBe(true));
 it.each(['submit','save & submit','confirm & submit','Save and share','yes but first tell me what the second competency is asking of me please'])('reads "%s" as no yes to them',words=>expect(keepsReflection(words)).toBe(false));
 it('takes the name of the colleague being rated, and nobody else\'s',()=>{expect(signOffCommand("submit Aminah's feedback",'feedback','Aminah Example')).toBe(true);expect(signOffCommand("submit Farid's feedback",'feedback','Aminah Example')).toBe(false);});
});
describe('the career and competency words a person types',()=>{
 it.each([['Open to relocating.','relocate'],['happy where I am','stay'],['role_in_unit','role_in_unit']])('reads mobility %s as the form choice',(said,value)=>{
  const facts=career(`Mobility: ${said}`);expect(adjudicateCareerCommands(JSON.stringify(literalCareerProposal(facts)),facts)).toMatchObject({ok:true,career:{mobility:value}});
 });
 it('refuses a mobility that is not one of the choices',()=>{
  const facts=career('Mobility: anywhere really');expect(adjudicateCareerCommands(JSON.stringify(literalCareerProposal(facts)),facts).ok).toBe(false);
 });
 it('reads a competency answer and the overall remark, and nothing from loose words',()=>{
  const facts=(text:string):ReviewCommandFacts=>({text,draft:{kind:'competency_self',sections:{},answers:{},remarks:{},remark:''} as ReviewCommandFacts['draft'],targets:[{id,label:'Leads the huddle'}]});
  expect(literalReviewProposal(facts('Record Leads the huddle as developing'))).toMatchObject({commands:[{action:'competency_answer',id}]});
  expect(literalReviewProposal(facts('Remark: A steady year.'))).toMatchObject({commands:[{action:'overall_remark'}]});
  expect(literalReviewProposal(facts('I think I did fine'))).toBeNull();
 });
});
describe("the chat box closes with the person's own part",()=>{
 const view=(over:object={},kind='year_end')=>({self:true,competencyStatus:'pending',resultsSubmitted:false,finalized:false,kpis:[],policy:{kind,opensByDate:false,windows:{tc_self:{opensAt:null,closesAt:'2020-01-31T15:59:00.000Z'},idp_self:{opensAt:null,closesAt:'2020-01-31T15:59:00.000Z'}}},...over}) as unknown as Parameters<typeof ownClosed>[0];
 it.each(['competency','career'] as const)('refuses %s once its date has passed',stage=>{
  expect(ownClosed(view(),stage)).toContain('You can still look through it.');
 });
 it('leaves open what was added after submitting, another person, and a mid-year career talk',()=>{
  expect(ownClosed(view({competencyStatus:'submitted'}),'competency')).toBeNull();expect(ownClosed(view({self:false}),'career')).toBeNull();expect(ownClosed(view({},'quarterly'),'career')).toBeNull();
 });
});
