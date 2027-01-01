/** 274894d1 — fictional data for the page "Replacement public holidays", as the server hands it over: the approved picture's four rows and
 *  its rule panel. For the jsdom and the browser tests; no server import. */
import type {ReplacementEffectView,ReplacementRuleVersion,ReplacementRuleView} from '../../core/replacement-holiday-rule';
import type {ReplacementCaseRow,ReplacementHistory} from '../../lib/replacement-holiday-list';
import {EMPTY_EFFECT_YEAR,type ReplacementEffectYear,type ReplacementRuleChoice} from '../../lib/replacement-holiday-rule';

export const PAGE_TODAY='2026-12-31';
export const COMPANIES=[{value:'11111111-1111-4111-8111-111111111111',label:'Contoh Retail Sdn Bhd'},{value:'22222222-2222-4222-8222-222222222222',label:'Contoh Foods Sdn Bhd'}];
export const caseRow=(over:Partial<ReplacementCaseRow>={}):ReplacementCaseRow=>({id:'a0000000-0000-4000-8000-000000000001',employmentId:'e0000000-0000-4000-8000-000000000001',name:'Ahmad Zulkifli',code:'A0001',
 sourceDate:'2026-11-08',sourceName:'Deepavali',movedTo:null,replacementDate:'2026-11-09',proposedDate:null,result:'assigned',reason:'public_holiday_on_rest',manual:false,manualReason:null,ruleOff:false,skipped:[],
 at:'2026-10-20T06:32:00.000Z',leave:[],...over});
export const ROWS:ReplacementCaseRow[]=[
 caseRow(),
 caseRow({id:'a0000000-0000-4000-8000-000000000002',employmentId:'e0000000-0000-4000-8000-000000000002',name:'Nurul Ain binti Hassan',code:'A0002',replacementDate:'2026-11-10',skipped:[{date:'2026-11-09',kind:'rest'}]}),
 caseRow({id:'a0000000-0000-4000-8000-000000000003',employmentId:'e0000000-0000-4000-8000-000000000003',name:'Siti Rahman',code:'A0003',replacementDate:null,proposedDate:'2026-11-09',result:'hr',reason:'recorded_attendance'}),
 caseRow({id:'a0000000-0000-4000-8000-000000000004',employmentId:'e0000000-0000-4000-8000-000000000004',name:'Lee Wei Ming',code:'A0004',sourceDate:'2027-03-10',sourceName:'Hari Raya Aidilfitri',replacementDate:null,proposedDate:null,result:'waiting',reason:'source_unconfirmed'}),
];
export const HISTORY:ReplacementHistory={id:ROWS[1].id,name:ROWS[1].name,code:ROWS[1].code,sourceDate:'2026-11-08',sourceName:'Deepavali',entries:[
 {id:'r3',at:'2026-10-22T02:05:00.000Z',by:'Fictional Officer',sourceDate:'2026-11-08',sourceName:'Deepavali',from:'2026-11-10',to:'2026-11-12',proposed:null,result:'assigned',reason:'manual_adjustment',manual:true,manualReason:'The shop is closed on 12 November.',skipped:[]},
 {id:'r2',at:'2026-10-21T02:05:00.000Z',by:null,sourceDate:'2026-11-08',sourceName:'Deepavali',from:'2026-11-09',to:'2026-11-10',proposed:null,result:'assigned',reason:'public_holiday_on_rest',manual:false,manualReason:null,skipped:[{date:'2026-11-09',kind:'rest'}]},
 {id:'r1',at:'2026-10-20T06:32:00.000Z',by:null,sourceDate:'2026-11-08',sourceName:'Deepavali',from:null,to:'2026-11-09',proposed:null,result:'assigned',reason:'public_holiday_on_rest',manual:false,manualReason:null,skipped:[]},
]};
export const version=(over:Partial<ReplacementRuleVersion>={}):ReplacementRuleVersion=>({id:'v1',companyId:null,effectiveFrom:'2026-01-01',regime:'company_confirmed',confirmed:true,restMode:'scheduled_rest',followsOrganisation:false,note:null,createdAt:'2026-12-31T01:00:00.000Z',...over});
export const stateOf=(...versions:ReplacementRuleVersion[])=>({current:versions.find(row=>row.effectiveFrom<=PAGE_TODAY)??null,next:versions.filter(row=>row.effectiveFrom>PAGE_TODAY).at(-1)??null,versions});
export const effectYear=(over:Partial<ReplacementEffectYear>):ReplacementEffectYear=>({...EMPTY_EFFECT_YEAR,...over});
export const effectOf=(choice:ReplacementRuleChoice,over:Partial<ReplacementEffectView>={}):ReplacementEffectView=>({jobId:'j0000000-0000-4000-8000-000000000001',state:'completed',active:false,percent:100,stepsDone:2,stepsTotal:2,employees:100,error:null,choice,current:true,
 result:{choice,rules:'digest',employees:100,finishedAt:'2026-12-31T01:00:00.000Z',modes:choice.action==='follow'?{follow:{'2027':effectYear({employees:80,days:300,given:300})}}
  :{scheduled_rest:{'2026':effectYear({employees:90,days:210,given:205,review:5,leave:2}),'2027':effectYear({employees:100,days:500,given:500})},last_weekly_rest:{'2027':effectYear({employees:100,days:300,given:300})}}},...over});
export const ruleView=(over:Partial<ReplacementRuleView>={}):ReplacementRuleView=>({today:PAGE_TODAY,earliest:'2025-01-01',latest:'2028-12-31',mayEditAll:true,organisation:stateOf(),own:[],lastSaved:{},effect:null,
 progress:{employees:100,checked:0,failed:0,active:false,unsettled:0,attention:[]},...over});
