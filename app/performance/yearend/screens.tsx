'use client';
/** Binds the server actions to the two calibration screens. */
import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import type { SeatPick } from '@/packs/performance/onehr/yearend-calib-host';
import type { CalibTable } from '@/packs/performance/onehr/yearend-calib-table-service';
import type { DeptReview } from '@/packs/performance/onehr/yearend-dept-review-service';
import type { CalibAxis } from '@/packs/performance/onehr/yearend-released-band';
import { YearendCalibTable } from '../onehr/yearend-calib-table';
import { YearendDeptReview } from '../onehr/yearend-dept-review';
import { lockTable, moveBand, resetTable, saveHodBand } from './actions';

type Box = { title: string; message: string; ok: string; danger?: boolean };

export function HodScreen({ axis, review }: { axis: CalibAxis; review: DeptReview }) {
  const router = useRouter();
  return (
    <YearendDeptReview axis={axis} review={review} due={null} onSave={async (id, band, remark) => {
      const error = await saveHodBand(axis, id, band, remark);
      router.refresh();
      return error;
    }} />
  );
}

export function TableScreen({ axis, pick, table, nextHref }: { axis: CalibAxis; pick: SeatPick; table: CalibTable; nextHref: string }) {
  const router = useRouter();
  const [box, setBox] = useState<Box | null>(null);
  const answer = useRef<(yes: boolean) => void>(() => {});
  const done = (yes: boolean) => { setBox(null); answer.current(yes); };
  const then = async (run: Promise<string>) => { const words = await run; router.refresh(); return words; };
  return (
    <>
      <YearendCalibTable axis={axis} seat={pick.seat} table={table} waiting={[]} lockedOnTalentBox={false}
        confirm={(next) => new Promise<boolean>((resolve) => { answer.current = resolve; setBox(next); })}
        onMove={(id, band, remark) => then(moveBand(pick, axis, id, band, remark))}
        onReset={() => then(resetTable(pick, axis))}
        onLock={() => then(lockTable(pick, axis))}
        onNext={() => router.push(nextHref)} />
      {box && (
        <ConfirmDialog title={box.title} description={box.message} confirmLabel={box.ok}
          variant={box.danger ? 'destructive' : 'default'} onConfirm={() => done(true)} onCancel={() => done(false)} />
      )}
    </>
  );
}
