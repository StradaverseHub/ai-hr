import type { PersonnelManagerRecipient } from '../../../lib/personnel-manager-recipient';
import {JOINER_SECTION_PRESETS,joinerPageSections,joinerRecordAccess} from '../../../lib/onboarding-page-access';
import {projectJoinerPage} from '../../../lib/onboarding-page-projection';
import { defaultV9CaseFields } from '../../../lib/lifecycle-v9-case-form';
import { documentFinal } from '../../../lib/lifecycle-v9-model';
import type { NativeDocumentState } from '../../../lib/lifecycle-v9-native';
import { onboardingV9Checklists, type V9ChecklistProjection } from '../../../lib/onboarding-v9-checklists';
import { organisationChoiceLabels } from '../../../lib/organisation-choice-label';
import { onboardingConfigSchema, onboardingTaskSchema, onboardingCommandSchema, onboardingNoteSchema } from '../../../lib/onboarding-validation';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { and, asc, eq, inArray, isNotNull, or, sql } from 'drizzle-orm';
import { withLifecycleTenant as withTenant } from '../../../core/module-gate';
import { decodeJsonRow, jsonRowSql } from '../../../db/json-row';
import { jsonRowsSql } from '../../../db/json-fields';
import { type SessionContext, type Tx } from '../../../db/client';
import { appendEvent, appendEvents, actorOf } from '../../../db/events';
import { lcOnboardingCaseRevision as revisions, lcOnboardingPrivateRevision as privateRevisions, lcOnboardingCase as cases, lcOnboardingConfig as configs, lcOnboardingPrivate as secrets, lcOnboardingNote as notes, lcOnboardingSeen as seen, employeeDraft, department, company, position, businessUnit, jobGrade, costCenter, employment, person, assignment, employmentTypeEnum } from '../../../db/schema';
import { isModuleEnabled } from '../../../core/entitlements';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import {assertAssignedWorkPrincipalTx} from '../../../core/approvals';
import type {AssignedPersonalTaskMetadata} from '../../../lib/assigned-work';
import { visibleLabelIdsCondition } from '../../../core/system-labels';
import type { EmployeeDraftData } from '../../../lib/employee-draft-schema';
import * as M from '../../../lib/onboarding-model';
import { onboardingCompanyCases,recentOnboardingJoinerCountTx,recentOnboardingJoinerCandidates } from './navigation-count';
import { onboardingTaskQueueBundleSql, readOnboardingTaskQueueInputsTx } from './task-queue-read';
export type { Config as OnboardingConfig, Case as OnboardingCase, Note as OnboardingNote, Facts as OnboardingFacts, Actor as OnboardingActor } from '../../../lib/onboarding-model';
export { effectiveFacts as onboardingFacts, matchChecklist as onboardingChecklist, matches as onboardingMatches, progress as onboardingProgress, currentReq as onboardingRequisition, requisitionStatus as onboardingRequisitionStatus, stepOpen as onboardingStepOpen, activeItem as onboardingActiveItem, inGroup as onboardingGroupMember } from '../../../lib/onboarding-model';
const uid = (ctx: SessionContext) => ctx.userId ?? M.fail('Sign in to continue.', 'forbidden');
const privateKeys = ['costCentre', 'ic', 'passport'] as const;
const jsonSize = (v: unknown) => {
    if (JSON.stringify(v).length > 10000000)
        M.fail('This update is too large.');
};
type Row = typeof cases.$inferSelect;
const rows = <T>(v: unknown) => v as T[];
type V9ConfigRow = { data: M.Config; revision: number; projection: V9ChecklistProjection | null };
async function configTx(tx: Tx, ctx: SessionContext): Promise<{
    config: M.Config;
    revision: number;
}> {
    const [extension] = await tx.execute<{ available: boolean }>(sql`select to_regprocedure('app.onboarding_v9_checklists()') is not null as available`);
    if (extension?.available) {
        const [row] = await tx.execute<V9ConfigRow>(sql`select data,revision,app.onboarding_v9_checklists() as projection from lc_onboarding_config where tenant_id=${ctx.tenantId}::uuid`);
        return configFromV9Row(row);
    }
    const [row] = await tx.select().from(configs).where(eq(configs.tenantId, ctx.tenantId));
    return { config: row?.data ?? M.defaultConfig(''), revision: row?.revision ?? 0 };
}
function configFromV9Row(row: V9ConfigRow | undefined): { config: M.Config; revision: number } {
    if (row?.projection) return { config: { ...row.data, checklists: onboardingV9Checklists(row.projection), v9ChecklistRevision: row.projection.revision, v9CaseFields: row.projection.caseFields ?? defaultV9CaseFields('onb') }, revision: row.revision };
    return { config: row?.data ?? M.defaultConfig(''), revision: row?.revision ?? 0 };
}
type ActorRow = { master: boolean; hr: boolean; name: string; covered?: boolean };
const actorSql = (companyId?: string) => sql `select app.is_group_admin() as master, app.is_admin_for(${companyId ?? null}::uuid) as hr, ${companyId ? sql`${companyId}::uuid = any(app.onboarding_company_ids())` : sql`true`} as covered, coalesce(p.full_name,'User '||left(u.id::text,8)) as name from app_user u left join person p on p.id=u.person_id and p.tenant_id=u.tenant_id where u.id=app.current_user_id() and u.tenant_id=app.current_tenant_id() and not app.login_blocked(u.id)`;
/** With a company, the actor on that company's case: On/Off Boarding's access, a joiner viewing group and a record group count
 * only in the companies app.onboarding_company_ids() names. Work on a case (participantTx) is asked separately and is kept. */
async function actorTx(tx: Tx, ctx: SessionContext, config: M.Config, companyId?: string): Promise<M.Actor> {
    const [row] = rows<ActorRow>(await tx.execute(actorSql(companyId)));
    return actorFromRow(row, ctx, config);
}
function actorFromRow(row: ActorRow | undefined, ctx: SessionContext, config: M.Config): M.Actor {
    if (!row)
        M.fail('Your login is not available.', 'forbidden');
    const covered=row.covered!==false,sections=covered?joinerPageSections(config,uid(ctx)):null,module=covered&&config.access.onboarding.includes(uid(ctx));
    return { id:uid(ctx),name:row.name,module,page:!!sections,sections,caseActions:!!sections&&sections.actions==='allowed',records:covered&&joinerRecordAccess(config,uid(ctx)),master:row.master,hr:row.hr&&(module||!sections||sections.hr==='view') };
}
const clock = () => ({ now: new Date().toISOString(), today: todayInKualaLumpur() });
async function directoryTx(tx: Tx) {
    return rows<{
        id: string;
        name: string;
    }>(await tx.execute(sql `select * from app.onboarding_directory()`));
}
function baseEnvironment(): M.Environment {
    return {
        ...clock(), id: randomUUID, nextNumber: () => M.fail('A requisition number was not reserved.'),
        leave: {}, taskLoads: {}, lastTaskAssignment: {}, pendingApprovals: {}, lifetimeApprovals: {}, users: [],
    };
}
async function environmentTx(tx: Tx, ctx: SessionContext, config: M.Config, all: M.Case[]): Promise<M.Environment> {
    const env = baseEnvironment(), dates = new Set([env.today]);
    for (let n = 2; n <= 31; n++)
        dates.add(M.dayDate(env.today, n));
    for (const c of all) {
        for (const t of c.tasks)
            dates.add(t.dueOn);
        for (const item of M.currentReq(c)?.items ?? []) if (M.validDate(M.effectiveFacts(c).joinDate)) dates.add(M.equipmentDate(c, item));
        const f = M.effectiveFacts(c);
        if (M.validDate(f.joinDate))
            for (const cl of config.checklists)
                for (const t of cl.tasks)
                    dates.add(M.dayDate(f.joinDate, t.due));
    }
    const unavailable = await onboardingUnavailableTx(tx, [...dates]);
    for (const x of unavailable)
        (env.leave[x.user_id] ??= []).push(x.on_date);
    const directory = await directoryTx(tx);
    env.userNames = Object.fromEntries(directory.map(u => [u.id, u.name]));
    env.users = directory.map(u => u.id);
    const loads = await onboardingAssignmentLoadsTx(tx);
    for (const load of loads) {
        env.taskLoads[load.user_id] = Number(load.task_load);
        if (load.last_auto)
            env.lastTaskAssignment[load.user_id] = load.last_auto;
        env.pendingApprovals[load.user_id] = Number(load.pending_approvals);
        env.lifetimeApprovals[load.user_id] = Number(load.lifetime_approvals);
    }
    return env;
}
async function auditTx(tx: Tx, ctx: SessionContext, c: M.Case, action: string) {
    await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'onboarding-case', aggregateId: c.id, eventType: 'onboarding.' + action, actor: actorOf(ctx), subjectEmploymentId: c.employmentId, payload: { caseId: c.id, companyId: M.effectiveFacts(c).company } });
}
function stripPrivate(c: M.Case) {
    const value = structuredClone(c), data: {
        source: Partial<M.Facts>;
        local: Partial<M.Facts>;
        caseValues?: Record<string,string>;
        caseContactEmail?: string;
    } = { source: {}, local: {} };
    for (const k of privateKeys) {
        if (value.source[k] !== undefined)
            data.source[k] = value.source[k];
        if (value.local[k] !== undefined)
            data.local[k] = value.local[k];
        delete value.source[k];
        delete value.local[k];
    }
    if (value.caseValues !== undefined) data.caseValues = value.caseValues;
    if (value.caseContactEmail !== undefined) data.caseContactEmail = value.caseContactEmail;
    delete value.caseValues; delete value.caseContactEmail;
    return { value, data };
}
async function storeTx(tx: Tx, ctx: SessionContext, row: Row, c: M.Case, hr: boolean) {
    const { value, data } = stripPrivate(c);
    jsonSize(value);
    const [before] = await tx.select().from(cases).where(and(eq(cases.id, row.id), eq(cases.revision, row.revision))).limit(1);
    if (!before)
        M.fail('This case changed. Reload it before trying again.', 'conflict');
    await tx.insert(revisions).values({ caseId: before.id, revision: before.revision, tenantId: ctx.tenantId, companyId: before.companyId, data: before.data }).onConflictDoNothing();
    if (hr) {
        const [previousPrivate] = await tx.select().from(secrets).where(eq(secrets.caseId, row.id));
        if (previousPrivate)
            await tx.insert(privateRevisions).values({ caseId: before.id, revision: before.revision, tenantId: ctx.tenantId, companyId: previousPrivate.companyId, data: previousPrivate.data }).onConflictDoNothing();
    }
    const updated = await tx.update(cases).set({ data: value, companyId: row.companyId, employmentId: c.employmentId, revision: row.revision + 1, updatedAt: new Date() }).where(and(eq(cases.id, row.id), eq(cases.revision, row.revision))).returning({ id: cases.id });
    if (!updated.length)
        M.fail('This case changed. Reload it before trying again.', 'conflict');
    if (hr) {
        const [existing] = await tx.select({ data: secrets.data }).from(secrets).where(eq(secrets.caseId, c.id));
        const retained = { ...existing?.data, ...data };
        await tx.insert(secrets).values({ caseId: c.id, tenantId: ctx.tenantId, companyId: row.companyId, data: retained }).onConflictDoUpdate({ target: secrets.caseId, set: { data: retained, companyId: row.companyId } });
        if (Object.prototype.hasOwnProperty.call(retained, 'lifecycleV9')) await tx.execute(sql`update lc_onboarding_private set data=jsonb_set(data,'{lifecycleV9Subject}',${JSON.stringify({ personId: c.personId, employmentId: c.employmentId })}::jsonb,true) where case_id=${c.id}::uuid and tenant_id=${ctx.tenantId}::uuid and (data->'lifecycleV9Subject'->>'employmentId') is null`);
    }
}
/** Shared workload projection. Caller supplies its existing tenant-bound transaction; SQL owns access. */
export async function onboardingAssignmentLoadsTx(tx: Tx) {
    return rows<{ user_id: string; task_load: string; last_auto: string | null; pending_approvals: string; lifetime_approvals: string }>(await tx.execute(sql`select * from app.onboarding_assignment_loads()`));
}
/** Availability only: retain the native Leave projection without returning absence reasons. */
export async function onboardingUnavailableTx(tx: Tx, dates: readonly string[]) {
    const result: { user_id: string; on_date: string }[] = [], dateList = [...new Set(dates.filter(M.validDate))];
    for (let offset = 0; offset < dateList.length; offset += 300)
        result.push(...rows<{ user_id: string; on_date: string }>(await tx.execute(sql`select user_id,on_date::text from app.onboarding_unavailable(array[${sql.join(dateList.slice(offset, offset + 300).map(date => sql`${date}::date`), sql`, `)}])`)));
    return result;
}
async function onboardingContextTx(tx: Tx, ctx: SessionContext) {
    const { config, revision } = await configTx(tx, ctx);
    return { config, revision, actor: await actorTx(tx, ctx, config) };
}
/** The joiner register needs the same live actor/config, without the settings and assignment environment. */
export function onboardingRegisterContext(ctx: SessionContext) {
    return withTenant(ctx, tx => onboardingContextTx(tx, ctx));
}
export async function onboardingContext(ctx: SessionContext) {
    return withTenant(ctx, async (tx) => {
        const { config, revision, actor } = await onboardingContextTx(tx, ctx);
        const all = await tx.select({ data: cases.data, covered: sql<boolean>`${onboardingCompanyCases}` }).from(cases).orderBy(asc(cases.id));
        const environment = await environmentTx(tx, ctx, config, all.map(r => r.data));
        const current = all.filter(r => r.covered && r.data.state !== 'cancelled').map(r => r.data);
        return { config, revision, actor, directory: await directoryTx(tx), loads: environment.taskLoads, availability: environment.leave, totalJoiners: current.length, checklistCounts: Object.fromEntries(config.checklists.map(cl => [cl.id, current.filter(c => M.matchChecklist(config, c).checklist?.id === cl.id).length])), matchCounts: Object.fromEntries(config.catalogue.map(i => [i.id, current.filter(c => i.active && M.matches(i.rules, M.effectiveFacts(c))).length])) };
    });
}
export async function onboardingSetup(ctx: SessionContext) {
    return withTenant(ctx, tx => onboardingSetupTx(ctx, tx));
}
/** Composition seam: caller holds the Lifecycle tenant transaction. */
export async function onboardingSetupTx(ctx: SessionContext, tx: Tx) {
    await lockOnboardingTx(tx, ctx.tenantId);
        const { config, revision } = await configTx(tx, ctx), actor = await actorTx(tx, ctx, config);
        if (!actor.master)
            M.fail('Only the Master Admin can initialise onboarding.', 'forbidden');
        if (revision)
            return;
        const initial = M.defaultConfig(actor.id);
        await tx.insert(configs).values({ tenantId: ctx.tenantId, data: initial }).onConflictDoNothing();
        await tx.execute(sql `insert into lc_onboarding_config_history(tenant_id,revision,data,actor_user_id) values(${ctx.tenantId}::uuid,1,${JSON.stringify(initial)}::jsonb,${actor.id}::uuid) on conflict do nothing`);
        await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'onboarding-config', aggregateId: ctx.tenantId, eventType: 'onboarding.config.initialized', actor: actorOf(ctx), payload: {} });
        const drafts = await tx.select({ id: employeeDraft.id }).from(employeeDraft).orderBy(asc(employeeDraft.createdAt), asc(employeeDraft.id));
        for (const d of drafts)
            await onboardingSyncDraftTx(ctx, tx, d.id, 'save');
}
const onboardingChoiceLabels = <T extends { id: string; name: string }>(options: T[]) =>
    organisationChoiceLabels(options).map(row => ({ id: row.id, name: row.displayLabel }));

async function requireOnboardingOptionsActor(tx: Tx, ctx: SessionContext) {
    const { actor } = await onboardingContextTx(tx, ctx);
    if (!actor.page && !actor.records && !actor.master)
        M.fail('Onboarding access is required.', 'forbidden');
}

async function onboardingRegisterLabelsTx(tx: Tx, ids: string[]) {
    const [units, titles] = await Promise.all([
        tx.select({ id: businessUnit.id, name: businessUnit.name, code: businessUnit.code, label: businessUnit.label }).from(businessUnit).where(visibleLabelIdsCondition(businessUnit, 'business_unit', ids)).orderBy(asc(businessUnit.name)),
        tx.select({ id: position.id, name: position.title, code: position.title, label: position.label, description: position.description }).from(position).where(visibleLabelIdsCondition(position, 'position', ids)).orderBy(asc(position.title)),
    ]);
    return { businessGroup: onboardingChoiceLabels(units), title: onboardingChoiceLabels(titles) };
}

/** Only the two authorized label catalogues consumed by the joiner register. */
export function onboardingRegisterOptions(ctx: SessionContext) {
    return withTenant(ctx, async tx => {
        await requireOnboardingOptionsActor(tx, ctx);
        const companies = await tx.select({ id: company.id }).from(company).orderBy(asc(company.legalName));
        return onboardingRegisterLabelsTx(tx, companies.map(c => c.id));
    });
}

export async function onboardingOptions(ctx: SessionContext) {
    return withTenant(ctx, async (tx) => {
        await requireOnboardingOptionsActor(tx, ctx);
        const companies = await tx.select({ id: company.id, name: company.legalName }).from(company).orderBy(asc(company.legalName));
        const ids = companies.map(c => c.id);
        const [departments, registerLabels, grades] = await Promise.all([
            tx.select({ id: department.id, name: department.name, code: department.name, label: department.label, description: department.description }).from(department).where(visibleLabelIdsCondition(department, 'department', ids)).orderBy(asc(department.name)),
            onboardingRegisterLabelsTx(tx, ids),
            tx.select({ id: jobGrade.id, name: jobGrade.name, label: jobGrade.name, code: jobGrade.code }).from(jobGrade).orderBy(asc(jobGrade.name)),
        ]);
        const supervisors = rows<{
            id: string;
            name: string;
        }>(await tx.execute(sql `select * from app.onboarding_supervisors()`));
        return { supervisor: supervisors, company: companies, department: onboardingChoiceLabels(departments), ...registerLabels, grade: onboardingChoiceLabels(grades), employmentType: employmentTypeEnum.enumValues.map(id => ({ id, name: id.replaceAll('_', ' ') })) };
    });
}
function requireOnboardingListActor(actor: M.Actor) {
    if (!actor.page && !actor.records) M.fail('Onboarding access is required.', 'forbidden');
}

function projectOnboardingListCase(data: M.Case, config: M.Config, actor: M.Actor) {
    return projectJoinerPage(data, config, actor.page ? actor : { ...actor, sections: { ...JOINER_SECTION_PRESETS.approver, history: 'equip' }, hr: false });
}

export async function onboardingList(ctx: SessionContext, companyIds?: string[]) {
    return withTenant(ctx, async (tx) => {
        const { config } = await configTx(tx, ctx), actor = await actorTx(tx, ctx, config);
        requireOnboardingListActor(actor);
        const list = await tx.select().from(cases).where(and(onboardingCompanyCases, companyIds ? inArray(cases.companyId, companyIds) : undefined)).orderBy(asc(cases.createdAt), asc(cases.id));
        const reads = await tx.select({ caseId: seen.caseId }).from(seen).where(eq(seen.userId, uid(ctx))), opened = new Set(reads.map(x => x.caseId));
        const open = list.filter(row => ['pending','submitted'].includes(row.data.state));
        if (open.length) {
            const projections = await tx.execute<{id:string;value:CurrentPersonnel | null}>(sql`select id,app.onboarding_current_personnel(id,${todayInKualaLumpur()}::date) as value from lc_onboarding_case where id in (${sql.join(open.map(row => sql`${row.id}::uuid`),sql`,`)})`);
            const byId = new Map(projections.map(row => [row.id,row.value]));
            for (const row of open) applyCurrentPersonnel(row.data, byId.get(row.id) ?? null);
        }
        return list.map(r => ({ case: projectJoinerPage(r.data,config,actor.page?actor:{...actor,sections:{...JOINER_SECTION_PRESETS.approver,history:'equip'},hr:false}), revision: r.revision, isNew: !opened.has(r.id), progress: M.progress(config, r.data) }));
    });
}
type CurrentPersonnel = {source: Partial<M.Facts>; labels: Partial<Record<keyof M.Facts,string>>};
/** Read-only current facts; normal row/private revision history remains a snapshot. */
function applyCurrentPersonnel(c: M.Case, projection: CurrentPersonnel | null) {
    if (!projection) return {} as Partial<Record<keyof M.Facts,string>>;
    const source = { ...projection.source };
    // Do not turn a never-supplied field into a source lock. Previously supplied fields
    // retain an explicit empty value when Personnel clears them.
    for (const key of Object.keys(source) as (keyof M.Facts)[]) if (source[key] === '' && c.source[key] === undefined) delete source[key];
    if (Object.entries(source).some(([key,value]) => c.source[key as keyof M.Facts] !== value) && c.state === 'submitted') c.reconcileNeeded = true;
    c.source = { ...c.source, ...source };
    return Object.fromEntries(Object.keys(source).map(key => [key, projection.labels[key as keyof M.Facts] ?? ''])) as Partial<Record<keyof M.Facts,string>>;
}
async function currentPersonnelTx(tx: Tx, c: M.Case) {
    if (!['pending','submitted'].includes(c.state)) return {} as Partial<Record<keyof M.Facts,string>>;
    const [projection] = await tx.execute<{value:CurrentPersonnel|null}>(sql`select app.onboarding_current_personnel(${c.id}::uuid,${todayInKualaLumpur()}::date) as value`);
    return applyCurrentPersonnel(c,projection?.value ?? null);
}
/** Standalone register display only. Apply the canonical row privacy projection before deciding
 * visibility, and preserve latest sync across all authorized history even when that row is hidden. */
export function onboardingRegisterRows(ctx: SessionContext, display: Pick<M.Config, 'recentActiveDays'> & { today: string }) {
    return withTenant(ctx, async tx => {
        const { config, actor } = await onboardingContextTx(tx, ctx);
        requireOnboardingListActor(actor);
        // Preserve all-history sync metadata without transporting retired case bodies. Unknown
        // historical sync shapes retain the canonical full reader and JavaScript comparison.
        const [metadata]=await tx.select({
            latestSync:sql<string|null>`max((${cases.data}->>'syncedAt') collate "C")`,
            safe:sql<boolean>`coalesce(bool_and(coalesce(jsonb_typeof(${cases.data}->'syncedAt') in ('string','null')
                and coalesce((${cases.data}->>'syncedAt') !~ '[^ -~]',true),true)),true)`,
        }).from(cases).where(onboardingCompanyCases);
        const candidates=metadata.safe?recentOnboardingJoinerCandidates(display,display.today):undefined;
        const rows = await tx.select({ id: cases.id, data: cases.data }).from(cases).where(and(onboardingCompanyCases,candidates?or(
            candidates,
            // Current Personnel may change any open linked case's join date. Always refresh
            // those cases before the canonical privacy and visibility decision.
            and(sql`${cases.data}->>'state' in ('pending','submitted')`,or(isNotNull(cases.employmentId),isNotNull(cases.sourceDraftId))),
        ):undefined)).orderBy(asc(cases.createdAt), asc(cases.id));
        const open = rows.filter(row => ['pending','submitted'].includes(row.data.state));
        if (open.length) {
            const projections = await tx.execute<{id:string;value:CurrentPersonnel|null}>(sql`select id,app.onboarding_current_personnel(id,${todayInKualaLumpur()}::date) as value from lc_onboarding_case where id in (${sql.join(open.map(row => sql`${row.id}::uuid`),sql`,`)})`);
            const byId = new Map(projections.map(row => [row.id,row.value]));
            for (const row of open) applyCurrentPersonnel(row.data,byId.get(row.id) ?? null);
        }
        let latestSync = metadata.safe ? metadata.latestSync ?? '' : '';
        const recent: { id: string; case: M.Case }[] = [];
        for (const row of rows) {
            const projected = projectOnboardingListCase(row.data, config, actor);
            if (projected.syncedAt > latestSync) latestSync = projected.syncedAt;
            if (M.visibleRecentJoiner(display, projected, display.today)) recent.push({ id: row.id, case: projected });
        }
        const ids = '{' + recent.map(row => row.id).join(',') + '}';
        const reads = recent.length ? await tx.select({ caseId: seen.caseId }).from(seen).where(and(
            eq(seen.userId, uid(ctx)), sql`${seen.caseId} = any(${ids}::uuid[])`,
        )) : [];
        const opened = new Set(reads.map(row => row.caseId));
        return { today: display.today, latestSync, rows: recent.map(row => ({ case: row.case, isNew: !opened.has(row.id) })) };
    },{readOnlySnapshot:true});
}

async function loadTx(tx: Tx, ctx: SessionContext, id: string, lock = false, reconcileCompany = true) {
    const q = tx.select().from(cases).where(eq(cases.id, id)).limit(1), [row] = lock ? await q.for('update') : await q;
    if (!row)
        M.fail('Onboarding case not found.', 'not_found');
    const { config } = await configTx(tx, ctx), c = structuredClone(row.data);
    let actor = await actorTx(tx, ctx, config, row.companyId);
    if (actor.hr) {
        const [s] = await tx.select().from(secrets).where(eq(secrets.caseId, id));
        if (s) {
            Object.assign(c.source, s.data.source);
            Object.assign(c.local, s.data.local);
            c.caseValues = s.data.caseValues; c.caseContactEmail = s.data.caseContactEmail;
        }
    }
    if (!actor.hr && actor.page && config.v9CaseFields) {
        const [form] = await tx.execute<{ values: {caseValues?:Record<string,string>;caseContactEmail?:string} | null }>(sql`select app.onboarding_v9_case_values(${id}::uuid) as values`);
        c.caseValues = form?.values?.caseValues; c.caseContactEmail = form?.values?.caseContactEmail;
    }
    const personnelLabels = await currentPersonnelTx(tx, c);
    // A Personnel company correction changes the case's access boundary. The SQL projection
    // requires HR authority in both companies; preserve the old revision and audit the rebind.
    if (c.source.company && c.source.company !== row.companyId) {
        if (!actor.hr || !(actor.module || actor.caseActions)) M.fail('Company HR case access is required to refresh this company change.', 'forbidden');
        const nextCompany = c.source.company;
        const nextActor = await actorTx(tx, ctx, config, nextCompany);
        if (!nextActor.hr) M.fail('Company HR access is required for the updated Personnel company.', 'forbidden');
        if (!reconcileCompany) M.fail('Open the case to refresh its Personnel company before previewing.', 'conflict');
        M.log(c, actor, { ...clock(), id:randomUUID, nextNumber:()=>'', leave:{},taskLoads:{},lastTaskAssignment:{},pendingApprovals:{},lifetimeApprovals:{},users:[] }, 'personnel.companyUpdated');
        await storeTx(tx,ctx,{...row,companyId:nextCompany},c,true);
        await auditTx(tx,ctx,c,'personnel_company_updated');
        row.companyId=nextCompany;row.revision+=1;row.data=stripPrivate(c).value;actor=nextActor;
    }
    return { row, config, actor, c, personnelLabels };
}
function requisitionGroupAccess(config: M.Config, user: string): boolean {
    const groups = [config.techGroup, ...config.exceptions.groups, ...config.catalogue.map(i => i.team), ...config.workflows.flatMap(w => w.steps.filter(s => s.type === 'group').map(s => s.target)), ...config.routings.flatMap(r => r.rows.map(row => row.group))];
    return groups.some(group => M.inGroup(config, group, user));
}
function canReadRequisition(config: M.Config, r: M.Requisition | null, actor: M.Actor): boolean {
    return !!r && (actor.records || actor.module || actor.hr || requisitionGroupAccess(config, actor.id) || r.items.some(i => M.inGroup(config, i.team, actor.id) || i.steps.some(s => s.user === actor.id || M.inGroup(config, s.group, actor.id))));
}
export async function onboardingDetail(ctx: SessionContext, id: string, mode: 'case' | 'requisition' | 'task' = 'case', generation?: string) {
    return withTenant(ctx, async (tx) => {
        const { row, config, actor, c, personnelLabels } = await loadTx(tx, ctx, id);
        if (actor.hr && (actor.module || actor.caseActions) && mode === 'case') {
            const [manager] = await tx.execute<{ recipient: PersonnelManagerRecipient }>(sql`select app.lifecycle_personnel_manager(${id}::uuid) as recipient`);
            c.source.supervisor = manager.recipient.employmentId ?? '';
            personnelLabels.supervisor = manager.recipient.name ?? '';
        }
        if (mode === 'case' && !actor.page)
            M.fail('Onboarding access is required.', 'forbidden');
        if (mode !== 'case' && !actor.module && !(mode==='requisition'&&actor.records) && !await participantTx(tx, id))
            M.fail('This work is not available to you.', 'forbidden');
        const selectedReq = generation ? c.requisitions.find(r => r.id === generation) ?? null : M.currentReq(c);
        if (mode === 'requisition' && !canReadRequisition(config, selectedReq, actor))
            M.fail('Requisition access is required.', 'forbidden');
        const thread = await tx.select().from(notes).where(eq(notes.caseId, id)).orderBy(asc(notes.createdAt), asc(notes.id));
        let visible = c;
        if (!actor.module && mode === 'task') {
            visible = structuredClone(c);
            visible.history = [];
            visible.taskHistory = [];
            visible.acknowledgementHistory = [];
            visible.acknowledgement = null;
            visible.requisitions = visible.requisitions.filter(r => !r.cancelledAt).map(r => ({ ...r, hrNote: (r.items.some(i => M.inGroup(config, i.team, actor.id)) || config.exceptions.groups.some(g => M.inGroup(config, g, actor.id))) ? r.hrNote : '', items: canReadRequisition(config, r, actor) ? r.items : r.items.filter(i => M.inGroup(config, i.team, actor.id) || i.steps.some(s => s.user === actor.id || M.inGroup(config, s.group, actor.id))) }));
            visible.local = {};
            visible.notes = '';
            visible.extras = [];
            visible.selected = [];
            const f = M.effectiveFacts(c);
            visible.source = { fullName: f.fullName, joinDate: f.joinDate, businessGroup: f.businessGroup, company: f.company, title: f.title };
            visible.tasks = visible.tasks.filter(t => t.assignee === actor.id || thread.some(n => n.data.context === t.id && n.data.mentions.includes(actor.id)));
        }
        if (mode !== 'case') { delete visible.caseValues; delete visible.caseContactEmail; }
        if (mode === 'requisition' && !actor.module && selectedReq) {
            visible = projectJoinerPage(c,config,{...actor,hr:false,sections:{...JOINER_SECTION_PRESETS.approver,history:'equip'}});
            visible.tasks = [];
            visible.taskHistory = [];
            visible.acknowledgement = null;
            visible.acknowledgementHistory = [];
            visible.requisitions = [selectedReq];
            visible.history = visible.history.filter(h => h.at >= selectedReq.createdAt && (!selectedReq.cancelledAt || h.at <= selectedReq.cancelledAt));
        }
        const [caseLabels] = rows<{
            labels: Partial<Record<keyof M.Facts, string>>;
        }>(await tx.execute(sql `select app.onboarding_case_labels(${id}::uuid) as labels`));
        const labels = { ...caseLabels?.labels, ...personnelLabels };
        const effective = M.effectiveFacts(c);
        if (actor.hr && /^[0-9a-f-]{36}$/i.test(effective.costCentre)) {
            const [cost] = await tx.select({ name: costCenter.name }).from(costCenter).where(eq(costCenter.id, effective.costCentre));
            if (cost)
                labels.costCentre = cost.name;
        }
        if(mode==='case')visible=projectJoinerPage(visible,config,actor);
        if(!actor.hr){const privateLabels:Record<string,keyof M.Facts>={supervisor:'supervisor',company:'company',group:'businessGroup',dept:'department',position:'title',ta:'gbsTa'};for(const field of config.v9CaseFields??[])if(field.hrOnly&&privateLabels[field.key])delete labels[privateLabels[field.key]];}
        if(!actor.module&&(mode==='requisition'||actor.sections?.case==='hidden'))for(const key of Object.keys(labels))if(!['company','businessGroup','title'].includes(key))delete labels[key as keyof M.Facts];
        return { canOpenRequisition: canReadRequisition(config, M.currentReq(c), actor), labels, case: visible, revision: row.revision, config, actor, directory: await directoryTx(tx), notes: thread.map(n => n.data).filter(n => actor.sections?.notes!=='hidden'&&(mode!=='case'||actor.module||actor.sections?.checklist==='all'||n.context==='case'||n.context==='requisition'&&actor.sections?.equip!=='hidden'||visible.tasks.some(task=>task.id===n.context))).filter(n => actor.module || actor.page&&actor.sections?.notes==='view' || n.by === actor.id || n.mentions.includes(actor.id) || c.tasks.some(t => t.id === n.context && t.assignee === actor.id) || n.context === 'requisition' && canReadRequisition(config, M.currentReq(c), actor)), availability: actor.module ? (await environmentTx(tx, ctx, config, [c])).leave : {} as M.Environment['leave'], today: todayInKualaLumpur() };
    });
}
const participantTx = async (tx: Tx, id: string) => rows<{
    ok: boolean;
}>(await tx.execute(sql `select app.onboarding_participant(${id}::uuid) as ok`))[0]?.ok === true;
export async function onboardingMarkSeen(ctx: SessionContext, id: string) {
    return withTenant(ctx, async (tx) => {
        const { actor } = await loadTx(tx, ctx, id);
        if (!actor.page)
            M.fail('Onboarding access is required.', 'forbidden');
        await tx.insert(seen).values({ tenantId: ctx.tenantId, userId: uid(ctx), caseId: id }).onConflictDoUpdate({ target: [seen.tenantId, seen.userId, seen.caseId], set: { seenAt: new Date() } });
    });
}
export type OnboardingCommand = ({ type: 'equipmentBulk' } & M.EquipmentBulk) | { type: 'equipmentAssignee'; itemId: string; user: string | null; roundRobin: boolean } | {
    type: 'save';
    patch: M.CasePatch;
} | {
    type: 'submit';
} | {
    type: 'cancel';
    reason: string;
    note?: string;
} | {
    type: 'reopen';
} | {
    type: 'task';
    taskId: string;
    status: M.Task['status'];
} | {
    type: 'assignTask';
    taskId: string;
    user: string | null;
    roundRobin: boolean;
} | {
    type: 'approve';
    itemIds: string[];
    decision: 'approve' | 'reject';
} | {
    type: 'assignApproval';
    itemId: string;
    stepId: string;
    user: string | null;
} | {
    type: 'fulfil';
    itemId: string;
    status: 'todo' | 'progress' | 'done';
} | {
    type: 'addItem';
    catalogueId: string;
    reason: string;
    approval: boolean;
    confirmedBy: string | null;
} | {
    type: 'removeItem';
    itemId: string;
} | {
    type: 'handover';
} | {
    type: 'readNote';
} | {
    type: 'keepProviding';
    itemId: string;
} | {
    type: 'acknowledge';
    data: Record<string, string>;
} | {
    type: 'releaseClaim';
    itemId: string;
} | {
    type: 'itemTeam';
    itemId: string;
    group: string;
} | {
    type: 'taskGroup';
    taskId: string;
    group: string;
} | {
    type: 'retryApproval';
    itemId: string;
} | {
    type: 'saveSubmit';
    patch: M.CasePatch;
};
export async function onboardingCommand(ctx: SessionContext, id: string, revision: number, command: OnboardingCommand) {
    command = onboardingCommandSchema.parse(command);
    jsonSize(command);
    return withTenant(ctx, async (tx) => {
        // Serialise assignment/load decisions within the tenant, including simultaneous submissions.
        await lockOnboardingTx(tx, ctx.tenantId);
        const { row, config, actor, c } = await loadTx(tx, ctx, id, true);
        if (row.revision !== revision) {
            if (actor.module && command.type === 'submit' && c.state === 'submitted' && !c.reconcileNeeded)
                return { revision: row.revision };
            if (M.inGroup(config, config.techGroup, actor.id) && command.type === 'handover' && M.currentReq(c)?.handedAt)
                return { revision: row.revision };
            M.fail('This case changed. Reload it before trying again.', 'conflict');
        }
        // Pending Save only validates and records the case patch. Submitted saves and
        // submission still need the full allocation environment for reconciliation.
        const env = command.type === 'save' && c.state === 'pending'
            ? baseEnvironment()
            : await environmentTx(tx, ctx, config, (await tx.select({ data: cases.data }).from(cases).orderBy(asc(cases.id))).map(x => x.data));
        if ((command.type === 'submit' || command.type === 'saveSubmit') && c.state === 'pending') {
            const [seq] = rows<{
                n: number;
            }>(await tx.execute(sql `select app.lc_next_number('IT-REQ') as n`));
            env.nextNumber = () => 'IT-REQ-' + String(seq!.n).padStart(4, '0');
        }
        if ((command.type === 'save' || command.type === 'saveSubmit') && command.patch.local?.taUserId) {
            if (!actor.module && !actor.caseActions) M.fail('Case actions are not allowed for this group.', 'forbidden');
            const taId = command.patch.local.taUserId;
            const [ta] = await tx.execute<{ id: string }>(sql`select id from app_user where tenant_id=${ctx.tenantId}::uuid and id=${taId}::uuid and archived_at is null and not app.login_blocked(id)`);
            if (!ta) M.fail('Choose a current active user for the TA.');
            if (!env.users.includes(taId)) env.users.push(taId);
        }
        const r = M.currentReq(c);
        switch (command.type) {
            case 'saveSubmit':
                M.saveCase(config, c, command.patch, actor, env);
                M.submitCase(config, c, actor, env);
                break;
            case 'save':
                M.saveCase(config, c, command.patch, actor, env);
                break;
            case 'submit':
                M.submitCase(config, c, actor, env);
                break;
            case 'cancel':
                M.cancelCase(c, command.reason, actor, env, command.note);
                break;
            case 'retryApproval':
                M.retryApprovals(config, c, command.itemId, actor, env);
                break;
            case 'equipmentAssignee': { M.manualEquipment(config, c, command.itemId, command.user, actor, env, command.roundRobin); break; }
            case 'equipmentBulk': {
                if (command.due !== undefined && c.state === 'submitted') {
                    const due = M.equipmentDate(c, { dueDay: command.due });
                    for (const absence of await onboardingUnavailableTx(tx, [due])) (env.leave[absence.user_id] ??= []).push(absence.on_date);
                }
                M.bulkEquipment(config, c, command, actor, env);
                break;
            }
            case 'itemTeam': {
                if (!actor.module || c.state !== 'submitted' || !r || r.handedAt)
                    M.fail('Only onboarding editors can repair an open requisition team.', 'forbidden');
                const item = r.items.find(i => i.id === command.itemId && !i.removed);
                if (!item || item.team || !config.groups.some(g => g.id === command.group))
                    M.fail('Choose a team for an item without a group.');
                item.team = command.group;
                item.claim = null;
                M.log(c, actor, env, 'item.team_repaired', item.name);
                break;
            }
            case 'releaseClaim': {
                if (c.state !== 'submitted' || !r || r.handedAt)
                    M.fail('This requisition is closed.');
                const item = r?.items.find(i => i.id === command.itemId);
                if (!item || !item.claim || ['ready','handed'].includes(item.state) || !(actor.master || actor.module && actor.hr))
                    M.fail('Only an authorised administrator can release another claim.', 'forbidden');
                item.claim = null;
                item.state = item.card && item.stage === 'tech' ? 'printed' : 'todo';
                M.log(c, actor, env, 'item.claim_released', item.name);
                break;
            }
            case 'taskGroup': {
                if (c.state !== 'submitted')
                    M.fail('Submit the case before assigning work.');
                if (!actor.module&&!(actor.caseActions&&actor.sections?.checklist==='all'))
                    M.fail('Onboarding access is required.', 'forbidden');
                const task = c.tasks.find(t => t.id === command.taskId);
                if (!task || task.by !== 'group' || task.status === 'done' || !config.groups.some(g => g.id === command.group))
                    M.fail('Choose an assignment group.');
                task.group = command.group;
                task.method = 'manual';
                task.assignee = null;
                task.failure = null;
                M.log(c, actor, env, 'task.group_changed', task.name);
                break;
            }
            case 'reopen':
                M.reopenCase(c, actor, env);
                break;
            case 'task':
                M.setTask(config, c, command.taskId, command.status, actor, env);
                break;
            case 'assignTask':
                M.manualTask(config, c, command.taskId, command.user, actor, env, command.roundRobin);
                break;
            case 'approve':
                M.decide(config, c, command.itemIds, command.decision, actor, env);
                break;
            case 'assignApproval':
                M.assignApproval(config, c, command.itemId, command.stepId, command.user, actor, env);
                break;
            case 'fulfil':
                M.fulfil(config, c, command.itemId, command.status, actor, env);
                break;
            case 'removeItem': {
                const i = r?.items.find(i => i.id === command.itemId);
                if (!i)
                    M.fail('Item not found.');
                M.removeItem(config, c, i, actor, env);
                break;
            }
            case 'addItem': {
                if (!r || !config.exceptions.groups.some(g => M.inGroup(config, g, actor.id)))
                    M.fail('Your group cannot add items.', 'forbidden');
                const cat = config.catalogue.find(x => x.id === command.catalogueId);
                if (!cat)
                    M.fail('Item not found.');
                if (command.confirmedBy && !env.users.includes(command.confirmedBy))
                    M.fail('Choose a current confirming user.');
                M.addItem(config, c, r, cat, 'exception', false, command.reason, command.approval, command.confirmedBy, actor, env);
                break;
            }
            case 'handover':
                M.handover(config, c, actor, env);
                break;
            case 'readNote':
                if (!r || !(r.items.some(i => M.inGroup(config, i.team, actor.id)) || config.exceptions.groups.some(g => M.inGroup(config, g, actor.id))))
                    M.fail('Only the fulfilling teams or groups who can add systems acknowledge this note.', 'forbidden');
                else {
                    r.noteAcks[actor.id] = r.noteVersion;
                    M.log(c, actor, env, 'note.read');
                }
                break;
            case 'keepProviding': {
                const i = r?.items.find(i => i.id === command.itemId);
                if (!i || !M.inGroup(config, i.team, actor.id))
                    M.fail('Only the fulfilling team can keep providing.', 'forbidden');
                i.retiredFlag = false;
                M.log(c, actor, env, 'item.kept', i.name);
                break;
            }
            case 'acknowledge':
                if (!c.personId || c.personId !== ctx.personId || !r?.handedAt || c.state !== 'submitted' || c.acknowledgement)
                    M.fail('Acknowledgement is not available.', 'forbidden');
                if (command.data.acknowledged !== 'true' || !command.data.contactNumber?.trim() || !command.data.serialNumber?.trim())
                    M.fail('Confirm that you received the equipment.');
                c.acknowledgement = { at: env.now, by: actor.id, data: command.data };
                for (const t of c.tasks.filter(t => t.by === 'joiner' && t.gate)) {
                    t.status = 'done';
                    t.completedAt = env.now;
                    t.completedBy = actor.id;
                }
                M.log(c, actor, env, 'acknowledgement.submitted');
                break;
        }
        if (command.type === 'submit' || command.type === 'saveSubmit')
            await assignRoleTasksTx(tx, c);
        await storeTx(tx, ctx, row, c, actor.hr);
        if (!actor.hr && (command.type === 'save' || command.type === 'saveSubmit') && (command.patch.caseValues !== undefined || command.patch.caseContactEmail !== undefined)) {
            const patch = { ...(command.patch.caseValues !== undefined ? {caseValues:command.patch.caseValues} : {}), ...(command.patch.caseContactEmail !== undefined ? {caseContactEmail:command.patch.caseContactEmail} : {}) };
            await tx.execute(sql`select app.onboarding_v9_save_case_values(${c.id}::uuid,${row.revision + 1},${JSON.stringify(patch)}::jsonb)`);
        }
        await auditTx(tx, ctx, c, command.type);
        if (config.v9ChecklistRevision && actor.hr) {
            const { v9NativeTransitionTx } = await import('../v9/service');
            return { revision: (await v9NativeTransitionTx(ctx, tx, c.id)).revision };
        }
        return { revision: revision + 1 };
    });
}
/** Called by Personnel while its original transaction is still open; optional module stays optional. */
/**
 * d839ff30 — THE ONE LOCK ORDER FOR ONBOARDING: the onboarding lock, then the audit chain at commit.
 *
 * Until the audit chain was sealed at commit, every domain_event insert took the tenant's audit-chain advisory lock in its BEFORE
 * INSERT trigger and held it to commit, so a Personnel save (event, then onboarding) and the Personnel
 * backfill (onboarding, then event) deadlocked (40P01) until every path took the audit-chain lock first.
 * Now the chain is sealed at commit instead: an insert takes no lock, and the seal takes the audit-chain key
 * last and waits on nothing else. Taking that key here would make this path a long key holder that every
 * seal waits on, and a key holder waiting on a sealing transaction's row lock is a deadlock, so the
 * onboarding lock alone orders these writers. test/onboarding-v31-db.test.ts forces the interleaving.
 */
async function lockOnboardingTx(tx: Tx, tenantId: string) {
    await tx.execute(sql `select pg_advisory_xact_lock(hashtextextended(${tenantId + ':onboarding'},0))`);
}
/** Read-only activation dependency metadata under the SAME owner lock. The first Personnel review
 * hands configured synchronization to the native workflow instead of hiding case/task side effects. */
export async function onboardingDraftActivationContextTx(ctx:SessionContext,tx:Tx):Promise<{willSynchronize:boolean;revision:number|null}>{
    if(ctx.entitlementsExempt||ctx.entitlementsError||!isModuleEnabled(ctx,'lifecycle'))return {willSynchronize:false,revision:null};
    await lockOnboardingTx(tx,ctx.tenantId);
    const {revision}=await configTx(tx,ctx);
    return {willSynchronize:revision>0,revision};
}
/** Purpose-bound absence proof for Personnel's initial assigned-company discard subset. Call AFTER
 * Access and BEFORE draft/counter/review locks. Any failure must abort the WHOLE caller transaction.
 * No module/config short circuit: a retained onboarding case always requires native composite handling. */
export async function onboardingDraftDiscardContextTx(ctx:SessionContext,tx:Tx,subject:{draftId:string;companyId:string},options:{tryOnly:true}):Promise<{noLinkedCase:true}>{
    if(options?.tryOnly!==true)throw Error('Draft discard unavailable');
    const [row]=await tx.execute<{absent:boolean}>(sql`select app.onboarding_draft_discard_absence_context(${subject.draftId}::uuid,${subject.companyId}::uuid,${ctx.personId??null}::uuid) as absent`);
    if(row?.absent!==true)throw Error('Draft discard unavailable');
    return {noLinkedCase:true};
}
export async function onboardingSyncDraftTx(ctx: SessionContext, tx: Tx, draftId: string, mode: 'save' | 'active' | 'discard', active?: {
    employmentId: string;
    personId: string;
}) {
    if (ctx.entitlementsExempt || ctx.entitlementsError || !isModuleEnabled(ctx, 'lifecycle'))
        return;
    // Personnel saves and the scheduled backfill must not both create the first case for one draft.
    await lockOnboardingTx(tx, ctx.tenantId);
    const { config, revision } = await configTx(tx, ctx);
    if (!revision)
        return;
    const [draft] = await tx.select().from(employeeDraft).where(eq(employeeDraft.id, draftId));
    const [row] = await tx.select().from(cases).where(eq(cases.sourceDraftId, draftId)).for('update');
    const { now, today } = clock(), env: M.Environment = { now, today, id: randomUUID, nextNumber: () => '', leave: {}, taskLoads: {}, lastTaskAssignment: {}, pendingApprovals: {}, lifetimeApprovals: {}, users: [] };
    if (mode === 'discard') {
        if (row) {
            const a = await actorTx(tx, ctx, config, row.companyId);
            M.cancelCase(row.data, 'Personnel draft discarded', { ...a, module: true }, env);
            await storeTx(tx, ctx, row, row.data, false);
            await auditTx(tx, ctx, row.data, 'source_discarded');
        }
        return;
    }
    if (!draft?.companyId || row?.data.state === 'cancelled' && !active)
        return;
    if (mode === 'save' && row?.data.sourceVersion === draft.updatedAt.toISOString())
        return;
    const data = draft.data as EmployeeDraftData, p = data.profile ?? {}, e = data.employment ?? {};
    const [dept] = e.departmentId ? await tx.select({ businessUnitId: department.businessUnitId }).from(department).where(eq(department.id, e.departmentId)) : [];
    const raw: Partial<M.Facts> = { fullName: p.fullName, employeeId: draft.reservedEmployeeCode ?? p.employeeCode, joinDate: e.hiredOn, title: e.positionId, department: e.departmentId, company: draft.companyId, businessGroup: dept?.businessUnitId ?? undefined, grade: e.gradeId, employmentType: e.employmentType, confirmationDate: e.confirmationDate, provisionalEndOn: e.provisionalEndOn, supervisor: e.reportingManagerEmploymentId, email: p.primaryEmail, costCentre: e.costCenterId, ic: p.icNumber, passport: p.passportNumber };
    const source = Object.fromEntries(Object.entries(raw).filter(([, v]) => typeof v === 'string' && v.trim())) as Partial<M.Facts>;
    let number = row?.data.number;
    if (!number) {
        const [seq] = rows<{
            n: number;
        }>(await tx.execute(sql `select app.onboarding_next_case_number(${today.slice(0, 4)}) as n`));
        number = 'OB-' + today.slice(0, 4) + '-' + String(seq!.n).padStart(4, '0');
    }
    const c = row?.data ?? M.blankCase(randomUUID(), number, draftId, source, env);
    if (row) {
        const [privateRow] = await tx.select().from(secrets).where(eq(secrets.caseId, row.id));
        if (privateRow) {
            Object.assign(c.local, privateRow.data.local);
            if (c.state === 'cancelled') Object.assign(c.source, privateRow.data.source);
        }
    }
    const old = JSON.stringify(Object.entries(c.source).sort());
    // Activation must retain the canonical identity link even for a cancelled case.
    // Its displayed facts, private snapshot and work remain historical.
    if (c.state !== 'cancelled') {
        c.source = source;
        c.syncedAt = now;
        c.sourceVersion = draft.updatedAt.toISOString();
    }
    if (row && old !== JSON.stringify(Object.entries(stripPrivate(c).value.source).sort()) && c.state === 'submitted')
        c.reconcileNeeded = true;
    if (active) {
        c.employmentId = active.employmentId;
        c.personId = active.personId;
        c.personnelStatus = 'Active';
    }
    const a: M.Actor = ctx.userId ? await actorTx(tx, ctx, config, draft.companyId) : { id: 'system', name: 'Personnel Management', module: true, hr: true, master: true };
    M.log(c, a, env, active ? 'personnel.activated' : row ? 'personnel.updated' : 'personnel.synced');
    if (active && c.state !== 'cancelled')
        await assignRoleTasksTx(tx, c);
    if (row)
        await storeTx(tx, ctx, { ...row, companyId: c.state === 'cancelled' ? row.companyId : draft.companyId }, c, a.hr);
    else {
        const { value, data: secretData } = stripPrivate(c);
        await tx.insert(cases).values({ id: c.id, tenantId: ctx.tenantId, companyId: draft.companyId, sourceDraftId: draftId, data: value, employmentId: c.employmentId });
        if (a.hr)
            await tx.insert(secrets).values({ caseId: c.id, tenantId: ctx.tenantId, companyId: draft.companyId, data: secretData });
    }
    await auditTx(tx, ctx, c, active ? 'personnel_activated' : 'personnel_synced');
}
export async function onboardingSaveConfig(ctx: SessionContext, revision: number, input: M.Config, replacements: Record<string, string> = {}, flagRetired = false) {
    return saveConfig(ctx, revision, input, replacements, flagRetired);
}
export async function onboardingSaveChecklistTasks(ctx: SessionContext, revision: number, checklistId: string, input: M.TaskDef[]) {
    const tasks = onboardingTaskSchema.array().max(100).parse(input);
    return saveConfig(ctx, revision, null, {}, false, { checklistId, tasks });
}
async function saveConfig(ctx: SessionContext, revision: number, input: M.Config | null, replacements: Record<string, string>, flagRetired: boolean, taskEdit?: {
    checklistId: string;
    tasks: M.TaskDef[];
}, outerTx?: Tx) {
    const save = async (tx: Tx) => {
        await lockOnboardingTx(tx, ctx.tenantId);
        const { config: old, revision: current } = await configTx(tx, ctx), actor = await actorTx(tx, ctx, old);
        if (!actor.module && !actor.master)
            M.fail('Onboarding access is required.', 'forbidden');
        if (current !== revision)
            M.fail('Settings changed. Reload before saving.', 'conflict');
        const next = taskEdit ? structuredClone(old) : onboardingConfigSchema.parse(input) as M.Config;
        if (taskEdit) {
            if (!actor.module)
                M.fail('Onboarding access is required.', 'forbidden');
            const checklist = next.checklists.find(c => c.id === taskEdit.checklistId);
            if (!checklist)
                M.fail('Save the new checklist before editing its tasks.');
            checklist!.tasks = taskEdit.tasks;
        }
        if (old.v9ChecklistRevision && !isDeepStrictEqual(old.checklists, next.checklists))
            M.fail('Manage these checklists in the V9 workspace.');
        if (old.v9ChecklistRevision) next.v9ChecklistRevision = old.v9ChecklistRevision;
        if (!isDeepStrictEqual(old.v9CaseFields, next.v9CaseFields)) M.fail('Manage the case form in the V9 workspace.');
        jsonSize(next);
        // Values, not text: PostgreSQL jsonb returns object keys in its own order, so text differs with access unchanged.
        if (!isDeepStrictEqual(old.access, next.access) && !actor.master)
            M.fail('Only the Master Admin changes module access.', 'forbidden');
        if (!actor.module && !actor.master)
            M.fail('You cannot edit onboarding settings.', 'forbidden');
        if (!actor.module && actor.master) {
            const a = { ...old, groups: next.groups, access: next.access }, b = { ...next };
            // PostgreSQL jsonb and schema parsing can produce different object-key order.
            // Compare values (including ordered arrays), retaining the access/groups-only boundary.
            if (!isDeepStrictEqual(a, b))
                M.fail('Grant yourself Onboarding access before editing its settings.', 'forbidden');
        }
        const directory = await directoryTx(tx), users = new Set(directory.map(x => x.id));
        const referencedUsers = (value: M.Config) => [...value.access.onboarding, ...value.access.offboarding, ...value.groups.flatMap(g => g.members), ...value.checklists.map(c => c.owner), ...value.workflows.flatMap(w => w.steps.filter(s => s.type === 'person').map(s => s.target))];
        const retainedUsers = new Set(referencedUsers(old));
        for (const id of referencedUsers(next))
            if (!users.has(id) && !retainedUsers.has(id))
                M.fail('A selected user is unavailable.');
        const ruleSets = (value: M.Config): M.Rules[] => [...value.checklists.map(c => c.rules), ...value.catalogue.map(c => c.rules), ...value.routings.flatMap(r => r.rows.map(x => x.rules))];
        const retainedRules = new Set(ruleSets(old).flatMap(r => Object.entries(r).flatMap(([key, ids]) => (ids ?? []).map(id => key + ':' + id))));
        const masterIds = {
            company: new Set((await tx.select({ id: company.id }).from(company)).map(x => x.id)),
            businessGroup: new Set((await tx.select({ id: businessUnit.id }).from(businessUnit)).map(x => x.id)),
            department: new Set((await tx.select({ id: department.id }).from(department)).map(x => x.id)),
            title: new Set((await tx.select({ id: position.id }).from(position)).map(x => x.id)),
            grade: new Set((await tx.select({ id: jobGrade.id }).from(jobGrade)).map(x => x.id)),
            employmentType: new Set<string>([...employmentTypeEnum.enumValues, ...(next.v9ChecklistRevision ? ['Permanent','Contract','Probation','permanent','probation'] : [])]),
        };
        for (const rules of ruleSets(next))
            for (const [key, ids] of Object.entries(rules))
                for (const id of ids ?? []) {
                    if (!masterIds[key as keyof typeof masterIds].has(id) && !retainedRules.has(key + ':' + id))
                        M.fail('A selected matching value is unavailable. Choose an existing master record.');
                }
        for (const cl of old.checklists) {
            const changed = next.checklists.find(n => n.id === cl.id);
            if (!changed && cl.owner !== actor.id)
                M.fail('Only the checklist owner can delete it.', 'forbidden');
            if (changed && changed.owner !== cl.owner && cl.owner !== actor.id)
                M.fail('Only the current owner transfers a checklist.', 'forbidden');
            if (changed && changed.owner !== cl.owner && !next.access.onboarding.includes(changed.owner))
                M.fail('The new owner needs Onboarding access.');
            if (changed)
                changed.createdAt = cl.createdAt;
        }
        for (const cl of next.checklists)
            if (!old.checklists.some(x => x.id === cl.id)) {
                cl.owner = actor.id;
                cl.createdAt = new Date().toISOString();
            }
        for (const w of old.workflows)
            if (!next.workflows.some(n => n.id === w.id) && (next.catalogue.some(i => i.workflow === w.id) || next.exceptions.workflow === w.id))
                M.fail('This workflow is still used by the catalogue or exceptions.');
        const deletedCatalogue=old.catalogue.filter(item=>!next.catalogue.some(candidate=>candidate.id===item.id));
        if(deletedCatalogue.length){
            const [extension]=await tx.execute<{available:boolean}>(sql`select to_regprocedure('app.onboarding_v9_catalogue_references()') is not null as available`);
            if(extension?.available){const [references]=await tx.execute<{ids:string[]}>(sql`select app.onboarding_v9_catalogue_references() as ids`);if(deletedCatalogue.some(item=>references?.ids.includes(item.id)))M.fail('This catalogue item is used by offboarding. Retire it instead of deleting its identity.');}
        }
        const deleted = old.groups.filter(g => !next.groups.some(n => n.id === g.id));
        if (deleted.length) {
            const [extension] = await tx.execute<{ available: boolean }>(sql`select to_regprocedure('app.onboarding_v9_group_references()') is not null as available`);
            if (extension?.available) {
                const [references] = await tx.execute<{ ids: string[] }>(sql`select app.onboarding_v9_group_references() as ids`);
                if (deleted.some(group => references?.ids.includes(group.id)))
                    M.fail('This group is used by V9 checklists, recipients or open offboarding work. Reassign that work and update those settings before deleting it.');
            }
        }
        // 259c6162 — a group a routing row points to needs a replacement first; checked before the loop rewrites row.group.
        for (const g of deleted) {
            if (replacements[g.id]) continue;
            const using = next.routings.filter(r => r.rows.some(row => row.group === g.id)).map(r => r.name);
            if (using.length)
                M.fail(`This group is used by routing rules: ${using.join(', ')}. Choose a replacement group before deleting it.`);
        }
        // 259c6162 — a routing rule still used by approval steps cannot be deleted without moving those steps.
        for (const r of old.routings) {
            if (next.routings.some(n => n.id === r.id)) continue;
            const steps = next.workflows.flatMap(w => w.steps.filter(s => s.type === 'routing' && s.target === r.id).map(s => w.name + ' · ' + s.label));
            if (steps.length)
                M.fail(`This routing rule is used by approval steps: ${steps.join(', ')}. Choose a replacement routing rule before deleting it.`);
        }
        for (const g of deleted) {
            const replacement = replacements[g.id] ?? '';
            if (replacement && !next.groups.some(n => n.id === replacement))
                M.fail('Choose an existing replacement group.');
            for (const cl of next.checklists)
                for (const t of cl.tasks)
                    if (t.group === g.id) {
                        t.group = replacement;
                        t.method = 'manual';
                    }
            for (const w of next.workflows)
                for (const step of w.steps)
                    if (step.type === 'group' && step.target === g.id)
                        step.target = replacement;
            for (const routing of next.routings)
                for (const row of routing.rows)
                    if (row.group === g.id)
                        row.group = replacement;
            for (const cat of next.catalogue)
                if (cat.team === g.id)
                    cat.team = replacement;
            if (next.techGroup === g.id)
                next.techGroup = replacement;
            if (next.exceptions.confirmingGroup === g.id)
                next.exceptions.confirmingGroup = replacement;
            next.exceptions.groups = next.exceptions.groups.filter(x => x !== g.id);
        }
        M.validateConfig(next);
        // Settings are shared by the group, but this person opens only their companies' cases. A change that would alter open work
        // on the others is refused, so that no case keeps a group, item or checklist that is gone.
        if (!actor.master) {
            const retired = flagRetired ? old.catalogue.filter(i => i.active && !next.catalogue.find(x => x.id === i.id)?.active).map(i => i.id) : [];
            const checklists = !isDeepStrictEqual(old.checklists, next.checklists);
            if (deleted.length || retired.length || checklists) {
                const list = (ids: string[]) => sql`array(select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb))`;
                const [reach] = await tx.execute<{ elsewhere: boolean }>(sql`select app.onboarding_open_work_elsewhere(${list(deleted.map(g => g.id))},${list(retired)},${checklists}) as elsewhere`);
                if (reach?.elsewhere)
                    M.fail('This change would alter new joiners in companies your role does not cover. Ask a group administrator to make it.', 'forbidden');
            }
        }
        const list = await tx.select().from(cases).orderBy(asc(cases.id)).for('update');
        const { now, today } = clock(), env: M.Environment = { now, today, id: randomUUID, nextNumber: () => '', leave: {}, taskLoads: {}, lastTaskAssignment: {}, pendingApprovals: {}, lifetimeApprovals: {}, users: [...users] };
        for (const row of list) {
            const c = structuredClone(row.data);
            let changed = false;
            for (const g of deleted) {
                for (const t of c.tasks)
                    if (t.group === g.id && t.status !== 'done') {
                        t.group = replacements[g.id] ?? '';
                        t.method = 'manual';
                        t.assignee = null;
                        t.failure = 'Choose an assignment group and owner.';
                        changed = true;
                    }
                for (const r of c.requisitions.filter(r => !r.cancelledAt && !r.handedAt))
                    for (const i of r.items) {
                        if (i.team === g.id) {
                            i.team = replacements[g.id] ?? '';
                            i.claim = null;
                            changed = true;
                        }
                        for (const s of i.steps)
                            if (s.group === g.id && s.status === 'pending') {
                                s.group = replacements[g.id] ?? null;
                                s.user = null;
                                s.manual = true;
                                s.status = s.group ? 'pending' : 'unresolved';
                                changed = true;
                            }
                    }
            }
            if (c.personnelStatus === 'Draft') {
                const before = M.matchChecklist(old, c).checklist, after = M.matchChecklist(next, c).checklist;
                if (!isDeepStrictEqual(before, after) && c.state === 'submitted') {
                    c.reconcileNeeded = true;
                    changed = true;
                }
            }
            if (flagRetired)
                for (const r of c.requisitions.filter(r => !r.cancelledAt && !r.handedAt))
                    for (const i of r.items) {
                        if (old.catalogue.find(x => x.id === i.catalogueId)?.active && !next.catalogue.find(x => x.id === i.catalogueId)?.active) {
                            i.retiredFlag = true;
                            changed = true;
                        }
                    }
            if (changed) {
                M.log(c, actor, env, 'configuration.changed');
                await storeTx(tx, ctx, row, c, false);
            }
        }
        if (!current)
            M.fail('Initialise onboarding first.');
        const [stored] = await tx.select().from(configs).where(eq(configs.tenantId, ctx.tenantId));
        const persisted = old.v9ChecklistRevision ? { ...next, checklists: stored.data.checklists } : next;
        delete persisted.v9ChecklistRevision; delete persisted.v9CaseFields;
        const saved = await tx.update(configs).set({ data: persisted, revision: current + 1, updatedAt: new Date() }).where(and(eq(configs.tenantId, ctx.tenantId), eq(configs.revision, current))).returning();
        if (!saved.length)
            M.fail('Settings changed. Reload before saving.', 'conflict');
        await tx.execute(sql `insert into lc_onboarding_config_history(tenant_id,revision,data,actor_user_id) values(${ctx.tenantId}::uuid,${current + 1},${JSON.stringify(next)}::jsonb,${actor.id}::uuid)`);
        await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'onboarding-config', aggregateId: ctx.tenantId, eventType: 'onboarding.config.updated', actor: actorOf(ctx), payload: { revision: current + 1 } });
        const routingEvents = M.routingAuditChanges(old, next);
        if (routingEvents.length)
            await appendEvents(tx, routingEvents.map(e => ({ tenantId: ctx.tenantId, aggregateType: 'onboarding-config', aggregateId: ctx.tenantId, eventType: e.eventType, actor: actorOf(ctx), payload: { ...e.payload, revision: current + 1 } })));
        return { revision: current + 1 };
    };
    return outerTx ? save(outerTx) : withTenant(ctx, save);
}
export async function onboardingNote(ctx: SessionContext, caseId: string, input: {
    id?: string;
    context: string;
    body: string;
    mentions: string[];
    deleted?: boolean;
    resolve?: boolean;
}) {
    input = onboardingNoteSchema.parse(input);
    if (input.body.length > 10000 || input.mentions.length > 50)
        M.fail('This note is too long.');
    return withTenant(ctx, async (tx) => {
        const { row, config, actor, c } = await loadTx(tx, ctx, caseId, true);
        if (!(actor.caseActions&&actor.sections?.notes==='view')&&!await participantTx(tx, caseId))
            M.fail('This conversation is not available.', 'forbidden');
        const thread = (await tx.select().from(notes).where(eq(notes.caseId, caseId)).orderBy(asc(notes.createdAt), asc(notes.id))).map(n => n.data);
        if (input.context !== 'case' && input.context !== 'requisition' && !c.tasks.some(t => t.id === input.context) && !input.id)
            M.fail('Choose an existing task conversation.');
        const task = c.tasks.find(t => t.id === input.context), r = M.currentReq(c);
        const pageNote=actor.caseActions&&actor.sections?.notes==='view'&&(input.context==='case'||input.context==='requisition'&&actor.sections.equip!=='hidden'||!!task&&(actor.sections.checklist==='all'||actor.sections.checklist==='team'&&(task.assignee===actor.id||M.inGroup(config,task.group,actor.id))));
        const allowed = actor.module || pageNote || task?.assignee === actor.id || input.context === 'requisition' && !!r && (requisitionGroupAccess(config,actor.id)||r.items.some(item=>M.inGroup(config,item.team,actor.id))) || thread.some(n => n.context === input.context && n.mentions.includes(actor.id));
        if (!allowed)
            M.fail('This conversation is not available.', 'forbidden');
        if (c.state === 'cancelled')
            M.fail('This case is cancelled.');
        const directory = await directoryTx(tx);
        if (input.mentions.some(id => !directory.some(u => u.id === id)))
            M.fail('Choose active people from the directory.');
        if (input.id) {
            const existing = thread.find(n => n.id === input.id);
            if (!existing)
                M.fail('Note not found.');
            if (input.resolve) {
                if (!existing.mentions.includes(actor.id))
                    M.fail('This mention is not assigned to you.', 'forbidden');
                existing.resolved = [...new Set([...existing.resolved, actor.id])];
            }
            else {
                if (existing.by !== actor.id)
                    M.fail('Only the author can edit a note.', 'forbidden');
                existing.revisions = [...(existing.revisions ?? []), { body: existing.body, mentions: [...existing.mentions], deleted: existing.deleted, at: new Date().toISOString(), by: actor.id }];
                if (!input.deleted) {
                    if (!input.body.trim())
                        M.fail('Write a note before saving.');
                    existing.body = input.body.trim();
                    existing.mentions = input.mentions;
                }
                existing.resolved = [];
                existing.edited = true;
                existing.deleted = !!input.deleted;
            }
            await tx.update(notes).set({ data: existing }).where(eq(notes.id, existing.id));
        }
        else {
            if (!input.body.trim())
                M.fail('Write a note before sending.');
            const note: M.Note = { id: randomUUID(), context: input.context, body: input.body.trim(), by: actor.id, name: actor.name, at: new Date().toISOString(), edited: false, mentions: input.mentions, resolved: [], deleted: false };
            await tx.insert(notes).values({ id: note.id, tenantId: ctx.tenantId, caseId, data: note });
            // A reply resolves only mentions of its author in this conversation.
            for (const old of thread.filter(n => n.context === input.context && n.mentions.includes(actor.id) && !n.resolved.includes(actor.id) && (!c.submittedAt || n.at >= c.submittedAt))) {
                old.resolved.push(actor.id);
                await tx.update(notes).set({ data: old }).where(eq(notes.id, old.id));
            }
        }
        await auditTx(tx, ctx, c, 'note_changed');
        // Bump case version so clients know to refresh note/read-state projections.
        await tx.update(cases).set({ revision: row.revision + 1, updatedAt: new Date() }).where(eq(cases.id, caseId));
    });
}
export type OnboardingTask = {
    id: string;
    caseId: string;
    revision: number;
    kind: 'checklist' | 'approval' | 'manualApproval' | 'team' | 'handover' | 'mention' | 'hrNote' | 'case' | 'owner' | 'acknowledgement';
    title: string;
    joiner: string;
    businessGroup: string;
    joinDate: string;
    due: string;
    overdue: boolean;
    assigned: boolean;
    tagged: boolean;
    team: boolean;
    taskId?: string;
    documentTemplate?: string | null;
    documentAction?: string;
    itemIds?: string[];
    stepId?: string;
    noteId?: string;
    status?: string;
    locked?: boolean;
    claimedBy?: string | null;
    context?: string;
    lockReason?: string;
};
export async function onboardingTasks(ctx: SessionContext): Promise<OnboardingTask[]> {
    return withTenant(ctx, async (tx) => {
        const { config } = await configTx(tx, ctx), actor = await actorTx(tx, ctx, config), today = todayInKualaLumpur();
        const { list, notesByCase } = await readOnboardingTaskQueueInputsTx(tx, ctx.tenantId, actor);
        return interpretOnboardingTasks(config, actor, list, notesByCase, today, () => directoryTx(tx));
    });
}
/** onboardingTasks' interpreter over its read inputs. `directory` is read only when a claimed team item needs a name. */
async function interpretOnboardingTasks(config: M.Config, actor: M.Actor, list: readonly { revision: number; data: M.Case; covered: boolean }[], notesByCase: ReadonlyMap<string, M.Note[]>,
    today: string, directory: () => Promise<Awaited<ReturnType<typeof directoryTx>>>): Promise<OnboardingTask[]> {
        const out: OnboardingTask[] = [];
        // An empty candidate list needs no directory; actual claimant names remain lazy below.
        if (!list.length) return out;
        let names:Awaited<ReturnType<typeof directoryTx>>|undefined;
        for (const row of list) {
            const c = row.data, f = M.effectiveFacts(c), r = M.currentReq(c), module = actor.module && row.covered;
            if (c.state === 'cancelled')
                continue;
            const add = (partial: Pick<OnboardingTask, 'kind' | 'title'> & Partial<OnboardingTask>) => {
                const due = partial.due ?? f.joinDate;
                out.push({ id: c.id + ':' + partial.kind + ':' + (partial.taskId ?? partial.noteId ?? partial.itemIds?.join(',') ?? ''), caseId: c.id, revision: row.revision, joiner: f.fullName, businessGroup: f.businessGroup, joinDate: f.joinDate, due, overdue: !!due && due < today, assigned: false, tagged: false, team: false, ...partial });
            };
            if (c.state === 'pending' && module)
                add({ kind: 'case', title: 'Submit onboarding case', due: M.validDate(f.joinDate) ? M.dayDate(f.joinDate, -7) : '', team: true });
            if (c.state !== 'submitted')
                continue;
            for (const t of c.tasks) {
                if (t.status === 'done')
                    continue;
                const locked = !!(t.opensOn && t.opensOn > today || t.gate && !r?.handedAt), lockReason = t.gate && !r?.handedAt ? 'After Day 1 handover' : t.opensOn && t.opensOn > today ? 'Opens ' + t.opensOn.split('-').reverse().join('/') : undefined;
                if (t.assignee === actor.id)
                    add({ kind: t.by === 'joiner' && t.gate ? 'acknowledgement' : 'checklist', title: t.name, taskId: t.id, documentTemplate:t.documentTemplate, documentAction:t.documentAction, due: t.dueOn, status: t.status, assigned: true, locked, lockReason });
                if (t.by !== 'group' && !t.assignee && t.failure && module)
                    add({ kind: 'owner', title: 'Link the Personnel account: ' + t.name, taskId: t.id, due: t.dueOn, team: true });
                if (t.by === 'group' && !t.assignee && module && (t.failure || t.dueOn <= M.dayDate(today, 8)))
                    add({ kind: 'owner', title: 'Assign an owner: ' + t.name, taskId: t.id, due: t.dueOn, team: true });
            }
            if (r && !r.cancelledAt && !r.handedAt) {
                if (module && r.items.some(i => !i.removed && !i.team))
                    add({ kind: 'owner', title: 'Choose a fulfilling team', itemIds: r.items.filter(i => !i.removed && !i.team).map(i => i.id) });
                const actionable = r.items.filter(i => !i.removed && i.approval === 'pending' && i.steps.some(s => M.stepOpen(i, s) && s.status === 'pending' && (!s.manual || s.user) && (s.user === actor.id || M.inGroup(config, s.group, actor.id))));
                if (actionable.length)
                    add({ kind: 'approval', title: 'Approve ' + actionable.length + ' items', itemIds: actionable.map(i => i.id), assigned: actionable.some(i => i.steps.some(s => s.user === actor.id && M.stepOpen(i, s))), team: true });
                const manual = new Set<string>();
                for (const i of r.items.filter(i => !i.removed)) {
                    for (const s of i.steps)
                        if (M.stepOpen(i, s) && s.manual && !s.user && M.inGroup(config, s.group, actor.id) && !manual.has(s.id + ':' + s.group)) {
                            manual.add(s.id + ':' + s.group);
                            add({ kind: 'manualApproval', title: 'Choose an approver: ' + s.label, itemIds: [i.id], stepId: s.id, team: true });
                        }
                    if (M.activeItem(i) && i.state !== 'ready' && i.state !== 'handed' && M.inGroup(config, i.team, actor.id))
                        add({ kind: 'team', title: i.name, itemIds: [i.id], due: M.equipmentDate(c, i), status: i.state === 'progress' ? 'progress' : 'todo', team: true, assigned: i.claim === actor.id, locked: !!i.claim && i.claim !== actor.id, claimedBy: i.claim ? (names ??= await directory()).find(u => u.id === i.claim)?.name ?? 'A teammate' : null });
                }
                if (M.inGroup(config, config.techGroup, actor.id) && !r.items.some(i => !i.removed && i.approval === 'pending') && r.items.filter(M.activeItem).every(i => i.state === 'ready'))
                    add({ kind: 'handover', title: 'Record Day 1 handover', team: true, overdue: !!f.joinDate && f.joinDate <= today });
                if (r.hrNote && r.noteAcks[actor.id] !== r.noteVersion && (r.items.some(i => M.inGroup(config, i.team, actor.id)) || config.exceptions.groups.some(g => M.inGroup(config, g, actor.id))))
                    add({ kind: 'hrNote', title: 'Read People GBS note', team: true });
            }
            for (const n of notesByCase.get(c.id) ?? [])
                if (!n.deleted && (!c.submittedAt || n.at >= c.submittedAt) && n.mentions.includes(actor.id) && !n.resolved.includes(actor.id)) {
                    const within = !!f.joinDate && f.joinDate <= M.dayDate(today, config.exceptions.remindDays + 1);
                    add({ kind: 'mention', title: n.name + ' mentioned you', noteId: n.id, context: n.context, tagged: true, assigned: true, overdue: within });
                }
        }
        return out.sort((a, b) => Number(b.overdue) - Number(a.overdue) || (a.due || '9999').localeCompare(b.due || '9999') || a.id.localeCompare(b.id));
}
/** Reuse the canonical case/workflow interpreter. Home receives only actual unlocked assignments,
 * with the case's recorded update timestamp; a case join date is never invented as a task deadline. */
export async function onboardingAssignedTaskMetadata(ctx:SessionContext):Promise<AssignedPersonalTaskMetadata[]>{
    const assigned=(await onboardingTasks(ctx)).filter(item=>item.assigned&&!item.locked);
    return withTenant(ctx,async tx=>{
        await assertAssignedWorkPrincipalTx(tx,ctx);
        const ids=[...new Set(assigned.map(item=>item.caseId))],updated=new Map<string,Date>();
        for(let start=0;start<ids.length;start+=1000){
            const rows=await tx.select({id:cases.id,updatedAt:cases.updatedAt}).from(cases)
                .where(and(eq(cases.tenantId,ctx.tenantId),inArray(cases.id,ids.slice(start,start+1000)))).orderBy(cases.id);
            for(const row of rows)updated.set(row.id,row.updatedAt);
        }
        return onboardingAssignedMetadata(assigned,updated);
    });
}
function onboardingAssignedMetadata(assigned:readonly OnboardingTask[],updated:ReadonlyMap<string,Date>):AssignedPersonalTaskMetadata[]{
        return assigned.flatMap(item=>{
            const sourceUpdatedAt=updated.get(item.caseId);if(!sourceUpdatedAt)return [];
            const dueDate=(item.kind==='checklist'||item.kind==='acknowledgement')&&M.validDate(item.due)?item.due:undefined;
            return [{id:item.id,kind:'onboarding' as const,subjectName:item.title+' · '+item.joiner,sourceUpdatedAt,
                linkPath:'/tasks#'+encodeURIComponent('onboarding-'+item.id),...(dueDate?{dueDate}:{})}];
        });
}

/** onboardingAssignedTaskMetadata in the one-statement Home task read (core/account-task-bundle.ts): the owner's
 * configuration and actor reads, the case queue under the wider of its two predicates (each row marked with the narrower
 * one), the candidate notes of those cases, each case's recorded update time (the owner's second read, by the case's JSON
 * id) and, when a requisition item carries a claim, the claimant directory. onboardingAssignedTasksFromBundle runs the
 * owner's interpreter on them. Without the v9 projection function the owner runs itself. */
export function onboardingAssignedTasksBundleSql(ctx: SessionContext) {
    const queue = onboardingTaskQueueBundleSql(ctx.tenantId, ctx.userId ?? null);
    return sql`jsonb_build_object('available',to_regprocedure('app.onboarding_v9_checklists()') is not null,
     'config',(select jsonb_build_object('data',config_row.data,'revision',config_row.revision,'projection',config_row.projection)
       from (select data,revision,app.onboarding_v9_checklists() as projection from lc_onboarding_config where tenant_id=${ctx.tenantId}::uuid) config_row),
     'actor',(select to_jsonb(actor_row) from (${actorSql()}) actor_row),
     'cases',${queue.cases},'notes',${queue.notes},
     'directory',case when ${queue.claimed} then (select coalesce(jsonb_agg(to_jsonb(directory_row)),'[]'::jsonb) from app.onboarding_directory() directory_row) end)`;
}
const canonicalCaseId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
class OnboardingBundleUnanswered extends Error {}
export async function onboardingAssignedTasksFromBundle(value: unknown, ctx: SessionContext): Promise<AssignedPersonalTaskMetadata[] | null> {
    const section = value as { available: boolean; config: V9ConfigRow | null; actor: ActorRow | null;
        cases: { revision: number; data: M.Case; narrow: boolean; covered: boolean; updatedAt: string | null }[]; notes: { caseId: string; data: M.Note }[]; directory: Awaited<ReturnType<typeof directoryTx>> | null };
    if (!section.available) return null;
    const { config } = configFromV9Row(section.config ?? undefined), actor = actorFromRow(section.actor ?? undefined, ctx, config), today = todayInKualaLumpur();
    const list = section.cases.filter(row => actor.module || row.narrow).map(row => ({ revision: row.revision, data: row.data, covered: row.covered }));
    const notesByCase = new Map<string, M.Note[]>();
    for (const row of section.notes) { const matching = notesByCase.get(row.caseId); if (matching) matching.push(row.data); else notesByCase.set(row.caseId, [row.data]); }
    const tasks = await interpretOnboardingTasks(config, actor, list, notesByCase, today, async () => {
        if (!section.directory) throw new OnboardingBundleUnanswered('The claimant directory was not read.');
        return section.directory;
    });
    const assigned = tasks.filter(item => item.assigned && !item.locked), updated = new Map<string, Date>();
    for (const item of assigned) {
        // The owner reads these by a cast of each JSON id; only plain lowercase UUID text keys its map the same way.
        if (typeof item.caseId !== 'string' || !canonicalCaseId.test(item.caseId)) throw new OnboardingBundleUnanswered('A case id the statement cannot match.');
    }
    for (const row of section.cases) {
        const id = (row.data as { id?: unknown } | null)?.id;
        if (typeof id === 'string' && row.updatedAt !== null) updated.set(id, cases.updatedAt.mapFromDriverValue(row.updatedAt) as Date);
    }
    return onboardingAssignedMetadata(assigned, updated);
}

export type OnboardingNotice = {
    id: string;
    title: string;
    body: string;
    severity: 'info' | 'action' | 'warning';
    linkPath: string;
    createdAt: Date;
    readAt: Date | null;
};
async function onboardingNoticesTx(tx: Tx, read: boolean): Promise<OnboardingNotice[]> {
    const result = rows<{
        id: string;
        kind: string;
        created_at: Date;
        read_at: Date | null;
    }>(await tx.execute(sql `select id,kind,created_at,read_at from lc_onboarding_notice where tenant_id=app.current_tenant_id() and user_id=app.current_user_id() and kind<>'digest' and (read_at is not null)=${read} order by created_at desc,id desc limit 50`));
    const titles: Record<string, string> = { sync: 'New joiner synced', due: 'Onboarding task due soon', overdue: 'Onboarding work is overdue', owner: 'An onboarding task needs an owner', assignment_failed: 'A task could not be assigned', mention: 'You were mentioned in onboarding', digest: 'Your daily onboarding digest' };
    return result.map(n => ({ id: 'onb:' + n.id, title: titles[n.kind] ?? 'Onboarding update', body: 'Open My tasks to review the work you can access.', severity: n.kind === 'overdue' || n.kind === 'assignment_failed' ? 'warning' : 'info', linkPath: '/tasks', createdAt: n.created_at, readAt: n.read_at }));
}
export function onboardingNotices(ctx: SessionContext, read = false): Promise<OnboardingNotice[]> {
    return withTenant(ctx, tx => onboardingNoticesTx(tx, read));
}

export function onboardingNoticeSummary(ctx: SessionContext) {
    return withTenant(ctx, async tx => ({
        unread: await onboardingNoticesTx(tx, false),
        read: await onboardingNoticesTx(tx, true),
        unreadCount: await onboardingUnreadNoticeCountTx(tx),
    }));
}
export async function onboardingReadNotice(ctx: SessionContext, id?: string) {
    return withTenant(ctx, async (tx) => {
        if (id && !/^[0-9a-f-]{36}$/i.test(id))
            M.fail('Invalid notification.');
        await tx.execute(id ? sql `update lc_onboarding_notice set read_at=now() where tenant_id=app.current_tenant_id() and user_id=app.current_user_id() and id=${id}::uuid` : sql `update lc_onboarding_notice set read_at=now() where tenant_id=app.current_tenant_id() and user_id=app.current_user_id() and read_at is null`);
    });
}
/** Minute sweep; recipients are login identities, including staff who have no employment. */
export async function sweepOnboarding(ctx: SessionContext) {
    return withTenant(ctx, async (tx) => {
        const [{ ok }] = rows<{
            ok: boolean;
        }>(await tx.execute(sql `select app.is_group_admin() as ok`));
        if (!ok)
            M.fail('Onboarding dispatcher required.', 'forbidden');
        const { config, revision } = await configTx(tx, ctx);
        if (!revision)
            return { created: 0 };
        await tx.execute(sql `select pg_advisory_xact_lock(hashtextextended(${ctx.tenantId + ':onboarding-notices'},0))`);
        const list = await tx.select().from(cases).orderBy(asc(cases.id)), thread = await tx.select().from(notes).orderBy(asc(notes.id)), today = todayInKualaLumpur(), hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kuala_Lumpur', hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
        let created = 0;
        const notify = async (user: string, caseId: string, kind: string, occurrence: string): Promise<boolean> => {
            const result = await tx.execute(sql `insert into lc_onboarding_notice(tenant_id,user_id,case_id,kind,occurrence) select app.current_tenant_id(),u.id,${caseId}::uuid,${kind},${occurrence} from app_user u where u.id=${user}::uuid and u.tenant_id=app.current_tenant_id() and not app.login_blocked(u.id) on conflict do nothing`);
            const inserted = Number(result.count);
            created += inserted;
            return inserted > 0;
        };
        for (const row of list) {
            const c = row.data;
            const digestUsers = new Set<string>();
            if (c.state === 'cancelled')
                continue;
            const matchedChecklist = M.matchChecklist(config, c).checklist;
            const syncedUsers = new Set([...config.access.onboarding, ...(matchedChecklist?.tasks.flatMap(t => config.groups.find(g => g.id === t.group)?.members ?? []) ?? [])]);
            for (const user of syncedUsers)
                await notify(user, c.id, 'sync', c.id);
            if (c.state === 'pending')
                for (const user of config.access.onboarding)
                    digestUsers.add(user);
            for (const task of c.state === 'submitted' ? c.tasks : []) {
                if (task.status === 'done')
                    continue;
                if (task.assignee) {
                    digestUsers.add(task.assignee);
                    if (task.dueOn <= M.dayDate(today, 3))
                        await notify(task.assignee, c.id, task.dueOn < today ? 'overdue' : 'due', task.id + ':' + today);
                }
                else if (task.by === 'group' && (task.failure || task.dueOn <= M.dayDate(today, 8)))
                    for (const user of config.access.onboarding) {
                        digestUsers.add(user);
                        await notify(user, c.id, task.failure ? 'assignment_failed' : 'owner', task.id + ':' + today);
                    }
            }
            const r = M.currentReq(c);
            if (r && !r.cancelledAt && !r.handedAt) {
                for (const item of r.items.filter(i => M.activeItem(i) && i.state !== 'ready' && i.state !== 'handed'))
                    for (const user of config.groups.find(g => g.id === item.team)?.members ?? [])
                        digestUsers.add(user);
                if (!r.items.some(i => !i.removed && i.approval === 'pending') && r.items.filter(M.activeItem).every(i => i.state === 'ready'))
                    for (const user of config.groups.find(g => g.id === config.techGroup)?.members ?? [])
                        digestUsers.add(user);
            }
            if (r)
                for (const i of r.items.filter(i => !i.removed))
                    for (const step of i.steps.filter(s => M.stepOpen(i, s)))
                        for (const user of step.user ? [step.user] : config.groups.find(g => g.id === step.group)?.members ?? [])
                            digestUsers.add(user);
            for (const n of thread.filter(n => n.caseId === c.id && !n.data.deleted && (!c.submittedAt || n.data.at >= c.submittedAt)).map(n => n.data))
                for (const user of n.mentions.filter(u => !n.resolved.includes(u))) {
                    digestUsers.add(user);
                    await notify(user, c.id, 'mention', n.id);
                }
            if (hour >= 8)
                for (const user of digestUsers) {
                    // Exactly one digest per user/day; keep its reference generic and reauthorize the queue on open.
                    const key = 'digest:' + user + ':' + today;
                    if (await notify(user, c.id, 'digest', today)) {
                        await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'onboarding-digest', aggregateId: c.id, eventType: 'onboarding.digest', actor: actorOf(ctx), payload: { caseId: c.id, recipientUserId: user, day: today, key } });
                    }
                }
        }
        return { created };
    });
}
/** Refresh canonical Personnel changes without manufacturing employment or re-running approvals. */
export async function refreshOnboardingPersonnel(ctx: SessionContext, runTenant:typeof withTenant=withTenant) {
    return runTenant(ctx, async (tx) => {
        // A scheduled refresh has no login. Its restricted storage-owner connection is authority;
        // caller-supplied HR role text on the application connection is not a service identity.
        if(!ctx.userId){
            const [principal]=rows<{owner:boolean}>(await tx.execute(sql`select current_user='ai_hr_owner' OR EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolsuper) as owner`));
            if(!principal?.owner)M.fail('Scheduled Personnel synchronisation requires the storage owner.', 'forbidden');
        }
        const [{ ok }] = rows<{
            ok: boolean;
        }>(await tx.execute(sql `select app.is_group_admin() as ok`));
        if (!ok)
            M.fail('Personnel synchronisation requires a group administrator.', 'forbidden');
        const { config, revision } = await configTx(tx, ctx), today = todayInKualaLumpur();
        if (!revision)
            return;
        const drafts = await tx.select({ id: employeeDraft.id }).from(employeeDraft).orderBy(asc(employeeDraft.id));
        for (const draft of drafts)
            await onboardingSyncDraftTx(ctx, tx, draft.id, 'save');
        const list = await tx.select().from(cases).orderBy(asc(cases.id)).for('update');
        for (const row of list) {
            const c = structuredClone(row.data);
            if (!['pending','submitted'].includes(c.state)) continue;
            if (!c.employmentId) {
                await refreshRoleLinksTx(tx, ctx, row, c);
                continue;
            }
            const [snapshot] = rows<{
                person_id: string;
                company_id: string;
                source: Partial<M.Facts>;
            }>(await tx.execute(sql `
    select e.person_id,e.company_id,jsonb_strip_nulls(jsonb_build_object(
      'fullName',p.full_name,'employeeId',e.employee_code,'email',p.primary_email,
      'joinDate',coalesce(e.join_date,e.hired_on)::text,'company',e.company_id::text,
      'department',a.department_id::text,'title',a.position_id::text,'businessGroup',a.business_unit_id::text,
      'grade',e.grade_id::text,'employmentType',a.employment_type::text,'finalConfirmationDate',e.final_confirmation_date::text,'confirmationDate',e.confirmation_date::text,'probationEndDate',e.probation_end_date::text,'provisionalEndOn',e.provisional_end_on::text,'costCentre',a.cost_center_id::text,
      'supervisor',rl.manager_employment_id::text,'ic',stat.ic_number,'passport',stat.passport_number)) as source
    from employment e join person p on p.id=e.person_id and p.tenant_id=e.tenant_id
    left join lateral (select x.* from assignment x where x.employment_id=e.id and x.tenant_id=e.tenant_id and x.superseded_at is null
      and (x.valid_to is null or x.valid_to>${today}::date) order by (x.valid_from<=${today}::date) desc,case when x.valid_from<=${today}::date then x.valid_from end desc,x.valid_from asc,x.id limit 1) a on true
    left join lateral (select x.manager_employment_id from reporting_line x where x.subordinate_employment_id=e.id and x.tenant_id=e.tenant_id and x.line_type='administrative' and x.superseded_at is null
      and (x.valid_to is null or x.valid_to>${today}::date) order by (x.valid_from<=${today}::date) desc,x.valid_from desc,x.id limit 1) rl on true
    left join employee_statutory_my stat on stat.person_id=e.person_id and stat.tenant_id=e.tenant_id
    where e.id=${c.employmentId}::uuid and e.tenant_id=app.current_tenant_id()
   `));
            if (!snapshot)
                continue;
            const [{ data: privateData } = { data: { source: {}, local: {} } }] = await tx.select({ data: secrets.data }).from(secrets).where(eq(secrets.caseId, c.id));
            const before = { ...c.source, ...privateData.source };
            if (JSON.stringify(Object.entries(before).sort()) === JSON.stringify(Object.entries(snapshot.source).sort())) {
                await refreshRoleLinksTx(tx, ctx, row, c);
                continue;
            }
            c.source = snapshot.source;
            if (ctx.userId) await currentPersonnelTx(tx, c);
            c.local = { ...c.local, ...privateData.local };
            c.personId = snapshot.person_id;
            c.personnelStatus = 'Active';
            c.syncedAt = new Date().toISOString();
            c.sourceVersion = c.syncedAt;
            if (c.state === 'submitted')
                c.reconcileNeeded = true;
            const a: M.Actor = { id: ctx.userId ?? 'system', name: 'Personnel Management', module: true, hr: true, master: true };
            M.log(c, a, { ...clock(), id: randomUUID, nextNumber: () => '', leave: {}, taskLoads: {}, lastTaskAssignment: {}, pendingApprovals: {}, lifetimeApprovals: {}, users: [] }, 'personnel.updated');
            await assignRoleTasksTx(tx, c);
            await storeTx(tx, ctx, { ...row, companyId: c.source.company || snapshot.company_id }, c, true);
            await tx.update(cases).set({ companyId: c.source.company || snapshot.company_id }).where(eq(cases.id, c.id));
            await auditTx(tx, ctx, c, 'personnel_updated');
        }
    });
}
export async function onboardingNavigation(ctx: SessionContext) {
    return withTenant(ctx, async (tx) => {
        const { config, revision } = await configTx(tx, ctx), actor = await actorTx(tx, ctx, config);
        const joiners = actor.module ? await recentOnboardingJoinerCountTx(tx, config, todayInKualaLumpur()) : 0;
        const [scope]=await tx.execute<{hr:boolean}>(sql`select app.is_admin() as hr`);
        // Read the same existing authorities as v9Workspace. Menu placement grants nothing.
        const [v9]=await tx.execute<{onboarding:boolean;offboarding:boolean;administration:boolean;records:boolean}>(sql`select app.onboarding_v9_page_reader() as onboarding, app.lc_v9_off_access() as offboarding, (app.is_group_admin() or (app.is_admin() and (app.onboarding_page_access() or app.lc_v9_off_access()))) as administration, app.onboarding_v9_record_reader() as records`);
        return { module:actor.module, v9:actor.master||!!config.v9ChecklistRevision&&(!!actor.page||!!actor.records||!!scope?.hr&&config.access.offboarding.includes(actor.id)), v9Navigation:{onboarding:!!v9?.onboarding,offboarding:!!v9?.offboarding,administration:!!v9?.administration,records:!!v9?.records}, master:actor.master, requisitions:actor.records || actor.module || actor.hr || requisitionGroupAccess(config,actor.id), joiners, checklists:actor.module&&revision?config.checklists.length:0 };
    });
}
async function assignRoleTasksTx(tx: Tx, c: M.Case): Promise<boolean> {
    const supervisor = M.effectiveFacts(c).supervisor, manager = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(supervisor) ? supervisor : null;
    const resolved = rows<{
        kind: string;
        user_id: string;
    }>(await tx.execute(sql `select * from app.onboarding_task_actors(${c.personId}::uuid,${manager}::uuid)`));
    let changed = false;
    for (const task of c.tasks.filter(t => t.by !== 'group' && t.status !== 'done')) {
        const user = resolved.find(r => r.kind === task.by)?.user_id ?? null;
        const failure = user ? null : 'The ' + (task.by === 'joiner' ? 'new joiner' : 'line manager') + ' needs a linked Personnel account.';
        if (task.assignee !== user || task.failure !== failure) {
            task.assignee = user;
            task.failure = failure;
            changed = true;
        }
    }
    return changed;
}
async function refreshRoleLinksTx(tx: Tx, ctx: SessionContext, row: Row, c: M.Case) {
    if (c.state !== 'submitted' || !await assignRoleTasksTx(tx, c))
        return;
    const actor: M.Actor = { id: ctx.userId ?? 'system', name: 'Personnel Management', module: true, hr: true, master: true };
    const env: M.Environment = { ...clock(), id: randomUUID, nextNumber: () => '', leave: {}, taskLoads: {}, lastTaskAssignment: {}, pendingApprovals: {}, lifetimeApprovals: {}, users: [] };
    M.log(c, actor, env, 'task.account_link_updated');
    await storeTx(tx, ctx, row, c, false);
    await auditTx(tx, ctx, c, 'task_account_link_updated');
}
export async function onboardingMyAcknowledgements(ctx: SessionContext) {
    return withTenant(ctx, async (tx) => {
        const list = await tx.select().from(cases).orderBy(asc(cases.createdAt), asc(cases.id));
        return myAcknowledgementsFrom(ctx, list);
    });
}
function myAcknowledgementsFrom(ctx: SessionContext, list: readonly Row[]) {
        return list.filter(row => !!ctx.personId && row.data.personId === ctx.personId && row.data.state === 'submitted').map(row => {
            const c = row.data, r = M.currentReq(c), f = M.effectiveFacts(c);
            return { id: c.id, revision: row.revision, name: f.fullName, employeeId: f.employeeId, joinDate: f.joinDate, number: c.number, available: !!r?.handedAt, submittedAt: c.acknowledgement?.at ?? null };
        });
}
/** onboardingMyAcknowledgements in the one-statement Before payroll read (core/pre-salary/before-payroll-bundle.ts): the
 * owner's rows in its order, narrowed in SQL by the exact twin of its own filter (a JSON string person equal to the
 * caller's, a JSON string state 'submitted': jsonb equality with a JSON string is JavaScript's strict equality with that
 * string), then the owner's own projection. null without a person (the owner then answers empty). The Lifecycle gate
 * stays the caller's. */
export function onboardingMyAcknowledgementsBundleSql(ctx: SessionContext) {
    if (!ctx.personId) return null;
    return jsonRowsSql({ row: jsonRowSql(cases, 'lc_onboarding_case'), from: sql`${cases}`,
        where: sql`${cases.data}->'personId' = to_jsonb(${ctx.personId}::text) and ${cases.data}->'state' = '"submitted"'::jsonb`,
        order: sql`${cases.createdAt} asc, ${cases.id} asc` });
}
export function onboardingMyAcknowledgementsFromBundle(ctx: SessionContext, value: unknown) {
    if (!Array.isArray(value)) throw new Error('The bundled onboarding cases are unavailable.');
    return myAcknowledgementsFrom(ctx, value.map(row => decodeJsonRow(cases, row as Record<string, unknown>)));
}
export async function onboardingMyAcknowledgement(ctx: SessionContext, caseId?: string) {
    const views = await onboardingMyAcknowledgements(ctx);
    return caseId ? views.find(view => view.id === caseId) ?? null : views.length === 1 ? views[0]! : null;
}
/** Participant-scoped list includes all retained requisition generations. */
export async function onboardingRequisitions(ctx: SessionContext) {
    return withTenant(ctx, async (tx) => {
        const { config } = await configTx(tx, ctx), actor = await actorTx(tx, ctx, config);
        const list = await tx.select({ data: cases.data, id: cases.id, hr: sql<boolean> `app.is_admin_for(${cases.companyId})`, covered: sql<boolean>`${onboardingCompanyCases}` }).from(cases).orderBy(asc(cases.createdAt), asc(cases.id));
        return list.flatMap(row => row.data.requisitions.filter(r => canReadRequisition(config, r, { ...actor, module: actor.module && row.covered, records: actor.records && row.covered, hr: row.hr })).map(r => ({
            id: r.id, caseId: row.id, caseNumber: row.data.number, number: r.number, joiner: M.effectiveFacts(row.data).fullName,
            joinDate: M.effectiveFacts(row.data).joinDate, createdAt: r.createdAt,
            status: M.requisitionStatus(r), ready: M.requisitionItemCounts(r).ready,
            active: r.items.filter(M.activeItem).length, total:M.requisitionItemCounts(r).total, pending: r.items.filter(i => !i.removed && i.approval === 'pending').length,
            unreadNote: !!r.hrNote && r.noteAcks[actor.id] !== r.noteVersion && (r.items.some(i => M.inGroup(config, i.team, actor.id)) || config.exceptions.groups.some(g => M.inGroup(config, g, actor.id))),
            current: M.currentReq(row.data)?.id === r.id,
        })));
    });
}
async function onboardingUnreadNoticeCountTx(tx: Tx): Promise<number> {
    return Number(rows<{ count: string }>(await tx.execute(sql `select count(*)::text as count from lc_onboarding_notice where tenant_id=app.current_tenant_id() and user_id=app.current_user_id() and read_at is null and kind<>'digest'`))[0]?.count ?? 0);
}
export function onboardingUnreadNoticeCount(ctx: SessionContext): Promise<number> {
    return withTenant(ctx, onboardingUnreadNoticeCountTx);
}

/** Explicit V9 initialisation enables its initiating administrator, through the existing access owner. */
export async function onboardingEnableV9OffboardingTx(ctx:SessionContext,tx:Tx) {
    const {config,revision}=await configTx(tx,ctx),actor=await actorTx(tx,ctx,config);
    if(!actor.master)M.fail('Only the Master Admin can initialise offboarding.','forbidden');
    if(config.access.offboarding.includes(actor.id))return {revision};
    return saveConfig(ctx,revision,{...config,access:{...config.access,offboarding:[...config.access.offboarding,actor.id]}},{},false,undefined,tx);
}

/** Shared assignment groups remain owned by the existing onboarding configuration service. */
export async function onboardingSaveGroupsTx(ctx: SessionContext, tx: Tx, expected: number, groups: M.Group[]) {
    const { config, revision } = await configTx(tx, ctx);
    if (revision !== expected) M.fail('Assignment groups changed. Refresh before saving.', 'conflict');
    if (config.groups.some(g => !groups.some(next => next.id === g.id))) M.fail('Use the assignment group replacement flow before deleting a shared group.');
    return saveConfig(ctx, revision, { ...config, groups }, {}, false, undefined, tx);
}

/** V9 owns shared definitions; native onboarding owns task snapshots and their reconciliation. */
export async function onboardingV9DefinitionsChangedTx(ctx: SessionContext, tx: Tx, expected: number, definitions: V9ChecklistProjection['checklists'], sourceRevision: number) {
    await lockOnboardingTx(tx, ctx.tenantId);
    const { config, revision } = await configTx(tx, ctx), actor = await actorTx(tx, ctx, config);
    if (!actor.master || !actor.module) M.fail('Master Admin and Onboarding access are required to change shared checklists.', 'forbidden');
    if (revision !== expected) M.fail('Assignment groups or checklists changed. Refresh before saving.', 'conflict');
    const { now, today } = clock();
    const next = { ...config, checklists: onboardingV9Checklists({ revision: sourceRevision, owner: actor.id, at: now, checklists: definitions }), v9ChecklistRevision: sourceRevision };
    M.validateConfig(next);
    const list = await tx.select().from(cases).orderBy(asc(cases.id)).for('update');
    const env: M.Environment = { now, today, id: randomUUID, nextNumber: () => '', leave: {}, taskLoads: {}, lastTaskAssignment: {}, pendingApprovals: {}, lifetimeApprovals: {}, users: [] };
    for (const row of list) {
        const c = structuredClone(row.data);
        if (c.personnelStatus !== 'Draft' || !['pending','submitted'].includes(c.state)) continue;
        const removedOverride = c.checklistOverride && c.checklistOverride !== 'none' && !next.checklists.some(checklist => checklist.id === c.checklistOverride);
        if (removedOverride) { c.checklistOverride = null; M.log(c, actor, env, 'checklist.override_removed', 'Deleted checklist; returned to automatic matching.'); }
        if (c.state === 'pending') { if (removedOverride) { await storeTx(tx, ctx, row, c, false); await auditTx(tx, ctx, c, 'checklist_override_removed'); } continue; }
        if (!removedOverride && isDeepStrictEqual(M.matchChecklist(config, c).checklist, M.matchChecklist(next, c).checklist)) continue;
        c.reconcileNeeded = true;
        M.log(c, actor, env, 'configuration.changed', 'Shared V9 checklist changed; review the task reconciliation.');
        await storeTx(tx, ctx, row, c, false);
        await auditTx(tx, ctx, c, 'checklist_reconciliation_required');
    }
    // Advance the native revision without copying the V9 definitions into a second live store.
    const updated = await tx.update(configs).set({ revision: revision + 1, updatedAt: new Date() }).where(and(eq(configs.tenantId, ctx.tenantId), eq(configs.revision, revision))).returning({ revision: configs.revision });
    if (!updated.length) M.fail('Settings changed. Refresh before saving.', 'conflict');
    await tx.execute(sql`insert into lc_onboarding_config_history(tenant_id,revision,data,actor_user_id) values(${ctx.tenantId}::uuid,${revision + 1},${JSON.stringify(next)}::jsonb,${actor.id}::uuid)`);
    await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'onboarding-config', aggregateId: ctx.tenantId, eventType: 'onboarding.v9_checklists.updated', actor: actorOf(ctx), payload: { revision: revision + 1, sourceRevision } });
    return { revision: revision + 1 };
}

/** Private V9 document state follows the native case and its revision/history. */
export async function onboardingV9ReadTx(ctx: SessionContext, tx: Tx, id: string, lock = true) {
    let result: Awaited<ReturnType<typeof loadTx>>;
    if (ctx.userId) result = await loadTx(tx, ctx, id, lock, lock);
    else {
        const [permission] = await tx.execute<{ ok: boolean }>(sql`select current_user='ai_hr_owner' OR EXISTS(select 1 from pg_roles where rolname=current_user and rolsuper) as ok`);
        if (!permission?.ok) M.fail('The storage owner is required for scheduled onboarding documents.', 'forbidden');
        const query = tx.select().from(cases).where(and(eq(cases.id, id), eq(cases.tenantId, ctx.tenantId)));
        const [row] = lock ? await query.for('update') : await query;
        if (!row) M.fail('Onboarding case not found.', 'not_found');
        const { config } = await configTx(tx, ctx), c = structuredClone(row.data);
        const [privateRow] = await tx.select().from(secrets).where(eq(secrets.caseId, id));
        if (privateRow) { Object.assign(c.source, privateRow.data.source); Object.assign(c.local, privateRow.data.local); c.caseValues = privateRow.data.caseValues; c.caseContactEmail = privateRow.data.caseContactEmail; }
        result = { row, config, c, actor: { id: 'system', name: 'System', module: true, hr: true, master: true }, personnelLabels: {} };
    }
    if (!(result.actor.module||result.actor.caseActions) || !result.actor.hr) M.fail('Onboarding and company HR access are required.', 'forbidden');
    const [privateRow] = await tx.execute<{ state: NativeDocumentState | null; subject: { employmentId: string | null; personId: string | null } | null }>(sql`select data->'lifecycleV9' as state,data->'lifecycleV9Subject' as subject from lc_onboarding_private where case_id=${id}::uuid and tenant_id=${ctx.tenantId}::uuid`);
    if (privateRow?.subject?.employmentId && (privateRow.subject.employmentId !== result.c.employmentId || privateRow.subject.personId !== result.c.personId)) M.fail('The private document subject no longer matches this case. Review its Personnel link.', 'conflict');
    const subjects = result.c.personId ? await tx.execute<{ id: string }>(sql`select id from app_user where person_id=${result.c.personId}::uuid and tenant_id=${ctx.tenantId}::uuid and archived_at is null and not app.login_blocked(id) order by id limit 2`) : [];
    const supervisor = M.effectiveFacts(result.c).supervisor;
    const roles = await tx.execute<{ kind: string; user_id: string }>(sql`select * from app.onboarding_task_actors(${result.c.personId}::uuid,${/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(supervisor) ? supervisor : null}::uuid)`);
    return { ...result, documentState: privateRow?.state ?? null, employeeUserId: subjects.length === 1 ? subjects[0].id : null, supervisorUserId: roles.find(role => role.kind === 'manager')?.user_id ?? null };
}
/** Read just the email-eligible profile fields of an already-authorised case's linked draft. */
export async function onboardingV9DraftEmailFieldsTx(
    ctx: SessionContext,
    tx: Tx,
    native: Awaited<ReturnType<typeof onboardingV9ReadTx>>,
): Promise<Record<string, string>> {
    if (native.c.employmentId || !native.row.sourceDraftId) return {};
    const [draft] = await tx.select({ data: employeeDraft.data }).from(employeeDraft).where(and(
        eq(employeeDraft.id, native.row.sourceDraftId),
        eq(employeeDraft.tenantId, ctx.tenantId),
        eq(employeeDraft.companyId, native.row.companyId),
    ));
    const p = (draft?.data as EmployeeDraftData | undefined)?.profile;
    if (!p) return {};
    const title = (value?: string) => value ? value[0].toUpperCase() + value.slice(1) : '';
    return {
        email: p.primaryEmail ?? '',
        nationality: p.nationality ?? '',
        gender: title(p.gender),
        marital: title(p.maritalStatus),
        mobile: p.phone ?? '',
        homePhone: p.homePhone ?? '',
        personalEmail: p.personalEmail ?? '',
        address: [
            p.permanentAddressLine1, p.permanentAddressLine2, p.permanentAddressLine3,
            p.permanentPostcode, p.permanentCity, p.permanentState, p.permanentCountry,
        ].filter(Boolean).join(', '),
    };
}
export async function onboardingV9StoreTx(ctx: SessionContext, tx: Tx, id: string, expected: number, state: NativeDocumentState, completed: string[], action: string) {
    const { row, c, actor } = await onboardingV9ReadTx(ctx, tx, id);
    if(ctx.userId&&!actor.module&&!actor.caseActions)M.fail('Case actions are required.','forbidden');
    if (row.revision !== expected) M.fail('This case changed. Refresh before trying again.', 'conflict');
    const { now, today } = clock();
    for (const task of c.tasks) if (completed.includes(task.id) && task.documentTemplate && task.status !== 'done') {
        const document = state.documents.find(d => d.templateId === task.documentTemplate && !['superseded', 'withdrawn'].includes(d.status));
        const satisfied = document && (task.documentAction === 'sent' ? !!document.sentAt : documentFinal(document));
        if (!satisfied) M.fail('Complete the linked document before finishing this task.');
        task.status = 'done'; task.completedAt = now; task.completedBy = actor.id;
    }
    const env: M.Environment = { now, today, id: randomUUID, nextNumber: () => '', leave: {}, taskLoads: {}, lastTaskAssignment: {}, pendingApprovals: {}, lifetimeApprovals: {}, users: [] };
    M.log(c, actor, env, 'document.' + action, action === 'workflow' ? 'Workflow progress recorded.' : action === 'generate' ? 'Document generated.' : 'Document activity recorded.');
    await storeTx(tx, ctx, row, c, true);
    await tx.execute(sql`update lc_onboarding_private set data=data||jsonb_build_object('lifecycleV9',${JSON.stringify(state)}::jsonb,'lifecycleV9Subject',${JSON.stringify({ personId: c.personId, employmentId: c.employmentId })}::jsonb) where case_id=${id}::uuid and tenant_id=${ctx.tenantId}::uuid`);
    await auditTx(tx, ctx, c, 'document.' + action);
}


/** Shared fulfilling team identity; consumers must not identify the team by its display name. */
export async function onboardingFulfilmentGroupTx(ctx: SessionContext, tx: Tx): Promise<string> {
    return (await configTx(tx, ctx)).config.techGroup;
}
/** d1e26f81 — claim, handedAt and card are read-only provenance for offboarding's "Provided by" and card pair. */
export type OnboardingHolding = { caseId: string; requestId: string; requestNumber: string; itemId: string; catalogueId: string; name: string; kind: 'system' | 'device'; group: string; claim: string | null; handedAt: string | null; card: boolean };
async function holdingAuthorityTx(ctx: SessionContext, tx: Tx, companyId: string, storageOwnerRead = false) {
    if (storageOwnerRead && !ctx.userId) {
        // d1e26f81 — the release back-fill reads provenance as the storage owner, as readSettlementTx allows.
        // Reads only: recording a recovery always needs a signed-in Company HR user or the assigned team member.
        const [owner] = await tx.execute<{ ok: boolean }>(sql`select current_user='ai_hr_owner' OR EXISTS(select 1 from pg_roles where rolname=current_user and rolsuper) as ok`);
        if (owner?.ok) return;
    }
    const [permission] = await tx.execute<{ ok: boolean }>(sql`select app.current_user_id() is not null and not app.login_blocked(app.current_user_id()) and app.is_admin_for(${companyId}::uuid) as ok`);
    if (!permission?.ok || !ctx.userId) M.fail('Company HR access is required to review issued onboarding items.', 'forbidden');
}
/** Catalogue identity/presentation stays with the Native owner; exits select existing IDs. */
export async function onboardingReturnCatalogueTx(ctx:SessionContext,tx:Tx,companyId:string):Promise<{id:string;name:string;kind:'system'|'device';group:string;active:boolean;card:boolean;companies:string[]}[]> {
    await holdingAuthorityTx(ctx,tx,companyId,true);
    return (await configTx(tx,ctx)).config.catalogue.map(item=>({id:item.id,name:item.name,kind:item.type,group:item.team,active:item.active,card:item.card,companies:[...(item.rules.company??[])]}));
}
/** Issuance stays on the original handed requisition; names are never used to link a person or item. */
export async function onboardingHoldingsTx(ctx: SessionContext, tx: Tx, employmentId: string, companyId: string): Promise<OnboardingHolding[]> {
    await holdingAuthorityTx(ctx, tx, companyId, true);
    const source = await tx.select().from(cases).where(and(eq(cases.tenantId, ctx.tenantId), eq(cases.companyId, companyId), eq(cases.employmentId, employmentId))).orderBy(asc(cases.id));
    return source.flatMap(row => row.data.requisitions.flatMap(request => request.items.filter(item => !item.recovery && (item.state === 'handed' && !!request.handedAt || item.revokeNeeded)).map(item => ({ caseId: row.id, requestId: request.id, requestNumber: request.number, itemId: item.id, catalogueId:item.catalogueId, name: item.name, kind: item.type, group: item.team, claim: item.claim ?? null, handedAt: request.handedAt ?? null, card: !!item.card }))));
}
/** Records a confirmed recovery on the issuing owner, in the same transaction as offboarding. */
export async function onboardingRecoverHoldingTx(ctx: SessionContext, tx: Tx, employmentId: string, companyId: string, source: Pick<OnboardingHolding, 'caseId' | 'requestId' | 'itemId'>, offboardingCaseId: string, reason: string, assigned?:{revision:number;itemId:string}) {
    let permitted=false, assignedGroup:string|null=null;
    if(assigned){
      const [bound]=await tx.execute<{scope:{companyId:string;employmentId:string;item:{group:string|null;nativeSource?:{caseId:string;requestId:string;itemId:string}}}}>(sql`select app.lc_v9_assigned_item(${offboardingCaseId}::uuid,${assigned.revision},${assigned.itemId}) as scope`);
      const match=bound.scope.item.nativeSource;permitted=bound.scope.companyId===companyId&&bound.scope.employmentId===employmentId&&!!match&&match.caseId===source.caseId&&match.requestId===source.requestId&&match.itemId===source.itemId;
      assignedGroup=bound.scope.item.group;
    }else{
      await holdingAuthorityTx(ctx, tx, companyId);
      const [exit] = await tx.execute<{ ok: boolean }>(sql`select exists(select 1 from lc_v9_case c cross join lateral jsonb_array_elements(c.data->'items') i where c.id=${offboardingCaseId}::uuid and c.tenant_id=${ctx.tenantId}::uuid and c.company_id=${companyId}::uuid and c.employment_id=${employmentId}::uuid and c.module='off' and c.data->>'state'='submitted' and i->'nativeSource'->>'caseId'=${source.caseId} and i->'nativeSource'->>'requestId'=${source.requestId} and i->'nativeSource'->>'itemId'=${source.itemId}) as ok`);
      permitted=!!exit?.ok;
    }
    if(!permitted)M.fail('The open offboarding case does not contain this issued item.','conflict');
    await lockOnboardingTx(tx, ctx.tenantId);
    const [row] = await tx.select().from(cases).where(and(eq(cases.id, source.caseId), eq(cases.tenantId, ctx.tenantId), eq(cases.companyId, companyId), eq(cases.employmentId, employmentId))).for('update');
    if (!row) M.fail('The issuing onboarding record is no longer linked to this employment.', 'conflict');
    const c = structuredClone(row.data), request = c.requisitions.find(request => request.id === source.requestId), item = request?.items.find(item => item.id === source.itemId);
    if (!request || !item || !(item.state === 'handed' && request.handedAt || item.revokeNeeded)) M.fail('The original item is no longer recorded as issued. Review the holding before closing it.', 'conflict');
    if (item.recovery) {
        if (item.recovery.offboardingCaseId === offboardingCaseId) return;
        M.fail('Another case has already recorded this item recovery.', 'conflict');
    }
    const { config } = await configTx(tx, ctx), actor = await actorTx(tx, ctx, config, companyId), now = new Date().toISOString();
    // d1e26f81 — return rows take their team from settings (and a card's collect row is Facility's), so the
    // assigned member must belong to the return row's own team; lc_v9_assigned_item already bound the assignee.
    if(assigned&&(!assignedGroup||!M.inGroup(config,assignedGroup,actor.id)))M.fail('The return team changed. Review the recovery assignment.','conflict');
    item.recovery = { offboardingCaseId, outcome: item.type === 'system' ? 'revoked' : 'returned', at: now, by: actor.id, reason: reason.trim() };
    item.revokeNeeded = false;
    M.log(c, actor, { now, id: randomUUID } as M.Environment, 'holding.' + item.recovery.outcome, `${item.name} · confirmed by ${assigned?'the assigned providing team':'HR'} on offboarding case ${offboardingCaseId}${reason.trim() ? ' · ' + reason.trim() : ''}`);
    await storeTx(tx, ctx, row, c, false);
    await auditTx(tx, ctx, c, 'holding_' + item.recovery.outcome);
}
