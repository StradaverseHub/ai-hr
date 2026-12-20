/** Company-aware report category access. Reuses the granular grants owner without a broad admin OR. */
import { sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx, type Grant } from '../db/client';
import { PERSONNEL_FIELDS, type PersonnelFieldDescriptor, type PersonnelFieldSensitivity } from '../lib/personnel-field-registry';
import { resolvePayrollPermissionsTx } from '../packs/payroll/service';
import { isModuleEnabled } from './entitlements';

export const MASTER_REPORT_CATEGORIES=['personnel','compensation','identity','bank','statutory','confidential_hr'] as const;
export type MasterReportCategory=typeof MASTER_REPORT_CATEGORIES[number];
const CATEGORY:Record<PersonnelFieldSensitivity,MasterReportCategory>={personnel:'personnel',identity:'identity',bank:'bank',payroll:'compensation',statutory:'statutory',restricted:'confidential_hr',attendance:'personnel',leave:'personnel',documents:'confidential_hr'};
const MODULE:Partial<Record<PersonnelFieldSensitivity,string>>={payroll:'payroll',statutory:'payroll',attendance:'attendance',leave:'leave'};
export class MasterReportAccessError extends Error {constructor(){super('Report access or selected company/field is unavailable.');this.name='MasterReportAccessError';}}
/** Current principal proof shared by financial report reads and definition access. */
export async function assertReportPrincipalTx(tx:Tx,ctx:SessionContext):Promise<void>{
  if(!ctx.userId)throw new MasterReportAccessError();
  const [principal]=await tx.execute(sql`select p.tenant_id,p.person_id,p.grants,u.archived_at,app.login_blocked(u.id) as blocked from app.principal(${ctx.userId}::uuid) p join app_user u on u.id=${ctx.userId}::uuid`) as unknown as {tenant_id:string;person_id:string|null;grants:Grant[];archived_at:Date|null;blocked:boolean}[];
  const normalized=(grants:readonly Grant[])=>JSON.stringify(grants.map(grant=>[grant.role,grant.companyId]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))));
  if(!principal||principal.tenant_id!==ctx.tenantId||principal.person_id!==(ctx.personId??null)||principal.archived_at||principal.blocked||normalized(principal.grants)!==normalized(ctx.grants??[]))throw new MasterReportAccessError();
}
const REPORT_KEYS=MASTER_REPORT_CATEGORIES.map(category=>`report.read.${category}` as const);
/** The report fields the session may read in EVERY one of `companyIds` (an intersection), or MasterReportAccessError when
 * one of them is not a company of this tenant or grants no personnel report. A fixed five statements whatever the
 * number of companies (docs/SCALE-AND-RELEASE-RULES.md rule 2): the principal proof, the companies with the session's
 * roles, and resolvePayrollPermissionsTx's three for every category at every company. It answers exactly as the
 * previous loop of a scope check, a role read and six resolvePayrollPermission calls per company did
 * (test/personnel-export-company-set-read.test.ts keeps that loop as its oracle). */
export async function masterReportFieldsTx(tx:Tx,ctx:SessionContext,companyIds:readonly string[]):Promise<PersonnelFieldDescriptor[]>{
  if(!ctx.userId||!companyIds.length)return [];
  await assertReportPrincipalTx(tx,ctx);
  // Each requested id with its company of this tenant (row security applies; the canonical id keys the permission
  // read, so an upper-case, braced or unhyphenated id answers as before), and the session's current roles. An id that
  // is not a uuid finds no company and refuses like an unknown company, rather than failing the cast and aborting the
  // caller's transaction.
  const scope=await tx.execute(sql`select x.id as input,c.id::text as "companyId",app.current_roles() as roles
    from jsonb_array_elements_text(${JSON.stringify(companyIds)}::jsonb) as x(id)
    left join company c on c.id=case when pg_input_is_valid(x.id,'uuid') then x.id::uuid end
      and c.tenant_id=app.current_tenant_id()`) as unknown as {input:string;companyId:string|null;roles:unknown}[];
  const canonical=new Map(scope.map(row=>[row.input,row.companyId]));
  if(companyIds.some(companyId=>!canonical.get(companyId)))throw new MasterReportAccessError();
  // text[] must arrive as an array: on a string, includes() below would match parts of role names.
  const sessionRoles=scope[0]?.roles;
  if(!Array.isArray(sessionRoles)||sessionRoles.some(role=>typeof role!=='string'))throw new Error('app.current_roles() did not arrive as a text array');
  // The granular resolver accepts role names. A grant answers only where its role is a current session role and
  // app.has_role_for holds at THAT company (resolvePayrollPermissionsTx applies has_role_for and the grant's company
  // per company): a role in another company must not satisfy this company's report category.
  const roles=sessionRoles as string[], narrowed={...ctx,roles,grants:ctx.grants?.filter(grant=>roles.includes(grant.role))};
  const answers=await resolvePayrollPermissionsTx(tx,narrowed,REPORT_KEYS,[...new Set(canonical.values())] as string[]);
  const access=new Map<string,Set<MasterReportCategory>>();
  for(const companyId of companyIds){
    const id=canonical.get(companyId);
    const allowed=new Set(MASTER_REPORT_CATEGORIES.filter(category=>answers.get(`${id}|report.read.${category}`)===true));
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
export function masterReportCatalogue(ctx:SessionContext,companyIds:readonly string[]){return withTenant(ctx,tx=>masterReportFieldsTx(tx,ctx,companyIds));}
