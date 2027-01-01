import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PrintButton } from '@/components/print-button';
import { Card, PageHeader } from '@/components/ui';
import { isOnehrOnlyPerformanceAdmin, requireOnehrAdminAccess } from '@/lib/authz';
import { isOnehrAdminCycle, readBgceoReport } from '@/packs/performance/service';
import { PerformanceAdminShell } from '../../onehr/admin-shell';
import { BgceoSheet } from './sheet';

/** One business group's page at a time, printed or saved as PDF from the browser. */
export default async function BgceoReportPage({ params, searchParams }: { params: Promise<{ cycleId: string }>; searchParams: Promise<{ bg?: string }> }) {
  const s = await requireOnehrAdminAccess(), { cycleId } = await params;
  if (isOnehrOnlyPerformanceAdmin(s) && !await isOnehrAdminCycle(s, cycleId)) notFound();
  const page = await readBgceoReport(s, cycleId, (await searchParams).bg);
  if (!page) notFound();
  const t = await getTranslations('performanceAdmin.bgceoReport');
  return <PerformanceAdminShell cycleId={cycleId} section="reports" tab="reports" page="downloads"><div className="space-y-6">
    <style>{'@media print{body{background:white!important}aside,header,nav,[data-sidebar]{display:none!important}main{margin:0!important;padding:0!important}@page{size:A4 portrait;margin:8mm}}'}</style>
    <div className="space-y-3 print:hidden">
      <PageHeader title={t('title')} description={t('description')} />
      {page.group && <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">{page.groups.map((g) => <Link key={g.id} href={`?bg=${g.id}`} aria-current={g.id === page.group!.id ? 'page' : undefined}
          className={`rounded-full border px-3 py-1 text-sm ${g.id === page.group!.id ? 'border-primary bg-primary text-primary-foreground' : 'border-border hover:bg-muted'}`}>{g.name}</Link>)}</div>
        <PrintButton />
      </div>}
    </div>
    {page.group ? <BgceoSheet cycle={page.cycle} group={page.group} /> : <Card className="p-5 text-sm text-muted-foreground">{t('empty')}</Card>}
  </div></PerformanceAdminShell>;
}
