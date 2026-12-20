/**
 * Board 6a93d02e — the Import Payroll History screen over a month CLOSED in Payroll: the row says when the month
 * closed, the preview counts Pay Items, and the import cannot be confirmed until a reason is entered and "I understand
 * this changes a closed month" is ticked. Real component and catalogues; fictional plan rows; the action is mocked.
 */
import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import zh from '../messages/zh.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import viMessages from '../messages/vi.json';
import {HistoryWorkflow} from '../app/payroll/history-import/history-workflow';
import {RevisionPreview} from '../app/payroll/history-import/revision-preview';
import type {HistoryRevisionPlan,HistoryRevisionRow} from '../lib/payroll-history-revisions';
const confirm=vi.hoisted(()=>vi.fn());
vi.mock('../app/payroll/history-import/workflow-actions',()=>({confirmHistoryUploadAction:confirm}));
vi.mock('next/link',()=>({default:({href,children,...props}:{href:string;children:React.ReactNode})=><a href={href} {...props}>{children}</a>}));

const money=(gross:string)=>({basicSalary:gross,allowance:'0.00',overtimePay:'0.00',bonus:'0.00',grossPay:gross,statutory:{pcb:0},otherDeductions:'0.00',totalDeductions:'0.00',netPay:gross,employerCost:gross});
const closedRow:HistoryRevisionRow={companyId:'company-a',companyName:'Fictional Company A',currency:'MYR',employmentId:'employee-a',employeeNo:'EMP-0141',employeeName:'Fictional Employee',period:'2026-01',cycleId:'cycle-a',cycleName:'Monthly',rowNums:[2,3],
 operation:'replace',reasons:[],recordId:null,expectedRevisionId:null,expectedSnapshotId:null,valueHash:'hash',overwrite:true,beforeValues:money('4000.00'),values:money('6000.00'),overwriteSource:'processed',expectedOrdinaryPayslipId:'payslip-a',
 warnings:['Closed in Payroll on 2026-01-31. The payslip as issued is kept. Your file becomes this month\'s figures for year-to-date, tax and EA.'],
 closedTarget:{batchId:'batch-a',closedOn:'2026-01-31',statutoryFiles:['PCB (CP39)','EPF']},
 itemChanges:[{key:'destination:basic',code:'BASIC',label:'Basic salary',before:'4000.00',after:'6000.00',operation:'change'},{key:'component:trv',code:'TRAVEL',label:'Travel',before:null,after:'150.00',operation:'add'},{key:'statutory:pcb',code:'PCB',label:'PCB',before:'0.00',after:'0.00',operation:'keep'}]};
const plan=(rows:HistoryRevisionRow[]):HistoryRevisionPlan=>({version:1,rows,issues:[],counts:{created:0,replaced:rows.length,unchanged:0,invalid:0},companyIds:['company-a'],sourceHash:'source',previewHash:'preview-hash',maintenance:{version:1,mode:'update_listed',reason:'Payroll history upload'}});
const catalogues={en,ms,zh,ta,th,vi:viMessages};
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.clearAllMocks();});

describe('Import Payroll History over a closed month (screen)',()=>{
 it('marks the closed month, counts Pay Items and requires a reason and the closed-month acknowledgement',async()=>{
  const user=userEvent.setup();
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,json:async()=>({attemptId:'attempt-closed',plan:plan([closedRow])})}));confirm.mockResolvedValue({ok:true,result:{}});
  render(<NextIntlClientProvider locale="en" messages={en}><HistoryWorkflow codes={[]}/></NextIntlClientProvider>);
  await user.click(screen.getByRole('radio',{name:/Update listed Pay Item totals/}));
  await user.upload(screen.getByLabelText('Source file'),new File(['x'],'payroll-history-corrections.csv',{type:'text/csv'}));await user.click(screen.getByRole('button',{name:'Validate file'}));
  expect(screen.getByText('Closed 2026-01-31')).toBeVisible();
  expect(screen.getAllByText('Pay items: 1 updated · 1 added · 0 removed · 1 unchanged').length).toBeGreaterThan(0);
  const commit=screen.getByRole('button',{name:'Confirm history changes'});
  await user.click(screen.getByRole('checkbox',{name:'Update listed totals for EMP-0141 2026-01'}));
  await user.click(screen.getByLabelText(/I have reviewed the companies/));
  // The closed-month panel appears for the ticked record, and blocks the confirm until both are given.
  expect(screen.getByText('Closed month: 2026-01 · Fictional Company A')).toBeVisible();
  expect(screen.getByText(/PCB \(CP39\), EPF\. They are not resent/)).toBeVisible();
  expect(screen.getByText(/Open or processed runs later in 2026 are marked Reprocess required/)).toBeVisible();
  expect(commit).toBeDisabled();
  await user.click(screen.getByLabelText('I understand this changes a closed month (2026-01)'));expect(commit).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Reason (required)'),{target:{value:'Correct January allowances migrated from the old system'}});
  expect(commit).toBeEnabled();await user.click(commit);
  expect(confirm).toHaveBeenCalledWith({attemptId:'attempt-closed',previewHash:'preview-hash',confirmReplacement:true,selectedRecordKeys:['company-a:employee-a:2026-01:cycle-a'],
   closedMonths:{acknowledged:true,reason:'Correct January allowances migrated from the old system'}});
  const status=await screen.findByRole('status');expect(status).toHaveTextContent('Pay items: 1 updated · 1 added · 0 removed · 1 unchanged');expect(status).toHaveTextContent('no rows failed');
 });
 it.each(Object.keys(catalogues) as (keyof typeof catalogues)[])('renders the closed-month words from the %s catalogue, never a raw key',(locale)=>{
  render(<NextIntlClientProvider locale={locale} messages={catalogues[locale]}><RevisionPreview plan={plan([closedRow])}/></NextIntlClientProvider>);
  expect(document.querySelector('[data-closed-month]')).toHaveTextContent('2026-01-31');
  expect(document.querySelector('[data-history-item-counts]')?.textContent).toMatch(/1.*1.*0.*1/);
  expect(screen.queryByText(/closedMonth\./)).not.toBeInTheDocument();
 });
});
