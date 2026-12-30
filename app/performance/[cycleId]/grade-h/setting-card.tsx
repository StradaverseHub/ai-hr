'use client';
/** One setting card: saves alone, confirmed by name, with Save at the bottom right. A card that changes submitted results is
 *  checked first: the count goes in the confirm box and back with the save, and any edit after it asks for a new check. */
import { useActionState, useState, useTransition, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Button, Card } from '@/components/ui';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import type { GradehSettingAction, GradehSettingCheck } from '@/packs/performance/onehr/gradeh-settings-service';
import { checkGradehSettingAction, saveGradehSettingAction, type SettingState } from './actions';

export function SettingCard({ action, seen, title, confirm, check = false, children }: {
  action: GradehSettingAction; seen: string; title: string; confirm: string; check?: boolean; children: ReactNode;
}) {
  const t = useTranslations('gradehSettings');
  const [state, submit, pending] = useActionState<SettingState, FormData>(saveGradehSettingAction, {});
  const [found, setFound] = useState<{ after: SettingState; result: { error: string } | GradehSettingCheck } | null>(null);
  const [checking, startCheck] = useTransition();
  // A check counts until the card is edited or saved.
  const result = found?.after === state ? found.result : null;
  const checked = result && 'words' in result ? result : null;
  const error = result && 'error' in result ? result.error : result ? undefined : state.error;
  const runCheck = (form: HTMLFormElement | null) => {
    if (!form) return;
    const data = new FormData(form);
    startCheck(async () => {
      try {
        setFound({ after: state, result: await checkGradehSettingAction(data) });
      } catch {
        setFound({ after: state, result: { error: t('failed') } });
      }
    });
  };
  return (
    <Card className="p-5">
      <form action={submit} onChange={() => setFound(null)} className="space-y-3">
        <input type="hidden" name="action" value={action} />
        <input type="hidden" name="seen" value={seen} />
        {checked && Object.entries(checked.expect).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
        <h2 className="text-sm font-semibold">{title}</h2>
        <fieldset disabled={checking} className="flex flex-wrap items-end gap-3">{children}</fieldset>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {(checked || state.message) && <p role="status" className="text-sm">{checked ? checked.words : state.message}</p>}
        <div className="flex justify-end gap-2">
          {check && (
            <Button type="button" variant="outline" size="sm" disabled={checking || pending} onClick={(e) => runCheck(e.currentTarget.form)}>
              {t('check')}
            </Button>
          )}
          <ConfirmSubmit variant="default" size="sm" disableWhilePending disabled={pending || checking || (check && !checked)}
            title={t('saveTitle', { title })} confirmLabel={t('save')} description={checked ? `${confirm} ${checked.words}` : confirm}>
            {t('save')}
          </ConfirmSubmit>
        </div>
      </form>
    </Card>
  );
}
