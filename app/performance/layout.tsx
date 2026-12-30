import { Suspense, type ReactNode } from 'react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { moduleLayout } from '@/lib/module-layout';
import { UiThemeArea } from '@/components/ui-theme-context';
import { JourneyFeedback } from './journey-feedback';

// Route-segment guard for the performance module (r292). The CONTROL is the service gate in
// core/module-gate.ts; this is the courtesy redirect to /?moduleUnavailable=performance.
// See lib/module-layout.tsx for exactly what a layout does and does not cover.
const PerformanceModuleGuard = moduleLayout('performance');

/**
 * D-P1-32 D3 (APR-025, ADR-0152) — the Performance & Talent area theme. Every page under /performance, employee
 * and administration alike (DQ-16), renders inside `data-area-theme="performance"`, which app/performance/
 * area-theme.css (imported by app/layout.tsx) themes the same in Classic, Monolith and Atelier. The band carries the
 * area title only: tab strips and the cycle render per page, so beyond its translations this layout reads only which
 * finished parts still have no feedback card, behind its own Suspense.
 * <UiThemeArea> makes client structural branches (useUiTheme) render Classic structure inside the area.
 */
export default async function PerformanceLayout({ children }: { children: ReactNode }) {
  const t = await getTranslations('nav');
  const help = await getTranslations('onehr.help');
  return (
    <PerformanceModuleGuard>
      <div data-area-theme="performance">
        <div className="pt-band" data-area-band>
          <p className="pt-band-title">{t('performanceTalent')}</p>
          <Link href="/performance/onehr/help" className="ms-auto text-sm">{help('link')}</Link>
        </div>
        <div className="pt-area-body">
          <UiThemeArea>{children}</UiThemeArea>
        </div>
        <Suspense fallback={null}><JourneyFeedback /></Suspense>
      </div>
    </PerformanceModuleGuard>
  );
}
