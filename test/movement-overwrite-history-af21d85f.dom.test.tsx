/**
 * Board af21d85f — Import History of an "Overwrite All Existing Movement Records" import, as the approved sketch shows it:
 * the file, the option, who saved it and when, the Excel download, and for each employee the previous and the imported
 * records side by side. In all six languages; a reader without pay access is told so. Fictional data only.
 */
import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,render,screen,within} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';

const CATALOGUES={en,ms,ta,th,vi:vi_,zh} as const;
type Locale=keyof typeof CATALOGUES;
const state=vi.hoisted(()=>({locale:'en',messages:{} as Record<string,unknown>,missing:[] as string[]}));
vi.mock('next-intl/server',async()=>{
 const {createTranslator,createFormatter}=await import('next-intl');
 return{getTranslations:async(namespace?:string)=>createTranslator({locale:state.locale,messages:state.messages as never,namespace:namespace as never,onError:error=>{state.missing.push(error.message);}}),
  getFormatter:async()=>createFormatter({locale:state.locale,timeZone:'Asia/Kuala_Lumpur'}),getLocale:async()=>state.locale};
});

import type {ImportAttemptDetail} from '../core/import-history';
import type {MovementOverwrittenEmployee} from '../core/movement-import-previous';
import {resolveServerTree} from './helpers/server-tree';
import {movementRowDetail} from '../lib/movement-overwrite-view';
import type {MovementImportRow} from '../lib/movement-import-contract';
import {ImportAttemptItems,ImportOverwriteRecords} from '../app/admin/personnel/import/history/import-history-views';

afterEach(()=>{cleanup();state.missing.length=0;});

const ATTEMPT='00000000-0000-4000-8000-00000000af21';
const item=(over:Record<string,unknown>={})=>({id:ATTEMPT,kind:'movement',sourceName:'movement-history-corrected.xlsx',canDownloadSource:true,createdAt:new Date('2026-12-28T02:30:00Z'),
 createdByActor:{kind:'person',name:'Farid Osman',employeeCode:null},events:[{kind:'confirmed',createdAt:new Date('2026-12-28T02:42:00Z')}],items:[],...over}) as unknown as ImportAttemptDetail;
/** The shapes the reader gives (core/movement-import-previous.ts): the company is named apart, First Hired lists no fields. */
const employee=(over:Partial<MovementOverwrittenEmployee>={}):MovementOverwrittenEmployee=>({employmentId:'employment-1',employeeCode:'100233',name:'Aisyah Kamal',payHidden:false,closedPayrollPeriods:[],
 previous:[
  {kind:'hired',effectiveDate:'2020-01-01',company:'Cendana Holdings Sdn Bhd',basicSalary:'5000.00',currency:'MYR',fields:[],recordedBy:{source:'employeeImport'}},
  {kind:'confirmation',effectiveDate:'2020-07-01',fields:['confirmationDate'],recordedBy:{source:'probation'}},
  {kind:'informationCorrected',correction:true,effectiveDate:'2023-03-01',fields:['departmentId'],recordedBy:{source:'person',name:'Farid Osman'}}],
 imported:[
  {kind:'hired',effectiveDate:'2018-01-01',company:'Cendana Foods Sdn Bhd',basicSalary:'3500.00',currency:'MYR',fields:[]},
  {kind:'confirmation',effectiveDate:'2018-06-01',fields:['confirmationDate']},
  {kind:'entityTransfer',effectiveDate:'2020-01-01',company:'Cendana Holdings Sdn Bhd',basicSalary:'5000.00',currency:'MYR',fields:['basicSalary']}] as MovementOverwrittenEmployee['imported'],...over});
async function show(locale:Locale,attempt:ImportAttemptDetail,employees:MovementOverwrittenEmployee[]){
 state.locale=locale;state.messages=CATALOGUES[locale] as never;
 render(<NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={CATALOGUES[locale] as never}>{await ImportOverwriteRecords({item:attempt,employees})}</NextIntlClientProvider>);
}
const lists=()=>screen.getAllByRole('list').map(list=>within(list).getAllByRole('listitem').map(line=>line.textContent));

describe('Import History of an overwrite',()=>{
 it('shows the previous and the imported records side by side, with the user, the date and the time',async()=>{
  await show('en',item(),[employee()]);
  const section=screen.getByTestId('import-overwrite-records');
  expect(section).toHaveTextContent('movement-history-corrected.xlsxOverwrite All Existing Movement Records · Imported by Farid Osman · 28-Dec-2026 10:42');
  expect(within(section).getAllByRole('columnheader').map(cell=>cell.textContent)).toEqual(['Employee','Previous records','Imported records','Result']);
  expect(lists()).toEqual([
   ['01-Jan-2020 · First Hired, Cendana Holdings Sdn Bhd, RM 5,000.00','01-Jul-2020 · Confirmation, Confirmation Date','01-Mar-2023 · Information corrected, Department'],
   ['01-Jan-2018 · First Hired, Cendana Foods Sdn Bhd, RM 3,500.00','01-Jun-2018 · Confirmation, Confirmation Date','01-Jan-2020 · Entity Transfer, To Cendana Holdings Sdn Bhd, RM 5,000.00']]);
  expect(screen.getByRole('link',{name:'Download previous records (Excel)'})).toHaveAttribute('href',`/admin/personnel/import/history/${ATTEMPT}/previous-records`);
  expect(section).toHaveTextContent('Replaced');
 });

 it('offers no file to a reader who may not have the original one, nor for an import saved before the records were kept',async()=>{
  await show('en',item({canDownloadSource:false}),[employee()]);
  expect(screen.queryByRole('link')).toBeNull();cleanup();
  await show('en',item(),[employee({previous:null})]);
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.getByTestId('import-overwrite-records')).toHaveTextContent(en.people.importHistory.overwrite.notKept);
 });

 it('shows nothing for an import that replaced no history',async()=>{
  expect(await ImportOverwriteRecords({item:item(),employees:[]})).toBeNull();
 });

 it.each(Object.keys(CATALOGUES) as Locale[])('says when pay is hidden, and misses no text (%s)',async locale=>{
  const plain=employee();
  await show(locale,item(),[employee({payHidden:true,previous:plain.previous!.map(({basicSalary:_pay,currency:_currency,...record})=>record),imported:plain.imported.map(({basicSalary:_pay,currency:_currency,...record})=>record) as MovementOverwrittenEmployee['imported']})]);
  const section=screen.getByTestId('import-overwrite-records');
  expect(section).toHaveTextContent(CATALOGUES[locale].people.import.movement.replace.payHidden.replace(/\s+/g,' '));
  expect(section.textContent).not.toMatch(/RM\s?\d/);
  expect(section).toHaveTextContent(CATALOGUES[locale].people.import.movement.replace.option);
  expect(state.missing).toEqual([]);
 });
});

/** Instructions to the save, and the hire date's own key, are kept with the values: HR reads words, never the keys. */
describe('Words for what an import keeps with a movement',()=>{
 const KEYS=/recordOnly|acknowledgeClosedPayroll|groupJoinDate/;
 const words=(locale:Locale)=>{const root=CATALOGUES[locale].people;return{only:root.detail.movement.recordOnlyBadge,joined:root.import.movement.currentFields.hiredOn};};
 const kept=(kind:string,label:string,before:Record<string,string|null>,after:Record<string,string|null>)=>{
  const state={eventLabel:label,effectiveDate:'2020-01-01',movementId:'movement-1'};
  return{id:kind,label:'100233',companyName:'Cendana Holdings Sdn Bhd',status:'applied',errors:[],before:{...state,values:before},after:{...state,values:after}};};
 it.each(Object.keys(CATALOGUES) as Locale[])('Import History names the hire date, and says when a movement is a record only (%s)',async locale=>{
  const {only,joined}=words(locale);
  state.locale=locale;state.messages=CATALOGUES[locale] as never;
  const items=[kept('hired','Hired',{groupJoinDate:'2020-01-01'},{groupJoinDate:'2018-01-01'}),kept('transfer','Transfer',{recordOnly:null},{recordOnly:'true'}),
   kept('joinDateChange','Join Date Change',{joinDate:'2020-01-01',acknowledgeClosedPayroll:null},{joinDate:'2020-02-01',acknowledgeClosedPayroll:'true'})];
  render(<NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={CATALOGUES[locale] as never}>{await resolveServerTree(await ImportAttemptItems({item:item({items})}))}</NextIntlClientProvider>);
  const [hired,transfer,joinDate]=screen.getAllByRole('row').slice(1).map(line=>[...line.children].slice(3).map(cell=>cell.textContent??''));
  expect(hired[0]).toContain(joined+': 2020-01-01');expect(hired[1]).toContain(joined+': 2018-01-01');
  expect(transfer[0]).not.toContain(only);expect(transfer[1].endsWith(only)).toBe(true);
  expect(joinDate[1]).toContain('2020-02-01');expect(joinDate[1]).not.toContain('true');
  expect(document.body.textContent).not.toMatch(KEYS);expect(state.missing).toEqual([]);
 });
 it.each(Object.keys(CATALOGUES) as Locale[])('the check and the records side by side use the same words (%s)',async locale=>{
  const {only}=words(locale);
  const resolve=(key:string,fallback:string)=>key.split('.').reduce<unknown>((node,part)=>(node as Record<string,unknown>|undefined)?.[part],CATALOGUES[locale]) as string??fallback;
  const row={row:2,employeeCode:'100233',eventType:'transfer',effectiveDate:'2020-01-01',status:'valid',errors:[],before:{departmentId:'Finance'},proposed:{departmentId:'Finance',recordOnly:'true',acknowledgeClosedPayroll:'true'}} as unknown as MovementImportRow;
  expect(movementRowDetail(row,resolve,company=>company)).toBe(only);
  await show(locale,item(),[employee({imported:[{label:null,kind:'transfer',effectiveDate:'2020-01-01',fields:['recordOnly']}]})]);
  expect(lists()[1][0]!.endsWith(', '+only)).toBe(true);
  expect(document.body.textContent).not.toMatch(KEYS);
 });
});

/** The import saves a type's bare code when the company never renamed it. "Changes by employee" shows the name in words. */
describe('Names of the movements under Changes by employee',()=>{
 const line=(eventType:string,eventLabel:string,effectiveDate:string,over:Record<string,unknown>={})=>{
  const base={employeeCode:'100233',eventType,eventLabel,effectiveDate,sourceRows:[2],movementId:'movement-1'};
  return{id:eventType+effectiveDate,label:`100233 · Aisyah Kamal · ${eventLabel} · ${effectiveDate}`,companyName:'Cendana Holdings Sdn Bhd',status:'applied',errors:[],before:{...base,values:{}},after:{...base,values:{}},...over};};
 const list=async(locale:Locale,items:unknown[])=>{
  state.locale=locale;state.messages=CATALOGUES[locale] as never;
  render(<NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={CATALOGUES[locale] as never}>{await resolveServerTree(await ImportAttemptItems({item:item({items})}))}</NextIntlClientProvider>);
  return screen.getAllByRole('row').slice(1).map(row=>{const cells=[...row.children].map(cell=>cell.textContent??'');return{title:cells[0],before:cells[3],after:cells[4]};});};

 it('shows a saved code in words, in the line and on both sides',async()=>{
  const rows=await list('en',[line('groupJoinDateCorrection','groupJoinDateCorrection','2026-11-01'),line('increment','increment','2026-12-01'),line('salaryAdjustment','salaryAdjustment','2026-12-15')]);
  expect(rows.map(row=>row.title)).toEqual(['100233 · Aisyah Kamal · Group Join Date Correction · 2026-11-01','100233 · Aisyah Kamal · Increment · 2026-12-01','100233 · Aisyah Kamal · Salary Adjustment · 2026-12-15']);
  for(const side of['before','after'] as const)expect(rows.map(row=>row[side].slice(0,row[side].indexOf(' · ')))).toEqual(['Group Join Date Correction','Increment','Salary Adjustment']);
 });
 it.each(Object.keys(CATALOGUES) as Locale[])('uses the words of the Movement tab, and never a code (%s)',async locale=>{
  const names=CATALOGUES[locale].people.detail.movement.eventType,codes=['groupJoinDateCorrection','increment','salaryAdjustment','joinDateChange','entityTransfer'] as const;
  const rows=await list(locale,codes.map((code,index)=>line(code,code,`2026-12-0${index+1}`)));
  expect(rows.map(row=>row.title)).toEqual(codes.map((code,index)=>`100233 · Aisyah Kamal · ${names[code]} · 2026-12-0${index+1}`));
  expect(document.body.textContent).not.toMatch(/groupJoinDateCorrection|salaryAdjustment|joinDateChange|entityTransfer/);
  expect(state.missing).toEqual([]);
 });
 it('keeps the name a company gave the type, as it was saved',async()=>{
  const [row]=await list('en',[line('transfer','Internal Move','2026-12-01')]);
  expect(row.title).toBe('100233 · Aisyah Kamal · Internal Move · 2026-12-01');
  expect(row.before.startsWith('Internal Move · 2026-12-01')).toBe(true);expect(row.after.startsWith('Internal Move · 2026-12-01')).toBe(true);
 });
 it('names a corrected movement by its earlier type in the line, and by each side below',async()=>{
  const changed=line('increment','increment','2026-12-01');
  const [row]=await list('en',[{...changed,after:{...changed.after,eventType:'salaryAdjustment',eventLabel:'salaryAdjustment',effectiveDate:'2026-12-15'}}]);
  expect(row.title).toBe('100233 · Aisyah Kamal · Increment · 2026-12-01');
  expect(row.before.startsWith('Increment · 2026-12-01')).toBe(true);expect(row.after.startsWith('Salary Adjustment · 2026-12-15')).toBe(true);
 });
 it('calls the hire an overwrite corrected First Hired, lists its Group join date once, and leaves its line as saved',async()=>{
  const title='100233 · Aisyah Kamal · 3 removed · 0 withdrawn · hire corrected',hire=(date:string)=>({employeeCode:'100233',eventType:'hired',eventLabel:'Hired',effectiveDate:'2026-10-01',movementId:null,values:{hiredOn:date,joinDate:date,groupJoinDate:date}});
  const [row]=await list('en',[{...line('hired','Hired','2026-10-01'),label:title,before:hire('2026-11-01'),after:hire('2026-10-01')}]);
  expect(row.title).toBe(title);
  expect(row.before.startsWith('First Hired · 2026-10-01')).toBe(true);
  expect(row.before.match(/Group join date: 2026-11-01/g)).toHaveLength(1);expect(row.after.match(/Group join date: 2026-10-01/g)).toHaveLength(1);
  expect(row.after).toContain('Company join date: 2026-10-01');
 });
 it('keeps two details that share a name when their values differ',async()=>{
  const saved=line('hired','Hired','2026-10-01'),values={hiredOn:'2026-10-01',groupJoinDate:'2026-11-01'};
  const [row]=await list('en',[{...saved,after:{...saved.after,values}}]);
  expect(row.after).toContain('Group join date: 2026-10-01');expect(row.after).toContain('Group join date: 2026-11-01');
 });
});
