'use client';

/**
 * 29246f3d stage 2 · THE PARTS OF REPLACEMENT CREDIT CONFIGURATION that the page of one company (configuration.tsx) and the
 * page of several (several-companies.tsx) share: the heading with the company list, a section, a number box, the words under
 * it, the expiry in one sentence and the bar with Save. They hold no settings and save nothing.
 *
 * THE PAGE HOLDS STILL is their job: a summary, a line under a box and the bar's status change their words inside a space of
 * fixed size, and a note stands over the bar, where it takes no room.
 */
import { useState, type ReactNode, type RefObject } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ChevronDown, X } from 'lucide-react';
import { Card, PageHeader, btnPrimary, inputCls } from '@/components/ui';
import { FLOATING_BAR_ATTR } from '@/components/ui/fit-to-view';
import { MultiSelectPopover } from '@/components/ui/multi-select-popover';
import { useUnsavedChangesGuard } from '@/components/ui/unsaved-changes';
import { useCreditHours } from '@/components/leave/credit-hours';
import { companiesQuery } from '@/lib/company-filter';
import { REPLACEMENT_REQUEST_SECTION_ID } from '@/lib/replacement-availability';
import {
  REPLACEMENT_CREDIT_NUMBERS,
  hoursText,
  isReplacementCreditHours,
  minutesFromHours,
  replacementCreditSectionOf,
  type ReplacementCreditNumberName,
  type ReplacementCreditProblem,
  type ReplacementCreditSection,
  type ReplacementCreditSettings,
} from '@/lib/replacement-credit-settings';
import { cn } from '@/lib/utils';

export const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);
export const DAYS = Array.from({ length: 31 }, (_, i) => i + 1);
export const longest = (texts: string[]) => texts.reduce((a, b) => (b.length > a.length ? b : a), '');

// ── The heading and the company list ───────────────────────────────────────────────────────────────────────────────

/** A company this administrator manages, inside the company scope of the top bar. */
export type CompanyChoice = { id: string; name: string; inUse: boolean };

export function ConfigurationFrame({
  title,
  description,
  map,
  companies,
  chosen,
  unsaved,
  children,
}: {
  title: string;
  description: ReactNode;
  /** The Leave settings map, drawn by the page between the heading and the sections. */
  map: ReactNode;
  companies: CompanyChoice[];
  /** The companies this page was opened for. */
  chosen: string[];
  /** Changes on this page that are not saved: asked about before another company, a link or a reload leaves them behind. */
  unsaved: number;
  children: ReactNode;
}) {
  const t = useTranslations('admin.replacementCreditConfig');
  useUnsavedChangesGuard(unsaved > 0, t('leaveUnsaved'));
  return (
    // At least as tall as the page area, so the bar stands at its foot. The 8px under it is what `bottom-3` leaves beyond the
    // area's own 4px: the bar is at the same place whether the sections fit the window or not.
    <div className="flex min-h-full flex-col space-y-6 pb-2" data-testid="replacement-credit-configuration">
      <PageHeader title={title} description={description} actions={<CompanyPicker companies={companies} chosen={chosen} confirmMessage={unsaved > 0 ? t('leaveUnsaved') : undefined} />} />
      <div>{map}</div>
      {children}
    </div>
  );
}

/** Ticks choose; Show opens the page for them, in the address. Closed any other way, the ticks go back to what is open. */
function CompanyPicker({ companies, chosen, confirmMessage }: { companies: CompanyChoice[]; chosen: string[]; confirmMessage?: string }) {
  const t = useTranslations('admin.replacementCreditConfig');
  const tf = useTranslations('admin.replacementLeave');
  const router = useRouter();
  const path = usePathname();
  const [ticked, setTicked] = useState(() => new Set(chosen));
  const back = () => setTicked(new Set(chosen));
  const show = (close: () => void) => {
    close();
    if (ticked.size === chosen.length && chosen.every((id) => ticked.has(id))) return;
    if (confirmMessage && !window.confirm(confirmMessage)) back();
    else router.push(`${path}?${companiesQuery(companies.filter((c) => ticked.has(c.id)).map((c) => c.id), companies.length)}`, { scroll: false });
  };
  const offName = new Map(companies.map((c) => [c.id, c]));
  return (
    <div data-testid="replacement-credit-company">
      <MultiSelectPopover
        label={tf('companyFilterLabel')}
        allLabel={t('companyCount', { count: 0 })}
        options={companies}
        selected={ticked}
        onChange={setTicked}
        searchPlaceholder={t('companySearch')}
        selectAllLabel={t('companySelectAll')}
        clearAllLabel={t('companyClear')}
        selectedCount={(count) => (count === 1 ? (offName.get([...ticked][0])?.name ?? '') : t('companyCount', { count }))}
        optionNote={(o) => (offName.get(o.id)?.inUse ? null : { label: t('companyNotInUse'), tone: 'neutral' })}
        align="end"
        onClose={back}
        footer={(close) => (
          <button type="button" className={btnPrimary} disabled={ticked.size === 0} onClick={() => show(close)}>
            {t('companyShow')}
          </button>
        )}
      />
    </div>
  );
}

// ── A section ──────────────────────────────────────────────────────────────────────────────────────────────────────

export function SettingsSection({
  id,
  section,
  number,
  title,
  body,
  summary,
  open,
  onToggle,
  children,
}: {
  id: string;
  section: ReplacementCreditSection;
  number: number;
  title: string;
  body: string;
  summary: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const t = useTranslations('admin.replacementCreditConfig');
  return (
    // A link from another screen opens Employee Request Permission by its name in the address (2af612d5; configuration.tsx
    // goes there). Except on a phone the page heading stays at the top, so the section stops below it.
    <Card id={section === 'requests' ? REPLACEMENT_REQUEST_SECTION_ID : undefined} className="scroll-mt-6 sm:scroll-mt-28" data-testid={`replacement-credit-section-${section}`}>
      <h2>
        <button type="button" aria-expanded={open} aria-controls={id} onClick={onToggle} className="flex w-full items-center justify-between gap-4 px-4 py-3 text-left monolith:px-0">
          <span className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-4">
            <span className="block min-w-0 sm:flex-1">
              <span className="block text-sm font-semibold text-foreground">{t('sectionTitle', { number, title })}</span>
              <span className="block text-xs font-normal text-muted-foreground">{body}</span>
            </span>
            {/* One line in a fixed space whatever it says (under the title on a phone): a longer summary is cut here and
                read in full on hover. */}
            <span
              className="block truncate text-xs font-normal text-muted-foreground max-sm:mt-1 sm:w-1/2 sm:shrink-0 sm:text-right"
              title={summary}
              data-testid={`replacement-credit-summary-${section}`}
            >
              {summary}
            </span>
          </span>
          <ChevronDown aria-hidden className={cn('size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} />
        </button>
      </h2>
      <div id={id} hidden={!open} className="border-t border-border px-4 py-4 monolith:px-0">
        {children}
      </div>
    </Card>
  );
}

export type OpenSections = Record<ReplacementCreditSection, boolean>;

/** A refusal: open the sections that hold a problem and go to the first box. */
export function goToProblems(form: RefObject<HTMLFormElement | null>, setOpen: (next: (open: OpenSections) => OpenSections) => void, problems: ReplacementCreditProblem[]) {
  const first = problems[0];
  if (!first) return;
  setOpen((o) => problems.reduce((acc, p) => ({ ...acc, [replacementCreditSectionOf(p.field)]: true }), o));
  window.setTimeout(() => {
    const box = form.current?.elements.namedItem(first.field) as HTMLElement | null;
    box?.focus({ preventScroll: true });
    // Its scroll margin keeps it clear of the bar; a box already in view does not move the page.
    box?.scrollIntoView({ block: 'nearest' });
  }, 0);
}

// ── A box and the line under it ────────────────────────────────────────────────────────────────────────────────────

/** Always here and as tall as the longest thing it can say (unseen under it), so another line or a problem changes the words
 *  and the colour, never the height. It does not shrink either: after a save the companies agree and there is less to say. */
export function HeldLine({ id, longestLine, refused, testId, children }: { id?: string; longestLine: string; refused?: boolean; testId?: string; children: ReactNode }) {
  const [tallest, setTallest] = useState(longestLine);
  if (longestLine.length > tallest.length) setTallest(longestLine);
  return (
    <span className="grid text-xs">
      <span aria-hidden className="invisible [grid-area:1/1]">
        {tallest}
      </span>
      <span id={id} data-testid={testId} className={cn('[grid-area:1/1]', refused ? 'text-destructive' : 'text-muted-foreground')}>
        {children}
      </span>
    </span>
  );
}

/** What can stand under a number box: its limits, what a part of an hour means ("0.25 hours is 15 minutes"), the refusal. */
export function useNumberLines() {
  const t = useTranslations('admin.replacementCreditConfig');
  const hours = useCreditHours();
  const inMinutes = (m: number) => t('hoursInMinutes', { duration: hours(m), minutes: m });
  return (name: ReplacementCreditNumberName, typed: string, problem: ReplacementCreditProblem | undefined) => {
    const { min, max } = REPLACEMENT_CREDIT_NUMBERS[name];
    const inHours = isReplacementCreditHours(name);
    const limits = inHours ? t('limits', { min: hoursText(min), max: hoursText(max) }) : t('limits', { min, max });
    const minutes = inHours ? minutesFromHours(typed) : null;
    return {
      limits,
      partOfAnHour: minutes !== null && minutes <= max && minutes % 60 !== 0 ? inMinutes(minutes) : null,
      longestPart: inHours ? inMinutes(max - 1) : '',
      refusal: problem?.code === 'order' ? t('limitsOrder') : problem?.code === 'hours' ? t('limitsHours') : problem ? limits : null,
      longestRefusal: longest([limits, ...(inHours ? [t('limitsHours')] : []), ...(name === 'extendedFullDayMinutes' ? [t('limitsOrder')] : [])]),
    };
  };
}

/** Beside the label of a setting HR changed, on the page of several companies. */
export function ChangedDot() {
  const t = useTranslations('admin.replacementCreditConfig');
  return (
    <>
      <span aria-hidden className="ml-1.5 inline-block size-1.5 rounded-full bg-primary align-middle" />
      <span className="sr-only">{t('changed')}</span>
    </>
  );
}

export function NumberBox({
  id,
  name,
  label,
  value,
  onChange,
  refused,
  line,
  longestLine,
  changed,
  different,
}: {
  id: string;
  name: ReplacementCreditNumberName;
  label: string;
  value: string;
  onChange: (typed: string) => void;
  refused: boolean;
  line: string;
  longestLine: string;
  changed?: boolean;
  /** Said inside the empty box: the companies on this page hold different values. */
  different?: string;
}) {
  const t = useTranslations('admin.replacementCreditConfig');
  const inHours = isReplacementCreditHours(name);
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        {label}
        {changed ? <ChangedDot /> : null}
      </label>
      <span className="relative block">
        <input
          id={id}
          name={name}
          inputMode={inHours ? 'decimal' : 'numeric'}
          autoComplete="off"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={refused ? true : undefined}
          aria-describedby={`${different ? `${id}-different ` : ''}${inHours ? `${id}-unit ` : ''}${id}-limits`}
          className={cn(inputCls, 'scroll-my-40', inHours && 'pr-20', refused && 'border-destructive')}
        />
        {different ? (
          <span className="pointer-events-none absolute inset-y-0 left-2 flex items-center">
            <span id={`${id}-different`} className="rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-300">
              {different}
            </span>
          </span>
        ) : null}
        {inHours ? (
          <span id={`${id}-unit`} className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground">
            {t('hoursUnit')}
          </span>
        ) : null}
      </span>
      <HeldLine id={`${id}-limits`} longestLine={longestLine} refused={refused}>
        {line}
      </HeldLine>
    </div>
  );
}

// ── The expiry in one sentence ─────────────────────────────────────────────────────────────────────────────────────

/** "3 months from Approval Date, then forfeited". */
export function useExpirySummary() {
  const t = useTranslations('admin.replacementCreditConfig');
  return (life: { unit: ReplacementCreditSettings['expiryUnit']; count: number; date: string; basis: string; onExpiry: ReplacementCreditSettings['onExpiry'] }) => {
    const lapse = life.onExpiry === 'lapse';
    const values = { count: life.count, date: life.date, basis: life.basis };
    switch (life.unit) {
      case 'days':
        return lapse ? t('summaryExpiryDaysLapse', values) : t('summaryExpiryDaysPaid', values);
      case 'months':
        return lapse ? t('summaryExpiryMonthsLapse', values) : t('summaryExpiryMonthsPaid', values);
      case 'fixed_date':
        return lapse ? t('summaryExpiryFixedLapse', values) : t('summaryExpiryFixedPaid', values);
    }
  };
}

// ── The bar ────────────────────────────────────────────────────────────────────────────────────────────────────────

export type BarNote = { text: string; refusal: boolean; close: () => void } | null;

/** In view at the foot of the window however short the sections are, so opening one never moves Save. */
export function SaveBar({ note, status, statusWidth, links, children }: { note: BarNote; status: string; statusWidth: string; links?: ReactNode; children: ReactNode }) {
  const t = useTranslations('admin.replacementCreditConfig');
  return (
    <div
      {...{ [FLOATING_BAR_ATTR]: '' }}
      className="sticky bottom-3 z-30 mt-auto rounded-[1.25rem] border border-border bg-card/95 px-4 py-3 shadow-[var(--shadow-card)] backdrop-blur"
      data-testid="replacement-credit-bar"
    >
      {note ? (
        <div
          role={note.refusal ? 'alert' : 'status'}
          className="absolute inset-x-0 bottom-full mb-2 flex items-start gap-3 rounded-lg border border-border bg-card px-4 py-3 text-sm shadow-[var(--shadow-card)]"
          data-testid="replacement-credit-note"
        >
          <p className={cn('min-w-0 flex-1', note.refusal ? 'text-destructive' : 'text-amber-700 dark:text-amber-300')}>{note.text}</p>
          <button type="button" aria-label={t('closeNote')} className="shrink-0 text-muted-foreground hover:text-foreground" onClick={note.close}>
            <X aria-hidden className="size-4" />
          </button>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
          {/* A fixed width: what stands beside it stays where it is whatever it says. */}
          <span role="status" title={status} className={cn(statusWidth, 'truncate text-sm text-muted-foreground')} data-testid="replacement-credit-status">
            {status}
          </span>
          {links}
        </div>
        <div className="flex gap-2">{children}</div>
      </div>
    </div>
  );
}
