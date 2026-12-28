/**
 * The real employee page and its Movement pages, called as the async server components they are and drawn by React's own
 * server renderer. The test file that uses this holds the `vi.mock` calls (session, next/navigation, the English words);
 * see test/employment-tab-14ea8ebd.test.ts and test/organisation-assignment-page-f15cbbcc.test.ts.
 */
import type { ReactNode } from 'react';
import { renderToReadableStream } from 'react-dom/server';
// @ts-expect-error -- jsdom has no bundled types and @types/jsdom is not installed
import * as jsdomModule from 'jsdom';
import { expect } from 'vitest';
import EmployeePage from '../../app/admin/personnel/[employmentId]/page';
import { PersonnelMovementPage } from '../../app/admin/personnel/[employmentId]/movement/movement-page';

export { asViewOnlyHr } from './view-only-hr';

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
