/** 274894d1 — fictional data for the page "Replacement public holidays", as the server hands it over: the approved picture's four rows.
 *  For the jsdom and the browser tests; no server import. */
import type {ReplacementCaseDay,ReplacementCaseRow,ReplacementHistory} from '../../lib/replacement-holiday-list';

/** The day type of both dates, written out: the public holiday is a rest day once its replacement is given. */
const moved=(from:string,to:string):ReplacementCaseDay[]=>[{date:from,used:'rest_day'},{date:to,used:'replacement_holiday'}];
const stays=(date:string):ReplacementCaseDay[]=>[{date,used:'public_holiday'}];
export const COMPANIES=[{value:'11111111-1111-4111-8111-111111111111',label:'Contoh Retail Sdn Bhd'},{value:'22222222-2222-4222-8222-222222222222',label:'Contoh Foods Sdn Bhd'}];
export const caseRow=(over:Partial<ReplacementCaseRow>={}):ReplacementCaseRow=>({id:'a0000000-0000-4000-8000-000000000001',employmentId:'e0000000-0000-4000-8000-000000000001',name:'Ahmad Zulkifli',code:'A0001',
 sourceDate:'2026-11-08',sourceName:'Deepavali',movedTo:null,replacementDate:'2026-11-09',proposedDate:null,result:'assigned',reason:'public_holiday_on_rest',manual:false,manualReason:null,days:moved('2026-11-08','2026-11-09'),skipped:[],
 at:'2026-10-20T06:32:00.000Z',leave:[],...over});
export const ROWS:ReplacementCaseRow[]=[
 caseRow(),
 caseRow({id:'a0000000-0000-4000-8000-000000000002',employmentId:'e0000000-0000-4000-8000-000000000002',name:'Nurul Ain binti Hassan',code:'A0002',replacementDate:'2026-11-10',days:moved('2026-11-08','2026-11-10'),skipped:[{date:'2026-11-09',kind:'rest'}]}),
 caseRow({id:'a0000000-0000-4000-8000-000000000003',employmentId:'e0000000-0000-4000-8000-000000000003',name:'Siti Rahman',code:'A0003',replacementDate:null,proposedDate:'2026-11-09',result:'hr',reason:'recorded_attendance',days:stays('2026-11-08')}),
 caseRow({id:'a0000000-0000-4000-8000-000000000004',employmentId:'e0000000-0000-4000-8000-000000000004',name:'Lee Wei Ming',code:'A0004',sourceDate:'2027-03-10',sourceName:'Hari Raya Aidilfitri',replacementDate:null,proposedDate:null,result:'waiting',reason:'source_unconfirmed',days:stays('2027-03-10')}),
];
export const HISTORY:ReplacementHistory={id:ROWS[1].id,name:ROWS[1].name,code:ROWS[1].code,sourceDate:'2026-11-08',sourceName:'Deepavali',entries:[
 {id:'r3',at:'2026-10-22T02:05:00.000Z',by:'Fictional Officer',sourceDate:'2026-11-08',sourceName:'Deepavali',from:'2026-11-10',to:'2026-11-12',proposed:null,result:'assigned',reason:'manual_adjustment',manual:true,manualReason:'The shop is closed on 12 November.',days:moved('2026-11-08','2026-11-12'),skipped:[]},
 {id:'r2',at:'2026-10-21T02:05:00.000Z',by:null,sourceDate:'2026-11-08',sourceName:'Deepavali',from:'2026-11-09',to:'2026-11-10',proposed:null,result:'assigned',reason:'public_holiday_on_rest',manual:false,manualReason:null,days:moved('2026-11-08','2026-11-10'),skipped:[{date:'2026-11-09',kind:'rest'}]},
 {id:'r1',at:'2026-10-20T06:32:00.000Z',by:null,sourceDate:'2026-11-08',sourceName:'Deepavali',from:null,to:'2026-11-09',proposed:null,result:'assigned',reason:'public_holiday_on_rest',manual:false,manualReason:null,days:moved('2026-11-08','2026-11-09'),skipped:[]},
]};
