/**
 * 73772a36 — the Leave Management workspace against a real database: the picker's Position / Job Grade
 * narrowers combined with the existing ones, the four orders, the options, the set-wise read, and the
 * employee header (placement in force today, grade, derived status) behind the inquiry scope guard.
 *
 * Every expectation below is written from the FIXTURE TABLE in this file, not from the code under test.
 */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import * as schema from '../db/schema';
import type {SessionContext,Tx} from '../db/client';
import {leaveInquirySnapshot,leaveManagementHeaderTx,readLeaveInquiryPicker,readLeaveInquiryPickerTx} from '../core/leave-inquiry';
import {deriveEmploymentStatus} from '../core/employment-status';
import {parseInquiryQuery,InquiryQueryError} from '../lib/leave-inquiry-query';
import {todayInKualaLumpur} from '../lib/hr-date';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';

type Row={name:string;code:string|null;company:'A'|'B';dept:'fin'|'ops'|'b'|null;pos:'clerk'|'lead'|'driver'|null;grade:'g1'|'g2'|null;ended:boolean};
// The fixture, as a table. Company A is the harness's 'Acme Sdn Bhd'; B is 'Beta Sdn Bhd'.
const ROWS:Row[]=[
 {name:'Aminah',code:'E10',company:'A',dept:'fin',pos:'clerk',grade:'g1',ended:false},
 {name:'bala',code:'E2',company:'A',dept:'ops',pos:'clerk',grade:'g2',ended:false},
 {name:'Chandra',code:'E1',company:'A',dept:'fin',pos:'lead',grade:'g1',ended:true},
 {name:'Dewi',code:null,company:'A',dept:'fin',pos:'lead',grade:null,ended:false},
 {name:'Ali',code:'E3',company:'B',dept:'b',pos:'driver',grade:'g1',ended:false},
 {name:'Zainal',code:'E20',company:'A',dept:null,pos:null,grade:'g2',ended:false},
];
const today=todayInKualaLumpur();
let b:Base,ctx:SessionContext,companyB:string,ids:Record<string,string>,ref:Record<string,string>,foreignEmployment:string;
const names=(rows:{employmentId:string}[])=>rows.map(r=>Object.keys(ids).find(n=>ids[n]===r.employmentId));
const both=()=>[b.companyId,companyB];

beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{
 await resetDb();b=await seedBase();ctx=adminCtx(b);
 const [cb]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Beta Sdn Bhd'}).returning();companyB=cb.id;
 const [deptB]=await owner.db.insert(schema.department).values({tenantId:b.tenantId,companyId:companyB,name:'Logistics'}).returning();
 const [clerk,lead]=await owner.db.insert(schema.position).values([
  {tenantId:b.tenantId,companyId:b.companyId,title:'Clerk'},
  {tenantId:b.tenantId,companyId:b.companyId,title:'Lead',label:'Team Lead'},
 ]).returning();
 const [driver]=await owner.db.insert(schema.position).values({tenantId:b.tenantId,companyId:companyB,title:'Driver'}).returning();
 const [g1,g2]=await owner.db.insert(schema.jobGrade).values([
  {tenantId:b.tenantId,code:'G1',name:'Grade One'},{tenantId:b.tenantId,code:'G2',name:'Grade Two'},
 ]).returning();
 ref={A:b.companyId,B:companyB,fin:b.deptA,ops:b.deptB,b:deptB.id,clerk:clerk.id,lead:lead.id,driver:driver.id,g1:g1.id,g2:g2.id};
 ids={};
 for(const row of ROWS){
  const [p]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:row.name,primaryEmail:randomUUID()+'@example.invalid'}).returning();
  const [e]=await owner.db.insert(schema.employment).values({tenantId:b.tenantId,personId:p.id,companyId:ref[row.company],employeeCode:row.code,hiredOn:'2020-01-01',
   confirmationDate:'2020-04-01',gradeId:row.grade?ref[row.grade]:null,terminatedOn:row.ended?'2024-01-01':null,
   resignationDate:row.name==='Dewi'?'2099-06-30':null}).returning();
  ids[row.name]=e.id;
  if(row.dept)await owner.db.insert(schema.assignment).values({tenantId:b.tenantId,employmentId:e.id,companyId:ref[row.company],departmentId:ref[row.dept],
   positionId:row.pos?ref[row.pos]:null,employmentType:'full_time',validFrom:'2020-01-01'});
 }
 // Aminah's history: a CLOSED Lead placement before today, and a SUPERSEDED Lead row covering today. The
 // header must show neither — only the Clerk placement in force today.
 await owner.db.insert(schema.assignment).values([
  {tenantId:b.tenantId,employmentId:ids.Aminah,companyId:b.companyId,departmentId:b.deptB,positionId:lead.id,employmentType:'full_time',validFrom:'2018-01-01',validTo:'2019-12-31'},
  {tenantId:b.tenantId,employmentId:ids.Aminah,companyId:b.companyId,departmentId:b.deptB,positionId:lead.id,employmentType:'full_time',validFrom:'2019-01-01',supersededAt:new Date()},
 ]);
 const foreign=await seedBase();
 const [fp]=await owner.db.insert(schema.person).values({tenantId:foreign.tenantId,fullName:'Foreign subject',primaryEmail:randomUUID()+'@example.invalid'}).returning();
 const [fe]=await owner.db.insert(schema.employment).values({tenantId:foreign.tenantId,personId:fp.id,companyId:foreign.companyId,hiredOn:'2020-01-01'}).returning();
 foreignEmployment=fe.id;
});

describe('73772a36 — the picker narrowers and orders', () => {
 it('Position and Job Grade combine with company, department, status and search, matching the fixture table', async()=>{
  const cases:{input:Record<string,string>;keep:(r:Row)=>boolean}[]=[
   {input:{positionId:'clerk'},keep:r=>r.pos==='clerk'},
   {input:{gradeId:'g1'},keep:r=>r.grade==='g1'},
   {input:{positionId:'lead',gradeId:'g1'},keep:r=>r.pos==='lead'&&r.grade==='g1'},
   {input:{gradeId:'g1',status:'active'},keep:r=>r.grade==='g1'&&!r.ended},
   {input:{gradeId:'g1',departmentId:'fin'},keep:r=>r.grade==='g1'&&r.dept==='fin'},
   {input:{gradeId:'g1',companyId:'B'},keep:r=>r.grade==='g1'&&r.company==='B'},
   {input:{gradeId:'g2',query:'ZAIN'},keep:r=>r.grade==='g2'&&r.name.toLowerCase().includes('zain')},
   {input:{positionId:'driver',companyId:'A'},keep:()=>false},
  ];
  for(const {input,keep} of cases){
   const resolved=Object.fromEntries(Object.entries(input).map(([k,v])=>[k,k==='query'||k==='status'?v:ref[v]]));
   const page=await readLeaveInquiryPicker(ctx,both(),{...resolved,sort:'name_asc',facets:'workforce'},'en');
   const expected=ROWS.filter(keep).map(r=>r.name).sort((x,y)=>x.localeCompare(y,'en',{sensitivity:'base'}));
   expect(names(page.rows),JSON.stringify(input)).toEqual(expected);
   expect(page.total).toBe(expected.length);
  }
 });
 it('the four orders and the unchanged default, written out by hand', async()=>{
  const order=async(sort?:'name_asc'|'name_desc'|'code_asc'|'code_desc')=>names((await readLeaveInquiryPicker(ctx,both(),sort?{sort}:{},'en')).rows);
  expect(await order('name_asc')).toEqual(['Ali','Aminah','bala','Chandra','Dewi','Zainal']);
  expect(await order('name_desc')).toEqual(['Zainal','Dewi','Chandra','bala','Aminah','Ali']);
  expect(await order('code_asc')).toEqual(['Chandra','bala','Ali','Aminah','Zainal','Dewi']);
  expect(await order('code_desc')).toEqual(['Zainal','Aminah','Ali','bala','Chandra','Dewi']);
  // No order asked for: today's Company → Name order, exactly as every other screen gets it.
  expect(await order()).toEqual(['Aminah','bala','Chandra','Dewi','Zainal','Ali']);
 });
 it('the order holds across pages (no repeats, no gaps)', async()=>{
  const first=await readLeaveInquiryPicker(ctx,both(),{sort:'code_asc',limit:4},'en');
  const second=await readLeaveInquiryPicker(ctx,both(),{sort:'code_asc',limit:4,offset:4},'en');
  expect([...names(first.rows),...names(second.rows)]).toEqual(['Chandra','bala','Ali','Aminah','Zainal','Dewi']);
 });
 it('returns Position / Job Grade choices only when asked, narrowed by company; other screens get the old page', async()=>{
  const all=await readLeaveInquiryPicker(ctx,both(),{facets:'workforce'},'en');
  expect(all.positionOptions).toEqual([{id:ref.clerk,name:'Clerk'},{id:ref.driver,name:'Driver'},{id:ref.lead,name:'Team Lead'}]);
  expect(all.gradeOptions).toEqual([{id:ref.g1,name:'Grade One'},{id:ref.g2,name:'Grade Two'}]);
  const inA=await readLeaveInquiryPicker(ctx,both(),{facets:'workforce',companyId:b.companyId},'en');
  expect(inA.positionOptions!.map(o=>o.name)).toEqual(['Clerk','Team Lead']);
  const legacy=await readLeaveInquiryPicker(ctx,both(),{},'en');
  expect('positionOptions' in legacy).toBe(false);expect('gradeOptions' in legacy).toBe(false);
  expect(Object.keys(legacy.filters).sort()).toEqual(['businessUnitId','companyId','departmentId','query','status']);
 });
 it('refuses a malformed Position, Job Grade or order before reading', async()=>{
  for(const input of [{positionId:'x'},{gradeId:'1 or 1=1'},{sort:'salary'}])
   await expect(readLeaveInquiryPicker(ctx,both(),input as never,'en')).rejects.toBeInstanceOf(InquiryQueryError);
 });
 it('is set-wise: the statement count does not grow with the number of companies', async()=>{
  const count=async(companies:string[])=>{
   let statements=0;
   await leaveInquirySnapshot(ctx,companies,parseInquiryQuery({},'balances'),async(tx)=>{
    const spy=new Proxy(tx,{get(target,key,receiver){const value=Reflect.get(target,key,receiver);
     return key==='execute'?(...args:unknown[])=>{statements++;return (value as (...a:unknown[])=>unknown).apply(target,args);}:value;}}) as Tx;
    const page=await readLeaveInquiryPickerTx(spy,ctx,companies,{facets:'workforce',gradeId:ref.g1,sort:'name_desc'},'en');
    expect(page.total).toBeGreaterThan(0);
   },{selectionOnly:true});
   return statements;
  };
  expect(await count(both())).toBe(await count([b.companyId]));
 });
});

describe('73772a36 — the employee header and its scope', () => {
 const header=(who:string,companies=both(),as:SessionContext=ctx)=>{
  const query=parseInquiryQuery({emp:who},'balances');
  return leaveInquirySnapshot(as,companies,query,(tx,scope)=>leaveManagementHeaderTx(tx,as,scope,query,today),{selectionOnly:true});
 };
 it('shows the placement in force today, the grade and the status from the People owner', async()=>{
  expect(await header(ids.Aminah)).toEqual({employmentId:ids.Aminah,name:'Aminah',employeeCode:'E10',company:'Acme Sdn Bhd',department:'Finance',
   position:'Clerk',grade:'Grade One',status:deriveEmploymentStatus({hiredOn:'2020-01-01',confirmationDate:'2020-04-01'},today)});
  expect(await header(ids.Dewi)).toMatchObject({position:'Team Lead',grade:null,employeeCode:null,status:'active_serving_notice'});
  expect(await header(ids.Chandra)).toMatchObject({status:'resigned'});
  expect(await header(ids.Zainal)).toMatchObject({department:null,position:null,grade:'Grade Two'});
 });
 it('refuses an employee outside the selected companies, another tenant\'s employee, and a non-administrator', async()=>{
  await expect(header(ids.Ali,[b.companyId])).rejects.toBeInstanceOf(InquiryQueryError);
  await expect(header(foreignEmployment)).rejects.toBeInstanceOf(InquiryQueryError);
  const employee:SessionContext={...ctx,roles:['employee']};
  await expect(header(ids.Aminah,both(),employee)).rejects.toBeInstanceOf(InquiryQueryError);
  await expect(readLeaveInquiryPicker(employee,both(),{facets:'workforce'},'en')).rejects.toBeInstanceOf(InquiryQueryError);
 });
 it('no selection, no header', async()=>{
  const query=parseInquiryQuery({},'balances');
  expect(await leaveInquirySnapshot(ctx,both(),query,(tx,scope)=>leaveManagementHeaderTx(tx,ctx,scope,query,today),{selectionOnly:true})).toBeNull();
 });
});
