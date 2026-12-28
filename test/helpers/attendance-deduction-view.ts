/** Board 9f9e4adb — what packs/attendance/deduction-settings.ts answers for a Schedule Group, invented for the screen tests: a group
 * where nothing was saved, and the group of the approved picture; and the transactions of its employee. Nothing here reads a database. */
import type {AttendanceDeductionChoice,AttendanceDeductionSettings,AttendanceDeductionView} from '../../packs/attendance/service';
import type {AttendanceDeductionLine} from '../../lib/attendance-deduction';
import {buildTxnPanel,type TxnPanel,type TxnPanelInputRow} from '../../app/payroll/transactions/individual/existing-context';

const choice=(id:string,code:string,name:string,limited=false):AttendanceDeductionChoice=>({id,code,name,limited});
export const LATE=choice('item-late','LATE','Late and Early Out Deduction'),ABSENT=choice('item-absent','ABSD','Absent Deduction');
/** Nothing saved: what every Schedule Group answers when this version is installed. */
export const NO_DEDUCTION:AttendanceDeductionSettings={ruleId:'group',today:'2026-12-28',latest:null,history:[],minutesItems:[LATE,choice('item-shop','SHOPLATE','Shop Late Deduction',true)],absentItems:[ABSENT],
 minutesLeftOut:['LOAN · Staff Loan','UNIF · Uniform'],absentLeftOut:['LOAN · Staff Loan'],payable:true};
const revision=(row:Partial<AttendanceDeductionView>&Pick<AttendanceDeductionView,'id'|'effectiveFrom'|'savedOn'|'state'>):AttendanceDeductionView=>({minutes:null,method:null,absent:null,...row});
const running=revision({id:'r3',effectiveFrom:'2026-12-01',savedOn:'2026-11-30',state:'current',minutes:{...LATE,problem:null},method:'late_in_early_out',absent:{...ABSENT,problem:null}});
/** Late In + Early Out and Absent, in force since 1 December 2026, with two earlier saves. */
export const SAVED_DEDUCTION:AttendanceDeductionSettings={...NO_DEDUCTION,latest:running,history:[running,
 revision({id:'r2',effectiveFrom:'2026-12-01',savedOn:'2026-11-29',state:'replaced',minutes:{...LATE,problem:null},method:'late_in'}),revision({id:'r1',effectiveFrom:'2026-10-01',savedOn:'2026-09-30',state:'earlier',minutes:{...LATE,problem:null},method:'late_in'})]};

const day=(date:string,row:Partial<AttendanceDeductionLine['days'][number]>)=>({date,lateIn:0,earlyOut:0,leaveMinutes:0,leaveSession:null,overtimeOffset:0,exempted:false,counted:0,method:'late_in_early_out' as const,...row});
/** The line of the approved picture: 15 late and 20 early are 35 minutes; a morning of approved leave is not counted. */
export const LATE_LINE:AttendanceDeductionLine={kind:'late_early',days:[day('2026-12-02',{lateIn:15,counted:15}),day('2026-12-09',{earlyOut:20,counted:20}),day('2026-12-15',{lateIn:240,leaveMinutes:240,leaveSession:'AM'}),
 day('2026-12-17',{lateIn:30,overtimeOffset:30}),day('2026-12-22',{lateIn:10,exempted:true})]};
export const ABSENT_LINE:AttendanceDeductionLine={kind:'absent',days:[{...day('2026-12-10',{counted:1}),lateIn:null,earlyOut:null,method:null}]};

const txn=(row:Partial<TxnPanelInputRow>&Pick<TxnPanelInputRow,'id'|'componentCode'|'componentName'|'txnDate'|'amount'>):TxnPanelInputRow=>({employmentId:'e1',payPeriod:'2026-12',kind:'deduction',componentId:'item-'+row.id,quantity:null,unit:null,notes:null,source:null,
 runType:'regular',runSeq:1,batchStatus:'processed',batchCycleId:null,batchCycleName:null,intendedCycleId:null,intendedCycleName:null,createdOn:'2026-12-28',createdBy:'Fictional Payroll Officer',changedAt:'2026-12-28T01:00:00.000Z',
 payslipCalculatedAt:'2026-12-28T02:00:00.000Z',batchNeedsRecalcForEmployment:false,...row});
/** The transactions of the approved picture: two lines from attendance and one that HR entered. */
export function transactionPanel(attendance=true):TxnPanel{
 const lines:Record<string,AttendanceDeductionLine>={late:LATE_LINE,absent:ABSENT_LINE};
 const panel=buildTxnPanel([...(attendance?[txn({id:'late',componentCode:'LATE',componentName:'Late and Early Out Deduction',txnDate:'2026-12-09',amount:'12.50',quantity:'35.00',unit:'minutes',source:'attendance'}),
  txn({id:'absent',componentCode:'ABSD',componentName:'Absent Deduction',txnDate:'2026-12-10',amount:'210.00',quantity:'1.00',unit:'days',source:'attendance'})]:[]),
  txn({id:'manual',componentCode:'LOAN',componentName:'Staff Loan',txnDate:'2026-12-31',amount:'100.00'})],[]);
 // What fetchEmployeeTxnPanelAction adds to a line from attendance.
 return {...panel,rows:panel.rows.map(row=>lines[row.id]?{...row,editable:false,attendanceDeduction:lines[row.id]}:row)};
}
