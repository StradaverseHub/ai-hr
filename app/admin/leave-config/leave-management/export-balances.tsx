'use client';

/**
 * Board 0c66303a — Export Balances, at the right of Leave Management's title, with or without an employee chosen: the file of leave
 * balances for every employee of the companies chosen at the top of the screen (./export/route.ts), as at a date, for all or some
 * departments and leave types. A file that is refused says why beside the buttons, and what was chosen stays.
 *
 * The leave types are read when the box is opened (app/api/leave/inquiry/leave-types), once for as long as the page is open: the page
 * is looked at far more often than a file is asked for. The file can be asked for before they are there, and their menu has one height
 * whatever it says, so nothing moves when they arrive.
 */
import { X } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { btnGhost, btnPrimary, inputCls } from '@/components/ui';
import { DateField } from '@/components/ui/date-field';
import { ModalDialog } from '@/components/ui/modal-dialog';
import { MultiSelectPopover } from '@/components/ui/multi-select-popover';
import { SteadyButton } from '@/components/ui/steady-button';
import { useExportDownload } from '@/components/use-export-download';
import { LEAVE_MANAGEMENT_PATH } from '@/lib/leave-management-link';
import { cn } from '@/lib/utils';

type Choice = { id: string; name: string };
type Format = 'csv' | 'xlsx';
const LEAVE_TYPES = '/api/leave/inquiry/leave-types';

function useLeaveTypes() {
  const [read, setRead] = useState<{ types: Choice[] | null; reading: boolean; failed: boolean }>({ types: null, reading: false, failed: false });
  /** Once; after a failure at the next opening of the box, or when it is asked for. */
  const load = async () => {
    if (read.types || read.reading) return;
    setRead({ ...read, reading: true });
    try {
      const response = await fetch(LEAVE_TYPES, { cache: 'no-store' });
      if (!response.ok) throw new Error('unavailable');
      const { leaveTypes } = (await response.json()) as { leaveTypes: Choice[] };
      setRead({ types: leaveTypes, reading: false, failed: false });
    } catch {
      setRead({ types: null, reading: false, failed: true });
    }
  };
  return { ...read, load };
}

export function ExportBalances({ companies, departments, today }: { /** Their names. */ companies: string[]; departments: Choice[]; today: string }) {
  const t = useTranslations('admin.leaveManagement.exportBalances');
  const tWord = useTranslations('leaveApplicationStatus.filter');
  const tList = useTranslations('components.pagedSearch');
  const leaveTypes = useLeaveTypes();
  const locale = useLocale();
  const [open, setOpen] = useState(false), [asOf, setAsOf] = useState(today), [chosen, setChosen] = useState<{ department: string[]; type: string[] }>({ department: [], type: [] });
  const [format, setFormat] = useState<Format | null>(null), [refused, setRefused] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement>(null), title = useId(), date = useId();
  const { download } = useExportDownload({ onRefused: setRefused });
  const close = () => { if (!format) { setOpen(false); setRefused(null); } };
  const send = async (next: Format) => {
    if (format) return;
    if (!asOf) { setRefused(t('dateNeeded')); return; }
    setRefused(null);
    setFormat(next);
    const url = new URL(`${LEAVE_MANAGEMENT_PATH}/export`, location.href);
    url.searchParams.set('asOf', asOf);
    for (const key of ['department', 'type'] as const) for (const id of chosen[key]) url.searchParams.append(key, id);
    url.searchParams.set('format', next);
    const done = await download(url);
    setFormat(null);
    if (done) setOpen(false);
  };
  /** All of them is the same as none chosen: the file also holds what no list offers, such as an employee without a department. */
  const menu = (key: 'department' | 'type', options: Choice[], instead?: ReactNode) => (
    <MultiSelectPopover
      label={t(key)}
      allLabel={tWord('all')}
      options={options}
      selected={new Set(chosen[key])}
      onChange={(next) => setChosen((now) => ({ ...now, [key]: next.size >= options.length ? [] : [...next] }))}
      searchPlaceholder={tWord('search')}
      selectAllLabel={tWord('selectAll')}
      clearAllLabel={tWord('clearChoice')}
      selectedCount={(count) => tWord('chosen', { count })}
      emptyLabelFor={() => tWord('noResults')}
      nameWhenOne
      instead={instead}
      triggerClassName="w-full"
      panelClassName={cn('w-full [&_label>span]:whitespace-normal [&_label>span]:[overflow-wrap:anywhere]', key === 'type' && 'h-78')}
    />
  );
  const few = companies.length <= 3;
  return (
    <>
      <button ref={trigger} type="button" aria-haspopup="dialog" onClick={() => { setOpen(true); void leaveTypes.load(); }} data-testid="leave-balances-export" className={cn(btnGhost, 'whitespace-nowrap max-sm:px-2.5')}>{t('button')}</button>
      <ModalDialog open={open} opener={trigger.current} onCancel={close} labelledBy={title} data-testid="leave-balances-export-dialog" className="max-w-lg overflow-visible [@media(max-height:34rem)]:overflow-y-auto">
        {open && (
          <form noValidate onSubmit={(e: FormEvent) => e.preventDefault()} className="space-y-4 p-5">
            <div className="space-y-1">
              <div className="flex items-start justify-between gap-3">
                <h2 id={title} className="text-base font-semibold">{t('button')}</h2>
                <button type="button" onClick={close} aria-label={t('close')} className="-mr-2 -mt-2 grid size-9 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"><X aria-hidden className="size-4" /></button>
              </div>
              <p className="text-sm text-muted-foreground" data-testid="leave-balances-export-companies">
                {few ? t('everyone', { companies: new Intl.ListFormat(locale, { type: 'conjunction' }).format(companies) }) : t('everyoneOf', { count: companies.length })}
              </p>
              {!few && (
                <details className="text-sm text-muted-foreground">
                  <summary className="w-fit cursor-pointer text-primary">{t('names')}</summary>
                  <ul className="mt-1 max-h-32 overflow-y-auto">{companies.map((name, i) => <li key={i}>{name}</li>)}</ul>
                </details>
              )}
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor={date} className="text-xs font-medium text-muted-foreground">{t('asAt')}<span aria-hidden className="ml-0.5 text-destructive">*</span></label>
              <DateField id={date} data-first-focus required value={asOf} onChange={(e) => { setAsOf(e.target.value); setRefused(null); }} label={t('asAt')} emptyText={tWord('chooseDate')} className={inputCls} />
            </div>
            {menu('department', departments)}
            {menu('type', leaveTypes.types ?? [], leaveTypes.types ? undefined : leaveTypes.failed ? (
              <>
                <p className="text-destructive">{tList('failed')}</p>
                <SteadyButton busy={leaveTypes.reading} kind="loading" onClick={() => void leaveTypes.load()} className="font-medium text-primary underline underline-offset-4">{tList('retry')}</SteadyButton>
              </>
            ) : tList('loading'))}
            {/* The room for a refusal is there from the start, so the buttons stay where they are. */}
            <div className="flex min-h-16 items-end justify-between gap-4 max-sm:flex-col max-sm:gap-2">
              <p role="alert" className="min-w-0 flex-1 text-xs text-destructive max-sm:min-h-12 max-sm:self-stretch" data-testid="leave-balances-export-refused">{refused}</p>
              <div className="flex shrink-0 gap-2">
                <SteadyButton busy={format === 'csv'} kind="processing" brief onClick={() => void send('csv')} className={btnGhost}>CSV</SteadyButton>
                <SteadyButton busy={format === 'xlsx'} kind="processing" brief onClick={() => void send('xlsx')} className={cn(btnPrimary, 'bg-(--primary) atelier:rounded-lg')}>Excel</SteadyButton>
              </div>
            </div>
          </form>
        )}
      </ModalDialog>
    </>
  );
}
