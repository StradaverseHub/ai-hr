import {resolveLabelAssignment,LabelAssignmentError} from '../lib/system-label-assignment';
import {lockLeaveDependencyConfigurationTx} from './leave-dependency-lock';
import {AccessConfigurationBusyError} from './access-configuration-lock';
import {waitAccessConfigurationExclusiveTx} from './access-exclusive-wait';
import { todayInKualaLumpur } from '../lib/hr-date';
import { createHash, randomUUID } from 'node:crypto';
import { and, asc, eq, sql, isNull, inArray, getTableName } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import * as s from '../db/schema';
import { actorOf, appendEvent } from '../db/events';
import { bulkSaveLabels, createJobGrade, type LabelCreateInput, type LabelUpdateInput } from './admin';
import { createProfileOption } from './profile-options';
import { employmentStatusSql } from './employment-status-sql';
import { visibleLabelIdsCondition, labelMaintenanceCondition, SYSTEM_LABEL_MAINTENANCE_LIMIT, boundedLabelMaintenanceRows, lockLabelCriteriaTx, existingSystemLabelImportKeysTx } from './system-labels';
import { createGradeGroup } from '../packs/leave/service';
import { EMPLOYMENT_LABEL_CATEGORIES, PROFILE_LABEL_CATEGORIES, LABEL_IMPORT_DEFINITIONS, ORGANISATION_LABEL_KINDS,
  ORGANISATION_LABEL_COLUMNS, type OrganisationLabelKind, type LabelImportMode,
  type LabelImportRow, type LabelImportPreview, type LabelImportPreviewRow, type LabelImportRowReason, type LabelImportRequiredField,
  type LabelImportReasonDetail, type LabelImportColumn, labelReasonColumn as reasonColumnOf, labelReasonDetail } from '../lib/system-label-definition';
import { readSystemLabelWorkbook, buildSystemLabelWorkbook, buildSystemLabelUploadTemplate, systemLabelExportId, systemLabelErrorWorkbook } from '../lib/system-label-workbook';
import { applyGradeLabelView, applyOrganisationLabelView, applyProfileOptionView, checkLabelView, labelViewFamily, type CheckedLabelView, type LabelView } from '../lib/system-label-view';

/** Board c074c6b8: `detail` and `column` say which check refused the row and where; omitted, they follow the reason. */
class LabelImportRowError extends Error {
  constructor(readonly reason:LabelImportRowReason,message:string,readonly reasonField?:LabelImportRequiredField,readonly detail?:LabelImportReasonDetail,readonly column?:LabelImportColumn){super(message);}
}
/** Records the precise check and column on a refused row, beside the unchanged reason and message. */
function describeRefusal(result:LabelImportPreviewRow,error:unknown){
  const reason=result.reason??'invalidRow';
  const detail=(error instanceof LabelImportRowError||error instanceof LabelAssignmentError)?error.detail:undefined;
  const column=(error instanceof LabelImportRowError||error instanceof LabelAssignmentError)?error.column:undefined;
  result.reasonDetail=detail??labelReasonDetail(reason);
  const at=column??reasonColumnOf(reason,result.sheet,result.reasonField);
  if(at)result.reasonColumn=at;
}
/** The preview token binds what it always bound: the explanatory fields added for board c074c6b8 stay out of it. */
const tokenRow=(row:LabelImportPreviewRow)=>{const {reasonDetail,reasonColumn,...bound}=row;void reasonDetail;void reasonColumn;return bound;};
const lower = (v: string) => v.toLowerCase();
const list = (v: string) => [...new Set(v.split(';').map(x => x.trim()).filter(Boolean))].sort();
const whole = (v: string, column: 'Rank'|'Sort Order') => { if (v && !/^-?\d{1,9}$/.test(v)) throw new LabelImportRowError('wholeNumber','Rank and Sort Order must be whole numbers.',undefined,'wholeNumber',column); return Number(v || 0); };
const same = (a: Record<string,string>, b: Record<string,string>) => JSON.stringify(Object.keys(a).sort().map(key=>[key,a[key]])) === JSON.stringify(Object.keys(b).sort().map(key=>[key,b[key]]));
type Org = { kind: OrganisationLabelKind; id: string; companyId: string; archived: boolean;
  values: Record<string, string>; original: LabelUpdateInput };

type Catalogue = {
  companies:{id:string;name:string;archived:Date|null;writable:boolean}[];
  orgs:Org[];options:(typeof s.profileOption.$inferSelect)[];grades:(typeof s.jobGrade.$inferSelect)[];
  groups:(typeof s.gradeGroup.$inferSelect)[];members:(typeof s.gradeGroupMember.$inferSelect)[];
  employees:{id:string;code:string|null;companyId:string;name:string;active:boolean}[];groupAdmin:boolean;
};
const companyCell=(companies:Catalogue['companies'],id:string)=>{const co=companies.find(x=>x.id===id);return co&&!co.name.includes(';')&&companies.filter(x=>x.name===co.name).length===1?co.name:id;};
async function catalogue(tx: Tx, exportKinds?: readonly string[]): Promise<Catalogue> {
  const reads=(...kinds:string[])=>exportKinds===undefined||kinds.some(kind=>exportKinds.includes(kind));
  const orgKinds=ORGANISATION_LABEL_KINDS.filter(kind=>reads(kind));
  const optionKinds=PROFILE_LABEL_CATEGORIES.filter(kind=>reads(kind));
  const selected=<T>(needed:boolean,query:PromiseLike<T[]>)=>needed?query:Promise.resolve([] as T[]);
  const permission = await tx.execute(sql`select app.is_admin() as allowed, app.is_group_admin() as global`) as unknown as {allowed:boolean;global:boolean}[];
  if (!permission[0]?.allowed) throw new Error('Only an administrator may import System Labels.');
  const [companies, departments, positions, costs, units, options, grades, groups, members, assignments, employees] = await Promise.all([
    tx.select({ id:s.company.id,name:s.company.legalName, archived:s.company.archivedAt,
      writable:sql<boolean>`app.is_admin_for(${s.company.id})` }).from(s.company).where(sql`app.is_admin_for(${s.company.id}) or exists(select 1 from department where department.company_id=${s.company.id} and ${labelMaintenanceCondition(s.department,'department')}) or exists(select 1 from "position" where "position".company_id=${s.company.id} and ${labelMaintenanceCondition(s.position,'position')}) or exists(select 1 from cost_center where cost_center.company_id=${s.company.id} and ${labelMaintenanceCondition(s.costCenter,'cost_center')}) or exists(select 1 from business_unit where business_unit.company_id=${s.company.id} and ${labelMaintenanceCondition(s.businessUnit,'business_unit')}) or exists(select 1 from label_company_assignment lca where lca.company_id=${s.company.id} and (
   exists(select 1 from department where department.id=lca.label_id and lca.label_kind='department' and ${labelMaintenanceCondition(s.department,'department')}) or
   exists(select 1 from "position" where "position".id=lca.label_id and lca.label_kind='position' and ${labelMaintenanceCondition(s.position,'position')}) or
   exists(select 1 from cost_center where cost_center.id=lca.label_id and lca.label_kind='cost_center' and ${labelMaintenanceCondition(s.costCenter,'cost_center')}) or
   exists(select 1 from business_unit where business_unit.id=lca.label_id and lca.label_kind='business_unit' and ${labelMaintenanceCondition(s.businessUnit,'business_unit')})
  ))`).orderBy(asc(s.company.id)).limit(SYSTEM_LABEL_MAINTENANCE_LIMIT+1),
    selected(reads('department'),tx.select().from(s.department).where(labelMaintenanceCondition(s.department,'department')).orderBy(asc(s.department.id)).limit(SYSTEM_LABEL_MAINTENANCE_LIMIT+1)), selected(reads('position'),tx.select().from(s.position).where(labelMaintenanceCondition(s.position,'position')).orderBy(asc(s.position.id)).limit(SYSTEM_LABEL_MAINTENANCE_LIMIT+1)),
    selected(reads('cost_center'),tx.select().from(s.costCenter).where(labelMaintenanceCondition(s.costCenter,'cost_center')).orderBy(asc(s.costCenter.id)).limit(SYSTEM_LABEL_MAINTENANCE_LIMIT+1)), selected(reads('business_unit'),tx.select().from(s.businessUnit).where(labelMaintenanceCondition(s.businessUnit,'business_unit')).orderBy(asc(s.businessUnit.id)).limit(SYSTEM_LABEL_MAINTENANCE_LIMIT+1)),
    selected(optionKinds.length>0,tx.select().from(s.profileOption)
      .where(and(sql`app.system_label_scope_admin(${s.profileOption.scopeCompanyIds})`,exportKinds?inArray(s.profileOption.category,optionKinds):undefined))
      .orderBy(asc(s.profileOption.id)).limit(SYSTEM_LABEL_MAINTENANCE_LIMIT+1)), selected(reads('grades','grade_groups'),tx.select().from(s.jobGrade).where(sql`app.system_label_scope_admin(${s.jobGrade.scopeCompanyIds})`).orderBy(asc(s.jobGrade.id)).limit(SYSTEM_LABEL_MAINTENANCE_LIMIT+1)),
    selected(reads('grade_groups'),tx.select().from(s.gradeGroup).where(sql`app.system_label_scope_admin(${s.gradeGroup.scopeCompanyIds})`).orderBy(asc(s.gradeGroup.id)).limit(SYSTEM_LABEL_MAINTENANCE_LIMIT+1)), selected(reads('grade_groups'),tx.select().from(s.gradeGroupMember).orderBy(asc(s.gradeGroupMember.id)).limit(SYSTEM_LABEL_MAINTENANCE_LIMIT+1)),
    selected(orgKinds.length>0,tx.select().from(s.labelCompanyAssignment).where(and(inArray(s.labelCompanyAssignment.labelKind,orgKinds),sql`exists(select 1 from department where department.id=${s.labelCompanyAssignment.labelId} and ${s.labelCompanyAssignment.labelKind}='department' and ${labelMaintenanceCondition(s.department,'department')}) or exists(select 1 from "position" where "position".id=${s.labelCompanyAssignment.labelId} and ${s.labelCompanyAssignment.labelKind}='position' and ${labelMaintenanceCondition(s.position,'position')}) or exists(select 1 from cost_center where cost_center.id=${s.labelCompanyAssignment.labelId} and ${s.labelCompanyAssignment.labelKind}='cost_center' and ${labelMaintenanceCondition(s.costCenter,'cost_center')}) or exists(select 1 from business_unit where business_unit.id=${s.labelCompanyAssignment.labelId} and ${s.labelCompanyAssignment.labelKind}='business_unit' and ${labelMaintenanceCondition(s.businessUnit,'business_unit')})`)).orderBy(asc(s.labelCompanyAssignment.id)).limit(50_001)),
    selected(reads('department','business_unit'),tx.select({id:s.employment.id,code:s.employment.employeeCode,companyId:s.employment.companyId,name:s.person.fullName,active:sql<boolean>`(${employmentStatusSql()}) in ('active','active_serving_notice','probation') and ${s.employment.hiredOn} <= ${todayInKualaLumpur()}::date`})
      .from(s.employment).innerJoin(s.person,eq(s.person.id,s.employment.personId)).where(sql`app.is_admin_for(${s.employment.companyId})`).orderBy(asc(s.employment.id)).limit(SYSTEM_LABEL_MAINTENANCE_LIMIT+1)),
  ]);
  for(const rows of [companies,departments,positions,costs,units,options,grades,groups,members,employees])boundedLabelMaintenanceRows(rows);
  if(assignments.length>50_000)throw new Error('System Labels criteria exceed the supported workbook size.');
  const orgs: Org[] = [];
  const normalise = (kind: OrganisationLabelKind, rows: (typeof departments[number] | typeof positions[number] | typeof costs[number] | typeof units[number])[]) => {
    for (const r of rows) {
      const field = (key: string) => String((r as unknown as Record<string,unknown>)[key] ?? '');
      const shared = assignments.filter(a => a.labelId === r.id && a.labelKind === kind).map(a => a.companyId).sort();
      const values: Record<string,string> = { Company:companyCell(companies,r.companyId), Criteria:r.isGlobal?'global':'companies', 'Criteria Companies':r.isGlobal?'':shared.map(id=>companyCell(companies,id)).sort().join(';') };
      for (const c of ORGANISATION_LABEL_COLUMNS[kind]) values[{code:'Code',label:'Label',description:'Description'}[c.headerKey]] = field(c.field);
      if (kind === 'department' || kind === 'business_unit') values['Head Employee Code'] = employees.find(e => e.id === field('headEmploymentId'))?.code ?? '';
      orgs.push({kind,id:r.id,companyId:r.companyId,archived:r.archivedAt!=null,values,
        original:{key:r.id,id:r.id,name:field('name'),title:field('title'),code:field('code'),label:field('label'),
          description:field('description'),jobFamily:field('jobFamily'),...(['department','business_unit'].includes(kind)?{headEmploymentId:field('headEmploymentId')||null}:{})} });
    }
  };
  normalise('department',departments);normalise('position',positions);normalise('cost_center',costs);normalise('business_unit',units);
  return {companies,orgs,options,grades,groups,members,employees,groupAdmin:permission[0].global};
}

/** Sample is a minimal derived projection, filtered before each category's stable three-row limit.
 * Origin administration and Criteria visibility are independent gates. */
export function downloadSystemLabelTemplate(ctx: SessionContext, selectedCompanyIds?:string[]): Promise<Buffer> {
  return withTenant(ctx,async tx => {
    const permission=await tx.execute(sql`select app.is_admin() as allowed`) as unknown as {allowed:boolean}[];
    if(!permission[0]?.allowed)throw new Error('Only an administrator may import System Labels.');
    // Names are exposed only after their own administration check; ambiguous names use exact IDs.
    const companyName=(id:ReturnType<typeof sql>)=>sql<string>`(select case when (select count(*) from company same_name where same_name.tenant_id=co.tenant_id and same_name.legal_name=co.legal_name and app.is_admin_for(same_name.id))=1 and position(';' in co.legal_name)=0 then co.legal_name else co.id::text end from company co where co.id=${id} and app.is_admin_for(co.id) and co.archived_at is null)`;
    const companies=await tx.select({id:s.company.id,name:s.company.legalName,cell:companyName(sql`company.id`)}).from(s.company).where(and(
      sql`app.is_admin_for(${s.company.id})`,isNull(s.company.archivedAt),
      selectedCompanyIds===undefined?sql`true`:selectedCompanyIds.length?inArray(s.company.id,[...new Set(selectedCompanyIds)]):sql`false`,
    )).orderBy(asc(s.company.legalName),asc(s.company.id)).limit(SYSTEM_LABEL_MAINTENANCE_LIMIT+1);
    boundedLabelMaintenanceRows(companies);
    const selected=companies.map(company=>company.id),samples:Record<string,Record<string,string>[]>={};
    for(const kind of ORGANISATION_LABEL_KINDS){
      const table={department:s.department,position:s.position,cost_center:s.costCenter,business_unit:s.businessUnit}[kind];
      const outer=sql.identifier(getTableName(table));
      const code={department:s.department.name,position:s.position.title,cost_center:s.costCenter.code,business_unit:s.businessUnit.code}[kind];
      const description={department:s.department.description,position:s.position.description,cost_center:s.costCenter.name,business_unit:s.businessUnit.name}[kind];
      const headColumn=kind==='department'?s.department.headEmploymentId:kind==='business_unit'?s.businessUnit.headEmploymentId:null;
      const head=headColumn?sql<string>`(select employment.employee_code || ' — ' || p.full_name from employment join person p on p.id=employment.person_id and p.tenant_id=employment.tenant_id where employment.id=${headColumn} and employment.company_id=${outer}.company_id and app.is_admin_for(employment.company_id) and employment.employee_code is not null and employment.hired_on<=${todayInKualaLumpur()}::date and (${employmentStatusSql()}) in ('active','active_serving_notice','probation') limit 1)`:sql<string>`''`;
      const rows=await tx.select({code,label:table.label,description,company:companyName(sql`${outer}.company_id`),global:table.isGlobal,
        criteria:sql<string[]>`array(select ${companyName(sql`lca.company_id`)} from label_company_assignment lca where lca.tenant_id=${outer}.tenant_id and lca.label_kind=${kind} and lca.label_id=${outer}.id order by lca.company_id)`,head,
      }).from(table).where(and(isNull(table.archivedAt),sql`app.is_admin_for(${table.companyId})`,sql`${companyName(sql`${outer}.company_id`)} is not null`,visibleLabelIdsCondition(table,kind,selected),
        sql`not exists(select 1 from label_company_assignment private_criteria join company private_company on private_company.id=private_criteria.company_id and private_company.tenant_id=private_criteria.tenant_id where private_criteria.tenant_id=${table.tenantId} and private_criteria.label_kind=${kind} and private_criteria.label_id=${table.id} and (not app.is_admin_for(private_company.id) or private_company.archived_at is not null))`,
      )).orderBy(asc(code),asc(table.id)).limit(3);
      samples[kind]=rows.map(row=>({Code:row.code,Label:row.label??'',Description:row.description??'',Company:row.company,Criteria:row.global?'global':'companies','Criteria Companies':row.global?'':row.criteria.join(';'),'Head Employee Code':row.head??'',Status:'Active'}));
    }
    for(const category of PROFILE_LABEL_CATEGORIES){
      const rows=await tx.select({code:s.profileOption.value,label:s.profileOption.label,description:s.profileOption.description,scopeCompanyIds:s.profileOption.scopeCompanyIds}).from(s.profileOption).where(and(eq(s.profileOption.category,category),eq(s.profileOption.isActive,true),sql`app.system_label_scope_admin(${s.profileOption.scopeCompanyIds})`)).orderBy(asc(s.profileOption.value),asc(s.profileOption.id)).limit(3);
      samples[category]=rows.map(row=>({Code:row.code,Label:row.label,Description:row.description??'',Criteria:row.scopeCompanyIds===null?'global':'companies','Criteria Companies':row.scopeCompanyIds?.map(id=>companies.find(co=>co.id===id)?.cell??id).join(';')??'',Company:'',Status:'Active'}));
    }
    const grades=await tx.select({code:s.jobGrade.code,label:s.jobGrade.name,description:s.jobGrade.description,rank:s.jobGrade.rank,scopeCompanyIds:s.jobGrade.scopeCompanyIds}).from(s.jobGrade).where(and(isNull(s.jobGrade.archivedAt),sql`app.system_label_scope_admin(${s.jobGrade.scopeCompanyIds})`)).orderBy(asc(s.jobGrade.code),asc(s.jobGrade.id)).limit(3);
    samples.grades=grades.map(row=>({Code:row.code,Label:row.label,Description:row.description??'',Rank:String(row.rank),Criteria:row.scopeCompanyIds===null?'global':'companies','Criteria Companies':row.scopeCompanyIds?.map(id=>companies.find(co=>co.id===id)?.cell??id).join(';')??'',Status:'Active'}));
    const groups=await tx.select({name:s.gradeGroup.name,scopeCompanyIds:s.gradeGroup.scopeCompanyIds,codes:sql<string[]>`array(select jg.code from grade_group_member member join job_grade jg on jg.id=member.grade_id and jg.tenant_id=member.tenant_id where member.grade_group_id=grade_group.id and member.tenant_id=grade_group.tenant_id order by jg.code,jg.id)`}).from(s.gradeGroup).where(and(isNull(s.gradeGroup.archivedAt),sql`app.system_label_scope_admin(${s.gradeGroup.scopeCompanyIds})`)).orderBy(asc(s.gradeGroup.name),asc(s.gradeGroup.id)).limit(3);
    samples.grade_groups=groups.map(row=>({Name:row.name,Criteria:row.scopeCompanyIds===null?'global':'companies','Criteria Companies':row.scopeCompanyIds?.map(id=>companies.find(co=>co.id===id)?.cell??id).join(';')??'','Grade Codes':row.codes.join(';')}));
    const heads=[...new Set(ORGANISATION_LABEL_KINDS.flatMap(kind=>samples[kind].map(row=>row['Head Employee Code']).filter(Boolean)))];
    return buildSystemLabelUploadTemplate({samples,suggestions:{Company:companies.map(company=>company.cell),'Head Employee Code':heads,'Grade Codes':grades.map(grade=>grade.code)}});
  });
}

/** Board c1deede9: `view` is the grid's current view (lib/system-label-view.ts). Absent, the export is exactly as before. */
export type SystemLabelExportSelection={companyIds:string[];kinds:string[];includeInactive:boolean;view?:LabelView};
const flatScopeValues=(c:Catalogue,ids:string[]|null)=>({Criteria:ids===null?'global':'companies','Criteria Companies':ids?.map(id=>companyCell(c.companies,id)).sort().join(';')??'',Company:''});
const flatScopeVisible=(c:Catalogue,ids:string[]|null)=>ids===null||ids.every(id=>c.companies.some(co=>co.id===id&&co.writable&&!co.archived));
const fingerprint=(values:Record<string,string>)=>createHash('sha256').update(JSON.stringify(Object.keys(values).sort().map(key=>[key,values[key]]))).digest('hex');
const rowKey=(sheet:string,values:Record<string,string>)=>JSON.stringify([sheet,values.Company??'',values.Code||values.Name||'']);
type ExportRow={id:string;key:string;hash:string};
type ExportAudit={version:1;rows:ExportRow[];exportedAt:string};
type ExportRowData={sheet:string;id:string;values:Record<string,string>;active:boolean};
function exportRows(c:Catalogue,includeInactive:boolean) {
 const rows:ExportRowData[]=[];
 for(const r of c.orgs)if(includeInactive||!r.archived)rows.push({sheet:r.kind,id:r.id,values:{...r.values},active:!r.archived});
 for(const r of c.options)if(flatScopeVisible(c,r.scopeCompanyIds)&&(PROFILE_LABEL_CATEGORIES as readonly string[]).includes(r.category)&&(includeInactive||r.isActive))rows.push({sheet:r.category,id:r.id,values:{Code:r.value,Label:r.label,Description:r.description??'','Sort Order':String(r.sortOrder),...flatScopeValues(c,r.scopeCompanyIds)},active:r.isActive});
 for(const r of c.grades)if(flatScopeVisible(c,r.scopeCompanyIds)&&(includeInactive||!r.archivedAt))rows.push({sheet:'grades',id:r.id,values:{Code:r.code,Label:r.name,Description:r.description??'',Rank:String(r.rank),...flatScopeValues(c,r.scopeCompanyIds)},active:!r.archivedAt});
 for(const r of c.groups)if(flatScopeVisible(c,r.scopeCompanyIds)&&(includeInactive||!r.archivedAt))rows.push({sheet:'grade_groups',id:r.id,values:{Name:r.name,Code:'',Label:'',Description:'',...flatScopeValues(c,r.scopeCompanyIds),'Grade Codes':c.members.filter(m=>m.gradeGroupId===r.id).map(m=>c.grades.find(g=>g.id===m.gradeId)?.code??'').sort().join(';')},active:!r.archivedAt});
 return rows;
}
/**
 * Board c1deede9 — the order each System Labels screen reads its rows in: its page read's ORDER BY
 * (listDepartmentsForLabels / listPositionsForLabels / listCostCentersForLabels / listBusinessUnitsForLabels in
 * core/admin.ts, listAllProfileOptions in core/profile-options.ts, listJobGrades in core/read.ts). A filtered
 * export starts from this database order, so rows the view's sort ranks equal (or an unsorted list) come out as
 * they do on screen. test/label-excel-roundtrip.test.ts compares the export with those reads.
 */
const ORGANISATION_SCREEN_ORDER={department:[s.department.name,s.department.id],position:[s.position.title,s.position.id],
  cost_center:[s.costCenter.code,s.costCenter.id],business_unit:[s.businessUnit.code,s.businessUnit.id]};
async function flatScreenOrder(tx:Tx,kind:string):Promise<string[]>{
  if(kind==='grades')return (await tx.select({id:s.jobGrade.id}).from(s.jobGrade).orderBy(asc(s.jobGrade.rank),asc(s.jobGrade.name),asc(s.jobGrade.id)).limit(SYSTEM_LABEL_MAINTENANCE_LIMIT+1)).map(row=>row.id);
  return (await tx.select({id:s.profileOption.id}).from(s.profileOption).where(eq(s.profileOption.category,kind)).orderBy(asc(s.profileOption.sortOrder),asc(s.profileOption.value)).limit(SYSTEM_LABEL_MAINTENANCE_LIMIT+1)).map(row=>row.id);
}
/** The rows the grid shows for `view`, in its order: the same pure rules the grid runs (lib/system-label-view.ts),
 *  applied to the same saved fields it draws. */
function viewExportRows(c:Catalogue,rows:ExportRowData[],kind:string,view:CheckedLabelView,screenOrder:string[]):ExportRowData[]{
  const at=new Map(screenOrder.map((id,index)=>[id,index]));
  const ordered=[...rows].sort((a,b)=>(at.get(a.id)??screenOrder.length)-(at.get(b.id)??screenOrder.length));
  const family=labelViewFamily(kind);
  if(family==='organisation'){
    const orgs=new Map(c.orgs.map(o=>[o.id,o]));
    return applyOrganisationLabelView(ordered.map(row=>{const o=orgs.get(row.id)!.original;return {row,code:o.code??'',name:o.name??'',title:o.title??'',jobFamily:o.jobFamily??'',
      label:o.label??'',description:o.description??'',isGlobal:row.values.Criteria==='global',archived:!row.active};}),view).map(r=>r.row);
  }
  if(family==='profile'){
    const options=new Map(c.options.map(o=>[o.id,o]));
    return applyProfileOptionView(ordered.map(row=>{const o=options.get(row.id)!;return {row,value:o.value,label:o.label,description:o.description,sortOrder:o.sortOrder,isActive:o.isActive};}),view).map(r=>r.row);
  }
  const grades=new Map(c.grades.map(g=>[g.id,g]));
  return applyGradeLabelView(ordered.map(row=>{const g=grades.get(row.id)!;return {row,code:g.code,name:g.name,rank:g.rank,archived:g.archivedAt!=null};}),view).map(r=>r.row);
}
export async function downloadSystemLabelsWithData(ctx:SessionContext,p:SystemLabelExportSelection):Promise<Buffer> {
 return withTenant(ctx,async tx=>{
  const companyIds=[...new Set(p.companyIds)],kinds=[...new Set(p.kinds)];
  if(!kinds.length||kinds.some(kind=>!LABEL_IMPORT_DEFINITIONS.some(d=>d.kind===kind)))throw new Error('Select accessible companies and supported lists.');
  // Checked before any read: a view belongs to exactly one list and uses only its grid's own values.
  const view=p.view?checkLabelView(kinds,p.view):null;
  const c=await catalogue(tx,kinds);
  if(companyIds.some(id=>!c.companies.some(co=>co.id===id&&co.writable&&!co.archived)))throw new Error('Select accessible companies and supported lists.');
  const visible=new Set<string>(),screenOrder:string[]=[];
  for(const kind of ORGANISATION_LABEL_KINDS.filter(kind=>kinds.includes(kind))){
   const table={department:s.department,position:s.position,cost_center:s.costCenter,business_unit:s.businessUnit}[kind];
   // Without a view this is the same statement as before (an empty orderBy adds no ORDER BY).
   for(const row of await tx.select({id:table.id}).from(table).where(visibleLabelIdsCondition(table,kind,companyIds)).orderBy(...(view?ORGANISATION_SCREEN_ORDER[kind]:[]))){visible.add(row.id);if(view)screenOrder.push(row.id);}
  }
  if(view&&labelViewFamily(kinds[0])!=='organisation')screenOrder.push(...await flatScreenOrder(tx,kinds[0]));
  const allRows=exportRows(c,p.includeInactive).filter(r=>kinds.includes(r.sheet)&&(!(ORGANISATION_LABEL_KINDS as readonly string[]).includes(r.sheet)||visible.has(r.id)));
  const rows=view?viewExportRows(c,allRows,kinds[0],view,screenOrder):allRows;
  const data:Record<string,Record<string,string>[]>=Object.fromEntries(kinds.map(kind=>[kind,[]]));
  for(const row of rows)data[row.sheet].push({...row.values,Status:row.active?'Active':'Archived / Inactive'});
  const id=randomUUID();
  const bytes=await buildSystemLabelWorkbook({kinds,rows:data,includeStatus:p.includeInactive,exportId:id,references:{
   companies:c.companies.filter(co=>!co.archived&&(co.writable||rows.some(r=>r.values.Company===co.name||r.values.Company===co.id))).map(co=>[co.name,co.id]),
   grades:c.grades.filter(g=>!g.archivedAt&&flatScopeVisible(c,g.scopeCompanyIds)).map(g=>[g.code,g.name]),
   employees:c.employees.filter(e=>e.active&&e.code&&c.companies.some(co=>co.id===e.companyId&&co.writable)).map(e=>[e.code!,e.companyId,e.name])}});
  await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'system-label-export',aggregateId:id,eventType:'system-labels.exported',actor:actorOf(ctx),payload:{version:1,companyIds,kinds,includeInactive:p.includeInactive,count:rows.length,rows:rows.map(r=>({id:r.id,key:rowKey(r.sheet,r.values),hash:fingerprint(r.values)}))}});
  return bytes;
 });
}
async function readExportAudit(tx:Tx,ctx:SessionContext,exportId:string|null):Promise<ExportAudit|null> {
 if(!exportId)return null;
 const [event]=await tx.select({payload:s.domainEvent.payload,occurredAt:s.domainEvent.occurredAt}).from(s.domainEvent).where(and(eq(s.domainEvent.tenantId,ctx.tenantId),eq(s.domainEvent.aggregateId,exportId),eq(s.domainEvent.eventType,'system-labels.exported'),ctx.userId?eq(s.domainEvent.actorId,ctx.userId):sql`false`)).limit(1);
 if(!event)throw new Error('This export is unavailable to this user. Download a new workbook.');
 const payload=event.payload as unknown as Partial<ExportAudit>;
 if(payload.version!==1||!Array.isArray(payload.rows)||payload.rows.length>7000||payload.rows.some(r=>typeof r.id!=='string'||typeof r.key!=='string'||typeof r.hash!=='string'))throw new Error('Export history is invalid. Download a new workbook.');
 return {version:1,rows:payload.rows,exportedAt:event.occurredAt.toISOString()};
}

const existingCodeMessage = 'This code already exists in this category. No existing record will be changed. Edit it on the System Labels page.';
/** Import intent is server-owned. Legacy mode arguments and export receipts confer no update right. */
/** One new code the import writes, as plain data: the synchronous import applies these in one transaction and the
 * background job (core/system-label-import-worker.ts) applies one per step, through the same writers. */
export type SystemLabelWrite=
 |{kind:'org';key:string;orgKind:OrganisationLabelKind;create:LabelCreateInput}
 |{kind:'option';key:string;input:{category:string;value:string;label:string;description:string;sortOrder:number;isActive:boolean;scopeCompanyIds:string[]|null}}
 |{kind:'grade';key:string;input:{code:string;name:string;rank:number;description:string;active:boolean;scopeCompanyIds:string[]|null}}
 |{kind:'group';key:string;input:{name:string;gradeIds:string[];scopeCompanyIds:string[]|null}};
async function analyse(tx: Tx, ctx: SessionContext, rows: LabelImportRow[], audit: ExportAudit|null, selectedKeys?: string[]): Promise<{preview:LabelImportPreview;writes:SystemLabelWrite[]}> {
  const c=await catalogue(tx), output:LabelImportPreviewRow[]=[], writes:SystemLabelWrite[]=[];
  const allowedKeys=new Set(rows.map(r=>r.sheet+':'+r.row));
  if(selectedKeys&&(new Set(selectedKeys).size!==selectedKeys.length||selectedKeys.some(k=>!allowedKeys.has(k))))throw new Error('Invalid row selection.');
  const selected=selectedKeys?new Set(selectedKeys):null;
  const proposals=rows.filter(row=>(ORGANISATION_LABEL_KINDS as readonly string[]).includes(row.sheet)&&!!row.values.Code).map(row=>({key:row.sheet+':'+row.row,kind:row.sheet as OrganisationLabelKind,code:row.values.Code}));
  // Only existence is returned: hidden companies, identities and values never enter this catalogue.
  const incumbentKeys=new Set(await existingSystemLabelImportKeysTx(tx,ctx.tenantId,proposals));
  const flatProposals=rows.filter(row=>!(ORGANISATION_LABEL_KINDS as readonly string[]).includes(row.sheet)).map(row=>({key:row.sheet+':'+row.row,kind:row.sheet,code:row.values.Code||row.values.Name||''}));
  const flatConflicts=new Set((await tx.execute<{row_key:string}>(sql`select row_key from app.system_label_catalog_conflicts(${JSON.stringify(flatProposals)}::jsonb)`)).map(row=>row.row_key));
  const seen=new Map<string,Record<string,string>>(), names=new Set<string>(), memberClaims=new Set<string>();
  for(const row of rows){
    const key=row.sheet+':'+row.row;
    const result:LabelImportPreviewRow={...row,outcome:'error',message:'',before:null,after:{...row.values},selected:selected?selected.has(key):true};
    output.push(result);
    try {
      const definition=LABEL_IMPORT_DEFINITIONS.find(d=>d.kind===row.sheet);
      if(!definition)throw new LabelImportRowError('unsupportedCategory','Unsupported label category. This worksheet was not imported.');
      const v=result.after;
      if(flatConflicts.has(key))throw new LabelImportRowError('existing',existingCodeMessage);
      // Legacy exports spelled inactive differently; preserve its state rather than discarding it.
      const status=v.Status==='Archived / Inactive'?'Inactive':v.Status||'Active';
      if(!['Active','Inactive'].includes(status)||(row.sheet==='grade_groups'&&status!=='Active'))throw new LabelImportRowError('invalidStatus','Status must be Active or Inactive. Grade Groups does not support an initial inactive status.');
      const active=status==='Active';
      if(row.sheet!=='grade_groups')v.Status=status;
      const requireValue=(field:LabelImportRequiredField)=>{if(!v[field])throw new LabelImportRowError('required',`${field} is required.`,field);return v[field];};
      const identify=(identity:string)=>{
        const previous=seen.get(identity);
        if(previous){result.reason=same(previous,v)?'duplicate':'conflicting';result.reasonDetail=result.reason;result.reasonColumn=reasonColumnOf(result.reason,row.sheet);result.outcome='skip';result.selected=false;result.message=same(previous,v)?'Duplicate code in this workbook; only the first valid row can be added.':'Conflicting code in this workbook; this later row is skipped.';return false;}
        seen.set(identity,{...v});return true;
      };
      const add=(write:SystemLabelWrite)=>{
        result.outcome='add';result.message='Valid new code.';writes.push(write);
      };
      if((ORGANISATION_LABEL_KINDS as readonly string[]).includes(row.sheet)){
        const kind=row.sheet as OrganisationLabelKind, code=requireValue('Code');
        if(incumbentKeys.has(key))throw new LabelImportRowError('existing',existingCodeMessage);
        const assignment=resolveLabelAssignment(v,c.companies,c.groupAdmin);
        v.Criteria=assignment.criteria;v['Criteria Companies']=assignment.companyIds?.map(id=>companyCell(c.companies,id)).sort().join(';')??'';
        const companyValue=assignment.companyId,matches=c.companies.filter(co=>co.id===companyValue);
        const co=matches.length===1?matches[0]:undefined;
        const companyColumn=row.values.Company?'Company':'Criteria Companies';
        if(!co)throw new LabelImportRowError('invalidCompany','Company is unknown or ambiguous.',undefined,'companyUnknown',companyColumn);
        if(!co.writable||co.archived)throw new LabelImportRowError('invalidCompany','Company is archived or outside your administrator scope.',undefined,'companyOutOfScope',companyColumn);
        v.Company=companyCell(c.companies,co.id);
        const shared=assignment.companyIds??[];
        const head=v['Head Employee Code'],heads=head?c.employees.filter(e=>e.companyId===co.id&&(e.code===head||`${e.code} — ${e.name}`===head)&&e.active):[];
        if(heads.length===1)v['Head Employee Code']=heads[0].code!;
        if(head&&heads.length!==1)throw new LabelImportRowError('invalidHeadEmployee','Head Employee Code must identify one active employee in the origin company.');
        for(const col of ORGANISATION_LABEL_COLUMNS[kind])if('required' in col&&col.required)requireValue(({code:'Code',label:'Label',description:'Description'} as const)[col.headerKey]);
        // Import uniqueness is category-wide, unlike ordinary manual Criteria editing.
        if(!identify(`${kind}|${lower(code.trim())}`))continue;
        const fields:Partial<LabelCreateInput>={companyId:co.id,label:v.Label,archived:!active};
        for(const col of ORGANISATION_LABEL_COLUMNS[kind])Object.assign(fields,{[col.field]:v[{code:'Code',label:'Label',description:'Description'}[col.headerKey]]});
        if('Head Employee Code' in v)fields.headEmploymentId=heads[0]?.id??null;
        add({kind:'org',key,orgKind:kind,create:{...fields,key,companyId:co.id,isGlobal:v.Criteria==='global',companyIds:shared} as LabelCreateInput});
      }else if((PROFILE_LABEL_CATEGORIES as readonly string[]).includes(row.sheet)){
        const scope=resolveLabelAssignment(v,c.companies,c.groupAdmin);Object.assign(v,flatScopeValues(c,scope.companyIds));
        const value=requireValue('Code');
        if(c.options.some(option=>option.category===row.sheet&&option.value===value))throw new LabelImportRowError('existing',existingCodeMessage);
        v.Label=v.Label||value;v['Sort Order']=String(whole(v['Sort Order'],'Sort Order'));
        if(!identify(`${row.sheet}|${value}`))continue;
        add({kind:'option',key,input:{category:row.sheet,value,label:v.Label,description:v.Description,sortOrder:Number(v['Sort Order']),isActive:active,scopeCompanyIds:scope.companyIds}});
      }else if(row.sheet==='grades'){
        const scope=resolveLabelAssignment(v,c.companies,c.groupAdmin);Object.assign(v,flatScopeValues(c,scope.companyIds));
        const code=requireValue('Code');
        if(!/^[A-Z][A-Z0-9_]{0,31}$/.test(code))throw new LabelImportRowError('invalidGradeCode','Grade Code must use uppercase letters, digits or underscores.');
        if(c.grades.some(grade=>grade.code===code))throw new LabelImportRowError('existing',existingCodeMessage);
        const name=requireValue('Label');v.Rank=String(whole(v.Rank,'Rank'));
        if(seen.has(`grades|${code}`)){identify(`grades|${code}`);continue;}
        if(c.grades.some(grade=>!grade.archivedAt&&lower(grade.name)===lower(name))||names.has(lower(name)))throw new LabelImportRowError('gradeLabelExists','Another grade already uses this Label.');
        identify(`grades|${code}`);names.add(lower(name));add({kind:'grade',key,input:{code,name,rank:Number(v.Rank),description:v.Description,active,scopeCompanyIds:scope.companyIds}});
      }else{
        const scope=resolveLabelAssignment(v,c.companies,c.groupAdmin);Object.assign(v,flatScopeValues(c,scope.companyIds));
        const name=requireValue('Name');
        if(c.groups.some(group=>lower(group.name)===lower(name)))throw new LabelImportRowError('existing',existingCodeMessage);
        const codes=list(v['Grade Codes']);v['Grade Codes']=codes.join(';');
        const grades=codes.map(code=>c.grades.find(grade=>grade.code===code&&!grade.archivedAt));
        if(grades.some(grade=>!grade))throw new LabelImportRowError('invalidGradeReferences','Grade Codes must reference existing active grades. Import new grades separately first.');
        if(seen.has(`grade_groups|${lower(name)}`)){identify(`grade_groups|${lower(name)}`);continue;}
        for(const grade of grades)if(c.members.some(member=>member.gradeId===grade!.id)||memberClaims.has(grade!.id))throw new LabelImportRowError('gradeAlreadyGrouped','A grade already belongs to another group. Change its membership in the editor first.');
        if(grades.some(grade=>grade!.scopeCompanyIds!==null&&(scope.companyIds===null||scope.companyIds.some(id=>!grade!.scopeCompanyIds!.includes(id)))))throw new LabelImportRowError('invalidCriteriaCompany','Every grade must apply to every company in the group.',undefined,'gradeScope','Grade Codes');
        if(!identify(`grade_groups|${lower(name)}`))continue;
        for(const grade of grades)memberClaims.add(grade!.id);
        add({kind:'group',key,input:{name,gradeIds:grades.map(grade=>grade!.id),scopeCompanyIds:scope.companyIds}});
      }
    }catch(error){result.reason=error instanceof LabelImportRowError||error instanceof LabelAssignmentError?error.reason:'invalidRow';if(error instanceof LabelImportRowError&&error.reasonField)result.reasonField=error.reasonField;result.outcome='error';result.selected=false;result.message=error instanceof Error?error.message:'Invalid label row.';describeRefusal(result,error);}
  }
  // Valid subset selection is intentional, not a validation error. Keep it visible in reports.
  for(const result of output)if(result.outcome==='add'&&!result.selected){
    result.outcome='skip';result.reason='notSelected';result.reasonDetail='notSelected';result.reasonColumn=reasonColumnOf('notSelected',result.sheet);result.message='Valid new code was not selected for this import. No record was created.';
  }
  for(const result of output)if(result.warnings?.length)result.message=[result.message,...result.warnings].join(' ');
  const selectedWrites=writes.filter(write=>output.some(row=>row.selected&&row.outcome==='add'&&row.sheet+':'+row.row===write.key));
  // Application order: flat codes in workbook order, then each organisation category in ORGANISATION_LABEL_KINDS order.
  const ordered=[...selectedWrites.filter(write=>write.kind!=='org'),...ORGANISATION_LABEL_KINDS.flatMap(kind=>selectedWrites.filter(write=>write.kind==='org'&&write.orgKind===kind))];
  const token=createHash('sha256').update(JSON.stringify([ctx.tenantId,ctx.userId,'add',c,audit,output.map(tokenRow)])).digest('hex');
  return {preview:{token,rows:output,valid:selectedWrites.length>0,mode:'add'},writes:ordered};
}

const gradeAlreadyGrouped='A grade already belongs to another group. Change its membership in the editor first.';
/** The refusal applySystemLabelWriteTx raises for a grade that joined another group after the preview. */
export const SYSTEM_LABEL_GRADE_ALREADY_GROUPED=gradeAlreadyGrouped;
/** Writes one new code through its ordinary owner, inside the caller's transaction and writer locks. A grade group
 * first re-checks, under those locks, that none of its grades joined another group since the preview: the group
 * writer would otherwise move them out of that group. */
export async function applySystemLabelWriteTx(tx:Tx,ctx:SessionContext,write:SystemLabelWrite):Promise<void>{
  if(write.kind==='org'){await bulkSaveLabels(ctx,write.orgKind,{creates:[write.create],updates:[]},tx);return;}
  if(write.kind==='option'){await createProfileOption(ctx,write.input,tx);return;}
  if(write.kind==='grade'){await createJobGrade(ctx,write.input,tx);return;}
  if(write.input.gradeIds.length){
    const [grouped]=await tx.select({id:s.gradeGroupMember.id}).from(s.gradeGroupMember).where(inArray(s.gradeGroupMember.gradeId,write.input.gradeIds)).limit(1);
    if(grouped)throw new Error(gradeAlreadyGrouped);
  }
  await createGradeGroup(ctx,write.input,tx);
}
/** The synchronous application: flat codes one by one, then each organisation category in one save. */
async function applyWritesTx(tx:Tx,ctx:SessionContext,writes:SystemLabelWrite[]){
  for(const write of writes)if(write.kind!=='org')await applySystemLabelWriteTx(tx,ctx,write);
  for(const kind of ORGANISATION_LABEL_KINDS){
    const creates=writes.flatMap(write=>write.kind==='org'&&write.orgKind===kind?[write.create]:[]);
    if(creates.length)await bulkSaveLabels(ctx,kind,{creates,updates:[]},tx);
  }
}
export type SystemLabelImportSummary={imported:number;updated:number;skipped:number;failed:number};
export function systemLabelImportSummary(preview:LabelImportPreview):SystemLabelImportSummary{
  return {imported:preview.rows.filter(row=>row.selected&&row.outcome==='add').length,updated:0,
    skipped:preview.rows.filter(row=>row.outcome==='skip'||row.outcome==='add'&&!row.selected).length,failed:preview.rows.filter(row=>row.outcome==='error').length};
}
/** The import's history record, identical whichever path applied the codes. */
export type SystemLabelImportEventRow={sheet:string;row:number;outcome:string;reason:string|null;message:string};
export const systemLabelImportEventRows=(preview:LabelImportPreview):SystemLabelImportEventRow[]=>preview.rows.map(row=>({sheet:row.sheet,row:row.row,outcome:row.outcome,reason:row.reason??null,message:row.message}));
export async function appendSystemLabelImportAppliedTx(tx:Tx,ctx:SessionContext,summary:SystemLabelImportSummary,rows:SystemLabelImportEventRow[]){
  await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'system-label-import',aggregateId:randomUUID(),eventType:'system-label-import.applied',actor:actorOf(ctx),payload:{mode:'add',summary,rows}});
}
export const systemLabelImportBlockedRows=(preview:LabelImportPreview)=>preview.rows.filter(row=>!row.selected||row.outcome!=='add');
export const systemLabelImportErrorReport=(blocked:LabelImportPreviewRow[])=>blocked.length?{errorReport:Buffer.from(systemLabelErrorWorkbook(blocked)).toString('base64')}:{};
/** The same writer locks, in the same order as the canonical owners, for the synchronous import and every job chunk. */
export async function lockSystemLabelImportTx(tx:Tx,ctx:SessionContext,writerLock:(tx:Tx)=>Promise<void>){
  await writerLock(tx);
  await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
  await tx.execute(sql`LOCK TABLE profile_option, job_grade, grade_group, grade_group_member IN SHARE ROW EXCLUSIVE MODE`);
  await lockLabelCriteriaTx(tx,ctx.tenantId);
}
/** Analysis as the preview runs it (no writer lock): the job validates once with this and compares the token. */
export function analyseSystemLabelImport(ctx:SessionContext,bytes:Buffer,selectedKeys?:string[]):Promise<{preview:LabelImportPreview;writes:SystemLabelWrite[]}>{
  const rows=readSystemLabelWorkbook(bytes);
  if(!rows.length)throw new Error('The workbook contains no label data. Fill in new codes in a recognised category sheet.');
  return withTenant(ctx,async tx=>analyse(tx,ctx,rows,await readExportAudit(tx,ctx,systemLabelExportId(bytes)),selectedKeys));
}

export function previewSystemLabelImport(ctx:SessionContext,bytes:Buffer,_legacyMode:LabelImportMode='add',selectedKeys?:string[]): Promise<LabelImportPreview> {
  const rows=readSystemLabelWorkbook(bytes);
  if(!rows.length)throw new Error('The workbook contains no label data. Fill in new codes in a recognised category sheet.');
  return withTenant(ctx,async tx=>{const audit=await readExportAudit(tx,ctx,systemLabelExportId(bytes));return (await analyse(tx,ctx,rows,audit,selectedKeys)).preview;});
}

export const SYSTEM_LABEL_IMPORT_CHANGED='Labels or permissions changed since preview. Preview the workbook again.';
export const SYSTEM_LABEL_IMPORT_NOTHING='There are no valid new codes to import. Edit existing codes on the System Labels page.';
/** The single-transaction import: holds the tenant writer locks for its analysis and every write. The System Labels
 * screen no longer calls it (it starts a background job, core/system-label-import-job.ts); it remains the reference
 * the job's results are proved equal to, and the owner of the import's analysis and writers. */
export function applySystemLabelImport(ctx:SessionContext,p:{bytes:Buffer;mode?:LabelImportMode;token:string;confirmUpdates?:boolean;selectedKeys?:string[]}): Promise<{imported:number;updated:number;skipped:number;failed:number;errorReport?:string}> {
  p={...p,bytes:Buffer.from(p.bytes),selectedKeys:p.selectedKeys?.slice()};ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  const rows=readSystemLabelWorkbook(p.bytes);
  return withTenant(ctx,async tx=>{
    // Same lock order as the canonical owners; an unexpected writer refusal rolls back all additions.
    // Creating labels edits the catalogue, so the synchronous import holds exclusive Access to commit. Queue for
    // it briefly and back off from a long holder instead of waiting unbounded, which would stop every later
    // clock-in behind this request. The editor lock then re-enters.
    await lockSystemLabelImportTx(tx,ctx,async tx=>{
      if(!await waitAccessConfigurationExclusiveTx(tx,ctx.tenantId,{attempts:6}))throw new AccessConfigurationBusyError();
      await tx.execute(sql`select app.access_configuration_write_lock()`);
    });
    const audit=await readExportAudit(tx,ctx,systemLabelExportId(p.bytes));
    const {preview,writes}=await analyse(tx,ctx,rows,audit,p.selectedKeys);
    if(preview.token!==p.token)throw new Error(SYSTEM_LABEL_IMPORT_CHANGED);
    if(!preview.valid)throw new Error(SYSTEM_LABEL_IMPORT_NOTHING);
    await applyWritesTx(tx,ctx,writes);
    const summary=systemLabelImportSummary(preview);
    await appendSystemLabelImportAppliedTx(tx,ctx,summary,systemLabelImportEventRows(preview));
    return {...summary,...systemLabelImportErrorReport(systemLabelImportBlockedRows(preview))};
  });
}
