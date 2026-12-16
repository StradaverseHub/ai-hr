/** Board 6b7f4edf — the Alliance Bank file settings on the Bank Account tab, rendered with the real company panel in six
 * locales. Fictional data; rendered fixture evidence, not bank acceptance. */
import {describe,it,expect,vi,afterEach} from 'vitest';
import {render,cleanup} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import {CompanyPanel,type PanelCompany,type PanelBankProfile} from '../components/company-panel';
import {aiReviewDomHtml,captureAiReviewScreenshots} from './helpers/ai-review-screenshots';
import en from '../messages/en.json';import ms from '../messages/ms.json';import zh from '../messages/zh.json';import viLocale from '../messages/vi.json';import ta from '../messages/ta.json';import th from '../messages/th.json';
vi.mock('next/navigation',()=>({useRouter:()=>({refresh(){},push(){},replace(){}}),usePathname:()=>'/admin/organization/fictional',useSearchParams:()=>new URLSearchParams()}));
const company:PanelCompany={id:'fictional-company',name:'Fictional Manufacturing Sdn Bhd',country:'MY',currency:'MYR',registrationNo:null,companyLabel:'FICT',industry:null,website:null,businessType:null,addressLine1:null,addressLine2:null,addressLine3:null,city:null,state:null,addressCountry:null,postcode:null,phone:null,fax:null,archivedAt:null,deleteBlockedBy:null,canDelete:true,parentId:null,hasLogo:false,defaultPayrollCycle:'Monthly'};
const base:PanelBankProfile={id:'fictional-alliance',bank:'alliance_bank',corporateId:'FICTIONAL',debitAccountNo:'142081213456789',orgName:company.name,txnType:'IBG',accountLabel:'Fictional Alliance account',accountName:company.name,accountType:null,branch:null,swiftCode:null,currency:'MYR',isPrimary:true,maybankPaymentSettings:null};
const noop=async()=>{};
const actions={saveGeneralTab:async()=>({ok:true,saved:[]}),updateCompany:noop,archiveCompany:noop,deleteCompany:noop,setParent:noop,setStatutory:noop,setStatutoryAuthority:noop,removeStatutoryAuthority:noop,setCompanyLogo:noop,removeCompanyLogo:noop,updateCompanyDefaultCycle:noop,setBankProfile:noop,removeBankProfile:noop};
afterEach(cleanup);
const panel=(locale:string,messages:Record<string,unknown>,profile:PanelBankProfile,errors:unknown[])=>render(<NextIntlClientProvider locale={locale} messages={messages} timeZone="Asia/Kuala_Lumpur" onError={error=>errors.push(error)}><CompanyPanel company={company} companies={[{id:company.id,name:company.name}]} statutory={null} bankProfiles={[profile]} initialTab="bank" actions={actions as never}/></NextIntlClientProvider>);
describe('Alliance Bank file settings (6b7f4edf)',()=>{
 for(const [locale,messages]of Object.entries({en,ms,zh,vi:viLocale,ta,th}))it(locale+' shows each category separately, every one offering Text and Excel',async()=>{
  const errors:unknown[]=[];const {container}=panel(locale,messages,base,errors);
  const fieldset=container.querySelector('fieldset[data-alliance-settings]');expect(fieldset).not.toBeNull();
  expect(fieldset!.querySelector('legend')?.textContent).toBe(messages.alliancePayment.settings);
  expect(fieldset!.querySelector<HTMLSelectElement>('select[name="allianceSalaryFileType"]')?.value).toBe('bp');
  const select=(category:string)=>fieldset!.querySelector<HTMLSelectElement>('select[name="allianceFormat_'+category+'"]')!;
  for(const category of ['salary','kwsp','socso','eis','lhdn','zakat']){
   expect(select(category).disabled).toBe(false);expect(select(category).value).toBe('text');
   expect([...select(category).options].map(option=>[option.value,option.disabled])).toEqual([['',false],['text',false],['excel',false]]);
   expect(select(category).options[0].textContent).toBe(messages.alliancePayment.output_off);
  }
  expect(fieldset!.textContent).not.toMatch(/waiting/i);
  expect(fieldset!.querySelector<HTMLInputElement>('input[name="allianceDescription"]')?.maxLength).toBe(20);
  expect(fieldset!.querySelector<HTMLInputElement>('input[name="requirePayeeIdCheck"]')?.checked).toBe(false);
  expect(container.querySelector('input[name="maybankSettingsPresent"]')).toBeNull();
  expect(errors).toEqual([]);
  // aiReviewDomHtml keeps the live select values (the Alliance bank, each category's output) in the captured page.
  await captureAiReviewScreenshots(aiReviewDomHtml(container),locale,'alliance-settings','Real company panel; fictional values; Alliance settings defaults; no bank upload or installed journey');
 },120000);
 it('shows the saved choices of this account',()=>{
  const errors:unknown[]=[];const {container}=panel('en',en,{...base,requirePayeeIdCheck:true,alliancePaymentSettings:{version:1,salaryFileType:'sbp',description:'WAGES',formats:{salary:'text',kwsp:'excel',socso:null,eis:'excel',lhdn:null,zakat:'text'}}},errors);
  expect(container.querySelector<HTMLSelectElement>('select[name="allianceSalaryFileType"]')?.value).toBe('sbp');
  expect(['salary','kwsp','socso','eis','lhdn','zakat'].map(category=>container.querySelector<HTMLSelectElement>('select[name="allianceFormat_'+category+'"]')?.value)).toEqual(['text','excel','','excel','','text']);
  expect(container.querySelector<HTMLInputElement>('input[name="allianceDescription"]')?.value).toBe('WAGES');
  expect(container.querySelector<HTMLInputElement>('input[name="requirePayeeIdCheck"]')?.checked).toBe(true);
  expect(errors).toEqual([]);
 });
});
