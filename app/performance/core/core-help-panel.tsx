'use client';

/**
 * Performance Core slice E — Help's fixed answers in the left panel of the Core screens (OneHR's Help panel:
 * `help_answers` / `_help_answers_base` with `HELP_QA` / `HELP_LISTS`, app.py at cc994df2; OneHR rule "Any AI ask panel
 * or chat drawer sits on the left" and "Help's quick answers are fixed words, never a model"). The words come from
 * core-help.ts only (parity-checked against OneHR's own HELP_QA); no model, no network call, no server action.
 * The Leader screen has no Help list in OneHR's Core lists, so the panel shows nothing there.
 */
import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { WorkspaceRail } from '../workspace/workspace-rail';
import { coreHelpList, type CoreHelpScreen } from '@/packs/performance/onehr/core-help';

export const CORE_HELP_PANEL_LABEL = 'Help';

export function coreHelpScreenOf(pathname: string | null): CoreHelpScreen | null {
  const seg = (pathname ?? '').replace(/\/+$/, '').split('/').pop();
  return seg === 'my-kpis' ? 'my-kpis' : seg === 'team' ? 'team' : seg === 'kpi-list' ? 'kpi-list' : null;
}

export function CoreHelpList({ screen }: { screen: CoreHelpScreen }) {
  const list = coreHelpList(screen);
  return (
    <div className="space-y-3 p-4" data-core-help={screen}>
      <p className="text-xs font-medium text-muted-foreground">{list.label}</p>
      <div className="space-y-2">
        {list.items.map((it) => (
          <details key={it.key} className="fold rounded-md border border-border px-3 py-2" data-core-help-item={it.key}>
            <summary className="cursor-pointer text-sm font-medium">{it.q}</summary>
            <p className="mt-2 text-sm text-muted-foreground">{it.a}</p>
          </details>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">{list.hint}</p>
    </div>
  );
}

/** The Core screens' frame: Help on the left where the screen has a list, the screen full width where it has none. */
export function CoreFrame({ children }: { children: ReactNode }) {
  const screen = coreHelpScreenOf(usePathname());
  if (!screen) return <>{children}</>;
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[224px_minmax(0,1fr)]" data-core-frame>
      <WorkspaceRail label={CORE_HELP_PANEL_LABEL}><CoreHelpList screen={screen} /></WorkspaceRail>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
