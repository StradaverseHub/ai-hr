/** Board 77cc26d7 — the Attendance Payroll Results file: the same results as the page, for everyone the filters choose. It is one
 * of the payroll workbooks (core/payroll-transaction-export.ts), so it is prepared by a job, needs payroll rights for every
 * company in it, and is downloaded from the same list. The employees are read in short read-only steps, never in one. */
import 'server-only';

import type {Readable} from 'node:stream';
import {createTranslator} from 'next-intl';
import {defaultLocale,isLocale} from '../i18n/config';
import {messagesForLocale} from '../i18n/catalogs';
import type {SessionContext} from '../db/client';
import {attendancePayTotals} from '../lib/attendance-pay-results';
import {payAmountText,payCategoryText,payHours,payItemText,payNoteText,payPostingText,payRefusalTexts,payResultText,paySourceText,type AttendancePaySay} from '../lib/attendance-pay-text';
import {formatPayPeriodMonth} from '../lib/hr-date';
import {workbookXlsxStream,type TransactionCell} from '../lib/transaction-xlsx-stream';
import {ATTENDANCE_PAY_PAGE_MAX,attendancePayChunkTx,attendancePayUnsentTx,type AttendancePayFilter,type AttendancePayListRow} from '../packs/attendance/service';
import {withAttendanceTenant} from './module-gate';
import {listCompanies} from './read';

/** The file's words in the language of the person who asked for it. */
async function wordsOf(locale:string):Promise<{t:AttendancePaySay;locale:string}>{
 const chosen=isLocale(locale)?locale:defaultLocale;
 return {locale:chosen,t:createTranslator({locale:chosen,messages:await messagesForLocale(chosen) as never,namespace:'attendance.payResults' as never}) as unknown as AttendancePaySay};
}
const number=(text:string):TransactionCell=>text===''||!Number.isFinite(Number(text))?text:Number(text);

/** Two sheets: every line by date, then the totals of each employee. `done` reports how many lines were written. */
export async function attendancePayWorkbook(ctx:SessionContext,filter:AttendancePayFilter,locale:string):Promise<{stream:Readable;done:Promise<{rows:number}>}>{
 const words=await wordsOf(locale),{t}=words,companies=new Map((await listCompanies(ctx,{adminOnly:true})).map(row=>[row.id,row.name]));
 const month=formatPayPeriodMonth(filter.payMonth,words.locale),totals:TransactionCell[][]=[];
 let rows=0,finish:(value:{rows:number})=>void=()=>{},fail:(error:unknown)=>void=()=>{};
 const done=new Promise<{rows:number}>((resolve,reject)=>{finish=resolve;fail=reject;});
 // A failed read also fails the stream, which the caller awaits; this only keeps the rejection handled.
 done.catch(()=>{});
 async function* lines():AsyncGenerator<TransactionCell[]>{
  try{
   const {unsentOnly,...chosen}=filter;
   const only=unsentOnly?[...(await withAttendanceTenant(ctx,tx=>attendancePayUnsentTx(tx,ctx,chosen),{readOnlySnapshot:true})).values()].map(row=>row.employmentId):null;
   for(let after:string|null=null;;){
    const from:string|null=after,page:AttendancePayListRow[]=await withAttendanceTenant(ctx,tx=>attendancePayChunkTx(tx,ctx,{...chosen,only,after:from,limit:ATTENDANCE_PAY_PAGE_MAX}),{readOnlySnapshot:true});
    for(const person of page)for(const result of person.results){
     const who=[person.employeeCode??'',person.name,companies.get(result.companyId)??'',person.department??''],sum=attendancePayTotals(result);
     for(const line of result.lines){const shown=payResultText(line,t),item=payItemText(line,t);rows++;
      yield [...who,month,line.date?{date:line.date}:null,{date:line.periodFrom},{date:line.periodTo},payCategoryText(line,t),item.code,item.name,shown.inputType,
       line.inputType==='amount'?line.amount?.state==='shown'?{money:(line.effect==='deduction'?-1:1)*Number(line.amount.amount)}:shown.result:number(shown.result),shown.unit,
       line.inputType==='quantity'&&line.amount?.state==='shown'?{money:Number(line.amount.amount)}:shown.amount,paySourceText(line,words).join('. '),payPostingText(line.posting,words)];}
     totals.push([...who,month,number(payHours(sum.overtime)),number(payHours(sum.waiting)),sum.unsentDays,sum.allowances?.state==='shown'?{money:Number(sum.allowances.amount)}:sum.allowances?payAmountText(sum.allowances,t):null,
      sum.lateIn,sum.earlyOut,sum.deducted,sum.absentDays,sum.absentDeduction?sum.absentDeducted:null,sum.other.map(one=>`${one.category==='shift_premium'?t('category.shift_premium'):one.name}: ${payAmountText(one.amount,t,one.effect)}`).join('. ')||null,
      [...payRefusalTexts(result.refusals,t),...result.notes.map(note=>payNoteText(note,result,words))].join(' ')||null]);
    }
    if(page.length<ATTENDANCE_PAY_PAGE_MAX)break;
    after=page[page.length-1].employmentId;
   }
  }catch(error){fail(error);throw error;}
 }
 async function* employees():AsyncGenerator<TransactionCell[]>{for(const row of totals)yield row;finish({rows});}
 const who=[t('file.employeeId'),t('col.employee'),t('col.company'),t('col.department'),t('file.payMonth')];
 return {done,stream:workbookXlsxStream([
  {name:t('file.byDate'),rows:lines(),headers:[...who,t('file.date'),t('file.periodFrom'),t('file.periodTo'),t('table.category'),t('file.payItemCode'),t('table.payItem'),t('table.inputType'),t('table.result'),t('table.unit'),t('file.amount'),t('table.source'),t('file.payroll')]},
  {name:t('file.byEmployee'),rows:employees(),headers:[...who,t('file.overtimeHours'),t('file.waitingHours'),t('file.unsentDays'),t('file.allowances'),t('file.lateIn'),t('file.earlyOut'),t('file.deducted'),t('file.absent'),t('file.absentDeducted'),t('col.other'),t('col.remarks')]},
 ])};
}
