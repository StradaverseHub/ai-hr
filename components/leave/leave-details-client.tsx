'use client';
/**
 * 6c8fb705 — the client parts of Mine > Leave Details (app/leave/details): the Leave Year and As at pair, the View
 * Details link and the panel it opens. Plain data and server-rendered children only; no figure is worked out here.
 */
import Link, { useLinkStatus } from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { Field } from '@/components/monolith';
import { MONO_UNDERLINE_FIELD } from '@/components/monolith/classes';
import { Input } from '@/components/ui';
import { Drawer } from '@/components/ui/drawer';
import { cn } from '@/lib/utils';
import { useAddressDrawer } from './address-drawer';

/**
 * Leave Year fills in As at: today for this year, 31 December for an earlier one. Only the date is sent, with Apply, so
 * the two can never disagree; a date typed by hand moves the year with it.
 */
export function LeaveYearAndDate({ asOf, today, years, yearLabel, currentLabel, dateLabel }: {
  asOf: string;
  today: string;
  /** The years with something to show, this year first. */
  years: number[];
  yearLabel: string;
  currentLabel: string;
  dateLabel: string;
}) {
  const [date, setDate] = useState(asOf);
  const [year, setYear] = useState(Number(asOf.slice(0, 4)));
  const thisYear = Number(today.slice(0, 4));
  const options = [...new Set([year, ...years])].sort((a, b) => b - a);
  const typed = (value: string) => {
    setDate(value);
    // While a date is being typed the browser reports years such as 0002: the year follows once it is a real one.
    if (/^(19|2\d)\d{2}-/.test(value)) setYear(Number(value.slice(0, 4)));
  };
  return (
    <>
      <Field label={yearLabel} className="w-40">
        <select
          value={year}
          data-testid="leave-details-year"
          onChange={(event) => {
            const next = Number(event.currentTarget.value);
            setYear(next);
            setDate(next === thisYear ? today : `${next}-12-31`);
          }}
          className={cn('h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground', MONO_UNDERLINE_FIELD)}
        >
          {options.map((y) => <option key={y} value={y}>{y === thisYear ? currentLabel : y}</option>)}
        </select>
      </Field>
      <Field label={dateLabel} className="w-44">
        <Input type="date" name="asOf" value={date} onChange={(event) => typed(event.currentTarget.value)} />
      </Field>
    </>
  );
}

export const leaveDetailsButtonId = (leaveTypeId: string) => `leave-details-view-${leaveTypeId}`;

/** Dimmed, never resized, while the panel is on its way. */
function LinkText({ children }: { children: ReactNode }) {
  const { pending } = useLinkStatus();
  return <span className={pending ? 'opacity-50' : undefined} aria-busy={pending || undefined}>{children}</span>;
}

export function ViewDetailsLink({ href, id, label, children, className }: { href: string; id?: string; label: string; children: ReactNode; className?: string }) {
  return (
    <Link href={href} id={id} scroll={false} prefetch={false} aria-haspopup="dialog" aria-label={label} className={className} data-testid="leave-details-view">
      <LinkText>{children}</LinkText>
    </Link>
  );
}

/** Adds records to a list without leaving the panel or its place in it. */
export function ShowMoreLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} scroll={false} replace prefetch={false} className="text-xs font-medium text-primary underline underline-offset-4" data-testid="leave-details-more">
      <LinkText>{children}</LinkText>
    </Link>
  );
}

export function LeaveDetailsDrawer({ openTypeId, title, context, closeHref, children }: {
  /** The leave type the server opened (`?type=` names a row of this page), or null. */
  openTypeId: string | null;
  title: string;
  context: string;
  /** The page's address without the panel. */
  closeHref: string;
  children: ReactNode;
}) {
  const t = useTranslations('leaveDetails.panel');
  const router = useRouter();
  const { open, body, startClosing } = useAddressDrawer(openTypeId, { openTypeId, title, context, children });
  return (
    <Drawer
      open={open}
      onOpenChange={(next) => {
        if (next) return;
        startClosing();
        router.push(closeHref, { scroll: false });
      }}
      title={body?.title ?? ''}
      description={body?.context}
      closeLabel={t('close')}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        if (body?.openTypeId) document.getElementById(leaveDetailsButtonId(body.openTypeId))?.focus();
      }}
    >
      {body?.children}
    </Drawer>
  );
}
