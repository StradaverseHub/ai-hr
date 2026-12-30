'use client';
/** One setting card: saves alone, confirmed by name, with Save at the bottom right. */
import { useActionState, type ReactNode } from 'react';
import { Card } from '@/components/ui';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import type { GradehSettingAction } from '@/packs/performance/onehr/gradeh-settings-service';
import { saveGradehSettingAction, type SettingState } from './actions';

export function SettingCard({ action, seen, title, confirm, children }: {
  action: GradehSettingAction; seen: string; title: string; confirm: string; children: ReactNode;
}) {
  const [state, submit, pending] = useActionState<SettingState, FormData>(saveGradehSettingAction, {});
  return (
    <Card className="p-5">
      <form action={submit} className="space-y-3">
        <input type="hidden" name="action" value={action} />
        <input type="hidden" name="seen" value={seen} />
        <h2 className="text-sm font-semibold">{title}</h2>
        <div className="flex flex-wrap items-end gap-3">{children}</div>
        {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
        {state.message && <p role="status" className="text-sm">{state.message}</p>}
        <div className="flex justify-end">
          <ConfirmSubmit variant="default" size="sm" disableWhilePending disabled={pending}
            title={`Save ${title}?`} confirmLabel="Save" description={confirm}>
            Save
          </ConfirmSubmit>
        </div>
      </form>
    </Card>
  );
}
