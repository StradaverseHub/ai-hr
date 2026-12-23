import {sql} from 'drizzle-orm';
import type {SessionContext, Tx} from '../db/client';
import {TAX_BASIS_CORRECTION_HISTORY_LIMIT, taxBasisNoticeBatchIds, type TaxBasisCorrectionHistory, type TaxBasisCorrectionHistoryEntry, type TaxBasisNoticeReference} from '../lib/payroll-tax-basis-notices';
import {assertModuleGate} from './module-gate';
import {withPayrollHistoryTenant} from './payroll-history-lock';
import {resolvePayrollPermission} from '../packs/payroll/service';
const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

async function referencesTx(tx: Tx, ctx: SessionContext, references: unknown): Promise<TaxBasisNoticeReference[]> {
  const ids = taxBasisNoticeBatchIds(references);
  if (!ids.length) return [];
  const rows = await tx.execute<{id: string; companyId: string}>(sql`select id,company_id as "companyId" from payroll_tax_basis_batch
    where tenant_id=${ctx.tenantId}::uuid and id=any(array[${sql.join(ids.map(id => sql`${id}::uuid`),sql`, `)}]::uuid[])`);
  const access = new Map<string, boolean>();
  for (const row of rows) if (!access.has(row.companyId)) access.set(row.companyId, await resolvePayrollPermission(tx, ctx, 'payroll.tax-basis.view', row.companyId));
  const permitted = new Set(rows.filter(row => access.get(row.companyId)).map(row => row.id));
  return ids.map(batchId => ({batchId, reference: 'TAX-'+batchId.toUpperCase(), canOpen: permitted.has(batchId)}));
}

/** References already returned by an authorized calculation/report; log access is checked separately. */
export async function taxBasisNoticeReferences(ctx: SessionContext, references: unknown): Promise<TaxBasisNoticeReference[]> {
  assertModuleGate(ctx, 'payroll');
  if (!taxBasisNoticeBatchIds(references).length) return [];
  return withPayrollHistoryTenant(ctx, tx => referencesTx(tx, ctx, references));
}

/** Read only audit existence beside original working. Never overlays or recalculates its figures.
 * A stale correction must remain discoverable here while corrected-basis consumers refuse it. */
export async function taxBasisNoticesForPayslip(ctx: SessionContext, input: {companyIds: string[]; payslipId: string}) {
  assertModuleGate(ctx, 'payroll');
  const empty = {original: [] as TaxBasisNoticeReference[], applied: [] as TaxBasisNoticeReference[]};
  if (!input.companyIds.length || !uuid.test(input.payslipId) || input.companyIds.some(id => !uuid.test(id))) return empty;
  return withPayrollHistoryTenant(ctx, async tx => {
    const [source] = await tx.execute<{companyId: string; employmentId: string; period: string; statutory: unknown}>(sql`
      select b.company_id as "companyId",p.employment_id as "employmentId",b.pay_period as period,p.statutory
      from payslip p join payroll_batch b on b.id=p.batch_id
      where p.id=${input.payslipId}::uuid and p.tenant_id=${ctx.tenantId}::uuid and b.tenant_id=${ctx.tenantId}::uuid
      and b.company_id=any(array[${sql.join(input.companyIds.map(id => sql`${id}::uuid`),sql`, `)}]::uuid[])`);
    if (!source) return empty;
    const original = await tx.execute<{batchId: string}>(sql`select batch_id as "batchId" from payroll_tax_basis_revision
      where tenant_id=${ctx.tenantId}::uuid and company_id=${source.companyId}::uuid
      and employment_id=${source.employmentId}::uuid and period=${source.period} order by created_at,id`);
    const statutory = source.statutory && typeof source.statutory === 'object' ? source.statutory as Record<string, unknown> : {};
    return {original: await referencesTx(tx, ctx, original), applied: await referencesTx(tx, ctx, statutory.taxBasisCorrections)};
  });
}

/** Board 84c6bd0d — the "View income tax correction history" panel on the PCB detail page.
 *
 * AUTHORIZE FIRST, ONE COMPANY, ONE SET-BASED READ. The payslip is resolved inside the caller's authorised
 * companyIds (fails closed on an empty, malformed or foreign scope exactly like the notices above), then
 * `payroll.tax-basis.view` is checked ONCE for that payslip's company before any correction figure is read.
 * The history itself is one bounded statement: the corrections recorded for this employee and pay period
 * (matched by company + employment + period, as the notices are, so a correction made before a reprocess
 * still shows) and the reprocess links that carried them forward, newest last, capped at `limit` (max 200)
 * with one extra row to say the list was cut. No per-row query, no loop over companies, no recalculation:
 * previous and new values are the reviewed preview's recorded month figures. Read-only, under the shared
 * history barrier like every payroll history read. */
export async function taxBasisCorrectionHistoryForPayslip(ctx: SessionContext, input: {companyIds: string[]; payslipId: string; limit?: number}): Promise<TaxBasisCorrectionHistory> {
  assertModuleGate(ctx, 'payroll');
  const none: TaxBasisCorrectionHistory = {permitted: false, entries: [], truncated: false};
  if (!input.companyIds.length || !uuid.test(input.payslipId) || input.companyIds.some(id => !uuid.test(id))) return none;
  const limit = Math.min(200, Math.max(1, Math.trunc(Number.isFinite(input.limit) ? Number(input.limit) : TAX_BASIS_CORRECTION_HISTORY_LIMIT)));
  return withPayrollHistoryTenant(ctx, async tx => {
    const [source] = await tx.execute<{companyId: string; employmentId: string; period: string}>(sql`
      select b.company_id as "companyId",p.employment_id as "employmentId",b.pay_period as period
      from payslip p join payroll_batch b on b.id=p.batch_id
      where p.id=${input.payslipId}::uuid and p.tenant_id=${ctx.tenantId}::uuid and b.tenant_id=${ctx.tenantId}::uuid
      and b.company_id=any(array[${sql.join(input.companyIds.map(id => sql`${id}::uuid`),sql`, `)}]::uuid[])`);
    if (!source) return none;
    if (!await resolvePayrollPermission(tx, ctx, 'payroll.tax-basis.view', source.companyId)) return none;
    const rows = await tx.execute<Omit<TaxBasisCorrectionHistoryEntry, 'reference'>>(sql`
      with rev as (
        select r.id,r.batch_id,r.payslip_id,r.employment_id,r.created_at,cardinality(r.supersedes)>0 as replaces_earlier,
          cb.created_by,pv.preview
        from payroll_tax_basis_revision r
        join payroll_tax_basis_batch cb on cb.id=r.batch_id and cb.tenant_id=r.tenant_id
        join payroll_tax_basis_preview pv on pv.id=cb.preview_id and pv.tenant_id=r.tenant_id
        where r.tenant_id=${ctx.tenantId}::uuid and r.company_id=${source.companyId}::uuid
          and r.employment_id=${source.employmentId}::uuid and r.period=${source.period}
      ), history as (
        select 'correction'::text as kind,rev.id,rev.batch_id,rev.created_at,rev.created_by as actor,rev.preview,
          rev.replaces_earlier,null::boolean as recalculated,mon.m as month,null::int as version_before,null::int as version_after
        from rev left join lateral (
          select m from jsonb_array_elements(case when jsonb_typeof(rev.preview->'employees')='array' then rev.preview->'employees' else '[]'::jsonb end) e
          cross join lateral jsonb_array_elements(case when jsonb_typeof(e->'months')='array' then e->'months' else '[]'::jsonb end) m
          where e->>'id'=rev.employment_id::text and m->>'payslipId'=rev.payslip_id::text limit 1
        ) mon on true
        union all
        select 'reprocess'::text,x.id,rev.batch_id,x.created_at,x.created_by,rev.preview,false,x.recalculated,null::jsonb,
          case when jsonb_typeof(x.before_source->'source'->'version')='number' then (x.before_source->'source'->>'version')::int end,
          case when jsonb_typeof(x.after_source->'source'->'version')='number' then (x.after_source->'source'->>'version')::int end
        from payroll_tax_basis_replacement x join rev on rev.id=x.correction_id
        where x.tenant_id=${ctx.tenantId}::uuid and x.company_id=${source.companyId}::uuid
      )
      select h.id,h.kind,h.batch_id as "batchId",to_char(h.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') as "createdAt",
        coalesce(actor.full_name,h.actor::text) as "actorName",
        case when jsonb_typeof(h.preview->'year')='number' then (h.preview->>'year')::int end as year,
        case when jsonb_typeof(h.preview->'upToMonth')='number' then (h.preview->>'upToMonth')::int end as "upToMonth",
        h.replaces_earlier as "replacesEarlier",h.recalculated,
        case when jsonb_typeof(h.month->'beforeTaxable')='number' then h.month->'beforeTaxable' end as "beforeTaxable",
        case when jsonb_typeof(h.month->'taxable')='number' then h.month->'taxable' end as taxable,
        case when jsonb_typeof(h.month->'beforeExempt')='number' then h.month->'beforeExempt' end as "beforeExempt",
        case when jsonb_typeof(h.month->'exempt')='number' then h.month->'exempt' end as exempt,
        h.version_before as "versionBefore",h.version_after as "versionAfter"
      -- 0bf0b3f9 D3 option A: actors named through app.actor_display_names, once for the statement.
      from history h left join app.actor_display_names((select array_agg(distinct h2.actor) from history h2)) actor on actor.id=h.actor
      order by h.created_at,h.kind,h.id limit ${limit + 1}`);
    const entries = rows.slice(0, limit).map(row => ({...row, reference: 'TAX-' + row.batchId.toUpperCase()}));
    return {permitted: true, entries, truncated: rows.length > limit};
  });
}
