'use client';
import { RotateCcw } from 'lucide-react';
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
import type { ResetPage, ResetPick, ResetUnit } from '@/packs/strategy-scorecard/onehr/csf-reset-store';
import type { Answer } from '../actions';
import { signingHref } from '../href';
import { askResetCsf, resetCsf } from './actions';

const ROLE_KEY: Record<string, string> = { bu: 'buCeo', gceo: 'groupCeo', ec: 'approver', bm: 'branchManager' };

export function ResetScreen({ view }: { view: ResetPage }) {
  const t = useTranslations('csfSigning');
  const router = useRouter();
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">{t('resetTitle', { fy: view.fy })}</h1>
        <div className="flex flex-wrap items-center gap-3">
          <Link className="text-sm text-primary" href={signingHref(view.fy)}>{t('navSigning')}</Link>
          {view.years.length > 1 && (
            <ChoiceSelect aria-label={t('year')} className={cn(inputCls, 'w-auto')} options={view.years.map((y) => ({ value: String(y), label: String(y) }))} value={String(view.fy)}
              onChange={(y) => router.push(`/performance/csf/signing/reset?fy=${y}`)} />
          )}
        </div>
      </div>
      {view.units.map((u) => <Unit key={`${view.fy}:${u.groupId}:${u.companyId ?? ''}:${u.seen}`} fy={view.fy} unit={u} />)}
    </div>
  );
}

function Unit({ fy, unit: u }: { fy: number; unit: ResetUnit }) {
  const t = useTranslations('csfSigning');
  const [keys, setKeys] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [asking, setAsking] = useState<{ keys: string[]; reason: string; seen: string; budgets: string[] } | null>(null); // while the confirm box is open: what it names is what is sent; `budgets` lose their figures
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [busy, start] = useTransition();
  const whole = u.companyId === null;
  const name = whole ? t('wholeGroup', { group: u.group }) : u.unit;
  const blocked = u.picks.length > 0 && u.picks.every((p) => p.why !== null);
  const can = u.picks.some((p) => p.why === null);
  const label = (p: ResetPick) => `${t(ROLE_KEY[p.role] ?? 'signer')}${p.company ?? p.branch ? `, ${p.company ?? p.branch}` : ''}: ${p.name}`;
  const at = { groupId: u.groupId, companyId: u.companyId, fy };
  const ask = () => start(async () => {
    const seen = u.seen;
    const res = await askResetCsf(at, keys, seen, reason);
    setAnswer(res.ok ? null : res);
    if (res.ok) setAsking({ keys, reason, seen, budgets: res.budgets });
  });
  const run = () => {
    if (!asking) return;
    setAsking(null);
    start(async () => setAnswer(await resetCsf(at, asking.keys, asking.seen, asking.reason)));
  };
  return (
    <SectionCard title={name} aside={u.owed.length ? t('signsAgain') : whole ? undefined : u.group}>
      <div className="space-y-3 text-sm">
        {u.owed.length > 0 && <p>{t('owedBy', { who: u.owed.map((r) => t(ROLE_KEY[r] ?? 'signer')).join(', ') })}</p>}
        {u.picks.length === 0 && <p className="text-muted-foreground">{t('nobody')}</p>}
        {blocked && <p className="text-muted-foreground">{u.picks[0]!.why}</p>}
        {u.picks.map((p) => (
          <label key={p.key} className="flex items-start gap-2">
            <input type={whole ? 'radio' : 'checkbox'} name={`${u.groupId}:${u.companyId ?? ''}`} className="mt-1" disabled={busy || p.why !== null} checked={keys.includes(p.key)}
              onChange={(e) => setKeys(whole ? [p.key] : e.target.checked ? [...keys, p.key] : keys.filter((k) => k !== p.key))} />
            <span>
              {label(p)}
              <span className="block text-muted-foreground">{p.signedOn ? t('signedOn', { day: p.signedOn }) : t('agreedOn', { day: p.agreedOn })}</span>
              {!blocked && p.why && <span className="block text-muted-foreground">{p.why}</span>}
            </span>
          </label>
        ))}
        {can && (
          <label className="block space-y-1">
            <span>{t('reason')}</span>
            <Input value={reason} maxLength={500} required disabled={busy} onChange={(e) => setReason(e.target.value)} />
          </label>
        )}
        {u.history.length > 0 && (
          <details>
            <summary className="cursor-pointer font-medium">{t('history', { n: u.history.length })}</summary>
            <ul className="space-y-2 pt-2 text-muted-foreground">
              {u.history.map((h, i) => (
                <li key={i}>{t('historyLine', { role: `${t(ROLE_KEY[h.role] ?? 'signer')}${h.branch ?? h.company ? `, ${h.branch ?? h.company}` : ''}`, signed: h.signedOn, signer: h.signer || t('gone'),
                  cleared: h.clearedOn, by: h.clearedBy || t('gone'), reason: h.reason })}</li>
              ))}
            </ul>
          </details>
        )}
        {answer && <p role="status">{answer.message}</p>}
        {can && (
          <div className="flex justify-end">
            <Button type="button" variant="destructive" className="min-w-28 gap-2" disabled={busy || keys.length === 0 || !reason.trim()} onClick={ask}>
              <RotateCcw className="size-4" aria-hidden />{t('reset')}
            </Button>
          </div>
        )}
      </div>
      {asking && (
        <ConfirmDialog title={t('resetAsk', { unit: name })} confirmLabel={t('reset')} variant="destructive" onConfirm={run} onCancel={() => setAsking(null)}
          description={t(whole ? 'resetConfirmGroup' : 'resetConfirm', { unit: name, people: u.picks.filter((p) => asking.keys.includes(p.key)).map(label).join('; ') })
            + (asking.budgets.length ? ` ${t('resetConfirmBudgets', { budgets: asking.budgets.map((b) => b || t('resetBudgetGroup', { group: u.group })).join('; ') })}` : '')} />
      )}
    </SectionCard>
  );
}
