/** Board 80728604 — the Rounding list on the pay item's own screen, and the calculation preview that follows it. RENDERED with the
 * shipping English catalogue. The screen's data owners, other child islands and actions are stubbed. Fictional data only. */
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {createElement,type ReactNode} from 'react';
import en from '../messages/en.json';

const text=(en as unknown as {payComponents:Record<string,string>}).payComponents;
const actions=vi.hoisted(()=>({draft:vi.fn(),preview:vi.fn(),search:vi.fn(),create:vi.fn(),update:vi.fn()}));
vi.mock('next/navigation',()=>({useRouter:()=>({refresh:vi.fn()})}));
vi.mock('next-intl/server',()=>({getTranslations:async()=>Object.assign((key:string)=>typeof text[key]==='string'?text[key]:key,{has:()=>true})}));
vi.mock('next/link',()=>({default:({children,...props}:{children:ReactNode})=>createElement('a',props,children)}));
vi.mock('../components/ui',async()=>({
 ...await vi.importActual<typeof import('../components/ui')>('../components/ui'),
 Card:({children,...props}:{children:ReactNode})=>createElement('section',props,children),
 ErrorBanner:()=>null,
 Field:({label,children}:{label:ReactNode;children:ReactNode})=>createElement('label',null,createElement('span',null,label),children),
 PageHeader:({title}:{title:ReactNode})=>createElement('h1',null,title),
 btnGhost:'ghost',btnPrimary:'primary',inputCls:'input',pageWideCls:'wide',
}));
vi.mock('../components/ui/action-button',()=>({ActionButton:({children,actionKind:_kind,...props}:{children:ReactNode;actionKind?:string})=>createElement('button',props,children)}));
vi.mock('../lib/authz',()=>({requireAdmin:async()=>({tenantId:'fixture-tenant',userId:'fixture-user'})}));
vi.mock('../packs/payroll/service',()=>({payComponentCompanyChoices:async()=>({companies:[],canEditAll:true})}));
vi.mock('../core/entitlements',()=>({isModuleEnabled:()=>false}));
vi.mock('../core/pay-components',async()=>({listPayComponents:async()=>[],listPayRulePreviewCandidates:async()=>[],PAY_DISPLAY_CATEGORIES:[],
 ROUNDING_METHODS:(await vi.importActual<typeof import('../lib/pay-item-rounding')>('../lib/pay-item-rounding')).ROUNDING_METHODS}));
vi.mock('../localization/registry',()=>({packFor:()=>undefined}));
vi.mock('../lib/pay-component-contract',()=>({
 PAY_COMPONENT_DEFAULTS:{kind:'allowance',orpUnpaidLeave:false,roundingMethod:'none',prorates:false,includedInEpf:false,epfBonus2012:false,includedInSocsoEis:false,includedInPcb:false,includedInHrdfBase:false},
 payCalculationStatus:()=>'calculationPending',payComponentOvertimeDefault:()=>false,payComponentEaDefault:()=>null,
}));
vi.mock('../app/admin/pay-components/company-applicability',()=>({CompanyApplicability:()=>null}));
vi.mock('../app/admin/pay-components/formula-options',()=>({readPayItemFormulaOptions:async()=>[]}));
vi.mock('../app/admin/pay-components/orp-config',()=>({OrpConfig:()=>null}));
vi.mock('../app/admin/pay-components/statutory-config',()=>({StatutoryConfig:()=>null}));
vi.mock('../app/admin/pay-components/actions',()=>({createComponentAction:actions.create,updateComponentAction:actions.update,draftPayRuleAction:actions.draft,previewPayRuleAction:actions.preview,searchPreviewEmployeesAction:actions.search}));
import {ComponentForm} from '../app/admin/pay-components/component-form';
import {PayRuleEditor} from '../app/admin/pay-components/pay-rule-editor';

const row=(over:Record<string,unknown>={})=>({
 id:'pc-site',code:'SITE_FIC',name:'Site allowance (fictional)',label:'Site allowance',description:null,kind:'allowance',displayCategory:null,
 archivedAt:null,pendingInputKind:null,appliedCompanyIds:null,eaFormLine:null,roundingMethod:'none',prorates:false,rule:null,
 includedInEpf:false,includedInSocsoEis:false,includedInPcb:false,includedInHrdfBase:false,isNonPayable:false,epfBonus2012:false,
 orpOvertime:false,orpUnpaidLeave:false,...over,
}) as never;
const rounding=()=>document.querySelector('select[name="roundingMethod"]') as HTMLSelectElement;
// The employee search always answers with a list. The form asks for it after 250 ms, so a slow run reaches it too.
beforeEach(()=>{for(const action of Object.values(actions))action.mockReset();actions.search.mockResolvedValue([]);});
afterEach(cleanup);
const shown=async(props:Parameters<typeof ComponentForm>[0])=>render(<NextIntlClientProvider locale="en" messages={en}>{await ComponentForm(props)}</NextIntlClientProvider>);

describe('80728604 · the Rounding list of a pay item',()=>{
 it('offers the six methods in the order of the approved sketch, and starts a new item on Exact',async()=>{
  await shown({component:null,aiEnabled:false});
  expect([...rounding().options].map(option=>[option.value,option.text])).toEqual([
   ['none','Exact (no rounding)'],['nearest_cent','Nearest cent'],['nearest_5_cents','Nearest 5 Cents'],['nearest','Nearest RM'],['up','Round up (RM)'],['down','Round down (RM)']]);
  expect(rounding().value).toBe('none');
 });
 it.each(['none','nearest_cent','nearest_5_cents','nearest','up','down'])('shows the saved method %s',async method=>{
  await shown({component:row({roundingMethod:method}),aiEnabled:false});
  expect(rounding().value).toBe(method);
 });
});

describe('80728604 · the calculation preview on the pay item',()=>{
 it('previews with the Rounding chosen on the form, and asks again when it changes',async()=>{
  const employee={employmentId:'10000000-0000-4000-8000-000000000001',name:'Fictional Employee',employeeCode:'FIXTURE'},t=en.payRule;
  const result=(amount:number)=>({ok:true,amount,scope:{basic:2467.5,days:20,hours:160},inputs:[],zeroDivisor:null,steps:[]});
  actions.preview.mockResolvedValueOnce(result(12.33)).mockResolvedValueOnce(result(12.35));
  render(<NextIntlClientProvider locale="en" messages={en}><form aria-label="Pay item">
   <select name="roundingMethod" aria-label="Rounding" defaultValue="none"><option value="none">Exact</option><option value="nearest_5_cents">5</option></select>
   <PayRuleEditor code="SITE_FIC" kind="allowance" prorates={false} rule={{kind:'percent_of',base:'basic',pct:0.5}} aiEnabled={false} payItems={[]} previewEmployees={[employee]}/>
  </form></NextIntlClientProvider>);
  fireEvent.click(screen.getByRole('button',{name:t.previewRun}));
  await screen.findByText(/^RM\s*12\.33$/);
  expect(actions.preview).toHaveBeenLastCalledWith(expect.objectContaining({roundingMethod:'none',rule:{kind:'percent_of',base:'basic',pct:0.5}}));
  fireEvent.change(screen.getByLabelText('Rounding'),{target:{value:'nearest_5_cents'}});
  await waitFor(()=>expect(screen.getByRole('button',{name:t.previewRun})).not.toBeDisabled());
  fireEvent.click(screen.getByRole('button',{name:t.previewRun}));
  await screen.findByText(/^RM\s*12\.35$/);
  expect(actions.preview).toHaveBeenLastCalledWith(expect.objectContaining({roundingMethod:'nearest_5_cents'}));
 });
});
