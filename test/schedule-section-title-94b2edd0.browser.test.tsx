/** Staging, 23 December 2026 (94b2edd0): a link to a Schedule Group section scrolled its title behind the pinned page
 *  header. Real browser and the app's own CSS, with the page's own header and tabs; names are examples only. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup, render, screen } from '@testing-library/react';
import { PageHeader } from '../components/ui';
import { ScheduleGroupTabs } from '../components/schedule-group-tabs';
import '../app/globals.css';
import '../app/atelier.css';

vi.mock('next/navigation', () => ({ usePathname: () => '/admin/attendance/schedule/example', useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }));

const address = window.location.href;
afterEach(async () => {
  cleanup();
  window.history.replaceState(null, '', address);
  document.documentElement.removeAttribute('data-ui-theme');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});

async function open(theme: 'classic' | 'atelier', width: number, id: 'attendance' | 'overtime') {
  await page.viewport(width, 844);
  document.body.style.margin = '0';
  document.documentElement.setAttribute('data-ui-theme', theme);
  const body = (title: string) => <><div><h2>{title}</h2></div><div style={{ height: '2400px' }} /></>;
  render(
    <main data-testid="main" style={{ height: '640px', overflowY: 'auto' }}>
      <div className="w-full min-w-0 space-y-6">
        <PageHeader title="View Schedule" description="Example group" back={{ href: '/admin/attendance/schedule', label: 'Back to Schedule' }} actions={<a href="#edit">Edit this Schedule Group</a>} />
        <ScheduleGroupTabs initial={id} ariaLabel="Sections" tabs={[
          { id: 'general', label: 'General', body: body('General title') },
          { id: 'attendance', label: 'Attendance', body: body('Attendance title') },
          { id: 'overtime', label: 'Overtime', body: body('Overtime title') },
        ]} />
      </div>
    </main>,
  );
  const main = screen.getByTestId('main');
  // What the browser does for an address that ends in #section-…
  document.getElementById(`section-${id}`)!.scrollIntoView({ block: 'start' });
  await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
  const box = (element: Element) => element.getBoundingClientRect();
  return {
    main,
    header: main.querySelector('[data-page-header]')!,
    headerBox: box(main.querySelector('[data-page-header]')!),
    tabs: box(screen.getByRole('tablist')),
    title: box(screen.getByRole('heading', { name: id === 'overtime' ? 'Overtime title' : 'Attendance title' })),
  };
}

describe('a link to a Schedule Group section', () => {
  it.each([
    ['classic', 1280, 'overtime'], ['atelier', 1280, 'overtime'], ['atelier', 1280, 'attendance'], ['atelier', 700, 'overtime'],
  ] as const)('%s at %ipx, %s: the title and the tab row stand clear of the pinned header', async (theme, width, id) => {
    const { header, headerBox, tabs, title } = await open(theme, width, id);
    expect(getComputedStyle(header).position, 'the header is pinned at this width').toBe('sticky');
    expect(tabs.top).toBeGreaterThanOrEqual(headerBox.bottom - 0.5);
    expect(title.top).toBeGreaterThanOrEqual(tabs.bottom);
    expect(title.bottom, 'and the title is on the screen').toBeLessThanOrEqual(640);
  });

  it('on a phone, where the header is not pinned, the section comes to the top as before', async () => {
    const { main, header, title } = await open('atelier', 390, 'overtime');
    expect(getComputedStyle(header).position).not.toBe('sticky');
    expect(main.scrollTop).toBeGreaterThan(0);
    expect(title.top).toBeGreaterThanOrEqual(main.getBoundingClientRect().top - 0.5);
    expect(title.top).toBeLessThan(120);
  });
});
