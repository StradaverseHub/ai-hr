/** Board 9f9e4adb — the Payroll Deduction cards of a Schedule Group and the attendance lines of Payroll Transaction Entry, drawn by a
 * real engine (jsdom computes no layout), at 1440 and 375 px and in six languages:
 *   · choosing an item, a method, Absent and its item moves no field by half a pixel;
 *   · nothing is cut off or wider than the page, and every text is readable where it stands;
 *   · Save is reached and used with the keyboard alone;
 *   · the approved pictures, printed for whoever reviews the run (`DEDUCTION_PREVIEW {json}`).
 * What the cards say and send is test/schedule-payroll-deduction-9f9e4adb.dom.test.tsx. All names are invented. */
import {afterEach,describe,expect,it,vi} from 'vitest';
import {page,userEvent} from 'vitest/browser';
import {act,cleanup,render,screen,waitFor,within} from '@testing-library/react';
import {NextIntlClientProvider,createTranslator} from 'next-intl';
import type {SessionContext} from '../db/client';
import type {AttendanceRuleView} from '../core/attendance-rule';
import type {AttendanceDeductionSettings} from '../packs/attendance/service';

const h=vi.hoisted(()=>({deduction:null as unknown,catalog:{locale:'en',messages:null as unknown},panel:vi.fn(),save:vi.fn()}));
vi.mock('next/navigation',()=>({useRouter:()=>({push:vi.fn(),replace:vi.fn(),refresh:vi.fn()}),usePathname:()=>'/admin/attendance/schedule/group/edit',useSearchParams:()=>new URLSearchParams()}));
// A CommonJS module of Next that this browser build cannot take a named export from; no save here redirects.
vi.mock('next/dist/client/components/redirect-error',()=>({isRedirectError:()=>false}));
vi.mock('next-intl/server',()=>({getTranslations:async(namespace:string)=>createTranslator({locale:h.catalog.locale,messages:h.catalog.messages as never,namespace:namespace as never})}));
vi.mock('../core/schedule-group-controls',()=>({scheduleGroupControls:async()=>({label:null,dutyRosterControl:false,revisions:[]})}));
vi.mock('../core/roster',()=>({listShiftsForTenant:async()=>[]}));
vi.mock('../packs/attendance/service',()=>({getScheduleRotation:async()=>({versions:[],memberships:[],revision:'r1'}),legacyOvertimePatternIdForRule:async()=>null,workingShiftSchedule:()=>({normalMinutes:480,shiftEnd:'18:00'}),attendanceDeductionSettings:async()=>h.deduction}));
vi.mock('../app/admin/attendance/schedule/overtime-setting-props',()=>({scheduleOvertimeSettingProps:async()=>({fields:null,own:[]}),overtimeSwitchView:async()=>null}));
vi.mock('../app/admin/attendance/schedule/overtime-rules-switch',()=>({OvertimeRulesSwitch:()=>null}));
vi.mock('../app/admin/attendance-policy/rules/rule-form',()=>({RuleForm:()=>null}));
vi.mock('../components/schedule-rotation-editor',()=>({ScheduleRotationEditor:()=>null,StepMark:()=>null}));
vi.mock('../app/admin/attendance/schedule/actions',()=>({saveScheduleGroupAttendanceAction:h.save,saveScheduleGroupControlAction:vi.fn(),saveScheduleGroupAllowedShiftsAction:vi.fn(),saveScheduleGroupWeekAction:vi.fn(),saveScheduleGroupOvertimeSettingAction:vi.fn()}));
vi.mock('../app/payroll/transactions/individual/actions',()=>({fetchEmployeeTxnPanelAction:h.panel,fetchEmployeeDailyRateBasisAction:async()=>null,fetchBatchImpactAction:async()=>null,fetchTxnDetailAction:async()=>null,
 previewTxnAmountAction:async()=>({ok:true,derived:false}),previewTxnAmountsAction:async()=>({ok:true,derived:false}),createIndividualTxnAction:vi.fn(),createIndividualTxnDayGridAction:vi.fn(),updateIndividualTxnAction:vi.fn(),deleteIndividualTxnAction:vi.fn()}));

import '../app/globals.css';
import '../app/atelier.css';
import en from '../messages/en.json';import ms from '../messages/ms.json';import ta from '../messages/ta.json';import th from '../messages/th.json';import vi_ from '../messages/vi.json';import zh from '../messages/zh.json';
import {ORGANISATION_NAME_DEFAULTS,fillOrganisationCatalog} from '../lib/organisation-names';
import {ScheduleGroupSections} from '../app/admin/attendance/schedule/group-sections';
import {TxnWorkspace} from '../app/payroll/transactions/individual/txn-workspace';
import {NO_DEDUCTION,SAVED_DEDUCTION,transactionPanel} from './helpers/attendance-deduction-view';

const RAW={en,ms,ta,th,vi:vi_,zh} as const;type Locale=keyof typeof RAW;const LOCALES=Object.keys(RAW) as Locale[];
const catalog=(locale:Locale)=>fillOrganisationCatalog(RAW[locale],ORGANISATION_NAME_DEFAULTS[locale]) as typeof en;
const address=window.location.href;
afterEach(async()=>{cleanup();window.history.replaceState(null,'',address);document.documentElement.removeAttribute('data-ui-theme');document.body.style.margin='';await page.viewport(1280,720);h.save.mockReset();});

const rule={id:'group',tenantId:'tenant',companyId:null,label:null,dutyRosterControl:false,description:null,createdAt:new Date('2026-01-01'),updatedAt:new Date('2026-01-01'),name:'Standard',isDefault:true,status:'active',
 weeklyPattern:[1,2,3,4,5],halfPattern:[],offPattern:[],lateGracePeriodMinutes:5,lateAfterMinutes:15,lateDeductMinutes:30,includeGraceInLateness:false,earlyGracePeriodMinutes:5,earlyAfterMinutes:15,earlyDeductMinutes:30,includeGraceInEarlyOut:false,
 applyToEarlyOt:false,applyDeductions:false,deductionsEffectiveFrom:null,otRows:[]} satisfies AttendanceRuleView;
/** The page's own column: 1440 px less the side menu and the margins of the app. */
const COLUMN={1440:1136,375:343} as const;type Width=keyof typeof COLUMN;
async function screenOf(locale:Locale,width:Width,node:React.ReactNode){
 await page.viewport(width,1000);document.documentElement.setAttribute('data-ui-theme','atelier');document.body.style.margin='0';
 await act(async()=>{render(<NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={catalog(locale)}><main data-testid="page" style={{boxSizing:'border-box',width:COLUMN[width]+32,padding:16}}>{node}</main></NextIntlClientProvider>);});
}
async function settings(locale:Locale,width:Width,mode:'view'|'edit',deduction:AttendanceDeductionSettings){
 h.deduction=deduction;h.catalog={locale,messages:catalog(locale)};
 await screenOf(locale,width,await ScheduleGroupSections({s:{} as SessionContext,rule,rules:[rule],mode,savedSection:'attendance'}));
 await waitFor(()=>expect(screen.getByRole('tabpanel')).toContainElement(cards()));
}
async function transactions(locale:Locale,width:Width){
 h.panel.mockResolvedValue(transactionPanel());
 await screenOf(locale,width,<TxnWorkspace employees={[{employmentId:'e1',name:'Fictional Worker One',employeeCode:'FX-0001',department:'Operations',departmentId:'d1',businessUnit:null,businessUnitId:null,position:'Engineer',company:'Fictional Alpha',companyId:'c1',status:'active'}]}
  batches={[]} companies={[{id:'c1',name:'Fictional Alpha',currency:'MYR'}]} payItems={[]} payrollCycles={[]} processHref="/payroll" requireComponent={false} currentPeriod="2026-12" panelDefaultOpen panelCookieKey="k"/>);
 await userEvent.click(await screen.findByRole('button',{name:/Fictional Worker One/}));await screen.findByText('Staff Loan');
}
const cards=()=>document.querySelector<HTMLElement>('[data-payroll-deduction]')!,field=<T extends HTMLElement=HTMLInputElement>(name:string)=>cards().querySelector<T>(`[name="${name}"]`)!;
/** Where every field, label, heading and button stands on the page, however far the browser scrolled to reach one. A label is named
 * without its required mark, which comes and goes with the box. */
const places=()=>Object.fromEntries([...screen.getByTestId('page').querySelectorAll('input:not([type="hidden"]),select,button,h2,h3,label,p,[data-payroll-deduction-card]')].map((el,i)=>{const r=el.getBoundingClientRect();
 return [`${i} ${el.tagName} ${el.getAttribute('name')??el.getAttribute('data-payroll-deduction-card')??el.textContent?.replaceAll('*','').slice(0,30)}`,!el.getClientRects().length?'not shown':[r.left+window.scrollX,r.top+window.scrollY,r.width,r.height].map(n=>Math.round(n*2)/2).join(' ')];}));
const fits=(root:HTMLElement,width:number)=>{
 expect(document.documentElement.scrollWidth,'the page does not scroll across').toBeLessThanOrEqual(width);
 for(const el of root.querySelectorAll<HTMLElement>('p,label,h2,h3,li,select,input:not([type="hidden"]),span')){const r=el.getBoundingClientRect();if(!r.width||el.closest('details:not([open])')||el.closest('.overflow-auto,.overflow-x-auto,.sr-only'))continue;
  expect(r.right,`${el.tagName} ${el.textContent?.slice(0,40)}`).toBeLessThanOrEqual(root.getBoundingClientRect().right+0.5);}
};

describe('9f9e4adb · the form holds still',()=>{
 it.each(LOCALES.flatMap(locale=>([1440,375] as const).map(width=>[locale,width] as const)))('%s at %i px',async(locale,width)=>{
  await settings(locale,width,'edit',NO_DEDUCTION);fits(cards(),width);const before=places();
  const step=async(work:()=>Promise<unknown>)=>{await work();expect(places()).toEqual(before);};
  await step(()=>userEvent.selectOptions(field('payrollDeductionItem'),'item-late'));
  await step(()=>userEvent.click(cards().querySelector<HTMLElement>('input[value="late_in_early_out"]')!));
  await step(()=>userEvent.click(field('payrollDeductionAbsent')));
  await step(()=>userEvent.selectOptions(field('payrollDeductionAbsentItem'),'item-absent'));
  await step(()=>userEvent.click(field('payrollDeductionAbsent')));
  await step(()=>userEvent.selectOptions(field('payrollDeductionItem'),''));
 });
 it('is filled in and saved with the keyboard alone',async()=>{
  await settings('en',1440,'edit',NO_DEDUCTION);act(()=>field<HTMLSelectElement>('payrollDeductionItem').focus());
  await userEvent.selectOptions(field('payrollDeductionItem'),'item-late');
  const reached=async(name:string)=>{for(let n=0;n<12&&document.activeElement?.getAttribute('name')!==name;n++)await userEvent.keyboard('{Tab}');expect(document.activeElement).toHaveAttribute('name',name);};
  await reached('payrollDeductionMethod');await userEvent.keyboard(' ');await reached('payrollDeductionAbsent');await userEvent.keyboard(' ');await reached('payrollDeductionAbsentItem');await userEvent.selectOptions(field('payrollDeductionAbsentItem'),'item-absent');
  const button=within(field('payrollDeductionEditor').closest('form')!).getByRole('button',{name:en.scheduleGroupEditor.saveAttendance});act(()=>button.focus());await userEvent.keyboard('{Enter}');
  await waitFor(()=>expect(h.save).toHaveBeenCalledTimes(1));const data=h.save.mock.calls[0][0] as FormData;
  expect(['payrollDeductionItem','payrollDeductionMethod','payrollDeductionAbsent','payrollDeductionAbsentItem'].map(name=>data.get(name))).toEqual(['item-late','late_in','on','item-absent']);
 });
});

describe('9f9e4adb · it fits',()=>{
 it.each(LOCALES)('%s: what is saved, and the lines from attendance, at 375 px',async locale=>{
  await settings(locale,375,'view',SAVED_DEDUCTION);fits(cards(),375);cleanup();
  await transactions(locale,375);await userEvent.click(within(screen.getByText('Late and Early Out Deduction').closest('tr')!).getByRole('button',{name:catalog(locale).payroll.transactions.individual.view}));
  const days=await waitFor(()=>{const found=document.querySelector<HTMLElement>('[data-attendance-line-days]');expect(found).not.toBeNull();return found!;});fits(days,375);
 });
});

/** The approved pictures, as the real engine draws them. The engine shrinks a window that is taller than its own, so each picture is one
 * card, or one row of cards, that can be read. */
describe('the pictures',()=>{
 const shot=async(name:string,element:HTMLElement,height=Math.ceil(element.getBoundingClientRect().height)+8)=>{
  await page.viewport(window.innerWidth,height);element.scrollIntoView();
  const image=await page.screenshot({element,path:`../.vitest-attachments/9f9e4adb-${name}.png`,animations:'disabled',scale:'css',base64:true});
  console.info('DEDUCTION_PREVIEW '+JSON.stringify({name:`9f9e4adb-${name}`,png:image.base64}));
 };
 const settingsShots=async(name:string,width:Width)=>{
  await shot(name,cards());if(width===1440)return;
  for(const card of cards().querySelectorAll<HTMLElement>('[data-payroll-deduction-card]'))await shot(`${name}-${card.dataset.payrollDeductionCard}`,card);
 };
 it.each([[1440,'en'],[375,'en'],[1440,'ta'],[375,'ta']] as const)('the settings at %i px, %s',async(width,locale)=>{
  await settings(locale,width,'edit',SAVED_DEDUCTION);await shot(`settings-page-${width}-${locale}`,screen.getByTestId('page'));await settingsShots(`settings-edit-${width}-${locale}`,width);cleanup();
  await settings(locale,width,'view',SAVED_DEDUCTION);await settingsShots(`settings-view-${width}-${locale}`,width);cleanup();
  await settings(locale,width,'edit',NO_DEDUCTION);await settingsShots(`settings-new-${width}-${locale}`,width);
 });
 it.each([[1440,'en'],[375,'en'],[1440,'ta'],[375,'ta']] as const)('the transactions at %i px, %s',async(width,locale)=>{
  await transactions(locale,width);await shot(`transactions-${width}-${locale}`,screen.getByTestId('page'));
  const line=screen.getByText('Late and Early Out Deduction').closest('tr')!;await shot(`transaction-list-${width}-${locale}`,line.closest('table')!.parentElement!);
  await userEvent.click(within(line).getByRole('button',{name:catalog(locale).payroll.transactions.individual.view}));
  await page.viewport(width,1000);const dialog=await screen.findByRole('dialog');await shot(`opened-line-${width}-${locale}`,dialog,1000);
  await shot(`opened-line-days-${width}-${locale}`,dialog.querySelector<HTMLElement>('[data-attendance-line-days]')!,1000);
 });
});
