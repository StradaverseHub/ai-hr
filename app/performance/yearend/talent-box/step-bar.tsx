'use client';
/** The named calibrator's steps: Save per part, then the box, with what is left. */
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import type { SeatPick } from '@/packs/performance/onehr/yearend-calib-host';
import type { StepPart, StepState } from '@/packs/performance/onehr/yearend-talent-box-step';
import { saveOnTalentBox } from './actions';

const PARTS = [['pm', 'Performance'], ['pot', 'Potential']] as const;

/** Stored UTC, shown in Malaysia time. */
const myt = (utc: string): string => new Date(`${utc.replace(' ', 'T')}Z`).toLocaleString('en-GB',
  { timeZone: 'Asia/Kuala_Lumpur', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const noteOf = (p: StepPart): string =>
  p.state === 'locked' ? 'Locked' : p.savedAt ? `Saved ${myt(p.savedAt)}` : 'Not saved yet';

export function StepBar({ pick, step, closed }: { pick: SeatPick; step: StepState; closed: boolean }) {
  const router = useRouter();
  const [asking, setAsking] = useState<'pm' | 'pot' | null>(null);
  const [words, setWords] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (axis: 'pm' | 'pot') => {
    setAsking(null);
    setBusy(true);
    setWords(await saveOnTalentBox(pick, axis));
    setBusy(false);
    router.refresh();
  };
  return (
    <section className="mb-3 rounded-xl border p-4 text-sm" aria-label="Talent Box steps">
      <ol className="flex flex-wrap items-center gap-6">
        {PARTS.map(([axis, label], i) => (
          <li key={axis} className="flex items-center gap-3">
            <span><b className="block">{i + 1}. {label}</b><span className="text-muted-foreground">{noteOf(step[axis])}</span></span>
          </li>
        ))}
        <li><b className="block">3. Talent Box</b>
          <span className="text-muted-foreground">
            {step.lock === 'locked' ? 'Locked' : step.lock === 'part locked' ? 'Part locked' : step.ready ? 'Ready to lock' : 'Left to do'}
          </span>
        </li>
      </ol>
      <div className="mt-3 flex justify-end gap-2">
        {PARTS.map(([axis, label]) => step[axis].state === 'locked' ? null : (
          <button key={axis} type="button" disabled={busy || closed || (axis === 'pot' && step.pm.state === 'open')}
            onClick={() => setAsking(axis)}>Save {label}</button>
        ))}
      </div>
      {words ? <p role="status" className="mt-2">{words}</p> : null}
      {asking && (
        <ConfirmDialog title={`Save ${asking === 'pm' ? 'Performance' : 'Potential'}?`}
          description="This marks the part as done for the Talent Box. You can still change bands until it is locked."
          confirmLabel="Save" variant="default" onConfirm={() => void save(asking)} onCancel={() => setAsking(null)} />
      )}
    </section>
  );
}
