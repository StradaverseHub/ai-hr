import {afterAll,beforeAll,beforeEach,describe,it,expect} from 'vitest';
import {and,asc,eq,sql} from 'drizzle-orm';
import {withTenant} from '../db/client';
import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import * as s from '../db/schema';
import {downloadSystemLabelsWithData,previewSystemLabelImport,applySystemLabelImport} from '../core/system-label-import';
import {createCompany,createDepartment,bulkSaveLabels,createJobGrade,listDepartmentsForLabels,listPositionsForLabels} from '../core/admin';
import {setLabelGlobal,setLabelCriteriaBatch} from '../core/system-labels';
import {LABEL_IMPORT_DEFINITIONS} from '../lib/system-label-definition';
import {createProfileOption,updateProfileOption,setProfileOptionActive,listAllProfileOptions} from '../core/profile-options';
import {listJobGrades} from '../core/read';
import {applyGradeLabelView,applyOrganisationLabelView,applyProfileOptionView,type LabelView} from '../lib/system-label-view';
import {buildSystemLabelWorkbook,readSystemLabelWorkbook,systemLabelExportId} from '../lib/system-label-workbook';
let b:Base;
beforeAll(migrateTestDb);afterAll(closeAll);beforeEach(async()=>{await resetDb();b=await seedBase();});
const exportBook=()=>downloadSystemLabelsWithData(adminCtx(b),{companyIds:[b.companyId],kinds:['division'],includeInactive:true});
const edit=(bytes:Buffer,patch:(ws:XLSX.WorkSheet)=>void)=>{const wb=XLSX.read(bytes,{type:'buffer'});patch(wb.Sheets.division);return XLSX.write(wb,{type:'buffer',bookType:'xlsx'}) as Buffer;};
const make=async()=>{await createProfileOption(adminCtx(b),{category:'division',value:'00123',label:'Original',description:'Keep this',sortOrder:7});return exportBook();};
describe('System Labels populated workbook round trip',()=>{
 it('round-trips all organization mappings without writes even when workbook column order differs from object insertion order',async()=>{
  const bytes=await downloadSystemLabelsWithData(adminCtx(b),{companyIds:[b.companyId],kinds:LABEL_IMPORT_DEFINITIONS.map(definition=>definition.kind),includeInactive:false});
  const parsed=readSystemLabelWorkbook(bytes);expect(parsed.filter(row=>row.sheet==='department')).toHaveLength(2);expect(parsed.some(row=>row.sheet==='position')).toBe(true);expect(parsed.some(row=>row.sheet==='cost_center')).toBe(true);
  const events=await owner.db.select().from(s.domainEvent),preview=await previewSystemLabelImport(adminCtx(b),bytes,'add');
  expect(preview.valid).toBe(false);expect(preview.rows.every(row=>row.outcome==='error'&&row.reason==='existing'&&!row.selected&&row.before===null)).toBe(true);
  await expect(applySystemLabelImport(adminCtx(b),{bytes,mode:'merge',token:preview.token,confirmUpdates:true,selectedKeys:[]})).rejects.toThrow('no valid new codes');
  expect(await owner.db.select().from(s.domainEvent)).toHaveLength(events.length);
 });
 it('exports only the selected-company resolver visibility, blocks all existing origins from import, and preserves read-only origins',async()=>{
  const co=await createCompany(adminCtx(b),{legalName:'Other label origin'});
  await owner.db.update(s.company).set({sharedSystemLabels:true}).where(eq(s.company.id,b.companyId));
  const rows=await owner.db.insert(s.department).values([
   {tenantId:b.tenantId,companyId:co.id,name:'GLOBAL_ORIGIN',label:'Global visible'},
   {tenantId:b.tenantId,companyId:co.id,name:'SHARED_ORIGIN',label:'Shared visible'},
   {tenantId:b.tenantId,companyId:co.id,name:'HIDDEN_ORIGIN',label:'Not shared'},
  ]).returning();
  await setLabelGlobal(adminCtx(b),{kind:'department',labelId:rows.find(row=>row.name==='GLOBAL_ORIGIN')!.id,isGlobal:true});
  const shared=rows.find(row=>row.name==='SHARED_ORIGIN')!;
  await owner.db.insert(s.labelCompanyAssignment).values({tenantId:b.tenantId,labelKind:'department',labelId:shared.id,companyId:b.companyId});
  const [user]=await owner.db.insert(s.appUser).values({tenantId:b.tenantId,workosUserId:'scoped-export-user'}).returning();
  await owner.db.insert(s.roleAssignment).values({tenantId:b.tenantId,appUserId:user.id,role:'hr_admin',companyId:b.companyId});
  const ctx={...adminCtx(b),userId:user.id,grants:[{role:'hr_admin' as const,companyId:b.companyId}]};
  const bytes=await downloadSystemLabelsWithData(ctx,{companyIds:[b.companyId],kinds:['department'],includeInactive:false});
  const codes=readSystemLabelWorkbook(bytes).map(row=>row.values.Code);
  expect(codes).toContain('GLOBAL_ORIGIN');expect(codes).toContain('SHARED_ORIGIN');expect(codes).not.toContain('HIDDEN_ORIGIN');
  const unchanged=await previewSystemLabelImport(ctx,bytes,'merge');expect(unchanged.valid).toBe(false);expect(unchanged.rows.every(row=>row.reason==='existing')).toBe(true);
  const wb=XLSX.read(bytes,{type:'buffer'}),ws=wb.Sheets.department,index=unchanged.rows.find(row=>row.values.Code==='GLOBAL_ORIGIN')!.row;
  ws[XLSX.utils.encode_cell({r:index-1,c:4})].v='Attempted edit';
  const changed=XLSX.write(wb,{type:'buffer',bookType:'xlsx'}) as Buffer;
  expect((await previewSystemLabelImport(ctx,changed,'merge')).rows.find(row=>row.values.Code==='GLOBAL_ORIGIN')).toMatchObject({outcome:'error'});
  await expect(downloadSystemLabelsWithData(ctx,{companyIds:[co.id],kinds:['department'],includeInactive:false})).rejects.toThrow('accessible');
  expect((await owner.db.select().from(s.department).where(and(eq(s.department.companyId,co.id),eq(s.department.name,'GLOBAL_ORIGIN'))))[0].label).toBe('Global visible');
 });
 it('never swaps existing company Criteria by import while ordinary manual batch editing remains available',async()=>{
  const admin=adminCtx(b),other=await createCompany(admin,{legalName:'Synthetic swap company'}),first=(await createDepartment(admin,{companyId:b.companyId,name:'SWAP_CODE'})).id,second=(await createDepartment(admin,{companyId:other.id,name:'SWAP_CODE'})).id;
  const bytes=await buildSystemLabelWorkbook({kinds:['department'],references:{companies:[],grades:[],employees:[]},rows:{department:[{Company:b.companyId,Code:'SWAP_CODE',Criteria:'companies','Criteria Companies':other.id,Label:'First'},{Company:other.id,Code:'SWAP_CODE',Criteria:'companies','Criteria Companies':b.companyId,Label:'Second'}]}});
  const preview=await previewSystemLabelImport(admin,bytes,'update');expect(preview.valid).toBe(false);expect(preview.rows.map(row=>row.reason)).toEqual(['existing','existing']);
  await expect(applySystemLabelImport(admin,{bytes,mode:'update',token:preview.token,confirmUpdates:true})).rejects.toThrow('no valid new codes');
  const {companiesForLabel}=await import('../core/system-labels');expect(await companiesForLabel(admin,'department',first)).toEqual([b.companyId]);expect(await companiesForLabel(admin,'department',second)).toEqual([other.id]);
  await setLabelCriteriaBatch(admin,[{kind:'department',labelId:first,isGlobal:false,companyIds:[other.id]},{kind:'department',labelId:second,isGlobal:false,companyIds:[b.companyId]}]);
  expect(await companiesForLabel(admin,'department',first)).toEqual([other.id]);expect(await companiesForLabel(admin,'department',second)).toEqual([b.companyId]);
 });
 it('does not block a Criteria workbook behind ordinary writer RowExclusive table locks',async()=>{
  const admin=adminCtx(b),bytes=await buildSystemLabelWorkbook({kinds:['department'],references:{companies:[],grades:[],employees:[]},rows:{department:[{Company:b.companyId,Code:'CONCURRENT_WORKBOOK',Criteria:'companies','Criteria Companies':b.companyId,Label:'Concurrent workbook'}]}});
  const preview=await previewSystemLabelImport(admin,bytes,'add');expect(preview.valid).toBe(true);
  let release!:()=>void,ready!:()=>void,setupFailed!:(error:unknown)=>void,timer:ReturnType<typeof setTimeout>|undefined;
  const released=new Promise<void>(resolve=>{release=resolve;}),locked=new Promise<void>((resolve,reject)=>{ready=resolve;setupFailed=reject;});
  const writer=withTenant(admin,async tx=>{await tx.execute(sql`LOCK TABLE department, employment IN ROW EXCLUSIVE MODE`);ready();await released;});
  void writer.catch(setupFailed);let applying:ReturnType<typeof applySystemLabelImport>|undefined;
  try{await locked;applying=applySystemLabelImport(admin,{bytes,mode:'add',token:preview.token,confirmUpdates:false});
    const bounded=new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error('Workbook waited for ordinary writer table locks.')),3000);});
    expect(await Promise.race([applying,bounded])).toMatchObject({imported:1});
  }finally{release();if(timer)clearTimeout(timer);await Promise.allSettled(applying?[writer,applying]:[writer]);}
 });
 it('keeps Global manual text editing available while refusing import updates',async()=>{
  const admin=adminCtx(b),id=(await createDepartment(admin,{companyId:b.companyId,name:'GLOBAL_TEXT_OWNER'})).id;await setLabelGlobal(admin,{kind:'department',labelId:id,isGlobal:true});
  const [user]=await owner.db.insert(s.appUser).values({tenantId:b.tenantId,workosUserId:'origin-text-admin'}).returning();await owner.db.insert(s.roleAssignment).values({tenantId:b.tenantId,appUserId:user.id,role:'hr_admin',companyId:b.companyId});
  const ctx={...admin,userId:user.id,grants:[{role:'hr_admin' as const,companyId:b.companyId}]};
  const bytes=await buildSystemLabelWorkbook({kinds:['department'],references:{companies:[],grades:[],employees:[]},rows:{department:[{Company:b.companyId,Code:'GLOBAL_TEXT_OWNER',Criteria:'global','Criteria Companies':'',Label:'Origin text edit'}]}});
  const preview=await previewSystemLabelImport(ctx,bytes,'update');expect(preview.valid).toBe(false);expect(preview.rows[0].reason).toBe('existing');await expect(applySystemLabelImport(ctx,{bytes,mode:'update',token:preview.token,confirmUpdates:true})).rejects.toThrow('no valid new codes');
  await bulkSaveLabels(ctx,'department',{creates:[],updates:[{id,key:id,name:'GLOBAL_TEXT_OWNER',label:'Origin text edit'}]});
  expect((await owner.db.select().from(s.department).where(eq(s.department.id,id)))[0]).toMatchObject({isGlobal:true,label:'Origin text edit'});
 });
 it('binds export history to the authenticated user and tenant and refuses an employee export',async()=>{
  const bytes=await make();
  const [user]=await owner.db.insert(s.appUser).values({tenantId:b.tenantId,workosUserId:'other-export-user'}).returning();
  await owner.db.insert(s.roleAssignment).values({tenantId:b.tenantId,appUserId:user.id,role:'hr_admin',companyId:b.companyId});
  await expect(previewSystemLabelImport({...adminCtx(b),userId:user.id,grants:[{role:'hr_admin',companyId:b.companyId}]},bytes,'merge')).rejects.toThrow('unavailable to this user');
  const other=await seedBase();await expect(previewSystemLabelImport(adminCtx(other),bytes,'merge')).rejects.toThrow('unavailable to this user');
  await expect(downloadSystemLabelsWithData({...adminCtx(b),roles:['employee'],grants:[{role:'employee',companyId:b.companyId}]},{companyIds:[b.companyId],kinds:['division'],includeInactive:false})).rejects.toThrow('administrator');
 });

 it('keeps exact text, frozen headers, styled cells, dropdowns and opaque hidden export metadata',async()=>{
  const bytes=await make(),wb=XLSX.read(bytes,{type:'buffer',cellStyles:true});
  expect(wb.Sheets.division.A2.v).toBe('00123');expect(wb.Sheets.division.A2.t).toBe('s');expect(wb.Sheets.division.A2.z).toBe('@');
  expect(systemLabelExportId(bytes)).toMatch(/^[0-9a-f-]{36}$/);
  expect(wb.Workbook?.Sheets?.find(s=>s.name==='_Export')?.Hidden).toBe(2);
  const zip=await JSZip.loadAsync(bytes),xml=await zip.file(`xl/worksheets/sheet${wb.SheetNames.indexOf('division')+1}.xml`)!.async('string');
  expect(xml).toContain('state="frozen"');expect(xml).toContain('autoFilter');
  const companyBook=await buildSystemLabelWorkbook({kinds:['department'],references:{companies:[['Company','id']],grades:[],employees:[]}});
  const archive=await JSZip.loadAsync(companyBook),companySheets=XLSX.read(companyBook,{type:'buffer'}).SheetNames;
  const sheet=await archive.file(`xl/worksheets/sheet${companySheets.indexOf('department')+1}.xml`)!.async('string');
  expect(sheet).toContain('dataValidation');expect(sheet).toContain('sqref="A2:A1001"');
  expect(readSystemLabelWorkbook(bytes)[0].values).toMatchObject({Code:'00123',Label:'Original',Description:'Keep this','Sort Order':'7'});
 });
 it('an unchanged re-upload writes no records or import events, including inactive rows',async()=>{
  const bytes=await make();
  const [record]=await owner.db.select().from(s.profileOption).where(eq(s.profileOption.value,'00123'));
  await setProfileOptionActive(adminCtx(b),{id:record.id,isActive:false});
  const archived=await exportBook(),before=await owner.db.select().from(s.domainEvent);
  const preview=await previewSystemLabelImport(adminCtx(b),archived,'add');
  expect(preview).toMatchObject({valid:false,mode:'add'});expect(preview.rows.every(r=>r.reason==='existing'&&!r.selected)).toBe(true);
  await expect(applySystemLabelImport(adminCtx(b),{bytes:archived,mode:'merge',token:preview.token,confirmUpdates:true,selectedKeys:[]})).rejects.toThrow('no valid new codes');
  expect(await owner.db.select().from(s.domainEvent)).toHaveLength(before.length);
  expect(bytes.length).toBeGreaterThan(0);
 });
 it('never interprets blank cells or [CLEAR] as permission to change an exported incumbent',async()=>{
  const bytes=await make();
  for(const changed of [edit(bytes,ws=>{ws.B2.v='Edited';ws.C2.v='';ws.D2.v='';}),edit(bytes,ws=>{ws.C2.v='[CLEAR]';}),edit(bytes,ws=>{ws.B2.v='[CLEAR]';})]){
    const preview=await previewSystemLabelImport(adminCtx(b),changed,'merge');
    expect(preview.rows[0]).toMatchObject({outcome:'error',reason:'existing',before:null});
    await expect(applySystemLabelImport(adminCtx(b),{bytes:changed,mode:'merge',token:preview.token,confirmUpdates:true})).rejects.toThrow('no valid new codes');
  }
  const [row]=await owner.db.select().from(s.profileOption).where(eq(s.profileOption.value,'00123'));
  expect(row).toMatchObject({label:'Original',description:'Keep this',sortOrder:7});
 });
 it('allows a genuinely new row in an audited workbook, binds current state, and refuses forged tokens or selections',async()=>{
  const bytes=await make(),[record]=await owner.db.select().from(s.profileOption).where(eq(s.profileOption.value,'00123'));
  const changed=edit(bytes,ws=>{ws.B2.v='Must not overwrite';ws.A3={t:'s',v:'NEW_FROM_EXPORT'};ws.B3={t:'s',v:'New'};});
  const preview=await previewSystemLabelImport(adminCtx(b),changed,'merge');
  expect(preview).toMatchObject({valid:true,mode:'add'});expect(preview.rows.map(row=>row.outcome)).toEqual(['error','add']);
  await expect(applySystemLabelImport(adminCtx(b),{bytes:changed,mode:'merge',token:'forged',confirmUpdates:true})).rejects.toThrow('changed since preview');
  await expect(previewSystemLabelImport(adminCtx(b),changed,'merge',['foreign:999'])).rejects.toThrow('Invalid row selection');
  await updateProfileOption(adminCtx(b),{id:record.id,label:'Changed after preview',sortOrder:7});
  await expect(applySystemLabelImport(adminCtx(b),{bytes:changed,mode:'merge',token:preview.token,confirmUpdates:true})).rejects.toThrow('changed since preview');
  const refreshed=await previewSystemLabelImport(adminCtx(b),changed,'update');
  expect(await applySystemLabelImport(adminCtx(b),{bytes:changed,mode:'update',token:refreshed.token,confirmUpdates:true})).toMatchObject({imported:1,updated:0,skipped:0,failed:1});
  expect((await owner.db.select().from(s.profileOption).where(eq(s.profileOption.id,record.id)))[0].label).toBe('Changed after preview');
 });
 it('accepts literal formula-looking text without changing it and refuses oversized lists',async()=>{
  const literal=await buildSystemLabelWorkbook({kinds:['division'],references:{companies:[],grades:[],employees:[]},rows:{division:[{Code:'=literal',Label:'+literal',Description:'@literal','Sort Order':'0'}]}});
  expect(readSystemLabelWorkbook(literal)[0].values).toMatchObject({Code:'=literal',Label:'+literal',Description:'@literal'});
  // Board 2026-11-14: one list may fill the 7000-row workbook allowance (production Positions: 1,349); beyond it is refused.
  await expect(buildSystemLabelWorkbook({kinds:['division'],references:{companies:[],grades:[],employees:[]},rows:{division:Array.from({length:7001},(_,i)=>({Code:String(i),Label:'X'}))}})).rejects.toThrow(/Narrow/);
 });
});

/**
 * Board c1deede9 — Export gives exactly the rows on screen: the same list, search, Active / Archived or Inactive
 * choice, Global / Company choice and order. Expected codes below are written out by hand; the last case runs the
 * screens' own page reads through the grids' view function and compares them with the file.
 */
describe('c1deede9 — a filtered export holds exactly the rows on screen',()=>{
 const codes=(bytes:Buffer,sheet:string)=>readSystemLabelWorkbook(bytes).filter(row=>row.sheet===sheet).map(row=>row.values.Code);
 const exportView=(kind:string,view?:LabelView)=>downloadSystemLabelsWithData(adminCtx(b),{companyIds:[b.companyId],kinds:[kind],includeInactive:true,...(view?{view}:{})});
 const header=(bytes:Buffer,sheet:string)=>(XLSX.utils.sheet_to_json(XLSX.read(bytes,{type:'buffer'}).Sheets[sheet],{header:1}) as string[][])[0];
 /** Five departments beside the two the base seed creates (Finance, Operations). */
 async function departments(){
  const admin=adminCtx(b);
  const make=async(name:string,p:{label?:string;description?:string;archived?:boolean;global?:boolean})=>{
   const id=(await createDepartment(admin,{companyId:b.companyId,name})).id;
   await owner.db.update(s.department).set({label:p.label??null,description:p.description??null,archivedAt:p.archived?new Date():null}).where(eq(s.department.id,id));
   if(p.global)await setLabelGlobal(admin,{kind:'department',labelId:id,isGlobal:true});
  };
  await make('OPS_NORTH',{label:'Ops North'});
  await make('OPS_SOUTH',{label:'Ops South',archived:true});
  await make('OPS_GLOBAL',{label:'Ops Global',global:true});
  await make('FINANCE_OPS',{label:'Money',description:'Ops support'});
  await make('HR_DESK',{label:'People'});
 }
 async function divisions(){
  const admin=adminCtx(b);
  for(const [value,label,sortOrder,isActive] of [['ISM_HINDU','Hinduism',3,true],['ISM_BUDDHA','Buddhism',3,true],['ISM_OLD','Animism (old)',9,false],
   ['OLD_TWO','Zoroaster (old)',3,false],['ISLAM','Islam',1,true]] as const)await createProfileOption(admin,{category:'division',value,label,sortOrder,isActive});
 }

 it('narrows by search, status and scope, orders by the chosen column, and keeps every column and heading',async()=>{
  await departments();
  const bytes=await exportView('department',{search:'ops',status:'active',scope:'company',sort:'label',dir:'desc',locale:'en'});
  expect(codes(bytes,'department')).toEqual(['OPS_NORTH','FINANCE_OPS']);
  expect(readSystemLabelWorkbook(bytes).filter(row=>row.sheet==='department').map(row=>row.values.Label)).toEqual(['Ops North','Money']);
  expect(header(bytes,'department')).toEqual([...LABEL_IMPORT_DEFINITIONS.find(d=>d.kind==='department')!.columns,'Status']);
  // The export history records exactly the rows in the file.
  const [event]=await owner.db.select({payload:s.domainEvent.payload}).from(s.domainEvent).where(eq(s.domainEvent.aggregateId,systemLabelExportId(bytes)!));
  expect((event.payload as {count:number}).count).toBe(2);
  expect(codes(await exportView('department',{search:'ops',status:'archived'}),'department')).toEqual(['OPS_SOUTH']);
  expect(codes(await exportView('department',{scope:'global'}),'department')).toEqual(['OPS_GLOBAL']);
  // No column sort: the order the screen reads its rows in (Code), not the internal record order.
  expect(codes(await exportView('department',{search:'ops',status:'active'}),'department')).toEqual(['FINANCE_OPS','OPS_GLOBAL','OPS_NORTH']);
  // A filtered file imports back exactly as before: every existing code is blocked and nothing is written.
  const preview=await previewSystemLabelImport(adminCtx(b),bytes,'add');
  expect(preview.rows.map(row=>row.reason)).toEqual(['existing','existing']);
 });

 it('Profile Options: search, Active or Inactive, and the on-screen Sort Order with equal sort orders in Code order',async()=>{
  await divisions();
  expect(codes(await exportView('division',{search:'ism',status:'active',sort:'sortOrder',dir:'asc'}),'division')).toEqual(['ISM_BUDDHA','ISM_HINDU']);
  expect(codes(await exportView('division',{search:'ism',status:'inactive',sort:'sortOrder',dir:'asc'}),'division')).toEqual(['ISM_OLD']);
  expect(codes(await exportView('division',{search:'ism',sort:'sortOrder',dir:'desc'}),'division')).toEqual(['ISM_OLD','ISM_BUDDHA','ISM_HINDU']);
  expect(codes(await exportView('division',{search:'Zoro'}),'division')).toEqual(['OLD_TWO']);
 });

 it('without a view the export is today\'s: every row, archived included, in the same order as before',async()=>{
  await departments();
  const expected=(await owner.db.select({name:s.department.name}).from(s.department).where(eq(s.department.companyId,b.companyId)).orderBy(asc(s.department.id))).map(row=>row.name);
  expect(expected).toHaveLength(7);
  expect(codes(await exportView('department'),'department')).toEqual(expected);
 });

 it('the grid and the file give the same rows in the same order for the same view',async()=>{
  const admin=adminCtx(b);
  await departments();await divisions();
  await owner.db.insert(s.position).values([{tenantId:b.tenantId,companyId:b.companyId,title:'Ops Driver',jobFamily:'Logistics'},
   {tenantId:b.tenantId,companyId:b.companyId,title:'Clerk',label:'OPS',jobFamily:'Admin'},{tenantId:b.tenantId,companyId:b.companyId,title:'Analyst',jobFamily:'Ops',archivedAt:new Date()}]);
  for(const [code,name,rank] of [['G_A','Alpha',2],['G_B','beta',2],['G_C','Gamma',10],['G_D','Delta',1]] as const)await createJobGrade(admin,{code,name,rank});
  await owner.db.update(s.jobGrade).set({archivedAt:new Date()}).where(and(eq(s.jobGrade.tenantId,b.tenantId),eq(s.jobGrade.code,'G_D')));
  type OrgRead={id:string;code?:string;name?:string;title?:string;jobFamily?:string|null;label?:string|null;description?:string|null;isGlobal:boolean;archivedAt:Date|null};
  // The page maps each read the same way (app/admin/settings/system-labels/page.tsx norm).
  const norm=(r:OrgRead)=>({id:r.id,code:r.code??'',name:r.name??'',title:r.title??'',jobFamily:r.jobFamily??'',label:r.label??'',description:r.description??'',isGlobal:r.isGlobal,archived:!!r.archivedAt});
  const orgCases:[('department'|'position'),LabelView][]=[['department',{status:'active'}],['department',{sort:'label',dir:'asc',locale:'en'}],
   ['department',{search:'o',scope:'company',sort:'archived',dir:'desc',locale:'en'}],['position',{search:'ops'}],['position',{sort:'label',dir:'desc',locale:'en'}]];
  for(const [kind,view] of orgCases){
   const read:OrgRead[]=kind==='department'?await listDepartmentsForLabels(admin):await listPositionsForLabels(admin);
   const screen=applyOrganisationLabelView(read.map(norm),view).map(row=>kind==='department'?row.name:row.title);
   expect(screen.length).toBeGreaterThan(1);
   expect(codes(await exportView(kind,view),kind)).toEqual(screen);
  }
  for(const view of [{sort:'sortOrder',dir:'asc'},{status:'inactive',sort:'label',dir:'desc',locale:'en'},{search:'ism',sort:'isActive',dir:'asc'}] as LabelView[]){
   const screen=applyProfileOptionView((await listAllProfileOptions(admin,{activeOnly:false})).division,view).map(row=>row.value);
   expect(screen.length).toBeGreaterThan(1);
   expect(codes(await exportView('division',view),'division')).toEqual(screen);
  }
  for(const view of [{status:'active',sort:'rank',dir:'asc'},{sort:'name',dir:'desc',locale:'en'},{search:'g_',sort:'archived',dir:'asc'}] as LabelView[]){
   const grades=(await listJobGrades(admin,{includeArchived:true})).map(g=>({code:g.code,name:g.name,rank:g.rank,archived:g.archivedAt!=null}));
   const screen=applyGradeLabelView(grades,view).map(row=>row.code);
   expect(screen.length).toBeGreaterThan(1);
   expect(codes(await exportView('grades',view),'grades')).toEqual(screen);
  }
 });
});

