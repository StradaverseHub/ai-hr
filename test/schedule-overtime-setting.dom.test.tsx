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
const excessPayItems=[{id:id(21),code:'OTX',name:'Fictional excess allowance',fits:true},{id:id(22),code:'OTY',name:'Fictional Alpha only allowance',fits:false}];
function props(over:Partial<ScheduleOvertimeSettingIslandProps>={}):ScheduleOvertimeSettingIslandProps{
 return {editing:true,initial:defaultScheduleOvertimeSetting('manual'),companies:[alpha,beta],startsOn:'2030-01-02',token:'f'.repeat(64),saved:null,scheduled:[],withoutPattern:[],used:true,excessPayItems,...over};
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
 it('draws only the kept controls, in the sections of the approved pictures',()=>{
  const {errors,form}=fields(props({initial:{...defaultScheduleOvertimeSetting('auto'),backdateControl:true,backdateDays:30}}));
  expect(errors).toEqual([]);
  expect([...form.querySelectorAll<HTMLElement>('section[data-ot-section]')].map(row=>row.getAttribute('aria-label'))).toEqual([words.requestsTitle,words.approvalTitle,words.limitTitle,words.backdateTitle]);
  const days=['normal','off','rest','publicHoliday','replacementHoliday'];
  expect(names(form).sort()).toEqual(['otSettingEditor','otSettingToken','otAllowBackdated','otApproval','otAutoMethod','otBackdateControl','otBackdateDays',
   'otMonthlyLimit','otMonthlyLimitHours','otExcessPayItem',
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

describe('e51a0471 · Limitation of Overtime Work',()=>{
 const limit={maximumMinutes:6240,excessPayItemId:excessPayItems[0].id};
 const controls=(form:HTMLFormElement)=>({box:form.querySelector<HTMLInputElement>('input[name="otMonthlyLimit"]')!,hours:form.querySelector<HTMLInputElement>('input[name="otMonthlyLimitHours"]')!,
  item:form.querySelector<HTMLSelectElement>('select[name="otExcessPayItem"]')!});
 const posted=(form:HTMLFormElement)=>{const data=new FormData(form);return [data.get('otMonthlyLimit'),data.get('otMonthlyLimitHours'),data.get('otExcessPayItem')];};
 it('is off until it is ticked: the hours and the pay item keep their place, disabled and not posted',()=>{
  const {errors,form}=fields();
  const section=within(screen.getByRole('region',{name:'Limitation of Overtime Work'})),{box,hours,item}=controls(form);
  expect(errors).toEqual([]);
  for(const line of ['Limit working-day overtime','Rest day, off day and public holiday overtime is not counted.',words.limitItem,words.limitItemHint,words.limitStarts])expect(section.getByText(line)).toBeVisible();
  expect(form.textContent).toContain('hours of overtime per employee in any one month.');
  expect([box.checked,hours.disabled,item.disabled]).toEqual([false,true,true]);
  expect(hours.value,'the usual 104 hours are ready').toBe('104');
  expect(posted(form)).toEqual([null,null,null]);
  const children=()=>[...form.querySelectorAll('[data-ot-section="monthlyLimit"] *')].map(node=>node.tagName);
  const before=children();
  fireEvent.click(box);
  expect(children(),'ticking adds, removes and moves nothing').toEqual(before);
  expect([hours.disabled,item.disabled]).toEqual([false,false]);
  expect({required:hours.required,min:hours.min,max:hours.max,step:hours.step}).toEqual({required:true,min:'0.01',max:'744',step:'0.01'});
  expect(posted(form)).toEqual(['on','104','']);
  // The browser holds the save until an item is chosen; the server refuses it as well (overtime-limit-setting tests).
  expect(item.required).toBe(true);expect(form.checkValidity()).toBe(false);
  fireEvent.change(item,{target:{value:excessPayItems[0].id}});
  expect(form.checkValidity()).toBe(true);
  expect(posted(form)).toEqual(['on','104',excessPayItems[0].id]);
  fireEvent.click(box);
  expect(posted(form),'unticked again: nothing stale is posted').toEqual([null,null,null]);
 });
 it('lists the pay items that fit; one that does not fit every company is shown and cannot be chosen',()=>{
  const {form}=fields(props({initial:{...defaultScheduleOvertimeSetting('auto'),monthlyLimit:{...limit,maximumMinutes:6259.8}}}));
  const {box,hours,item}=controls(form);
  expect([box.checked,hours.value,item.value]).toEqual([true,'104.33',excessPayItems[0].id]);
  expect([...item.options].map(option=>[option.textContent,option.disabled])).toEqual([['Choose a pay item',false],['OTX · Fictional excess allowance',false],['OTY · Fictional Alpha only allowance (cannot be chosen here)',true]]);
  expect(form.querySelector('[data-ot-setting="limitItemUnfit"]')).toBeNull();
 });
 it('says what a pay item needs when none fits, and nothing moves when the limit is ticked',()=>{
  const {form}=fields(props({excessPayItems:[excessPayItems[1]]})),note=()=>form.querySelector('[data-ot-setting="limitItemNone"]');
  const children=()=>[...form.querySelectorAll('[data-ot-section="monthlyLimit"] *')].map(node=>node.tagName),before=children();
  expect(note()).toHaveTextContent(words.limitItemNone);fireEvent.click(controls(form).box);expect(note()).toHaveTextContent(words.limitItemNone);expect(children()).toEqual(before);
  cleanup();expect(fields(props({excessPayItems:[]})).form.querySelector('[data-ot-setting="limitItemNone"]')).toHaveTextContent(words.limitItemNone);
  cleanup();expect(fields().form.querySelector('[data-ot-setting="limitItemNone"]'),'one fits').toBeNull();
 });
 it('says when the saved pay item stopped fitting, and when it is gone',()=>{
  const {form}=fields(props({initial:{...defaultScheduleOvertimeSetting('auto'),monthlyLimit:{...limit,excessPayItemId:excessPayItems[1].id}}}));
  expect(form.querySelector('[data-ot-setting="limitItemUnfit"]')).toHaveTextContent('OTY · Fictional Alpha only allowance can no longer take overtime above the maximum');
  cleanup();
  const gone=fields(props({editing:false,initial:{...defaultScheduleOvertimeSetting('auto'),monthlyLimit:{...limit,excessPayItemId:id(99)}}}));
  expect(gone.form.querySelector('[data-ot-setting="limitItemUnfit"]')).toHaveTextContent(words.limitItemUnavailable);
 });
 it('says that Manual is not limited, whichever method is chosen, so nothing moves when it changes',()=>{
  const {form}=fields();
  expect(form.querySelector('[data-ot-setting="limitManual"]')).toHaveTextContent(words.limitManual);
  fireEvent.change(form.querySelector('select[name="otApproval"]')!,{target:{value:'auto'}});
  expect(form.querySelector('[data-ot-setting="limitManual"]')).toHaveTextContent(words.limitManual);
 });
 it('is read-only on View: the hours and the pay item as saved, or Off',()=>{
  const {form}=fields(props({editing:false,initial:{...defaultScheduleOvertimeSetting('auto'),monthlyLimit:limit}}));
  expect(names(form)).toEqual([]);
  const section=within(screen.getByRole('region',{name:words.limitTitle}));
  expect(section.getByText(words.on)).toBeVisible();expect(section.getByText('104')).toBeVisible();expect(section.getByText('OTX · Fictional excess allowance')).toBeVisible();
  cleanup();
  fields(props({editing:false}));
  const off=within(screen.getByRole('region',{name:words.limitTitle}));
  expect(off.getByText(words.off)).toBeVisible();expect(off.queryByText(words.limitItem)).toBeNull();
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
  fireEvent.click(form.querySelector('input[name="otMonthlyLimit"]')!);
  expect(errors).toEqual([]);
  const local=catalogues[locale].scheduleOvertimeSetting;
  for(const label of [local.limitTitle,local.limitEnable,local.limitItem,local.limitStarts,local.requestsTitle,local.approvalTitle,local.backdateTitle,local.limitsTitle,local.rulesMoved,local.backdateDays])expect(screen.getAllByText(label).length).toBeGreaterThan(0);
  cleanup();
  const second=show(<ScheduleOvertimeOwnSettings own={[own()]}/>,locale);
  expect(second.errors).toEqual([]);expect(screen.getByText(local.ownTitle)).toBeVisible();
  if(locale!=='en')for(const key of ['title','intro','startsNote','scheduledNote','rulesMoved','ownIntro','switchOver','limitsHint','backdateRefused','autoRefused','autoNotCovered','savedNotCovered','createdNotCovered','namesMore',
   'limitTitle','limitEnable','limitEnableHint','limitHours','limitHoursLabel','limitHoursHint','limitItem','limitItemChoose','limitItemHint','limitItemNone','limitItemUnfit','limitItemUnavailable','limitItemStopped','limitManual','limitStarts',
   'limitItemRefused','limitItemDayLength'] as const)expect(local[key],key).not.toBe(words[key]);
 });
});
