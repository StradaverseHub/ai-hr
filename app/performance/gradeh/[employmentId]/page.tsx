import { requireOnehrAdminAccess } from '@/lib/authz';
import { Card, PageHeader } from '@/components/ui';
import { hodWords, routeWords } from '@/packs/performance/onehr/gradeh-people-model';
import { gradehFinalAction, gradehForCeoAction, gradehReopenAction, offlineResultAction, openGradehAction } from '../actions';
import { FinalBand } from './final-band';
import { ForCeo } from './for-ceo';
import { GradehHods } from './hods';
import { GradehLevels } from './levels';
import { OfflineResult } from './offline-result';
import { ReopenGradeh } from './reopen';

/** One person on the Grade H list, with the bands each level set while the year-end is running. */
export default async function GradehPersonPage({ params }: { params: Promise<{ employmentId: string }> }) {
  await requireOnehrAdminAccess();
  const { employmentId } = await params;
  // Someone rated on paper is off the list, so their page holds that result alone.
  const offline = await offlineResultAction(employmentId);
  if (offline) {
    return (
      <div className="mx-auto max-w-5xl space-y-6">
        <PageHeader title={offline.name} description={[offline.eid, offline.cycleName].filter(Boolean).join(' · ')} back={{ href: '/performance/gradeh', label: 'Grade H people' }} />
        <OfflineResult form={offline} />
        <ForCeo employmentId={employmentId} form={await gradehForCeoAction(employmentId)} />
        <FinalBand employmentId={employmentId} form={await gradehFinalAction(employmentId)} />
      </div>
    );
  }
  const { cycle, row, final: past, hodOptions } = await openGradehAction(employmentId);
  // A closed year-end is read only: nothing to change or reopen.
  const reopen = past ? null : await gradehReopenAction(row.employmentId), final = past ? null : await gradehFinalAction(row.employmentId);
  const facts: [string, string | null][] = [
    ['Employee ID', row.employeeNo],
    ['Business group', row.businessGroup],
    ['Company', row.company],
    ['Department', row.department],
    ['Route', routeWords(row.route)],
    ['Appraiser', row.appraiser],
    ['HOD', hodWords(row)],
    ['Taking part', row.route ? `On the ${cycle.name} Grade H list` : `Rated offline for ${cycle.name}`],
    ...(past ? [['Final performance', past.perf], ['Final potential', past.pot]] as [string, string][] : []),
  ];
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader title={row.name} description={past ? `${cycle.name} · read only` : undefined} back={{ href: '/performance/gradeh', label: 'Grade H people' }} />
      <Card className="p-5">
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          {facts.map(([label, value]) => (
            <div key={label}>
              <dt className="text-muted-foreground">{label}</dt>
              <dd>{value ?? 'Not set'}</dd>
            </div>
          ))}
        </dl>
      </Card>
      {!past && hodOptions.length > 0 && (
        <GradehHods key={`${row.hodId}|${row.hod2Id}|${row.split}`} cycleId={cycle.id} row={row} options={hodOptions} />
      )}
      {!past && <GradehLevels employmentId={row.employmentId} />}
      {!past && <ForCeo employmentId={row.employmentId} form={await gradehForCeoAction(row.employmentId)} />}
      <FinalBand employmentId={row.employmentId} form={final} />
      <ReopenGradeh employmentId={row.employmentId} form={reopen} />
    </div>
  );
}
