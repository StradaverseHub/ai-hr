'use client';
import { PenLine } from 'lucide-react';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { inputCls } from '@/components/ui';
import { Button } from '@/components/ui/button';
import { ChoiceSelect } from '@/components/ui/choice-select';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import { SectionCard } from '@/components/ui/section-card';
import { cn } from '@/lib/utils';
import type { GroupView, SigningPage, SigningScope } from '@/packs/strategy-scorecard/onehr/csf-signing-page';
import { agreeCsf, signCsf, type Answer, type Signature } from './actions';
import { BranchCard, CosignerCard, DocumentRows, ProgressCard } from './cards';
import { signingHref } from './href';
import { PlanBody } from './plan-lines';
import { SignaturePad } from './signature-pad';

export function SigningScreen({ view }: { view: SigningPage }) {
  const t = useTranslations('csfSigning');
  const router = useRouter();
  const group = view.group;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">{t('title', { fy: view.fy })}</h1>
        <div className="flex flex-wrap items-center gap-3">
          {group && group.groups.length > 1 && (
            <ChoiceSelect aria-label={t('group')} className={cn(inputCls, 'w-auto')} options={group.groups.map((g) => ({ value: g.id, label: g.name }))} value={group.groupId}
              onChange={(id) => router.push(signingHref(view.fy, id))} />
          )}
          {view.years.length > 1 && (
            <ChoiceSelect aria-label={t('year')} className={cn(inputCls, 'w-auto')} options={view.years.map((y) => ({ value: String(y), label: String(y) }))} value={String(view.fy)}
              onChange={(y) => router.push(signingHref(Number(y), group?.groupId))} />
          )}
        </div>
      </div>
      {view.scopes.map((s) => <Scope key={s.key} view={view} scope={s} />)}
      {group && <GroupRead key={`${view.fy}:${group.groupId}`} group={group} />}
    </div>
  );
}

/** One group's signing and plans for the super admin: to read, with nothing to press. */
function GroupRead({ group }: { group: GroupView }) {
  const t = useTranslations('csfSigning');
  return (
    <>
      <SectionCard title={group.name} aside={t('readOnly')}>
        <div className="space-y-3">
          <DocumentRows budgets={group.budgets} />
          {group.plans.map((p) => <PlanBody key={p.id} plan={p} />)}
        </div>
      </SectionCard>
      {group.branches && <BranchCard branches={group.branches} />}
      <ProgressCard progress={group.progress} />
    </>
  );
}

function Scope({ view, scope }: { view: SigningPage; scope: SigningScope }) {
  const t = useTranslations('csfSigning');
  const st = scope.state;
  const unit = st.unit_name || st.group_name;
  const [box, setBox] = useState<'agree' | 'sign' | null>(null);
  const [signature, setSignature] = useState<Signature | null>(null);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [busy, start] = useTransition();
  const at = { groupId: scope.groupId, companyId: scope.companyId, fy: view.fy };
  const run = () => {
    const what = box;
    setBox(null);
    start(async () => {
      if (what === 'agree') setAnswer(await agreeCsf(at, scope.agreeToken));
      else if (what === 'sign' && signature) setAnswer(await signCsf(at, signature, scope.signToken));
    });
  };
  const chip = st.signed ? t('signedOn', { day: st.signed_on })
    : scope.again ? t('signsAgain')
    : st.window.state === 'closed' ? t('closed')
      : st.window.state === 'before' ? (st.window.set ? t('opensOn', { day: scope.windowDay }) : t('notOpened'))
        : st.waiting_on === 'tier' ? t('held')
          : st.window.closes_on ? t('signBy', { day: scope.windowDay }) : t('open');
  const names = { name: view.name, role: st.role_label, unit, fy: view.fy };
  return (
    <>
      <SectionCard title={st.branch ? `${unit} · ${st.branch}` : unit} aside={`${st.role_label} · ${chip}`}>
        <div className="space-y-3">
          {!st.signed && st.docs.csf?.agreed && <p className="text-sm">{t('agreed')}</p>}
          {scope.owed.length > 0 && (
            <div className="rounded-lg border border-border p-3 text-sm">
              <p className="font-medium">{t('owedNotice')}</p>
              <ul className="list-disc pl-5">{scope.owed.map((unit) => <li key={unit}>{unit}</li>)}</ul>
            </div>
          )}
          {scope.why && <p className="text-sm text-muted-foreground">{scope.why}</p>}
          {!scope.readable && !st.signed && <p className="text-sm text-muted-foreground">{st.sign_only ? t('cannotRead') : t('cannotReadNoSign')}</p>}
          <DocumentRows budgets={scope.budgets} copy={scope.copy} at={at} />
          {scope.plans.map((p) => <PlanBody key={p.id} plan={p} />)}
          {scope.canAgree && <p className="rounded-lg border border-border p-3 text-sm">{scope.agreeWords}</p>}
          {scope.canSign && (
            <>
              <p className="rounded-lg border border-border p-3 text-sm">{scope.signWords}</p>
              <SignaturePad disabled={busy} onChange={setSignature} />
              <p className="text-sm text-muted-foreground">{t('signingAs', names)}</p>
            </>
          )}
          {answer && <p role="status" className="text-sm">{answer.message}</p>}
          {(scope.canAgree || scope.canSign) && (
            <div className="flex justify-end gap-2">
              {scope.canAgree && <Button type="button" className="min-w-28" disabled={busy} onClick={() => setBox('agree')}>{t('agree')}</Button>}
              {scope.canSign && <Button type="button" className="min-w-28 gap-2" disabled={busy || !signature} onClick={() => setBox('sign')}><PenLine className="size-4" aria-hidden />{t('sign')}</Button>}
            </div>
          )}
        </div>
        {box && (
          <ConfirmDialog title={box === 'agree' ? t('agreeTitle') : t('signTitle')} description={box === 'agree' ? t('agreeConfirm', names) : scope.owed.length ? t('signOwedConfirm', { ...names, units: scope.owed.join(', ') }) : t('signConfirm', names)}
            confirmLabel={box === 'agree' ? t('agree') : t('sign')} variant="default" onConfirm={run} onCancel={() => setBox(null)} />
        )}
      </SectionCard>
      {scope.cosign && <CosignerCard cosign={scope.cosign} />}
      {scope.branches && <BranchCard branches={scope.branches} />}
      {scope.progress && <ProgressCard progress={scope.progress} />}
    </>
  );
}
