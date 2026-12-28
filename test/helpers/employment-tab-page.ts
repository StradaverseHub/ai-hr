/**
 * The real employee page and its Movement pages, called as the async server components they are and drawn by React's own
 * server renderer. The test file that uses this holds the `vi.mock` calls (session, next/navigation, the English words);
 * see test/employment-tab-14ea8ebd.test.ts and test/organisation-assignment-page-f15cbbcc.test.ts.
 */
import { sql } from 'drizzle-orm';
import type { ReactNode } from 'react';
import { renderToReadableStream } from 'react-dom/server';
// @ts-expect-error -- jsdom has no bundled types and @types/jsdom is not installed
import * as jsdomModule from 'jsdom';
import { expect } from 'vitest';
import EmployeePage from '../../app/admin/personnel/[employmentId]/page';
import { PersonnelMovementPage } from '../../app/admin/personnel/[employmentId]/movement/movement-page';
import { previewAccessConfiguration, saveAccessConfiguration } from '../../core/access-configuration';
import { accessConfigurationStore } from '../../core/access-configuration-store';
import { workforceEmploymentAccess } from '../../core/workforce-access';
import { withTenant, type SessionContext } from '../../db/client';
import { createAppUser, owner, type Base } from '../harness';

const { JSDOM } = jsdomModule as unknown as { JSDOM: new (html: string) => { window: Window & typeof globalThis } };

export const words = (node: Element | null | undefined) => (node?.textContent ?? '').replace(/\s+/g, ' ').trim();

export async function draw(tree: ReactNode): Promise<Document> {
  const stream = await renderToReadableStream(tree, { onError: (error) => void console.error(error) });
  await stream.allReady;
  return new JSDOM(await new Response(stream).text()).window.document;
}

/** Opens a link of the page the way the router would, as the person in the session. "Page not found" throws. */
export async function open(href: string): Promise<Document> {
  const url = new URL(href, 'https://hr.example.test');
  const search = Object.fromEntries(url.searchParams);
  const [, employmentId, mode, movementId] = /^\/admin\/personnel\/([0-9a-f-]{36})(?:\/movement\/([a-z-]+)(?:\/([0-9a-f-]{36}))?)?$/.exec(url.pathname) ?? [];
  if (!employmentId) throw new Error(`This test does not know the page behind ${href}`);
  return draw(mode ? await PersonnelMovementPage({ employmentId, mode, movementId, search })
    : await EmployeePage({ params: Promise.resolve({ employmentId }), searchParams: Promise.resolve(search) } as never));
}

export async function everyLinkOpens(links: string[]) {
  expect(links.length).toBeGreaterThan(1);
  for (const href of links) {
    const doc = await open(href).catch((cause) => { throw new Error(`The link ${href} does not open for the person it is shown to`, { cause }); });
    expect(words(doc.querySelector('h1')), href).not.toBe('');
  }
}

/** The Employment tab of one employee, as the person in the session sees it. */
export async function employmentTab(employmentId: string, more: Record<string, string> = {}) {
  const doc = await draw(await EmployeePage({ params: Promise.resolve({ employmentId }), searchParams: Promise.resolve({ tab: 'job', ...more }) } as never));
  const panel = doc.querySelector('[data-tabpanel="job"]');
  if (!panel) throw new Error('The Employment tab was not drawn');
  const section = (name: string) => words([...panel.querySelectorAll('#section-employment-info h3')].find((heading) => words(heading) === name)?.closest('section'));
  return { panel, section, links: [...new Set([...panel.querySelectorAll('a[href]')].map((link) => link.getAttribute('href')!))] };
}

/** HR for every company who may see this employee and may not change them, by the installation's own access settings. */
export async function asViewOnlyHr(p: { b: Base; ctx: SessionContext; session: { s: unknown }; employmentId: string; viewerPersonId: string }, work: () => Promise<void>) {
  const { b, ctx, session, employmentId, viewerPersonId: personId } = p;
  const viewOnly: SessionContext = { ...ctx, userId: await createAppUser(b.tenantId, personId, 'hr_admin'), personId, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: null }] };
  const groupAdmin: SessionContext = { ...ctx, grants: [{ role: 'hr_admin', companyId: null }] };
  // Installation-wide catalogue row that survives resetDb: put back whatever happens.
  const [capability] = await owner.db.execute<{ supported: boolean; bindings: unknown }>(sql`select supported, bindings from access_capability where id = 'workforce.maintain'`);
  const before = session.s;
  try {
    await owner.db.execute(sql`update access_capability set supported = true, bindings = '[{"owner":"draft-workforce-consumer-fixture","operation":"maintain"}]'::jsonb where id = 'workforce.maintain'`);
    const current = await withTenant(groupAdmin, (tx) => accessConfigurationStore.loadCurrent(tx, groupAdmin));
    const edit = { expectedRevision: current.snapshot.revision, command: { kind: 'setOverride' as const, userId: viewOnly.userId!, capabilityId: 'workforce.maintain', companyId: b.companyId, effect: 'deny' as const } };
    const preview = await previewAccessConfiguration(groupAdmin, edit, accessConfigurationStore);
    await saveAccessConfiguration(groupAdmin, { ...edit, previewFingerprint: preview.fingerprint }, accessConfigurationStore);
    expect([await workforceEmploymentAccess(viewOnly, employmentId, 'view'), await workforceEmploymentAccess(viewOnly, employmentId, 'maintain')]).toEqual([true, false]);
    session.s = viewOnly;
    await work();
  } finally {
    session.s = before;
    await owner.db.execute(sql`update access_capability set supported = ${capability.supported}, bindings = ${JSON.stringify(capability.bindings)}::jsonb where id = 'workforce.maintain'`);
  }
}
