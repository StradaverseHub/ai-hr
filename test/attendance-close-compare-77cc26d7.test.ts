/** Board 77cc26d7, step 2 — whether what HR checked is still the answer when the close stores it (close-compare.ts). Pure: no database.
 * All names are invented. */
import {describe,expect,it} from 'vitest';
import type {CheckedAllowance,CheckedDay,CheckedEmployee,CloseOpenItem} from '../lib/attendance-close';
import {compareWithCheck,type CloseDay} from '../packs/attendance/close-compare';

const A='2026-05-04',B='2026-05-05';
const day=(date:string,over:Partial<CheckedDay>={}):CheckedDay=>({date,lateIn:0,earlyOut:0,absent:false,overtime:[],payroll:'included',lines:[],digest:`recorded ${date}`,...over});
const allowance=(over:Partial<CheckedAllowance>={}):CheckedAllowance=>({policyId:'policy',policyVersion:1,policyCode:'FICT',policyName:'Fictional allowance',payComponentId:'item',effect:'earning',from:A,to:B,qualified:true,amount:'100.00',evidence:{days:2},dates:[A,B],...over}) as CheckedAllowance;
const person=(over:Partial<CheckedEmployee>={}):CheckedEmployee=>({employmentId:'somebody',companyId:'one',days:[day(A),day(B)],allowances:[],openItems:[],...over});
const held:CloseDay={state:'held',later:false},closed:CloseDay={state:'closed',later:false},marked:CloseDay={state:'marked',later:false},later:CloseDay={state:'closed',later:true};
const compare=(checked:CheckedEmployee[],now:CheckedEmployee[],days:Record<string,CloseDay|undefined>={[A]:held,[B]:held},stored=false)=>compareWithCheck({checked,now,dayOf:date=>days[date],stored:()=>stored});
const attendance=(...dates:string[])=>({change:{reason:'attendance',dates},store:[],left:0}),setting=(...dates:string[])=>({change:{reason:'setting',dates},store:[],left:0}),as={change:null,store:[],left:0};

describe('77cc26d7 · the check against the answer now',()=>{
 it('the same answer is stored, whatever the order of its keys and with values that are not there left out',()=>{
  expect(compare([person()],[person()])).toEqual(as);
  const line={key:'k',quantity:'2',source:{a:1,b:2}},other={source:{b:2,a:1},quantity:'2',key:'k',unrounded:undefined};
  expect(compare([person({days:[day(A,{lines:[line] as never}),day(B)]})],[person({days:[day(A,{lines:[other] as never}),day(B)]})])).toEqual(as);
 });
 it('another record of a date is changed attendance, also where the figures came out the same',()=>{
  expect(compare([person()],[person({days:[day(A,{digest:'other'}),day(B)]})])).toEqual(attendance(A));
  expect(compare([person()],[person({days:[day(A,{digest:'other',lateIn:5}),day(B,{lateIn:5})]})]),'and it goes before a setting').toEqual(attendance(A));
 });
 it('the same record with another figure, another line or no answer any more is a changed setting',()=>{
  expect(compare([person()],[person({days:[day(A),day(B,{lateIn:5})]})])).toEqual(setting(B));
  expect(compare([person()],[person({days:[day(A,{lines:[{key:'new'}] as never}),day(B)]})])).toEqual(setting(A));
  expect(compare([person()],[person({days:[day(A)]})])).toEqual(setting(B));expect(compare([person()],[])).toEqual(setting(A,B));
 });
 it('a date that the close could not mark was changed by somebody else; one that another close has is left as it is',()=>{
  expect(compare([person()],[person({days:[day(A)]})],{[A]:held})).toEqual(attendance(B));
  for(const state of [closed,marked,later])expect(compare([person()],[person({days:[day(A)]})],{[A]:held,[B]:state})).toEqual(as);
 });
 it('an open item that came or went: an offline clocking is attendance, anything else a setting, and a date that is not held does not count',()=>{
  const offline:CloseOpenItem={kind:'offline_waiting',date:B} as CloseOpenItem,missing={kind:'missing_clock',date:A,side:'out'} as CloseOpenItem,refused={kind:'refused',date:null,reason:'fictional'} as unknown as CloseOpenItem;
  expect(compare([person()],[person({openItems:[offline]})])).toEqual(attendance(B));expect(compare([person({openItems:[missing]})],[person({openItems:[missing]})]),'accepted by HR').toEqual(as);
  expect(compare([person({openItems:[missing]})],[person()])).toEqual(setting(A));expect(compare([person()],[person({openItems:[refused]})])).toEqual(setting());
  expect(compare([person()],[person({openItems:[offline],days:[day(A)]})],{[A]:held,[B]:closed})).toEqual(as);
 });
});

describe('77cc26d7 · the allowances of the check against the answer now',()=>{
 const own=allowance(),has=(allowances:CheckedAllowance[])=>[person({allowances})],kept=(...allowances:CheckedAllowance[])=>({change:null,store:allowances.map(row=>({companyId:'one',allowance:row})),left:0}),left=(n:number)=>({change:null,store:[],left:n});
 it('the same amount is stored; another amount, one that is gone and one HR was not shown keep the employee open',()=>{
  expect(compare(has([own]),has([own]))).toEqual(kept(own));
  expect(compare(has([own]),has([allowance({amount:'90.00'})]))).toEqual(setting());expect(compare(has([own]),has([]))).toEqual(setting());expect(compare(has([]),has([own]))).toEqual(setting());
 });
 it('a period over a date that was unlocked or marked meanwhile is only not stored; the dates are closed',()=>{
  const days=[day(B)],row=(allowances:CheckedAllowance[])=>[person({days,allowances})];
  for(const state of [marked,undefined])expect(compare(row([own]),row([]),{[A]:state,[B]:held})).toEqual(left(1));
  expect(compare(row([own]),row([own]),{[A]:closed,[B]:held})).toEqual(kept(own));
 });
 it('a period that another close completed after the check is left for the next one, and one that is stored already is not stored twice',()=>{
  const days=[day(B)];expect(compare([person({days})],[person({days,allowances:[own]})],{[A]:later,[B]:held})).toEqual(left(1));
  expect(compare(has([own]),has([]),{[A]:closed,[B]:closed},true)).toEqual(as);
 });
 it('an employee whose dates are all closed already has nothing that could stay open: the allowance is only not stored',()=>{
  const row=(allowances:CheckedAllowance[])=>[person({days:[],allowances})];
  expect(compare(row([own]),row([allowance({amount:'90.00'})]),{[A]:closed,[B]:closed})).toEqual(left(1));expect(compare(row([own]),row([own]),{[A]:closed,[B]:closed})).toEqual(kept(own));
 });
 it('two companies of one employee: each row is compared with its own, and one change keeps the whole employee open',()=>{
  const first=person({days:[day(A)]}),second=person({companyId:'two',days:[day(B)],allowances:[own]});
  expect(compare([first,second],[second,first])).toEqual({change:null,store:[{companyId:'two',allowance:own}],left:0});
  expect(compare([first,second],[person({days:[day(A,{lateIn:1})]}),second])).toEqual(setting(A));
 });
});
