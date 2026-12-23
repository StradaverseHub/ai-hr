/** 2f803985, rewritten for 94b2edd0 — Schedule Group › Overtime as rendered.
 *  - A company that takes its rules from Overtime Patterns (or has no setting yet): only the kept controls, in the boxed
 *    sections of the approved picture, with their conditional fields; a save starts tomorrow and names what it leaves alone.
 *  - A company that is not switched over: its values as saved, nothing to edit, and a Switch over link each.
 *  - Every message renders in all six locales. */
import React from 'react';
import {afterEach,describe,expect,it} from 'vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import viMessages from '../messages/vi.json';
import zh from '../messages/zh.json';
import {ScheduleOvertimeOwnSettings,ScheduleOvertimeSettingFields,type ScheduleOvertimeOwnSettingProps,type ScheduleOvertimeSettingIslandProps} from '../components/schedule-overtime-setting';
import {defaultScheduleOvertimeSetting} from '../lib/schedule-overtime-setting';
import {formatDmy} from '../lib/date-display';

const catalogues={en,ms,ta,th,vi:viMessages,zh},LOCALES=Object.keys(catalogues) as (keyof typeof catalogues)[];
const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const alpha={id:id(1),name:'Fictional Alpha Sdn Bhd'},beta={id:id(2),name:'Fictional Beta Sdn Bhd'},gamma={id:id(3),name:'Fictional Gamma Sdn Bhd'};
function props(over:Partial<ScheduleOvertimeSettingIslandProps>={}):ScheduleOvertimeSettingIslandProps{
 return {editing:true,initial:defaultScheduleOvertimeSetting('manual'),companies:[alpha,beta],startsOn:'2030-01-02',token:'f'.repeat(64),saved:null,scheduled:[],withoutPattern:[],used:true,...over};
}
const own=(over:Partial<ScheduleOvertimeOwnSettingProps>={}):ScheduleOvertimeOwnSettingProps=>{
 const setting=defaultScheduleOvertimeSetting('auto');
 return {setting:{...setting,days:{...setting.days,rest:{minimumMinutes:30,maximumMinutes:240}}},
  rules:{beforeShift:true,afterShift:false,splitAtMidnight:true,offsetLateness:true,showLatenessExceptionAfterOffset:true,rounding:{mode:'nearest',step:10}},
  patternNames:{normal:'Fictional OT 1.5',off:'Fictional OT 1.5',rest:'Fictional rest day',publicHoliday:null,replacementHoliday:null},
  companies:[{...gamma,effectiveFrom:'2029-06-01',href:`/admin/attendance/schedule/${id(9)}?section=overtime&switch=${gamma.id}#section-overtime`}],...over};
};
function show(node:React.ReactNode,locale:keyof typeof catalogues='en'){
 const errors:unknown[]=[];
 const view=render(<NextIntlClientProvider locale={locale} messages={catalogues[locale]} onError={error=>errors.push(error)}><form>{node}</form></NextIntlClientProvider>);
 return {errors,form:view.container.querySelector('form')!};
}
const fields=(p=props(),locale:keyof typeof catalogues='en')=>show(<ScheduleOvertimeSettingFields {...p}/>,locale);
const words=en.scheduleOvertimeSetting;
const MOVED=/^ot(BeforeShift|AfterShift|SplitAtMidnight|OffsetLateness|ShowLatenessException|RoundingMode|RoundingStep|Pattern_.*|Scope|CompanyIds|EffectiveFrom)$/;
const names=(form:HTMLFormElement)=>[...form.querySelectorAll<HTMLInputElement>('input,select,textarea')].map(control=>control.name);
afterEach(cleanup);

describe('94b2edd0 · the section of a company whose rules come from Overtime Patterns',()=>{
 it('draws only the kept controls, in the three sections of the approved picture',()=>{
  const {errors,form}=fields(props({initial:{...defaultScheduleOvertimeSetting('auto'),backdateControl:true,backdateDays:30}}));
  expect(errors).toEqual([]);
  expect([...form.querySelectorAll<HTMLElement>('section[data-ot-section]')].map(row=>row.getAttribute('aria-label'))).toEqual([words.requestsTitle,words.approvalTitle,words.backdateTitle]);
  const days=['normal','off','rest','publicHoliday','replacementHoliday'];
  expect(names(form).sort()).toEqual(['otSettingEditor','otSettingToken','otAllowBackdated','otApproval','otAutoMethod','otBackdateControl','otBackdateDays',
   ...days.map(day=>`otMinimum_${day}`),...days.map(day=>`otMaximum_${day}`)].sort());
  expect(names(form).filter(name=>MOVED.test(name)),'no moved control').toEqual([]);
  // Where the rules went, with the way there.
  expect(screen.getByText(words.rulesMoved)).toBeVisible();
  expect(screen.getByRole('link',{name:words.openPatterns})).toHaveAttribute('href','/admin/attendance/settings/overtime-patterns');
  expect([...form.querySelectorAll<HTMLOptionElement>('select[name="otApproval"] option')].map(o=>o.value)).toEqual(['manual','auto']);
 });
 it('says when a save starts, which companies it covers and which keep a change that is already scheduled',()=>{
  const {form}=fields(props({scheduled:[{...beta,effectiveFrom:'2030-03-01'}],saved:{effectiveFrom:'2029-12-01',differingCount:1}}));
  expect(screen.getByText(words.startsNote.replace('{date}',formatDmy('2030-01-02')))).toBeVisible();
  const covered=within(form.querySelector<HTMLElement>('[data-ot-setting-start]')!);
  expect(covered.getByText(alpha.name)).toBeInTheDocument();expect(covered.queryByText(beta.name)).toBeNull();
  const scheduled=within(form.querySelector<HTMLElement>('[data-ot-setting-scheduled]')!);
  expect(scheduled.getByText(words.scheduledNote)).toBeVisible();
  expect(scheduled.getByText(`${beta.name}, from 01-Mar-2030`)).toBeVisible();
  expect(screen.getByText('The saved setting starts on 01-Dec-2029.')).toBeVisible();
 });
 it('offers nothing to save while every company waits for a scheduled change, and still shows the values',()=>{
  const {form}=fields(props({initial:{...defaultScheduleOvertimeSetting('auto'),autoMethod:'preApproved'},scheduled:[{...alpha,effectiveFrom:'2030-01-02'},{...beta,effectiveFrom:'2030-01-02'}]}));
  expect(names(form)).toEqual([]);
  expect(screen.getByText(words.scheduledAll)).toBeVisible();
  expect(screen.getByText(words.methodPreApproved)).toBeVisible();
 });
 it('shows the Auto method only for Auto, and that Auto is refused where nobody can work the overtime out',()=>{
  const {form}=fields(props({withoutPattern:[beta]}));
  expect(form.querySelector('select[name="otAutoMethod"]')).toBeNull();
  expect(screen.getByText(words.approvalManualHint)).toBeVisible();
  fireEvent.change(form.querySelector('select[name="otApproval"]')!,{target:{value:'auto'}});
  expect([...(form.querySelector('select[name="otAutoMethod"]') as HTMLSelectElement).options].map(o=>o.textContent)).toEqual([words.methodIntersect,words.methodActual,words.methodPreApproved]);
  expect(screen.getByText(words.autoRefused.replace('{names}',beta.name))).toBeVisible();
  fireEvent.change(form.querySelector('select[name="otApproval"]')!,{target:{value:'manual'}});
  expect(form.querySelector('select[name="otAutoMethod"]')).toBeNull();
 });
 it('while nobody uses the group, the companies without a pattern are left out; with no company left, Auto is refused',()=>{
  fields(props({initial:defaultScheduleOvertimeSetting('auto'),withoutPattern:[beta],used:false}));
  expect(screen.getByText(words.autoNotCovered.replace('{names}',beta.name))).toBeVisible();
  expect(screen.queryByText(words.autoRefused.replace('{names}',beta.name))).toBeNull();
  cleanup();
  fields(props({initial:defaultScheduleOvertimeSetting('auto'),withoutPattern:[alpha,beta],used:false}));
  expect(screen.getByText(words.autoRefused.replace('{names}',`${alpha.name}, ${beta.name}`))).toBeVisible();
 });
 it('posts the minutes of each day type as typed, blank for no limit',()=>{
  const setting=defaultScheduleOvertimeSetting('manual');
  const {form}=fields(props({initial:{...setting,days:{...setting.days,normal:{minimumMinutes:30,maximumMinutes:240}}}}));
  const value=(name:string)=>new FormData(form).get(name);
  expect([value('otMinimum_normal'),value('otMaximum_normal'),value('otMinimum_rest'),value('otMaximum_rest')]).toEqual(['30','240','','']);
  fireEvent.change(screen.getByLabelText(`${words.dayRest} · ${words.maximumMinutes}`),{target:{value:'120'}});
  expect(value('otMaximum_rest')).toBe('120');
 });
 it('87bd9656 · shows Allow Backdate Application Within (Days) only when the control is ticked, as a required whole-number field',()=>{
  const {form}=fields();
  expect(form.querySelector('input[name="otBackdateDays"]')).toBeNull();
  fireEvent.click(form.querySelector('input[name="otBackdateControl"]')!);
  const days=form.querySelector('input[name="otBackdateDays"]') as HTMLInputElement;
  expect({type:days.type,required:days.required,min:days.min,max:days.max,step:days.step}).toEqual({type:'number',required:true,min:'1',max:'365',step:'1'});
  fireEvent.change(days,{target:{value:'3'}});
  expect(new FormData(form).get('otBackdateDays')).toBe('3');
  fireEvent.click(form.querySelector('input[name="otBackdateControl"]')!);
  expect(new FormData(form).get('otBackdateDays'),'hidden again, and not posted').toBeNull();
 });
 it('is read-only on View',()=>{
  const {form}=fields(props({editing:false,initial:{...defaultScheduleOvertimeSetting('auto'),autoMethod:'intersect',backdateControl:true,backdateDays:3},saved:{effectiveFrom:'2030-01-01',differingCount:0}}));
  expect(names(form)).toEqual([]);
  expect(screen.getByText(words.methodIntersect)).toBeVisible();
  const backdate=within(screen.getByRole('region',{name:words.backdateTitle}));
  expect(backdate.getByText(words.on)).toBeVisible();expect(backdate.getByText('3 days')).toBeVisible();
  expect(screen.getAllByText(words.noLimit)).toHaveLength(10);
 });
});

describe('94b2edd0 · a company that is not switched over',()=>{
 it('shows every saved value read-only, with a Switch over link for each company',()=>{
  const {errors,form}=show(<ScheduleOvertimeOwnSettings own={[own()]}/>);
  expect(errors).toEqual([]);
  expect(names(form)).toEqual([]);
  const value=(label:string)=>[...form.querySelectorAll('dl > div')].find(row=>row.querySelector('dt')?.textContent===label)?.querySelector('dd')?.textContent;
  expect([words.beforeShift,words.afterShift,words.splitAtMidnight,words.offsetLateness,words.showLatenessException,words.roundingMethod,words.roundingStep,words.approvalMethod].map(value))
   .toEqual([words.on,words.off,words.on,words.on,words.on,words.roundNearest,'10 Minutes',words.approvalAuto]);
  const rest=within(screen.getByRole('row',{name:new RegExp('^'+words.dayRest)}));
  expect(rest.getAllByRole('cell').map(cell=>cell.textContent)).toEqual(['Fictional rest day','30 minutes','240 minutes']);
  expect(screen.getByText(`${gamma.name}, from 01-Jun-2029`)).toBeVisible();
  expect(screen.getByRole('link',{name:`Switch over ${gamma.name}`})).toHaveAttribute('href',expect.stringContaining(`switch=${gamma.id}`));
 });
 it('a Manual setting names no pattern, and rounding None has no minutes',()=>{
  const {form}=show(<ScheduleOvertimeOwnSettings own={[own({setting:defaultScheduleOvertimeSetting('manual'),
   rules:{beforeShift:false,afterShift:true,splitAtMidnight:false,offsetLateness:false,showLatenessExceptionAfterOffset:false,rounding:{mode:'none',step:null}}})]}/>);
  expect(screen.queryByText(words.patternColumn)).toBeNull();expect(screen.queryByText(words.showLatenessException)).toBeNull();
  expect(within(form).getByText(words.notApplicable)).toBeVisible();
 });
});

describe('94b2edd0 · six languages',()=>{
 it.each(LOCALES)('%s renders every message of both forms',locale=>{
  const {errors,form}=fields(props({withoutPattern:[beta],scheduled:[{...beta,effectiveFrom:'2030-03-01'}],saved:{effectiveFrom:'2029-12-01',differingCount:2}}),locale);
  fireEvent.change(form.querySelector('select[name="otApproval"]')!,{target:{value:'auto'}});
  fireEvent.click(form.querySelector('input[name="otBackdateControl"]')!);
  expect(errors).toEqual([]);
  const local=catalogues[locale].scheduleOvertimeSetting;
  for(const label of [local.requestsTitle,local.approvalTitle,local.backdateTitle,local.limitsTitle,local.rulesMoved,local.backdateDays])expect(screen.getAllByText(label).length).toBeGreaterThan(0);
  cleanup();
  const second=show(<ScheduleOvertimeOwnSettings own={[own()]}/>,locale);
  expect(second.errors).toEqual([]);expect(screen.getByText(local.ownTitle)).toBeVisible();
  if(locale!=='en')for(const key of ['title','intro','startsNote','scheduledNote','rulesMoved','ownIntro','switchOver','limitsHint','backdateRefused','autoRefused','autoNotCovered','savedNotCovered','createdNotCovered','namesMore'] as const)expect(local[key],key).not.toBe(words[key]);
 });
});
