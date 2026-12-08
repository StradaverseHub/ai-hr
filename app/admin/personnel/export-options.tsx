'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { useFormStatus } from 'react-dom';
import { useRouter } from 'next/navigation';
import * as Dialog from '@radix-ui/react-dialog';
import { useTranslations } from 'next-intl';
import { ExportDownloadLink } from '@/components/export-download-link';

/** Where the background export sends the person: Prepared exports and nothing else. */
const EXPORTS = '/admin/personnel/exports';

/**
 * Personnel › Export. "Current Page Information" is a direct download. "All Employee Details" is prepared in the
 * background for any headcount (board 5b6320fd): `allParams` is the listing's query string, `startAll` queues it and
 * answers with the Prepared exports address. An identity search (`allHref`) keeps the direct download: its search
 * token is short-lived and its result set is small.
 */
export function PersonnelExportOptions({ pageHref, allHref, allParams, startAll, hasPage, hasEmployees }: {
  pageHref: string;
  allHref: string | null;
  allParams: string | null;
  startAll: (formData: FormData) => Promise<string>;
  hasPage: boolean;
  hasEmployees: boolean;
}) {
  const t = useTranslations('people.list');
  const common = useTranslations('common');
  const router = useRouter();
  const optionClass = 'block w-full rounded-md px-3 py-2 text-left text-sm font-medium hover:bg-accent focus-visible:outline-2 disabled:opacity-60';
  return <Dialog.Root>
    <Dialog.Trigger className="inline-flex h-9 items-center justify-center rounded-lg border border-border px-3 text-sm font-medium hover:bg-accent pointer-coarse:min-h-11">
      {t('exportXlsx')}
    </Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50"/>
      <Dialog.Content aria-describedby={undefined} className="fixed left-1/2 top-1/2 z-50 w-[min(26rem,calc(100%-2rem))] -translate-x-1/2 -translate-y-1/2 space-y-2 rounded-lg border border-border bg-card p-4 shadow-lg">
        <div className="flex items-center justify-between gap-3">
          <Dialog.Title className="text-base font-semibold">{t('exportTitle')}</Dialog.Title>
          <Dialog.Close className="rounded-md border border-border px-3 py-2 text-sm">{common('close')}</Dialog.Close>
        </div>
        {hasPage
          ? <ExportDownloadLink className={optionClass} href={pageHref}>{t('exportCurrentPage')}</ExportDownloadLink>
          : <p className="px-3 py-2 text-sm text-muted-foreground">{t('exportCurrentPage')} · {t('exportEmpty')}</p>}
        {!hasEmployees
          ? <p className="px-3 py-2 text-sm text-muted-foreground">{t('exportAllDetails')} · {t('exportEmpty')}</p>
          : allParams !== null
            ? <form action={async (formData) => {
                const href = await startAll(formData);
                if (href === EXPORTS || href.startsWith(`${EXPORTS}?`)) router.push(href);
              }}>
                <input type="hidden" name="params" value={allParams}/>
                <Pending>
                  <button type="submit" className={optionClass}>
                    {t('exportAllDetails')}
                    <span className="mt-0.5 block text-xs font-normal text-muted-foreground">{t('exportAllDetailsHint')}</span>
                  </button>
                </Pending>
              </form>
            : allHref
              ? <ExportDownloadLink className={optionClass} href={allHref}>{t('exportAllDetails')}</ExportDownloadLink>
              : null}
        <Link className="block px-3 py-2 text-sm text-primary underline-offset-2 hover:underline" href={EXPORTS}>{t('exportPrepared')}</Link>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

/** One submission at a time: a second click while the first is queuing would only meet "already being prepared". */
function Pending({ children }: { children: ReactNode }) {
  const { pending } = useFormStatus();
  return <fieldset disabled={pending} aria-busy={pending} className="contents">{children}</fieldset>;
}
