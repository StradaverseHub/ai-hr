/**
 * Board 2431c098 — Recalculation history shows each month kept as processed: the run's row counts them, and the
 * recalculation's detail page lists each one with the employee, the month, "Kept as processed", the taxable and exempt
 * figures used, who confirmed it and when. Service reads are mocked; the stored data is proven in
 * test/2431c098-kept-as-processed-db.test.ts. Fictional values only.
 */
import type {ReactNode} from 'react';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,render,screen,within} from '@testing-library/react';
import {NextIntlClientProvider,createFormatter,createTranslator} from 'next-intl';
import en from '../messages/en.json';
import {TaxBasisHistory} from '../app/payroll/income-tax-recalculation/history-table';
import TaxBasisBatchPage from '../app/payroll/income-tax-recalculation/[id]/page';
import type {TaxBasisBatch,TaxBasisEmployee,TaxBasisHistoryRow,TaxBasisMonth} from '../lib/payroll-tax-basis';

const mocks=vi.hoisted(()=>({get:vi.fn(),options:vi.fn()}));
vi.mock('../packs/payroll/service',()=>({getTaxBasisBatch:mocks.get,taxBasisOptions:mocks.options}));
vi.mock('../app/payroll/income-tax-recalculation/actions',()=>({continueTaxBasisAction:vi.fn(),recoverTaxBasisAction:vi.fn()}));
vi.mock('../lib/authz',()=>({requirePayrollAccess:async()=>({tenantId:'tenant-a',userId:'actor-a'})}));
vi.mock('next/navigation',()=>({useRouter:()=>({push:vi.fn(),refresh:vi.fn()}),notFound:()=>{throw Error('NEXT_NOT_FOUND');}}));
vi.mock('next/link',()=>({default:({href,children,...props}:any)=><a href={href} {...props}>{children}</a>}));
vi.mock('next-intl/server',()=>({getTranslations:async(namespace:string)=>createTranslator({locale:'en',messages:en,namespace:namespace as never}),getFormatter:async()=>createFormatter({locale:'en',timeZone:'Asia/Kuala_Lumpur'})}));

const T=en.payrollTaxBasis;
const tr=createTranslator({locale:'en',messages:en,namespace:'payrollTaxBasis'});
const format=createFormatter({locale:'en',timeZone:'Asia/Kuala_Lumpur'});
function wrap(child:ReactNode){return <NextIntlClientProvider locale="en" messages={en} timeZone="Asia/Kuala_Lumpur">{child}</NextIntlClientProvider>;}
afterEach(()=>{cleanup();vi.resetAllMocks();});

const batchId='b2431c09-1111-4111-8111-111111111111';
const kept:TaxBasisMonth={payslipId:'fictional-2026-09',period:'2026-09',sourceHash:'fictional',beforeTaxable:4200,taxable:4200,difference:0,beforeExempt:0,exempt:0,ytdTaxable:40200,ytdExempt:4500,items:[],
 basis:{version:1,period:'2026-09',pcb:4200,exempt:0,lp:0,exemptionUsed:{},items:[],rulesHash:'fictional'},provenance:'kept_as_processed',keptSource:'payslip'};
const employee:TaxBasisEmployee={id:'employment-a',employeeNo:'F0101',name:'Sample employee',status:'completed',reason:null,recordCount:1,beforeTaxable:4200,taxable:4200,difference:0,beforeExempt:0,exempt:0,months:[kept]};
function batch(overrides:Partial<TaxBasisBatch>={}):TaxBasisBatch{
 return {id:batchId,reference:'TAX-'+batchId.toUpperCase(),companyId:'company-a',companyName:'Fictional Holdings Sdn Bhd',year:2026,upToMonth:10,selection:'selected',status:'completed',
  createdAt:'2026-12-17 09:00:00+00',completedAt:'2026-12-17 09:01:00+00',actorName:'Fictional Payroll Admin',employeeCount:1,recordCount:1,completedCount:1,failedCount:0,employees:[employee],
  keptMonths:[{employmentId:'employment-a',employeeNo:'F0101',name:'Sample employee',period:'2026-09',taxable:4200,exempt:0,source:'payslip',confirmedAt:'2026-12-17 09:00:30+00'}],...overrides};
}

describe('2431c098 Recalculation history with a month kept as processed',()=>{
 it('lists each kept month with the employee, month, treatment, figures used, who confirmed it and when',async()=>{
  mocks.get.mockResolvedValue(batch());
  mocks.options.mockResolvedValue({companies:[{id:'company-a',name:'Fictional Holdings Sdn Bhd',canRecalculate:true}],employees:[],years:[2026],canRecalculate:true});
  render(wrap(await TaxBasisBatchPage({params:Promise.resolve({id:batchId})})));
  const section=screen.getByRole('region',{name:T.keptMonthsTitle});
  expect(within(section).getByText(T.keptMonthsHint)).toBeVisible();
  const headers=within(section).getAllByRole('columnheader').map(cell=>cell.textContent);
  expect(headers).toEqual([T.keptMonthColumns.employee,T.keptMonthColumns.month,T.keptMonthColumns.treatment,T.keptMonthColumns.taxable,T.keptMonthColumns.exempt,T.keptMonthColumns.confirmedBy,T.keptMonthColumns.confirmedAt]);
  const [, row]=within(section).getAllByRole('row');
  expect(within(row).getAllByRole('cell').map(cell=>cell.textContent?.replace(/\s+/g,' '))).toEqual([
   'F0101 · Sample employee','September 2026','Kept as processed','MYR 4,200.00','MYR 0.00','Fictional Payroll Admin',
   format.dateTime(new Date('2026-12-17T09:00:30Z'),{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kuala_Lumpur'}),
  ].map(value=>value.replace(/\s+/g,' ')));
 });
 it('shows no kept-month section when no month was kept',async()=>{
  mocks.get.mockResolvedValue(batch({keptMonths:[],employees:[{...employee,months:[{...kept,provenance:undefined,keptSource:undefined}]}]}));
  mocks.options.mockResolvedValue({companies:[{id:'company-a',name:'Fictional Holdings Sdn Bhd',canRecalculate:true}],employees:[],years:[2026],canRecalculate:true});
  render(wrap(await TaxBasisBatchPage({params:Promise.resolve({id:batchId})})));
  expect(screen.queryByRole('region',{name:T.keptMonthsTitle})).toBeNull();
 });
 it('counts the kept months on the run\'s history row',()=>{
  const row=(overrides:Partial<TaxBasisHistoryRow>):TaxBasisHistoryRow=>({id:'run-1:company-a',kind:'batch',reference:'TAX-B1',companyId:'company-a',companyName:'Fictional Holdings Sdn Bhd',year:2026,upToMonth:10,
   status:'completed',createdAt:'2026-12-17 09:00:00+00',completedAt:'2026-12-17 09:01:00+00',actorName:'Fictional Payroll Admin',employeeCount:3,processedCount:3,completedCount:3,failedCount:0,
   outdatedCount:0,notIncludedCount:0,interrupted:false,batches:[{id:batchId,reference:'TAX-B1'}],...overrides});
  render(wrap(<TaxBasisHistory rows={[row({keptMonthCount:2}),row({id:'run-2:company-a',keptMonthCount:0})]}/>));
  const [, first,second]=screen.getAllByRole('row');
  expect(within(first).getByText(new RegExp(tr('keptMonthCount',{count:2})))).toBeVisible();
  expect(within(second).queryByText(/kept as processed/)).toBeNull();
 });
});
