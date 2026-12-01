/**
 * Board b8b9972e — BORANG SIP 2A, "BORANG PEMBERITAHUAN PEKERJA" (PERKESO, Peraturan-Peraturan Sistem Insurans
 * Pekerjaan (Pendaftaran dan Caruman) 2017, Peraturan 4): the MODEL. Pure; the read is
 * localization/my/sip-2a.ts and the drawing lib/sip-2a-pdf.ts.
 *
 * ── ITS OWN FORM, NEVER SIP 2's ───────────────────────────────────────────────────────────────────────
 * Two PERKESO forms, two models (lib/sip-2.ts is the other). Neither imports the other: SIP 2A has fewer columns
 * and a different declaration, and a shared template is how one form would start printing the other's boxes.
 *
 * ── WHAT PERKESO'S BLANK SIP 2A ASKS FOR (read off PERKESO's own 2017 file, 1 Dec 2026) ────────────────
 * Header: NO KOD MAJIKAN / MyCoID (20 boxes). Part A, BUTIRAN PEKERJA, ten people per sheet, and only these
 * columns (PERKESO keeps SIP 2's numbering, so (5), (6) and (7) are absent, not renumbered):
 *   (1) Jenis Kad Pengenalan · (2) No. Kad Pengenalan (14 boxes) · (3) Tarikh Lahir (8 boxes) ·
 *   (4) Nama Pekerja (seperti dalam Kad Pengenalan) · (8) Pekerjaan ·
 *   (9) Sila tandakan (/) pekerja yang bergaji melebihi RM4,000.00 sebulan.
 * Part B, PENGESAHAN MAJIKAN / WAKIL MAJIKAN: the SECTION 17 declaration (SIP 2's says section 16), and the same
 * signatory boxes as SIP 2.
 *
 * ── WHO IS ON IT ──────────────────────────────────────────────────────────────────────────────────────
 * The form is the employer's NOTIFICATION of its employees (Pemberitahuan), by an employer already registered
 * with PERKESO under the 1969 Act (PERKESO Pekeliling Majikan Bil. 3/2018), and it has no start-date column —
 * so it lists the company's employees IN EMPLOYMENT during the chosen month: joined (join date, else hire date)
 * on or before its last day, and not terminated before its first. The official form says nothing narrower; the
 * decision is recorded in docs/adr/2026-12-01-perkeso-forms-official-logo-and-no-footer.md.
 *
 * ── NOTHING IS MADE UP ────────────────────────────────────────────────────────────────────────────────
 * As SIP 2: an absent fact is an empty box plus a named readiness line; (9) compares the month's wage TAKEN from
 * the payslips (`monthWagesFrom`) with the RM4,000.00 the form prints.
 */

/** The ten lines PERKESO rules on one sheet of SIP 2A. */
export const SIP_2A_ROWS_PER_PAGE = 10;

/** The wage line PERKESO PRINTS on its 2017 SIP 2A ("melebihi RM4,000.00 sebulan"). The form's wording. */
export const SIP_2A_WAGE_LINE = 4000;

export type Sip2aRow = {
  employmentId: string;
  /** (1) MyKad, MyPR or Pasport; '' when no number is on file. */
  idType: string;
  /** (2) */
  ic: string;
  /** (3) ddmmyyyy or ''. */
  dob: string;
  /** (4) */
  name: string;
  /** (8) */
  occupation: string;
  /** (9) 'yes' ticked, 'no' empty, '' not known (named on the readiness list). */
  overWageLine: '' | 'yes' | 'no';
};

export type Sip2aHeader = {
  employerCode: string;
  mycoid: string;
  companyName: string;
  signatoryName: string;
  signatoryIc: string;
  signatoryPosition: string;
  phone: string;
  email: string;
  periodKey: string;
};

export type Sip2aPage = { sheet: number; of: number; rows: Sip2aRow[] };
export type Sip2aForm = Sip2aHeader & { pages: Sip2aPage[]; employees: number };

export const SIP_2A_HEADER_KEYS = [
  'employerCode',
  'mycoid',
  'companyName',
  'signatoryName',
  'signatoryIc',
  'signatoryPosition',
  'phone',
  'email',
  'periodKey',
] as const;

const str = (v: unknown) => (v == null ? '' : String(v));

/** Who the employer is — the two header facts SIP 2A cannot be filed without. */
export function missingSip2aHeader(header: Record<string, unknown> | null | undefined): string[] {
  const h = header ?? {};
  return (['employerCode', 'companyName'] as const).filter((k) => str(h[k]).trim() === '');
}

/** (1) from the identity rule's kind. */
export function sip2aIdType(kind: string | null | undefined): string {
  return kind === 'ic' ? 'MyKad' : kind === 'mypr' ? 'MyPR' : kind === 'passport' ? 'Pasport' : '';
}

/** (9): the month's wage against the line the form prints; null ⇒ not known. */
export function sip2aOverWageLine(wage: number | null | undefined): '' | 'yes' | 'no' {
  if (wage == null || !Number.isFinite(wage)) return '';
  return wage > SIP_2A_WAGE_LINE ? 'yes' : 'no';
}

/** Ten to a sheet; nobody ⇒ one empty sheet. */
export function paginateSip2a(rows: Sip2aRow[], perPage = SIP_2A_ROWS_PER_PAGE): Sip2aPage[] {
  if (perPage < 1) throw new Error('SIP 2A: rows per page must be at least 1');
  const chunks: Sip2aRow[][] = [];
  for (let i = 0; i < rows.length; i += perPage) chunks.push(rows.slice(i, i + perPage));
  if (chunks.length === 0) chunks.push([]);
  return chunks.map((c, i) => ({ sheet: i + 1, of: chunks.length, rows: c }));
}

export function sip2aFrom(p: { header: Record<string, unknown> | null | undefined; rows: readonly Record<string, unknown>[] }): Sip2aForm {
  const h = p.header ?? {};
  const rows: Sip2aRow[] = p.rows.map((r) => ({
    employmentId: str(r.employmentId),
    idType: str(r.idType),
    ic: str(r.ic),
    dob: str(r.dob),
    name: str(r.name),
    occupation: str(r.occupation),
    overWageLine: r.overWageLine === 'yes' ? 'yes' : r.overWageLine === 'no' ? 'no' : '',
  }));
  return {
    employerCode: str(h.employerCode),
    mycoid: str(h.mycoid),
    companyName: str(h.companyName),
    signatoryName: str(h.signatoryName),
    signatoryIc: str(h.signatoryIc),
    signatoryPosition: str(h.signatoryPosition),
    phone: str(h.phone),
    email: str(h.email),
    periodKey: str(h.periodKey),
    pages: paginateSip2a(rows),
    employees: rows.length,
  };
}
