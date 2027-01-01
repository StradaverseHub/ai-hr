'use client';
/** Binds the BG CEO's move and lock actions and the app's confirm box to the Talent Box. */
import { useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import type { BgSeatPick } from '@/packs/performance/onehr/yearend-bg-box-host';
import type { TalentBox } from '@/packs/performance/onehr/yearend-talent-box-service';
import { boxStamp } from '@/packs/performance/onehr/yearend-talent-box-stamp';
import { YearendTalentBox, type TalentBoxConfirm } from '../../../onehr/yearend-talent-box';
import { lockOnBgTalentBox, moveOnBgTalentBox } from './actions';

export function BgTalentBoxScreen({ pick, unit, nav, box }: { pick: BgSeatPick; unit: string; nav: ReactNode; box: TalentBox }) {
  const router = useRouter();
  const [asking, setAsking] = useState<TalentBoxConfirm | null>(null);
  const answer = useRef<(yes: boolean) => void>(() => {});
  const done = (yes: boolean) => { setAsking(null); answer.current(yes); };
  return (
    <>
      <YearendTalentBox unit={unit} nav={nav} box={box}
        confirm={(next) => new Promise<boolean>((resolve) => { answer.current = resolve; setAsking(next); })}
        onMove={async (id, perf, pot, remark) => {
          const words = await moveOnBgTalentBox(pick, id, perf, pot, remark);
          router.refresh();
          return words;
        }}
        onLock={async () => {
          const words = await lockOnBgTalentBox(pick, boxStamp(box.people));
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
