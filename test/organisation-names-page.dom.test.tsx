/**
 * Board 0364a272 — System Configuration › Organisation names, rendered in English and Malay: the levels top down,
 * the default names as placeholders, a tenant's own name as the value, and who may save.
 */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

const state = vi.hoisted(() => ({ stored: undefined as unknown, editable: false }));
vi.mock('../core/entitlements', () => ({ getSetting: () => state.stored }));
vi.mock('../db/client', () => ({ withTenant: vi.fn() }));
vi.mock('../db/events', () => ({ appendEvent: vi.fn(), actorOf: vi.fn() }));
vi.mock('../core/tenant-settings', () => ({ setTenantSetting: vi.fn() }));
vi.mock('../app/admin/settings/organisation-names/actions', () => ({ saveOrganisationNamesAction: vi.fn() }));
vi.mock('../lib/organisation-names', async importOriginal => {
  const actual = await importOriginal<typeof import('../lib/organisation-names')>();
  return { ...actual, get ORGANISATION_NAMES_EDITABLE() { return state.editable; } };
});

import { messagesForLocale } from '../i18n/catalogs';
import { organisationNamesView } from '../core/organisation-names';
import { OrganisationNamesForm } from '../app/admin/settings/organisation-names/names-form';
import type { Locale } from '../i18n/config';

const groupAdmin = { tenantId: 't', userId: 'u', roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: null }] } as never;
const companyAdmin = { tenantId: 't', userId: 'u', roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: 'c' }] } as never;

async function show(locale: Locale, session: never) {
  const messages = await messagesForLocale(locale);
  render(<NextIntlClientProvider locale={locale} messages={messages}><OrganisationNamesForm view={organisationNamesView(session)}/></NextIntlClientProvider>);
  return messages.organisationNames;
}

beforeEach(() => { cleanup(); state.stored = undefined; state.editable = false; });

describe('Organisation names page', () => {
  it('shows the three levels and the role titles in English, defaults as placeholders', async () => {
    state.stored = { version: 1, revision: '11111111-1111-4111-8111-111111111111', names: { en: { 'role.legalEntityCeo': 'Entity CEO' } } };
    const t = await show('en', groupAdmin);
    const english = screen.getByText('English').closest('details')!;
    expect(english).toHaveAttribute('open');
    for (const title of [t.levels.groupRoot.title, t.levels.businessGroup.title, t.levels.legalEntity.title, t.roles.title])
      expect(within(english).getByRole('group', { name: title })).toBeInTheDocument();
    const legalEntity = within(english).getByRole('group', { name: t.levels.legalEntity.title });
    expect(within(legalEntity).getByLabelText(t.forms.one)).toHaveAttribute('placeholder', 'Company');
    expect(within(legalEntity).getByLabelText(t.forms.other)).toHaveAttribute('placeholder', 'Companies');
    const roles = within(english).getByRole('group', { name: t.roles.title });
    expect(within(roles).getByLabelText(t.roles.legalEntityCeo)).toHaveValue('Entity CEO');
    expect(within(roles).getByLabelText(t.roles.businessGroupCeo)).toHaveAttribute('placeholder', 'BG CEO');
  });

  it('renders in Malay with the Malay default names', async () => {
    const t = await show('ms', groupAdmin);
    expect(t.title).toBe('Nama organisasi');
    const malay = screen.getByText('Bahasa Melayu').closest('details')!;
    const legalEntity = within(malay).getByRole('group', { name: t.levels.legalEntity.title });
    expect(within(legalEntity).getByLabelText(t.forms.one)).toHaveAttribute('placeholder', 'Syarikat');
    const businessGroup = within(malay).getByRole('group', { name: t.levels.businessGroup.title });
    expect(within(businessGroup).getByLabelText(t.forms.one)).toHaveAttribute('placeholder', 'Kumpulan Perniagaan');
    expect(within(businessGroup).getByLabelText(t.forms.one)).toHaveAttribute('lang', 'ms');
  });

  it('is read-only until every module reads its names from here, with no save button', async () => {
    const t = await show('en', groupAdmin);
    expect(screen.getByRole('note')).toHaveTextContent(t.readOnly);
    expect(screen.queryByRole('button', { name: t.save })).toBeNull();
    for (const input of screen.getAllByRole('textbox')) expect(input).toBeDisabled();
  });

  it('lets a full-group administrator save once editable, and shows a company administrator the names only', async () => {
    state.editable = true;
    const t = await show('en', groupAdmin);
    expect(screen.getByRole('button', { name: t.save })).toBeEnabled();
    expect(screen.queryByRole('note')).toBeNull();
    cleanup();
    await show('en', companyAdmin);
    expect(screen.getByRole('note')).toHaveTextContent(t.viewOnly);
    expect(screen.queryByRole('button', { name: t.save })).toBeNull();
  });
});
