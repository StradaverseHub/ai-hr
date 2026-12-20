import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { requireModule } from '@/lib/authz';
import { scopedSession } from '@/lib/scope';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { formatMoney } from '@/lib/money';
import { Card, ErrorBanner, Field, PageHeader, inputCls } from '@/components/ui';
import { getRewardCreatorSetup, getRewardPreparationChecklist, getRewardSeniorMembership, getRewardUnit, getRewardUnitGovernance, RewardError, type RewardCreatorSetupView } from '@/packs/rewards/service';
import { REWARD_PREPARATION_STEPS, type RewardPreparationStep } from '@/packs/rewards/preparation-model';
import { RewardSubmit } from '@/app/rewards/submit-button';
import { preparationAction } from '@/app/rewards/preparation-actions';
import { importFactsAction, importOnehrAction } from '@/app/rewards/actions';
import { SourceRefresh } from '@/app/rewards/[unitId]/source-refresh';
import { PayWindowExcluded } from '@/app/rewards/[unitId]/pay-window';
import { UnitGovernance } from '@/app/rewards/[unitId]/unit-governance';
import { SeniorMembership } from '@/app/rewards/[unitId]/senior-membership';

type Step = RewardPreparationStep | 'history';
const steps = REWARD_PREPARATION_STEPS;

/**
 * 70d5e7c5 — one review's set-up: its sections on the left and one open on the right (snapshot, data, pay-window
 * exclusions, senior plan, budget inputs, applied set-up, history). Group Rewards edits; CTRO and EC read. Every command
 * keeps its existing owner.
 * Boards 3d3b46d4 + 7662ab33: readiness is the live per-company checks in Cycle readiness › Companies, and the review
 * opens to its Company CEO only from there. The six manual confirmations, the expected release date, Release to BU CEO
 * and "Done before tracking began" are gone; a released review can still be pulled back with a reasoned change.
 */
export default async function ReviewSetupDetail({ params, searchParams }: { params: Promise<{ unitId: string }>; searchParams: Promise<{ step?: string; error?: string }> }) {
  await requireModule('rewards');
  const { s } = await scopedSession(), { unitId } = await params, sp = await searchParams;
  const t = await getTranslations('rewardsPreparation'), rt = await getTranslations('rewards'), onehr = await getTranslations('onehr'), nav = await getTranslations('nav');
  let value: Awaited<ReturnType<typeof getRewardPreparationChecklist>>;
  try { value = await getRewardPreparationChecklist(s, unitId); }
  catch (error) {
    if (!(error instanceof RewardError)) throw error;
    // 9f987772: the creator of a review who holds no seat on it reads its set-up progress here, view only.
    const created = await getRewardCreatorSetup(s, unitId);
    if (created) return <CreatorSetup value={created} />;
    return <div className="space-y-3"><PageHeader title={nav('rewardsReviewSetup')} /><p role="status">{t('list.noAccess')}</p><Link href="/admin/rewards/cycle-readiness?tab=companies" className="text-primary hover:underline">{t('detail.back')}</Link></div>;
  }
  const { preparation, basis, canEdit, access } = value;
  const released = access.required && preparation.state === 'released';
  // A review from before checked preparation stays read-only here, as before (its editors are on the review itself).
  const editable = canEdit && access.required && !released;
  const [review, governance, senior] = await Promise.all([getRewardUnit(s, unitId), getRewardUnitGovernance(s, unitId), access.isGr ? getRewardSeniorMembership(s, unitId).catch(() => null) : Promise.resolve(null)]);
  const locale = await getLocale();
  const step: Step = sp.step === 'history' || (steps as readonly string[]).includes(sp.step ?? '') ? sp.step as Step : 'snapshot';
  const fields = (returnStep: Step) => <><input type="hidden" name="unitId" value={unitId} /><input type="hidden" name="revision" value={value.revision} /><input type="hidden" name="basis" value={basis} /><input type="hidden" name="returnStep" value={returnStep} /></>;
  const time = (iso: string) => new Intl.DateTimeFormat(locale, { timeZone: 'Asia/Kuala_Lumpur', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
  const day = (iso: string) => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));
  const money = (cents: number | null) => cents === null ? t('notSet') : formatMoney(cents / 100, 'MYR');
  const stepHref = (x: Step) => `/admin/rewards/review-setup/${encodeURIComponent(unitId)}?step=${x}`;
  const panel = (x: RewardPreparationStep) => {
    const proof = preparation.steps[x];
    return <div className="space-y-4">
      <div><h2 className="text-lg font-semibold">{steps.indexOf(x) + 1}. {t(`steps.${x}`)}</h2><p className="text-sm text-muted-foreground">{t(`help.${x}`)}</p></div>
      {proof && access.required && <p className="text-sm text-muted-foreground">{t('completedBy', { name: access.actorNames[proof.actorPersonId] ?? t('groupRewards') })} · {time(proof.at)}</p>}
      {x === 'snapshot' && (editable ? <SourceRefresh unitId={unitId} revision={value.revision} snapshotDate={value.snapshotDate} today={todayInKualaLumpur()} /> : <p className="text-sm">{t('snapshotDate', { date: value.snapshotDate })}</p>)}
      {x === 'data' && <div className="space-y-4"><div className="flex flex-wrap gap-4 text-sm"><Link href={`/rewards/${unitId}/data-check`} className="text-primary hover:underline">{rt('prelaunchDataCheck')}</Link>{access.isGr && <Link href={`/rewards/${unitId}/export?template=1`} className="text-primary hover:underline">{rt('downloadTemplate')}</Link>}</div>
        {editable && <><form action={importOnehrAction} className="space-y-3"><input type="hidden" name="unitId" value={unitId} /><input type="hidden" name="revision" value={value.revision} /><p className="text-sm text-muted-foreground">{onehr('rewardImportHelp')}</p><RewardSubmit variant="secondary">{onehr('rewardImport')}</RewardSubmit></form>
          <form action={importFactsAction} className="space-y-3"><input type="hidden" name="unitId" value={unitId} /><input type="hidden" name="revision" value={value.revision} /><Field label={rt('completedTemplate')}><input type="file" name="file" accept=".csv" required className="block w-full min-w-0 text-sm" /></Field><RewardSubmit>{rt('import')}</RewardSubmit></form></>}</div>}
      {x === 'excluded' && <div className="space-y-3">
        <p className="text-sm">{t('window.dates', { from: day(value.exclusionWindow.from), to: day(value.exclusionWindow.to) })}</p>
        {value.exclusionWindow.outsideYear && <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">{t('window.outside', { year: value.year })} {access.isGr && <Link href={`/admin/rewards/${unitId}`} className="font-medium underline">{t('window.fix')}</Link>}</p>}
        <PayWindowExcluded unitId={unitId} revision={value.revision} canEdit={editable} window={{ from: review.unit.policy.blockedFrom, to: review.unit.policy.blockedTo }} rows={review.rows} kept={review.unit.policy.payWindowKeep ?? {}} /></div>}
      {x === 'senior' && <div className="space-y-4">{senior && editable && <SeniorMembership key={senior.revision} value={senior} />}<UnitGovernance value={{ ...governance, canEdit: editable }} branch={value.branch} part="senior" /></div>}
      {x === 'budget' && <div className="space-y-3 [&_button]:h-auto [&_button]:min-h-9 [&_button]:max-w-full [&_button]:whitespace-normal">
        {!access.isGr && <p className="text-sm text-muted-foreground">{t('detail.patReadOnly')} <Link href="/admin/rewards/pat-inputs" className="text-primary hover:underline">{nav('rewardsPatInputs')}</Link></p>}
        {!access.isGr && value.budgetInputs && <dl className="grid gap-3 text-sm sm:grid-cols-2"><div><dt>{rt('governance.forecast')}</dt><dd>{money(value.budgetInputs.forecastCents)}</dd></div><div><dt>{rt('governance.actual')}</dt><dd>{money(value.budgetInputs.actualCents)}</dd></div><div><dt>{rt('governance.target')}</dt><dd>{money(value.budgetInputs.targetCents)}</dd></div><div><dt>{rt('governance.targetMonths')}</dt><dd>{(value.budgetInputs.targetMonthsBp / 10000).toLocaleString(locale)}</dd></div></dl>}
        <UnitGovernance value={{ ...governance, canEdit: editable }} branch={value.branch} part="budget" /></div>}
      {x === 'applied' && <div className="space-y-3"><dl className="divide-y divide-border text-sm">
        <div className="flex flex-wrap justify-between gap-3 py-3"><dt>{t('sharedConfiguration')}</dt><dd>{access.origin ? `${access.origin.name} · ${t('version', { number: access.origin.revision })}` : t('notSet')}</dd></div>
        {(['salary', 'bonus'] as const).map(kind => <div key={kind} className="flex flex-wrap justify-between gap-3 py-3"><dt>{t(kind === 'salary' ? 'salaryStructure' : 'bonusMatrix')}</dt><dd>{access.applied?.[kind] ? `${access.applied[kind].name} · ${t('version', { number: access.applied[kind].version })}` : t('notSet')}</dd></div>)}
      </dl><Link href={`/admin/rewards/${unitId}?mode=view#applied-setup`} className="text-sm text-primary hover:underline">{t('viewApplied')}</Link></div>}
    </div>;
  };
  return <div className="w-full space-y-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <PageHeader title={t('detail.title')} description={`${review.companyName} · ${review.name} · ${review.cycle?.name ?? ''}`} />
      <div className="flex flex-wrap gap-4 text-sm"><Link href={stepHref('history')} className="font-medium text-primary hover:underline">{t('changeLog')}</Link><Link href={`/rewards/${unitId}`} className="text-primary hover:underline">{t('detail.openReview')}</Link><Link href="/admin/rewards/cycle-readiness?tab=companies" className="text-primary hover:underline">{t('detail.back')}</Link></div>
    </div>
    <ErrorBanner message={sp.error} />
    {!access.isGr && <p role="note" className="text-sm text-muted-foreground">{t('readOnly')}</p>}
    <div className="grid items-start gap-5 lg:grid-cols-[18rem_minmax(0,1fr)]">
      <nav aria-label={t('checklist')}><ol className="space-y-1">
        {steps.map((x, index) => <li key={x}><Link href={stepHref(x)} aria-current={step === x ? 'step' : undefined} className={`flex items-start justify-between gap-2 rounded-md px-3 py-2 text-sm ${step === x ? 'bg-primary/10 font-semibold text-primary' : 'hover:bg-accent'}`}>
          <span>{index + 1}. {t(`steps.${x}`)}{preparation.steps[x] && access.required && <span className="block text-xs font-normal text-muted-foreground">{access.actorNames[preparation.steps[x]!.actorPersonId] ?? t('groupRewards')}</span>}</span></Link></li>)}
      </ol></nav>
      <Card className="min-w-0 p-5">{step === 'history'
        ? <section id="preparation-history" className="space-y-3"><h2 className="text-lg font-semibold">{t('changeLog')}</h2>{!access.history.length && <p className="text-sm text-muted-foreground">{t('detail.noHistory')}</p>}<ol className="divide-y divide-border text-sm">{access.history.map(event => <li key={event.id} className="space-y-1 py-3"><p>{event.kind === 'preparation-invalidated' ? t('sourceChanged') : event.reason}</p><p className="text-muted-foreground">{event.actorName ?? t('system')} · {time(event.at)}</p></li>)}</ol></section>
        : panel(step)}</Card>
    </div>
    <Card className="space-y-3 p-5">
      <p role="status" className="text-sm">{released ? t('detail.opened', { date: preparation.releasedAt?.slice(0, 10) ?? '' }) : review.unit.status === 'draft' ? t('detail.notOpened') : t('detail.pastDraft')}{' '}
        <Link href="/admin/rewards/cycle-readiness?tab=companies" className="font-medium text-primary hover:underline">{t('detail.toCompanies')} ›</Link></p>
      {value.canReopen && (released || value.needsReopen) && <form action={preparationAction} className="space-y-3">{fields(step)}<input type="hidden" name="kind" value="reopen" /><Field label={t('changeReason')}><textarea name="reason" required minLength={10} maxLength={2000} className={inputCls} /></Field><RewardSubmit variant="secondary">{t('requestChange')}</RewardSubmit></form>}
    </Card>
  </div>;
}

/** 9f987772 — the creator's view: each step with who confirmed it and when, the expected release and release status,
 *  and the set-up history. No link into the review: the people and the pay need a seat on it. */
async function CreatorSetup({ value }: { value: RewardCreatorSetupView }) {
  const t = await getTranslations('rewardsPreparation'), locale = await getLocale();
  const time = (iso: string) => new Intl.DateTimeFormat(locale, { timeZone: 'Asia/Kuala_Lumpur', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
  return <div className="w-full space-y-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <PageHeader title={t('detail.title')} description={`${value.company} · ${value.unit} · ${value.cycle}`} />
      <Link href="/admin/rewards/review-setup" className="text-sm text-primary hover:underline">{t('detail.back')}</Link>
    </div>
    <p role="note" className="text-sm text-muted-foreground">{t('creator.help')}</p>
    <Card className="min-w-0 p-5"><ol className="divide-y divide-border text-sm">{steps.map((x, index) => {
      const proof = value.steps[x], done = value.legacy || !!proof;
      return <li key={x} className="flex flex-wrap items-start justify-between gap-3 py-3"><span>{index + 1}. {t(`steps.${x}`)}{proof?.at && <span className="block text-xs text-muted-foreground">{t('completedBy', { name: (proof.actorPersonId && value.actorNames[proof.actorPersonId]) || t('groupRewards') })} · {time(proof.at)}</span>}</span>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${done ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100' : 'bg-muted text-foreground'}`}>{t(value.legacy ? 'beforeTracking' : done ? 'done' : 'notStarted')}</span></li>;
    })}</ol></Card>
    <Card className="space-y-2 p-5 text-sm"><p>{t('snapshotDate', { date: value.snapshotDate })}</p><p>{t('expected')}: {value.expectedRelease ?? t('notSet')}</p>
      <p role="status">{value.released ? t('creator.released') : t('creator.waiting')}</p></Card>
    <Card className="space-y-3 p-5"><h2 className="text-lg font-semibold">{t('changeLog')}</h2>{!value.history.length && <p className="text-sm text-muted-foreground">{t('detail.noHistory')}</p>}
      <ol className="divide-y divide-border text-sm">{value.history.map(event => <li key={event.id} className="space-y-1 py-3"><p>{event.kind === 'preparation-invalidated' ? t('sourceChanged') : event.reason}</p><p className="text-muted-foreground">{event.actorName ?? t('system')} · {time(event.at)}</p></li>)}</ol></Card>
  </div>;
}
