/**
 * Board ea0042b0: Leave > Settings has no Run Earned Accrual any more.
 *   · no menu row, card, map entry, assistant destination, page index, help guide or message leads to it or names it, in any of
 *     the six languages; its address stays registered, because it keeps its guard, and only forwards;
 *   · the texts that said "add it from Run Earned Accrual" say to use Generate Entitlement again;
 *   · its server actions and its own components are gone;
 *   · what adds earned leave stays: the engine, the monthly run, the scheduler, and the background job with its handler. A job
 *     queued before the release still finishes, and its notice opens the page that took the place of the one that started it.
 * Who may open the address, and that it reads nothing: test/ea0042b0-old-address-db.test.ts. That Generate Entitlement adds the same
 * days: test/ea0042b0-generate-covers-run-accrual-db.test.ts. No database.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { LEAVE_CONFIG_MAP } from '../components/leave-config-map';
import { BULK_JOB_HANDLERS } from '../core/bulk-job-handlers';
import { AGENT_CAPABILITY_INVENTORY } from '../lib/ai/agent-capability-inventory';
import { BULK_JOB_NOTICES } from '../lib/bulk-job';
import { GENERATE_HREF, GENERATION_FIX_LINKS } from '../lib/leave-generation-results';
import { REGISTERED_ROUTES } from '../lib/permissions';
import { FORWARD_STUBS, LINKABLE_PAGES, productDestinations } from '../lib/product-context/destinations';
import { LEAVE_ADMIN_DESTINATIONS, LEAVE_SETTINGS_DESTINATIONS, leavePack } from '../packs/leave';

const ROOT = resolve(__dirname, '..');
const read = (file: string) => readFileSync(join(ROOT, file), 'utf8');
const OLD = '/admin/leave-config/earned-accrual';
/** What each language called the page, as its messages did until this item. */
const PAGE_NAMES = {
  en: /Run (?:Earned )?Accrual/i,
  ms: /Pengumpulan Terkumpul/i,
  ta: /ஈட்டப்பட்ட சேர்ப்/,
  th: /การสะสมที่ได้รับ/,
  vi: /ích lũy đã hưởng/i,
  zh: /已赚取累积/,
} as const;
const LOCALES = Object.keys(PAGE_NAMES) as (keyof typeof PAGE_NAMES)[];
const messagesOf = (locale: string) => JSON.parse(read(`messages/${locale}.json`)) as Record<string, unknown>;
function texts(node: unknown, path = '', out: [string, string][] = []): [string, string][] {
  if (typeof node === 'string') out.push([path, node]);
  else if (node && typeof node === 'object') for (const [key, value] of Object.entries(node)) texts(value, path ? `${path}.${key}` : key, out);
  return out;
}
const sources = (dirs: readonly string[]) =>
  dirs.flatMap((dir) => readdirSync(join(ROOT, dir), { recursive: true, encoding: 'utf8' }).map((file) => join(dir, file))).filter((file) => /\.tsx?$/.test(file) && !/node_modules/.test(file));
/** Comments may say where something went; code may not lead there. */
const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

describe('ea0042b0 · nothing leads to the page that is gone', () => {
  it('no menu row, card or map entry, and Generate Entitlement keeps its own', () => {
    const rows = [...LEAVE_ADMIN_DESTINATIONS.children, ...LEAVE_SETTINGS_DESTINATIONS, ...(leavePack.navLinks ?? []), ...(leavePack.navNodes ?? []).flatMap((node) => node.children)];
    const hrefs = [
      ...rows.flatMap((row) => [row.href, ...((row as { ownedSubpaths?: readonly string[] }).ownedSubpaths ?? [])]),
      ...LEAVE_CONFIG_MAP.flatMap((group) => group.items.map((item) => item.href)),
      ...Object.values(GENERATION_FIX_LINKS),
    ];
    expect(hrefs.length).toBeGreaterThan(20);
    expect(hrefs).toContain(GENERATE_HREF);
    expect(hrefs).not.toContain(OLD);
  });

  it('no assistant destination and no page of the page index; the address is a page with a guard that only forwards', () => {
    const offered = [...productDestinations().map((d) => d.href.split(/[?#]/)[0]), ...LINKABLE_PAGES.map(([path]) => path)];
    expect(offered).toContain(GENERATE_HREF);
    expect(offered).not.toContain(OLD);
    expect(FORWARD_STUBS.has(OLD)).toBe(true);
    expect(REGISTERED_ROUTES.has(OLD)).toBe(true);
    expect(readdirSync(join(ROOT, `app${OLD}`)).sort()).toEqual(['loading.tsx', 'page.tsx']);
  });

  it('no screen or service names the address, but for the two lists that hold every address', () => {
    const files = sources(['app', 'components', 'core', 'lib', 'packs']);
    expect(files.length).toBeGreaterThan(1000);
    expect(files.filter((file) => { const source = read(file); return source.includes(OLD) && code(source).includes(OLD); }).sort())
      .toEqual(['lib/permissions.ts', 'lib/product-context/destinations.ts']);
  });

  it('no help guide links to it or names it', () => {
    const files = readdirSync(join(ROOT, 'content/guides'), { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.md'));
    expect(files.length).toBeGreaterThan(40);
    for (const file of files) {
      const text = read(join('content/guides', file));
      expect(text.includes(OLD), file).toBe(false);
      for (const name of Object.values(PAGE_NAMES)) expect(text, file).not.toMatch(name);
    }
  });
});

describe('ea0042b0 · the texts, in six languages', () => {
  it.each(LOCALES)('%s: no message names the page, and the keys only it used are gone', (locale) => {
    const all = texts(messagesOf(locale));
    expect(all.length).toBeGreaterThan(5000);
    expect(all.filter(([, text]) => PAGE_NAMES[locale].test(text)).map(([key]) => key)).toEqual([]);
    expect(all.map(([key]) => key).filter((key) => /^admin\.leaveConfigEarnedAccrual\b|^nav\.leaveEarnedAccrual$|^admin\.leaveConfigMap\.item\.earnedAccrual$|^admin\.leave\.(?:earnedScope|earnedPreview|runEarnedAccrual|runAccrualAction)|^admin\.leave\.entitlementStep\.accrual/.test(key))).toEqual([]);
  });

  it.each(LOCALES)('%s: when the earned days were not added, the message says to use Generate Entitlement again, and still gives the reason', (locale) => {
    const t = createTranslator({ locale, messages: messagesOf(locale), namespace: 'admin.leave' }) as unknown as (key: string, values?: Record<string, unknown>) => string;
    const failed = t('generateToastAccrualFailed', { year: 2026, reason: 'simulated outage' });
    const failedAny = t('generateToastAccrualFailedAny', { year: 2026, reason: 'simulated outage' });
    for (const text of [failed, failedAny]) {
      expect(text).toContain('2026');
      expect(text).toContain('simulated outage');
      expect(text).not.toMatch(/[{}]/);
    }
    expect(failed).not.toBe(failedAny);
  });

  it('English, as HR reads it', () => {
    const leave = (messagesOf('en').admin as { leave: Record<string, string> }).leave;
    for (const key of ['generateToastAccrualFailed', 'generateToastAccrualFailedAny']) expect(leave[key], key).toContain('Generate Entitlement again to add it.');
  });
});

describe('ea0042b0 · what was removed, and what stays', () => {
  it('its server actions and components are gone, from the list of what an assistant could ask for too', () => {
    for (const file of ['components/earned-accrual-card.tsx', 'components/leave/earned-accrual-dialog.tsx', `app${OLD}/actions.ts`]) expect(existsSync(join(ROOT, file)), file).toBe(false);
    const files = sources(['app', 'components', 'core', 'lib', 'packs']);
    const actions = /previewEarnedAccrual\w*Action|runEarnedAccrualAction|EarnedAccrualDialog|EarnedAccrualCard/;
    expect(files.filter((file) => actions.test(code(read(file))))).toEqual([]);
    expect(JSON.stringify(AGENT_CAPABILITY_INVENTORY)).not.toMatch(actions);
  });

  it('everything else that adds earned leave still asks the same engine', () => {
    expect(read('core/leave.ts')).toContain('export async function accrueEarnedLeave(');
    for (const caller of ['core/leave-generation.ts', 'core/leave-entitlement-scheduler.ts', 'core/leave-cohort-run.ts']) expect(code(read(caller)), caller).toMatch(/\baccrueEarnedLeave\(/);
    expect(code(read('scripts/accrue-earned.ts'))).toContain('accrueEarnedLeaveInBatches');
  });

  it('a run queued before the release still has its handler, and its notice opens Generate Entitlement', () => {
    expect(BULK_JOB_HANDLERS.map((handler) => handler.kind)).toContain('leave_accrual');
    expect(BULK_JOB_NOTICES.leave_accrual.linkPath).toBe(GENERATE_HREF);
    for (const locale of LOCALES) expect((messagesOf(locale).admin as { leave: { processingJob: { title: Record<string, string> } } }).leave.processingJob.title.leave_accrual, locale).toBeTruthy();
  });
});
