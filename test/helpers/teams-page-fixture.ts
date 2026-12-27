/** Fictional reads for the Teams page (AI Centre › Operations › Teams), which since 27 December 2026 also holds Loops and
 * Payroll cycle. Shaped as core/loops/views.ts loopsOverview and core/loops/payroll-cycle-views.ts payrollCycleOverview
 * return them; the real services are covered by test/teras-loops.test.ts and test/payroll-cycle-loops.test.ts. Used by the
 * page's DOM tests, which replace the reads. All names are invented. */
export const COMPANY_A='00000000-0000-4000-8000-0000000000c1',COMPANY_B='00000000-0000-4000-8000-0000000000c2';

export const loopRow=(id:string,over:Record<string,unknown>={})=>({id,level:'prepare',on:false,stopped:false,running:false,sponsor:null,lastRun:null,prepared:0,confirmed:0,changed:0,
 correctionRate:null,proposesValue:id==='loop_missed_clock_outs',openNow:0,waitingNow:0,pausedCompanies:0,...over});
const RAN={at:new Date('2026-11-03T15:04:00Z'),status:'ran',capped:false};
/** Every loop, in the order the service gives them: one that is on and ran, one on that never ran, one whose sponsor lost
 * access, and three that are off. */
export const loopsFixture=(canSwitch=true,over:Record<string,Record<string,unknown>>={})=>({canSwitch,windowDays:30,rows:[
 loopRow('loop_probation_ending',{on:true,running:true,lastRun:RAN,openNow:1,...over.loop_probation_ending}),
 loopRow('loop_payroll_inputs',{on:true,running:true,...over.loop_payroll_inputs}),
 loopRow('loop_salary_payroll',{on:true,running:true,lastRun:RAN,openNow:2,waitingNow:1,...over.loop_salary_payroll}),
 loopRow('loop_missing_employee_data',{on:true,running:true,lastRun:{...RAN,status:'sponsor_lost'},pausedCompanies:1,...over.loop_missing_employee_data}),
 loopRow('loop_missed_clock_outs',over.loop_missed_clock_outs),
 loopRow('loop_document_expiry',over.loop_document_expiry),
]});

export const check=(key:string,status='open',open=0,waiting=0,warnings=0)=>({key,status,open,waiting,warnings,info:0});
export const payrollCompany=(over:Record<string,any>={})=>({companyId:COMPANY_A,companyName:'Fictional A Sdn Bhd',payDay:'2026-11-28',...over,
 preSalary:{state:'open',payPeriod:'2026-11',cutOff:'2026-11-20',from:'2026-11-01',daysToCutOff:6,lastCheckedAt:null,interval:'daily',
  checks:[check('timesheets','done'),check('claims','waiting',0,9),check('payChanges','warning',0,0,1),check('setup','open',2)],...over.preSalary},
 salary:{state:'before_cut_off',cutOff:'2026-11-20',runs:[],...over.salary}});
export const salaryRun=(over:Record<string,unknown>={})=>({caseId:'k-1',batchId:'b-1',companyId:COMPANY_A,payPeriod:'2026-11',runType:'regular',runSeq:1,status:'processed',stale:false,employees:42,detectors:11,
 evaluated:true,exceptions:0,changed:0,flagged:0,thresholdBp:1500,causes:[],ruleVersion:'2026.1',rulesNewer:[],bank:'match',done:false,reopened:0,closedBy:null,checkedAt:RAN.at,...over});
const HISTORY=[{period:'2026-10',inputsReady:1,issuesCaught:9,closedOn:'2026-10-26',allClosed:true,correctionsAfter:0,runs:2},
 {period:'2026-09',inputsReady:0,issuesCaught:6,closedOn:null,allClosed:false,correctionsAfter:1,runs:2},
 {period:'2026-08',inputsReady:null,issuesCaught:null,closedOn:null,allClosed:false,correctionsAfter:0,runs:0}];
/** The month for the given companies; `allowed` is every company the viewer may choose. */
export const payrollOverview=(companies:readonly any[],over:Record<string,unknown>={})=>({period:'2026-11',today:'2026-11-14',filter:null,
 allowed:companies.map(company=>({companyId:company.companyId,companyName:company.companyName})),companies,loops:{preSalary:{on:true,stopped:false},salary:{on:true,stopped:false}},
 history:companies.length?HISTORY:[],people:[],audit:null,statutoryDue:'2026-12-15',...over});
/** The Audit loop's summary (core/payroll-audit/status.ts), one entry per company. */
export const auditSummary=(companies:readonly Record<string,any>[],on=true)=>({payPeriod:'2026-11',dueDate:'2026-12-15',level:'prepare',loop:{on,sponsorUserId:null,sponsorName:null},canCapture:true,
 companies:companies.map(company=>({paused:false,runs:[],payslips:{total:0,released:0,opened:0},statutory:[],bank:{files:0,byBank:[]},corrections:{count:0,withoutRootCause:0},
  findings:{open:0,disposed:0},repeatIssues:[],captures:{count:0,lastAt:null,head:null},settings:{},done:false,...company})),
 totals:{payslips:0,released:0,opened:0,formsPrepared:0,formsFiled:0,forms:0,bankFiles:0,corrections:0,correctionsWithoutRootCause:0,
  openFindings:companies.reduce((total,company)=>total+(company.findings?.open??0),0),repeatIssues:0,captures:0,companiesDone:companies.filter(company=>company.done).length}});
