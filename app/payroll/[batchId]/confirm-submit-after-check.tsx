'use client';

import { useRef, useState } from 'react';
import { OvertimeNotSent } from '@/components/overtime-not-sent';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import type { OvertimeNotSentRow } from '@/lib/attendance-pay-results';
import { checkOvertimeNotSent } from '../process/overtime-not-sent-action';

/**
 * Board 77cc26d7 — the Close button of a payroll run. Pressing it asks whether approved overtime of the month is in no payroll, and
 * then opens the question, with the warning in it when there is one: the question never changes its size while it is read, and the
 * page itself reads nothing for it. A warning only. A check that fails says so in the same place, and Yes stays as it is.
 * Put it inside the form that closes the run. `overtimeOf` null: a run that takes no overtime, so there is nothing to ask.
 */
export function ConfirmSubmitAfterCheck({ overtimeOf, title, description, confirmLabel, cancelLabel, children }: {
  overtimeOf: { companyId: string; payPeriod: string } | null;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel: string;
  children: React.ReactNode;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState(false);
  const [found, setFound] = useState<{ rows: readonly OvertimeNotSentRow[] | null } | null>(null);
  const open = async () => {
    if (asking || found) return;
    setAsking(true);
    const rows = overtimeOf ? await checkOvertimeNotSent({ companyIds: [overtimeOf.companyId], payPeriod: overtimeOf.payPeriod }).catch(() => null) : [];
    setAsking(false);
    setFound({ rows });
  };
  return (
    <>
      {/* Greyed, not disabled or marked busy, while it asks: a disabled button loses the focus that the question gives back to it, and a
          busy one grows by its turning mark. */}
      <Button ref={button} type="button" variant="secondary" aria-disabled={asking || undefined} className={asking ? 'opacity-50' : undefined} onClick={() => void open()}>
        {children}
      </Button>
      {found && (
        <ConfirmDialog
          variant="secondary"
          title={title}
          description={description}
          confirmLabel={confirmLabel}
          cancelLabel={cancelLabel}
          bodyIsWords
          onConfirm={() => button.current?.closest('form')?.requestSubmit()}
          onCancel={() => setFound(null)}
          onCloseAutoFocus={(event) => { event.preventDefault(); button.current?.focus(); }}
        >
          {found.rows?.length === 0 ? null : <div className="mt-4"><OvertimeNotSent rows={found.rows} closing /></div>}
        </ConfirmDialog>
      )}
    </>
  );
}
