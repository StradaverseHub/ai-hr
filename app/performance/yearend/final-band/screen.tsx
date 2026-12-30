'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button, inputCls } from '@/components/ui';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import type { FinalBandAxis, FinalBandPage } from '@/packs/performance/onehr/yearend-final-band-host';
import { sendFinalBand } from './actions';

const PATH = '/performance/yearend/final-band';
/** OneHR's limit, as the service and the database count it: characters, with runs of space counted once. */
const REMARK_MAX = 1000;
const remarkLength = (remark: string) => [...remark.split(/\s+/).filter(Boolean).join(' ')].length;
type Pending = { axis: FinalBandAxis; band: string | null };

export function FinalBand({ find, cycle, matches, person, axes }: FinalBandPage & { find: string }) {
  const router = useRouter();
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<Pending | null>(null);
  const [remark, setRemark] = useState('');
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [busy, start] = useTransition();

  const ask = (next: Pending) => { setRemark(''); setResult(null); setPending(next); };
  const send = () => {
    if (!pending || !person) return;
    const command = { axis: pending.axis.axis, personId: person.id, band: pending.band, remark };
    setPending(null);
    start(async () => {
      setResult(await sendFinalBand(command));
      router.refresh();
    });
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold">Final bands</h1>
        <p className="text-sm text-muted-foreground">{cycle ? `${cycle} · super admin only` : 'No Year-End cycle is active.'}</p>
      </div>
      <form action={PATH} className="flex gap-2">
        <input className={inputCls} name="find" defaultValue={find} aria-label="Name or Employee ID" placeholder="Name or Employee ID" />
        <Button type="submit" size="sm" variant="outline">Find</Button>
      </form>
      {matches.length ? (
        <ul className="divide-y divide-border rounded-lg border border-border text-sm">
          {matches.map((m) => (
            <li key={m.id} className="px-3 py-2">
              <Link href={`${PATH}?person=${m.id}`}>{m.name}</Link>
              <span className="ml-3 text-muted-foreground">{m.meta}</span>
            </li>
          ))}
        </ul>
      ) : find.trim().length >= 2 ? <p className="text-sm text-muted-foreground">Nobody matches.</p> : null}
      {result ? <p role="status" className={result.ok ? 'text-sm' : 'text-sm text-destructive'}>{result.message}</p> : null}
      {person ? (
        <section className="space-y-3">
          <h2 className="text-base font-semibold">{person.name} <span className="text-sm font-normal text-muted-foreground">{person.meta}</span></h2>
          {axes.map((a) => {
            const band = picked[`${person.id}.${a.axis}`] ?? '';
            return (
              <div key={a.axis} className="space-y-2 rounded-lg border border-border p-4 text-sm">
                <h3 className="font-semibold">{a.title}</h3>
                <p>Final band: <strong>{a.now}</strong>{a.from ? ` (${a.from})` : ''}</p>
                {a.comingIn !== null ? <p className="text-muted-foreground">Coming in: {a.comingIn} · Group People: {a.now}</p> : null}
                {a.refused ? <p className="text-muted-foreground">{a.refused}</p> : (
                  <div className="flex flex-wrap justify-end gap-2">
                    {a.comingIn !== null ? (
                      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => ask({ axis: a, band: null })}>
                        Keep the calibrated band
                      </Button>
                    ) : null}
                    <select className={inputCls} style={{ width: 'auto' }} aria-label={`Final band, ${a.title}`} value={band}
                      onChange={(e) => setPicked({ ...picked, [`${person.id}.${a.axis}`]: e.target.value })}>
                      <option value="">Leave it as it is</option>
                      {a.bands.map((b) => <option key={b} value={b}>{b}</option>)}
                    </select>
                    <Button type="button" size="sm" disabled={busy || !band} onClick={() => ask({ axis: a, band })}>Set the final band</Button>
                  </div>
                )}
              </div>
            );
          })}
        </section>
      ) : null}
      {pending && person ? (
        <ConfirmDialog
          title={pending.band ? 'Set the final band?' : 'Keep the calibrated band?'}
          description={pending.band
            ? `${person.name}, ${cycle}: ${pending.axis.title} ${pending.band}. It is the final band, above every round, and nobody moves it after. Nobody is emailed.`
            : `${person.name}, ${cycle}: this clears Group People's ${pending.axis.title.toLowerCase()} band ${pending.axis.now}. Nobody is emailed.`}
          confirmLabel={pending.band ? 'Set the final band' : 'Keep the calibrated band'}
          variant="default"
          onConfirm={send}
          onCancel={() => setPending(null)}
        >
          <label className="mt-3 block text-sm">
            Your remark (needed, goes in the audit trail)
            <textarea className={`${inputCls} mt-1 h-24`} value={remark} onChange={(e) => setRemark(e.target.value)} required />
            <span className={`block text-right text-xs ${remarkLength(remark) > REMARK_MAX ? 'text-destructive' : 'text-muted-foreground'}`}>
              {remarkLength(remark)}/{REMARK_MAX}
            </span>
          </label>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
