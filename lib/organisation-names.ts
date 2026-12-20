/**
 * Organisation names (board 0364a272): the ONE owner of what each organisation level and its head are called on
 * screen. Client-safe: no database, no next-intl. Read by the catalog loaders (i18n/catalogs.ts), the client catalog
 * provider and every server path that renders text outside next-intl.
 *
 * Only words live here. The levels themselves (a tenant's group root, its business-unit labels, its companies),
 * their codes, the role codes `bu` / `bg` / `proxy_bg`, access scopes and approval routes are untouched.
 *
 * HOW A CATALOG USES IT. A message names a term with a token, `[[legalEntity.one]]`, instead of the word. Double
 * square brackets are plain text to ICU MessageFormat, so a catalog with tokens still parses, and a token can never be
 * mistaken for an ICU argument. `fillOrganisationTerms` replaces every token once per (locale, names) before the
 * catalog reaches next-intl, never per message call.
 *
 * WHICH NAMES. A tenant's `organisation.names` setting (packs/catalog.ts) stores only the forms an administrator
 * changed. Every other form comes from the installation default for the language, `ORGANISATION_NAME_DEFAULTS`.
 */
import type { Locale } from '../i18n/config';
import { locales } from '../i18n/config';

export const ORGANISATION_NAMES_KEY = 'organisation.names' as const;

/** The three organisation levels, top down. Codes, not words: `legalEntity` is a company row, `businessGroup` a
 *  `business_unit` system label, `groupRoot` the tenant's top parent company that Rewards shows above them. */
export const ORGANISATION_LEVELS = ['groupRoot', 'businessGroup', 'legalEntity'] as const;
export type OrganisationLevel = (typeof ORGANISATION_LEVELS)[number];
export const ORGANISATION_LEVEL_FORMS = ['one', 'other', 'oneLower', 'otherLower', 'short'] as const;
export type OrganisationLevelForm = (typeof ORGANISATION_LEVEL_FORMS)[number];
/** Role titles follow the level they head. Role codes stay: `bu` is the legal-entity seat, `bg` the group seat. */
export const ORGANISATION_ROLES = ['legalEntityCeo', 'businessGroupCeo', 'businessGroupCeoProxy', 'businessGroupHead'] as const;
export type OrganisationRole = (typeof ORGANISATION_ROLES)[number];

export type OrganisationTerm = `${OrganisationLevel}.${OrganisationLevelForm}` | `role.${OrganisationRole}`;
export const ORGANISATION_TERMS: readonly OrganisationTerm[] = [
  ...ORGANISATION_LEVELS.flatMap(level => ORGANISATION_LEVEL_FORMS.map(form => `${level}.${form}` as const)),
  ...ORGANISATION_ROLES.map(role => `role.${role}` as const),
];
const TERM_SET: ReadonlySet<string> = new Set(ORGANISATION_TERMS);
export const isOrganisationTerm = (value: unknown): value is OrganisationTerm => typeof value === 'string' && TERM_SET.has(value);

export type OrganisationTerms = Record<OrganisationTerm, string>;

/** The token a catalog writes for a term. */
export const organisationToken = (term: OrganisationTerm): string => `[[${term}]]`;
/** Any `[[…]]` run. Unknown names are left in place so a typo shows on screen and in the parity test, never as ''. */
const TOKEN = /\[\[([A-Za-z.]+)\]\]/g;
export const hasOrganisationToken = (text: string): boolean => text.includes('[[') && /\[\[[A-Za-z.]+\]\]/.test(text);

const level = (one: string, other: string, oneLower: string, otherLower: string, short: string) =>
  ({ one, other, oneLower, otherLower, short });
type LevelForms = ReturnType<typeof level>;
type RoleForms = Record<OrganisationRole, string>;
type LocaleNames = { groupRoot: LevelForms; businessGroup: LevelForms; legalEntity: LevelForms; role: RoleForms };
const flatten = (n: LocaleNames): OrganisationTerms => Object.fromEntries([
  ...ORGANISATION_LEVELS.flatMap(l => ORGANISATION_LEVEL_FORMS.map(f => [`${l}.${f}`, n[l][f]])),
  ...ORGANISATION_ROLES.map(r => [`role.${r}`, n.role[r]]),
]) as OrganisationTerms;

/**
 * The names the product showed before board 0364a272, exactly as the catalogs spelled them. They were the
 * installation defaults while screens moved onto tokens; since board 3c752416 only a legal entity and its head
 * (`LEGAL_ENTITY_TERMS`) still show these. Role titles were never translated, so every language keeps the English.
 */
export const PREVIOUS_ORGANISATION_NAMES: Record<Locale, OrganisationTerms> = {
  en: flatten({
    groupRoot: level('Business group', 'Business groups', 'business group', 'business groups', 'Group'),
    businessGroup: level('Business Unit', 'Business Units', 'business unit', 'business units', 'BU'),
    legalEntity: level('Company', 'Companies', 'company', 'companies', 'Company'),
    role: { legalEntityCeo: 'Company CEO', businessGroupCeo: 'BU CEO', businessGroupCeoProxy: 'BU CEO proxy', businessGroupHead: 'Business Unit Head' },
  }),
  ms: flatten({
    groupRoot: level('Kumpulan perniagaan', 'Kumpulan perniagaan', 'kumpulan perniagaan', 'kumpulan perniagaan', 'Kumpulan'),
    businessGroup: level('Unit Perniagaan', 'Unit Perniagaan', 'unit perniagaan', 'unit perniagaan', 'BU'),
    legalEntity: level('Syarikat', 'Syarikat', 'syarikat', 'syarikat', 'Syarikat'),
    role: { legalEntityCeo: 'Company CEO', businessGroupCeo: 'BU CEO', businessGroupCeoProxy: 'Proksi BU CEO', businessGroupHead: 'Ketua Unit Perniagaan' },
  }),
  zh: flatten({
    groupRoot: level('业务集团', '业务集团', '业务集团', '业务集团', '集团'),
    businessGroup: level('业务单位', '业务单位', '业务单位', '业务单位', 'BU'),
    legalEntity: level('公司', '公司', '公司', '公司', '公司'),
    role: { legalEntityCeo: 'Company CEO', businessGroupCeo: 'BU CEO', businessGroupCeoProxy: '代理 BU CEO', businessGroupHead: '业务单元主管' },
  }),
  th: flatten({
    groupRoot: level('กลุ่มธุรกิจ', 'กลุ่มธุรกิจ', 'กลุ่มธุรกิจ', 'กลุ่มธุรกิจ', 'กลุ่ม'),
    businessGroup: level('หน่วยธุรกิจ', 'หน่วยธุรกิจ', 'หน่วยธุรกิจ', 'หน่วยธุรกิจ', 'BU'),
    legalEntity: level('บริษัท', 'บริษัท', 'บริษัท', 'บริษัท', 'บริษัท'),
    role: { legalEntityCeo: 'Company CEO', businessGroupCeo: 'BU CEO', businessGroupCeoProxy: 'ตัวแทน BU CEO', businessGroupHead: 'หัวหน้าหน่วยธุรกิจ' },
  }),
  vi: flatten({
    groupRoot: level('Nhóm doanh nghiệp', 'Nhóm doanh nghiệp', 'nhóm doanh nghiệp', 'nhóm doanh nghiệp', 'Nhóm'),
    businessGroup: level('Đơn vị kinh doanh', 'Đơn vị kinh doanh', 'đơn vị kinh doanh', 'đơn vị kinh doanh', 'BU'),
    legalEntity: level('Công ty', 'Công ty', 'công ty', 'công ty', 'Công ty'),
    role: { legalEntityCeo: 'Company CEO', businessGroupCeo: 'BU CEO', businessGroupCeoProxy: 'BU CEO ủy quyền', businessGroupHead: 'Trưởng đơn vị kinh doanh' },
  }),
  ta: flatten({
    groupRoot: level('வணிகக் குழு', 'வணிகக் குழுக்கள்', 'வணிகக் குழு', 'வணிகக் குழுக்கள்', 'குழு'),
    businessGroup: level('வணிக அலகு', 'வணிக அலகுகள்', 'வணிக அலகு', 'வணிக அலகுகள்', 'BU'),
    legalEntity: level('நிறுவனம்', 'நிறுவனங்கள்', 'நிறுவனம்', 'நிறுவனங்கள்', 'நிறுவனம்'),
    role: { legalEntityCeo: 'Company CEO', businessGroupCeo: 'BU CEO', businessGroupCeoProxy: 'பதிலாள் BU CEO', businessGroupHead: 'வணிகப் பிரிவுத் தலைவர்' },
  }),
};

/**
 * Management's decision on board 0364a272: a group of companies is a Business Group (BG), a legal entity a Business
 * Unit (BU), and the top level above them, which Rewards called "Business group", is the Group, so no two levels
 * share a name. Role titles follow: BU CEO heads a legal entity, BG CEO a group of companies.
 *
 * Not the whole default yet: board 3c752416 shows these for every level except a legal entity and its head
 * (`BUSINESS_GROUP_ORGANISATION_NAMES`); `ORGANISATION_NAME_DEFAULTS` switches to these in full with board 0364a272. Non-English forms follow the words the
 * catalogs already use for these levels and await translation review (docs/KNOWLEDGE-BASE-MAINTENANCE.md).
 */
export const DECIDED_ORGANISATION_NAMES: Record<Locale, OrganisationTerms> = {
  en: flatten({
    groupRoot: level('Group', 'Groups', 'group', 'groups', 'Group'),
    businessGroup: level('Business Group', 'Business Groups', 'business group', 'business groups', 'BG'),
    legalEntity: level('Business Unit', 'Business Units', 'business unit', 'business units', 'BU'),
    role: { legalEntityCeo: 'BU CEO', businessGroupCeo: 'BG CEO', businessGroupCeoProxy: 'BG CEO proxy', businessGroupHead: 'Business Group Head' },
  }),
  ms: flatten({
    groupRoot: level('Kumpulan', 'Kumpulan', 'kumpulan', 'kumpulan', 'Kumpulan'),
    businessGroup: level('Kumpulan Perniagaan', 'Kumpulan Perniagaan', 'kumpulan perniagaan', 'kumpulan perniagaan', 'BG'),
    legalEntity: level('Unit Perniagaan', 'Unit Perniagaan', 'unit perniagaan', 'unit perniagaan', 'BU'),
    role: { legalEntityCeo: 'BU CEO', businessGroupCeo: 'BG CEO', businessGroupCeoProxy: 'Proksi BG CEO', businessGroupHead: 'Ketua Kumpulan Perniagaan' },
  }),
  zh: flatten({
    groupRoot: level('集团', '集团', '集团', '集团', '集团'),
    businessGroup: level('业务组', '业务组', '业务组', '业务组', 'BG'),
    legalEntity: level('业务单位', '业务单位', '业务单位', '业务单位', 'BU'),
    role: { legalEntityCeo: 'BU CEO', businessGroupCeo: 'BG CEO', businessGroupCeoProxy: '代理 BG CEO', businessGroupHead: '业务组主管' },
  }),
  th: flatten({
    groupRoot: level('กลุ่ม', 'กลุ่ม', 'กลุ่ม', 'กลุ่ม', 'กลุ่ม'),
    businessGroup: level('กลุ่มธุรกิจ', 'กลุ่มธุรกิจ', 'กลุ่มธุรกิจ', 'กลุ่มธุรกิจ', 'BG'),
    legalEntity: level('หน่วยธุรกิจ', 'หน่วยธุรกิจ', 'หน่วยธุรกิจ', 'หน่วยธุรกิจ', 'BU'),
    role: { legalEntityCeo: 'BU CEO', businessGroupCeo: 'BG CEO', businessGroupCeoProxy: 'ตัวแทน BG CEO', businessGroupHead: 'หัวหน้ากลุ่มธุรกิจ' },
  }),
  vi: flatten({
    groupRoot: level('Tập đoàn', 'Tập đoàn', 'tập đoàn', 'tập đoàn', 'Tập đoàn'),
    businessGroup: level('Nhóm kinh doanh', 'Nhóm kinh doanh', 'nhóm kinh doanh', 'nhóm kinh doanh', 'BG'),
    legalEntity: level('Đơn vị kinh doanh', 'Đơn vị kinh doanh', 'đơn vị kinh doanh', 'đơn vị kinh doanh', 'BU'),
    role: { legalEntityCeo: 'BU CEO', businessGroupCeo: 'BG CEO', businessGroupCeoProxy: 'BG CEO ủy quyền', businessGroupHead: 'Trưởng nhóm kinh doanh' },
  }),
  ta: flatten({
    groupRoot: level('குழுமம்', 'குழுமங்கள்', 'குழுமம்', 'குழுமங்கள்', 'குழுமம்'),
    businessGroup: level('வணிகக் குழு', 'வணிகக் குழுக்கள்', 'வணிகக் குழு', 'வணிகக் குழுக்கள்', 'BG'),
    legalEntity: level('வணிக அலகு', 'வணிக அலகுகள்', 'வணிக அலகு', 'வணிக அலகுகள்', 'BU'),
    role: { legalEntityCeo: 'BU CEO', businessGroupCeo: 'BG CEO', businessGroupCeoProxy: 'பதிலாள் BG CEO', businessGroupHead: 'வணிகக் குழுத் தலைவர்' },
  }),
};

/** Board 3c752416: what the `business_unit` level was called before it became the Business Group, in every language
 *  ("Business Unit", "Unit Perniagaan", "业务单位"…). Importers accept these as column, sheet and field names, so a
 *  file made from an earlier template keeps importing. */
export const EARLIER_BUSINESS_GROUP_NAMES: readonly string[] = [...new Set(locales.flatMap(locale =>
  [PREVIOUS_ORGANISATION_NAMES[locale]['businessGroup.one'], PREVIOUS_ORGANISATION_NAMES[locale]['businessGroup.other']]))];

/** The terms that name a legal entity (a company row) and its head. */
export const LEGAL_ENTITY_TERMS: readonly OrganisationTerm[] = [
  ...ORGANISATION_LEVEL_FORMS.map(form => `legalEntity.${form}` as const), 'role.legalEntityCeo',
];
const LEGAL_ENTITY_TERM_SET: ReadonlySet<OrganisationTerm> = new Set(LEGAL_ENTITY_TERMS);
/** `names` for every term except the legal-entity ones, which come from `legalEntityNames`. Per language. */
function keepLegalEntityNames(names: Record<Locale, OrganisationTerms>, legalEntityNames: Record<Locale, OrganisationTerms>): Record<Locale, OrganisationTerms> {
  return Object.fromEntries(locales.map(locale => [locale, Object.fromEntries(ORGANISATION_TERMS.map(term =>
    [term, (LEGAL_ENTITY_TERM_SET.has(term) ? legalEntityNames : names)[locale][term]]))])) as Record<Locale, OrganisationTerms>;
}

/**
 * Board 3c752416 (owner, 19 Dec 2026): the first step of the decided names. A group of companies (a `business_unit`
 * system label) is now a Business Group (BG) with its BG CEO, BG CEO proxy and Business Group Head, and the top level
 * Rewards shows above it is the Group, so no two levels read "Business Group". Every term takes
 * `DECIDED_ORGANISATION_NAMES`, except a legal entity and its head, which keep `PREVIOUS_ORGANISATION_NAMES`
 * ("Company", "Company CEO"): renaming a company to a Business Unit is board 0364a272, not approved yet, which will
 * point `ORGANISATION_NAME_DEFAULTS` at `DECIDED_ORGANISATION_NAMES` itself.
 *
 * scripts/organisation-names/filled-catalog.mjs reads this definition from the source; keep its shape.
 */
export const BUSINESS_GROUP_ORGANISATION_NAMES: Record<Locale, OrganisationTerms> = keepLegalEntityNames(DECIDED_ORGANISATION_NAMES, PREVIOUS_ORGANISATION_NAMES);

/**
 * What an installation shows when a tenant changed nothing: the business-group step of board 3c752416. The final
 * part of board 0364a272 points this at `DECIDED_ORGANISATION_NAMES`, a one-line change.
 */
export const ORGANISATION_NAME_DEFAULTS: Record<Locale, OrganisationTerms> = BUSINESS_GROUP_ORGANISATION_NAMES;

/**
 * While false, the Organisation names page is read-only. Screens move onto tokens in parts; an administrator who
 * renamed a level before every part landed would see the new name on converted screens and the old one elsewhere.
 * The final part sets this true together with the new defaults.
 */
export const ORGANISATION_NAMES_EDITABLE = false;

/* ─── The stored value ─────────────────────────────────────────────────────────────────────────────────────────── */

/** The setting as stored: only the forms an administrator changed, per language. `revision` is the optimistic-save
 *  token: a save names the revision it started from, and a save from a stale page is refused. */
export type OrganisationNamesSetting = {
  version: 1;
  revision: string;
  names: Partial<Record<Locale, Partial<OrganisationTerms>>>;
};
export const EMPTY_ORGANISATION_NAMES: OrganisationNamesSetting = {
  version: 1, revision: '00000000-0000-0000-0000-000000000000', names: {},
};
export const ORGANISATION_NAME_MAX_LENGTH = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A name is one line of plain text: no catalog syntax (`{`, `}`, `[[`, `]]`, `<`, `>`) and no control characters,
 *  so a stored name can never inject an ICU argument, a rich-text tag or another token into a message. */
export function isValidOrganisationName(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed !== value || value.length > ORGANISATION_NAME_MAX_LENGTH) return false;
  return !/[{}<>\u0000-\u001f\u007f]|\[\[|\]\]/.test(value);
}

export function isOrganisationNamesSetting(raw: unknown): raw is OrganisationNamesSetting {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const value = raw as Record<string, unknown>;
  if (Object.keys(value).length !== 3 || value.version !== 1 || typeof value.revision !== 'string' || !UUID.test(value.revision)) return false;
  const names = value.names;
  if (!names || typeof names !== 'object' || Array.isArray(names)) return false;
  return Object.entries(names).every(([locale, terms]) =>
    (locales as readonly string[]).includes(locale) && !!terms && typeof terms === 'object' && !Array.isArray(terms)
    && Object.entries(terms).every(([term, name]) => isOrganisationTerm(term) && isValidOrganisationName(name)));
}

/** The stored overrides, or none when the value is absent or not a shape this build reads. */
export function organisationNameOverrides(raw: unknown): OrganisationNamesSetting {
  return isOrganisationNamesSetting(raw) ? raw : EMPTY_ORGANISATION_NAMES;
}

/** Every term for one language: the tenant's override where there is one, the installation default otherwise. */
export function resolveOrganisationTerms(raw: unknown, locale: Locale): OrganisationTerms {
  const overrides = organisationNameOverrides(raw).names[locale] ?? {};
  return { ...ORGANISATION_NAME_DEFAULTS[locale], ...overrides };
}

/** The overrides for one language only: what the client provider needs, a few hundred bytes at most. */
export function organisationNameOverridesFor(raw: unknown, locale: Locale): Partial<OrganisationTerms> {
  return { ...(organisationNameOverrides(raw).names[locale] ?? {}) };
}

/** A stable key for a set of terms, for caches keyed by (locale, names). */
export function organisationTermsKey(overrides: Partial<OrganisationTerms>): string {
  return ORGANISATION_TERMS.filter(term => overrides[term] !== undefined).map(term => `${term}=${overrides[term]}`).join('\u0001');
}

/* ─── Filling tokens ───────────────────────────────────────────────────────────────────────────────────────────── */

/** One string with its tokens replaced. A string without `[[` is returned as is, so the common case costs one scan. */
export function fillOrganisationTerms(text: string, terms: OrganisationTerms): string {
  if (!text.includes('[[')) return text;
  return text.replace(TOKEN, (whole, name: string) => (isOrganisationTerm(name) ? terms[name] : whole));
}

type Catalog = { [key: string]: unknown };
/** A whole catalog with every token replaced. Returns new objects only along paths that changed. */
export function fillOrganisationCatalog<T>(catalog: T, terms: OrganisationTerms): T {
  const walk = (node: unknown): unknown => {
    if (typeof node === 'string') return fillOrganisationTerms(node, terms);
    if (!node || typeof node !== 'object' || Array.isArray(node)) return node;
    let changed: Catalog | null = null;
    for (const [key, value] of Object.entries(node as Catalog)) {
      const next = walk(value);
      if (next !== value) (changed ??= { ...(node as Catalog) })[key] = next;
    }
    return changed ?? node;
  };
  return walk(catalog) as T;
}
