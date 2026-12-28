/**
 * Board 6d246b0b — "Event" reads "Movement" on the Movement pages. Two promises are proved here:
 *  1. A Movement import file made before the change still imports with the same result: signed workbook and CSV, versions
 *     3, 4, 5 and 6, English and other languages, and the version 5 drop-down entry for Hired. The headings below are the
 *     literal texts the templates printed before the change; they must never be built from the messages.
 *  2. New templates carry the new headings in all six languages and read back, and no text of these pages still says
 *     "event". Synthetic fixtures only (fictional companies, codes and people).
 */
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import ts from 'typescript';
import * as XLSX from 'xlsx';
import {buildMovementWorkbook,movementWorkbookCatalogue,readMovementSource} from '../lib/movement-workbook.server';
import {signMovementTemplate} from '../lib/movement-workbook-metadata.server';
import {movementColumnCaptions,movementHeaderIssue,movementHeaderVersion} from '../lib/movement-import-rows';
import {movementWideCaptions,movementWideHeader} from '../lib/movement-import-wide';
import {EARLIER_MOVEMENT_CAPTIONS,EARLIER_MOVEMENT_HIRED_ENTRIES} from '../lib/movement-earlier-captions';
import {personnelImportLabelResolvers} from '../lib/personnel-import-labels.server';
import {toCsv} from '../lib/csv';
import type {MovementImportCatalog} from '../core/movement-import';

const LOCALES=['en','ms','zh','ta','th','vi'] as const;
type Locale=(typeof LOCALES)[number];
const resolverOf=(locale:Locale)=>personnelImportLabelResolvers[LOCALES.indexOf(locale)];
type Words={eventType:string;movementId:string;hired:string};
/** The words every template printed before the change. */
const OLD:Record<Locale,Words>={
 en:{eventType:'Event Type',movementId:'Movement Event ID',hired:'Hired (only with Remove all existing Movement events)'},
 ms:{eventType:'Jenis Peristiwa',movementId:'ID Peristiwa Pergerakan',hired:'Diambil Bekerja (hanya dengan Alih keluar semua peristiwa Pergerakan sedia ada)'},
 zh:{eventType:'事件类型',movementId:'异动事件编号',hired:'入职（仅在移除所有现有异动事件时）'},
 ta:{eventType:'நிகழ்வு வகை',movementId:'நகர்வு நிகழ்வு ID',hired:'பணியமர்த்தல் (ஏற்கனவே உள்ள அனைத்து நகர்வு நிகழ்வுகளையும் அகற்றும்போது மட்டும்)'},
 th:{eventType:'ประเภทเหตุการณ์',movementId:'รหัสเหตุการณ์การเคลื่อนไหว',hired:'การจ้างงาน (เฉพาะเมื่อนำเหตุการณ์ความเคลื่อนไหวที่มีอยู่ทั้งหมดออก)'},
 vi:{eventType:'Loại sự kiện',movementId:'Mã sự kiện biến động',hired:'Tuyển dụng (chỉ khi Gỡ bỏ tất cả sự kiện Biến động hiện có)'},
};
/** Board af21d85f — the version 5 entry for Hired between the two changes: a file made then keeps importing. */
const HIRED_BEFORE_OVERWRITE:Record<Locale,string>={
 en:'Hired (only with Remove all existing movements)',
 ms:'Diambil Bekerja (hanya dengan Alih keluar semua pergerakan sedia ada)',
 zh:'入职（仅在移除所有现有变动时）',
 ta:'பணியமர்த்தல் (ஏற்கனவே உள்ள அனைத்து நகர்வுகளையும் அகற்றும்போது மட்டும்)',
 th:'การจ้างงาน (เฉพาะเมื่อนำความเคลื่อนไหวที่มีอยู่ทั้งหมดออก)',
 vi:'Tuyển dụng (chỉ khi Gỡ bỏ tất cả biến động hiện có)',
};
/** The words the templates print now. */
const NEW:Record<Locale,Words>={
 en:{eventType:'Movement Type',movementId:'Movement ID',hired:'Hired (only with Overwrite All Existing Movement Records)'},
 ms:{eventType:'Jenis Pergerakan',movementId:'ID Pergerakan',hired:'Diambil Bekerja (hanya dengan Ganti Semua Rekod Pergerakan Sedia Ada)'},
 zh:{eventType:'变动类型',movementId:'变动编号',hired:'入职（仅限“覆盖所有现有变动记录”）'},
 ta:{eventType:'நகர்வு வகை',movementId:'நகர்வு ID',hired:'பணியமர்த்தல் (“ஏற்கனவே உள்ள அனைத்து நகர்வுப் பதிவுகளையும் மாற்றியெழுது” உடன் மட்டும்)'},
 th:{eventType:'ประเภทความเคลื่อนไหว',movementId:'รหัสความเคลื่อนไหว',hired:'การจ้างงาน (เฉพาะเมื่อใช้ เขียนทับบันทึกความเคลื่อนไหวที่มีอยู่ทั้งหมด)'},
 vi:{eventType:'Loại biến động',movementId:'Mã biến động',hired:'Tuyển dụng (chỉ với Ghi đè toàn bộ hồ sơ biến động hiện có)'},
};
/** Whole header rows as printed before the change, in three of the languages. Version 3 is the first eight of version 4. */
const OLD_HEADERS={
 en:{
  v4:['Company ID','Employee ID','Employee Name','Effective Date','Event Type','System Fields','Before','After','Action','Movement Event ID','Reason'],
  v5:['Employee ID','Employee Name','Effective Date','Event Type','System Fields','New value','Reason'],
  v6:['Employee ID','Employee Name (Optional)','Effective Date','Event Type','Company','Business Group','Department','Position','Job Grade','Employment Type','Division',
   'Branch','Region','Line','Section','Team','Base','Category','Group Join Date (First Hired)','Join Date','Probation Period — Value','Probation Period — Unit',
   'Extended Probation Period — Value','Extended Probation Period — Unit','Confirmation Date','Notice Before Confirmation — Value','Notice Before Confirmation — Unit',
   'Notice After Confirmation — Value','Notice After Confirmation — Unit','Tender Resignation Date','Resignation Date','Last Working Date','Direct Superior','Basic salary',
   'Pay Mode','Payment Method','Currency','Payment Term','Rate (per day) / (per hours)','Work Location','Termination Reason','Contract End Date','Remarks'],
 },
 ms:{
  v4:['ID Syarikat','ID Pekerja','Nama Pekerja','Tarikh Berkuat Kuasa','Jenis Peristiwa','Medan Sistem','Sebelum','Selepas','Tindakan','ID Peristiwa Pergerakan','Sebab'],
  v5:['ID Pekerja','Nama Pekerja','Tarikh Berkuat Kuasa','Jenis Peristiwa','Medan Sistem','Nilai baharu','Sebab'],
  v6:['ID Pekerja','Nama Pekerja (Pilihan)','Tarikh Berkuat Kuasa','Jenis Peristiwa','Syarikat','Kumpulan Perniagaan','Jabatan','Jawatan','Gred Jawatan','Jenis Pekerjaan',
   'Bahagian','Cawangan','Wilayah','Barisan','Seksyen','Pasukan','Pangkalan','Kategori','Tarikh Sertai Kumpulan (Pengambilan Pertama)','Tarikh Sertai',
   'Tempoh Percubaan — Nilai','Tempoh Percubaan — Unit','Tempoh Percubaan Lanjutan — Nilai','Tempoh Percubaan Lanjutan — Unit','Tarikh Pengesahan',
   'Notis Sebelum Pengesahan — Nilai','Notis Sebelum Pengesahan — Unit','Notis Selepas Pengesahan — Nilai','Notis Selepas Pengesahan — Unit',
   'Tarikh Hantar Peletakan Jawatan','Tarikh Peletakan Jawatan','Tarikh Hari Bekerja Terakhir','Penyelia Langsung','Gaji Pokok','Mod Bayaran','Kaedah Pembayaran',
   'Mata Wang','Terma Pembayaran','Kadar (sehari) / (sejam)','Lokasi Kerja','Sebab Penamatan','Tarikh Tamat Kontrak','Catatan'],
 },
 zh:{
  v4:['公司编号','员工编号','员工姓名','生效日期','事件类型','系统字段','变更前','变更后','操作','异动事件编号','原因'],
  v5:['员工编号','员工姓名','生效日期','事件类型','系统字段','新值','原因'],
  v6:['员工编号','员工姓名（可选）','生效日期','事件类型','公司','业务组','部门','职位','职级','雇佣类型','事业部','分行','区域','产品线','科室','团队','基地','类别','集团入职日期（首次入职）','入职日期',
   '试用期 — 数值','试用期 — 单位','延长试用期 — 数值','延长试用期 — 单位','转正日期','转正前通知期 — 数值','转正前通知期 — 单位','转正后通知期 — 数值','转正后通知期 — 单位','提交辞职日期',
   '辞职日期','最后工作日','直属上级','基本工资','支付方式','付款方式','货币','付款周期','费率（每日）/（每小时）','工作地点','终止原因','合同结束日期','备注'],
 },
} as const;
type Version=3|4|5|6;
const VERSIONS=[3,4,5,6] as const;
const oldHeader=(locale:keyof typeof OLD_HEADERS,version:Version):string[]=>version===3?OLD_HEADERS[locale].v4.slice(0,8):[...OLD_HEADERS[locale][`v${version}` as const]];
/** The same header as the templates print it now: only the two renamed captions differ. */
const newHeader=(locale:keyof typeof OLD_HEADERS,version:Version)=>oldHeader(locale,version).map(caption=>
 caption===OLD[locale].eventType?NEW[locale].eventType:caption===OLD[locale].movementId?NEW[locale].movementId:caption);

const tenant='11111111-1111-4111-8111-111111111111',department='33333333-3333-4333-8333-333333333333';
const MOVEMENT='7d1c2e4a-5b6f-4a8b-9c0d-1e2f3a4b5c6d',OTHER='0b7c9d2e-3f4a-4b5c-8d6e-7f8091a2b3c4';
const types=[{code:'transfer',label:'Transfer',behaviour:'transfer'},{code:'salaryadjustment',label:'Salary Adjustment',behaviour:'salaryAdjustment'}];
/** The catalogue hash the templates of `types` were signed with before the change, computed apart from the code. */
const CATALOGUE='c1e85fdef6963d256ba9cae485628ef339bf05e220bbc9133ae89613bec8eead';
const catalog:MovementImportCatalog={types,companies:[{value:tenant,label:'Fictional A'}],fields:{departmentId:[{value:department,codes:['FIN'],label:'Finance'}]}};
const companies=[{companyId:tenant,code:'FICA',name:'Fictional A',catalog}];
const at=(r:number,c:number)=>XLSX.utils.encode_cell({r,c});
const source=(name:string,bytes:Buffer)=>readMovementSource(name,bytes,{tenantId:tenant,types,resolve:resolverOf('en')});
const csv=(header:readonly string[],rows:readonly string[][])=>source('m.csv',Buffer.from(toCsv([[...header],...rows])));
const wide=(cells:Record<number,string>)=>Array.from({length:43},(_,c)=>cells[c]??'');
/** The same typed rows in every file of a version; `hired` is the drop-down entry that file's template offered. */
const rowsOf=(version:Version,hired:string):string[][]=>version===3?[
 ['FICA','E1042','Alex Example','01-Jan-2027','Transfer','departmentId','','FIN'],
 ['FICA','E1043','','01-Jan-2027','Salary Adjustment','basicSalary','3000','3500'],
]:version===4?[
 ['FICA','E1042','Alex Example','01-Jan-2027','Transfer','departmentId','','FIN','','',''],
 ['FICA','E1043','','','','basicSalary','3000','3500','Update',MOVEMENT,'Salary keyed wrong'],
 ['FICA','E1044','','','','','','','Delete',OTHER,'Wrong employee'],
]:version===5?[
 ['E1042','Alex Example','01-Jan-2027','Transfer','departmentId','FIN','Moved to Finance'],
 ['E1043','','15-Feb-2024',hired,'basicSalary','3000',''],
]:[
 wide({0:'E1042',1:'Alex Example',2:'01-Jan-2027',3:'Transfer',6:'FIN',42:'Moved to Finance'}),
 wide({0:'E1043',2:'01-Jan-2027',3:'Salary Adjustment',33:'3500'}),
];
/** What those rows mean, written out: the result a file made before the change must still give. */
const EXPECTED:Record<Version,object[]>={
 3:[{row:2,companyCode:'FICA',employeeCode:'E1042',errors:[],cells:{kind:'transfer',effectiveDate:'01-Jan-2027',departmentId:'FIN'}},
  {row:3,companyCode:'FICA',employeeCode:'E1043',errors:[],cells:{kind:'salaryadjustment',effectiveDate:'01-Jan-2027',basicSalary:'3500'},before:{basicSalary:'3000'}}],
 4:[{row:2,companyCode:'FICA',employeeCode:'E1042',errors:[],cells:{kind:'transfer',effectiveDate:'01-Jan-2027',departmentId:'FIN'}},
  {row:3,employeeCode:'E1043',errors:[],action:'update',movementId:MOVEMENT,reason:'Salary keyed wrong',cells:{basicSalary:'3500'},before:{basicSalary:'3000'}},
  {row:4,employeeCode:'E1044',errors:[],action:'delete',movementId:OTHER,reason:'Wrong employee',cells:{}}],
 5:[{row:2,companyFromEmployee:true,employeeCode:'E1042',errors:[],cells:{kind:'transfer',effectiveDate:'01-Jan-2027',departmentId:'FIN',remarks:'Moved to Finance'}},
  {row:3,companyFromEmployee:true,employeeCode:'E1043',errors:[],hired:true,cells:{kind:'hired',effectiveDate:'15-Feb-2024',basicSalary:'3000'}}],
 6:[{row:2,wide:true,companyFromEmployee:true,employeeCode:'E1042',errors:[],cells:{kind:'transfer',effectiveDate:'01-Jan-2027',departmentId:'FIN',remarks:'Moved to Finance'}},
  {row:3,wide:true,companyFromEmployee:true,employeeCode:'E1043',errors:[],cells:{kind:'salaryadjustment',effectiveDate:'01-Jan-2027',basicSalary:'3500'}}],
};
/** A signed workbook with this exact header row, signed as the template of that version signed its captions. */
async function workbook(version:Version,header:readonly string[],rows:readonly string[][]){
 const built=await buildMovementWorkbook({tenantId:tenant,types,companies,resolve:resolverOf('en'),version:version===3?4:version});
 const wb=XLSX.read(built,{type:'buffer',cellFormula:true}),sheet=wb.Sheets.Movements;
 if(version===3){for(const c of ['I','J','K'])for(let r=1;r<=201;r++)delete sheet[c+r];sheet['!ref']='A1:H201';}
 header.forEach((v,c)=>{sheet[at(0,c)]={t:'s',v};});
 rows.forEach((row,r)=>row.forEach((v,c)=>{if(v)sheet[at(r+1,c)]={t:'s',v};}));
 const meta=signMovementTemplate({tenantId:tenant,downloadedAt:new Date().toISOString(),catalogue:CATALOGUE,captions:[...header],version});
 wb.Sheets._meta=XLSX.utils.aoa_to_sheet([[JSON.stringify(meta)]]);
 return Buffer.from(XLSX.write(wb,{type:'buffer',bookType:'xlsx',compression:true}));
}
beforeEach(()=>{vi.stubEnv('MOVEMENT_IMPORT_WORKBOOK_KEY',Buffer.alloc(32,9).toString('base64url'));vi.stubEnv('MOVEMENT_IMPORT_WORKBOOK_KEY_ID','public-fixture-only');});
afterEach(()=>{vi.unstubAllEnvs();});

describe('Movement import files made before the wording change',()=>{
 for(const locale of ['en','ms','zh'] as const)for(const version of VERSIONS){
  it(`reads the ${locale} version ${version} CSV and signed workbook with the earlier headings, with the same result`,async()=>{
   const earlier=oldHeader(locale,version);
   expect(earlier).toHaveLength({3:8,4:11,5:7,6:43}[version]);expect(earlier).toContain(OLD[locale].eventType);
   const oldCsv=await csv(earlier,rowsOf(version,OLD[locale].hired));
   expect(oldCsv.fileErrors).toEqual([]);expect(oldCsv.records).toHaveLength(EXPECTED[version].length);expect(oldCsv.records).toMatchObject(EXPECTED[version]);
   // Exactly what the same rows give under the headings printed now.
   expect(oldCsv).toEqual(await csv(newHeader(locale,version),rowsOf(version,NEW[locale].hired)));
   const oldBook=await source('m.xlsx',await workbook(version,earlier,rowsOf(version,OLD[locale].hired)));
   expect(oldBook.fileErrors).toEqual([]);expect(oldBook.records).toHaveLength(EXPECTED[version].length);expect(oldBook.records).toMatchObject(EXPECTED[version]);
   expect(oldBook).toEqual(await source('m.xlsx',await workbook(version,newHeader(locale,version),rowsOf(version,NEW[locale].hired))));
  },60_000);
 }
 it('knows the earlier headings of all six languages in every version, and only in their own column',()=>{
  for(const locale of LOCALES){
   const resolve=resolverOf(locale),earlier=(captions:string[])=>captions.map(c=>c===NEW[locale].eventType?OLD[locale].eventType:c===NEW[locale].movementId?OLD[locale].movementId:c);
   for(const version of [3,4,5] as const){
    const header=earlier(movementColumnCaptions(resolve,version));
    expect(header,`${locale} ${version}`).toContain(OLD[locale].eventType);
    expect(movementHeaderVersion(header,personnelImportLabelResolvers),`${locale} ${version}`).toBe(version);
    expect(movementHeaderIssue(header,personnelImportLabelResolvers)).toBeNull();
   }
   const sheet=earlier(movementWideCaptions(resolve));
   expect(sheet[3]).toBe(OLD[locale].eventType);expect(movementWideHeader(sheet,personnelImportLabelResolvers),locale).toBe(true);
   // The two earlier captions swapped, or in another column, are a changed layout and not a known one.
   const four=movementColumnCaptions(resolve,4);four[4]=OLD[locale].movementId;four[9]=OLD[locale].eventType;
   expect(movementHeaderVersion(four,personnelImportLabelResolvers),locale).toBeNull();
  }
 });
 it('reads the earlier drop-down entry for Hired in every language as the hire',async()=>{
  for(const locale of LOCALES){
   const read=await csv(OLD_HEADERS.en.v5,[['E1043','','15-Feb-2024',OLD[locale].hired,'basicSalary','3000','']]);
   expect(read.fileErrors,locale).toEqual([]);expect(read.records,locale).toMatchObject([{hired:true,errors:[],cells:{kind:'hired',basicSalary:'3000'}}]);
   expect(await csv(OLD_HEADERS.en.v5,[['E1043','','15-Feb-2024',NEW[locale].hired,'basicSalary','3000','']]),locale).toEqual(read);
   expect(await csv(OLD_HEADERS.en.v5,[['E1043','','15-Feb-2024',HIRED_BEFORE_OVERWRITE[locale],'basicSalary','3000','']]),locale).toEqual(read);
  }
 });
 it('keeps the list of earlier texts complete, and the signed catalogue as it was',()=>{
  expect([...EARLIER_MOVEMENT_CAPTIONS.eventType]).toEqual(LOCALES.map(locale=>OLD[locale].eventType));
  expect([...EARLIER_MOVEMENT_CAPTIONS.movementId]).toEqual(LOCALES.map(locale=>OLD[locale].movementId));
  expect([...EARLIER_MOVEMENT_HIRED_ENTRIES]).toEqual([...LOCALES.map(locale=>OLD[locale].hired),...LOCALES.map(locale=>HIRED_BEFORE_OVERWRITE[locale])]);
  expect(movementWorkbookCatalogue({types})).toBe(CATALOGUE);
 });
});

describe('Movement import templates made after the wording change',()=>{
 it.each(LOCALES)('carry the new headings in %s and read back, as a workbook and as CSV',async locale=>{
  const resolve=resolverOf(locale);
  for(const version of [4,5,6] as const){
   const wb=XLSX.read(await buildMovementWorkbook({tenantId:tenant,types,companies,resolve,version}),{type:'buffer',cellFormula:true}),sheet=wb.Sheets.Movements;
   const header=Array.from({length:{4:11,5:7,6:43}[version]},(_,c)=>String(sheet[at(0,c)]?.v??''));
   expect(header[version===4?4:3]).toBe(NEW[locale].eventType);
   if(version===4)expect(header[9]).toBe(NEW[locale].movementId);
   expect(header.filter(c=>c===OLD[locale].eventType||c===OLD[locale].movementId)).toEqual([]);
   // The drop-down offers the new Hired entry; the earlier one is read but no longer offered.
   const listed=Object.values(wb.Sheets.Lists).map(cell=>cell&&typeof cell==='object'&&'v' in cell?String(cell.v):'');
   if(version===5)expect(listed).toContain(NEW[locale].hired);
   expect(listed).not.toContain(OLD[locale].hired);
   const rows=rowsOf(version,NEW[locale].hired);
   rows.forEach((row,r)=>row.forEach((v,c)=>{if(v)sheet[at(r+1,c)]={t:'s',v};}));
   const read=await source('m.xlsx',Buffer.from(XLSX.write(wb,{type:'buffer',bookType:'xlsx',compression:true})));
   expect(read.fileErrors,`${locale} ${version}`).toEqual([]);expect(read.records).toHaveLength(EXPECTED[version].length);expect(read.records).toMatchObject(EXPECTED[version]);
   expect((await csv(header,rows)).records).toMatchObject(EXPECTED[version]);
  }
 },60_000);
});

const root=path.resolve(__dirname,'..');
const flat=(value:unknown,prefix=''):[string,string][]=>typeof value==='string'?[[prefix,value]]:value&&typeof value==='object'?Object.entries(value).flatMap(([k,v])=>flat(v,prefix?`${prefix}.${k}`:k)):[];
const messagesOf=(locale:Locale)=>flat(JSON.parse(fs.readFileSync(path.join(root,`messages/${locale}.json`),'utf8')));
/** The word "event" in each language, as these pages used it. */
const EVENT_WORD:Record<Locale,RegExp>={en:/\bevents?\b/i,ms:/\b(?:peristiwa|acara)\b/i,zh:/事件/,ta:/நிகழ்வ/,th:/เหตุการณ์/,vi:/sự kiện/i};
/** The messages of the Movement tab, Movement Settings, the Movement import and the pages that show the same record. */
const AREAS=['people.import.movement.','people.detail.movement.','people.detail.salaryRecording.','people.detail.benefitEffective.','people.detail.resignationInformation.',
 'people.detail.reportingLineBlocked.','people.detail.correctionCompanyConflict.','people.detail.assignmentBlocked.','people.informationCorrection.','importErrorLogMovement.','movementSettings.',
 'peopleSettingsHub.movement.','personnelPostings.','offboardingPostings.','contractPostings.','automation.editor.posting'] as const;
/** Code that writes English text for the same pages (refusals, workbook texts, fallbacks). */
const CODE=/^(?:app|components|core|lib)\/.*movement.*\.tsx?$|^core\/(?:information-correction|personnel-salary-recording|personnel-posting|resignation-journey)\.ts$|^app\/lifecycle\/offboarding\/postings\/.*\.tsx?$/;
/** Agreed exceptions: the earlier texts the import still reads, and a workflow's own chain of events. */
const CODE_EXCEPTIONS=['Event Type','Movement Event ID','Hired (only with Remove all existing Movement events)','The workflow event chain is too deep. Review its configuration.'];
function writtenTexts(file:string){
 const sf=ts.createSourceFile(file,fs.readFileSync(path.join(root,file),'utf8'),ts.ScriptTarget.Latest,true,file.endsWith('x')?ts.ScriptKind.TSX:ts.ScriptKind.TS),out:string[]=[];
 const visit=(node:ts.Node)=>{
  if(ts.isTaggedTemplateExpression(node))return; // SQL
  if(ts.isStringLiteralLike(node)||ts.isTemplateHead(node)||ts.isTemplateMiddle(node)||ts.isTemplateTail(node)||ts.isJsxText(node))out.push(node.text.trim());
  ts.forEachChild(node,visit);
 };
 visit(sf);return out;
}
describe('the wording of the Movement pages',()=>{
 it.each(LOCALES)('no message of these pages says "event" in %s',locale=>{
  const messages=messagesOf(locale);
  for(const area of AREAS)expect(messages.some(([key])=>key.startsWith(area)),area).toBe(true);
  // `{event}` is a placeholder name, not a word on the page.
  expect(messages.filter(([key,text])=>AREAS.some(area=>key.startsWith(area))&&EVENT_WORD[locale].test(text.replaceAll('{event}',''))).map(([key,text])=>`${key}: ${text}`)).toEqual([]);
 });
 it('no text written in the code of these pages says "event", apart from the agreed exceptions',()=>{
  const files=execFileSync('git',['ls-files','app','components','core','lib'],{cwd:root,encoding:'utf8',maxBuffer:64*1024*1024}).split('\n').filter(file=>CODE.test(file));
  expect(files).toEqual(expect.arrayContaining(['core/movement.ts','lib/movement-workbook.server.ts','lib/movement-import-rows.ts','app/admin/personnel/import/movement-import.tsx']));
  const found=files.flatMap(file=>writtenTexts(file).filter(text=>/\s/.test(text)&&/\bevents?\b/i.test(text)).map(text=>({file,text})));
  expect(found.filter(({text})=>!CODE_EXCEPTIONS.includes(text))).toEqual([]);
  expect(found.map(({text})=>text).sort()).toEqual([...CODE_EXCEPTIONS].sort());
 });
 it('keeps the word where an event is not a movement (special leave, calendar)',()=>{
  const en=new Map(messagesOf('en'));
  expect(en.get('leave.eventQuota.eventDateLabel')).toBe('Event date');
  expect(en.get('employeeHome.calendar.empty')).toBe('No recorded events this month.');
 });
});
