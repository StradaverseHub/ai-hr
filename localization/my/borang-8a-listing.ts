/**
 * Board b8b9972e — THE DETAIL LISTINGS OF BORANG 8A AND THE EIS (SIP) SCHEDULE: every person on the form, a page at a
 * time, searched across the whole selection.
 *
 * Reached from `app/` only through core/reporting's `reportListing` (ADR-0080 D1), like the forms' own reads.
 *
 * ── ONE DERIVATION, PAGED IN SQL (FUTURE-BUILD-CONTRACT rule 3, docs/SCALE-AND-RELEASE-RULES.md rule 2) ─────────
 * Nothing here reads the whole selection and slices it. Per request:
 *   1. the month's runs (one statement);
 *   2–4. the page's employment ids (./perkeso-keyset.ts: the anchor, the keyset page on (name, employment id), a
 *      bounded count of the searched list), from ONE set-based subquery: the selected runs' payslips grouped by
 *      employment, searched on name, IC or passport number;
 *   5. the FORM'S OWN READ for just those employments (`borang8AReportIn`, ./borang-8a.ts) — the same statements,
 *      accumulation, identity rule, B / H / M status and readiness reasons as the form, so a listing row cannot
 *      disagree with its line on the form;
 *   6. ONE aggregate for the totals over the whole selection — the head count and the contribution legs — exact,
 *      never capped. Summing every selected payslip's legs is summing the form's rows: the form's rows are those
 *      employments, and each row's figure is the sum of its selected payslips.
 *
 * WHO IS ON EACH FORM, stated once in SQL and once in the form's own code, and the two agree:
 *   • Borang 8A: every employment with a payslip on a selected run (`borang8AReport` makes a row for each);
 *   • the SIP schedule: those whose EIS legs on the selected runs are not zero to the sen (`sipRowsFrom` omits the
 *     others and names them in a note). The people left off it are counted in `totals.notOnForm`.
 */
import { sql, type SQL } from 'drizzle-orm';
import type { SessionContext } from '../../db/client';
import { withPayrollHistoryTenant as withTenant } from '../../core/payroll-history-lock';
import { informationReportRelation } from '../../core/information-correction-history';
import { uuidArrayParam } from '../../db/sql-arrays';
import { runSelectionSet } from '@/lib/payroll-run-selection';
import { contributionPeriodFor } from '@/lib/borang-8a';
import { sipContributionMonth, sipRowsFrom } from '@/lib/sip-contribution';
import { borang8AReportIn } from './borang-8a';
import { keysetIdsPage, likeTerm } from './perkeso-keyset';
import type { ReportListing, ReportListingParams, ReportListingRow } from './reports';

type Form = '8a' | 'sip';

const empty = (extra: Partial<ReportListing> = {}): ReportListing => ({
  hasBatch: true,
  rows: [],
  totals: { employees: 0, employer: 0, employee: 0, total: 0, notOnForm: 0 },
  total: { count: 0, capped: false },
  hasPrev: false,
  hasNext: false,
  anchorFound: true,
  ...extra,
});

const round2 = (n: number) => Math.round(n * 100) / 100;

export function borang8AListing(ctx: SessionContext, params: ReportListingParams): Promise<ReportListing> {
  return perkesoScheduleListing(ctx, params, '8a');
}

export function sipContributionListing(ctx: SessionContext, params: ReportListingParams): Promise<ReportListing> {
  return perkesoScheduleListing(ctx, params, 'sip');
}

function perkesoScheduleListing(ctx: SessionContext, params: ReportListingParams, form: Form): Promise<ReportListing> {
  const periodKey = contributionPeriodFor(params.periodKey);
  const search = (params.search ?? '').trim().slice(0, 100);
  return withTenant(
    ctx,
    async (tx): Promise<ReportListing> => {
      // 1 — the month's runs.
      const batches = Array.from(
        await tx.execute<{ id: string; runSeq: number }>(sql`
          select id, run_seq as "runSeq" from payroll_batch
          where company_id = ${params.companyId}::uuid and pay_period = ${periodKey}`),
      );
      if (batches.length === 0) return empty({ hasBatch: false });
      const selection = runSelectionSet(params.runSeqs);
      const selected = selection ? batches.filter((b) => selection.has(Number(b.runSeq))) : batches;
      if (selected.length === 0) return empty({ selectionEmpty: true });

      // A JSON number (or a numeric string) as numeric, anything else as 0 — `Number(v ?? 0)` without the throw.
      const num = (key: string) => sql.raw(`(case jsonb_typeof(payslip.statutory -> '${key}') when 'number' then (payslip.statutory ->> '${key}')::numeric
        when 'string' then case when btrim(payslip.statutory ->> '${key}') ~ '^[+-]?([0-9]+[.]?[0-9]*|[.][0-9]+)$' then btrim(payslip.statutory ->> '${key}')::numeric else 0 end else 0 end)`);
      const rel = (k: 'payslip' | 'employment' | 'person' | 'employee_statutory_my') =>
        informationReportRelation(k, params.companyId, periodKey);
      const legs = form === '8a' ? (['socsoEmployer', 'socsoEmployee'] as const) : (['eisEmployer', 'eisEmployee'] as const);
      // One row per employment the selected runs paid, with its legs over those runs.
      const grouped: SQL = sql`(
        select employment.id as employment_id, person.full_name as name,
          coalesce(employee_statutory_my.ic_number, '') as ic_number,
          coalesce(employee_statutory_my.passport_number, '') as passport_number,
          coalesce(employment.employee_code, '') as staff_no,
          sum(round(${num(legs[0])}, 2)) as er, sum(round(${num(legs[1])}, 2)) as ee
        from ${rel('payslip')}
        join ${rel('employment')} on employment.id = payslip.employment_id
        join ${rel('person')} on person.id = employment.person_id
        left join ${rel('employee_statutory_my')} on employee_statutory_my.person_id = employment.person_id
        where payslip.batch_id = any(${uuidArrayParam(selected.map((b) => b.id))})
        group by employment.id, person.full_name, employee_statutory_my.ic_number, employee_statutory_my.passport_number,
          employment.employee_code
      ) g`;
      const onForm = form === '8a' ? sql`true` : sql`round((g.er + g.ee) * 100) <> 0`;
      const searchSql = search
        ? sql`(g.name ilike ${likeTerm(search)} or g.ic_number ilike ${likeTerm(search)} or g.passport_number ilike ${likeTerm(search)} or g.staff_no ilike ${likeTerm(search)})`
        : sql`true`;

      // 2–4 — the page's ids.
      const page = await keysetIdsPage(tx, { source: grouped, where: sql`${onForm} and ${searchSql}`, page: params.page });

      // 5 — the form's own read, for these employments only.
      const read = page.ids.length
        ? await borang8AReportIn(tx, { companyId: params.companyId, periodKey: params.periodKey, runSeqs: params.runSeqs }, { employmentIds: page.ids })
        : null;
      const header = read?.meta.formHeader ?? {};
      const byId = new Map((read?.rows ?? []).map((r) => [String(r.employmentId), r]));
      const sipById =
        form === 'sip' && read
          ? new Map(
              sipRowsFrom(read.rows, { employerCode: header.employerCode ?? '', contributionMonth: sipContributionMonth(periodKey) }).rows.map(
                (r) => [r.employmentId, r],
              ),
            )
          : null;
      const missingById = new Map((read?.readiness ?? []).map((r) => [r.employmentId, r.missing]));
      const staff = new Map<string, string>();
      if (page.ids.length) {
        for (const r of Array.from(
          await tx.execute<{ id: string; code: string | null }>(
            sql`select id, employee_code as code from employment where id = any(${uuidArrayParam(page.ids)})`,
          ),
        )) {
          staff.set(r.id, r.code ?? '');
        }
      }
      const rows: ReportListingRow[] = [];
      for (const id of page.ids) {
        const r = byId.get(id);
        if (!r) continue;
        // The SIP schedule's readiness is the 8A read's, minus what only matters to a line the person is not on
        // (sipContributionReport's own rule); everyone here IS on the schedule, so it is the 8A read's as it stands.
        const missing = missingById.get(id) ?? [];
        const values =
          form === 'sip'
            ? { ...(sipById?.get(id) ?? {}), employmentId: id, missing: missing.join(', ') }
            : { ...r, missing: missing.join(', ') };
        rows.push({
          employmentId: id,
          staffNo: staff.get(id) ?? '',
          name: String(r.name ?? ''),
          level: missing.length > 0 ? 'error' : 'ready',
          issues: [],
          values,
        });
      }

      // 6 — the totals over the whole selection, exact.
      const [t] = Array.from(
        await tx.execute<{ employees: number; er: string | null; ee: string | null; off: number }>(sql`
          select count(*) filter (where ${onForm})::int as employees,
            coalesce(sum(g.er) filter (where ${onForm}), 0)::text as er,
            coalesce(sum(g.ee) filter (where ${onForm}), 0)::text as ee,
            count(*) filter (where not (${onForm}))::int as off
          from ${grouped}`),
      );
      const er = round2(Number(t?.er ?? 0));
      const ee = round2(Number(t?.ee ?? 0));
      return {
        hasBatch: true,
        rows,
        totals: { employees: Number(t?.employees ?? 0), employer: er, employee: ee, total: round2(er + ee), notOnForm: Number(t?.off ?? 0) },
        total: page.total,
        hasPrev: page.hasPrev,
        hasNext: page.hasNext,
        anchorFound: page.anchorFound,
        cursorIds: page.ids,
      };
    },
    { readOnlySnapshot: true },
  );
}
