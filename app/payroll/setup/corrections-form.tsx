'use client';

import { startTransition, useActionState, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Switch } from '@/components/monolith/field';
import { savePayrollCorrections } from './corrections-actions';

type Labels = Record<
  'title' | 'label' | 'description' | 'unlockLabel' | 'unlockDescription' | 'scope' | 'readOnly' | 'save' | 'saving' | 'saved',
  string
>;

/** ADR-0162: the two tenant-wide payroll switches, saved together by a group administrator (read-only for others). */
export function PayrollCorrectionsForm({ resetEnabled, unlockEnabled, canEdit, labels }: {
  resetEnabled: boolean;
  unlockEnabled: boolean;
  canEdit: boolean;
  labels: Labels;
}) {
  const [state, action, pending] = useActionState(savePayrollCorrections, {});
  const [dirty, setDirty] = useState(false);
  const [reset, setReset] = useState(resetEnabled);
  const [unlock, setUnlock] = useState(unlockEnabled);
  return (
    <Card className="p-5">
      <form onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        setDirty(false);
        // Dispatch explicitly so React does not reset the switches after an action returns an error.
        startTransition(() => action(data));
      }}>
        <h2 className="sr-only">{labels.title}</h2>
        <fieldset disabled={!canEdit || pending} className="space-y-3">
          <div className="rounded-lg border border-border px-3 py-2">
            <Switch
              name="resetEnabled"
              label={labels.label}
              checked={reset}
              aria-describedby="payroll-corrections-description payroll-corrections-scope"
              onCheckedChange={(value) => { setReset(value); setDirty(true); }}
            />
            <p id="payroll-corrections-description" className="max-w-prose pb-1 text-sm text-muted-foreground">
              {labels.description}
            </p>
          </div>
          <div className="rounded-lg border border-border px-3 py-2">
            <Switch
              name="unlockEnabled"
              label={labels.unlockLabel}
              checked={unlock}
              aria-describedby="payroll-unlock-description payroll-corrections-scope"
              onCheckedChange={(value) => { setUnlock(value); setDirty(true); }}
            />
            <p id="payroll-unlock-description" className="max-w-prose pb-1 text-sm text-muted-foreground">
              {labels.unlockDescription}
            </p>
          </div>
          <p id="payroll-corrections-scope" className="text-sm text-muted-foreground">{labels.scope}</p>
          {canEdit && (
            <Button type="submit" variant="secondary" className="mt-1" disabled={pending} aria-busy={pending}>
              {pending ? labels.saving : labels.save}
            </Button>
          )}
        </fieldset>
        {!canEdit && <p className="mt-3 text-sm text-muted-foreground">{labels.readOnly}</p>}
        <div aria-live="polite" className="mt-2 text-sm">
          {state.error && <p role="alert" className="text-destructive">{state.error}</p>}
          {state.saved && !dirty && !pending && <p role="status">{labels.saved}</p>}
        </div>
      </form>
    </Card>
  );
}
