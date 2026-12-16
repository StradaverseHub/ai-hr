/** Personnel "All employee details" export: the report-field access read (masterReportFieldsTx) answers every company
 * of the file in a fixed number of statements, not twenty per company (docs/SCALE-AND-RELEASE-RULES.md rule 2). Found
 * while building board 07593f98: a whole-tenant download of a 74-company fixture took 1,518 statements against 55 for
 * one company, because the reader ran a scope check, a role read and six permission reads of three statements each
 * for every company of the file.
 *
 * Fictional fixture: test/performance/personnel-scale-fixture.ts (1,000 employments in 4 companies) widened with 70
 * more companies of 4 employees each. Callers: the group HR administrator, the fixture's scoped manager (company HR on
 * B, so its descendant C, and on D; Workforce view denied on C) and a wide scoped manager (company HR grants on B, D
 * and the 70 others). The previous reader, verbatim, is the oracle: the same fields or the same refusal for every
 * caller, company set and payroll permission layout, and the same file byte for byte. Every read runs as ai_hr_app
 * under RLS; fixture rows are written by the migration owner, like the scale fixture itself. */
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
const state=vi.hoisted(()=>({
 session:undefined as unknown,
 mode:'current' as 'current'|'oracle',
 oracle:undefined as undefined|((...args:never[])=>Promise<unknown>),
 fieldCounts:[] as number[],
}));
vi.mock('../lib/session',async importOriginal=>({...(await importOriginal<typeof import('../lib/session')>()),getSession:async()=>state.session}));
vi.mock('next/cache',()=>({revalidatePath:()=>{},revalidateTag:()=>{}}));
vi.mock('next/navigation',()=>({
 redirect:(path:string)=>{throw new Error('NEXT_REDIRECT:'+path);},notFound:()=>{throw new Error('NEXT_NOT_FOUND');},
 useRouter:()=>({refresh:()=>{},push:()=>{},replace:()=>{}}),usePathname:()=>'/admin/personnel',useSearchParams:()=>new URLSearchParams(),
}));
vi.mock('next/headers',()=>({cookies:async()=>({get:()=>undefined}),headers:async()=>new Headers()}));
vi.mock('next-intl/server',async()=>{
 const {createTranslator}=await import('next-intl');
 const {readFileSync}=await import('node:fs');
 const {fileURLToPath}=await import('node:url');
 const messages=JSON.parse(readFileSync(fileURLToPath(new URL('../messages/en.json',import.meta.url)),'utf8'));
 return {getLocale:async()=>'en',getTranslations:async(ns?:string|{namespace?:string})=>createTranslator({locale:'en',messages,
  namespace:(typeof ns==='string'?ns:ns?.namespace) as never,onError:()=>{}})};
});
// Every reader of report fields (the export's details plan included) goes through this module. 'current' is the code
// under test; 'oracle' swaps in the previous reader below.
vi.mock('../core/employee-master-access',async importOriginal=>{
 const actual=await importOriginal<typeof import('../core/employee-master-access')>();
 return {...actual,masterReportFieldsTx:async(...args:Parameters<typeof actual.masterReportFieldsTx>)=>{
  const fields=state.mode==='oracle'
   ?await state.oracle!(...(args as unknown as never[])) as Awaited<ReturnType<typeof actual.masterReportFieldsTx>>
   :await actual.masterReportFieldsTx(...args);
  state.fieldCounts.push(fields.length);
  return fields;
 }};
});
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext,type Tx,type Grant} from '../db/client';
import {PERSONNEL_FIELDS,type PersonnelFieldDescriptor,type PersonnelFieldSensitivity} from '../lib/personnel-field-registry';
import {resolvePayrollPermission} from '../packs/payroll/service';
import {isModuleEnabled} from '../core/entitlements';
import {assertReportPrincipalTx,MASTER_REPORT_CATEGORIES,MasterReportAccessError,masterReportFieldsTx,type MasterReportCategory} from '../core/employee-master-access';
import {planPersonnelExportDetailsTx} from '../core/personnel-list-export-details';
import {GET as exportPersonnel} from '../app/admin/personnel/export/route';
import {closeAll,migrateTestDb,owner} from './harness';
import {observeStatements,type Captured} from './helpers/statement-observer';
import {restoreWorkforceCapabilityCatalogue,seedPersonnelScaleFixture,type PersonnelScaleFixture} from './performance/personnel-scale-fixture';

// ── The previous reader, verbatim (core/employee-master-access.ts at 7b6ccef5a7): the oracle ──────────────
const CATEGORY:Record<PersonnelFieldSensitivity,MasterReportCategory>={personnel:'personnel',identity:'identity',bank:'bank',payroll:'compensation',statutory:'statutory',restricted:'confidential_hr',attendance:'personnel',leave:'personnel',documents:'confidential_hr'};
const MODULE:Partial<Record<PersonnelFieldSensitivity,string>>={payroll:'payroll',statutory:'payroll',attendance:'attendance',leave:'leave'};
async function oracleFieldsTx(tx:Tx,ctx:SessionContext,companyIds:readonly string[]):Promise<PersonnelFieldDescriptor[]>{
  if(!ctx.userId||!companyIds.length)return [];
  await assertReportPrincipalTx(tx,ctx);
  const access=new Map<string,Set<MasterReportCategory>>();
  for(const companyId of companyIds){
    const [scope]=await tx.execute(sql`select exists(select 1 from company where id=${companyId}::uuid and tenant_id=app.current_tenant_id()) as allowed`) as unknown as {allowed:boolean}[];
    if(!scope?.allowed)throw new MasterReportAccessError();
    // The existing granular resolver accepts role names. Strip grants that do not cover THIS company
    // before passing them; a role in another company must not satisfy this company's report category.
    const rows=await tx.execute(sql`select role from unnest(app.current_roles()) as role where app.has_role_for(role,${companyId}::uuid)`) as unknown as {role:string}[];
    const roles=rows.map(row=>row.role), scopedContext={...ctx,roles,grants:ctx.grants?.filter(grant=>roles.includes(grant.role))};
    const allowed=new Set<MasterReportCategory>();
    for(const category of MASTER_REPORT_CATEGORIES)if(await resolvePayrollPermission(tx,scopedContext,`report.read.${category}`,companyId))allowed.add(category);
    if(!allowed.has('personnel'))throw new MasterReportAccessError();
    access.set(companyId,allowed);
  }
  return PERSONNEL_FIELDS.filter(field=>companyIds.every(companyId=>{
    if(!access.get(companyId)?.has(CATEGORY[field.sensitivity]))return false;
    // Employment history is confidential HR; its monetary cells require compensation as well.
    if(['movement','movementComparison','hireCorrection'].includes(field.owner)&&['basicSalary','originalValue','correctedValue'].includes(field.ownerField)&&!access.get(companyId)?.has('compensation'))return false;
    const module=MODULE[field.sensitivity];return !module||isModuleEnabled(ctx,module,companyId);
  }));
}
state.oracle=oracleFieldsTx as never;

// ── Fixture ──────────────────────────────────────────────────────────────────────────────────────────
const EMPLOYMENTS=1000,EXTRA_COMPANIES=70,PER_EXTRA_COMPANY=4;
let f:PersonnelScaleFixture,tenant='',extra:string[]=[],wide:SessionContext;
// The seed and clean-up hooks: at most about 30 s together on run 49532537576 (the file's 297 s less its cases' 265 s).
const HOOK_MS=90_000;

beforeAll(async()=>{
 await migrateTestDb();
 f=await seedPersonnelScaleFixture(EMPLOYMENTS);
 tenant=f.base.tenantId;
 await owner.client`insert into company(tenant_id,legal_name,company_label)
  select ${tenant}::uuid,'Fictional Set Branch '||lpad(n::text,3,'0'),'FS'||lpad(n::text,3,'0') from generate_series(1,${EXTRA_COMPANIES}::int) n`;
 extra=(await owner.client<{id:string}[]>`select id from company where tenant_id=${tenant}::uuid and company_label like 'FS%' order by company_label`).map(row=>row.id);
 expect(extra).toHaveLength(EXTRA_COMPANIES);
 const prefix=randomUUID().slice(0,24);
 await owner.client.unsafe(`insert into person(id,tenant_id,full_name,primary_email)
  select ('${prefix}'||lpad(n::text,12,'0'))::uuid,$1::uuid,'Fictional Set Person '||n,'fictional.set.'||n||'@example.invalid'
  from generate_series(1,$2::int) n`,[tenant,EXTRA_COMPANIES*PER_EXTRA_COMPANY]);
 await owner.client.unsafe(`insert into employment(tenant_id,person_id,company_id,employee_code,hired_on)
  select $1::uuid,('${prefix}'||lpad(n::text,12,'0'))::uuid,($3::uuid[])[1+(n-1)/${PER_EXTRA_COMPANY}],'FS'||lpad(n::text,6,'0'),date '2022-02-01' + n
  from generate_series(1,$2::int) n`,[tenant,EXTRA_COMPANIES*PER_EXTRA_COMPANY,extra]);
 // The added companies' employees have no assignment history, so the details read resolves their company through
 // companyOnDate. Two such employees in each of the fixture's companies as well, so a one-company file takes the same
 // reads as a many-company file (run 49529280156: 37 statements for company D alone against 40 with added companies).
 const unplaced=randomUUID().slice(0,24),own=[f.companies.a,f.companies.b,f.companies.c,f.companies.d];
 await owner.client.unsafe(`insert into person(id,tenant_id,full_name,primary_email)
  select ('${unplaced}'||lpad(n::text,12,'0'))::uuid,$1::uuid,'Fictional Unplaced Person '||n,'fictional.unplaced.'||n||'@example.invalid'
  from generate_series(1,8) n`,[tenant]);
 await owner.client.unsafe(`insert into employment(tenant_id,person_id,company_id,employee_code,hired_on)
  select $1::uuid,('${unplaced}'||lpad(n::text,12,'0'))::uuid,($2::uuid[])[1+n%4],'FU'||lpad(n::text,6,'0'),date '2021-03-01' + n
  from generate_series(1,8) n`,[tenant,own]);
 // The wide scoped manager: company HR grants on B (so C), D and every added company; no group-wide role.
 const [person]=await owner.client<{personId:string}[]>`select e.person_id as "personId" from employment e
  where e.tenant_id=${tenant}::uuid and e.company_id=${f.companies.d}::uuid and e.terminated_on is null order by e.employee_code limit 1`;
 const [user]=await owner.client<{id:string}[]>`insert into app_user(tenant_id,workos_user_id,person_id)
  values(${tenant}::uuid,${'fictional-wide-manager-'+randomUUID()},${person.personId}::uuid) returning id`;
 const granted=[f.companies.b,f.companies.d,...extra];
 await owner.client`insert into role_assignment(tenant_id,app_user_id,company_id,role)
  select ${tenant}::uuid,${user.id}::uuid,company_id,'hr_admin' from unnest(${granted}::uuid[]) company_id`;
 for(const table of ['company','person','employment','app_user','role_assignment'])await owner.client.unsafe('analyze '+table);
 wide={tenantId:tenant,userId:user.id,personId:person.personId,roles:['hr_admin'],
  grants:granted.map((companyId):Grant=>({role:'hr_admin',companyId})),entitlements:f.admin.entitlements};
},HOOK_MS);
afterAll(async()=>{try{await restoreWorkforceCapabilityCatalogue();}finally{await closeAll();}},HOOK_MS);

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────────
/** Bind lists differ only in length with the companies; everything else in a statement's text is its shape. */
const shapeOf=(text:string)=>text.replace(/\s+/g,' ').trim().replace(/\$\d+/g,'$').replace(/(\$[^,()\s]*)(?:, \1)*/g,'$1…');
function mostRepeated(statements:readonly Captured[]){
 const counts=new Map<string,number>();
 for(const statement of statements){const shape=shapeOf(statement.sql);counts.set(shape,(counts.get(shape)??0)+1);}
 return [...counts].sort((a,b)=>b[1]-a[1]).slice(0,4).map(([shape,count])=>({count,sql:shape.slice(0,160)}));
}
/** Statement shapes `a` sends more often than `b`, with the difference. */
function shapeDifference(a:readonly Captured[],b:readonly Captured[]){
 const count=(list:readonly Captured[])=>{const out=new Map<string,number>();for(const statement of list){const shape=shapeOf(statement.sql);out.set(shape,(out.get(shape)??0)+1);}return out;};
 const [left,right]=[count(a),count(b)];
 return [...left].filter(([shape,n])=>n>(right.get(shape)??0)).map(([shape,n])=>({more:n-(right.get(shape)??0),sql:shape.slice(0,300)}));
}
type Download={status:number;bytes:Buffer;disposition:string|null;type:string|null;statements:Captured[];fieldCounts:number[];ms:number};
async function download(label:string,ctx:SessionContext,companies:readonly string[]|null,mode:'current'|'oracle'):Promise<Download>{
 state.session=ctx;state.mode=mode;state.fieldCounts=[];
 try{
  const query=new URLSearchParams({mode:'all'});
  for(const id of companies??[])query.append('companies',id);
  const observed=await observeStatements(async()=>{
   const response=await exportPersonnel(new Request('http://x/admin/personnel/export?'+query));
   return {status:response.status,bytes:Buffer.from(await response.arrayBuffer()),disposition:response.headers.get('Content-Disposition'),type:response.headers.get('Content-Type')};
  });
  const out={...observed.result,statements:observed.statements,fieldCounts:[...state.fieldCounts],ms:Math.round(observed.ms)};
  // A refused download names the statements it sent last (the cancelled one among them) and how long it ran.
  if(out.status!==200)console.info('PERSONNEL_EXPORT_COMPANY_FAILED '+JSON.stringify({label,mode,status:out.status,body:out.bytes.toString('utf8').slice(0,200),
   ms:out.ms,statements:out.statements.length,last:out.statements.slice(-4).map(statement=>shapeOf(statement.sql).slice(0,600))}));
  expect.soft(out.status,`${label} (${mode}) download status`).toBe(200);
  return out;
 }finally{state.mode='current';}
}
const readIn=<T>(ctx:SessionContext,read:(tx:Tx)=>Promise<T>)=>withTenant(ctx,read,{readOnlySnapshot:true});

type Outcome={fields:string[]}|{refused:string};
async function outcome(read:()=>Promise<PersonnelFieldDescriptor[]>):Promise<Outcome>{
 try{return {fields:(await read()).map(field=>field.id)};}
 catch(error){if(error instanceof MasterReportAccessError)return {refused:error.name};throw error;}
}

describe('Personnel export: report-field access for every company of the file at once',()=>{
 // Case timeouts are about 3x the times measured on GitHub Actions (alpha-focused-checks run 49532537576), as
 // docs/SCALE-AND-RELEASE-RULES.md rule 15 asks: 143 s for the first case and 119 s for the permission matrix, which
 // run the previous reader (twenty statements a company) at 72 and 74 companies; the scoped manager's file took 3 s.
 // The wide scoped manager is measured on the reader and the details plan only. Its download is refused before the
 // details are read, with either reader: the Personnel listing statement (app.personnel_filter_companies …) runs past
 // the 20-second statement bound for a user with company HR grants on 72 companies, even with one company selected
 // (run 49529280156). That listing is a separate defect, outside this reader.
 it('reads every company of the file in the same statements, whatever their number, and exports the same file',async()=>{
  const a=f.companies.a,b=f.companies.b,c=f.companies.c,d=f.companies.d;
  const sizes={admin:{ctx:f.admin,download:true,sets:{one:[d],ten:[a,b,c,d,...extra.slice(0,6)],every:[a,b,c,d,...extra]}},
   wide:{ctx:wide,download:false,sets:{one:[extra[0]],ten:extra.slice(0,10),every:[b,d,...extra]}}} as const;
  for(const [role,{ctx,sets,download:downloads}] of Object.entries(sizes)){
   const direct:Record<string,{current:number;previous:number;plan:number;previousPlan:number}>={};
   const route:Record<string,{current:number;previous:number;companies:number;ms:number;previousMs:number}>={};
   let largest:Captured[]=[];
   const sent:Record<string,Captured[]>={};
   for(const [size,ids] of Object.entries(sets)){
    // The reader itself, and the background file's details plan (5b6320fd), in one read-only transaction each.
    const current=await readIn(ctx,tx=>observeStatements(()=>masterReportFieldsTx(tx,ctx,ids)));
    const previous=await readIn(ctx,tx=>observeStatements(()=>oracleFieldsTx(tx,ctx,ids)));
    expect(current.result.map(field=>field.id),`${role}/${size} fields`).toEqual(previous.result.map(field=>field.id));
    expect(current.result.length,`${role}/${size} has report fields`).toBeGreaterThan(0);
    const plan=await readIn(ctx,tx=>observeStatements(()=>planPersonnelExportDetailsTx(ctx,ids,f.today,tx)));
    state.mode='oracle';
    const previousPlan=await readIn(ctx,tx=>observeStatements(()=>planPersonnelExportDetailsTx(ctx,ids,f.today,tx))).finally(()=>{state.mode='current';});
    expect(plan.result?.fields.map(field=>field.id),`${role}/${size} plan`).toEqual(previousPlan.result?.fields.map(field=>field.id));
    direct[size]={current:current.statements.length,previous:previous.statements.length,plan:plan.statements.length,previousPlan:previousPlan.statements.length};
    if(!downloads)continue;
    // The synchronous download (route), filtered to those companies; "every" is the unfiltered whole file, read twice
    // to show the bytes do not depend on the run.
    const filter=size==='every'?null:ids;
    const file=await download(`${role}/${size}`,ctx,filter,'current');
    const before=await download(`${role}/${size}`,ctx,filter,'oracle');
    route[size]={current:file.statements.length,previous:before.statements.length,companies:ids.length,ms:file.ms,previousMs:before.ms};
    sent[size]=file.statements;
    if(file.status!==200||before.status!==200)continue;
    expect.soft(file.bytes.equals(before.bytes),`${role}/${size} file equals the previous reader's`).toBe(true);
    expect(file.fieldCounts.length,`${role}/${size} the download read report fields`).toBeGreaterThan(0);
    expect(Math.min(...file.fieldCounts),`${role}/${size} the download has detail columns`).toBeGreaterThan(0);
    if(size!=='every')continue;
    largest=file.statements;
    const again=await download(`${role}/${size}`,ctx,filter,'current');
    expect.soft(again.bytes.equals(file.bytes),`${role} the whole file is deterministic for one database state`).toBe(true);
    expect.soft(file.disposition).toBe(before.disposition);expect.soft(file.type).toBe(before.type);
   }
   console.info('PERSONNEL_EXPORT_COMPANY_READS '+JSON.stringify({role,direct,route,mostRepeatedAtEvery:mostRepeated(largest)}));
   // Flat in the number of companies: the reader, the details plan and the whole download.
   for(const key of ['current','plan'] as const)
    expect.soft([direct.one[key],direct.ten[key],direct.every[key]],`${role} reader statements (${key}) at 1, 10 and every company`).toEqual([direct.one[key],direct.one[key],direct.one[key]]);
   if(!downloads)continue;
   // A count that differs between sizes names the statement shapes it differs by.
   for(const size of ['ten','every'])if(route[size].current!==route.one.current)
    console.info('PERSONNEL_EXPORT_COMPANY_SHAPES '+JSON.stringify({role,size,only:shapeDifference(sent[size],sent.one),missing:shapeDifference(sent.one,sent[size])}));
   expect.soft([route.one.current,route.ten.current,route.every.current],`${role} download statements at 1, 10 and every company`)
    .toEqual([route.one.current,route.one.current,route.one.current]);
   // No statement shape repeats with the companies anywhere in the whole download.
   expect.soft(Math.max(0,...mostRepeated(largest).map(shape=>shape.count)),`${role} most repeated statement in the whole download`).toBeLessThan(10);
   expect.soft(largest.length,`${role} the whole download was measured`).toBeGreaterThan(0);
  }
 },430_000);

 it('exports the same file, byte for byte, as the previous reader for a scoped manager',async()=>{
  // The fixture's manager: company HR on B (so its descendant C) and on D, Workforce view denied on C.
  const first=await download('manager',f.manager,null,'current');
  const second=await download('manager',f.manager,null,'current');
  const before=await download('manager',f.manager,null,'oracle');
  // Non-vacuous: the file has rows and detail columns, and the bytes do not depend on the run.
  expect(first.bytes.length,'manager file').toBeGreaterThan(10_000);
  expect(Math.min(...first.fieldCounts),'manager detail columns').toBeGreaterThan(0);
  expect(first.bytes.equals(second.bytes),'the file is deterministic for one database state').toBe(true);
  expect(first.bytes.equals(before.bytes),'the file equals the previous reader\'s').toBe(true);
  expect(first.disposition).toBe(before.disposition);expect(first.type).toBe(before.type);
  console.info('PERSONNEL_EXPORT_COMPANY_FILE '+JSON.stringify({role:'manager',bytes:first.bytes.length,fields:first.fieldCounts,
   statements:first.statements.length,previousStatements:before.statements.length,ms:first.ms,previousMs:before.ms}));
 });

 it('gives the same fields, or the same refusal, as the previous reader for every caller, company set and permission layout',async()=>{
  const a=f.companies.a,b=f.companies.b,c=f.companies.c,d=f.companies.d,unknown=randomUUID();
  const grant=(companyId:string|null,key:string,role:string,allowed:boolean)=>owner.client`insert into payroll_permission_grant(tenant_id,company_id,permission_key,role,allowed)
   values(${tenant}::uuid,${companyId}::uuid,${key},${role},${allowed})`;
  const layouts:Record<string,()=>Promise<unknown>>={
   'code defaults':async()=>{},
   'company-scoped overrides':async()=>{
    await grant(extra[3],'report.read.compensation','hr_admin',false);
    await grant(b,'report.read.bank','manager',true);
    await grant(b,'report.read.personnel','manager',true);await grant(b,'report.read.personnel','hr_admin',true);
   },
   'tenant-wide overrides with a company exception':async()=>{
    await grant(null,'report.read.identity','manager',true);await grant(d,'report.read.identity','hr_admin',true);
    await grant(null,'report.read.statutory','hr_admin',false);
   },
   'personnel withdrawn from HR in one company':async()=>{
    await grant(extra[7],'report.read.personnel','hr_admin',false);
    await grant(c,'report.read.confidential_hr','super_admin',true);
   },
  };
  const callers:Record<string,SessionContext>={
   admin:f.admin,manager:f.manager,wide,
   // Session roles narrower than the grants: a grant whose role is not a current session role answers nothing.
   managerWithoutHrSessionRole:{...f.manager,roles:['employee','manager']},
   wideWithoutHrSessionRole:{...wide,roles:['employee']},
   // Stopped before the company read, by both readers: the principal proof refuses a session whose grants differ
   // from the login's (here none), and a session without a user reads nothing. They pin those early answers only;
   // they do not reach the roles-only path, which the principal proof leaves unreachable for a user holding a role.
   adminWithoutGrants:{...f.admin,grants:undefined},
   noUser:{...f.admin,userId:undefined},
  };
  const sets:Record<string,readonly string[]>={
   A:[a],B:[b],C:[c],D:[d],'B+D':[b,d],'D+B':[d,b],'B+C+D':[b,c,d],'B twice and D':[b,b,d],'B upper-case and D':[b.toUpperCase(),d],
   'B braced and D':[`{${b}}`,d],'B without hyphens and D':[b.replaceAll('-',''),d],
   'ten added companies':extra.slice(0,10),'B, D and every added company':[b,d,...extra],'every company':[a,b,c,d,...extra],
   'an unknown company':[unknown],'B and an unknown company':[b,unknown],
  };
  const results:Record<string,Record<string,Record<string,Outcome>>>={};
  try{
   for(const [layout,apply] of Object.entries(layouts)){
    await owner.client`delete from payroll_permission_grant where tenant_id=${tenant}::uuid`;
    await apply();
    results[layout]={};
    let allowed=0,refused=0;
    const distinct=new Set<string>();
    for(const [name,who] of Object.entries(callers)){
     results[layout][name]={};
     for(const [setName,ids] of Object.entries(sets)){
      // The previous reader costs twenty statements a company: the largest sets run under the code defaults only.
      if(ids.length>EXTRA_COMPANIES&&layout!=='code defaults')continue;
      const compared=await readIn(who,async tx=>({current:await outcome(()=>masterReportFieldsTx(tx,who,ids)),previous:await outcome(()=>oracleFieldsTx(tx,who,ids))}));
      expect.soft(compared.current,`${layout} / ${name} / ${setName}`).toEqual(compared.previous);
      results[layout][name][setName]=compared.previous;
      if('fields' in compared.previous&&compared.previous.fields.length){allowed++;distinct.add(compared.previous.fields.join(','));}else refused++;
     }
    }
    // Non-vacuous: every layout allows some sets and refuses others, and the allowed field lists differ.
    expect(allowed,`${layout} allowed outcomes`).toBeGreaterThan(0);
    expect(refused,`${layout} refused outcomes`).toBeGreaterThan(0);
    if(layout!=='code defaults')expect(distinct.size,`${layout} distinct field lists`).toBeGreaterThan(1);
    console.info('PERSONNEL_EXPORT_COMPANY_LAYOUT '+JSON.stringify({layout,allowed,refused,distinctFieldLists:distinct.size}));
   }
  }finally{
   await owner.client`delete from payroll_permission_grant where tenant_id=${tenant}::uuid`;
  }
  // The layouts take effect: company B's bank fields go when only the manager role may read bank there, and the
  // manager's session without HR reads B only where personnel is granted to the manager role.
  const fieldsOf=(value:Outcome)=>'fields' in value?value.fields:[];
  const bank=new Set(PERSONNEL_FIELDS.filter(field=>field.sensitivity==='bank').map(field=>field.id));
  expect(fieldsOf(results['code defaults'].admin.B).some(id=>bank.has(id))).toBe(true);
  expect(fieldsOf(results['company-scoped overrides'].admin.B).some(id=>bank.has(id))).toBe(false);
  expect(results['code defaults'].managerWithoutHrSessionRole.B).toEqual({refused:'MasterReportAccessError'});
  // Without HR in the session, the manager role alone answers: B's personnel and bank are granted to it there, its
  // compensation is not, and D (HR only) refuses.
  const narrowed=fieldsOf(results['company-scoped overrides'].managerWithoutHrSessionRole.B);
  expect(narrowed.length).toBeGreaterThan(0);expect(narrowed.some(id=>bank.has(id))).toBe(true);
  expect(narrowed.some(id=>PERSONNEL_FIELDS.find(field=>field.id===id)?.sensitivity==='payroll')).toBe(false);
  expect(results['company-scoped overrides'].managerWithoutHrSessionRole['B+D']).toEqual({refused:'MasterReportAccessError'});
  expect(results['personnel withdrawn from HR in one company'].admin['ten added companies']).toEqual({refused:'MasterReportAccessError'});
  expect(fieldsOf(results['code defaults'].admin['ten added companies']).length).toBeGreaterThan(0);
  expect(fieldsOf(results['code defaults'].wide['B, D and every added company']).length).toBeGreaterThan(0);
  expect(results['code defaults'].adminWithoutGrants.A).toEqual({refused:'MasterReportAccessError'});
  expect(results['code defaults'].noUser.A).toEqual({fields:[]});
  // Other spellings of a company id answer as that company.
  expect(results['code defaults'].admin['B braced and D']).toEqual(results['code defaults'].admin['B+D']);
  expect(results['code defaults'].admin['B without hyphens and D']).toEqual(results['code defaults'].admin['B+D']);
 },360_000);

 it('refuses an id that is not a uuid like an unknown company, and the transaction still answers afterwards',async()=>{
  const b=f.companies.b,d=f.companies.d;
  const malformed:Record<string,readonly string[]>={alone:['not-a-uuid'],'after B':[b,'not-a-uuid'],'before B':['not-a-uuid',b],
   'one digit short':[b.slice(0,35)],'an opening brace only':[`{${b}`],'a closing brace only':[`${b}}`]};
  for(const [name,ids] of Object.entries(malformed)){
   const answers=await readIn(f.admin,async tx=>({
    malformed:await outcome(()=>masterReportFieldsTx(tx,f.admin,ids)),
    // The same transaction, read again: a refusal must not have aborted it.
    afterwards:await outcome(()=>masterReportFieldsTx(tx,f.admin,[b,d])),
   }));
   expect(answers.malformed,name).toEqual({refused:'MasterReportAccessError'});
   expect('fields' in answers.afterwards?answers.afterwards.fields.length:0,`${name}: the transaction answers afterwards`).toBeGreaterThan(0);
  }
 });

 it('reads the session roles as an array, and stops if they ever arrive as text',async()=>{
  const b=f.companies.b;
  const read=await readIn(f.admin,async tx=>{
   const [row]=await tx.execute(sql`select app.current_roles() as roles`) as unknown as {roles:unknown}[];
   // The same reader, with the roles column turned into Postgres's text form ('{hr_admin,…}'), as a driver that
   // stopped parsing text[] would return it: includes() on that string would match parts of role names.
   const asText={execute:async(query:Parameters<Tx['execute']>[0])=>{
    const rows=await tx.execute(query) as unknown as Record<string,unknown>[];
    return rows.map(value=>'roles' in value?{...value,roles:`{${(value.roles as string[]).join(',')}}`}:value);
   }} as unknown as Tx;
   const stopped=await masterReportFieldsTx(asText,f.admin,[b]).then(()=>'answered',(error:Error)=>error.message);
   return {roles:row.roles,stopped};
  });
  expect(Array.isArray(read.roles)&&read.roles.length,'app.current_roles() arrives as a non-empty array').toBeTruthy();
  expect(read.stopped).toBe('app.current_roles() did not arrive as a text array');
 });
});
