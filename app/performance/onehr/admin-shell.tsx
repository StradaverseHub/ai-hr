import type { ReactNode } from 'react';
import { getTranslations } from 'next-intl/server';
import Link from '@/components/intent-link';
import { getSession } from '@/lib/session';
import { adminPageHref, adminSection, adminSectionHref, adminSectionList, visibleAdminPages, type AdminSection } from '@/packs/performance/onehr/admin-sections';
import { gradehAdminTab } from '@/packs/performance/onehr/gradeh-people-service';
import { requireOnehrAdminAccess } from '@/lib/authz';
import { canOpenLatePasses } from '@/packs/performance/onehr/late-pass-screen';
import { canOpenEmails, canViewKpiAdmin } from '@/packs/performance/onehr/kpi-admin-access';
import { isImportSuper } from '@/packs/performance/onehr/imports-home-service';
import { PerformanceAdminAssistant } from './admin-assistant';

const groups = ['top', 'modules', 'end'] as const satisfies readonly AdminSection['group'][];

/**
 * D-P1-32 PT-X4 — the performance admin area's frame, in the shape of OneHR's admin shell (APR-025 D5): the
 * sections in a list on the left (a scrolling row on a phone), the section's tabs across the top and, when a tab
 * holds more than one page, its pages in a row under the tabs. Every entry comes from the one registry
 * (packs/performance/onehr/admin-sections.ts), so a link here and the route it opens cannot disagree. Theme tokens
 * only: the area's own look arrives through its theme, never through colours written here. The admin assistant
 * that sat on the cycle page rides the frame, so it is on every admin page.
 */
export async function PerformanceAdminShell({ cycleId, cycleName, section, tab, page, state, children }: {
  cycleId: string;
  cycleName?: string;
  section: string;
  tab: string;
  page?: string;
  /** A module section's switch on this cycle (OneHR's On / Off in the section head). */
  state?: { on: boolean; cycle: string };
  children: ReactNode;
}) {
  const t = await getTranslations('performanceAdmin');
  const setup = await getTranslations('onehrSetup');
  const current = adminSection(section), active = current?.tabs.find((x) => x.key === tab);
  if (!current || !active) throw Error(`Unknown admin tab ${section}/${tab}.`);
  const gradeh = current.tabs.some((x) => x.key === 'gradeh') ? await gradehAdminTab(await getSession()) : null;
  // The Late passes tab shows only to a role with a tick that opens it.
  const hideLate = current.tabs.some((x) => x.key === 'latePasses') && !await canOpenLatePasses(await requireOnehrAdminAccess());
  const tabs = current.tabs.filter((x) => !(hideLate && x.key === 'latePasses') && (x.key !== 'gradeh' || gradeh));
  const emailLink = current.key === 'email' && await canOpenEmails(await requireOnehrAdminAccess());
  // The KPI pages show only to a role that may open them on this cycle.
  const kpiPage = (x: { route?: string }) => x.route === 'kpi-targets' || x.route === 'bu-kpis' ? x.route : null;
  const listed = visibleAdminPages(active);
  const kpiOpens = listed.some(kpiPage) ? await canViewKpiAdmin(await requireOnehrAdminAccess(), cycleId) : null;
  const pages = listed.filter((x) => { const kpi = kpiPage(x); return !kpi || !!kpiOpens?.[kpi]; }), pageKey = page ?? pages[0]?.key, title = t(`sections.${current.key}`);
  // Not a registry section: the import home belongs to no cycle, and only the super admin has it.
  const imports = await isImportSuper(await getSession());
  return (
    <div data-performance-admin className="mx-auto w-full max-w-[1600px] gap-6 md:grid md:grid-cols-[13rem_minmax(0,1fr)]">
      <nav aria-label={t('nav.sections')} className="mb-4 min-w-0 md:mb-0">
        <ul className="flex gap-1 overflow-x-auto pb-1 md:flex-col md:overflow-visible md:pb-0">
          {groups.flatMap((group) => adminSectionList.filter((s) => s.group === group).map((s, i) => (
            <li key={s.key} className={`shrink-0 ${i === 0 && group !== 'top' ? 'md:mt-4' : ''}`}>
              {i === 0 && group === 'modules' && <span className="hidden px-3 pb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground md:block">{t('groups.modules')}</span>}
              <Link
                href={adminSectionHref(cycleId, s.key)}
                aria-current={s.key === current.key ? 'true' : undefined}
                className={`flex min-h-9 items-center whitespace-nowrap rounded-md px-3 py-2 text-sm transition-colors ${s.key === current.key ? 'bg-accent font-medium text-foreground' : 'text-muted-foreground hover:bg-accent hover:text-foreground'}`}
              >
                {t(`sections.${s.key}`)}
              </Link>
            </li>
          )))}
          <li className="shrink-0">
            <Link href="/performance/onehr/setup" className="flex min-h-9 items-center whitespace-nowrap rounded-md px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
              {setup('title')}
            </Link>
          </li>
          {imports && (
            <li className="shrink-0">
              <Link href="/performance/onehr/imports" className="flex min-h-9 items-center whitespace-nowrap rounded-md px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
                Import
              </Link>
            </li>
          )}
        </ul>
      </nav>
      <div className="min-w-0 space-y-6">
        <div className="space-y-3">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
            {state && <span className={`rounded-full border px-2 py-0.5 text-xs ${state.on ? 'border-primary text-primary' : 'border-border text-muted-foreground'}`}>{t(state.on ? 'state.on' : 'state.off', { cycle: state.cycle })}</span>}
            {cycleName && !state && <span className="text-sm text-muted-foreground">{cycleName}</span>}
            {emailLink && <Link href="/performance/emails" className="ml-auto text-sm text-primary underline">Email switches and queue</Link>}
          </div>
          <nav aria-label={title} className="flex gap-1 overflow-x-auto border-b border-border">
            {tabs.map((x) => (
              <Link
                key={x.key}
                href={x.key === 'gradeh' && gradeh === 'people' ? '/performance/gradeh' : adminPageHref(cycleId, current.key, x.key)}
                aria-current={x.key === active.key ? (pages.length > 1 ? 'true' : 'page') : undefined}
                className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm transition-colors ${x.key === active.key ? 'border-primary font-medium text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
              >
                {t(`tabs.${x.key}`)}
              </Link>
            ))}
          </nav>
          {pages.length > 1 && (
            <nav aria-label={t('nav.pages')} className="flex flex-wrap gap-2">
              {pages.map((p) => (
                <Link
                  key={p.key}
                  href={adminPageHref(cycleId, current.key, active.key, p.key)}
                  aria-current={p.key === pageKey ? 'page' : undefined}
                  className={`rounded-full border px-3 py-1 text-sm ${p.key === pageKey ? 'border-primary bg-primary/10 text-primary' : 'border-border hover:bg-accent'}`}
                >
                  {t(`pages.${p.key}`)}
                </Link>
              ))}
            </nav>
          )}
        </div>
        <PerformanceAdminAssistant key={cycleId} cycleId={cycleId} />
        {children}
      </div>
    </div>
  );
}
