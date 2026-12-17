/**
 * Board 2431c098 — the recalculation result for an employee with a month kept as processed: "Completed with warning"
 * (never a clean success), the per-month warning with the figures used, and "Kept as processed" / "Recalculated" in the
 * monthly table. The service calculates every figure; this surface only formats them. Fictional values only.
 */
import {afterEach,describe,expect,it} from 'vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import zh from '../messages/zh.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi from '../messages/vi.json';
import {TaxBasisResults} from '../app/payroll/income-tax-recalculation/results';
import type {TaxBasisEmployee,TaxBasisMonth} from '../lib/payroll-tax-basis';

const catalogs={en,ms,zh,ta,th,vi};
const recalculated=(period:string,ytd:number):TaxBasisMonth=>({payslipId:'fictional-'+period,period,sourceHash:'fictional',beforeTaxable:5000,taxable:5500,difference:500,beforeExempt:500,exempt:0,ytdTaxable:ytd,ytdExempt:0,items:[],
 basis:{version:1,pcb:5500,exemptionUsed:{},items:[],rulesHash:'fictional'}});
const kept:TaxBasisMonth={payslipId:'fictional-2026-09',period:'2026-09',sourceHash:'fictional',beforeTaxable:4200,taxable:4200,difference:0,beforeExempt:0,exempt:0,ytdTaxable:9700,ytdExempt:0,items:[],
 basis:{version:1,period:'2026-09',pcb:4200,exempt:0,lp:0,exemptionUsed:{},items:[],rulesHash:'fictional'},provenance:'kept_as_processed',keptSource:'payslip'};
const employee=(status:TaxBasisEmployee['status'],months:TaxBasisMonth[]):TaxBasisEmployee=>({id:'fictional-'+status,employeeNo:'F0101',name:'Sample employee',status,reason:null,recordCount:months.length,
 beforeTaxable:9200,taxable:9700,difference:500,beforeExempt:500,exempt:0,months});
afterEach(cleanup);
const show=(locale:keyof typeof catalogs,list:TaxBasisEmployee[])=>render(<NextIntlClientProvider locale={locale} messages={catalogs[locale]}><TaxBasisResults employees={list}/></NextIntlClientProvider>);
const open=()=>{const details=screen.getByText(/F0101 · Sample employee/).closest('details')!;fireEvent.click(details.querySelector('summary')!);return details;};

describe('2431c098 result with a month kept as processed',()=>{
 it('reads Completed with warning and states the kept month and its figures',()=>{
  show('en',[employee('completed',[recalculated('2026-08',5500),kept])]);
  const details=open();
  expect(within(details.querySelector('summary')!).getByText(en.payrollTaxBasis.employeeStates.completedWithWarning)).toBeInTheDocument();
  expect(within(details.querySelector('summary')!).queryByText(en.payrollTaxBasis.employeeStates.completed)).toBeNull();
  const note=within(details).getByRole('note',{name:en.payrollTaxBasis.monthProvenance.kept_as_processed});
  expect(note).toHaveTextContent(/^September 2026: Pay Item detail was not saved for this month, so it could not be recalculated\. Its saved figures were kept as processed: taxable income MYR\s?4,200\.00, exempt income MYR\s?0\.00\. All other months were recalculated\.$/);
  const rows=within(within(details).getByRole('table',{name:en.payrollTaxBasis.monthlyValues})).getAllByRole('row');
  expect(rows[1]).toHaveTextContent('2026-08'+en.payrollTaxBasis.monthProvenance.recalculated);
  expect(rows[2]).toHaveTextContent('2026-09'+en.payrollTaxBasis.monthProvenance.kept_as_processed);
 });
 it('reads Completed with warning on a ready preview employee too',()=>{
  show('en',[employee('ready',[recalculated('2026-08',5500),kept])]);
  expect(within(open().querySelector('summary')!).getByText(en.payrollTaxBasis.employeeStates.completedWithWarning)).toBeInTheDocument();
 });
 it('adds no warning to an employee whose months were all recalculated',()=>{
  show('en',[employee('completed',[recalculated('2026-08',5500)])]);
  const details=open();
  expect(within(details.querySelector('summary')!).getByText(en.payrollTaxBasis.employeeStates.completed)).toBeInTheDocument();
  expect(within(details).queryByRole('note',{name:en.payrollTaxBasis.monthProvenance.kept_as_processed})).toBeNull();
  expect(details).not.toHaveTextContent(en.payrollTaxBasis.employeeStates.completedWithWarning);
 });
 it.each(Object.keys(catalogs) as (keyof typeof catalogs)[])('renders the warning in %s without a raw key',locale=>{
  const {container}=show(locale,[employee('completed',[recalculated('2026-08',5500),kept])]);
  open();
  const strings=catalogs[locale].payrollTaxBasis;
  for(const placeholder of ['{month}','{taxable}','{exempt}'])expect(strings.keptMonthWarning).toContain(placeholder);
  expect(container.textContent).toContain(strings.employeeStates.completedWithWarning);
  expect(container.textContent).toContain(strings.monthProvenance.kept_as_processed);
  expect(container.textContent).toContain(strings.monthProvenance.recalculated);
  expect(container.textContent).toContain(strings.keptMonthWarning.split('{taxable}')[0].split('{month}')[1].trim().slice(0,12));
  expect(container.textContent).not.toMatch(/payrollTaxBasis\.|keptMonthWarning|monthProvenance/);
 });
});
