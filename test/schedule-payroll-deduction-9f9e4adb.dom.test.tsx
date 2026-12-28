/** Board 9f9e4adb — the Attendance tab of a Schedule Group and Payroll Transaction Entry, rendered: what is offered, what the form
 * sends, what somebody who may only view sees, and that a line from attendance cannot be edited. Where things stand on the page, and
 * that nothing moves, is test/schedule-payroll-deduction-9f9e4adb.browser.test.tsx. All names are invented. */
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {NextIntlClientProvider,createTranslator} from 'next-intl';
import type {SessionContext} from '../db/client';
import type {AttendanceRuleView} from '../core/attendance-rule';
import type {AttendanceDeductionSettings} from '../packs/attendance/service';
import en from '../messages/en.json';import ms from '../messages/ms.json';import ta from '../messages/ta.json';import th from '../messages/th.json';import viMessages from '../messages/vi.json';import zh from '../messages/zh.json';
import {NO_DEDUCTION,SAVED_DEDUCTION,transactionPanel} from './helpers/attendance-deduction-view';

const h=vi.hoisted(()=>({deduction:null as unknown,catalog:{locale:'en',messages:null as unknown},save:vi.fn(),panel:vi.fn(),remove:vi.fn()}));
vi.mock('next/navigation',()=>({useRouter:()=>({push:vi.fn(),replace:vi.fn(),refresh:vi.fn()}),usePathname:()=>'/admin/attendance/schedule/group/edit',useSearchParams:()=>new URLSearchParams()}));
vi.mock('next-intl/server',()=>({getTranslations:async(namespace:string)=>createTranslator({locale:h.catalog.locale,messages:h.catalog.messages as never,namespace:namespace as never,onError:error=>{throw error;}})}));
vi.mock('../core/schedule-group-controls',()=>({scheduleGroupControls:async()=>({label:null,dutyRosterControl:false,revisions:[]})}));
vi.mock('../core/roster',()=>({listShiftsForTenant:async()=>[]}));
vi.mock('../packs/attendance/service',()=>({getScheduleRotation:async()=>({versions:[],memberships:[],revision:'r1'}),legacyOvertimePatternIdForRule:async()=>null,workingShiftSchedule:()=>({normalMinutes:480,shiftEnd:'18:00'}),
 attendanceDeductionSettings:async()=>h.deduction,scheduleGroupOvertimeSetting:async()=>({companies:[],saved:null,startsOn:'2030-01-02',scheduled:[],withoutPattern:[],used:false,own:[],token:'0'.repeat(64)}),
 overtimeRulesSwitchView:async()=>null,OvertimeRulesSwitchRefused:class extends Error{}}));
vi.mock('../app/admin/attendance-policy/rules/rule-form',()=>({RuleForm:()=>null}));
vi.mock('../app/admin/attendance-policy/rule-actions',()=>({createAttendanceRuleAction:vi.fn(),updateAttendanceRuleAction:vi.fn(),saveScheduleGroupGeneralAction:vi.fn()}));
vi.mock('../app/admin/attendance/schedule/overtime-switch-actions',()=>({startOvertimeRulesCheckAction:vi.fn(),acceptOvertimeRulesDifferencesAction:vi.fn(),switchOvertimeRulesAction:vi.fn()}));
vi.mock('../components/schedule-rotation-editor',()=>({ScheduleRotationEditor:()=>null,StepMark:()=>null}));
vi.mock('../app/admin/attendance/schedule/actions',()=>({saveScheduleGroupAttendanceAction:h.save,saveScheduleGroupOvertimeAction:vi.fn(),saveScheduleGroupControlAction:vi.fn(),saveScheduleGroupAllowedShiftsAction:vi.fn(),saveScheduleGroupWeekAction:vi.fn(),saveScheduleGroupOvertimeSettingAction:vi.fn()}));
vi.mock('../app/payroll/transactions/individual/actions',()=>({fetchEmployeeTxnPanelAction:h.panel,fetchEmployeeDailyRateBasisAction:async()=>null,fetchBatchImpactAction:async()=>null,fetchTxnDetailAction:async()=>null,
 previewTxnAmountAction:async()=>({ok:true,derived:false}),previewTxnAmountsAction:async()=>({ok:true,derived:false}),createIndividualTxnAction:vi.fn(),createIndividualTxnDayGridAction:vi.fn(),updateIndividualTxnAction:vi.fn(),deleteIndividualTxnAction:h.remove}));

import {ScheduleGroupSections} from '../app/admin/attendance/schedule/group-sections';
import {TxnWorkspace} from '../app/payroll/transactions/individual/txn-workspace';
import {AttendanceSettingsNavigation} from '../components/attendance-settings-navigation';
import {__resetUnsavedGuards,hasUnsavedChanges} from '../lib/unsaved-changes';

const rule={id:'group',tenantId:'tenant',companyId:null,label:null,dutyRosterControl:false,description:null,createdAt:new Date('2026-01-01'),updatedAt:new Date('2026-01-01'),name:'Fictional group',isDefault:false,status:'active',
 weeklyPattern:[1,2,3,4,5],halfPattern:[],offPattern:[],lateGracePeriodMinutes:0,lateAfterMinutes:0,lateDeductMinutes:0,includeGraceInLateness:false,earlyGracePeriodMinutes:0,earlyAfterMinutes:0,earlyDeductMinutes:0,includeGraceInEarlyOut:false,
 applyToEarlyOt:false,applyDeductions:false,deductionsEffectiveFrom:null,otRows:[]} satisfies AttendanceRuleView;
beforeEach(()=>{h.catalog={locale:'en',messages:en};h.save.mockResolvedValue(undefined);});
afterEach(()=>{cleanup();__resetUnsavedGuards();vi.clearAllMocks();});

async function show(mode:'view'|'edit',deduction:AttendanceDeductionSettings,p:{isDefault?:boolean;locale?:string;messages?:unknown}={}){
 h.deduction=deduction;h.catalog={locale:p.locale??'en',messages:p.messages??en};window.history.replaceState({},'','/admin/attendance/schedule/group#section-attendance');
 const tree=await ScheduleGroupSections({s:{} as SessionContext,rule:{...rule,isDefault:p.isDefault??false},rules:[rule],mode,savedSection:'attendance'});
 return render(<NextIntlClientProvider locale={h.catalog.locale} messages={h.catalog.messages as never} onError={error=>{throw error;}}>{!p.isDefault&&<AttendanceSettingsNavigation/>}{tree}</NextIntlClientProvider>);
}
const cards=()=>document.querySelector<HTMLElement>('[data-payroll-deduction]')!,card=(name:string)=>cards().querySelector<HTMLElement>(`[data-payroll-deduction-card="${name}"]`)!;
const field=<T extends HTMLElement=HTMLInputElement>(name:string)=>cards().querySelector<T>(`[name="${name}"]`)!;
const sent=()=>Object.fromEntries([...(h.save.mock.calls.at(-1)![0] as FormData).entries()].filter(([key])=>key.startsWith('payrollDeduction')));
const submit=async()=>{const calls=h.save.mock.calls.length;fireEvent.submit(field('payrollDeductionEditor').closest('form')!);await waitFor(()=>expect(h.save.mock.calls.length).toBe(calls+1));};
const t=en.attendancePayrollDeduction;

describe('9f9e4adb · Payroll Deduction on the Attendance tab',()=>{
 it('starts with nothing deducted: no item, no method that counts, Absent not ticked and its Pay Item in its place, greyed out',async()=>{
  await show('edit',NO_DEDUCTION);
  expect(field<HTMLSelectElement>('payrollDeductionItem').value).toBe('');expect(field('payrollDeductionAbsent').checked).toBe(false);expect(field('payrollDeductionFrom').value).toBe('2026-12-28');
  for(const radio of cards().querySelectorAll<HTMLInputElement>('[name="payrollDeductionMethod"]')){expect(radio).toBeDisabled();expect(radio.checked).toBe(false);}
  expect(field<HTMLSelectElement>('payrollDeductionAbsentItem')).toBeVisible();expect(field<HTMLSelectElement>('payrollDeductionAbsentItem')).toBeDisabled();
  for(const text of [t.lawNote,t.itemHint,t.notTwice,t.absentHint,t.absentPolicy,t.fromHint,t.whenNote,t.historyNone])expect(within(cards()).getByText(text)).toBeVisible();
  await submit();expect(sent()).toEqual({payrollDeductionEditor:'1',payrollDeductionRevision:'',payrollDeductionItem:'',payrollDeductionFrom:'2026-12-28'});
 });

 it('sends the item, the method, Absent with its item and the start date; the page counts it as an unsaved change',async()=>{
  const user=userEvent.setup();await show('edit',NO_DEDUCTION);expect(hasUnsavedChanges()).toBe(false);
  await user.selectOptions(field<HTMLSelectElement>('payrollDeductionItem'),'item-late');expect(hasUnsavedChanges()).toBe(true);
  await user.click(within(card('minutes')).getByRole('radio',{name:/Late In \+ Early Out/}));
  await user.click(within(card('absent')).getByRole('checkbox',{name:/Deduct Salary for Absent/}));expect(field<HTMLSelectElement>('payrollDeductionAbsentItem')).toBeEnabled();expect(field<HTMLSelectElement>('payrollDeductionAbsentItem')).toBeRequired();
  await user.selectOptions(field<HTMLSelectElement>('payrollDeductionAbsentItem'),'item-absent');
  await submit();expect(sent()).toEqual({payrollDeductionEditor:'1',payrollDeductionRevision:'',payrollDeductionItem:'item-late',payrollDeductionMethod:'late_in_early_out',payrollDeductionAbsent:'on',payrollDeductionAbsentItem:'item-absent',payrollDeductionFrom:'2026-12-28'});
 });

 it('lists items by code and name, marks one for some companies only, and says which are missing and why',async()=>{
  await show('edit',NO_DEDUCTION);
  expect([...field<HTMLSelectElement>('payrollDeductionItem').options].map(option=>option.text)).toEqual([t.itemNone,'LATE · Late and Early Out Deduction',expect.stringContaining('SHOPLATE · Shop Late Deduction (some')]);
  const missing=cards().querySelector<HTMLElement>('[data-payroll-deduction-left-out="minutes"]')!;expect(missing).toHaveTextContent('2 deduction items are not listed');expect(missing).toHaveTextContent('LOAN · Staff Loan');expect(missing).toHaveTextContent(t.leftOutMinutes);
  expect(cards()).not.toHaveTextContent(/RM|MYR/);
 });

 it('shows what is saved, who may only view changes nothing, and each save stays in the list',async()=>{
  await show('view',SAVED_DEDUCTION);
  const value=(name:string)=>cards().querySelector(`[data-payroll-deduction-value="${name}"]`)!.textContent;
  expect(['minutes','method','absentOn','absent','from'].map(value)).toEqual(['LATE · Late and Early Out Deduction','Late In + Early Out','Yes','ABSD · Absent Deduction','01-Dec-2026']);
  expect(cards().querySelectorAll('input,select,textarea,button')).toHaveLength(0);
  expect([...cards().querySelectorAll('[data-payroll-deduction-revision]')].map(row=>row.getAttribute('data-payroll-deduction-revision'))).toEqual(['current','replaced','earlier']);
  expect(within(cards()).getByText(t.lawNote)).toBeVisible();
 });

 it('says on the Standard group that it also decides for employees without a Schedule Group, before saving',async()=>{
  await show('edit',NO_DEDUCTION,{isDefault:true});expect(document.querySelector('[data-standard-group-note]')).toHaveTextContent(t.standardNote);cleanup();
  await show('edit',NO_DEDUCTION);expect(document.querySelector('[data-standard-group-note]')).toBeNull();
 });

 it('promises nothing where payroll does not add one-off transactions: it says so and nothing can be chosen, but a saved deduction can be taken away',async()=>{
  await show('edit',{...NO_DEDUCTION,payable:false});expect(cards().querySelector('[data-payroll-deduction-note="notPayable"]')).toHaveTextContent(t.notPayable);
  expect(field<HTMLSelectElement>('payrollDeductionItem')).toBeDisabled();expect(field('payrollDeductionAbsent')).toBeDisabled();cleanup();
  await show('edit',{...SAVED_DEDUCTION,payable:false});expect(field<HTMLSelectElement>('payrollDeductionItem')).toBeEnabled();expect(field('payrollDeductionAbsent')).toBeEnabled();
 });

 it('an item that can no longer be used stays chosen with the reason until another one is chosen',async()=>{
  const user=userEvent.setup(),gone={...SAVED_DEDUCTION.latest!.minutes!,id:'item-gone',code:'GONE',name:'Old Deduction',problem:'archived' as const},latest={...SAVED_DEDUCTION.latest!,minutes:gone};
  await show('edit',{...SAVED_DEDUCTION,latest,history:[latest]});
  expect(field<HTMLSelectElement>('payrollDeductionItem').value).toBe('item-gone');const problem=()=>card('minutes').querySelector('[data-payroll-deduction-note="problem"]');expect(problem()).toHaveTextContent('GONE · Old Deduction is archived');
  await user.selectOptions(field<HTMLSelectElement>('payrollDeductionItem'),'item-late');expect(problem()).toBeNull();
 });

 it.each([['en',en],['ms',ms],['zh',zh],['ta',ta],['th',th],['vi',viMessages]] as const)('%s: every text of the section is there, and the note of the recorded-minutes table speaks of that table only',async(locale,messages)=>{
  for(const [mode,deduction] of [['view',SAVED_DEDUCTION],['edit',SAVED_DEDUCTION],['edit',NO_DEDUCTION]] as const){await show(mode,deduction,{isDefault:true,locale,messages});
   expect(cards()).toHaveTextContent(messages.attendancePayrollDeduction.lawNote);expect(document.body).toHaveTextContent(messages.admin.scheduleConfig.notPayNote);cleanup();}
 });
});

describe('9f9e4adb · Payroll Transaction Entry',()=>{
 async function list(attendance=true){
  h.panel.mockResolvedValue(transactionPanel(attendance));
  const user=userEvent.setup();
  render(<NextIntlClientProvider locale="en" messages={en}><TxnWorkspace employees={[{employmentId:'e1',name:'Fictional Worker One',employeeCode:'FX-0001',department:'Operations',departmentId:'d1',businessUnit:null,businessUnitId:null,position:'Engineer',company:'Fictional Alpha',companyId:'c1',status:'active'}]}
   batches={[]} companies={[{id:'c1',name:'Fictional Alpha',currency:'MYR'}]} payItems={[]} payrollCycles={[]} processHref="/payroll" requireComponent={false} currentPeriod="2026-12" panelDefaultOpen panelCookieKey="k"/></NextIntlClientProvider>);
  await user.click(await screen.findByRole('button',{name:/Fictional Worker One/}));await screen.findByText('Staff Loan');return user;
 }
 const line=(name:string)=>screen.getByText(name).closest('tr')!,p=en.payroll.transactions.individual,a=en.payroll.attendanceDeduction;

 it('a line from attendance has its badge and no Edit, Duplicate or Delete; the line HR entered keeps all three',async()=>{
  await list();
  for(const name of ['Late and Early Out Deduction','Absent Deduction']){expect(within(line(name)).getByText(a.source)).toBeVisible();for(const action of [p.edit,p.duplicate,p.delete])expect(within(line(name)).getByRole('button',{name:action})).toBeDisabled();expect(within(line(name)).getByRole('button',{name:p.view})).toBeEnabled();}
  expect(within(line('Late and Early Out Deduction')).getByText(/35 minutes/i)).toBeVisible();
  expect(within(line('Staff Loan')).queryByText(a.source)).toBeNull();for(const action of [p.edit,p.duplicate,p.delete])expect(within(line('Staff Loan')).getByRole('button',{name:action})).toBeEnabled();
  expect(screen.getByText(a.readOnly)).toBeVisible();expect(h.remove).not.toHaveBeenCalled();
 });

 it('without such a line the list says nothing about attendance',async()=>{await list(false);expect(screen.queryByText(a.readOnly)).toBeNull();expect(screen.queryByText(a.source)).toBeNull();});

 it('opened, it shows the date, the minutes, what was not counted and why, and the total',async()=>{
  const user=await list();await user.click(within(line('Late and Early Out Deduction')).getByRole('button',{name:p.view}));
  const table=(await screen.findByText(a.daysTitle)).closest('section')!,cells=[...table.querySelectorAll('tr')].map(tr=>[...tr.children].map(cell=>cell.textContent));
  expect(cells).toEqual([[a.date,a.lateIn,a.earlyOut,a.notCounted,a.counted],['02-Dec-2026','15','0','','15'],['09-Dec-2026','0','20','','20'],['15-Dec-2026','240','0','240, approved morning leave','0'],
   ['17-Dec-2026','30','0','30, already taken from overtime','0'],['22-Dec-2026','10','0','10, exempted employee','0'],[a.totalMinutes,'35']]);
  expect(within(table).queryByText(/RM|MYR/)).toBeNull();
 });
 it('an Absent line lists its dates',async()=>{
  const user=await list();await user.click(within(line('Absent Deduction')).getByRole('button',{name:p.view}));
  const table=(await screen.findByText(a.absentDaysTitle)).closest('section')!;expect([...table.querySelectorAll('tr')].map(tr=>[...tr.children].map(cell=>cell.textContent))).toEqual([[a.date,a.counted],['10-Dec-2026','1'],[a.totalDays,'1']]);
 });
});
