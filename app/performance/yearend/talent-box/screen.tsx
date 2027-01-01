'use client';
/** Binds the move and lock actions and the app's confirm box to the Talent Box. */
import { useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import type { SeatPick } from '@/packs/performance/onehr/yearend-calib-host';
import type { TalentBox } from '@/packs/performance/onehr/yearend-talent-box-service';
import type { StepState } from '@/packs/performance/onehr/yearend-talent-box-step';
import { StepBar } from './step-bar';
import { YearendTalentBox, type TalentBoxConfirm } from '../../onehr/yearend-talent-box';
import { lockOnTalentBox, moveOnTalentBox } from './actions';

export function TalentBoxScreen({ pick, unit, nav, box, step }: {
  pick: SeatPick; unit: string; nav: ReactNode; box: TalentBox; step: StepState | null;
}) {
  const router = useRouter();
  const [asking, setAsking] = useState<TalentBoxConfirm | null>(null);
  const answer = useRef<(yes: boolean) => void>(() => {});
  const done = (yes: boolean) => { setAsking(null); answer.current(yes); };
  return (
    <>
      {step && <StepBar pick={pick} step={step} closed={box.closedReason !== null} />}
      <YearendTalentBox unit={unit} nav={nav} box={box}
        confirm={(next) => new Promise<boolean>((resolve) => { answer.current = resolve; setAsking(next); })}
        onMove={async (id, perf, pot, remark) => {
          const words = await moveOnTalentBox(pick, id, perf, pot, remark);
          router.refresh();
          return words;
        }}
        onLock={async () => {
          const words = await lockOnTalentBox(pick);
          router.refresh();
          return words;
        }} />
      {asking && (
        <ConfirmDialog title={asking.title} description={asking.message} confirmLabel={asking.ok}
          variant="default" onConfirm={() => done(true)} onCancel={() => done(false)} />
      )}
    </>
  );
}
