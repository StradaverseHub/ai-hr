/**
 * Board 8a648e1b — Recalculate Income Tax screen: selected companies shown as tags (exactly the companies previewed),
 * years from the selected companies' processed payroll, Selected Employees searching every company the user may
 * recalculate, the job reference while a preview runs, Refresh with the same choices, and the Preview Recalculation
 * Log, which only reads. Fictional companies and people; server work is mocked.
 */
import type {ReactNode} from 'react';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,render,screen,waitFor,within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {NextIntlClientProvider,createFormatter,createTranslator} from 'next-intl';
import en from '../messages/en.json';
import {TaxBasisWorkflow,type TaxBasisOptions} from '../app/payroll/income-tax-recalculation/workflow';
import {TaxBasisJobLogView} from '../app/payroll/income-tax-recalculation/job-log-view';
import TaxBasisPage from '../app/payroll/income-tax-recalculation/page';
import type {TaxBasisJobRow,TaxBasisSelection} from '../lib/payroll-tax-basis';

const mocks=vi.hoisted(()=>({groupPreview:vi.fn(),groupProgress:vi.fn(),groupConfirm:vi.fn(),search:vi.fn(),options:vi.fn(),jobs:vi.fn(),refreshJob:vi.fn(),get:vi.fn()}));
vi.mock('../app/payroll/income-tax-recalculation/actions',()=>({queueTaxBasisGroupPreviewAction:mocks.groupPreview,taxBasisGroupProgressAction:mocks.groupProgress,
  queueTaxBasisGroupConfirmationAction:mocks.groupConfirm,searchCurrentTaxBasisEmployeesAction:mocks.search}));
vi.mock('../packs/payroll/service',()=>({taxBasisOptions:mocks.options,getTaxBasisBatch:mocks.get,listTaxBasisJobs:mocks.jobs,readTaxBasisJobRefresh:mocks.refreshJob}));
vi.mock('../lib/authz',()=>({requirePayrollAccess:async()=>({tenantId:'tenant-a',userId:'actor-a'})}));
vi.mock('next/navigation',()=>({useRouter:()=>({push:vi.fn(),refresh:vi.fn()}),notFound:()=>{throw Error('NEXT_NOT_FOUND');}}));
vi.mock('next/link',()=>({default:({href,children,...props}:any)=><a href={href} {...props}>{children}</a>}));
vi.mock('next-intl/server',()=>({getTranslations:async(namespace:string)=>createTranslator({locale:'en',messages:en,namespace:namespace as never}),getFormatter:async()=>createFormatter({locale:'en',timeZone:'Asia/Kuala_Lumpur'})}));

const t=en.payrollTaxBasis;
const tr=createTranslator({locale:'en',messages:en,namespace:'payrollTaxBasis'});
const options:TaxBasisOptions={
  companies:[
    {id:'company-a',name:'Cendana Holdings',code:'CH01',canRecalculate:true,years:[2026,2025]},
    {id:'company-b',name:'Cendana Trading',code:'CT01',canRecalculate:true,years:[2024,2023]},
    {id:'company-v',name:'Viewing Only Sdn Bhd',canRecalculate:false,years:[2026]},
    {id:'company-n',name:'New Start Sdn Bhd',code:'NS01',canRecalculate:true,years:[]},
  ],
  employees:[
    {id:'emp-a',companyId:'company-a',employeeNo:'101',name:'Aina Rahman'},
    {id:'emp-b',companyId:'company-b',employeeNo:'101',name:'Aina Rahman'},
    {id:'emp-v',companyId:'company-v',employeeNo:'101',name:'Aina Hidden'},
    {id:'emp-a2',companyId:'company-a',employeeNo:'202',name:'Daniel Lee'},
  ],
  years:[2026,2025,2024,2023],canRecalculate:true,
};
function wrap(child:ReactNode){return <NextIntlClientProvider locale="en" messages={en} timeZone="Asia/Kuala_Lumpur">{child}</NextIntlClientProvider>;}
function show(props:{options?:TaxBasisOptions;initialRefresh?:{selections:TaxBasisSelection[];operationKey:string};refreshUnavailable?:boolean}={}){
  render(wrap(<TaxBasisWorkflow options={props.options??options} initialRefresh={props.initialRefresh} refreshUnavailable={props.refreshUnavailable}/>));
}
const tags=()=>within(screen.getByRole('list',{name:t.selectedCompanies})).getAllByRole('button').map(button=>button.textContent?.replace('×','').trim());
const yearChoices=()=>within(screen.getByLabelText(t.year)).getAllByRole('option').map(option=>option.textContent);
async function pickCompany(user:ReturnType<typeof userEvent.setup>,name:string){
  await user.click(screen.getByRole('button',{name:/^Company/}));
  await user.click(screen.getByRole('checkbox',{name}));
  await user.keyboard('{Escape}');
}
afterEach(()=>{cleanup();vi.resetAllMocks();});

describe('8a648e1b selected companies outside the dropdown',()=>{
  it('shows each selected company as a tag; the tags are exactly the companies previewed',async()=>{
    const user=userEvent.setup();mocks.groupPreview.mockResolvedValue('aaaaaaaa-1111-4111-8111-111111111111');
    mocks.groupProgress.mockResolvedValue({progress:{state:'running',stepsDone:0,stepsTotal:1}});
    show();
    expect(tags()).toEqual(['CH01 · Cendana Holdings']);
    await pickCompany(user,'CT01 · Cendana Trading');
    expect(tags()).toEqual(['CH01 · Cendana Holdings','CT01 · Cendana Trading']);
    // Removing a tag removes the company at once.
    await user.click(screen.getByRole('button',{name:tr('removeCompany',{company:'CH01 · Cendana Holdings'})}));
    expect(tags()).toEqual(['CT01 · Cendana Trading']);
    await user.click(screen.getByRole('button',{name:t.previewAction}));
    expect(mocks.groupPreview).toHaveBeenCalledExactlyOnceWith([{companyId:'company-b',year:2024,upToMonth:12,employmentIds:null}],expect.any(String));
    // The running job shows its reference.
    expect(await screen.findByText(tr('jobReference',{reference:'TAXJ-AAAAAAAA'}))).toBeVisible();
  });
  it('shows the first ten tags with "+N more", which expands to all',async()=>{
    const user=userEvent.setup();
    const many:TaxBasisOptions={...options,companies:Array.from({length:12},(_,index)=>({id:'company-'+index,name:'Fictional Company '+String(index).padStart(2,'0'),canRecalculate:true,years:[2026]})),employees:[]};
    show({options:many});
    await user.click(screen.getByRole('button',{name:/^Company/}));
    await user.click(screen.getByRole('button',{name:t.selectAllCompanies}));
    await user.keyboard('{Escape}');
    expect(tags()).toHaveLength(11);
    const more=screen.getByRole('button',{name:tr('moreCompanies',{count:2})});
    await user.click(more);
    expect(tags()).toHaveLength(12);
    expect(screen.queryByRole('button',{name:tr('moreCompanies',{count:2})})).toBeNull();
  });
});

describe('8a648e1b years from processed payroll of the selected companies',()=>{
  it('offers the latest processed year and the year before, recomputed when the companies change',async()=>{
    const user=userEvent.setup();show();
    expect(yearChoices()).toEqual(['2026','2025']);
    await pickCompany(user,'CH01 · Cendana Holdings');
    await pickCompany(user,'CT01 · Cendana Trading');
    expect(yearChoices()).toEqual(['2024','2023']);
    expect(screen.getByLabelText(t.year)).toHaveValue('2024');
  });
  it('offers no year and says why when the selected company has no processed payroll',async()=>{
    const user=userEvent.setup();show();
    await pickCompany(user,'CH01 · Cendana Holdings');
    await pickCompany(user,'NS01 · New Start Sdn Bhd');
    expect(screen.queryByLabelText(t.year)).toBeNull();
    expect(screen.getByText(t.noHistoryAvailable)).toBeVisible();
    expect(screen.getByRole('button',{name:t.previewAction})).toBeDisabled();
  });
});

describe('8a648e1b Selected Employees searches every company the user may recalculate',()=>{
  it('lists the same Employee ID in two companies as two lines and adds the company of a selected record',async()=>{
    const user=userEvent.setup();
    mocks.search.mockResolvedValue([{id:'emp-c',companyId:'company-b',employeeNo:'1010',name:'Fictional New Joiner'}]);
    mocks.groupPreview.mockResolvedValue('bbbbbbbb-1111-4111-8111-111111111111');
    mocks.groupProgress.mockResolvedValue({progress:{state:'running',stepsDone:0,stepsTotal:1}});
    show();
    await user.click(screen.getByRole('radio',{name:t.selectedEmployees}));
    await user.type(screen.getByLabelText(t.searchEmployees),'101');
    // No company filter: the server search covers every permitted company.
    await waitFor(()=>expect(mocks.search).toHaveBeenCalledWith(null,'101'));
    expect(await screen.findByRole('checkbox',{name:'1010 · Fictional New Joiner · Cendana Trading'})).toBeVisible();
    expect(screen.getByRole('checkbox',{name:'101 · Aina Rahman · Cendana Holdings'})).toBeVisible();
    expect(screen.getByRole('checkbox',{name:'101 · Aina Rahman · Cendana Trading'})).toBeVisible();
    // A company the user may only view never appears.
    expect(screen.queryByText(/Aina Hidden/)).toBeNull();
    expect(tags()).toEqual(['CH01 · Cendana Holdings']);
    await user.click(screen.getByRole('checkbox',{name:'101 · Aina Rahman · Cendana Trading'}));
    expect(tags()).toEqual(['CH01 · Cendana Holdings','CT01 · Cendana Trading']);
    await user.click(screen.getByRole('checkbox',{name:'101 · Aina Rahman · Cendana Holdings'}));
    await user.click(screen.getByRole('button',{name:t.previewAction}));
    // Each record keeps its own company; nothing is merged.
    expect(mocks.groupPreview).toHaveBeenCalledExactlyOnceWith([
      {companyId:'company-a',year:2026,upToMonth:12,employmentIds:['emp-a']},
      {companyId:'company-b',year:2026,upToMonth:12,employmentIds:['emp-b']},
    ],expect.any(String));
  });
});

describe('8a648e1b Refresh with the same choices',()=>{
  it('previews the expired job\'s exact choices once, with its stable key',async()=>{
    const selections=[{companyId:'company-b',year:2024,upToMonth:6,employmentIds:['emp-b']}];
    mocks.groupPreview.mockResolvedValue('cccccccc-1111-4111-8111-111111111111');
    mocks.groupProgress.mockResolvedValue({progress:{state:'queued',stepsDone:0,stepsTotal:0}});
    show({initialRefresh:{selections,operationKey:'dddddddd-1111-4111-8111-111111111111'}});
    await waitFor(()=>expect(mocks.groupPreview).toHaveBeenCalledExactlyOnceWith(selections,'dddddddd-1111-4111-8111-111111111111'));
    expect(tags()).toEqual(['CT01 · Cendana Trading']);
    expect(mocks.groupConfirm).not.toHaveBeenCalled();
  });
  it('says so when the job can no longer be refreshed, and starts nothing',()=>{
    show({refreshUnavailable:true});
    expect(screen.getByRole('alert')).toHaveTextContent(t.refreshUnavailable);
    expect(mocks.groupPreview).not.toHaveBeenCalled();
  });
});

describe('8a648e1b Preview Recalculation Log',()=>{
  const row=(overrides:Partial<TaxBasisJobRow>):TaxBasisJobRow=>({id:'11111111-1111-4111-8111-111111111111',reference:'TAXJ-11111111',phase:'preview',status:'completed',
    companies:[{id:'company-a',name:'Cendana Holdings'}],mine:true,year:2026,upToMonth:9,selection:'all',selectedCount:null,submittedBy:'Fictional Payroll Admin',
    submittedAt:'2026-12-17T01:00:00.000Z',finishedAt:'2026-12-17T01:01:00.000Z',percent:100,counts:{total:3,done:3,failed:0,attention:0},review:null,confirmUntil:null,...overrides});
  it('is reachable beside Recalculation history',async()=>{
    mocks.options.mockResolvedValue(options);
    render(wrap(await TaxBasisPage({searchParams:Promise.resolve({})})));
    expect(screen.getByRole('link',{name:t.jobLog})).toHaveAttribute('href','/payroll/income-tax-recalculation?view=log');
    expect(screen.getByRole('link',{name:t.history})).toBeVisible();
    expect(mocks.refreshJob).not.toHaveBeenCalled();
  });
  it('lists jobs with reference, criteria, counts and status, and only links to read them',async()=>{
    mocks.jobs.mockResolvedValue({rows:[
      row({id:'22222222-1111-4111-8111-111111111111',reference:'TAXJ-22222222',status:'pending',percent:0,counts:null,finishedAt:null}),
      row({id:'33333333-1111-4111-8111-111111111111',reference:'TAXJ-33333333',phase:'confirmation',status:'completed_with_errors',selection:'selected',selectedCount:2,
        counts:{total:2,done:0,failed:1,attention:1}}),
      row({id:'44444444-1111-4111-8111-111111111111',reference:'TAXJ-44444444',review:'open',confirmUntil:'2026-12-17T01:16:00.000Z'}),
      row({id:'55555555-1111-4111-8111-111111111111',reference:'TAXJ-55555555',review:'expired'}),
    ],next:null});
    render(wrap(await TaxBasisJobLogView({ctx:{tenantId:'tenant-a',userId:'actor-a'} as never})));
    const table=screen.getByRole('table');
    const rows=within(table).getAllByRole('row').slice(1);
    expect(rows.map(r=>within(r).getAllByRole('cell')[0].textContent)).toEqual(['TAXJ-22222222','TAXJ-33333333','TAXJ-44444444','TAXJ-55555555']);
    expect(within(rows[0]).getByText(t.jobStates.pending)).toBeVisible();
    expect(within(rows[0]).getByText(t.waitingToStart)).toBeVisible();
    expect(within(rows[1]).getByText(t.jobStates.completed_with_errors)).toBeVisible();
    expect(within(rows[1]).getByText(tr('jobCounts',{done:0,failed:1,attention:1}))).toBeVisible();
    expect(within(rows[1]).getByText(tr('scopeSelected',{count:2}))).toBeVisible();
    expect(within(rows[1]).getByRole('link',{name:t.openJob})).toHaveAttribute('href','/payroll/income-tax-recalculation?group=33333333-1111-4111-8111-111111111111&phase=confirm');
    expect(within(rows[2]).getByRole('link',{name:t.reviewAndConfirm})).toHaveAttribute('href','/payroll/income-tax-recalculation?group=44444444-1111-4111-8111-111111111111&phase=preview');
    expect(within(rows[3]).getByText(t.previewExpired)).toBeVisible();
    expect(within(rows[3]).getByRole('link',{name:t.refreshPreview})).toHaveAttribute('href','/payroll/income-tax-recalculation?refreshJob=55555555-1111-4111-8111-111111111111');
    // Reading the log starts, confirms and refreshes nothing.
    expect(mocks.groupPreview).not.toHaveBeenCalled();expect(mocks.groupConfirm).not.toHaveBeenCalled();expect(mocks.refreshJob).not.toHaveBeenCalled();
  });
  it('lists a colleague\'s job with its submitter and status but no link to open, confirm or refresh it',async()=>{
    mocks.jobs.mockResolvedValue({rows:[
      row({id:'66666666-1111-4111-8111-111111111111',reference:'TAXJ-66666666',mine:false,submittedBy:'Fictional Colleague'}),
      row({id:'77777777-1111-4111-8111-111111111111',reference:'TAXJ-77777777',mine:false,submittedBy:'Fictional Colleague',review:'confirmed'}),
    ],next:null});
    render(wrap(await TaxBasisJobLogView({ctx:{tenantId:'tenant-a',userId:'actor-a'} as never})));
    const rows=within(screen.getByRole('table')).getAllByRole('row').slice(1);
    expect(rows.map(r=>within(r).getAllByRole('cell')[0].textContent)).toEqual(['TAXJ-66666666','TAXJ-77777777']);
    for(const r of rows){
      expect(within(r).getByText('Fictional Colleague')).toBeVisible();
      expect(within(r).getByText(t.jobStates.completed)).toBeVisible();
      expect(within(r).queryAllByRole('link')).toEqual([]);
    }
    expect(within(rows[1]).getByText(t.previewConfirmed)).toBeVisible();
  });
});
