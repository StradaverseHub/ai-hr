'use client';

import Link from 'next/link';
import { useId, useState, type ReactNode } from 'react';
import { useFormStatus } from 'react-dom';
import { useRouter } from 'next/navigation';
import * as Dialog from '@radix-ui/react-dialog';
import { useTranslations } from 'next-intl';
import { btnGhost, btnPrimary, inputCls } from '@/components/ui';
import { ExportDownloadLink } from '@/components/export-download-link';

/** Where the background export sends the person: Prepared exports and nothing else. */
const EXPORTS = '/admin/personnel/exports';

type Scope = 'page' | 'all';

/**
 * Personnel › Export. "Current Page Information" is a direct download. "All Employee Details" is prepared in the
 * background for any headcount (board 5b6320fd): `allParams` is the listing's query string, `startAll` queues it and
 * answers with the Prepared exports address. An identity search (`allHref`) keeps the direct download: its search
 * token is short-lived and its result set is small.
 *
 * Board f5526935 — the window is "Export employees" with two dropdowns (Export scope, with how many employees each
 * covers; File format, Excel only, because both exports only ever produce .xlsx), a line saying what will happen, and
 * Export / Cancel. Layout only: Export IS the control the chosen line was before (the same ExportDownloadLink to the
 * same address, or the same form posting the same `params` to the same action), the format choice is not sent
 * anywhere, and Cancel closes the window. Both lists have fewer than five choices, so they stay native selects.
 */
export function PersonnelExportOptions({
  pageHref, allHref, allParams, startAll, hasPage, hasEmployees, pageCount, allCount,
}: {
  pageHref: string;
  allHref: string | null;
  allParams: string | null;
  startAll: (formData: FormData) => Promise<string>;
  hasPage: boolean;
  hasEmployees: boolean;
  /** Rows on the current page, drafts included (what Current Page Information exports). */
  pageCount: number;
  /** Employees matching the filters (what All Employee Details exports). */
  allCount: number;
}) {
  const t = useTranslations('people.list');
  const common = useTranslations('common');
  const router = useRouter();
  const scopeId = useId(), formatId = useId(), confirmationId = useId();
  const allAvailable = hasEmployees && (allParams !== null || !!allHref);
  const [chosen, setChosen] = useState<Scope>(hasPage || !allAvailable ? 'page' : 'all');
  // A scope that became empty while the window was open is never the one exported.
  const scope: Scope = chosen === 'all' ? (allAvailable ? 'all' : 'page') : hasPage || !allAvailable ? 'page' : 'all';
  const available = scope === 'page' ? hasPage : allAvailable;
  const background = scope === 'all' && allParams !== null;
  const confirmation = !available ? t('exportEmpty')
    : scope === 'page' ? t('exportConfirmPage') : background ? t('exportConfirmAll') : t('exportConfirmAllDownload');
  const href = scope === 'page' ? pageHref : allHref;
  const labelClass = 'block text-sm font-medium';
  const buttonClass = `${btnPrimary} pointer-coarse:min-h-11`;

  return <Dialog.Root>
    <Dialog.Trigger className="inline-flex h-9 items-center justify-center rounded-lg border border-border px-3 text-sm font-medium hover:bg-accent pointer-coarse:min-h-11">
      {t('exportXlsx')}
    </Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50"/>
      <Dialog.Content aria-describedby={undefined} className="fixed left-1/2 top-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[min(28rem,calc(100%-2rem))] -translate-x-1/2 -translate-y-1/2 space-y-4 overflow-y-auto rounded-lg border border-border bg-card p-4 shadow-lg sm:p-5">
        <Dialog.Title className="text-base font-semibold">{t('exportDialogTitle')}</Dialog.Title>
        <div className="space-y-1.5">
          <label htmlFor={scopeId} className={labelClass}>{t('exportScopeLabel')}</label>
          <select id={scopeId} className={`${inputCls} pointer-coarse:min-h-11`} value={scope}
            onChange={(event) => setChosen(event.target.value as Scope)}>
            <option value="page" disabled={!hasPage}>
              {hasPage ? t('exportScopePage', { count: pageCount }) : `${t('exportScopePageName')} · ${t('exportEmpty')}`}
            </option>
            <option value="all" disabled={!allAvailable}>
              {allAvailable ? t('exportScopeAll', { count: allCount }) : `${t('exportScopeAllName')} · ${t('exportEmpty')}`}
            </option>
          </select>
        </div>
        <div className="space-y-1.5">
          <label htmlFor={formatId} className={labelClass}>{t('exportFormatLabel')}</label>
          {/* The one format both exports produce. No `name`: it is never sent (no route or action reads a format). */}
          <select id={formatId} className={`${inputCls} pointer-coarse:min-h-11`} defaultValue="xlsx">
            <option value="xlsx">{t('exportFormatXlsx')}</option>
          </select>
        </div>
        {/* Read out when the scope changes, and the Export control's description. (Not role="status": the download
            link already carries its own progress status.) */}
        <p id={confirmationId} aria-live="polite" className="rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-sm text-foreground">
          {confirmation}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {!available
            ? <button type="button" className={buttonClass} disabled aria-describedby={confirmationId}>{t('exportXlsx')}</button>
            : background
              ? <form action={async (formData) => {
                  const next = await startAll(formData);
                  if (next === EXPORTS || next.startsWith(`${EXPORTS}?`)) router.push(next);
                }}>
                  <input type="hidden" name="params" value={allParams ?? ''}/>
                  <Pending>
                    <button type="submit" className={buttonClass} aria-describedby={confirmationId}>{t('exportXlsx')}</button>
                  </Pending>
                </form>
              : <ExportDownloadLink className={buttonClass} href={href!} aria-describedby={confirmationId}>
                  {t('exportXlsx')}
                </ExportDownloadLink>}
          <Dialog.Close className={`${btnGhost} pointer-coarse:min-h-11`}>{common('cancel')}</Dialog.Close>
          <Link className="ms-auto px-1 py-2 text-sm text-primary underline underline-offset-2 hover:no-underline" href={EXPORTS}>{t('exportPrepared')}</Link>
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

/** One submission at a time: a second click while the first is queuing would only meet "already being prepared". */
function Pending({ children }: { children: ReactNode }) {
  const { pending } = useFormStatus();
  return <fieldset disabled={pending} aria-busy={pending} className="contents">{children}</fieldset>;
}
