'use client';

/**
 * Performance Core slice E — Help's fixed answers in the left panel of the Core screens (OneHR rule: "Any AI ask panel or
 * chat drawer sits on the left" and "Help's quick answers are fixed words, never a model"). Which questions a page answers
 * is `CORE_PAGE_HELP` (core-help.ts); the words are the `performanceCore.help` messages, in the reader's language. No
 * model, no network call, no server action. The Leader screen has no Help list in OneHR, so the panel shows nothing there.
 */
import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { WorkspaceRail } from '../workspace/workspace-rail';
import { CORE_PAGE_HELP, type CoreHelpScreen } from '@/packs/performance/onehr/core-help';

export function coreHelpScreenOf(pathname: string | null): CoreHelpScreen | null {
  const seg = (pathname ?? '').replace(/\/+$/, '').split('/').pop();
  return seg === 'my-kpis' ? 'my-kpis' : seg === 'team' ? 'team' : seg === 'kpi-list' ? 'kpi-list' : null;
}

/** The page's own title names its list. */
const TITLES: Readonly<Record<CoreHelpScreen, string>> = { 'my-kpis': 'titles.myKpis', team: 'titles.team', 'kpi-list': 'titles.list' };

export function CoreHelpList({ screen }: { screen: CoreHelpScreen }) {
  const t = useTranslations('performanceCore');
  return (
    <div className="space-y-3 p-4" data-core-help={screen}>
      <p className="text-xs font-medium text-muted-foreground">{t(TITLES[screen])}</p>
      <div className="space-y-2">
        {CORE_PAGE_HELP[screen].map((key) => (
          <details key={key} className="fold rounded-md border border-border px-3 py-2" data-core-help-item={key}>
            <summary className="cursor-pointer text-sm font-medium">{t(`help.items.${key}.q`)}</summary>
            <p className="mt-2 text-sm text-muted-foreground">{t(`help.items.${key}.a`)}</p>
          </details>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">{t('help.hint')}</p>
    </div>
  );
}

/** The Core screens' frame: Help on the left where the screen has a list, the screen full width where it has none. */
export function CoreFrame({ children }: { children: ReactNode }) {
  const t = useTranslations('performanceCore');
  const screen = coreHelpScreenOf(usePathname());
  if (!screen) return <>{children}</>;
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[224px_minmax(0,1fr)]" data-core-frame>
      <WorkspaceRail label={t('help.panel')}><CoreHelpList screen={screen} /></WorkspaceRail>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
