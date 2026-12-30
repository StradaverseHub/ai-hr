'use client';

/**
 * Board acb42d8f — the client parts of Leave Management > Leave History: the filter row, the links that open an application, and
 * the panel. The address is the view: applying puts the year and the leave type into it, and the server reads, counts and
 * pages. Nothing is filtered or worked out here.
 */
import Link, { useLinkStatus } from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState, useTransition, type ReactNode } from 'react';
import { useAddressDrawer } from '@/components/leave/address-drawer';
import { filterFormQuery } from '@/components/leave/own-list-filter';
import { btnGhost, btnPrimary, inputCls } from '@/components/ui';
import { Combobox } from '@/components/ui/combobox';
import { Drawer } from '@/components/ui/drawer';
import { cn } from '@/lib/utils';

export function LeaveHistoryFilter({ action, hidden, year, years, currentYear, typeId, types, resetHref }: {
  action: string;
  /** The rest of the view: the employee, the tab and the employee list's search. */
  hidden: Record<string, string>;
  year: number;
  years: number[];
  currentYear: number;
  /** `''`: all leave types. */
  typeId: string;
  types: { value: string; label: string }[];
  resetHref: string;
}) {
  const t = useTranslations('admin.leaveManagement.history');
  const tList = useTranslations('leaveApplicationStatus.filter');
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [chosen, setChosen] = useState({ year: String(year), typeId });
  // A new address (Apply, Reset, Back) sets the fields; they stay in place, and so does the focus.
  const shown = `${year}|${typeId}`;
  const [lastShown, setLastShown] = useState(shown);
  if (lastShown !== shown) {
    setLastShown(shown);
    setChosen({ year: String(year), typeId });
  }
  const label = 'mb-1 block text-xs font-medium text-muted-foreground';
  return (
    <form
      method="GET"
      action={action}
      aria-busy={pending || undefined}
      data-testid="leave-history-filters"
      className="flex flex-wrap items-end gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        const query = filterFormQuery(new FormData(event.currentTarget).entries());
        startTransition(() => router.push(`${action}?${query}`, { scroll: false }));
      }}
    >
      {Object.entries(hidden).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
      <label className="block w-28">
        <span className={label}>{t('year')}</span>
        <select name="year" value={chosen.year} onChange={(event) => { const next = event.currentTarget.value; setChosen((c) => ({ ...c, year: next })); }} className={inputCls}>
          {years.map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
      </label>
      <div className="w-full min-w-0 sm:w-72">
        <span className={label} aria-hidden>{t('type')}</span>
        <Combobox name="type" controlled value={chosen.typeId} onValueChange={(next) => setChosen((c) => ({ ...c, typeId: next }))} searchValue={false}
          ariaLabel={t('type')} placeholder={t('allTypes')} searchPlaceholder={tList('search')} noResultsLabel={tList('noResults')} legacySuffix="" options={types} />
      </div>
      <div className="flex items-center gap-2">
        <button type="submit" className={cn(btnPrimary, pending && 'opacity-60')}>{t('apply')}</button>
        <Link
          href={resetHref}
          scroll={false}
          // Also clears what was chosen but never applied, when the address already shows the opening view.
          onClick={() => setChosen({ year: String(currentYear), typeId: '' })}
          className={btnGhost}
          data-testid="leave-history-reset"
        >
          {t('reset')}
        </Link>
      </div>
    </form>
  );
}

export const leaveHistoryLinkId = (requestId: string) => `leave-history-${requestId}`;

/** Dimmed, never resized, while the panel is on its way. */
function LinkText({ children }: { children: ReactNode }) {
  const { pending } = useLinkStatus();
  return <span className={pending ? 'opacity-50' : undefined} aria-busy={pending || undefined}>{children}</span>;
}

/** Opens an application. `main`: the row's own button, where the focus returns when the panel closes. */
export function LeaveHistoryLink({ requestId, main = false, href, label, testId, children }: {
  requestId: string; main?: boolean; href: string; label: string; testId: string; children: ReactNode;
}) {
  return (
    <Link href={href} id={main ? leaveHistoryLinkId(requestId) : undefined} scroll={false} prefetch={false} aria-haspopup="dialog" aria-label={label}
      className="font-medium text-primary underline underline-offset-4" data-testid={testId}>
      <LinkText>{children}</LinkText>
    </Link>
  );
}

export function LeaveHistoryDrawer({ requestId, title, context, closeHref, closeLabel, children }: {
  /** The application the address names, or null. */
  requestId: string | null;
  title: string;
  /** Whose leave it is. */
  context: string;
  /** This view's address without the panel. */
  closeHref: string;
  closeLabel: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const { open, body, startClosing } = useAddressDrawer(requestId, { requestId, children });
  return (
    <Drawer
      open={open}
      onOpenChange={(next) => {
        if (next) return;
        startClosing();
        router.push(closeHref, { scroll: false });
      }}
      title={title}
      description={context}
      width="wide"
      closeLabel={closeLabel}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        if (body?.requestId) document.getElementById(leaveHistoryLinkId(body.requestId))?.focus({ preventScroll: true });
      }}
    >
      {body?.children}
    </Drawer>
  );
}
