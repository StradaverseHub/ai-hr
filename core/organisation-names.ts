/**
 * Board 0364a272 — the Organisation names service: the one writer of `organisation.names` and the reader behind the
 * System Configuration › Organisation names page.
 *
 * OWNER. The names are a catalogued tenant setting (packs/catalog.ts), so they reuse tenant_setting's row security,
 * its group-admin write policy (0313 `tenant_setting_write`) and the per-request entitlement snapshot every screen
 * already reads. No table and no read of its own: a page render costs nothing extra.
 *
 * AUTHORITY. Viewing needs an administrator (`isAdmin`). Saving needs a full-group administrator, the same rule the
 * write policy enforces, because a name shows on every company's screens and a company-scoped administrator would
 * be renaming companies they do not administer. `setTenantSetting` re-checks `app.is_group_admin()` inside the
 * transaction, so a stale session cannot save.
 *
 * WORDS ONLY. Nothing here reads or writes a company, a label, a role code, a grant, a route or a figure.
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { withTenant, type SessionContext } from '../db/client';
import { actorOf, appendEvent } from '../db/events';
import { locales, type Locale } from '../i18n/config';
import { isAdmin, isGroupAdmin } from '../lib/authz-model';
import {
  EMPTY_ORGANISATION_NAMES,
  isValidOrganisationName,
  ORGANISATION_NAME_DEFAULTS,
  ORGANISATION_NAMES_EDITABLE,
  ORGANISATION_NAMES_KEY,
  ORGANISATION_TERMS,
  organisationNameOverrides,
  type OrganisationNamesSetting,
  type OrganisationTerm,
  type OrganisationTerms,
} from '../lib/organisation-names';
import { getSetting } from './entitlements';
import { setTenantSetting } from './tenant-settings';

export class OrganisationNamesError extends Error {
  constructor(public readonly reason: 'not_admin' | 'not_group_admin' | 'read_only' | 'stale' | 'invalid') {
    super(`organisation-names:${reason}`);
    this.name = 'OrganisationNamesError';
  }
}

export type OrganisationNamesView = {
  revision: string;
  canEdit: boolean;
  editable: boolean;
  /** Per language: the default and the tenant's own name (null when it keeps the default) for every term. */
  languages: { locale: Locale; terms: { term: OrganisationTerm; defaultName: string; name: string | null }[] }[];
};

/** The page's read. From the session snapshot; refuses a viewer who is not an administrator. */
export function organisationNamesView(ctx: SessionContext): OrganisationNamesView {
  if (!isAdmin(ctx)) throw new OrganisationNamesError('not_admin');
  const stored = organisationNameOverrides(getSetting(ctx, 'organisation.names'));
  return {
    revision: stored.revision,
    canEdit: isGroupAdmin(ctx),
    editable: ORGANISATION_NAMES_EDITABLE,
    languages: locales.map(locale => ({
      locale,
      terms: ORGANISATION_TERMS.map(term => ({
        term,
        defaultName: ORGANISATION_NAME_DEFAULTS[locale][term],
        name: stored.names[locale]?.[term] ?? null,
      })),
    })),
  };
}

export type OrganisationNameChange = { locale: Locale; term: OrganisationTerm; from: string; to: string };

/**
 * What a save would store: only the names that differ from the language's default, each trimmed and validated. A
 * blank entry means "use the default". Throws `invalid` on any name that is not one plain line.
 */
export function normaliseOrganisationNames(
  input: Partial<Record<string, Partial<Record<string, string>>>>,
  defaults: Record<Locale, OrganisationTerms> = ORGANISATION_NAME_DEFAULTS,
): OrganisationNamesSetting['names'] {
  const names: OrganisationNamesSetting['names'] = {};
  for (const [locale, terms] of Object.entries(input)) {
    if (!(locales as readonly string[]).includes(locale) || !terms) throw new OrganisationNamesError('invalid');
    const own: Partial<OrganisationTerms> = {};
    for (const [term, raw] of Object.entries(terms)) {
      if (!(ORGANISATION_TERMS as readonly string[]).includes(term)) throw new OrganisationNamesError('invalid');
      // Spaces and tabs collapse; a line break stays and is refused below (each name is one line).
      const value = String(raw ?? '').trim().replace(/[ \t\u00a0]+/g, ' ');
      if (!value || value === defaults[locale as Locale][term as OrganisationTerm]) continue;
      if (!isValidOrganisationName(value)) throw new OrganisationNamesError('invalid');
      own[term as OrganisationTerm] = value;
    }
    if (Object.keys(own).length) names[locale as Locale] = own;
  }
  return names;
}

/** Every name whose shown value changes, in a stable order: what the Activity entry records. */
export function organisationNameChanges(
  before: OrganisationNamesSetting['names'],
  after: OrganisationNamesSetting['names'],
  defaults: Record<Locale, OrganisationTerms> = ORGANISATION_NAME_DEFAULTS,
): OrganisationNameChange[] {
  const changes: OrganisationNameChange[] = [];
  for (const locale of locales) for (const term of ORGANISATION_TERMS) {
    const from = before[locale]?.[term] ?? defaults[locale][term];
    const to = after[locale]?.[term] ?? defaults[locale][term];
    if (from !== to) changes.push({ locale, term, from, to });
  }
  return changes;
}

/**
 * Save the tenant's names. `revision` is the revision the page was drawn from: a save from a page another
 * administrator has since saved over is refused as `stale` rather than silently undoing their change.
 *
 * One transaction holds the authorization, the revision check, the write and the Activity entry. The tenant-scoped
 * advisory lock serialises two saves of the same tenant, including the very first, when no row exists to lock.
 */
export async function saveOrganisationNames(
  ctx: SessionContext,
  input: { revision: string; names: Partial<Record<string, Partial<Record<string, string>>>> },
): Promise<{ changed: number; revision: string }> {
  if (!isAdmin(ctx)) throw new OrganisationNamesError('not_admin');
  if (!isGroupAdmin(ctx)) throw new OrganisationNamesError('not_group_admin');
  if (!ORGANISATION_NAMES_EDITABLE) throw new OrganisationNamesError('read_only');
  const names = normaliseOrganisationNames(input.names);
  return withTenant(ctx, async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`${ORGANISATION_NAMES_KEY}:${ctx.tenantId}`}, 0))`);
    const [row] = await tx.execute<{ value: unknown }>(sql`
      select value from tenant_setting where tenant_id = ${ctx.tenantId}::uuid and key = ${ORGANISATION_NAMES_KEY}`);
    const current = row ? organisationNameOverrides(row.value) : EMPTY_ORGANISATION_NAMES;
    if (current.revision !== input.revision) throw new OrganisationNamesError('stale');
    const changes = organisationNameChanges(current.names, names);
    if (!changes.length) return { changed: 0, revision: current.revision };
    const next: OrganisationNamesSetting = { version: 1, revision: randomUUID(), names };
    await setTenantSetting(ctx, { key: ORGANISATION_NAMES_KEY, value: next }, tx);
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'organisation-names',
      aggregateId: ctx.tenantId,
      eventType: 'organisation-names.changed',
      actor: actorOf(ctx),
      // `before` / `after` keyed `<language>.<term>` so Activity draws one old → new line per changed name
      // (lib/audit-format.ts structurePayload); the revisions tie the entry to the stored value.
      payload: {
        revision: next.revision, previousRevision: current.revision,
        before: Object.fromEntries(changes.map(change => [`${change.locale}.${change.term}`, change.from])),
        after: Object.fromEntries(changes.map(change => [`${change.locale}.${change.term}`, change.to])),
      },
    });
    return { changed: changes.length, revision: next.revision };
  });
}
