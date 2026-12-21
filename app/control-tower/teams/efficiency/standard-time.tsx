'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import { MAX_STANDARD_MINUTES, type WorkKind } from '@/core/teams/efficiency-limits';
import type { TeamKey } from '@/core/teams/definitions';
import { setStandardTimeAction, type StandardTimeResult } from './actions';

/** One kind of work's standard minutes, for a holder of Workforce insights. Empty clears it. */
export function StandardTime({ team, kind, minutes, label }: { team: TeamKey; kind: WorkKind; minutes: number | null; label: string }) {
  const t = useTranslations('aiCentre.teams.efficiency'), router = useRouter();
  const [value, setValue] = useState(minutes === null ? '' : String(minutes));
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<StandardTimeResult | null>(null);
  const changed = value.trim() !== (minutes === null ? '' : String(minutes));
  async function save() {
    if (busy) return;
    setBusy(true); setResult(null);
    try {
      const next = await setStandardTimeAction({ team, kind, minutes: value.trim() === '' ? null : Number(value) });
      setResult(next);
      if (next.kind === 'saved') redrawPageKeepingFrame(router);
    } catch { setResult({ kind: 'refused', reason: 'unavailable' }); } finally { setBusy(false); }
  }
  return (
    <form className="flex flex-wrap items-center gap-2" onSubmit={event => { event.preventDefault(); void save(); }}>
      <input type="number" inputMode="numeric" min={1} max={MAX_STANDARD_MINUTES} step={1} value={value} disabled={busy}
        aria-label={t('standard.field', { kind: label })} onChange={event => setValue(event.target.value)}
        className="min-h-9 w-20 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11" />
      <span className="text-xs text-muted-foreground">{t('standard.unit')}</span>
      {changed && <Button type="submit" variant="outline" disabled={busy} className="pointer-coarse:min-h-11">{t('standard.save')}</Button>}
      {result?.kind === 'saved' && <span role="status" className="text-xs">{t('standard.saved')}</span>}
      {result?.kind === 'refused' && <span role="alert" className="text-xs text-destructive">{t(`standard.refused.${result.reason}`)}</span>}
    </form>
  );
}
