'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import * as Dialog from '@radix-ui/react-dialog';
import { Button, ErrorBanner, buttonVariants, inputCls } from '@/components/ui';
import { NoSearchResults } from '@/components/ui/no-search-results';
import { SteadySubmit } from '@/components/ui/steady-submit';
import { useActionFeedbackToast } from '@/components/ui/toast-trigger';
import { isHandledActionRedirect } from '@/lib/action-feedback-result';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';

/** One company the administrator manages, and whether Half-day deduction is on for it. */
export type HalfDayCompany = { id: string; name: string; on: boolean };
/** `setLeaveHalfDayFullDeductionCompaniesAction`: the companies posted are on, every other one of the administrator's off. */
export type SaveHalfDayCompanies = (formData: FormData) => Promise<{ ok: true } | { ok: false; error: string }>;

/**
 * a708233b: Half-day deduction, the company setting, under "Allow Full-Day Deduction for Half-Day Shifts" in Leave Duration
 * Calculation (54667f1a). It is not part of the leave type: in the companies ticked here, full-day leave on a half-day shift
 * deducts 1 day for EVERY leave type, whatever the box above says. This is the only place it is set, so the line is shown
 * when no company has it on as well, and for every leave type.
 *
 * It stands beside the card's form, never inside it: it saves by itself, at once, and changing it does not mark the card
 * as changed. `companies` is every company the administrator manages, and no other; the service decides that again.
 */
export function HalfDayCompanies({ companies, saveAction }: { companies: HalfDayCompany[]; saveAction: SaveHalfDayCompanies }) {
  const t = useTranslations('admin.leave');
  const tBar = useTranslations('admin.leaveConfigTypes.saveBar');
  const router = useRouter();
  const showFeedback = useActionFeedbackToast();
  const ids = useId();
  const change = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  // What the server has just accepted, shown until the page is drawn again with it.
  const [accepted, setAccepted] = useState<ReadonlySet<string> | null>(null);
  useEffect(() => { setAccepted(null); }, [companies]);
  if (companies.length === 0) return null;
  const current = accepted ? companies.map((c) => ({ ...c, on: accepted.has(c.id) })) : companies;
  const on = current.filter((c) => c.on).length;

  const saved = (selected: ReadonlySet<string>) => {
    setAccepted(selected);
    setOpen(false);
    showFeedback(new URLSearchParams({ toast: tBar('saved') }));
    redrawPageKeepingFrame(router);
  };

  return (
    <div
      data-testid="half-day-companies"
      className="space-y-1 rounded-lg border border-sky-200 bg-sky-50/50 px-3 py-2.5 text-xs text-sky-800 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-300"
    >
      <p id={`${ids}-title`} className="text-sm font-semibold">{t('halfDayDeductionTitle')}</p>
      <p id={`${ids}-state`} data-testid="half-day-companies-state">
        {on === 0 ? t('halfDayDeductionNone') : t('halfShiftCompanies', { count: on })}
      </p>
      <Button
        ref={change}
        id={`${ids}-change`}
        type="button"
        size="sm"
        variant="outline"
        className="mt-1"
        aria-labelledby={`${ids}-change ${ids}-title`}
        aria-describedby={`${ids}-state`}
        data-testid="half-day-companies-change"
        onClick={() => setOpen(true)}
      >
        {t('halfDayDeductionChange')}
      </Button>
      <Dialog.Root open={open} onOpenChange={(next) => { if (!busy) setOpen(next); }}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
          <Dialog.Content
            data-testid="half-day-companies-dialog"
            onCloseAutoFocus={(event) => {
              if (!change.current?.isConnected) return;
              event.preventDefault();
              change.current.focus();
            }}
            className="fixed left-1/2 top-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-border bg-popover p-6 text-popover-foreground shadow-lg"
          >
            <Dialog.Title className="text-base font-semibold">{t('halfDayDeductionTitle')}</Dialog.Title>
            <Dialog.Description className="mt-1.5 text-sm text-muted-foreground">{t('halfDayDeductionDialogHelp')}</Dialog.Description>
            {/* Mounted with the dialog, so each opening starts from what is stored. */}
            <HalfDayCompaniesForm companies={current} saveAction={saveAction} busy={busy} setBusy={setBusy} onSaved={saved} />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}

function HalfDayCompaniesForm({
  companies,
  saveAction,
  busy,
  setBusy,
  onSaved,
}: {
  companies: HalfDayCompany[];
  saveAction: SaveHalfDayCompanies;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onSaved: (selected: ReadonlySet<string>) => void;
}) {
  const t = useTranslations('admin.leave');
  const tList = useTranslations('admin.leaveTypeList');
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(companies.filter((c) => c.on).map((c) => c.id)));
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const running = useRef(false);
  const text = query.trim().toLowerCase();
  const matches = (c: HalfDayCompany) => c.name.toLowerCase().includes(text);
  const shown = companies.filter(matches);
  // Both links change the companies on screen only: a search never ticks or clears one it hides.
  const setShown = (tick: boolean) => {
    const next = new Set(ticked);
    for (const c of shown) if (tick) next.add(c.id); else next.delete(c.id);
    setTicked(next);
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    // The whole choice, the companies a search hides included. None ticked is a choice too: off everywhere.
    const form = new FormData();
    for (const c of companies) if (ticked.has(c.id)) form.append('companyIds', c.id);
    try {
      const result = await saveAction(form);
      if (result.ok) onSaved(ticked);
      else setError(result.error);
    } catch (e) {
      if (!isHandledActionRedirect(e)) setError(tList('checkFailed'));
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  const linkCls =
    'text-xs font-medium text-primary underline underline-offset-4 disabled:cursor-not-allowed disabled:text-muted-foreground disabled:no-underline';
  return (
    <form onSubmit={submit} className="mt-4 space-y-3">
      {error ? <ErrorBanner message={error} /> : null}
      <div role="group" aria-label={t('halfDayDeductionTitle')} className="space-y-2">
        <input
          type="search"
          value={query}
          placeholder={t('halfDayDeductionSearch')}
          aria-label={t('halfDayDeductionSearch')}
          className={inputCls}
          onChange={(event) => setQuery(event.target.value)}
          // Enter searches; it must not save.
          onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault(); }}
        />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <button type="button" className={linkCls} disabled={shown.every((c) => ticked.has(c.id))} onClick={() => setShown(true)}>
            {t('halfDayDeductionSelectAll')}
          </button>
          <button type="button" className={linkCls} disabled={!shown.some((c) => ticked.has(c.id))} onClick={() => setShown(false)}>
            {t('halfDayDeductionClearAll')}
          </button>
          <span aria-live="polite" data-testid="half-day-companies-count" className="w-full text-xs tabular-nums text-muted-foreground sm:ml-auto sm:w-auto">
            {t('halfDayDeductionTicked', { count: ticked.size })}
          </span>
        </div>
        {/* One height whatever is searched for or ticked, and the order never changes, so nothing moves under the pointer. */}
        <ul data-testid="half-day-companies-list" className="h-48 divide-y divide-border overflow-y-auto overscroll-contain rounded-md border border-border sm:h-64">
          {shown.length === 0 && <li><NoSearchResults /></li>}
          {shown.map((c) => (
            <li key={c.id}>
              <label className="flex cursor-pointer items-start gap-3 px-3 py-2.5 text-sm hover:bg-accent/50">
                <input
                  type="checkbox"
                  value={c.id}
                  checked={ticked.has(c.id)}
                  className="mt-0.5 size-4 shrink-0"
                  onChange={(event) => {
                    const next = new Set(ticked);
                    if (event.target.checked) next.add(c.id);
                    else next.delete(c.id);
                    setTicked(next);
                  }}
                />
                <span className="min-w-0 [overflow-wrap:anywhere]">{c.name}</span>
              </label>
            </li>
          ))}
        </ul>
      </div>
      <p className="text-xs text-muted-foreground">{t('halfDayDeductionEmptyNote')}</p>
      <p className="text-xs text-muted-foreground">{t('halfDayDeductionFrozenNote')}</p>
      <div className="flex gap-2">
        <SteadySubmit className={buttonVariants()} aria-busy={busy || undefined} data-testid="half-day-companies-save">{t('save')}</SteadySubmit>
        <Dialog.Close asChild>
          <Button type="button" variant="outline">{t('cancel')}</Button>
        </Dialog.Close>
      </div>
    </form>
  );
}
