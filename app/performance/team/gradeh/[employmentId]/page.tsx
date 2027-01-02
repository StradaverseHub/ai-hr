import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { z } from 'zod';
import { Card, PageHeader } from '@/components/ui';
import { requireModule } from '@/lib/authz';
import { scopedSession } from '@/lib/scope';
import { draftProgress } from '@/packs/performance/onehr/gradeh-appraisal-model';
import { gradehDraft } from '@/packs/performance/onehr/gradeh-appraisal-service';
import { AppraisalForm, type Step } from './appraisal-form';
import { InPersonAck } from './in-person-ack';

/** One person's Grade H appraisal, a step at a time. Someone else's person, or Grade H switched off, is not found. */
export default async function GradehAppraisalPage({ params, searchParams }: {
  params: Promise<{ employmentId: string }>; searchParams: Promise<{ step?: string }>;
}) {
  await requireModule('performance');
  const { s } = await scopedSession();
  const [{ employmentId }, { step: asked }] = await Promise.all([params, searchParams]);
  if (!z.string().uuid().safeParse(employmentId).success) notFound();
  const v = await gradehDraft(s, employmentId, await getLocale()).catch((error: unknown) => {
    if (error instanceof Error && error.message === 'Not found.') notFound();
    throw error;
  });
  const t = await getTranslations('gradehAppraisal');
  const progress = draftProgress(v.draft);
  const first: Step = v.draft.route === 'A' ? 'kpis' : 'attributes';
  const steps: Step[] = [first, 'statements', 'comments', 'results'];
  const unfinished = steps.find((k) => k !== 'results' && progress[k][0] < progress[k][1]);
  const submitted = v.draft.record.lmSubmittedAt !== null;
  const step = steps.find((k) => k === asked) ?? (submitted ? 'results' : unfinished ?? 'results');
  const path = `/performance/team/gradeh/${employmentId}`;
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <Link className="text-sm" href="/performance/team/gradeh">{t('back')}</Link>
      <PageHeader title={v.person.name} description={[v.person.department, v.status].filter(Boolean).join(' · ')} />
      <nav className="flex flex-wrap gap-4 text-sm">
        {steps.map((k) => (
          <Link key={k} href={`${path}?step=${k}`} aria-current={k === step ? 'step' : undefined} className={k === step ? 'font-semibold' : 'opacity-70'}>
            {t(`steps.${k}`)}{k === 'results' ? '' : ` ${progress[k][0]}/${progress[k][1]}`}
          </Link>
        ))}
      </nav>
      {v.staffNote && step === first && (
        <Card><h2 className="font-semibold">{t('staffNote')}</h2><p className="mt-2 whitespace-pre-line text-sm">{v.staffNote}</p></Card>
      )}
      {v.text ? <AppraisalForm
        key={`${employmentId}:${step}`}
        employmentId={employmentId} cycleId={v.cycleId} name={v.person.name} step={step}
        text={v.text} next={steps[steps.indexOf(step) + 1] ?? null}
        draft={v.draft} scores={v.scores} blockers={v.blockers} closed={submitted || v.shut !== null || !v.ready}
        closedNote={submitted ? t('readOnly') : v.shut ?? v.status}
      /> : <p role="alert" className="text-sm font-medium">{t('textMissing')}</p>}
      {submitted && step === 'results' && (
        <InPersonAck employmentId={employmentId} cycleId={v.cycleId} name={v.person.name} selfAck={v.selfAck} talkedOn={v.ack?.talkedOn ?? null} deemed={v.deemed} />
      )}
    </div>
  );
}
