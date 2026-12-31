/**
 * Board a708233b: Leave > Settings has no Company Rules and no Special Setting any more.
 *   · the old addresses open the right place, with their query and no guard of their own (the page they open has one);
 *   · no menu row, map entry, permission entry, assistant destination, page index, search word or Help guide leads to either;
 *   · the encashment policy and "Minimum people present" have no setter left: no server action, no service that writes a policy
 *     and no component; 54667f1a: nor has the company's half-day deduction, which is each leave type's own tick now;
 *   · what the database stores stays readable where it still counts: the frozen balances and their Personnel card.
 * What a resignation does is in test/leave-encashment.test.ts; what the tick does is in
 * test/half-shift-full-deduction-c3d7050f.test.ts. No database.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: (url: string) => { throw Object.assign(new Error('redirect'), { url }); },
}));

import CompanyRules from '../app/admin/leave-config/company-rules/page';
import SpecialSetting from '../app/admin/leave-config/special-setting/page';
import LeavePayroll from '../app/admin/leave/payroll/page';
import { LEAVE_CONFIG_MAP } from '../components/leave-config-map';
import { AGENT_CAPABILITY_INVENTORY } from '../lib/ai/agent-capability-inventory';
import { REGISTERED_ROUTES } from '../lib/permissions';
import { FORWARD_STUBS, LINKABLE_PAGES, productDestinations } from '../lib/product-context/destinations';
import { LEAVE_ADMIN_DESTINATIONS, LEAVE_SETTINGS_DESTINATIONS, leavePack } from '../packs/leave';

const ROOT = resolve(__dirname, '..');
const read = (file: string) => readFileSync(join(ROOT, file), 'utf8');
const GONE = ['/admin/leave-config/company-rules', '/admin/leave-config/special-setting'] as const;
const LOCALES = ['en', 'ms', 'ta', 'th', 'vi', 'zh'] as const;

type Stub = (props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) => Promise<unknown>;
async function opens(stub: Stub, search: Record<string, string | string[] | undefined> = {}) {
  try {
    await stub({ searchParams: Promise.resolve(search) });
  } catch (e) {
    const { url } = e as { url?: string };
    if (url) return url;
    throw e;
  }
  throw new Error('expected a redirect');
}

describe('a708233b · the old addresses', () => {
  it.each([
    ['Company Rules', CompanyRules, '/admin/leave-config/settings'],
    ['Special Setting', SpecialSetting, '/admin/leave-config/types'],
    ['the older Leave Payroll', LeavePayroll, '/admin/leave-config/settings'],
  ] as const)('%s opens %s in one step, and carries its query', async (_name, stub, to) => {
    expect(await opens(stub)).toBe(to);
    expect(await opens(stub, { toast: 'Saved', empty: undefined, many: ['a', 'b'] })).toBe(`${to}?toast=Saved&many=a`);
    expect(existsSync(join(ROOT, `app${to}/page.tsx`))).toBe(true);
    expect(REGISTERED_ROUTES.has(to), 'the page it opens has the guard').toBe(true);
  });

  it('draw nothing themselves: no card file left beside them, only the waiting screen every page has', () => {
    for (const address of GONE) expect(readdirSync(join(ROOT, `app${address}`)).sort()).toEqual(['loading.tsx', 'page.tsx']);
  });
});

describe('a708233b · nothing leads to a page that is gone', () => {
  it('no menu row, card, map entry or permission entry', () => {
    const rows = [...LEAVE_ADMIN_DESTINATIONS.children, ...LEAVE_SETTINGS_DESTINATIONS, ...(leavePack.navLinks ?? []), ...(leavePack.navNodes ?? []).flatMap((node) => node.children)];
    const hrefs = [...rows.flatMap((row) => [row.href, ...((row as { ownedSubpaths?: readonly string[] }).ownedSubpaths ?? [])]), ...LEAVE_CONFIG_MAP.flatMap((group) => group.items.map((item) => item.href))];
    expect(hrefs.length).toBeGreaterThan(20);
    for (const address of GONE) {
      expect(hrefs, address).not.toContain(address);
      expect(REGISTERED_ROUTES.has(address), address).toBe(false);
    }
  });

  it('no assistant destination and no page of the page index', () => {
    const offered = [...productDestinations().map((d) => d.href.split(/[?#]/)[0]), ...LINKABLE_PAGES.map(([path]) => path)];
    expect(offered).toContain('/admin/leave-config/settings');
    for (const address of GONE) {
      expect(offered, address).not.toContain(address);
      expect(FORWARD_STUBS.has(address), address).toBe(true);
    }
  });

  it('no Help guide, in any language, links to one or names one', () => {
    const files = readdirSync(join(ROOT, 'content/guides'), { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.md'));
    expect(files.length).toBeGreaterThan(40);
    for (const file of files) {
      const text = read(join('content/guides', file));
      for (const address of [...GONE, '/admin/leave/payroll']) expect(text.includes(address), `${file} links ${address}`).toBe(false);
      expect(text, file).not.toMatch(/Special Setting|Minimum people present|encashment policy/i);
    }
  });

  it('no screen, service or message still names a page or its words', () => {
    const files = ['app', 'components', 'core', 'lib', 'packs'].flatMap((dir) => readdirSync(join(ROOT, dir), { recursive: true, encoding: 'utf8' }).map((file) => join(dir, file))).filter((file) => /\.tsx?$/.test(file));
    expect(files.length).toBeGreaterThan(1000);
    // Comments may explain where something went; code may not lead there.
    const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const naming = files.filter((file) => GONE.some((address) => { const source = read(file); return source.includes(address) && code(source).includes(address); }));
    // The page index lists them once, as addresses that only forward.
    expect(naming).toEqual(['lib/product-context/destinations.ts']);
    for (const locale of LOCALES) {
      const messages = JSON.parse(read(`messages/${locale}.json`)) as { nav: Record<string, string>; admin: Record<string, Record<string, unknown>> };
      expect(Object.keys(messages.nav).filter((key) => /CompanyRules|SpecialSetting/i.test(key)), locale).toEqual([]);
      expect(Object.keys(messages.admin).filter((key) => /leaveConfig(?:CompanyRules|SpecialSetting)/i.test(key)), locale).toEqual([]);
      expect(Object.keys(messages.admin.leave).filter((key) => /^encashment/.test(key)), locale).toEqual([]);
    }
  });
});

describe('a708233b · what was removed, and what stays', () => {
  const actions = read('app/admin/actions.ts');

  it('the encashment policy, the team minimum and (54667f1a) the company half-day deduction have no setter', () => {
    for (const gone of ['setLeaveEncashmentPolicyAction', 'setLeaveTeamMinimumAction', 'setLeaveHalfDayFullDeduction']) {
      expect(actions, gone).not.toContain(gone);
      expect(JSON.stringify(AGENT_CAPABILITY_INVENTORY), gone).not.toContain(gone);
    }
    expect(read('core/admin.ts'), 'no service writes the company column').not.toMatch(/leaveHalfDayFullDeduction\s*:/);
    expect(read('db/schema.ts'), 'what is stored stays, for applications from before the leave type kept its own rule').toContain("'leave_half_day_full_deduction'");
    const encashment = read('core/leave-encashment.ts');
    for (const gone of ['setEncashmentPolicy', 'getEncashmentPolicies', 'freezeOnResignationApprovalTx']) expect(encashment, gone).not.toContain(`function ${gone}`);
    expect(read('core/offboarding.ts')).not.toMatch(/leave-encashment|freezeOnResignation/);
  });

  it('a frozen balance keeps its reader, its payroll arm, its ledger block, and the card that adjusts and unfreezes it', () => {
    const encashment = read('core/leave-encashment.ts');
    for (const kept of ['encashableDaysForEmployment', 'frozenSnapshotFor', 'adjustEncashment', 'unfreezeEncashment']) expect(encashment, kept).toContain(`export async function ${kept}(`);
    expect(read('core/payroll.ts')).toContain('encashableDaysForEmployment');
    expect(read('db/schema.ts')).toMatch(/leaveEncashmentPolicy\b[\s\S]*leaveEncashmentSnapshot\b/);
    expect(read('db/schema.ts')).toContain("'leave_team_minimum_present'");
  });
});
