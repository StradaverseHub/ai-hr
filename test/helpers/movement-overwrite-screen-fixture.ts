/** Board af21d85f — one check of an "Overwrite All Existing Movement Records" file as the server returns it: an employee
 * that is ready, one whose present salary would change, and the employees left out for each reason the screen explains.
 * Fictional employees, companies and amounts. Shared by the DOM and the browser test. */
import type {MovementEmploymentToday,MovementImportEmployee,MovementImportPreview,MovementImportResult,MovementImportRow,MovementPreviousRecordView,MovementReplaceSummary} from '../../lib/movement-import-contract';

const row=(n:number,employeeCode:string,eventType:string,effectiveDate:string,more:Partial<MovementImportRow>={}):MovementImportRow=>({
 row:n,employeeCode,eventType,effectiveDate,status:'valid',errors:[],source:{sheet:'Movements',row:n},sourceRows:[n],...more});
const refused=(n:number,employeeCode:string,eventType:string,effectiveDate:string,...errors:string[])=>row(n,employeeCode,eventType,effectiveDate,{status:'invalid',errors});
const today:MovementEmploymentToday={company:'Cendana Holdings Sdn Bhd',basicSalary:'5000.00',currency:'MYR',basicSalaryFrom:'2020-01-01',payMode:'monthly',rateAmount:null,status:'active',department:'Finance',position:'Executive',grade:'E2',superior:null,firstHired:'2020-01-01',confirmationDate:'2020-04-01',years:6};
const CLOSED=Array.from({length:11},(_,index)=>`2026-${String(index+1).padStart(2,'0')}`);
const previous:MovementPreviousRecordView[]=[
 {kind:'hired',effectiveDate:'2020-01-01',recordedBy:{source:'employeeImport'},fields:[],company:'Cendana Holdings Sdn Bhd',basicSalary:'5000.00',currency:'MYR'},
 {kind:'confirmation',effectiveDate:'2020-04-01',recordedBy:{source:'probation'},fields:['confirmationDate']},
 {kind:'informationCorrected',correction:true,effectiveDate:'2023-05-02',recordedBy:{source:'person',name:'Fictional Farid Osman'},fields:['departmentId']},
];
const replace=(more:Partial<MovementReplaceSummary>={}):MovementReplaceSummary=>({removed:1,withdrawn:1,hire:{changed:true,before:{},after:{}},closedPayrollPeriods:CLOSED,previous,
 today:{before:today,after:{...today,firstHired:'2018-01-01',confirmationDate:'2018-06-01',years:8}},...more});
const employee=(employeeCode:string,name:string|null,rows:MovementImportRow[],summary:MovementReplaceSummary|undefined,more:Partial<MovementImportEmployee>={}):MovementImportEmployee=>({
 employeeCode,name,rows,employmentId:name?`employment-${employeeCode}`:null,fingerprint:rows.every(r=>r.status==='valid')?`print-${employeeCode}`:null,key:`company-a|${employeeCode}`,companyId:name?'company-a':null,companyName:name?'Cendana Holdings Sdn Bhd':null,...(summary?{replace:summary}:{}),...more});
const complete=(first:number,code:string,transfer:string)=>[
 row(first,code,'hired','2018-01-01',{companyOnDate:'Cendana Foods Sdn Bhd',before:{hiredOn:'2020-01-01',companyId:'HOLD'},proposed:{hiredOn:'2018-01-01',companyId:'FOODS'},payrollEffect:{from:'2018-01-01',basicSalary:'3500.00',currency:'MYR'}}),
 row(first+1,code,'confirmation','2018-06-01',{companyOnDate:'Cendana Foods Sdn Bhd',warnings:['movement_confirmation_early:2018-07-01'],before:{companyId:'FOODS',confirmationDate:null},proposed:{companyId:'FOODS',confirmationDate:'2018-06-01'}}),
 row(first+2,code,'entityTransfer','2020-01-01',{companyOnDate:'Cendana Holdings Sdn Bhd',before:{companyId:'FOODS',companyName:'Cendana Foods Sdn Bhd',basicSalary:'3500.00'},proposed:{companyId:'HOLD',companyName:'Cendana Holdings Sdn Bhd',basicSalary:transfer},payrollEffect:{from:'2026-12-01',basicSalary:transfer,currency:'MYR'}}),
];
const blocked=(value:MovementReplaceSummary['blocked']):MovementReplaceSummary=>({removed:0,withdrawn:0,hire:null,closedPayrollPeriods:[],blocked:value});
const leftOut=(n:number,code:string,name:string,value:NonNullable<MovementReplaceSummary['blocked']>)=>employee(code,name,[refused(n,code,'hired','2018-01-01',`movement_replace_blocked_${value.reason}${value.detail?':'+value.detail:''}`)],blocked(value));

export const overwritePreview:MovementImportPreview={inputHash:'bound',selection:Array.from({length:14},(_,index)=>index+5),fileErrors:[],valid:6,excluded:8,replaceHistory:true,employees:[
 employee('100233','Aisyah Kamal',complete(5,'100233','5000.00'),replace()),
 employee('100241','Daniel Lim',complete(8,'100241','4800.00'),replace({needsDecision:['basicSalary'],today:{before:{...today,basicSalary:'5400.00'},after:{...today,basicSalary:'4800.00',basicSalaryFrom:'2026-12-01',firstHired:'2018-01-01',confirmationDate:'2018-06-01',years:8}}})),
 leftOut(11,'100257','Fictional Person Three',{reason:'finalCompany',company:'Cendana Foods Sdn Bhd',currentCompany:'Cendana Holdings Sdn Bhd'}),
 leftOut(12,'100260','Fictional Person Four',{reason:'waitingDecision',source:'probation',kind:'confirmation'}),
 leftOut(13,'100261','Fictional Person Five',{reason:'waitingDecision',source:'offboarding',kind:'resignation',effectiveDate:'2027-01-31'}),
 leftOut(14,'100262','Fictional Person Six',{reason:'companies'}),
 employee('100263','Fictional Person Seven',[refused(15,'100263','entityTransfer','2020-01-01','movement_replace_hire_required')],blocked({reason:'refused',detail:'movement_replace_hire_required'})),
 employee('100264','Fictional Person Eight',[refused(16,'100264','hired','2018-01-01','employee_sequence_invalid'),refused(17,'100264','transfer','2017-06-01','movement_replace_before_hire:2018-01-01')],blocked({reason:'refused',detail:'movement_replace_before_hire:2018-01-01'})),
 employee('100999',null,[refused(18,'100999','hired','2018-01-01','employee_not_found_in_selected_company')],undefined),
]};
/** The same file for HR staff without access to these employees' pay: no figure anywhere in the answer. */
const PAY=['basicSalary','currency','basicSalaryFrom','payMode','rateAmount'];
const bare=<T extends object>(value:T):T=>Object.fromEntries(Object.entries(value).filter(([key])=>!PAY.includes(key))) as T;
export const overwritePreviewWithoutPay:MovementImportPreview={...overwritePreview,employees:overwritePreview.employees.slice(0,2).map(e=>({...e,
 rows:e.rows.map(r=>({...r,...(r.payrollEffect&&'from' in r.payrollEffect?{payrollEffect:{from:r.payrollEffect.from}}:{}),...(r.before?{before:bare(r.before)}:{}),...(r.proposed?{proposed:bare(r.proposed)}:{})})),
 replace:{...e.replace!,payHidden:true as const,previous:previous.map(bare),today:{before:bare(e.replace!.today!.before),after:bare(e.replace!.today!.after)}}}))};
/** The save of the first employee only: the second was not chosen. */
export const overwriteResult:MovementImportResult={attemptId:'attempt-1',batchId:'attempt-1',imported:3,failed:0,excluded:11,byEventType:[],
 employees:overwritePreview.employees.map((e,index)=>({...e,rows:e.rows.map(r=>({...r,errors:index?[]:r.errors,status:index?'excluded' as const:'imported' as const}))}))};
