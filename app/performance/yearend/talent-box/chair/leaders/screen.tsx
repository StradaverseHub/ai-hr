'use client';
/** Binds the Executive Chairman's move and lock actions and the app's confirm box to the Talent Box. */
import { useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import type { TalentBox } from '@/packs/performance/onehr/yearend-talent-box-service';
import { YearendTalentBox, type TalentBoxConfirm } from '../../../../onehr/yearend-talent-box';
import { lockOnChairLeaders, moveOnChairLeaders } from './actions';

export function ChairLeadersScreen({ title, unit, nav, box, stamp }: { title: string; unit: string; nav: ReactNode; box: TalentBox; stamp: string }) {
  const router = useRouter();
  const [asking, setAsking] = useState<TalentBoxConfirm | null>(null);
  const answer = useRef<(yes: boolean) => void>(() => {});
  const done = (yes: boolean) => { setAsking(null); answer.current(yes); };
  const after = async (call: Promise<string>) => { const words = await call; router.refresh(); return words; };
  return (
    <>
      <YearendTalentBox title={title} unit={unit} nav={nav} box={box} remarkOptional
        confirm={(next) => new Promise<boolean>((resolve) => { answer.current = resolve; setAsking(next); })}
        onMove={(id, perf, pot, remark) => after(moveOnChairLeaders(id, perf, pot, remark))}
        onLock={() => after(lockOnChairLeaders(stamp))} />
      {asking && (
        <ConfirmDialog title={asking.title} description={asking.message} confirmLabel={asking.ok}
          variant="default" onConfirm={() => done(true)} onCancel={() => done(false)} />
      )}
    </>
  );
}
