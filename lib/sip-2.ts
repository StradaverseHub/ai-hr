/**
 * Board b8b9972e — BORANG SIP 2, "BORANG PENDAFTARAN PEKERJA" (PERKESO, Peraturan-Peraturan Sistem Insurans
 * Pekerjaan (Pendaftaran dan Caruman) 2017, Peraturan 4): the MODEL. Pure; the read is
 * localization/my/sip-2.ts and the drawing lib/sip-2-pdf.ts.
 *
 * ── ITS OWN FORM, NEVER SIP 2A's ──────────────────────────────────────────────────────────────────────
 * SIP 2 and SIP 2A used to be one "SIP 2 / SIP 2A" card. They are two PERKESO forms with different columns and
 * different declarations, so each has its own model, read, sheet and renderer (lib/sip-2a.ts is the other one).
 * Nothing here is imported by SIP 2A and nothing of SIP 2A's is imported here.
 *
 * ── WHAT PERKESO'S BLANK SIP 2 ASKS FOR (read off PERKESO's own 2017 file, 1 Dec 2026) ─────────────────
 * Header: NO KOD MAJIKAN / MyCoID (20 boxes). Part A, BUTIRAN PEKERJA, ten people per sheet:
 *   (1) Jenis Kad Pengenalan · (2) No. Kad Pengenalan (14 boxes) · (3) Tarikh Lahir (8 boxes) ·
 *   (4) Nama Pekerja (seperti dalam Kad Pengenalan) · (5) Jantina (L/P) · (6) Bangsa ·
 *   (7) Tarikh Mula Kerja (Hari Bulan Tahun, 8 boxes) · (8) Pekerjaan ·
 *   (9) Sila tandakan (/) pekerja yang bergaji melebihi RM4,000.00 sebulan.
 * Part B, PENGESAHAN MAJIKAN / WAKIL MAJIKAN: the section 16 declaration, Tandatangan, Tarikh, Nama Majikan/Nama
 * Wakil Majikan, Nama Perusahaan, No. KPPN, Jawatan, No. Telefon Pejabat/No. Telefon Bimbit, No. Faks, E-mel.
 *
 * ── WHO IS ON IT ──────────────────────────────────────────────────────────────────────────────────────
 * The employees whose join date (the date they joined THIS employer — `employmentInformationAt('joinDate')`, else
 * the hire date, the Borang 8A read's own rule) falls inside the chosen month. Section 16 of the Act registers an
 * employee with PERKESO when they start; the form's column (7) is that start date.
 *
 * ── NOTHING IS MADE UP ────────────────────────────────────────────────────────────────────────────────
 * Every value is a record's. A fact the records do not hold prints as an empty box and is named on the readiness
 * list (who, which field). Column (9) compares the month's SOCSO/EIS wage, TAKEN from the payslips by
 * `monthWagesFrom` (localization/my/statutory-month-wage.ts), with the RM4,000.00 PERKESO prints on this 2017 form;
 * no payslip wage for the month leaves the box blank and names the person. Tarikh, Tandatangan and No. Faks are the
 * employer's to complete.
 */
/** The ten lines PERKESO rules on one sheet of SIP 2. */
export const SIP_2_ROWS_PER_PAGE = 10;

/**
 * The wage line PERKESO PRINTS on its 2017 SIP 2 ("melebihi RM4,000.00 sebulan"). The form is reproduced as
 * PERKESO publishes it (the approved plan); this is the form's own wording, not a current statutory ceiling.
 */
export const SIP_2_WAGE_LINE = 4000;

export type Sip2Row = {
  employmentId: string;
  /** (1) The document the number is: MyKad, MyPR or Pasport. Empty when no number is on file. */
  idType: string;
  /** (2) The number that applies (statutoryIdentityFor). */
  ic: string;
  /** (3) ddmmyyyy, or '' when no date of birth is on file. */
  dob: string;
  /** (4) */
  name: string;
  /** (5) L or P, or ''. */
  gender: string;
  /** (6) As recorded. */
  race: string;
  /** (7) ddmmyyyy. */
  startDate: string;
  /** (8) The position title on the dated assignment in force at the month's end. */
  occupation: string;
  /** (9) 'yes' ⇒ ticked, 'no' ⇒ empty, '' ⇒ not known (no wage recorded for the month) — empty and named. */
  overWageLine: '' | 'yes' | 'no';
};

export type Sip2Header = {
  employerCode: string;
  mycoid: string;
  companyName: string;
  signatoryName: string;
  signatoryIc: string;
  signatoryPosition: string;
  phone: string;
  email: string;
  /** The chosen month, YYYY-MM. */
  periodKey: string;
};

export type Sip2Page = { sheet: number; of: number; rows: Sip2Row[] };
export type Sip2Form = Sip2Header & { pages: Sip2Page[]; employees: number };

/** The header keys the read writes into `meta.formHeader`. Pinned against the read by the tests. */
export const SIP_2_HEADER_KEYS = [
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

/** The header facts SIP 2 cannot be filed without: who the employer is. The rest prints blank when absent. */
export function missingSip2Header(header: Record<string, unknown> | null | undefined): string[] {
  const h = header ?? {};
  return (['employerCode', 'companyName'] as const).filter((k) => str(h[k]).trim() === '');
}

/** (1) from the identity rule's kind. */
export function sip2IdType(kind: string | null | undefined): string {
  return kind === 'ic' ? 'MyKad' : kind === 'mypr' ? 'MyPR' : kind === 'passport' ? 'Pasport' : '';
}

/** (5) from `person.gender`: L (lelaki) or P (perempuan); anything else is not known. */
export function sip2Gender(g: string | null | undefined): string {
  return g === 'male' ? 'L' : g === 'female' ? 'P' : '';
}

/** (9): the month's wage against the line the form prints. null (no wage recorded) ⇒ '' — not known. */
export function sip2OverWageLine(wage: number | null | undefined): '' | 'yes' | 'no' {
  if (wage == null || !Number.isFinite(wage)) return '';
  return wage > SIP_2_WAGE_LINE ? 'yes' : 'no';
}

/** Ten to a sheet. No one on the form ⇒ one empty sheet, never "Lembaran 1/0". */
export function paginateSip2(rows: Sip2Row[], perPage = SIP_2_ROWS_PER_PAGE): Sip2Page[] {
  if (perPage < 1) throw new Error('SIP 2: rows per page must be at least 1');
  const chunks: Sip2Row[][] = [];
  for (let i = 0; i < rows.length; i += perPage) chunks.push(rows.slice(i, i + perPage));
  if (chunks.length === 0) chunks.push([]);
  return chunks.map((c, i) => ({ sheet: i + 1, of: chunks.length, rows: c }));
}

/** The printable form from the read's header and rows. */
export function sip2From(p: { header: Record<string, unknown> | null | undefined; rows: readonly Record<string, unknown>[] }): Sip2Form {
  const h = p.header ?? {};
  const rows: Sip2Row[] = p.rows.map((r) => ({
    employmentId: str(r.employmentId),
    idType: str(r.idType),
    ic: str(r.ic),
    dob: str(r.dob),
    name: str(r.name),
    gender: str(r.gender),
    race: str(r.race),
    startDate: str(r.startDate),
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
    pages: paginateSip2(rows),
    employees: rows.length,
  };
}
