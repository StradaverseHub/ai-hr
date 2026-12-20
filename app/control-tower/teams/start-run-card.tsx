'use client';

import { useEffect, useRef, useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import Link from '@/components/intent-link';
import { Button } from '@/components/ui/button';
import { ChoiceSelect } from '@/components/ui/choice-select';
import type { StartRunPrepared, StartRunRefusal } from '@/core/change-cards/start-run';
import { confirmStartRunAction, discardStartRunAction, prepareStartRunAction } from './actions';

const TARGET = 'pointer-coarse:min-h-11';
type Card = Extract<StartRunPrepared, { kind: 'card' }>;

/** AI-native rebuild P1-5 — open a month's draft run from the Payroll team's page. "Check" prepares the change and shows
 * what would open; nothing exists until the person presses "Open the draft run". The card holds only a sealed token. */
export function StartRunCard({ companies, period }: { companies: readonly { id: string; name: string }[]; period: string }) {
  const t = useTranslations('aiCentre.teams.startRun'), f = useFormatter();
  const [company, setCompany] = useState(companies[0]?.id ?? '');
  const [card, setCard] = useState<Card | null>(null);
  const [busy, setBusy] = useState<'prepare' | 'confirm' | 'discard' | null>(null);
  const [refusal, setRefusal] = useState<StartRunRefusal | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  const status = useRef<HTMLDivElement>(null);
  // The buttons leave with the outcome, so keyboard focus moves to it.
  useEffect(() => { if (opened) status.current?.focus(); }, [opened]);
  const month = (value: string) => f.dateTime(new Date(`${value}-01T00:00:00Z`), { month: 'long', year: 'numeric', timeZone: 'UTC' });

  async function press(kind: 'prepare' | 'confirm' | 'discard') {
    if (busy) return;
    setBusy(kind); setRefusal(null);
    try {
      if (kind === 'prepare') {
        const result = await prepareStartRunAction({ companyId: company, payPeriod: period });
        if (result.kind === 'card') setCard(result); else setRefusal(result.reason);
      } else if (card) {
        const result = kind === 'confirm' ? await confirmStartRunAction({ token: card.token }) : await discardStartRunAction({ token: card.token });
        if (result.kind === 'refused') setRefusal(result.reason);
        // A card that was refused as changed or expired is spent: check again.
        if (result.kind === 'done') setOpened(card.view.company);
        if (result.kind !== 'refused' || result.reason === 'changed' || result.reason === 'expired') setCard(null);
      }
    } catch { setRefusal('unavailable'); } finally { setBusy(null); }
  }

  return (
    <div data-testid="start-run" className="mt-3 rounded-lg border border-border p-3">
      {opened ? (
        <div ref={status} tabIndex={-1} role="status" className="text-sm">
          {t('done', { company: opened })} <Link href="/payroll" className="font-medium text-primary hover:underline">{t('openPayroll')}</Link>
        </div>
      ) : card ? (
        <>
          <h4 className="text-sm font-semibold">{t('cardTitle', { company: card.view.company })}</h4>
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted-foreground">{t('month')}</dt><dd>{month(card.view.payPeriod)}</dd>
            <dt className="text-muted-foreground">{t('cycle')}</dt><dd>{card.view.cycle}</dd>
            <dt className="text-muted-foreground">{t('paymentDate')}</dt>
            <dd>{f.dateTime(new Date(`${card.view.paymentDate}T00:00:00Z`), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}</dd>
          </dl>
          <p className="mt-2 text-sm text-muted-foreground">{t('cardNote')}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button type="button" className={TARGET} disabled={busy !== null} onClick={() => press('confirm')}>{busy === 'confirm' ? t('opening') : t('confirm')}</Button>
            <Button type="button" variant="outline" className={TARGET} disabled={busy !== null} onClick={() => press('discard')}>{t('discard')}</Button>
          </div>
        </>
      ) : (
        <>
          <p className="text-sm">{t('intro')}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {companies.length > 1
              ? <ChoiceSelect aria-label={t('company')} value={company} onChange={setCompany} disabled={busy !== null}
                  options={companies.map(item => ({ value: item.id, label: item.name }))} className="min-w-56" />
              : <span className="text-sm font-medium">{companies[0]?.name}</span>}
            <Button type="button" variant="secondary" className={TARGET} disabled={busy !== null || !company} onClick={() => press('prepare')}>{busy === 'prepare' ? t('checking') : t('prepare')}</Button>
          </div>
        </>
      )}
      {refusal && <p role="alert" className="mt-2 text-sm text-destructive">{t(`refused.${refusal}`)}</p>}
    </div>
  );
}
