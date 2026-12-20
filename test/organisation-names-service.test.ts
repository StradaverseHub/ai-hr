/**
 * Board 0364a272 — the Organisation names service against the real database: who may save, the optimistic revision,
 * the Activity entry, tenant isolation, and that a save changes nothing but the names.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const flags = vi.hoisted(() => ({ editable: true }));
vi.mock('../lib/organisation-names', async importOriginal => {
  const actual = await importOriginal<typeof import('../lib/organisation-names')>();
  return { ...actual, get ORGANISATION_NAMES_EDITABLE() { return flags.editable; } };
});

import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { OrganisationNamesError, organisationNamesView, saveOrganisationNames } from '../core/organisation-names';
import { EMPTY_ORGANISATION_NAMES, ORGANISATION_NAME_DEFAULTS, resolveOrganisationTerms } from '../lib/organisation-names';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

let base: Base;
beforeAll(migrateTestDb);
beforeEach(async () => { flags.editable = true; await resetDb(); base = await seedBase(); });
afterAll(closeAll);

// seedBase installs a group-wide hr_admin assignment for the admin user; the grant mirrors it in the session.
const groupCtx = async (): Promise<SessionContext> => ({ ...(await entitledCtx(base)), grants: [{ role: 'hr_admin', companyId: null }] });
const companyAdminCtx = async (): Promise<SessionContext> => ({ ...(await entitledCtx(base)), grants: [{ role: 'hr_admin', companyId: base.companyId }] });
const employeeCtx = async (): Promise<SessionContext> => ({ ...(await entitledCtx(base, ['employee'])), grants: [] });

const storedRow = async () => (await owner.db.select().from(schema.tenantSetting)
  .where(and(eq(schema.tenantSetting.tenantId, base.tenantId), eq(schema.tenantSetting.key, 'organisation.names'))))[0] ?? null;
const nameEvents = async () => owner.db.select().from(schema.domainEvent)
  .where(and(eq(schema.domainEvent.tenantId, base.tenantId), eq(schema.domainEvent.eventType, 'organisation-names.changed')));
/** Everything a rename must leave alone: companies (names, codes, parents), labels and role assignments. */
const organisationFacts = async () => ({
  companies: await owner.db.select().from(schema.company).where(eq(schema.company.tenantId, base.tenantId)).orderBy(schema.company.id),
  businessUnitLabels: await owner.db.select().from(schema.businessUnit).where(eq(schema.businessUnit.tenantId, base.tenantId)).orderBy(schema.businessUnit.id),
  roles: await owner.db.select().from(schema.roleAssignment).where(eq(schema.roleAssignment.tenantId, base.tenantId)).orderBy(schema.roleAssignment.id),
});


describe('Organisation names: reading', () => {
  it('falls back to the default names (board 3c752416: Business Group, Company) when the tenant stored none', async () => {
    const view = organisationNamesView(await groupCtx());
    expect(view.revision).toBe(EMPTY_ORGANISATION_NAMES.revision);
    const english = view.languages.find(language => language.locale === 'en')!;
    expect(english.terms.find(entry => entry.term === 'legalEntity.one')).toEqual({ term: 'legalEntity.one', defaultName: 'Company', name: null });
    expect(english.terms.find(entry => entry.term === 'role.businessGroupCeo')).toMatchObject({ defaultName: 'BG CEO', name: null });
    expect(resolveOrganisationTerms(undefined, 'ms')).toEqual(ORGANISATION_NAME_DEFAULTS.ms);
  });
  it('lets a company-scoped administrator view but not edit, and refuses everyone else', async () => {
    const employee = await employeeCtx();
    expect(organisationNamesView(await companyAdminCtx()).canEdit).toBe(false);
    expect(organisationNamesView(await groupCtx()).canEdit).toBe(true);
    expect(() => organisationNamesView(employee)).toThrow(OrganisationNamesError);
  });
});

describe('Organisation names: saving', () => {
  it('saves only the changed names, records old and new in Activity, and changes no organisation data', async () => {
    const before = await organisationFacts();
    const saved = await saveOrganisationNames(await groupCtx(), {
      revision: EMPTY_ORGANISATION_NAMES.revision,
      names: { en: { 'legalEntity.one': 'Business Unit', 'legalEntity.other': ' Business  Units ', 'businessGroup.one': '' }, ms: { 'legalEntity.one': 'Syarikat' } },
    });
    expect(saved.changed).toBe(2);
    const row = await storedRow();
    expect(row?.source).toBe('customer');
    // The Malay entry equals its default and the blank English entry means "default": neither is stored.
    expect(row?.value).toEqual({ version: 1, revision: saved.revision, names: { en: { 'legalEntity.one': 'Business Unit', 'legalEntity.other': 'Business Units' } } });
    const [event] = await nameEvents();
    expect(event.actorId).toBe(base.adminUserId);
    expect(event.payload).toEqual({
      revision: saved.revision, previousRevision: EMPTY_ORGANISATION_NAMES.revision,
      before: { 'en.legalEntity.one': 'Company', 'en.legalEntity.other': 'Companies' },
      after: { 'en.legalEntity.one': 'Business Unit', 'en.legalEntity.other': 'Business Units' },
    });
    expect(await organisationFacts()).toEqual(before);
    // The next session's snapshot carries the names: every screen reads them from there.
    expect(resolveOrganisationTerms((await entitledCtx(base)).entitlements!.settings['organisation.names'], 'en')['legalEntity.one']).toBe('Business Unit');
  });

  it('refuses a save started from an older revision instead of undoing the other change', async () => {
    const first = await saveOrganisationNames(await groupCtx(), { revision: EMPTY_ORGANISATION_NAMES.revision, names: { en: { 'role.legalEntityCeo': 'BU CEO' } } });
    await expect(saveOrganisationNames(await groupCtx(), { revision: EMPTY_ORGANISATION_NAMES.revision, names: { en: { 'role.legalEntityCeo': 'Entity CEO' } } }))
      .rejects.toMatchObject({ reason: 'stale' });
    expect((await storedRow())?.value).toMatchObject({ revision: first.revision, names: { en: { 'role.legalEntityCeo': 'BU CEO' } } });
    expect(await nameEvents()).toHaveLength(1);
  });

  it('refuses company-scoped administrators, non-administrators and revoked group authority, writing nothing', async () => {
    const attempt = { revision: EMPTY_ORGANISATION_NAMES.revision, names: { en: { 'legalEntity.one': 'Entity' } } };
    await expect(saveOrganisationNames(await companyAdminCtx(), attempt)).rejects.toMatchObject({ reason: 'not_group_admin' });
    await expect(saveOrganisationNames(await employeeCtx(), attempt)).rejects.toMatchObject({ reason: 'not_admin' });
    const stale = await groupCtx();
    await owner.db.delete(schema.roleAssignment).where(and(eq(schema.roleAssignment.tenantId, base.tenantId), eq(schema.roleAssignment.appUserId, base.adminUserId)));
    await expect(saveOrganisationNames(stale, attempt)).rejects.toThrow();
    expect(await storedRow()).toBeNull();
    expect(await nameEvents()).toHaveLength(0);
  });

  it('refuses names that could inject catalog syntax, and saves nothing while the page is read-only', async () => {
    for (const bad of ['{name}', '<b>x</b>', '[[legalEntity.one]]', 'a\nb', 'x'.repeat(61)])
      await expect(saveOrganisationNames(await groupCtx(), { revision: EMPTY_ORGANISATION_NAMES.revision, names: { en: { 'legalEntity.one': bad } } }))
        .rejects.toMatchObject({ reason: 'invalid' });
    await expect(saveOrganisationNames(await groupCtx(), { revision: EMPTY_ORGANISATION_NAMES.revision, names: { en: { 'nope.one': 'X' } } }))
      .rejects.toMatchObject({ reason: 'invalid' });
    flags.editable = false;
    await expect(saveOrganisationNames(await groupCtx(), { revision: EMPTY_ORGANISATION_NAMES.revision, names: { en: { 'legalEntity.one': 'Entity' } } }))
      .rejects.toMatchObject({ reason: 'read_only' });
    expect(await storedRow()).toBeNull();
  });

  it('keeps one tenant’s names invisible to another tenant', async () => {
    await saveOrganisationNames(await groupCtx(), { revision: EMPTY_ORGANISATION_NAMES.revision, names: { en: { 'legalEntity.one': 'Entity' } } });
    const own = await withTenant(await groupCtx(), tx => tx.execute(sql`select tenant_id from tenant_setting where key = 'organisation.names'`));
    expect(own).toHaveLength(1);
    const foreign: SessionContext = { ...(await groupCtx()), tenantId: randomUUID() };
    const seen = await withTenant(foreign, tx => tx.execute(sql`select tenant_id from tenant_setting where key = 'organisation.names'`)).catch(() => []);
    expect(seen).toEqual([]);
  });
});
