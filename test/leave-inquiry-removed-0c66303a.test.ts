/**
 * Board 0c66303a — Employee Leave Inquiry is gone, and nothing in the product leads there any more: no menu row, tab, permission
 * column, link, help guide, text or assistant destination. Its two addresses only forward (followed in
 * leave-inquiry-forward-0c66303a-db.test.ts), and its two files are where they moved to (leave-files-0c66303a-db.test.ts).
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import runners from '../deploy/runner-control/catalog.json';
import { formerBalancesHref, formerRecordsHref, leaveHistoryHref, LEAVE_MANAGEMENT_PATH } from '../lib/leave-management-link';
import { MODULE_SUBMENU_REGISTRIES } from '../lib/navigation/module-submenus';
import { REGISTERED_ROUTES, SCREENS } from '../lib/permissions';
import { FORWARD_STUBS, LINKABLE_PAGES, productDestinations } from '../lib/product-context/destinations';
import catalogue from '../lib/system-testing/catalogue.json';
import { listPacks, type ModulePack } from '../packs/registry';
import { LEAVE_ADMIN_DESTINATIONS, LEAVE_SETTINGS_DESTINATIONS } from '../packs/leave';
import '../packs/register-all';

const ROOT = process.cwd();
const read = (file: string) => readFileSync(join(ROOT, file), 'utf8');
const GONE = ['/leave/employee-balances', '/leave/employee-records'] as const;
const LOCALES = ['en', 'ms', 'ta', 'th', 'vi', 'zh'] as const;
const walk = (dir: string, match: RegExp) => readdirSync(join(ROOT, dir), { recursive: true, encoding: 'utf8' }).map((file) => join(dir, file)).filter((file) => match.test(file));
/** Comments may say where something went; code may not lead there. */
const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');

describe('nothing leads to Employee Leave Inquiry', () => {
  it('no menu row in any module, no tab and no permission column', () => {
    const rows = (listPacks('module') as ModulePack[]).flatMap((pack) => [...(pack.navLinks ?? []), ...(pack.navNodes ?? []).flatMap((node) => node.children)]);
    const hrefs = [...rows, ...LEAVE_ADMIN_DESTINATIONS.children, ...LEAVE_SETTINGS_DESTINATIONS, ...MODULE_SUBMENU_REGISTRIES.flatMap((registry) => [...registry.items])]
      .flatMap((row) => [row.href, ...((row as { ownedSubpaths?: readonly string[] }).ownedSubpaths ?? [])]);
    expect(hrefs.length).toBeGreaterThan(60);
    // The two screens its work moved to are in the menu.
    expect(hrefs).toContain(LEAVE_MANAGEMENT_PATH);
    expect(hrefs).toContain('/leave/application-status');
    for (const address of GONE) {
      expect(hrefs, address).not.toContain(address);
      expect(REGISTERED_ROUTES.has(address), address).toBe(false);
    }
    expect(SCREENS.map((screen) => screen.screenKey).filter((key) => /leaveEmployee/.test(key))).toEqual([]);
  });

  it('no destination the assistant may name or link', () => {
    const offered = [...productDestinations().map((d) => d.href.split(/[?#]/)[0]), ...LINKABLE_PAGES.map(([path]) => path)];
    expect(offered).toContain(LEAVE_MANAGEMENT_PATH);
    expect(offered).toContain('/leave/application-status');
    for (const address of GONE) {
      expect(offered, address).not.toContain(address);
      expect(FORWARD_STUBS.has(address), address).toBe(true);
    }
  });

  it('no help guide, in any language, links to one or names one', () => {
    const files = walk('content', /\.md$/);
    expect(files.length).toBeGreaterThan(40);
    for (const file of files) {
      const text = read(file);
      for (const address of GONE) expect(text.includes(address), `${file} links ${address}`).toBe(false);
      expect(text, file).not.toMatch(/Employee Leave Inquiry|Employee Leave Record|\[Employee balances\]/i);
    }
  });

  it('no screen, service or scheduled job', () => {
    const files = ['app', 'components', 'core', 'lib', 'packs'].flatMap((dir) => walk(dir, /\.tsx?$/));
    expect(files.length).toBeGreaterThan(1000);
    const naming = files.filter((file) => { const source = read(file); return GONE.some((address) => source.includes(address)) && GONE.some((address) => code(source).includes(address)); });
    // The page index lists them once, as addresses that only forward.
    expect(naming).toEqual(['lib/product-context/destinations.ts']);
    expect(runners.map((runner) => runner.destination).filter((to) => to !== null && (GONE as readonly string[]).includes(to))).toEqual([]);
    expect(runners.find((runner) => runner.id === 'accrual')?.destination).toBe(LEAVE_MANAGEMENT_PATH);
  });

  it('no test case HR is given to run by hand', () => {
    for (const entry of catalogue.entries) {
      expect(entry.definition.screenKeys.filter((key) => !SCREENS.some((screen) => screen.screenKey === key)), entry.semanticId).toEqual([]);
      expect(JSON.stringify(entry.definition), entry.semanticId).not.toMatch(/Leave Inquiry|Leave balances Inquiry/);
      for (const source of entry.sources) expect(existsSync(join(ROOT, source)), `${entry.semanticId}: ${source}`).toBe(true);
    }
  });

  it.each(LOCALES)('no text in %s', (locale) => {
    const messages = JSON.parse(read(`messages/${locale}.json`));
    expect(messages.nav.leaveManagement.trim()).not.toBe('');
    expect(Object.keys(messages.nav)).not.toContain('employeeLeaveInquiry');
    expect(Object.keys(messages.admin.users.screen).filter((key) => /^leaveEmployee/.test(key))).toEqual([]);
    expect(Object.keys(messages.leave)).not.toContain('inquiryMovedToTracker');
    for (const key of ['navLabel', 'employeeBalances', 'employeeLeaveRecord', 'balancesTitle', 'recordsTitle', 'panelHide', 'panelShow', 'takenRecordsLink', 'fullScreen', 'resetInquiry'])
      expect(Object.keys(messages.leave.inquiry), key).not.toContain(key);
    // The carry forward import ends on a link to the screen that shows the balances now, by that screen's own name.
    const name = messages.nav.leaveManagement as string, link = messages.admin.leaveBfImport.viewBalances as string;
    expect(link.includes(name), link).toBe(true);
  });

  it('only the two forwarding pages and the two files are left at the old addresses', () => {
    for (const [address, helper] of [[GONE[0], 'formerBalancesHref'], [GONE[1], 'formerRecordsHref']] as const) {
      expect(walk(`app${address}`, /\.tsx?$/).sort()).toEqual([`app${address}/export/route.ts`, `app${address}/page.tsx`]);
      expect(code(read(`app${address}/page.tsx`)).replace(/\s+/g, ' ')).toContain(`redirect(${helper}(await searchParams));`);
    }
    for (const file of ['leave-inquiry-nav.tsx', 'inquiry-tab-link.tsx', 'inquiry-scope-summary.tsx', 'inquiry-table.module.css', 'table-fullscreen.tsx'])
      expect(existsSync(join(ROOT, 'components/leave', file)), file).toBe(false);
  });
});

describe('the addresses that replace it', () => {
  const emp = '5ad0c6a2-4a8e-4c1e-9d55-0f6f2b7f9a10', id = '7be1d7b3-5b9f-4d2f-8e66-1a7a3c8a0b21';
  it('Leave History of one employee, of a leave type, of the year of a date, and with an application open', () => {
    expect(leaveHistoryHref(emp)).toBe(`/admin/leave-config/leave-management?emp=${emp}&tab=history`);
    expect(leaveHistoryHref(emp, { type: id, on: '2026-12-31' })).toBe(`/admin/leave-config/leave-management?emp=${emp}&tab=history&type=${id}&year=2026`);
    expect(leaveHistoryHref(emp, { on: '2027-01-01', open: id })).toBe(`/admin/leave-config/leave-management?emp=${emp}&tab=history&year=2027&open=${id}`);
    expect(leaveHistoryHref(emp, { open: 'a&tab=x' }), 'a value cannot add to the address').toBe(`/admin/leave-config/leave-management?emp=${emp}&tab=history&open=a%26tab%3Dx`);
  });
  it('a former address keeps the employee only when it names one', () => {
    expect([formerBalancesHref({ emp }), formerRecordsHref({ emp })]).toEqual([`/admin/leave-config/leave-management?emp=${emp}`, `/admin/leave-config/leave-management?emp=${emp}&tab=history`]);
    expect(formerBalancesHref({ emp: emp.toUpperCase() })).toBe(`/admin/leave-config/leave-management?emp=${emp.toUpperCase()}`);
    for (const wrong of [undefined, '', 'all', `${emp}x`, ` ${emp}`, `${emp}&tab=x`, [emp]])
      expect([formerBalancesHref({ emp: wrong }), formerRecordsHref({ emp: wrong })], String(wrong)).toEqual(['/admin/leave-config/leave-management', '/leave/application-status']);
  });
});
