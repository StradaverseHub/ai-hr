import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getSession } from '@/lib/session';
import { myEmployment } from '@/core/read';
import { attendanceOnBehalfSubject } from '@/packs/attendance/service';
import { OnBehalfBanner } from '@/app/attendance/on-behalf/banner';
import { Card, ErrorBanner, PageHeader, pageWideCls } from '@/components/ui';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { SELF_OVERTIME_PATH } from '@/lib/self-overtime-window';
import { OvertimeApplyPanel } from './apply-panel';

/**
 * Self Overtime > Apply overtime at its own address (1e9145d4). Board 9f7e15ef moved applying INTO Self Overtime
 * (/attendance/plan-ot?apply=1); this address stays, with its old parameters, for the three things that point at it:
 *  · Request On Behalf (`?onBehalfOf=`), which must not open the requester's own Self Overtime page;
 *  · the chat card's Edit (`?date=&start=&end=`, core/proposals/attendance-request.ts OVERTIME_FORM_ROUTE);
 *  · bookmarks, and a refused submission from a browser without JavaScript (`?date=&error=`).
 * It draws the same panel (./apply-panel.tsx), so there is one form.
 */
export default async function ApplyOtPlanPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string; dateTo?: string; error?: string; start?: string; end?: string; onBehalfOf?: string }>;
}) {
  const t = await getTranslations('me');
  const sp = await searchParams;
  const s = await getSession();
  // 96a54ed2 — Request On Behalf opens THIS screen for a chosen employee: their Schedule Group, overtime settings
  // and workflow, under a banner. The service decides whether the caller may act for them; otherwise a 404.
  const onBehalf = sp.onBehalfOf ? await attendanceOnBehalfSubject(s, 'request', sp.onBehalfOf) : null;
  if (sp.onBehalfOf && !onBehalf) notFound();
  const me = onBehalf ?? await myEmployment(s);

  if (!me) {
    // `max-w-md`: the screen itself is full width, and the one-sentence notice still wants a reading width, exactly as
    // app/attendance/plan-ot/page.tsx and app/attendance/my-records/page.tsx do.
    return (
      <div className="mx-auto max-w-md">
        <Card className="p-8 text-center">
          <h1 className="text-lg font-semibold">{t('planOtTitle')}</h1>
          <p className="mt-2 text-sm text-muted-foreground">{t('notLinked')}</p>
        </Card>
      </div>
    );
  }

  return (
    /* c7c69a18 — FULL WIDTH, through the named constant, like the Self Overtime page this form belongs to. */
    <div className={pageWideCls}>
      <PageHeader
        title={t('planOtTitle')}
        description={[me.name, me.employeeCode, me.position, me.company].filter(Boolean).join(' · ')}
      />

      {onBehalf && <OnBehalfBanner name={onBehalf.name} employeeCode={onBehalf.employeeCode} />}
      <ErrorBanner message={sp.error} />

      <OvertimeApplyPanel
        session={s}
        employmentId={me.employmentId}
        today={todayInKualaLumpur()}
        asked={{ date: sp.date, dateTo: sp.dateTo, start: sp.start, end: sp.end }}
        hrefBeforeDate={`${SELF_OVERTIME_PATH}/apply?${onBehalf ? `onBehalfOf=${onBehalf.employmentId}&` : ''}date=`}
        cancelHref={SELF_OVERTIME_PATH}
        returnQuery=""
        behalfEmploymentId={onBehalf?.employmentId}
      />
    </div>
  );
}
