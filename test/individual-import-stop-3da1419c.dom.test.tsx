/**
 * Board 3da1419c, stage 1 — the Import Log batch page with Stop Import and stage timing, as the reviewer will see it:
 * a confirmed batch waiting to start (with its queue wait and Stop Import for its creator only), the confirmation that
 * asks before stopping, a batch that is stopping, and a cancelled batch with Imported / Failed / Not imported counts
 * that add up to the file. Rendered with the real English catalogue; the readers are stubbed with fictional figures.
 */
import {cloneElement,isValidElement,type ReactElement,type ReactNode} from 'react';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';

const m=vi.hoisted(()=>({readJob:vi.fn(),summary:vi.fn(),cancel:vi.fn(),replace:vi.fn(),user:{id:'creator'}}));
vi.mock('next-intl/server',async()=>{
 const {createTranslator:tr,createFormatter:fmt}=await import('next-intl');const messages=(await import('../messages/en.json')).default;
 return {getTranslations:async(namespace?:string)=>tr({locale:'en',messages,namespace:namespace as never}),getFormatter:async()=>fmt({locale:'en',timeZone:'Asia/Kuala_Lumpur'}),getLocale:async()=>'en'};
});
vi.mock('next/navigation',()=>({notFound:()=>{throw new Error('notFound');},useRouter:()=>({refresh:vi.fn(),push:vi.fn(),replace:m.replace})}));
vi.mock('@/lib/scope',()=>({scopedAdmin:async()=>({s:{userId:m.user.id},scopeIds:['company-a']})}));
vi.mock('@/packs/payroll/service',()=>({readIndividualImportJob:m.readJob,readIndividualImportSummary:m.summary}));
vi.mock('../app/payroll/transactions/individual/imports/[attemptId]/result-rows',()=>({IndividualImportRows:()=>null}));
vi.mock('../app/payroll/transactions/individual/imports/batches/[jobId]/batch-controls',()=>({ImportBatchControls:()=>null}));
vi.mock('../app/payroll/transactions/import-excel/individual-actions',()=>({revertIndividualImportAction:vi.fn(),cancelIndividualImportAction:m.cancel}));

import ImportBatchPage from '../app/payroll/transactions/individual/imports/batches/[jobId]/page';

async function resolveAsync(node:ReactNode):Promise<ReactNode>{
 if(Array.isArray(node))return Promise.all(node.map(resolveAsync));
 if(!isValidElement(node))return node;
 const element=node as ReactElement<{children?:ReactNode}>;
 if(typeof element.type==='function'&&element.type.constructor.name==='AsyncFunction')return resolveAsync(await (element.type as (props:unknown)=>Promise<ReactNode>)(element.props));
 return element.props.children===undefined?element:cloneElement(element,undefined,await resolveAsync(element.props.children));
}
const JOB='5c3a9e10-2b7d-4e61-8f0a-1d2c3b4a5e6f',ATTEMPT='0a9b8c7d-6e5f-4a3b-9c2d-1e0f9a8b7c6d';
const NOW=new Date('2026-12-17T03:00:00Z').getTime();
const t=en.payroll.individualImport;
const job=(over:Record<string,unknown>={})=>({id:JOB,source_name:'individual-monthly-transactions-dec.xlsx',created_by:'creator',created_at:new Date(NOW-600_000),
 started_at:new Date(NOW-590_000),finished_at:null,attempt_id:ATTEMPT,state:'confirmed',processed:0,total:600,written:0,failed_rows:2,reverted_rows:0,
 method:'monthly',error:null,created_by_actor:{kind:'person',name:'Sample User',employeeCode:'100900'},
 confirmed_at:new Date(NOW-125_000),import_started_at:null,cancel_requested_at:null,cancel_requested_by:null,cancelled_at:null,metrics:null,...over});
const summary=(over:Record<string,unknown>={})=>({id:ATTEMPT,sourceName:'individual-monthly-transactions-dec.xlsx',method:'monthly',createdAt:new Date(NOW-600_000).toISOString(),state:'validated',
 total:600,valid:598,invalid:2,processed:0,written:0,failed:0,notImported:598,revertedCount:0,fileError:null,revertedAt:null,periods:['2026-12'],cycles:['M1'],hasErrors:true,
 createdByActor:{kind:'person',name:'Sample User',employeeCode:'100900'},revertedByActor:null,jobId:JOB,events:[],...over});
const page=async()=>render(<NextIntlClientProvider locale="en" messages={en} timeZone="Asia/Kuala_Lumpur">{await resolveAsync(await ImportBatchPage({params:Promise.resolve({jobId:JOB}),searchParams:Promise.resolve({})}))}</NextIntlClientProvider>);
const cell=(label:string)=>screen.getByText(label,{selector:'dt'}).nextElementSibling?.textContent;
const badge=()=>screen.getAllByRole('status')[0];

beforeEach(()=>{vi.clearAllMocks();m.user.id='creator';vi.spyOn(Date,'now').mockReturnValue(NOW);});
afterEach(()=>{cleanup();vi.restoreAllMocks();});

describe('Stop Import and stage timing (3da1419c)',()=>{
 it('shows a confirmed batch waiting to start, with its queue wait, and offers Stop Import to its creator',async()=>{
  m.readJob.mockResolvedValue(job());m.summary.mockResolvedValue(summary());
  await page();
  expect(badge()).toHaveTextContent(t.waitingToStart);
  expect(screen.getByText(/^Waiting to start for 2 min 5 s\./)).toBeInTheDocument();
  expect(screen.getByText(t.confirmedAt,{exact:false})).toBeInTheDocument();
  expect(screen.getByRole('button',{name:t.stopImport})).toBeInTheDocument();
 });

 it('asks before stopping, then says the batch is stopping',async()=>{
  m.readJob.mockResolvedValue(job({state:'importing',processed:250,written:249,import_started_at:new Date(NOW-60_000)}));
  m.summary.mockResolvedValue(summary({state:'importing',processed:250,written:249,failed:1}));
  m.cancel.mockResolvedValue({ok:true,data:'requested'});
  await page();
  expect(screen.getByText(t.importStartedAt,{exact:false})).toHaveTextContent('waited 1 min 5 s');
  fireEvent.click(screen.getByRole('button',{name:t.stopImport}));
  // Nothing is asked of the server until the user confirms.
  expect(screen.getByRole('alertdialog')).toHaveTextContent(t.stopConfirm);
  expect(m.cancel).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:t.keepImporting}));
  expect(m.cancel).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:t.stopImport}));
  fireEvent.click(screen.getAllByRole('button',{name:t.stopImport}).at(-1)!);
  await waitFor(()=>expect(m.cancel).toHaveBeenCalledWith(JOB));
  await waitFor(()=>expect(screen.getByText(t.stopping)).toBeInTheDocument());
  expect(m.replace).toHaveBeenCalled();
 });

 it('says a stop was requested and offers no second Stop; others never see Stop Import',async()=>{
  m.readJob.mockResolvedValue(job({state:'importing',processed:250,written:249,import_started_at:new Date(NOW-60_000),cancel_requested_at:new Date(NOW-5_000),cancel_requested_by:'creator'}));
  m.summary.mockResolvedValue(summary({state:'importing',processed:250,written:249,failed:1}));
  await page();
  expect(screen.getByText(t.stopping)).toBeInTheDocument();
  expect(screen.getByText(t.stopRequestedAt,{exact:false})).toBeInTheDocument();
  expect(screen.queryByRole('button',{name:t.stopImport})).toBeNull();
  cleanup();
  m.user.id='viewer';
  m.readJob.mockResolvedValue(job());m.summary.mockResolvedValue(summary());
  await page();
  expect(screen.queryByRole('button',{name:t.stopImport})).toBeNull();
 });

 it('shows a cancelled batch: Imported, Failed and Not imported add up to the file, and its rows can be reverted',async()=>{
  m.readJob.mockResolvedValue(job({state:'stopped',error:'cancelled',processed:250,written:249,import_started_at:new Date(NOW-60_000),
   cancel_requested_at:new Date(NOW-5_000),cancelled_at:new Date(NOW-3_000),finished_at:new Date(NOW-3_000)}));
  m.summary.mockResolvedValue(summary({state:'stopped',processed:250,written:249,failed:1,notImported:349}));
  await page();
  expect(badge()).toHaveTextContent(t.batchState.cancelled);
  expect(screen.getByRole('alert')).toHaveTextContent('This import was cancelled. 249 rows were imported and stay in payroll');
  expect([cell(t.totalRows),cell(t.importedRows),cell(t.failedRows),cell(t.notImportedRows)]).toEqual(['600','249','2','349']);
  expect(screen.queryByText(t.remainingRows,{selector:'dt'})).toBeNull();
  expect(screen.getByText(t.cancelledAt,{exact:false})).toBeInTheDocument();
  expect(screen.getByText(t.finishedAt,{exact:false})).toHaveTextContent('took 57 s');
  expect(screen.queryByRole('button',{name:t.stopImport})).toBeNull();
  expect(screen.getByRole('button',{name:t.revert})).toBeInTheDocument();
 });
});
