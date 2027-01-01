'use client';

/**
 * Board 0c66303a — Export, beside Filters on Leave > HR > Application History: the file of leave records, for the status shown or for all
 * four, with the filters the ADDRESS has. What is chosen in the filter line and not applied yet is not in the list, and not in the file.
 */
import { useTranslations } from 'next-intl';
import { useId, useRef, useState } from 'react';
import { toast } from 'sonner';
import { btnGhost, btnPrimary } from '@/components/ui';
import { useFitToView } from '@/components/ui/fit-to-view';
import { SteadyButton } from '@/components/ui/steady-button';
import { useDismiss } from '@/components/ui/use-dismiss';
import { useExportDownload } from '@/components/use-export-download';
import { applicationRecordsHref, type ApplicationStatusQuery } from '@/lib/leave-application-status';
import { cn } from '@/lib/utils';

export function ApplicationStatusExport({ query }: { query: ApplicationStatusQuery }) {
  const t = useTranslations('leaveApplicationStatus.export');
  const [open, setOpen] = useState(false), [every, setEvery] = useState(false), [format, setFormat] = useState<'csv' | 'xlsx' | null>(null);
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null);
  const id = useId();
  const { download } = useExportDownload({ onRefused: toast.error });
  /** Closes the box; a control in it that had the focus gives it back to the button. */
  const close = () => {
    if (panel.current?.contains(document.activeElement)) trigger.current?.focus();
    setOpen(false);
  };
  useFitToView(open, panel);
  useDismiss(open, root, close);
  const send = async (next: 'csv' | 'xlsx') => {
    if (format) return;
    setFormat(next);
    const done = await download(new URL(applicationRecordsHref(query, { every, format: next }), location.href));
    setFormat(null);
    if (done) close();
  };
  return (
    <div ref={root} onBlur={(e) => { if (open && e.relatedTarget && !root.current?.contains(e.relatedTarget)) setOpen(false); }}>
      <button ref={trigger} type="button" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)} data-testid="application-status-export" className={cn(btnGhost, 'whitespace-nowrap')}>{t('button')}</button>
      {/* Under the row of buttons, not under this one: that is where it has room on a narrow page and beside the menu. */}
      {open && (
        <div id={id} ref={panel} role="group" aria-label={t('button')} data-testid="application-status-export-panel"
          className="absolute left-0 top-full z-50 mt-1 flex w-[21rem] max-w-[calc(100vw-4.75rem)] flex-col gap-3 rounded-lg border border-border bg-popover p-4 text-popover-foreground shadow-lg lg:left-auto lg:right-0">
          <h2 className="text-sm font-semibold">{t('button')}</h2>
          <div role="radiogroup" aria-label={t('statuses')} className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
            {[false, true].map((all) => (
              <label key={String(all)} className="inline-flex items-center gap-2">
                <input type="radio" name={`${id}-statuses`} checked={every === all} onChange={() => setEvery(all)} className="size-4 shrink-0 accent-[var(--color-primary)]" />
                {all ? t('every') : t('only', { status: query.status })}
              </label>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">{t('note')}</p>
          <div className="flex gap-2">
            <SteadyButton busy={format === 'csv'} kind="processing" brief onClick={() => void send('csv')} className={btnGhost}>CSV</SteadyButton>
            <SteadyButton busy={format === 'xlsx'} kind="processing" brief onClick={() => void send('xlsx')} className={cn(btnPrimary, 'bg-(--primary) atelier:rounded-lg')}>Excel</SteadyButton>
          </div>
        </div>
      )}
    </div>
  );
}
