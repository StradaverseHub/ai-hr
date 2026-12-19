import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import {OrganisationTaggingEditor,OrganisationTaggingReview,type OrganisationReport} from '../app/admin/organization/organisation-tagging-controls';
import type {CompanyOrganisationOptions} from '../core/company-organisation';
import {captureAiReviewScreenshots,aiReviewDomHtml} from './helpers/ai-review-screenshots';
import en from '../messages/en.json';import ms from '../messages/ms.json';import zh from '../messages/zh.json';import ta from '../messages/ta.json';import viMessages from '../messages/vi.json';import th from '../messages/th.json';
// The decision, Publish and Retry forms keep the app frame (ActionNavigateForm navigates with the router).
vi.mock('next/navigation',()=>({useRouter:()=>({replace:vi.fn(),push:vi.fn(),refresh:vi.fn()})}));
afterEach(cleanup);
const options:CompanyOrganisationOptions={managed:true,companies:[{id:'company-one',name:'Fictional standalone employer',parentCompanyId:null,businessUnitId:'unit',units:[{id:'unit',name:'Fictional independent Business Unit'}]},{id:'company-two',name:'Fictional subsidiary',parentCompanyId:'company-one',businessUnitId:null,units:[{id:'unit',name:'Fictional independent Business Unit'}]}]};
const tags={companyId:'company-one',businessUnitId:null,parentCompanyId:null,businessGroupId:'company-one',mappingVersionId:null,status:'legacy' as const,reason:null};
const report:OrganisationReport={run:{id:'fictional-run',kind:'retag',effectiveOn:'2026-11-04',state:'prepared',digest:'7f'.repeat(32),requestedBy:'fictional-hr-doer',checkedBy:null,counts:{total:3,changed:1,unchanged:1,skipped:1,failed:0,staged:0},companyIds:['company-one'],failure:null,canApprove:true,canProcess:false},rows:[{employmentId:'fictional-active',employee:'Fictional Active Employee',employeeCode:'DEMO-001',companyId:'company-one',company:'Fictional standalone employer',status:'active',before:tags,after:{...tags,businessUnitId:'unit',status:'ready'},beforeDisplay:{},afterDisplay:{businessUnit:'Fictional independent Business Unit',businessGroup:'Fictional standalone employer'},outcome:'changed',reason:null},{employmentId:'fictional-inactive',employee:'Fictional Former Employee',employeeCode:'DEMO-002',companyId:'company-one',status:'inactive',before:{...tags,status:'ready',businessUnitId:'unit'},after:{...tags,status:'ready',businessUnitId:'unit'},outcome:'unchanged',reason:'Retained classification; no new assignment interval'},{employmentId:'fictional-void',employee:'Fictional Voided Record',employeeCode:'DEMO-003',companyId:'company-one',status:'voided',before:tags,after:tags,outcome:'skipped',reason:'Voided import record retained without a new interval'}],hasMore:true};
const action=async()=>{};
it('uses explicit identities, permits standalone roots and retains separate full-record re-tag operation',()=>{
 const view=render(<NextIntlClientProvider locale="en" messages={en}><OrganisationTaggingEditor options={options} today="2026-11-04" prepareAction={action}/></NextIntlClientProvider>);
 expect(screen.getByRole('combobox',{name:'Business Group Fictional standalone employer'})).toHaveValue('unit');expect(screen.getByRole('combobox',{name:'Parent company Fictional standalone employer'})).toHaveValue('');
 expect(view.container.querySelector('input[name="companyId"]')).not.toBeChecked();fireEvent.change(screen.getByRole('combobox',{name:'Operation'}),{target:{value:'retag'}});expect(screen.queryByRole('combobox',{name:'Business Group Fictional standalone employer'})).toBeNull();expect(screen.getByLabelText('Effective date')).toHaveAttribute('readonly');
});
it('a checker sees exact digest, independent actor, all outcomes and decision controls, with no mapping editor or execution button',()=>{
 const view=render(<NextIntlClientProvider locale="en" messages={en}><OrganisationTaggingReview report={report} decideAction={vi.fn()} publishAction={vi.fn()} retryAction={vi.fn()}/></NextIntlClientProvider>);
 expect(screen.getByRole('button',{name:'Approve exact preview'})).toBeVisible();expect(screen.queryByRole('button',{name:'Publish'})).toBeNull();expect(screen.queryByRole('combobox')).toBeNull();expect(view.container.querySelector('input[name="digest"]')).toHaveValue(report.run.digest);expect(screen.getByText('Fictional Former Employee')).toBeVisible();expect(screen.getByRole('link',{name:'Next'})).toHaveAttribute('href','?runId=fictional-run&offset=100');
});
it.each(Object.entries({en,ms,zh,ta,vi:viMessages,th}))('captures the actual mapping/re-tag review controls in %s at desktop/mobile sizes',async(locale,messages)=>{
 const view=render(<NextIntlClientProvider locale={locale} messages={messages}><main className="space-y-5 p-5"><OrganisationTaggingEditor options={options} today="2026-11-04" prepareAction={action}/><OrganisationTaggingReview report={report} decideAction={action} publishAction={action} retryAction={action}/></main></NextIntlClientProvider>);
 expect(view.container.querySelectorAll('table')).toHaveLength(2);await captureAiReviewScreenshots(aiReviewDomHtml(view.container),locale,'organisation-tagging','Actual reviewed organisation editor and frozen exact-run checker component; entirely fictional companies, independent Business Units and employees, inert action fixture; no authenticated/live data operation.','atelier');view.unmount();
},120000);
it('board bdaae643 revision 2: a proposal closed when the page was removed opens read-only, says it changed nothing, and cannot be decided or continued',()=>{
 const closed:OrganisationReport={...report,run:{...report.run,kind:'mapping',state:'closed',canApprove:false,canProcess:false}};
 for(const [locale,messages] of Object.entries({en,ms,zh,ta,vi:viMessages,th})){
  const view=render(<NextIntlClientProvider locale={locale} messages={messages}><OrganisationTaggingReview report={closed} decideAction={vi.fn()} publishAction={vi.fn()} retryAction={vi.fn()}/></NextIntlClientProvider>);
  expect(view.getByText(messages.organisationTagging.states.closed)).toBeVisible();
  expect(view.getByText(messages.organisationTagging.closedHint)).toBeVisible();
  expect(view.container.querySelector('form')).toBeNull();
  expect(view.container.querySelector('input[name="digest"]')).toBeNull();
  // The frozen rows stay as history.
  expect(view.getByText('Fictional Former Employee')).toBeVisible();
  view.unmount();
 }
});
it('board 87757bca: the doer sees Publish, or why it must wait while another change is still updating employees',()=>{
 const approved:OrganisationReport={...report,run:{...report.run,kind:'mapping',state:'approved',canApprove:false,canProcess:true}};
 for(const [locale,messages] of Object.entries({en,ms,zh,ta,vi:viMessages,th})){
  const view=render(<NextIntlClientProvider locale={locale} messages={messages}><OrganisationTaggingReview report={approved} decideAction={vi.fn()} publishAction={vi.fn()} retryAction={vi.fn()}/></NextIntlClientProvider>);
  expect(view.getByRole('button',{name:messages.organisationTagging.publish})).toBeVisible();
  expect(view.getByText(messages.organisationTagging.publishHint)).toBeVisible();
  view.unmount();
  const blocked=render(<NextIntlClientProvider locale={locale} messages={messages}><OrganisationTaggingReview report={{...approved,run:{...approved.run,publishBlocked:true}}} error={messages.organisationTagging.publication.refused.busy} decideAction={vi.fn()} publishAction={vi.fn()} retryAction={vi.fn()}/></NextIntlClientProvider>);
  expect(blocked.queryByRole('button',{name:messages.organisationTagging.publish})).toBeNull();
  expect(blocked.getByText(messages.organisationTagging.publishBlocked)).toBeVisible();
  // A refused Publish returns to the run with its message.
  expect(blocked.getByText(messages.organisationTagging.publication.refused.busy)).toBeVisible();
  blocked.unmount();
 }
});
it.each(Object.entries({en,ms,zh,ta,vi:viMessages,th}))('board 87757bca: the publication shows its progress, each failed employee with the reason and Retry failed employees in %s',(locale,messages)=>{
 const failures=[{employmentId:'fictional-moved',employee:'Fictional Moved Employee',employeeCode:'DEMO-009',company:'Fictional standalone employer',reason:'Moved to another company after the check'}];
 const base={attempt:1,startedAt:'2026-11-04T01:00:00Z',total:120,failures:[] as typeof failures,canRetry:false};
 const running:OrganisationReport={...report,run:{...report.run,kind:'mapping',state:'publishing',canApprove:false,canProcess:false,publication:{...base,status:'running',finishedAt:null,updated:40,failed:0}}};
 const view=render(<NextIntlClientProvider locale={locale} messages={messages}><OrganisationTaggingReview report={running} decideAction={vi.fn()} publishAction={vi.fn()} retryAction={vi.fn()}/></NextIntlClientProvider>);
 const pub=messages.organisationTagging.publication;
 expect(view.getByText(messages.organisationTagging.states.publishing)).toBeVisible();
 expect(view.getByRole('progressbar')).toHaveAttribute('aria-valuenow','40');
 expect(view.getByRole('progressbar')).toHaveAttribute('aria-valuemax','120');
 expect(view.queryByRole('button',{name:pub.retry})).toBeNull();
 expect(view.queryByRole('button',{name:messages.organisationTagging.publish})).toBeNull();
 view.unmount();
 const stopped:OrganisationReport={...report,run:{...report.run,kind:'mapping',state:'published',canApprove:false,canProcess:false,publication:{...base,status:'stopped',finishedAt:'2026-11-04T01:05:00Z',updated:119,failed:1,failures,canRetry:true}}};
 const done=render(<NextIntlClientProvider locale={locale} messages={messages}><main className="space-y-5 p-5"><OrganisationTaggingReview report={stopped} decideAction={action} publishAction={action} retryAction={action}/></main></NextIntlClientProvider>);
 expect(done.getByText(pub.status.stopped)).toBeVisible();
 expect(done.getByText(pub.failuresTitle)).toBeVisible();
 expect(done.getByText('Fictional Moved Employee')).toBeVisible();
 expect(done.getByText('Moved to another company after the check')).toBeVisible();
 expect(done.getByRole('button',{name:pub.retry})).toBeVisible();
 expect(done.container.querySelector('input[name="runId"]')).toHaveValue('fictional-run');
 done.unmount();
});
