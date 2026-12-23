'use client';
/**
 * a32e894e revision 4 — WHAT CAN BE DONE TO A LEAVE TYPE FROM OUTSIDE ITS TABS: the Active / Inactive switch, Duplicate and
 * Delete. One set of parts, drawn on every row of the list and in the header of the leave type's own screen, so the two
 * places look the same, ask the same and say the same.
 *
 * SAME PLACE, SAME SIZE. The word beside the switch keeps the width of the longer of the two words, and the buttons fill
 * equal columns (`LEAVE_TYPE_ACTION_CLS`), so nothing shifts when a leave type is switched and every row lines up.
 *
 * NOTHING HERE DECIDES. The server is asked for one leave type when a prompt opens (types/leave-type-check-actions.ts) and
 * decides again when it is confirmed (core/admin.ts). The switch moves only after the server has accepted; a refusal
 * leaves it where it was and shows the reason.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import * as Dialog from '@radix-ui/react-dialog';
import { archiveLeaveTypeAction, deleteLeaveTypeAction, duplicateLeaveTypeAction } from '@/app/admin/actions';
import { Button, ErrorBanner, Field, inputCls } from '@/components/ui';
import { ConfirmDialog, NoticeDialog } from '@/components/ui/confirm-submit';
import { DeleteConfirm } from '@/components/ui/delete-confirm';
import { Switch } from '@/components/monolith/field';
import { useActionFeedbackToast } from '@/components/ui/toast-trigger';
import { useAskBeforeLeavingLeaveType } from '@/components/leave-type-unsaved';
import { isHandledActionRedirect } from '@/lib/action-feedback-result';
import { inAppHref, redrawPageKeepingFrame, splitActionFeedback } from '@/lib/action-navigation';
import { cn } from '@/lib/utils';
import { checkLeaveTypeDeleteAction, checkLeaveTypeInactiveAction } from './leave-type-check-actions';

/** One leave type as its controls need it. Plain data: the pages hand it across the boundary. */
export type LeaveTypeControlData = {
  id: string;
  name: string;
  code: string;
  archived: boolean;
  /** The leave type it takes its balance from (and so will a duplicate), by name. */
  balanceSourceName: string | null;
  /** It earns through the year (Earned Accrual, Annual Leave only), which a duplicate cannot. */
  earnedNotCopied: boolean;
};

/**
 * The outline every action button of a leave type is drawn as: one height, one shape, the width of its column. No
 * `border-input` here: the Atelier theme restyles that class, and Delete would lose its red. `ui-control` gives Edit, which
 * is a link, the height the app gives every button on a phone or a touch screen (app/globals.css).
 */
export const LEAVE_TYPE_ACTION_CLS =
  'ui-control h-9 w-full min-w-0 rounded-full border border-foreground/60 bg-transparent px-2 text-[13px] text-foreground hover:bg-accent monolith:px-2';
const DELETE_CLS =
  'border-red-700 text-red-700 hover:bg-red-50 dark:border-red-400 dark:bg-transparent dark:text-red-400 dark:hover:bg-red-950/40';

/** More waiting applications than this are not counted one by one (core/admin.ts leaveTypeArchiveCheck). */
const COUNT_CAP = 1000;

/** One question or save at a time. A failure nobody planned for (no connection) becomes a message, never silence. */
function useOneAtATime(onFailure: () => void) {
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const run = async (work: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      await work();
    } catch (e) {
      if (mounted.current && !isHandledActionRedirect(e)) onFailure();
    } finally {
      running.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  return { busy, run };
}

/** Puts focus back on the control a prompt was opened from: the prompts have no trigger of their own. */
const returnFocusTo = (control: { current: HTMLElement | null }) => (event: Event) => {
  if (!control.current?.isConnected) return;
  event.preventDefault();
  control.current.focus();
};

type SwitchPrompt = { kind: 'confirm'; pending: number } | { kind: 'refused'; reason: string };

export function LeaveTypeStatusSwitch({ type }: { type: LeaveTypeControlData }) {
  const t = useTranslations('admin.leaveTypeList');
  const tStatus = useTranslations('admin.leaveConfigTypes.status');
  const tLeave = useTranslations('admin.leave');
  const router = useRouter();
  const control = useRef<HTMLInputElement | null>(null);
  const [prompt, setPrompt] = useState<SwitchPrompt | null>(null);
  // What the server has just accepted, shown until the page is drawn again with it.
  const [accepted, setAccepted] = useState<boolean | null>(null);
  useEffect(() => { setAccepted(null); }, [type]);
  const active = accepted ?? !type.archived;
  const { busy, run } = useOneAtATime(() => setPrompt({ kind: 'refused', reason: t('checkFailed') }));

  const save = (toActive: boolean) => run(async () => {
    const form = new FormData();
    form.set('id', type.id);
    form.set('archived', String(!toActive));
    const result = await archiveLeaveTypeAction(form);
    if (!result.ok) return setPrompt({ kind: 'refused', reason: result.error });
    setAccepted(toActive);
    redrawPageKeepingFrame(router);
  });
  const askToSwitchOff = () => run(async () => {
    const check = await checkLeaveTypeInactiveAction(type.id);
    setPrompt(check.ok ? { kind: 'confirm', pending: check.pendingApplications } : { kind: 'refused', reason: check.error });
  });

  return (
    <>
      <Switch
        ref={control}
        variant="status"
        checked={active}
        aria-label={type.name}
        aria-busy={busy || undefined}
        data-testid={`leave-type-status-${type.id}`}
        onCheckedChange={(checked) => void (checked ? save(true) : askToSwitchOff())}
        label={
          <span className="grid" data-testid="leave-type-status-word">
            {/* Both words share one place, so the column is as wide as the longer one whichever is shown. */}
            {([true, false] as const).map((on) => (
              <span key={String(on)} aria-hidden={on !== active || undefined}
                className={cn('col-start-1 row-start-1', on !== active && 'invisible', !on && 'text-muted-foreground')}>
                {tStatus(on ? 'active' : 'inactive')}
              </span>
            ))}
          </span>
        }
      />
      {prompt?.kind === 'confirm' ? (
        <ConfirmDialog
          variant="default"
          title={t('inactiveTitle', { name: type.name })}
          description={[
            t('inactiveBody'),
            prompt.pending > 0 ? t('inactivePending', { count: prompt.pending > COUNT_CAP ? '1,000+' : String(prompt.pending) }) : null,
          ].filter(Boolean).join(' ')}
          confirmLabel={t('makeInactive')}
          cancelLabel={tLeave('cancel')}
          onConfirm={() => void save(false)}
          onCancel={() => setPrompt((p) => (p?.kind === 'confirm' ? null : p))}
          onCloseAutoFocus={returnFocusTo(control)}
        />
      ) : null}
      {prompt?.kind === 'refused' ? (
        <NoticeDialog
          title={t('switchRefusedTitle', { name: type.name })}
          description={prompt.reason}
          closeLabel={t('close')}
          onClose={() => setPrompt(null)}
          onCloseAutoFocus={returnFocusTo(control)}
        />
      ) : null}
    </>
  );
}

type DeletePrompt = { kind: 'confirm' } | { kind: 'refused'; reason: string };

/** `onDeleted`: what the place it stands in does next (the list draws itself again; the header goes to the list). */
export function LeaveTypeDeleteButton({ type, onDeleted }: { type: LeaveTypeControlData; onDeleted: () => void }) {
  const t = useTranslations('admin.leaveTypeList');
  const tLeave = useTranslations('admin.leave');
  const showFeedback = useActionFeedbackToast();
  const control = useRef<HTMLButtonElement | null>(null);
  const [prompt, setPrompt] = useState<DeletePrompt | null>(null);
  const { busy, run } = useOneAtATime(() => setPrompt({ kind: 'refused', reason: t('checkFailed') }));

  const ask = () => run(async () => {
    const check = await checkLeaveTypeDeleteAction(type.id);
    setPrompt(check.allowed ? { kind: 'confirm' } : { kind: 'refused', reason: check.reason });
  });
  const remove = () => run(async () => {
    const form = new FormData();
    form.set('id', type.id);
    const result = await deleteLeaveTypeAction(form);
    if (!result.ok) return setPrompt({ kind: 'refused', reason: result.error });
    showFeedback(new URLSearchParams({ toast: t('deleted', { name: type.name }) }));
    onDeleted();
  });

  return (
    <>
      <Button
        ref={control}
        type="button"
        size="sm"
        variant="destructive"
        className={cn(LEAVE_TYPE_ACTION_CLS, DELETE_CLS)}
        aria-label={t('deleteNamed', { name: type.name })}
        aria-disabled={busy || undefined}
        data-testid={`leave-type-delete-${type.id}`}
        onClick={() => { void ask(); }}
      >
        {tLeave('delete')}
      </Button>
      {prompt?.kind === 'confirm' ? (
        <DeleteConfirm
          name={type.name}
          effect="erased"
          onConfirm={() => void remove()}
          onCancel={() => setPrompt((p) => (p?.kind === 'confirm' ? null : p))}
          onCloseAutoFocus={returnFocusTo(control)}
        />
      ) : null}
      {prompt?.kind === 'refused' ? (
        <NoticeDialog
          title={t('blockedTitle', { name: type.name })}
          description={prompt.reason}
          closeLabel={t('close')}
          onClose={() => setPrompt(null)}
          onCloseAutoFocus={returnFocusTo(control)}
        />
      ) : null}
    </>
  );
}

/** `openNow`: an older `?duplicate=` link asks for this prompt on arrival. */
export function LeaveTypeDuplicateButton({ type, openNow = false }: { type: LeaveTypeControlData; openNow?: boolean }) {
  const t = useTranslations('admin.leaveConfigTypes.duplicate');
  const tList = useTranslations('admin.leaveTypeList');
  const router = useRouter();
  const showFeedback = useActionFeedbackToast();
  const askFirst = useAskBeforeLeavingLeaveType();
  const control = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(openNow);
  const [error, setError] = useState<string | null>(null);
  const { busy, run } = useOneAtATime(() => setError(tList('checkFailed')));

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run(async () => {
      setError(null);
      const result = await duplicateLeaveTypeAction(form);
      if (!result.ok) return setError(result.error);
      const target = inAppHref(result.navigate);
      if (!target) return;
      const { href, feedback } = splitActionFeedback(target);
      setOpen(false);
      showFeedback(feedback);
      router.push(href);
    });
  };

  return (
    <>
      <Button
        ref={control}
        type="button"
        size="sm"
        variant="secondary"
        className={LEAVE_TYPE_ACTION_CLS}
        aria-label={tList('duplicateNamed', { name: type.name })}
        data-testid={`leave-type-duplicate-${type.id}`}
        onClick={() => askFirst(() => { setError(null); setOpen(true); })}
      >
        {t('button')}
      </Button>
      <Dialog.Root open={open} onOpenChange={(next) => { if (!busy) setOpen(next); }}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
          <Dialog.Content
            data-testid="leave-type-duplicate-dialog"
            onCloseAutoFocus={returnFocusTo(control)}
            className="fixed left-1/2 top-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-border bg-popover p-6 text-popover-foreground shadow-lg"
          >
            <Dialog.Title className="text-base font-semibold">{t('title', { name: type.name })}</Dialog.Title>
            <Dialog.Description className="mt-1.5 text-sm text-muted-foreground">{t('intro')}</Dialog.Description>
            <form onSubmit={submit} className="mt-4 grid grid-cols-1 items-end gap-3 sm:grid-cols-2">
              <input type="hidden" name="sourceId" value={type.id} />
              {error ? (
                <div className="col-span-full">
                  <ErrorBanner message={error} />
                </div>
              ) : null}
              <Field label={t('code')}>
                <input name="code" required defaultValue={`${type.code}_COPY`.slice(0, 32)} className={`${inputCls} uppercase`} />
              </Field>
              <Field label={t('name')}>
                <input name="name" required defaultValue={t('defaultName', { name: type.name })} className={inputCls} />
              </Field>
              <p className="col-span-full text-xs text-muted-foreground">{t('copies')}</p>
              {type.balanceSourceName ? (
                <p className="col-span-full text-xs text-amber-800 dark:text-amber-300" data-testid="duplicate-shared-balance">
                  {t('sharedBalance', { source: type.balanceSourceName })}
                </p>
              ) : null}
              {type.earnedNotCopied ? (
                <p className="col-span-full text-xs text-amber-800 dark:text-amber-300" data-testid="duplicate-earned-not-copied">
                  {t('earnedNotCopied')}
                </p>
              ) : null}
              <div className="col-span-full mt-1 flex justify-end gap-2">
                <Dialog.Close asChild>
                  <Button type="button" variant="outline">{t('cancel')}</Button>
                </Dialog.Close>
                <Button type="submit" actionKind="saving" aria-busy={busy || undefined} data-testid="duplicate-confirm">{t('confirm')}</Button>
              </div>
            </form>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
