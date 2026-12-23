/**
 * Board b8b9972e — BORANG SIP 2 (Borang Pendaftaran Pekerja): the READ, and its Detail Listing.
 *
 * Reached from `app/` only through core/reporting's `reportPreview` / `reportListing` (ADR-0080 D1). The form's
 * rules live in lib/sip-2.ts, its drawing in lib/sip-2-pdf.ts; SIP 2A is a separate read (./sip-2a.ts).
 *
 * WHO: the company's employees whose start date (join date, else hire date — Borang 8A's rule) falls in the chosen
 * month. WHAT: lib/sip-2.ts's columns, every one a record's (./sip-registration-read.ts). A missing fact is an empty
 * box and a readiness line naming the person and the field; it does not hold the form, because SIP 2 is filled in by
 * hand where the records are silent. Who the employer is (No. Kod Majikan, the company's name) does hold it.
 */
import { sql } from 'drizzle-orm';
import type { SessionContext } from '../../db/client';
import { withPayrollHistoryTenant as withTenant } from '../../core/payroll-history-lock';
import { formDate } from '../../lib/borang-8a';
import { sip2Gender, sip2IdType, sip2OverWageLine } from '../../lib/sip-2';
import { keysetIdsPage, likeTerm } from './perkeso-keyset';
import {
  monthBounds,
  sipAdminFor,
  sipEmployeeFacts,
  sipEmployerHeader,
  sipPopulationSource,
  sipSearchWhere,
  type SipEmployeeFacts,
} from './sip-registration-read';
import { myStatutoryVersionAt } from './statutory-tables';
import type {
  ReportColumn,
  ReportListing,
  ReportListingParams,
  ReportListingRow,
  ReportParams,
  ReportReadiness,
  ReportResult,
  ReportRow,
} from './reports';

export const SIP_2_COLUMNS: ReportColumn[] = [
  { key: 'idType', label: '(1) Jenis Kad Pengenalan' },
  { key: 'ic', label: '(2) No. Kad Pengenalan' },
  { key: 'dob', label: '(3) Tarikh Lahir' },
  { key: 'name', label: '(4) Nama Pekerja' },
  { key: 'gender', label: '(5) Jantina (L/P)' },
  { key: 'race', label: '(6) Bangsa' },
  { key: 'startDate', label: '(7) Tarikh Mula Kerja' },
  { key: 'occupation', label: '(8) Pekerjaan' },
  { key: 'overWageLine', label: '(9) Bergaji melebihi RM4,000.00 sebulan' },
];

const NOTE_WHO =
  'Borang SIP 2 lists the employees who joined the company in the month you chose (their join date, or hire date ' +
  'when no join date is recorded). Every detail is taken from People; a box the records cannot fill is left blank ' +
  'and the person is named below.';
const NOTE_LIMIT =
  'Column (9) is ticked for an employee whose SOCSO/EIS wage for the month, taken from the processed payroll, is ' +
  'more than RM4,000.00 — the line PERKESO prints on its 2017 form. With no payroll for the month it is left blank.';

/** The form's line for one person, and what the records could not fill. */
export function sip2Line(f: SipEmployeeFacts): { row: ReportRow; missing: string[] } {
  const row: ReportRow = {
    employmentId: f.employmentId,
    staffNo: f.staffNo,
    idType: sip2IdType(f.identity.kind),
    ic: f.identity.value,
    dob: f.dob,
    name: f.name,
    gender: sip2Gender(f.gender),
    race: f.race,
    startDate: formDate(f.startIso),
    occupation: f.occupation,
    overWageLine: sip2OverWageLine(f.wage),
  };
  const missing = [
    f.identity.missing,
    f.dob ? null : 'Date of birth',
    row.gender ? null : 'Gender',
    f.race ? null : 'Race',
    f.occupation ? null : 'Occupation (position)',
    row.overWageLine ? null : 'Wage for the month (no processed payroll)',
  ].filter((m): m is string => m !== null);
  return { row, missing };
}

export function sip2Report(ctx: SessionContext, params: ReportParams): Promise<ReportResult> {
  monthBounds(params.periodKey);
  return withTenant(
    ctx,
    async (tx): Promise<ReportResult> => {
      // Not an administrator of this company ⇒ no form (`hasBatch: false`); the screen sends them to the criteria step.
      if (!(await sipAdminFor(tx, params.companyId))) {
        return { columns: SIP_2_COLUMNS, rows: [], totals: {}, readiness: [], meta: { hasBatch: false, statutoryVersion: myStatutoryVersionAt(params.periodKey) } };
      }
      const header = await sipEmployerHeader(tx, params);
      const facts = await sipEmployeeFacts(tx, { companyId: params.companyId, periodKey: params.periodKey, population: 'joined' });
      const lines = facts.map(sip2Line);
      const readiness: ReportReadiness[] = lines
        .filter((l) => l.missing.length > 0)
        .map((l) => ({ employmentId: String(l.row.employmentId), name: String(l.row.name), missing: l.missing }));
      return {
        columns: SIP_2_COLUMNS,
        rows: lines.map((l) => l.row),
        totals: {},
        readiness,
        meta: { hasBatch: true, statutoryVersion: myStatutoryVersionAt(params.periodKey), formHeader: header, notes: [NOTE_WHO, NOTE_LIMIT] },
      };
    },
    { readOnlySnapshot: true },
  );
}

/** The Detail Listing: one page of the form's people, searched in SQL, with the exact head count. */
export function sip2Listing(ctx: SessionContext, params: ReportListingParams): Promise<ReportListing> {
  monthBounds(params.periodKey);
  return withTenant(
    ctx,
    async (tx): Promise<ReportListing> => {
      if (!(await sipAdminFor(tx, params.companyId))) {
        return { hasBatch: false, rows: [], totals: { employees: 0, employer: 0, employee: 0, total: 0, notOnForm: 0 }, total: { count: 0, capped: false }, hasPrev: false, hasNext: false, anchorFound: true };
      }
      const source = sipPopulationSource({ companyId: params.companyId, periodKey: params.periodKey, population: 'joined' });
      const page = await keysetIdsPage(tx, { source, where: sipSearchWhere(params.search, likeTerm), page: params.page });
      const facts = await sipEmployeeFacts(tx, { companyId: params.companyId, periodKey: params.periodKey, population: 'joined', ids: page.ids });
      const byId = new Map(facts.map((f) => [f.employmentId, f]));
      const [t] = Array.from(await tx.execute<{ n: number }>(sql`select count(*)::int as n from ${source}`));
      return {
        hasBatch: true,
        rows: page.ids.flatMap((id) => {
          const f = byId.get(id);
          if (!f) return [];
          const { row, missing } = sip2Line(f);
          const line: ReportListingRow = {
            employmentId: id,
            staffNo: f.staffNo,
            name: f.name,
            level: missing.length ? 'warning' : 'ready',
            issues: [],
            values: { ...row, missing: missing.join(', ') },
          };
          return [line];
        }),
        totals: { employees: Number(t?.n ?? 0), employer: 0, employee: 0, total: 0, notOnForm: 0 },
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
