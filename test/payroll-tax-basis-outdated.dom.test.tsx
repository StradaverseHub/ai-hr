/**
 * Board d5dca0c1 — rendered states of an out-of-date recalculation preview and a completed transferred employee.
 * Fictional fixture only. Figures are server-owned; these screens only present them.
 */
import type {ReactNode} from 'react';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,render,screen,waitFor,within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {NextIntlClientProvider,createFormatter,createTranslator} from 'next-intl';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import zh from '../messages/zh.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import viMessages from '../messages/vi.json';
import {TaxBasisWorkflow,type TaxBasisOptions} from '../app/payroll/income-tax-recalculation/workflow';
import {TaxBasisResults} from '../app/payroll/income-tax-recalculation/results';
import TaxBasisPage from '../app/payroll/income-tax-recalculation/page';
import TaxBasisBatchPage from '../app/payroll/income-tax-recalculation/[id]/page';
import type {TaxBasisBatch,TaxBasisEmployee,TaxBasisPreview} from '../lib/payroll-tax-basis';
import {typedCatalogues} from './helpers/message-catalogues';

const mocks=vi.hoisted(()=>({groupPreview:vi.fn(),groupConfirm:vi.fn(),groupProgress:vi.fn(),push:vi.fn(),refresh:vi.fn(),options:vi.fn(),list:vi.fn(),get:vi.fn()}));
vi.mock('../app/payroll/income-tax-recalculation/actions',()=>({queueTaxBasisGroupPreviewAction:mocks.groupPreview,taxBasisGroupProgressAction:mocks.groupProgress,queueTaxBasisGroupConfirmationAction:mocks.groupConfirm,searchCurrentTaxBasisEmployeesAction:vi.fn(async()=>[])}));
vi.mock('../packs/payroll/service',()=>({taxBasisOptions:mocks.options,listTaxBasisBatches:mocks.list,getTaxBasisBatch:mocks.get}));
vi.mock('../lib/authz',()=>({requirePayrollAccess:async()=>({tenantId:'tenant-a',userId:'actor-a'})}));
vi.mock('next/navigation',()=>({useRouter:()=>({push:mocks.push,refresh:mocks.refresh}),notFound:()=>{throw Error('NEXT_NOT_FOUND');}}));
vi.mock('next/link',()=>({default:({href,children,...props}:{href:string;children:ReactNode}&Record<string,unknown>)=><a href={href} {...props}>{children}</a>}));
vi.mock('next-intl/server',()=>({getTranslations:async(namespace:string)=>createTranslator({locale:'en',messages:en,namespace:namespace as never}),getFormatter:async()=>createFormatter({locale:'en',timeZone:'Asia/Kuala_Lumpur'})}));
const catalogs=typedCatalogues({en,ms,zh,ta,th,vi:viMessages});
const batchId='b2222222-2222-4222-8222-222222222222';
const options:TaxBasisOptions={companies:[{id:'company-b',name:'Fictional Construction Sdn Bhd'}],employees:[
 {id:'employee-a',companyId:'company-b',employeeNo:'0011',name:'Fictional Wong'},{id:'employee-b',companyId:'company-b',employeeNo:'0013',name:'Fictional Tan'}],years:[2026],canRecalculate:true};
const month=(period:string)=>({payslipId:'slip-'+period,period,sourceHash:'source-'+period,beforeTaxable:5000,taxable:5500,difference:500,beforeExempt:0,exempt:0,ytdTaxable:5500,ytdExempt:0,
 items:[{code:'TRV',name:'Travel allowance',amount:500,previousTreatment:'Non-Taxable',latestTreatment:'Taxable',taxable:500,exempt:0}],basis:{version:1 as const,pcb:5500,exemptionUsed:{},items:[],rulesHash:'rules-a'}});
const transferred:TaxBasisEmployee={id:'employee-a',employeeNo:'0011',name:'Fictional Wong',status:'completed',reason:null,recordCount:2,beforeTaxable:10000,taxable:11000,difference:1000,beforeExempt:0,exempt:0,
 months:[month('2026-04'),month('2026-05')],
 groupOpening:{tp3:'apply',missing:[],limits:[],months:[],companies:[{companyId:'company-a',companyName:'Fictional Kemas Sdn Bhd',periods:['2026-01','2026-02','2026-03'],sources:['imported'],taxable:15000,pcb:0,epf:1650,zakat:0,exemptionUsed:[]}]}};
const outdated:TaxBasisEmployee={id:'employee-b',employeeNo:'0013',name:'Fictional Tan',status:'outdated',outcome:'preview_outdated',reason:'This employee\'s saved history changed after the preview.',
 changes:[{area:'group',companyName:'Fictional Kemas Sdn Bhd',period:'2026-02'},{area:'history',period:'2026-05'}],recordCount:2,beforeTaxable:10000,taxable:11000,difference:1000,beforeExempt:0,exempt:0,months:[month('2026-04'),month('2026-05')]};
function batch(overrides:Partial<TaxBasisBatch>={}):TaxBasisBatch{return {id:batchId,reference:'TAX-B2',companyId:'company-b',companyName:'Fictional Construction Sdn Bhd',year:2026,upToMonth:11,selection:'selected',
 status:'completed_with_errors',displayStatus:'needs_refresh',createdAt:'2026-12-04T08:00:00Z',completedAt:'2026-12-04T08:05:00Z',actorName:'Payroll Admin',employeeCount:2,recordCount:4,
 completedCount:1,failedCount:0,outdatedCount:1,employees:[transferred,outdated],...overrides};}
function wrap(child:ReactNode,locale:keyof typeof catalogs='en'){return <NextIntlClientProvider locale={locale} messages={catalogs[locale]} timeZone="Asia/Kuala_Lumpur">{child}</NextIntlClientProvider>;}
function preview():TaxBasisPreview{return {previewId:'preview-b',previewHash:'hash-b',companyId:'company-b',companyName:'Fictional Construction Sdn Bhd',year:2026,upToMonth:11,selection:'selected',createdAt:'2026-12-04T08:10:00Z',
 expiresAt:'2026-12-04T08:25:00Z',settingsHash:'settings-b',eligibleCount:1,unchangedCount:0,blockedCount:0,recordCount:2,totals:{beforeTaxable:10000,taxable:11000,difference:1000,beforeExempt:0,exempt:0},
 employees:[{...outdated,status:'ready',outcome:undefined,changes:undefined,reason:null}]};}
afterEach(()=>{cleanup();vi.resetAllMocks();});

describe('an out-of-date recalculation preview',()=>{
 it('shows the batch as needing a fresh preview, names what changed and offers one-click Refresh preview',async()=>{
  mocks.get.mockResolvedValue(batch());mocks.options.mockResolvedValue(options);
  const user=userEvent.setup();
  render(wrap(await TaxBasisBatchPage({params:Promise.resolve({id:batchId})})));
  expect(screen.getByRole('status')).toHaveTextContent('Preview out of date');
  expect(screen.getByText('1 completed · 0 failed · 1 preview out of date')).toBeVisible();
  expect(screen.getByText(en.payrollTaxBasis.outdatedHint)).toBeVisible();
  expect(screen.getByRole('link',{name:'Refresh preview'})).toHaveAttribute('href','/payroll/income-tax-recalculation?retry='+batchId+'&refresh=1');
  // Nothing failed, so the failed-only retry is not offered.
  expect(screen.queryByRole('link',{name:en.payrollTaxBasis.retryFailed})).toBeNull();
  // The outdated employee: its own chip (not Failed) and the changes, company · month · what changed.
  const outdatedRow=screen.getByText('0013 · Fictional Tan').closest('details')!;
  expect(within(outdatedRow).getByText('Preview out of date',{selector:'summary span'})).toBeVisible();
  expect(within(outdatedRow).queryByText('Failed')).toBeNull();
  await user.click(screen.getByText('0013 · Fictional Tan'));
  expect(within(outdatedRow).getByText('Fictional Kemas Sdn Bhd · February 2026 · history from another group company changed')).toBeVisible();
  expect(within(outdatedRow).getByText('May 2026 · payroll history changed')).toBeVisible();
  expect(within(outdatedRow).getByText(en.payrollTaxBasis.outdatedEmployeeHint)).toBeVisible();
  // The completed transferred employee lists the earlier group company and months that were counted.
  const completedRow=screen.getByText('0011 · Fictional Wong').closest('details')!;
  expect(within(completedRow).getByText('Completed',{selector:'summary span'})).toBeVisible();
  await user.click(screen.getByText('0011 · Fictional Wong'));
  const group=within(completedRow).getByRole('region',{name:en.payrollTaxBasis.groupOpeningTitle});
  expect(within(group).getByText('Fictional Kemas Sdn Bhd')).toBeVisible();
  expect(within(group).getByText('2026-01 – 2026-03')).toBeVisible();
 });
 it('keeps genuine failures as Failed with the failed-only retry, and hides Refresh for a view-only operator',async()=>{
  mocks.get.mockResolvedValue(batch({displayStatus:'completed_with_errors',failedCount:1,outdatedCount:1,employees:[transferred,outdated,
   {...outdated,id:'employee-c',employeeNo:'0014',name:'Fictional Lee',status:'failed',outcome:undefined,changes:undefined,reason:'April 2026: Row 3: TRV has missing, archived or ambiguous Pay Item ownership (TRV).'}]}));
  mocks.options.mockResolvedValue(options);
  render(wrap(await TaxBasisBatchPage({params:Promise.resolve({id:batchId})})));
  expect(screen.getByRole('status')).toHaveTextContent('Completed with errors');
  expect(screen.getByRole('link',{name:en.payrollTaxBasis.retryFailed})).toBeVisible();
  expect(screen.getByRole('link',{name:'Refresh preview'})).toBeVisible();
  const failedRow=screen.getByText('0014 · Fictional Lee').closest('details')!;
  expect(within(failedRow).getByText('Failed',{selector:'summary span'})).toBeVisible();
  expect(within(failedRow).getByText(/April 2026: Row 3: TRV/)).toBeInTheDocument();
  cleanup();
  mocks.options.mockResolvedValue({...options,companies:[{...options.companies[0],canRecalculate:false}],canRecalculate:false});
  mocks.get.mockResolvedValue(batch());
  render(wrap(await TaxBasisBatchPage({params:Promise.resolve({id:batchId})})));
  expect(screen.getByText(en.payrollTaxBasis.outdatedHint)).toBeVisible();
  expect(screen.queryByRole('link',{name:'Refresh preview'})).toBeNull();
 });
 it('Refresh preview previews exactly the out-of-date and failed employees at once and never confirms by itself',async()=>{
  mocks.get.mockResolvedValue(batch());mocks.options.mockResolvedValue(options);
  mocks.groupPreview.mockResolvedValue('preview-job');
  mocks.groupProgress.mockResolvedValue({progress:{state:'completed',stepsDone:1,stepsTotal:1},previews:[preview()],employees:preview().employees,totalEmployees:1});
  render(wrap(await TaxBasisPage({searchParams:Promise.resolve({retry:batchId,refresh:'1'})})));
  await waitFor(()=>expect(mocks.groupPreview).toHaveBeenCalledOnce());
  expect(mocks.groupPreview).toHaveBeenCalledWith([{companyId:'company-b',year:2026,upToMonth:11,employmentIds:['employee-b']}],expect.any(String));
  expect(await screen.findByRole('heading',{name:en.payrollTaxBasis.summary})).toBeVisible();
  expect(screen.getByRole('button',{name:'Recalculate 1 eligible employee'})).toBeEnabled();
  expect(mocks.groupConfirm).not.toHaveBeenCalled();
  expect(window.location.search).not.toContain('refresh=1');
 });
 it('without refresh=1 the retry only preselects, as before',async()=>{
  mocks.get.mockResolvedValue(batch());mocks.options.mockResolvedValue(options);
  render(wrap(await TaxBasisPage({searchParams:Promise.resolve({retry:batchId})})));
  expect(screen.getByRole('checkbox',{name:'0013 · Fictional Tan'})).toBeChecked();
  expect(screen.getByRole('checkbox',{name:'0011 · Fictional Wong'})).not.toBeChecked();
  expect(mocks.groupPreview).not.toHaveBeenCalled();
 });
 it.each(Object.keys(catalogs) as (keyof typeof catalogs)[])('offers Refresh preview after a confirmation refused because the inputs changed, in %s',async locale=>{
  const user=userEvent.setup(),t=catalogs[locale].payrollTaxBasis,tr=createTranslator({locale,messages:catalogs[locale],namespace:'payrollTaxBasis'});
  mocks.groupPreview.mockResolvedValue('preview-job');mocks.groupConfirm.mockResolvedValue('confirm-job');
  mocks.groupProgress.mockImplementation(async(id:string)=>id==='preview-job'
   ?{progress:{state:'completed',stepsDone:1,stepsTotal:1},previews:[preview()],employees:preview().employees,totalEmployees:1}
   :{progress:{state:'completed',stepsDone:1,stepsTotal:1},batches:[{companyId:'company-b',companyName:'Fictional Construction Sdn Bhd',id:null,error:'History, settings, rules or access changed. Preview the recalculation again.',refreshable:true}]});
  render(wrap(<TaxBasisWorkflow options={options}/>,locale));
  await user.click(screen.getByRole('button',{name:t.previewAction}));
  await user.click(await screen.findByRole('button',{name:tr('recalculateAction',{count:1})}));
  const dialog=screen.getByRole('alertdialog');
  await user.click(within(dialog).getByRole('checkbox',{name:t.acknowledge}));
  await user.click(within(dialog).getByRole('button',{name:t.confirmAction}));
  expect(await screen.findByText(t.outdatedHint)).toBeVisible();
  expect(mocks.groupPreview).toHaveBeenCalledOnce();
  await user.click(screen.getByRole('button',{name:t.refreshPreview}));
  await waitFor(()=>expect(mocks.groupPreview).toHaveBeenCalledTimes(2));
  expect(mocks.groupPreview.mock.calls[1][0]).toEqual(mocks.groupPreview.mock.calls[0][0]);
  expect(mocks.groupConfirm).toHaveBeenCalledOnce();
 });
 it.each(Object.keys(catalogs) as (keyof typeof catalogs)[])('has every out-of-date label in %s',locale=>{
  const t=catalogs[locale].payrollTaxBasis;
  for(const value of [t.refreshPreview,t.outdatedHint,t.outdatedTitle,t.outdatedEmployeeHint,t.employeeStates.outdated,t.batchStates.needs_refresh,...Object.values(t.driftAreas)])expect(value.trim().length).toBeGreaterThan(0);
  expect(Object.keys(t.driftAreas).sort()).toEqual(['group','history','opening','rules','settings']);
  render(wrap(<TaxBasisResults employees={[outdated]}/>,locale));
  expect(screen.getByText(t.employeeStates.outdated,{selector:'summary span'})).toBeVisible();
 });
});
