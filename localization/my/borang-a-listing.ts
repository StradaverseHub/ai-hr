/**
 * Board 6bffcfc9 — THE BORANG A / BBCD DETAIL LISTING: every employee of the selected Borang A, a page at a time.
 *
 * Reached from `app/` only through core/reporting's `reportListing` (ADR-0080 D1), like the form's own read.
 *
 * ── ONE DERIVATION, PAGED IN SQL (ADR 0181 rule 3, docs/SCALE-AND-RELEASE-RULES.md rule 2) ─────────────────────
 * Nothing here reads the whole selection and slices it. Per request:
 *   1. the month's runs (one statement, the form's own);
 *   2. the anchor's sort key, when the address carries a cursor (one keyed statement);
 *   3. ONE set-based statement picks the page's employments: the month's payslips grouped by employment, kept to the
 *      payroll cycles chosen, with the form's own population rule (employer OR employee share non-zero to the sen ⇒
 *      on the form; both zero ⇒ "Not on this form") in a HAVING-equivalent filter, the optional search (Employee ID,
 *      name, EPF member number), the quick filter, and the keyset on (name, employment id);
 *   4. the EXISTING fold (`foldBorangASlips`, localization/my/borang-a.ts) for just those employments — the
 *      form's own slip query and accumulation. Every figure on a row is per employment (the month's wage included),
 *      so a page's rows are exactly the form's rows for those people;
 *   5. a bounded count of the filtered list (capped at "1,000+", exact on request);
 *   6. ONE aggregate for the statutory totals — the count of people on the form and the employer and employee
 *      shares over the whole selection. Never capped (contract rule 3). It equals the form's totals: a person left
 *      off carries no EPF, so summing every slip of the selection is summing the form's rows.
 *
 * ── THE QUICK FILTERS, AND WHICH PART SQL DECIDES ───────────────────────────────────────────────────────────────
 * A row's status is the form's own: `borangAGapsOf` (must fix) and the upload file's list (`borangAFileReadiness`,
 * check), worked out on the fold, so the listing and the preview's panel cannot disagree. Statement 3 narrows the
 * list with SQL forms of the checks it can state exactly — no member number, no identity number (the
 * `statutoryIdentityFor` rule), a run of the selection with no EPF wage basis, a member or identity number the file
 * cannot carry — and with a SUPERSET for the one it cannot: "the month's runs disagree about the EPF wage" is
 * candidate whenever the month's stamped EPF bases differ at all. The fold then keeps only the rows whose status
 * really is the one asked for. So a page under Must fix / Ready in a month with more than one payroll run can be
 * shorter than the page size; paging continues from the last candidate, so no row is skipped and none repeats.
 */
import { sql, type SQL } from 'drizzle-orm';
import { type SessionContext } from '../../db/client';
import { withPayrollHistoryTenant as withTenant } from '../../core/payroll-history-lock';
import { informationReportRelation } from '../../core/information-correction-history';
import { uuidArrayParam } from '../../db/sql-arrays';
import { runSelectionSet } from '@/lib/payroll-run-selection';
import { cappedTotal, keysetReadLimit, keysetSlice, listCountCap } from '@/lib/pagination';
import { borangAFileReadiness, BORANG_A_FILE_FIELDS } from '@/lib/kwsp-borang-a-file';
import { kwspLineIssues, kwspLineLevel, type KwspListingFilter } from '@/lib/kwsp-validation';
import { borangAGapsOf, foldBorangASlips, type BorangAAcc } from './borang-a';
import { WAGE_BASE_TOLERANCE } from './statutory-month-wage';
import type { ReportListing, ReportListingParams, ReportListingRow } from './reports';

const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;
/** monthWagesFrom's own tolerance, so the SQL superset can never be narrower than the fold's rule. */
const TOLERANCE = WAGE_BASE_TOLERANCE;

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

/** `%term%` for ILIKE, with the pattern characters escaped so a search for "50%" means fifty percent. */
const likeTerm = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export async function borangAListing(ctx: SessionContext, params: ReportListingParams): Promise<ReportListing> {
  if (!PERIOD.test(params.periodKey)) throw new Error(`Borang A listing: the period must be YYYY-MM, got ${params.periodKey}`);
  const status: KwspListingFilter = params.status ?? 'all';
  const search = (params.search ?? '').trim().slice(0, 100);
  const page = params.page;

  return withTenant(
    ctx,
    async (tx): Promise<ReportListing> => {
      // 1 — the month's runs: the form's own statement (localization/my/borang-a.ts).
      const batches = Array.from(
        await tx.execute<{ id: string; runSeq: number }>(sql`
          select id, run_seq as "runSeq" from payroll_batch
          where company_id = ${params.companyId}::uuid and pay_period = ${params.periodKey}`),
      );
      if (batches.length === 0) return empty({ hasBatch: false });
      const selection = runSelectionSet(params.runSeqs);
      const selected = selection ? batches.filter((b) => selection.has(Number(b.runSeq))) : batches;
      if (selected.length === 0) return empty({ selectionEmpty: true });
      const allIds = batches.map((b) => b.id);
      const picked = sql`payslip.batch_id = any(${uuidArrayParam(selected.map((b) => b.id))})`;

      const rel = (k: 'payslip' | 'employment' | 'person' | 'employee_statutory_my') =>
        informationReportRelation(k, params.companyId, params.periodKey);
      // JavaScript's `trim()` and "blank after trim", in SQL (btrim only strips spaces; a tab is whitespace too).
      const trimmed = (col: SQL) => sql`regexp_replace(coalesce(${col}, ''), '^\\s+|\\s+$', '', 'g')`;
      const blank = (col: SQL) => sql`coalesce(${col}, '') ~ '^\\s*$'`;
      // Never null: a slip with no `bases` key at all is "not stamped" (false), so `not stamped` is true for it.
      const stamped = sql`coalesce(jsonb_typeof(payslip.statutory -> 'bases') = 'object', false)`;
      // A JSON number (or a numeric string) as numeric, anything else as null — `Number(v ?? 0)` without the throw.
      const num = (j: SQL) => sql`(case jsonb_typeof(${j}) when 'number' then (${j} #>> '{}')::numeric
        when 'string' then case when btrim(${j} #>> '{}') ~ '^[+-]?([0-9]+[.]?[0-9]*|[.][0-9]+)$' then btrim(${j} #>> '{}')::numeric end end)`;
      const field = (path: string) => sql.raw(`payslip.statutory ${path}`);
      // The shares to the sen, slip by slip, as the fold's `round2(r.employer + num(st.epfEmployer))` accumulates them.
      const share = (key: 'epfEmployer' | 'epfEmployee') => sql`round(coalesce(${num(field(`-> '${key}'`))}, 0), 2)`;
      const base = (key: 'epf' | 'epfAdditional') => num(field(`-> 'bases' -> '${key}'`));
      const memberWidth = BORANG_A_FILE_FIELDS.detail.memberNo[1];
      const icWidth = BORANG_A_FILE_FIELDS.detail.ic[1];

      // One row per employment the chosen cycles paid. The month's OTHER runs are read too, exactly as the form's
      // fold reads them (the wage derivation needs the whole month); they add nothing to the shares.
      const grouped = sql`(
        select employment.id as employment_id, person.full_name as name,
          coalesce(employment.employee_code, '') as staff_no,
          coalesce(employee_statutory_my.epf_number, '') as member_no,
          sum(${share('epfEmployer')}) filter (where ${picked}) as er,
          sum(${share('epfEmployee')}) filter (where ${picked}) as ee,
          -- The form's own test (!a.memberNo): only an absent or EMPTY number is missing. A number of spaces is on the
          -- form and is the upload file's problem (file_problem below), exactly as borangAFileReadiness words it.
          coalesce(employee_statutory_my.epf_number, '') = '' as member_missing,
          -- statutoryIdentityFor (./statutory-identity.ts), stated in SQL: which number applies, and is it blank.
          case
            when employee_statutory_my.epf_citizenship = 'non_citizen' then ${blank(sql`employee_statutory_my.passport_number`)}
            when employee_statutory_my.epf_citizenship = 'pr' then ${blank(sql`employee_statutory_my.ic_number`)}
            when not ${blank(sql`employee_statutory_my.ic_number`)} then false
            else not (not ${blank(sql`person.nationality`)}
              and lower(${trimmed(sql`person.nationality`)}) not in ('malaysian', 'malaysia', 'my', 'mys')
              and not ${blank(sql`employee_statutory_my.passport_number`)})
          end as identity_missing,
          coalesce(bool_or(not ${stamped}) filter (where ${picked}), false) as wage_unrecorded,
          -- SUPERSET of "the runs disagree about the EPF wage": the month's stamped bases differ at all.
          coalesce(max(${base('epf')}) filter (where ${stamped}) - min(${base('epf')}) filter (where ${stamped}), 0) > ${TOLERANCE}
          or coalesce(max(${base('epfAdditional')}) filter (where ${stamped})
            - min(${base('epfAdditional')}) filter (where ${stamped}), 0) > ${TOLERANCE}
            as wage_maybe_inconsistent,
          -- The upload file's own checks on the member number and the stored IC field (borangAFileReadiness).
          ${trimmed(sql`employee_statutory_my.epf_number`)} !~ '^[0-9]+$'
          or length(${trimmed(sql`employee_statutory_my.epf_number`)}) > ${memberWidth}
          or length(regexp_replace(coalesce(employee_statutory_my.ic_number, ''), '[^0-9]', '', 'g')) <> ${icWidth}
            as file_problem
        from ${rel('payslip')}
        join payroll_batch on payroll_batch.id = payslip.batch_id
        join ${rel('employment')} on employment.id = payslip.employment_id
        join ${rel('person')} on person.id = employment.person_id
        left join ${rel('employee_statutory_my')} on employee_statutory_my.person_id = employment.person_id
        where payslip.batch_id = any(${uuidArrayParam(allIds)})
        group by employment.id, person.full_name, person.nationality, employment.employee_code,
          employee_statutory_my.epf_number, employee_statutory_my.ic_number, employee_statutory_my.passport_number,
          employee_statutory_my.epf_citizenship
        having count(*) filter (where ${picked}) > 0
      ) g`;
      const onForm = sql`(round(g.er * 100) <> 0 or round(g.ee * 100) <> 0)`;
      const exactError = sql`(g.member_missing or g.identity_missing or g.wage_unrecorded)`;
      const statusSql: Record<KwspListingFilter, SQL> = {
        all: onForm,
        off: sql`not ${onForm}`,
        error: sql`${onForm} and (${exactError} or g.wage_maybe_inconsistent)`,
        warning: sql`${onForm} and not ${exactError} and g.file_problem`,
        ready: sql`${onForm} and not ${exactError} and not g.file_problem`,
      };
      const searchSql = search
        ? sql`and (g.staff_no ilike ${likeTerm(search)} or g.name ilike ${likeTerm(search)} or g.member_no ilike ${likeTerm(search)})`
        : sql``;
      const filtered = sql`from ${grouped} where ${statusSql[status]} ${searchSql}`;

      // 2 — the anchor's sort key, read from the selection's own rows (never from the address: the cursor is an id).
      const anchorId = page.after ?? page.before;
      let anchor: { name: string; id: string } | null = null;
      if (anchorId) {
        const [a] = Array.from(
          await tx.execute<{ name: string }>(sql`select g.name from ${grouped} where g.employment_id = ${anchorId}::uuid`),
        );
        if (a) anchor = { name: a.name, id: anchorId };
      }
      const anchorFound = !anchorId || anchor !== null;
      const cursor = anchorFound ? { after: page.after, before: page.before, last: page.last } : { last: false };

      // 3 — the page's employments, keyset on (name, employment id).
      const backwards = cursor.before !== undefined || cursor.last;
      const seek = anchor && cursor.after
        ? sql`and (g.name, g.employment_id) > (${anchor.name}, ${anchor.id}::uuid)`
        : anchor && cursor.before
          ? sql`and (g.name, g.employment_id) < (${anchor.name}, ${anchor.id}::uuid)`
          : sql``;
      const order = backwards ? sql`g.name desc, g.employment_id desc` : sql`g.name, g.employment_id`;
      const fetched = Array.from(
        await tx.execute<{ employmentId: string }>(
          sql`select g.employment_id as "employmentId" ${filtered} ${seek} order by ${order} limit ${keysetReadLimit(page)}`,
        ),
      );
      const slice = keysetSlice(fetched, { ...cursor, limit: page.limit }, anchorFound);
      const ids = slice.rows.map((r) => r.employmentId);

      // 4 — the form's own fold, for these employments only.
      const { byEmp } = ids.length
        ? await foldBorangASlips(tx, { params, batchIds: allIds, selection, employmentIds: ids })
        : { byEmp: new Map<string, BorangAAcc>() };
      const sen = (n: number) => Math.round(n * 100);
      const rows: ReportListingRow[] = [];
      for (const id of ids) {
        const a = byEmp.get(id);
        if (!a) continue;
        const on = sen(a.employer) !== 0 || sen(a.employee) !== 0;
        const gaps = borangAGapsOf(a).map(({ code, detail }) => (detail ? { code, detail } : { code }));
        const staffNo = a.staffNo ?? '';
        const icNumber = a.ic ?? '';
        const fileProblems = on
          ? borangAFileReadiness({
              employerRef: '0',
              rows: [{ employmentId: id, name: a.name, memberNo: a.memberNo ?? '', ic: icNumber, wageRecorded: a.wageRecorded, idKind: a.identity.kind ?? '' }],
            }).employees.map((e) => e.problem)
          : [];
        const level = on ? kwspLineLevel({ gaps, fileProblems }) : 'off';
        // The quick filter, decided on the form's own status (see the header): a SQL candidate that is not really in
        // this status is not shown.
        if (status !== 'all' && level !== status) continue;
        rows.push({
          employmentId: id,
          staffNo,
          name: a.name,
          level,
          issues: on ? kwspLineIssues({ employmentId: id, staffNo, name: a.name, gaps, fileProblems }) : [],
          values: {
            memberNo: a.memberNo ?? '',
            ic: a.identity.value,
            idKind: a.identity.kind ?? '',
            icNumber,
            // Never a guess: a wage that was not recorded reports zero and says so (the form's own rule).
            wage: a.wageRecorded ? a.wage : 0,
            wageRecorded: a.wageRecorded ? 'yes' : '',
            employer: a.employer,
            employee: a.employee,
          },
        });
      }

      // 5 — how many rows the filtered list holds: exact below the cap, "1,000+" above it, exact on request.
      const cap = listCountCap(page.size);
      const [counted] = Array.from(
        await tx.execute<{ n: number }>(
          page.exactCount
            ? sql`select count(*)::int as n ${filtered}`
            : sql`select count(*)::int as n from (select 1 ${filtered} limit ${cap + 1}) bounded`,
        ),
      );

      // 6 — the statutory totals over the whole selection, exact, whatever the search or the filter.
      const [t] = Array.from(
        await tx.execute<{ employees: number; er: string | null; ee: string | null; off: number }>(sql`
          select count(*) filter (where ${onForm})::int as employees,
            coalesce(sum(g.er) filter (where ${onForm}), 0)::text as er,
            coalesce(sum(g.ee) filter (where ${onForm}), 0)::text as ee,
            count(*) filter (where not ${onForm})::int as off
          from ${grouped}`),
      );
      const er = Math.round(Number(t?.er ?? 0) * 100) / 100;
      const ee = Math.round(Number(t?.ee ?? 0) * 100) / 100;

      return {
        hasBatch: true,
        rows,
        totals: {
          employees: Number(t?.employees ?? 0),
          employer: er,
          employee: ee,
          total: Math.round((er + ee) * 100) / 100,
          notOnForm: Number(t?.off ?? 0),
        },
        total: cappedTotal(Number(counted?.n ?? 0), cap, page.exactCount),
        hasPrev: slice.hasPrev,
        hasNext: slice.hasNext,
        anchorFound,
        // The cursors are the CANDIDATES' ids, so a page whose candidates were all filtered out still moves on.
        cursorIds: ids,
      };
    },
    { readOnlySnapshot: true },
  );
}
