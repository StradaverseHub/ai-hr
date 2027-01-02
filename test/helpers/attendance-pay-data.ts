/** 77cc26d7 — fictional results of Attendance Payroll Results, as the reader hands them over, with every state the screens can show. For
 * the pure, jsdom and browser tests; no server import. Figures are written out by hand. */
import type {AttendanceCloseState} from '../../lib/attendance-close';
import type {AttendancePayLine,AttendancePayResult} from '../../lib/attendance-pay-results';

export const COMPANY_A='11111111-1111-4111-8111-111111111111',COMPANY_B='22222222-2222-4222-8222-222222222222';
const MAY={start:'2026-05-01',end:'2026-05-31'};
const line=(over:Partial<AttendancePayLine>&Pick<AttendancePayLine,'key'|'category'|'date'|'source'>):AttendancePayLine=>({periodFrom:over.date??'2026-05-01',periodTo:over.date??'2026-05-31',payItem:null,payItemState:'known',effect:'earning',
 inputType:'quantity',quantity:null,unit:null,amount:{state:'priced_at_payroll'},posting:{state:'at_processing'},...over});
export const result=(over:Partial<AttendancePayResult>={}):AttendancePayResult=>({employmentId:'e1',companyId:COMPANY_A,payMonth:'2026-05',periods:{overtime:MAY,attendance:MAY,leave:null},covered:{from:MAY.start,to:MAY.end},amountsVisible:true,lines:[],overtimeDays:[],recordedDays:[],refusals:[],notes:[],...over});

const OVERTIME={id:'i-ot',code:'OT1.5',name:'Normal Overtime'},LATE={id:'i-late',code:'LATE',name:'Late In and Early Out Deduction'},ABSENT={id:'i-abs',code:'ABS',name:'Absent Deduction'};
/** Two hours and a half of pattern overtime, one date sent and one not; 10 late and 15 early; one absent day; a daily and a monthly allowance; shift premium. */
export const FULL=result({
 lines:[
  line({key:'ot1',category:'overtime',date:'2026-05-04',payItem:OVERTIME,quantity:'2',unit:'hours',posting:{state:'sent',payMonth:'2026-05',final:false},source:{kind:'overtime_pattern',sourceId:'s1',calculationId:'c1',approval:'approved',approvedOn:'2026-05-03',pattern:'Weekday overtime'}}),
  line({key:'late',category:'late_early',date:'2026-05-04',payItem:LATE,effect:'deduction',quantity:'25',unit:'minutes',source:{kind:'late_early',revisionId:'r1',method:'late_in_early_out',lateIn:10,earlyOut:15,leaveMinutes:0,leaveSession:null,overtimeOffset:0,exempted:false}}),
  line({key:'al1',category:'allowance',date:'2026-05-04',payItem:{id:'i-al',code:'MEAL',name:'Meal Allowance'},inputType:'amount',amount:{state:'shown',amount:'12.50'},posting:{state:'sent',payMonth:'2026-05',final:true},source:{kind:'allowance',resultId:'a1',code:'MEAL',name:'Meal Allowance',days:['2026-05-04']}}),
  line({key:'pr',category:'shift_premium',date:'2026-05-04',payItem:{id:'i-pr',code:'SHIFT_DIFFERENTIAL',name:'Shift differential'},inputType:'amount',amount:{state:'shown',amount:'9.90'},unrounded:9.895833,posting:{state:'not_sent'},source:{kind:'shift_premium',shift:'NIGHT',minutes:475}}),
  line({key:'ot2',category:'overtime',date:'2026-05-05',payItem:OVERTIME,quantity:'0.5',unit:'hours',posting:{state:'not_sent'},source:{kind:'overtime_pattern',sourceId:'s2',calculationId:'c2',approval:'notRequired',approvedOn:null,pattern:'Weekday overtime'}}),
  line({key:'pr2',category:'shift_premium',date:'2026-05-05',payItem:{id:'i-pr',code:'SHIFT_DIFFERENTIAL',name:'Shift differential'},inputType:'amount',amount:{state:'shown',amount:'9.90'},unrounded:9.895833,posting:{state:'not_sent'},source:{kind:'shift_premium',shift:'NIGHT',minutes:475}}),
  line({key:'abs',category:'absent',date:'2026-05-06',payItem:ABSENT,effect:'deduction',quantity:'1',unit:'days',source:{kind:'absent',revisionId:'r1'}}),
  line({key:'al2',category:'allowance',date:null,payItem:{id:'i-at',code:'ATTEND',name:'Attendance Allowance'},inputType:'amount',amount:{state:'shown',amount:'100.00'},posting:{state:'not_sent'},source:{kind:'allowance',resultId:'a2',code:'ATTEND',name:'Attendance Allowance',days:['2026-05-04','2026-05-05']}}),
 ],
 overtimeDays:[{date:'2026-05-04',kind:'pattern',minutes:{numerator:'120',denominator:'1'},state:'counted',posting:{state:'sent',payMonth:'2026-05',final:false}},{date:'2026-05-05',kind:'pattern',minutes:{numerator:'30',denominator:'1'},state:'counted',posting:{state:'not_sent'}},
  {date:'2026-05-07',kind:'pattern',minutes:{numerator:'90',denominator:'1'},state:'waiting',posting:{state:'not_sent'}}],
 recordedDays:[{date:'2026-05-04',lateIn:10,earlyOut:15,absent:false},{date:'2026-05-06',lateIn:0,earlyOut:0,absent:true}],
});
/** Nothing that can be worked out: unclear leave and refused overtime, with what attendance recorded. */
export const REFUSED=result({employmentId:'e2',recordedDays:[{date:'2026-05-11',lateIn:45,earlyOut:0,absent:false}],overtimeDays:[{date:'2026-05-12',kind:'pattern',minutes:null,state:'refused',posting:{state:'not_sent'}}],
 refusals:[{reason:'leaveUnknown',date:'2026-05-11'},{reason:'overtimeRefused',date:'2026-05-12'}],notes:[{kind:'allowanceNotCalculated'},{kind:'leaverAfterPeriod',date:'2026-05-16'}]});
/** Recorded and not deducted: 20 minutes late, an absence nobody deducts, one that the payroll of April deducted already, 25 minutes early,
 * and a date with both 10 minutes late and 30 minutes early. */
export const UNDEDUCTED=result({employmentId:'e4',recordedDays:[{date:'2026-05-11',lateIn:20,earlyOut:0,absent:false},{date:'2026-05-12',lateIn:0,earlyOut:0,absent:true},{date:'2026-05-13',lateIn:0,earlyOut:0,absent:true},
  {date:'2026-05-14',lateIn:0,earlyOut:25,absent:false},{date:'2026-05-15',lateIn:10,earlyOut:30,absent:false}],
 notes:[{kind:'chargedEarlier',date:'2026-05-13',payMonth:'2026-04'}]});
/** Older overtime, two cut-off periods, and no payroll rights for the company. */
export const HIDDEN=result({employmentId:'e3',companyId:COMPANY_B,amountsVisible:false,periods:{overtime:{start:'2026-04-16',end:'2026-05-15'},attendance:{start:'2026-04-21',end:'2026-05-20'},leave:null},covered:{from:'2026-04-16',to:'2026-05-20'},
 lines:[line({key:'old',category:'overtime',date:'2026-05-08',payItemState:'payroll',quantity:'150',unit:'minutes',source:{kind:'overtime_older',attendanceId:'t1',approvedOn:null}}),
  line({key:'alh',category:'allowance',date:'2026-05-08',payItemState:'hidden',inputType:'amount',amount:{state:'hidden'},posting:{state:'not_sent'},source:{kind:'allowance',resultId:'a3',code:'MEAL',name:'Meal Allowance',days:['2026-05-08']}})],
 overtimeDays:[{date:'2026-05-08',kind:'older',minutes:{numerator:'150',denominator:'1'},state:'counted',posting:{state:'at_processing'}}],refusals:[{reason:'payHidden',date:null}]});
/** What the services say about closing; May 2026 is over and nothing is closed unless the test says so. */
export const closeState=(over:Partial<AttendanceCloseState>={}):AttendanceCloseState=>({employmentId:'e1',status:'open',days:31,closed:0,unlocked:0,closing:0,waiting:0,overtimeRequests:0,otherRequests:0,offline:0,missingClock:0,leaveChanged:0,closedOn:null,until:MAY.end,...over});
export const ROWS=[
 {employmentId:'e1',name:'Nurul Aina binti Contoh',employeeCode:'FIC-0001',department:'Warehouse',href:'/attendance/payroll-results/e1',results:[{company:'Contoh Retail Sdn Bhd',result:FULL,state:closeState({employmentId:'e1',status:'pending',waiting:1,overtimeRequests:1})}]},
 {employmentId:'e2',name:'Muhammad Hafizuddin bin Abdul Rahman Contoh',employeeCode:'FIC-0002',department:'Customer Service and Returns',href:'/attendance/payroll-results/e2',results:[{company:'Contoh Retail Sdn Bhd',result:REFUSED,state:closeState({employmentId:'e2',status:'unlocked',closed:29,unlocked:2,waiting:2,otherRequests:1,offline:1,missingClock:1,leaveChanged:1,closedOn:'2026-06-01'})}]},
 {employmentId:'e3',name:'Letchumanan a/l Subramaniam Contoh',employeeCode:null,department:null,href:'/attendance/payroll-results/e3',results:[{company:'Contoh Foods Manufacturing Sdn Bhd',result:HIDDEN,state:closeState({employmentId:'e3',status:'closed',days:30,closed:30,closedOn:'2026-06-01',until:'2026-05-15'})}]},
];
export const FACTS=new Map([['2026-05-04',{dayType:'Working day',shift:'N1',clock:{in:'22:10',out:'05:45',start:'22:00',end:'06:00'}}],['2026-05-05',{dayType:'Working day',shift:'N1',clock:{in:'22:00',out:null,start:'22:00',end:'06:00'}}]]);
