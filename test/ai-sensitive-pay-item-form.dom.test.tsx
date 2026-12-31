/** AI-native S6b — "Keep this pay item's name from the AI", RENDERED on the pay item's own edit screen
 * (app/admin/pay-components/component-form.tsx) with the shipping English catalogue. The screen's data owners, child
 * islands and actions are stubbed: only the Basic Information card and its new box are under test.
 *  - editing: the box shows the stored mark (an unread mark ticked) and carries the `aiSensitivity=1` marker;
 *  - creating or copying: no box and no marker, because a new pay item starts sensitive (the column default).
 * Fictional data only. */
import {cleanup,render,screen} from '@testing-library/react';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {createElement,type ReactNode} from 'react';
import en from '../messages/en.json';

const text=(en as unknown as {payComponents:Record<string,string>}).payComponents;
vi.mock('next-intl/server',()=>({getTranslations:async()=>Object.assign((key:string,values?:Record<string,unknown>)=>{
 let out=typeof text[key]==='string'?text[key]:key;
 for(const [name,value] of Object.entries(values??{}))out=out.replaceAll('{'+name+'}',String(value));
 return out;
},{has:()=>true})}));
vi.mock('next/link',()=>({default:({children,...props}:{children:ReactNode})=>createElement('a',props,children)}));
vi.mock('../components/ui',()=>({
 Card:({children,...props}:{children:ReactNode})=>createElement('section',props,children),
 ErrorBanner:()=>null,
 Field:({label,children}:{label:ReactNode;children:ReactNode})=>createElement('div',null,createElement('span',null,label),children),
 PageHeader:({title}:{title:ReactNode})=>createElement('h1',null,title),
 btnGhost:'ghost',btnPrimary:'primary',inputCls:'input',pageWideCls:'wide',
}));
vi.mock('../components/ui/action-button',()=>({ActionButton:({children,actionKind:_kind,...props}:{children:ReactNode;actionKind?:string})=>createElement('button',props,children)}));
vi.mock('../lib/authz',()=>({requireAdmin:async()=>({tenantId:'fixture-tenant',userId:'fixture-user'})}));
vi.mock('../packs/payroll/service',()=>({payComponentCompanyChoices:async()=>({companies:[],canEditAll:true})}));
vi.mock('../core/entitlements',()=>({isModuleEnabled:()=>false}));
vi.mock('../core/pay-components',()=>({listPayComponents:async()=>[],listPayRulePreviewCandidates:async()=>[],PAY_DISPLAY_CATEGORIES:[],ROUNDING_METHODS:[]}));
vi.mock('../core/pay-rule',()=>({isStatutoryComponent:()=>false}));
vi.mock('../localization/registry',()=>({packFor:()=>undefined}));
vi.mock('../lib/pay-component-contract',()=>({
 PAY_COMPONENT_DEFAULTS:{kind:'allowance',orpUnpaidLeave:false,roundingMethod:'none',prorates:false,includedInEpf:false,epfBonus2012:false,includedInSocsoEis:false,includedInPcb:false,includedInHrdfBase:false},
 payCalculationStatus:()=>'calculationPending',payComponentOvertimeDefault:()=>false,payComponentEaDefault:()=>null,
}));
vi.mock('../app/admin/pay-components/company-applicability',()=>({CompanyApplicability:()=>null}));
vi.mock('../app/admin/pay-components/formula-options',()=>({readPayItemFormulaOptions:async()=>[]}));
vi.mock('../app/admin/pay-components/orp-config',()=>({OrpConfig:()=>null}));
vi.mock('../app/admin/pay-components/orp-draft',()=>({OrpDraftProvider:({children}:{children:ReactNode})=>children}));
vi.mock('../app/admin/pay-components/pay-rule-editor',()=>({PayRuleEditor:()=>null}));
vi.mock('../app/admin/pay-components/statutory-config',()=>({StatutoryConfig:()=>null}));
vi.mock('../app/admin/pay-components/actions',()=>({createComponentAction:vi.fn(),updateComponentAction:vi.fn()}));
import {ComponentForm} from '../app/admin/pay-components/component-form';

afterEach(cleanup);
const row=(over:Record<string,unknown>={})=>({
 id:'pc-zakat',code:'ZAKAT_FIC',name:'Zakat (fictional)',label:'Zakat',description:null,kind:'deduction',displayCategory:null,
 archivedAt:null,pendingInputKind:null,appliedCompanyIds:null,eaFormLine:null,roundingMethod:'none',prorates:false,rule:null,
 includedInEpf:false,includedInSocsoEis:false,includedInPcb:false,includedInHrdfBase:false,isNonPayable:false,epfBonus2012:false,
 orpOvertime:false,orpUnpaidLeave:false,...over,
}) as never;
const markers=()=>document.querySelectorAll('input[type="hidden"][name="aiSensitivity"][value="1"]').length;

describe('S6b · the pay item edit screen',()=>{
 it('labels and explains the box, shows the stored mark and carries the marker',async()=>{
  expect(text.aiSensitiveLabel?.trim()).toBeTruthy();expect(text.aiSensitiveHelp?.trim()).toBeTruthy();
  render(await ComponentForm({component:row({aiSensitive:false}),aiEnabled:false}));
  const box=screen.getByRole('checkbox',{name:text.aiSensitiveLabel}) as HTMLInputElement;
  expect(box.name).toBe('aiSensitive');expect(box.checked).toBe(false);
  expect(box.closest('form')).toBe(document.querySelector('form'));
  expect(screen.getByText(text.aiSensitiveHelp)).toBeTruthy();
  expect(markers()).toBe(1);
 });
 it('shows a sensitive and an unread mark ticked',async()=>{
  for(const component of [row({aiSensitive:true}),row()]){
   render(await ComponentForm({component,aiEnabled:false}));
   expect((screen.getByRole('checkbox',{name:text.aiSensitiveLabel}) as HTMLInputElement).checked).toBe(true);
   cleanup();
  }
 });
 it('offers no box when creating or copying: a new pay item starts sensitive',async()=>{
  for(const props of [{component:null,aiEnabled:false},{component:row({aiSensitive:false}),aiEnabled:false,copy:true}]){
   render(await ComponentForm(props));
   expect(screen.queryByRole('checkbox',{name:text.aiSensitiveLabel})).toBeNull();
   expect(document.querySelector('input[name="aiSensitive"]')).toBeNull();
   expect(markers()).toBe(0);
   cleanup();
  }
 });
});
