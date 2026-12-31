'use client';
import { Upload } from 'lucide-react';
import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { inputCls } from '@/components/ui';
import { Button } from '@/components/ui/button';
import { ChoiceSelect } from '@/components/ui/choice-select';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import { Input } from '@/components/ui/input';
import { SectionCard } from '@/components/ui/section-card';
import { cn } from '@/lib/utils';
import { BUDGET_MAX_BYTES } from '@/packs/strategy-scorecard/onehr/csf-budget-limits';
import type { BudgetPage, BudgetSlot } from '@/packs/strategy-scorecard/onehr/csf-budget-store';
import type { Answer } from '../actions';
import { uploadCsfBudget } from './actions';

export function BudgetScreen({ view }: { view: BudgetPage }) {
  const t = useTranslations('csfSigning');
  const router = useRouter();
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">{t('budgetTitle', { fy: view.fy })}</h1>
        {view.years.length > 1 && (
          <ChoiceSelect aria-label={t('year')} className={cn(inputCls, 'w-auto')} options={view.years.map((y) => ({ value: String(y), label: String(y) }))} value={String(view.fy)}
            onChange={(y) => router.push(`/performance/csf/signing/budget?fy=${y}`)} />
        )}
      </div>
      {view.slots.map((s) => <Slot key={`${view.fy}:${s.groupId}:${s.companyId ?? ''}`} fy={view.fy} slot={s} />)}
    </div>
  );
}

function Slot({ fy, slot: s }: { fy: number; slot: BudgetSlot }) {
  const t = useTranslations('csfSigning');
  const [file, setFile] = useState<File | null>(null);
  const [round, setRound] = useState(0); // a new input after an upload: the browser keeps the old choice otherwise
  const [asking, setAsking] = useState<{ file: File; seen: string | null } | null>(null); // while the confirm box is open: what it names is what is sent
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [busy, start] = useTransition();
  const name = s.companyId === null ? t('wholeGroup', { group: s.group }) : s.member ? t('budgetOwnPage', { unit: s.unit ?? '' }) : s.unit ?? '';
  const verb = t(s.file ? 'budgetReplace' : 'budgetUpload');
  const ask = () => {
    if (!file) return;
    if (file.size > BUDGET_MAX_BYTES) return setAnswer({ ok: false, message: t('budgetTooLarge') });
    setAnswer(null);
    setAsking({ file, seen: s.file?.seen ?? null });
  };
  const run = () => {
    if (!asking) return;
    setAsking(null);
    const sent = new FormData();
    sent.set('file', asking.file);
    start(async () => {
      const res = await uploadCsfBudget({ groupId: s.groupId, companyId: s.companyId, fy }, s.member, asking.seen, sent);
      setAnswer(res);
      if (res.ok) {
        setFile(null);
        setRound((n) => n + 1);
      }
    });
  };
  return (
    <SectionCard title={name} aside={s.companyId === null ? undefined : s.group}>
      <div className="space-y-3 text-sm">
        {s.file ? (
          <div>
            {s.opens ? <a className="text-primary" href={`/performance/csf/signing/budget/${s.file.seen}`} target="_blank" rel="noreferrer">{s.file.name}</a> : <span>{s.file.name}</span>}
            <span className="block text-muted-foreground">{t('budgetFacts', { pages: s.file.pages, kb: Math.max(1, Math.round(s.file.size / 1024)), day: s.file.on, by: s.file.by ?? t('gone') })}</span>
            <span className="block text-muted-foreground">{s.file.why === null ? t('budgetRead') : t('budgetNotRead', { why: s.file.why })}</span>
          </div>
        ) : <p className="text-muted-foreground">{t('budgetNone')}</p>}
        {s.agreed ? <p className="text-muted-foreground">{t('budgetAgreed')}</p> : (
          <label className="block space-y-1">
            <span>{t('budgetFile')}</span>
            <Input key={round} type="file" accept=".pdf,application/pdf" disabled={busy} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </label>
        )}
        {answer && <p role="status">{answer.message}</p>}
        {!s.agreed && (
          <div className="flex justify-end">
            <Button type="button" className="min-w-28 gap-2" disabled={busy || !file} onClick={ask}><Upload className="size-4" aria-hidden />{verb}</Button>
          </div>
        )}
      </div>
      {asking && (
        <ConfirmDialog title={t('budgetAsk', { unit: name })} confirmLabel={verb} onConfirm={run} onCancel={() => setAsking(null)}
          description={t(s.file ? 'budgetConfirmReplace' : 'budgetConfirm', { file: asking.file.name, unit: name, fy, old: s.file?.name ?? '' })} />
      )}
    </SectionCard>
  );
}
