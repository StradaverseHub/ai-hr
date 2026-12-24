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
import type { HiringTemplateActionResult } from './actions';
import { editHiringTemplateHref, viewHiringTemplateHref } from './navigation';

/**
 * Board 85115f2d: View, Edit, Deactivate or Activate, and Delete for one template in the list.
 *
 * DELETE asks first and says how many employees were created with the template: they keep their information. The same box
 * offers Deactivate, which hides the template from Create New Employee and can be undone. Plain links, not the app's prefetch
 * on intent: an Edit page opened right after a save must show what was saved.
 */
export function HiringTemplateRowActions({ template, setActive, remove }: {
  template: { id: string; name: string; active: boolean; used: number; editable: boolean };
  setActive: (p: { id: string; active: boolean }) => Promise<HiringTemplateActionResult>;
  remove: (p: { id: string }) => Promise<HiringTemplateActionResult>;
}) {
  const t = useTranslations('hiringDefaults.templates');
  const errorText = useDatabaseErrorText();
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const inFlight = useRef(false);
  const deleteRef = useRef<HTMLButtonElement>(null);
  const gone = useRef(false);

  const run = (work: () => Promise<HiringTemplateActionResult>, done: string, deletes = false) => {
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
  const changeActive = (active: boolean) =>
    run(() => setActive({ id: template.id, active }), t(active ? 'activated' : 'deactivated', { name: template.name }));
  const close = () => { if (!inFlight.current) { setAsking(false); setError(null); } };

  return (
    <div className={cn(rowActionsCls, 'flex-nowrap whitespace-nowrap')}>
      <Link href={viewHiringTemplateHref(template.id)} aria-label={`${t('view')}: ${template.name}`} className={rowActionCls}>{t('view')}</Link>
      {template.editable && (
        <>
          <Link href={editHiringTemplateHref(template.id)} aria-label={`${t('edit')}: ${template.name}`} className={rowActionCls}>{t('edit')}</Link>
          <button type="button" aria-label={`${t(template.active ? 'deactivate' : 'activate')}: ${template.name}`} disabled={pending} onClick={() => changeActive(!template.active)}
            className={`${rowActionMutedCls} disabled:opacity-60`}>
            <SameSpace show={template.active ? 'deactivate' : 'activate'} options={[{ key: 'deactivate', text: t('deactivate') }, { key: 'activate', text: t('activate') }]} />
          </button>
          <button ref={deleteRef} type="button" aria-label={`${t('delete')}: ${template.name}`} disabled={pending} onClick={() => setAsking(true)}
            className="text-xs font-medium text-destructive hover:underline disabled:opacity-60">{t('delete')}</button>
        </>
      )}
      <AlertDialog.Root open={asking} onOpenChange={(open) => { if (!open) close(); }}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
          <AlertDialog.Content aria-busy={pending} onCloseAutoFocus={(event) => {
            event.preventDefault();
            // The row is about to go with its template: the focus moves to the list's own button instead of nowhere.
            (gone.current ? document.querySelector<HTMLElement>('[data-hiring-template-create]') : deleteRef.current)?.focus();
          }}
            className="fixed left-1/2 top-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-border bg-popover p-6 text-popover-foreground shadow-lg">
            <AlertDialog.Title className="text-base font-semibold [overflow-wrap:anywhere]">{t('deleteTitle', { name: template.name })}</AlertDialog.Title>
            <AlertDialog.Description className="mt-2 text-sm text-muted-foreground">{t('deleteBody', { count: template.used })}</AlertDialog.Description>
            {template.active && <p className="mt-2 text-sm text-muted-foreground">{t('deleteInstead')}</p>}
            {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <AlertDialog.Cancel asChild><Button type="button" variant="outline" disabled={pending}>{t('cancel')}</Button></AlertDialog.Cancel>
              {template.active && <Button type="button" variant="outline" disabled={pending} onClick={() => changeActive(false)}>{t('deactivateInstead')}</Button>}
              <Button type="button" variant="destructive" disabled={pending} onClick={() => run(() => remove({ id: template.id }), t('deleted', { name: template.name }), true)}>{t('delete')}</Button>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </div>
  );
}
