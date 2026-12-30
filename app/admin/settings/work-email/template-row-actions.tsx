'use client';

import { useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import * as AlertDialog from '@radix-ui/react-alert-dialog';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { useDatabaseErrorText } from '@/components/database-error-text';
import { rowActionCls, rowActionMutedCls, rowActionsCls } from '@/components/settings-list';
import { Button } from '@/components/ui';
import { SameSpace } from '@/components/ui/same-space';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import { cn } from '@/lib/utils';
import type { WorkEmailActionResult } from './actions';
import { copyWorkEmailTemplateHref, editWorkEmailTemplateHref } from './navigation';

/**
 * Board 59c30760: Edit, Duplicate, Deactivate or Activate, and Delete for one template in the list.
 *
 * DUPLICATE opens the form with a copy, Inactive and unsaved. DELETE is there only while the template is inactive (its place is
 * kept, so no row moves when a template is switched off) and asks first: the addresses it made stay on the employees. While a
 * template is open in the form below, its status is changed there: a press here would draw the form again and drop what is typed.
 */
export function WorkEmailTemplateRowActions({ template, place, open = false, setActive, remove }: {
  template: { id: string; name: string; active: boolean; editable: boolean };
  place: string;
  /** This template is in the form below. */
  open?: boolean;
  setActive: (p: { id: string; active: boolean }) => Promise<WorkEmailActionResult>;
  remove: (p: { id: string }) => Promise<WorkEmailActionResult>;
}) {
  const t = useTranslations('workEmailSettings');
  const errorText = useDatabaseErrorText();
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const inFlight = useRef(false);
  const deleteRef = useRef<HTMLButtonElement>(null);
  const gone = useRef(false);

  const run = (work: () => Promise<WorkEmailActionResult>, done: string, deletes = false) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setError(null);
    start(async () => {
      try {
        const result = await work();
        if (!result.ok) {
          const message = errorText(result.message);
          if (asking) setError(message); else toast.error(message);
          return;
        }
        gone.current = deletes;
        toast.success(done);
        setAsking(false);
        redrawPageKeepingFrame(router);
      } catch {
        if (asking) setError(t('requestFailed')); else toast.error(t('requestFailed'));
      } finally {
        inFlight.current = false;
      }
    });
  };
  const held = open ? { title: t('openBelow') } : {};
  const close = () => { if (!inFlight.current) { setAsking(false); setError(null); } };

  return (
    <div className={cn(rowActionsCls, 'flex-nowrap justify-start whitespace-nowrap')}>
      {template.editable && <Link href={editWorkEmailTemplateHref(template.id, place)} aria-label={`${t('edit')}: ${template.name}`} className={rowActionCls}>{t('edit')}</Link>}
      <Link href={copyWorkEmailTemplateHref(template.id, place)} aria-label={`${t('duplicate')}: ${template.name}`} className={rowActionCls}>{t('duplicate')}</Link>
      {template.editable && (
        <>
          <button type="button" aria-label={`${t(template.active ? 'deactivate' : 'activate')}: ${template.name}`} disabled={pending || open} {...held}
            onClick={() => run(() => setActive({ id: template.id, active: !template.active }), t(template.active ? 'deactivated' : 'activated', { name: template.name }))}
            className={`${rowActionMutedCls} disabled:opacity-60`}>
            <SameSpace show={template.active ? 'deactivate' : 'activate'} options={[{ key: 'deactivate', text: t('deactivate') }, { key: 'activate', text: t('activate') }]} />
          </button>
          <button ref={deleteRef} type="button" aria-label={`${t('delete')}: ${template.name}`} disabled={pending || open || template.active} {...held} onClick={() => setAsking(true)}
            className={`text-xs font-medium text-destructive hover:underline disabled:opacity-60 ${template.active ? 'invisible' : ''}`}>{t('delete')}</button>
        </>
      )}
      <AlertDialog.Root open={asking} onOpenChange={(open) => { if (!open) close(); }}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
          <AlertDialog.Content aria-busy={pending} onCloseAutoFocus={(event) => {
            event.preventDefault();
            // The row is about to go with its template: the focus moves to the list's own button instead of nowhere.
            (gone.current ? document.querySelector<HTMLElement>('[data-work-email-new]') : deleteRef.current)?.focus();
          }}
            className="fixed left-1/2 top-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-border bg-popover p-6 text-popover-foreground shadow-lg">
            <AlertDialog.Title className="text-base font-semibold [overflow-wrap:anywhere]">{t('deleteTitle', { name: template.name })}</AlertDialog.Title>
            <AlertDialog.Description className="mt-2 text-sm text-muted-foreground">{t('deleteBody')}</AlertDialog.Description>
            {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <AlertDialog.Cancel asChild><Button type="button" variant="outline" disabled={pending}>{t('cancel')}</Button></AlertDialog.Cancel>
              <Button type="button" variant="destructive" disabled={pending} onClick={() => run(() => remove({ id: template.id }), t('deleted', { name: template.name }), true)}>{t('delete')}</Button>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </div>
  );
}
