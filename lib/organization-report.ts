/**
 * Board c8fceddc (plan revision 3) — the customisable Organisation report: ONE sheet, one row per company per bank
 * account, previewed on screen and downloaded as a genuine Excel 97-2003 (.xls) workbook.
 *
 * This module is the report's pure core and it is shared by the browser and the server ON PURPOSE:
 *  - the closed field catalogue (`REPORT_FIELDS`) is what the dialog offers as tick boxes AND what the route accepts —
 *    a key outside it is refused by `parseReportFields`, never ignored or passed through;
 *  - `reportColumns` and `reportRows` are the ONE row builder: the route's preview (first `PREVIEW_ROWS` rows) and the
 *    .xls file both iterate the same generator, so the preview cannot drift from the download.
 *
 * Nothing here reads the database, and nothing here decides scope: the caller hands in companies that the listing's
 * own scoped read (`listCompanies(..., { adminOnly: true })`, the database's `app.is_admin_for`) already returned, in
 * the listing's own order, with their bank accounts and statutory rows read set-based (core/organization-report.ts).
 *
 * VALUES ARE WHAT THE COMPANY SCREENS SHOW. Each cell is rendered the way the company's read-only view
 * (app/admin/organization/[companyId]/view/page.tsx) and its Edit page (components/company-panel.tsx) render the same
 * field: country and address country by their list labels, the state by its profile-option label, the bank by the
 * shared bank master's name, a statutory body as Configured / Not set up with the same "Paid from" summary. Empty stays
 * empty (`null`, which the .xls writer leaves as a truly empty cell): nothing is guessed, and a missing HRD Corp band
 * is blank rather than "No Contribution", exactly as the panel refuses to guess it. As on those screens, the Bank
 * Account and Statutory tabs exist only for Malaysian companies (`country === 'MY'`); for any other company those
 * columns stay empty and the company keeps one row.
 */
import { STATUTORY_AUTHORITIES, type StatutoryAuthority } from './statutory-authorities';
import { MY_FILING_FIELD } from './statutory-authority-display';
import { myBankLabel } from './my-banks';
import { COUNTRY_CODE_OPTIONS, COUNTRY_NAME_OPTIONS } from './countries';
import { DEFAULT_MAYBANK_PAYMENT_SETTINGS, maybankPaymentSettingsSchema } from './maybank-payment-settings';
import { ALLIANCE_FILE_CATEGORIES, DEFAULT_ALLIANCE_PAYMENT_SETTINGS, savedAllianceSettings } from './alliance-payment-settings';

/** The three groups, in the order of the company's Edit page tabs. */
export const REPORT_GROUPS = ['general', 'bank', 'statutory'] as const;
export type ReportGroup = (typeof REPORT_GROUPS)[number];

export const GENERAL_FIELDS = [
  'companyCode', 'legalName', 'registrationNo', 'statutoryStatus', 'displayGroup', 'parentCompany', 'companyStatus',
  'industry', 'businessType', 'website', 'country', 'currency', 'addressLine1', 'addressLine2', 'addressLine3', 'city',
  'state', 'postcode', 'addressCountry', 'phone', 'fax', 'defaultPayrollCycle',
] as const;
export const BANK_FIELDS = [
  'bank', 'accountLabel', 'corporateId', 'debitAccountNo', 'accountName', 'accountType', 'branch', 'swiftCode',
  'currency', 'orgName', 'isPrimary', 'fileContactName', 'fileContactPhone', 'fileStateCode', 'requirePayeeIdCheck',
  'fileSettings',
] as const;
export const STATUTORY_FIELDS = ['status', 'filingNumber', 'hrdfRate', 'accountNo', 'paidFrom'] as const;
type GeneralField = (typeof GENERAL_FIELDS)[number];
type BankField = (typeof BANK_FIELDS)[number];
type StatutoryField = (typeof STATUTORY_FIELDS)[number];

export type ReportFieldKey = `general.${GeneralField}` | `bank.${BankField}` | `statutory.${StatutoryField}`;

/**
 * One tick box. `labelKey` is a key of the `admin.organization` namespace — the SAME caption the company screens use
 * wherever one exists, and a `report.fields.*` caption only where an existing one would be ambiguous on one sheet
 * (two "Country" and two "Currency" columns otherwise) or does not exist.
 */
export type ReportFieldDef = Readonly<{
  key: ReportFieldKey;
  group: ReportGroup;
  labelKey: string;
  /** Company code and Legal name: always the first two columns, so every row says which company it is. */
  always?: true;
  /** Default payroll cycle: offered and accepted only while the tenant has Payroll (the Edit page hides it too). */
  payrollOnly?: true;
  /** The seven columns of the Organization listing start ticked. */
  defaultOn?: true;
}>;

const GENERAL_LABEL: Record<GeneralField, string> = {
  companyCode: 'companyCode', legalName: 'legalName', registrationNo: 'regNo',
  statutoryStatus: 'report.fields.statutoryStatus', displayGroup: 'displayGrouping.column',
  parentCompany: 'parentCompany', companyStatus: 'report.fields.companyStatus', industry: 'industry',
  businessType: 'businessType', website: 'website', country: 'country', currency: 'currency',
  addressLine1: 'addressLine1', addressLine2: 'addressLine2', addressLine3: 'addressLine3', city: 'city',
  state: 'addrState', postcode: 'postcode', addressCountry: 'report.fields.addressCountry', phone: 'phone', fax: 'fax',
  defaultPayrollCycle: 'defaultPayrollCycle',
};
const BANK_LABEL: Record<BankField, string> = {
  bank: 'bankLabel', accountLabel: 'bankAccountLabel', corporateId: 'bankCorporateId',
  debitAccountNo: 'bankDebitAccount', accountName: 'bankAccountName', accountType: 'bankAccountType',
  branch: 'bankBranch', swiftCode: 'bankSwift', currency: 'report.fields.bankCurrency', orgName: 'bankOrgName',
  isPrimary: 'report.fields.primaryAccount', fileContactName: 'report.fields.fileContactName',
  fileContactPhone: 'report.fields.fileContactPhone', fileStateCode: 'report.fields.fileStateCode',
  requirePayeeIdCheck: 'report.fields.payeeIdCheck', fileSettings: 'report.fields.bankFileSettings',
};
const STATUTORY_LABEL: Record<StatutoryField, string> = {
  status: 'report.fields.bodyStatus', filingNumber: 'report.fields.filingNumber', hrdfRate: 'hrdfStatusLabel',
  accountNo: 'authorityAccountNo', paidFrom: 'authorityBankAccount',
};
const LISTING_COLUMNS = new Set<GeneralField>([
  'companyCode', 'legalName', 'registrationNo', 'statutoryStatus', 'displayGroup', 'parentCompany', 'companyStatus',
]);

/** The closed catalogue, in canonical (column) order. */
export const REPORT_FIELDS: readonly ReportFieldDef[] = Object.freeze([
  ...GENERAL_FIELDS.map((f): ReportFieldDef => ({
    key: `general.${f}`, group: 'general', labelKey: GENERAL_LABEL[f],
    ...(f === 'companyCode' || f === 'legalName' ? { always: true as const } : {}),
    ...(f === 'defaultPayrollCycle' ? { payrollOnly: true as const } : {}),
    ...(LISTING_COLUMNS.has(f) ? { defaultOn: true as const } : {}),
  })),
  ...BANK_FIELDS.map((f): ReportFieldDef => ({ key: `bank.${f}`, group: 'bank', labelKey: BANK_LABEL[f] })),
  ...STATUTORY_FIELDS.map((f): ReportFieldDef => ({ key: `statutory.${f}`, group: 'statutory', labelKey: STATUTORY_LABEL[f] })),
]);
const FIELD_BY_KEY = new Map(REPORT_FIELDS.map((f) => [f.key, f] as const));
const FIELD_ORDER = new Map(REPORT_FIELDS.map((f, i) => [f.key, i] as const));

export const ALWAYS_FIELDS: readonly ReportFieldKey[] = REPORT_FIELDS.filter((f) => f.always).map((f) => f.key);
export const DEFAULT_FIELDS: readonly ReportFieldKey[] = REPORT_FIELDS.filter((f) => f.defaultOn).map((f) => f.key);

/** The fields this tenant is offered: Default payroll cycle only while Payroll is on. */
export function availableReportFields(opts: { payrollOn: boolean }): readonly ReportFieldDef[] {
  return REPORT_FIELDS.filter((f) => opts.payrollOn || !f.payrollOnly);
}

export const isReportFieldKey = (v: string): v is ReportFieldKey => FIELD_BY_KEY.has(v as ReportFieldKey);
export const reportFieldDef = (key: ReportFieldKey): ReportFieldDef => FIELD_BY_KEY.get(key)!;

/** Rows the preview shows. */
export const PREVIEW_ROWS = 100;
/** Excel 97-2003 holds 65,536 rows a sheet; one is the header. Above this the download is refused (413). */
export const XLS_MAX_DATA_ROWS = 65_535;
/** Excel 97-2003 holds 256 columns a sheet. The closed catalogue guarantees the report never reaches it. */
export const XLS_MAX_COLUMNS = 256;
/** How many keys a request may send at all — the whole catalogue, so a padded list is refused before any work. */
const MAX_FIELD_KEYS = REPORT_FIELDS.length;

export type ParsedReportFields =
  | { ok: true; fields: ReportFieldKey[] }
  | { ok: false; reason: 'unknown' | 'empty' | 'payrollOff' | 'tooMany' };

/**
 * Validate the requested keys against the CLOSED catalogue. Unknown keys refuse the whole request (a typo or an
 * injected key is never silently dropped); duplicates collapse; the result is in canonical order with the two
 * always-first columns included. At least one field besides those two must be ticked. Default payroll cycle is
 * refused while Payroll is off — the same rule that hides it on the Edit page.
 */
export function parseReportFields(raw: readonly string[], opts: { payrollOn: boolean }): ParsedReportFields {
  const keys = raw.flatMap((v) => v.split(',')).map((v) => v.trim()).filter(Boolean);
  if (keys.length > MAX_FIELD_KEYS) return { ok: false, reason: 'tooMany' };
  if (!keys.every(isReportFieldKey)) return { ok: false, reason: 'unknown' };
  const chosen = new Set<ReportFieldKey>(keys);
  if (!opts.payrollOn && [...chosen].some((k) => FIELD_BY_KEY.get(k)!.payrollOnly)) return { ok: false, reason: 'payrollOff' };
  if (![...chosen].some((k) => !FIELD_BY_KEY.get(k)!.always)) return { ok: false, reason: 'empty' };
  return { ok: true, fields: normalizeReportFields([...chosen]) };
}

/** Canonical order, duplicates removed, the always-first columns present. Assumes valid keys. */
export function normalizeReportFields(fields: readonly ReportFieldKey[]): ReportFieldKey[] {
  return [...new Set<ReportFieldKey>([...ALWAYS_FIELDS, ...fields])].sort((a, b) => FIELD_ORDER.get(a)! - FIELD_ORDER.get(b)!);
}

/**
 * The statutory bodies a statutory field applies to, in STATUTORY_AUTHORITIES order. Filing number exists only for
 * the bodies with a filing identity (MY_FILING_FIELD: EPF, SOCSO, LHDN) and HRDF contribution rate only for HRD Corp —
 * the same applicability the Statutory tab draws.
 */
export function statutoryBodiesFor(field: StatutoryField): readonly StatutoryAuthority[] {
  if (field === 'filingNumber') return STATUTORY_AUTHORITIES.filter((a) => a in MY_FILING_FIELD);
  if (field === 'hrdfRate') return ['hrdf'];
  return STATUTORY_AUTHORITIES;
}

export type ReportColumn = Readonly<{ id: string; group: ReportGroup; field: ReportFieldKey; authority?: StatutoryAuthority }>;

/**
 * The sheet's columns: Company code and Legal name first, then the ticked General fields, then the ticked Bank
 * Account fields, each in catalogue order, then the Statutory block grouped BY BODY (all of EPF's ticked columns,
 * then SOCSO's, …) in STATUTORY_AUTHORITIES order, each body carrying only the fields that apply to it.
 */
export function reportColumns(fields: readonly ReportFieldKey[]): ReportColumn[] {
  const ordered = normalizeReportFields(fields);
  const plain = ordered.filter((k) => !k.startsWith('statutory.')).map((k): ReportColumn => ({ id: k, group: FIELD_BY_KEY.get(k)!.group, field: k }));
  const statutory = ordered.filter((k) => k.startsWith('statutory.'));
  const bodies = STATUTORY_AUTHORITIES.flatMap((authority) => statutory
    .filter((k) => statutoryBodiesFor(k.slice('statutory.'.length) as StatutoryField).includes(authority))
    .map((k): ReportColumn => ({ id: `${k}.${authority}`, group: 'statutory', field: k, authority })));
  const columns = [...plain, ...bodies];
  if (columns.length > XLS_MAX_COLUMNS) throw new RangeError('Organisation report exceeds the .xls column limit');
  return columns;
}

/** A translator for one namespace, as next-intl's `t` (values are ICU arguments). */
export type ReportTranslate = (key: string, values?: Record<string, string | number>) => string;
/** The three namespaces the report reads its words from. */
export type ReportText = Readonly<{ org: ReportTranslate; maybank: ReportTranslate; alliance: ReportTranslate }>;

/** A column's heading: the field's caption, or "<body> - <field>" for a statutory column. */
export function reportColumnHeader(column: ReportColumn, org: ReportTranslate): string {
  const label = org(FIELD_BY_KEY.get(column.field)!.labelKey);
  return column.authority ? org('report.statutoryColumn', { body: org(`authority_${column.authority}`), field: label }) : label;
}

/** One company of the listing, as the listing resolved it (scope, parent, display group, statutory status). */
export type ReportCompany = Readonly<{
  id: string; code: string | null; name: string; registrationNo: string | null;
  statutoryStatus: 'complete' | 'missing' | 'not_required'; displayGroup: string | null; parentName: string | null;
  archived: boolean; country: string; currency: string | null; industry: string | null; businessType: string | null;
  website: string | null; addressLine1: string | null; addressLine2: string | null; addressLine3: string | null;
  city: string | null; state: string | null; postcode: string | null; addressCountry: string | null;
  phone: string | null; fax: string | null; defaultPayrollCycle: string | null;
}>;
/** A company bank account, as core/bank-profile.ts lists it. */
export type ReportBankProfile = Readonly<{
  id: string; companyId: string; bank: string; accountLabel: string | null; corporateId: string; debitAccountNo: string;
  accountName: string | null; accountType: string | null; branch: string | null; swiftCode: string | null;
  currency: string; orgName: string | null; isPrimary: boolean; fileContactName?: string | null;
  fileContactPhone?: string | null; fileStateCode?: string | null; requirePayeeIdCheck?: boolean;
  maybankPaymentSettings?: unknown; alliancePaymentSettings?: unknown;
}>;
/** A statutory body's payment row (company_statutory_authority). */
export type ReportAuthority = Readonly<{ companyId: string; authority: string; accountNo: string | null; bankProfileId: string | null }>;
/** The company's Malaysian filing identity (company_statutory_my). */
export type ReportIdentity = Readonly<{
  companyId: string; epfEmployerNo: string | null; socsoEmployerCode: string | null; lhdnEmployerNo: string | null;
  hrdfStatus: 'not_registered' | 'mandatory' | 'optional' | null;
}>;
export type ReportSource = Readonly<{
  /** In the listing's own order (search, Status and Statutory filters and the listing sort applied). */
  companies: readonly ReportCompany[];
  bankProfiles: readonly ReportBankProfile[];
  authorities: readonly ReportAuthority[];
  identities: readonly ReportIdentity[];
  /** Profile-option state value → label (the read-only view's `stateLabel`); null when State is not ticked. */
  stateLabels: ReadonlyMap<string, string> | null;
}>;

/** What a request needs read beyond the listing, so a detail read runs only for a ticked column. */
export function reportNeeds(fields: readonly ReportFieldKey[]) {
  const set = new Set(fields);
  const bank = fields.some((k) => k.startsWith('bank.'));
  return {
    bank,
    bankProfiles: bank || set.has('statutory.paidFrom'),
    authorities: ['statutory.status', 'statutory.accountNo', 'statutory.paidFrom'].some((k) => set.has(k as ReportFieldKey)),
    identities: set.has('statutory.filingNumber') || set.has('statutory.hrdfRate'),
    states: set.has('general.state'),
  };
}

/**
 * Bank accounts in report order: the primary account first, then by account label, then the reader's own order
 * (bank, then creation) — `Array.prototype.sort` is stable, so the last rule is the input order.
 */
export function orderBankProfiles<T extends { isPrimary: boolean; accountLabel: string | null }>(profiles: readonly T[]): T[] {
  return [...profiles].sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary)
    || (a.accountLabel ?? '').localeCompare(b.accountLabel ?? ''));
}

export type ReportCell = string | null;
const cell = (v: string | null | undefined): ReportCell => (v == null || v === '' ? null : v);

/** The bank-file fields the Edit page shows per bank (components/company-panel.tsx BankAccountForm). */
const FILE_CONTACT_BANKS = new Set(['maybank', 'alliance_bank', 'ocbc_bank']);
const FILE_STATE_BANKS = new Set(['maybank', 'ocbc_bank']);
const PAYEE_CHECK_BANKS = new Set(['alliance_bank', 'ocbc_bank']);
/** Maybank's EPF / Zakat state codes and zakat classifications as the Edit page's selects caption them (code · name). */
const MAYBANK_STATES: Record<string, string> = {
  '01': 'Johor', '02': 'Kedah', '03': 'Kelantan', '04': 'Melaka', '05': 'Negeri Sembilan', '06': 'Pahang',
  '07': 'Pulau Pinang', '08': 'Perak', '09': 'Perlis', '10': 'Selangor', '11': 'Terengganu', '12': 'Sabah',
  '13': 'Sarawak', '14': 'Wilayah Persekutuan',
};
const MAYBANK_ZAKAT: Record<string, string> = { '1': 'Pendapatan', '2': 'Harta', '3': 'Perniagaan', '4': 'Sumbangan Wajib', '5': 'Wakaf Potongan Gaji' };

/** The bank's own file settings as one line, with the defaults the Edit page shows for an account never saved. */
function bankFileSettings(bp: ReportBankProfile, text: ReportText): ReportCell {
  if (bp.bank === 'maybank') {
    const parsed = maybankPaymentSettingsSchema.safeParse(bp.maybankPaymentSettings);
    const s = parsed.success ? parsed.data : DEFAULT_MAYBANK_PAYMENT_SETTINGS;
    return [
      `${text.maybank('version')}: Maybank2E-RC V${s.version}`,
      `${text.maybank('hashArrangement')}: ${s.hashMode === 'unconfirmed' ? text.maybank('unconfirmed') : text.maybank('noHash')}`,
      `${text.maybank('zakatClass')}: ${s.zakatClassification} · ${MAYBANK_ZAKAT[s.zakatClassification] ?? ''}`.trim(),
    ].join(' · ');
  }
  if (bp.bank === 'alliance_bank') {
    const s = savedAllianceSettings(bp.alliancePaymentSettings) ?? DEFAULT_ALLIANCE_PAYMENT_SETTINGS;
    return [
      `${text.alliance('salaryFileType')}: ${s.salaryFileType === 'sbp' ? text.alliance('fileTypeSbp') : text.alliance('fileTypeBp')}`,
      ...ALLIANCE_FILE_CATEGORIES.map((c) => `${text.alliance(`category_${c}`)}: ${text.alliance(s.formats[c] ? `output_${s.formats[c]}` : 'output_off')}`),
      ...(s.description ? [`${text.alliance('description')}: ${s.description}`] : []),
    ].join(' · ');
  }
  return null;
}

function generalCell(field: GeneralField, c: ReportCompany, text: ReportText, source: ReportSource): ReportCell {
  switch (field) {
    case 'companyCode': return cell(c.code);
    case 'legalName': return cell(c.name);
    case 'registrationNo': return cell(c.registrationNo);
    case 'statutoryStatus': return text.org(`registration.${c.statutoryStatus}`);
    case 'displayGroup': return cell(c.displayGroup);
    case 'parentCompany': return cell(c.parentName);
    case 'companyStatus': return c.archived ? text.org('statusArchived') : text.org('statusActive');
    case 'country': return cell(COUNTRY_CODE_OPTIONS.find((o) => o.value === c.country)?.label ?? c.country);
    case 'state': return c.state ? cell(source.stateLabels?.get(c.state) ?? c.state) : null;
    case 'addressCountry': return c.addressCountry ? cell(COUNTRY_NAME_OPTIONS.find((o) => o.value === c.addressCountry)?.label ?? c.addressCountry) : null;
    default: return cell(c[field]);
  }
}

function bankCell(field: BankField, bp: ReportBankProfile | null, text: ReportText): ReportCell {
  if (!bp) return null;
  const yesNo = (v: boolean | undefined) => (v ? text.org('report.yes') : text.org('report.no'));
  switch (field) {
    case 'bank': return cell(myBankLabel(bp.bank));
    case 'accountType':
      return bp.accountType === 'current' ? text.org('bankAccountTypeCurrent')
        : bp.accountType === 'savings' ? text.org('bankAccountTypeSavings') : cell(bp.accountType);
    case 'isPrimary': return yesNo(bp.isPrimary);
    case 'fileContactName': return FILE_CONTACT_BANKS.has(bp.bank) ? cell(bp.fileContactName) : null;
    case 'fileContactPhone': return FILE_CONTACT_BANKS.has(bp.bank) ? cell(bp.fileContactPhone) : null;
    case 'fileStateCode':
      if (!FILE_STATE_BANKS.has(bp.bank) || !bp.fileStateCode) return null;
      return bp.bank === 'maybank' && MAYBANK_STATES[bp.fileStateCode] ? `${bp.fileStateCode} · ${MAYBANK_STATES[bp.fileStateCode]}` : bp.fileStateCode;
    case 'requirePayeeIdCheck': return PAYEE_CHECK_BANKS.has(bp.bank) ? yesNo(bp.requirePayeeIdCheck) : null;
    case 'fileSettings': return bankFileSettings(bp, text);
    default: return cell(bp[field]);
  }
}

type CompanyStatutory = { authorities: Map<string, ReportAuthority>; identity: ReportIdentity | null; profiles: readonly ReportBankProfile[] };

function statutoryCell(field: StatutoryField, authority: StatutoryAuthority, s: CompanyStatutory, text: ReportText): ReportCell {
  const row = s.authorities.get(authority) ?? null;
  switch (field) {
    case 'status': return row ? text.org('authorityConfigured') : text.org('authorityNotConfigured');
    case 'filingNumber': {
      const filing = MY_FILING_FIELD[authority];
      return filing ? cell(s.identity?.[filing.name]) : null;
    }
    case 'hrdfRate': {
      const band = s.identity?.hrdfStatus;
      return band === 'mandatory' ? text.org('hrdfMandatory') : band === 'optional' ? text.org('hrdfOptional')
        : band === 'not_registered' ? text.org('hrdfNotRegistered') : null;
    }
    case 'accountNo': return cell(row?.accountNo);
    case 'paidFrom': {
      const paidFrom = row?.bankProfileId ? s.profiles.find((bp) => bp.id === row.bankProfileId) : undefined;
      return paidFrom ? `${paidFrom.accountLabel || myBankLabel(paidFrom.bank)} · ${paidFrom.debitAccountNo}` : null;
    }
  }
}

/** Group the set-based reads by company once (no per-company lookup scans). */
function indexSource(source: ReportSource) {
  const profiles = new Map<string, ReportBankProfile[]>();
  for (const bp of source.bankProfiles) {
    const list = profiles.get(bp.companyId);
    if (list) list.push(bp); else profiles.set(bp.companyId, [bp]);
  }
  const authorities = new Map<string, Map<string, ReportAuthority>>();
  for (const a of source.authorities) {
    const map = authorities.get(a.companyId) ?? new Map<string, ReportAuthority>();
    map.set(a.authority, a);
    authorities.set(a.companyId, map);
  }
  const identities = new Map(source.identities.map((i) => [i.companyId, i] as const));
  return { profiles, authorities, identities };
}

/** Whether a company's rows expand per bank account: a Bank Account column is ticked and the company has the tab. */
const expandsPerAccount = (c: ReportCompany, fields: readonly ReportFieldKey[]) =>
  c.country === 'MY' && fields.some((k) => k.startsWith('bank.'));

/**
 * The number of data rows `reportRows` will produce, without building them: one per bank account for a company whose
 * rows expand (at least one), one otherwise.
 */
export function reportRowCount(source: ReportSource, fields: readonly ReportFieldKey[]): number {
  const index = indexSource(source);
  let rows = 0;
  for (const c of source.companies) rows += expandsPerAccount(c, fields) ? Math.max(1, index.profiles.get(c.id)?.length ?? 0) : 1;
  return rows;
}

/**
 * THE ROW BUILDER — the preview's rows and the file's rows both come from here.
 *
 * One row per company, in the listing's order. When a Bank Account column is ticked, a (Malaysian) company with
 * several bank accounts gets one row per account (primary first) and its General and Statutory cells REPEAT on each,
 * so every row is complete on its own; a company with no account keeps one row with the bank cells empty. With no
 * Bank Account column ticked a company is one row — repeating identical rows would say nothing.
 */
export function* reportRows(source: ReportSource, fields: readonly ReportFieldKey[], text: ReportText): Generator<ReportCell[]> {
  const columns = reportColumns(fields);
  const index = indexSource(source);
  for (const c of source.companies) {
    const isMY = c.country === 'MY';
    const profiles = isMY ? orderBankProfiles(index.profiles.get(c.id) ?? []) : [];
    const statutory: CompanyStatutory = {
      authorities: index.authorities.get(c.id) ?? new Map(), identity: index.identities.get(c.id) ?? null, profiles,
    };
    // The cells that are the same on every row of this company, computed once.
    const fixed = columns.map((col) => {
      if (col.group === 'general') return generalCell(col.field.slice('general.'.length) as GeneralField, c, text, source);
      if (col.group === 'statutory') return isMY ? statutoryCell(col.field.slice('statutory.'.length) as StatutoryField, col.authority!, statutory, text) : null;
      return null;
    });
    const accounts: (ReportBankProfile | null)[] = expandsPerAccount(c, fields) && profiles.length ? profiles : [null];
    for (const bp of accounts) {
      yield columns.map((col, i) => (col.group === 'bank' ? bankCell(col.field.slice('bank.'.length) as BankField, bp, text) : fixed[i]));
    }
  }
}

/** The first `limit` rows of the same generator — the preview. */
export function firstReportRows(source: ReportSource, fields: readonly ReportFieldKey[], text: ReportText, limit = PREVIEW_ROWS): ReportCell[][] {
  const out: ReportCell[][] = [];
  if (limit <= 0) return out;
  for (const row of reportRows(source, fields, text)) {
    out.push(row);
    if (out.length >= limit) break;
  }
  return out;
}

/** The preview the dialog draws: the same columns and the first rows of the same builder, plus the totals. */
export type OrganizationReportPreview = Readonly<{
  headers: string[];
  groups: ReportGroup[];
  rows: ReportCell[][];
  rowCount: number;
  companyCount: number;
  columnCount: number;
  rowLimit: number;
  tooMany: boolean;
}>;

/** `organization-report-YYYY-MM-DD.xls`, dated by the caller from the HR date owner. */
export const reportFilename = (isoDate: string) => `organization-report-${isoDate}.xls`;

/** A column's width in characters for the .xls: its longest cell (header included), clamped to a readable range. */
export function reportColumnWidths(headers: readonly string[], rows: Iterable<readonly ReportCell[]>, sample = 500): number[] {
  const widths = headers.map((h) => h.length);
  let seen = 0;
  for (const row of rows) {
    row.forEach((v, i) => { if (v && v.length > widths[i]) widths[i] = v.length; });
    if (++seen >= sample) break;
  }
  return widths.map((w) => Math.min(60, Math.max(10, w + 2)));
}
