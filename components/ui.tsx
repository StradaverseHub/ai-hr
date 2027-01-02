import type { ReactNode } from 'react';
import Link from 'next/link';
import { cn } from '@/lib/utils';
import { parseDatabaseErrorRef } from '@/lib/database-error-token';
import { DatabaseErrorText } from '@/components/database-error-text';

// Primitives (shadcn-pattern) re-exported so pages can `import { Button } from '@/components/ui'`.
export { Button, buttonVariants } from './ui/button';
export { Input } from './ui/input';
export { Badge } from './ui/badge';
export { Card } from './ui/card';

// Legacy class strings, now token-based — kept for pages not yet migrated to primitives.
export const inputCls =
  'ui-field flex h-9 min-w-0 w-full rounded-md border border-input bg-card px-3 py-1 text-sm shadow-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20';
export const btnPrimary =
  'ui-control inline-flex h-9 items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition duration-150 ease-snappy hover:bg-primary/90 active:scale-[0.98] disabled:opacity-50';
export const btnGhost =
  'ui-control inline-flex h-9 items-center justify-center gap-2 rounded-md border border-input px-3 py-1.5 text-sm font-medium transition duration-150 ease-snappy hover:bg-accent hover:text-accent-foreground active:scale-[0.98]';

// The house table look (the individual-transaction screen's convention) as shared constants, so admin tables can adopt the ONE
// standard styling instead of hand-copying the class strings — which is exactly how System Labels drifted
// out of sync in the first place. Use: wrapper div → tableWrapCls, <thead> → theadCls, each <th> → thCls,
// <tbody> → tbodyCls.
/**
 * THE full-browser-width page container (item defd4644).
 *
 * Most screens open with `mx-auto max-w-5xl space-y-6` — a narrow centred column. Modules whose
 * primary surface is a wide list-and-detail table (Organization; Personnel next) are asked to use the
 * whole window instead, and this const exists so they do it by the SAME means. Two modules going
 * full-width with two different hand-written class strings is exactly the drift this keeps producing.
 *
 * No horizontal padding on purpose: <body> already carries `p-3 lg:p-4` (app/layout.tsx), so the page
 * gutters are the floating-shell gutters and stay identical to every centred screen's.
 */
export const pageWideCls = 'w-full space-y-6';

/** `relative` holds a screen-reader-only label (`position: absolute`) inside the table's own scroll. Without it the label of a
 *  column beyond the right edge widens <main>, and the whole page slides sideways on a phone. A wrapper written by hand needs it
 *  too: test/table-wrapper-holds-hidden-labels.test.ts. */
export const tableWrapCls = 'ui-table-wrap relative overflow-x-auto rounded-md border border-border';
export const theadCls = 'bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground';
export const thCls = 'px-3 py-2 font-medium';
/** Atomic values stay together; descriptions keep their natural wrapping. */
export const tableDateCls = 'whitespace-nowrap tabular-nums';
export const tableAmountCls = 'whitespace-nowrap text-right tabular-nums';
export const tbodyCls = 'divide-y divide-border';

/**
 * The pager's step and page-number chrome (9da61c86), shared by BOTH pagers.
 *
 * components/pager.tsx renders these on <Link>s and components/client-pager.tsx on <button>s — the server
 * one cannot be awaited inside a 'use client' grid — so the only thing the two can share is the look. It
 * lives here rather than being exported from pager.tsx because importing anything from that module pulls
 * next-intl/server into the client bundle.
 */
export const pagerStepCls = 'text-primary hover:underline';
export const pagerStepMutedCls = 'text-muted-foreground/50';
/** The <button> variant of a step, whose disabled look is a VARIANT rather than a second element. Written
 *  out in full because Tailwind extracts class candidates from the source text — `disabled:${cls}` built
 *  at runtime is invisible to it and the rule would never be emitted. */
export const pagerStepButtonCls =
  'text-primary hover:underline disabled:text-muted-foreground/50 disabled:no-underline';
export const pagerPageNumCls =
  'inline-flex h-7 min-w-7 items-center justify-center rounded-md px-1.5 text-xs tabular-nums text-primary transition-colors hover:bg-accent';
export const pagerPageNumCurrentCls =
  'inline-flex h-7 min-w-7 items-center justify-center rounded-md bg-primary px-1.5 text-xs font-semibold tabular-nums text-primary-foreground';

export function Field({
  label,
  children,
  className,
  required,
  requiredAriaLabel,
}: {
  label: string;
  children: ReactNode;
  /** Optional extra classes on the wrapping label (e.g. grid `col-span-full` / `justify-self-end`).
      Backward compatible — existing callers omit it and keep the original layout. */
  className?: string;
  /** Render a red asterisk after the label to mark a mandatory field. Backward compatible — omitted callers
      render exactly as before. */
  required?: boolean;
  /** Accessible label for the asterisk (localised "required"). Only used when `required`. */
  requiredAriaLabel?: string;
}) {
  return (
    <label className={cn('flex flex-col gap-1.5', className)}>
      <span className="text-xs font-medium text-muted-foreground">
        {label}
        {required && (
          <span className="ml-0.5 text-destructive" aria-label={requiredAriaLabel}>
            *
          </span>
        )}
      </span>
      {children}
    </label>
  );
}

/**
 * The identity mark used everywhere: initials by default, a PHOTO when the caller supplies one.
 *
 * 597c810a — `src` is OPTIONAL and that is the whole design. Twelve of the thirteen call sites pass no
 * `src` and are byte-identical to before; only the two Personnel listings opt in. The reporter asked for
 * Personnel, and attendance / user admin / the org chart stay on initials until they ask.
 *
 * THE CALLER DECIDES WHETHER THERE IS A PHOTO, NOT THIS COMPONENT. `src` must be passed ONLY for a person
 * the caller has already established has one (core/person-photo.ts `employmentPhotoIds`, one bulk
 * RLS-scoped read per page render). An <img> on every row would fire one
 * request per person — 89 on production, 87 of them 404s after a session read and an RLS query each —
 * which is why this component deliberately has no "try the photo, fall back on error" path: there is no
 * error to fall back from, and adding one would need state and therefore a client island in a file that
 * every server component imports.
 *
 * `object-cover` keeps the face centred inside the circle at any of the size classes callers pass (the
 * same fitting components/company-logo.tsx uses). The lightbox is the place that shows the WHOLE photo at
 * its natural aspect ratio — see app/admin/personnel/[employmentId]/photo-lightbox.tsx.
 */
export function Avatar({ name, src, className }: { name: string; src?: string | null; className?: string }) {
  if (src) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- dynamic bytea served by our RLS route; not a static asset
      <img
        src={src}
        alt=""
        className={cn('size-8 shrink-0 rounded-full object-cover ring-1 ring-border', className)}
      />
    );
  }
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
  return (
    <span
      className={cn(
        'grid size-8 shrink-0 place-items-center rounded-full bg-primary/10 text-[11px] font-semibold text-primary',
        className,
      )}
    >
      {initials}
    </span>
  );
}

/** One page header for every screen: optional back-link + title + description + right-side actions. */
export function PageHeader({
  title,
  description,
  actions,
  wideActions = false,
  actionsStay = false,
  back,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  /** On a phone the actions stand under the title and may be as wide as the page; elsewhere they keep to the right, also
   *  when the title leaves them no room beside it. */
  wideActions?: boolean;
  /** 0c66303a — the actions stand at the right of the title at every width, also where the words of a language are longer. On a narrow
   *  page the description goes below both, over the whole width. */
  actionsStay?: boolean;
  back?: { href: string; label: string };
}) {
  return (
    <div data-page-header className="space-y-2">
      {back && (
        <Link
          href={back.href}
          className="inline-flex items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          ← {back.label}
        </Link>
      )}
      {/* One markup for both: `contents` takes the box around the title and the description out of the grid of `actionsStay`. */}
      <div className={actionsStay ? 'grid grid-cols-[minmax(min-content,1fr)_auto] items-center gap-x-2 sm:gap-x-3 lg:items-start' : 'flex flex-wrap items-end justify-between gap-3'}>
        <div className={actionsStay ? 'contents' : 'min-w-0'}>
          <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
          {description && <p className={cn('mt-0.5 text-sm text-muted-foreground', actionsStay && 'col-span-2 row-start-2 lg:col-span-1')}>{description}</p>}
        </div>
        {actions && <div className={cn('flex max-w-full shrink-0 flex-wrap items-center gap-2', wideActions && 'max-sm:w-full sm:ml-auto', actionsStay && 'col-start-2 row-start-1 lg:row-span-2')}>{actions}</div>}
      </div>
    </div>
  );
}

const STATUS_STYLES: Record<string, string> = {
  // Derived Employee Status buckets ONLY (R43 c26c3ce5; Employee Status sync 5afcda91). The obsolete
  // legacy assignment statuses (on_leave / offboarding / terminated) were removed from the vocabulary —
  // no surface renders them any more (terminated lifecycles display as the derived `resigned`). Other
  // vocabularies passing through StatusBadge (e.g. performance cycles) fall to the neutral default.
  probation: 'bg-blue-50 text-blue-700 dark:bg-blue-500/10 dark:text-blue-400',
  active: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400',
  active_serving_notice: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-400',
  resigned: 'bg-muted text-muted-foreground',
  blacklisted: 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-400',
  // R81 (9cbf5e0d) — the sixth bucket. Orange, deliberately distinct from both the amber "serving notice"
  // (a normal, expected state) and the rose "blacklisted" (a sanction): a payroll hold is neither routine
  // nor punitive. No employee can carry it until Payroll grows a hold setting; the colour is here so the
  // vocabulary is complete on the day it does.
  withhold: 'bg-orange-50 text-orange-700 dark:bg-orange-500/10 dark:text-orange-400',
  // 06f0cb8f — NOT a seventh derived bucket. `draft` is the one Personnel status that is a real stored
  // state rather than a calculation over an employee's dates, because the thing it describes is not an
  // employee yet: it is a reserved place in the list with an Employee ID held for it. Deliberately the
  // QUIETEST entry in this table — a dashed neutral outline rather than a colour — so a row that is
  // still being filled in never competes for attention with a person who is actually employed.
  draft: 'border border-dashed border-border bg-transparent text-muted-foreground',
};

/**
 * Status pill. `status` drives the colour (and the humanised fallback text); pass a translated `label` — as
 * the Employee Status call-sites do, `t('people.employeeStatus.<bucket>')` — so the visible text is localised
 * while the colour still keys off the raw bucket. Without a label it humanises the raw status (used by the
 * historical assignment table, whose stored values are display-only).
 */
export function StatusBadge({ status, label }: { status: string | null; label?: string }) {
  const cls = (status && STATUS_STYLES[status]) || 'bg-muted text-muted-foreground';
  return (
    // `data-ui-status` lets a theme stylesheet recognise the kit's status pill (app/atelier.css); markup only.
    <span data-ui-status={status ?? undefined} className={cn('inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium capitalize', cls)}>
      {label ?? (status ? status.replace(/_/g, ' ') : '—')}
    </span>
  );
}

export function ErrorBanner({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
      {/* r388 — a redacted database error carries a DB- reference; show its sentence in the viewer's language. */}
      {parseDatabaseErrorRef(message) ? <DatabaseErrorText message={message} /> : message}
    </div>
  );
}

export function SectionHeader({
  title,
  count,
  // 5a29686c — an OPTIONAL one-line explanation under the title, for a section whose title cannot
  // carry its own reason. Individual Payslip's "Payroll runs in this selection" was read as a growing
  // history list and reported as one twice; it is in fact a disambiguator that appears only when two
  // runs share company + year + month + cycle. Opt-in, so every existing header renders unchanged.
  subtitle,
  // r401 — OPTIONAL extra classes, for a screen whose Monolith branch restyles its section heads with
  // `monolith:` utilities (My Profile). Absent → the className is the literal below, byte for byte.
  className,
  // ADR 0181 Phase 4 — the count stopped at the list's cap ("1,000+"). Absent → the exact count, unchanged.
  countCapped,
}: {
  title: string;
  count?: number;
  subtitle?: string;
  className?: string;
  countCapped?: boolean;
}) {
  return (
    <div data-ui-section-header className={className ? cn('border-b border-border px-4 py-3 text-sm font-medium', className) : 'border-b border-border px-4 py-3 text-sm font-medium'}>
      {title}
      {count !== undefined && <span data-ui-section-count className="ml-2 text-muted-foreground">({count}{countCapped ? '+' : ''})</span>}
      {subtitle && <p className="mt-1 text-xs font-normal text-muted-foreground">{subtitle}</p>}
    </div>
  );
}

/**
 * Role chip. Prefer passing a translated `label` (the call site does `t('role.<role>')`) so every
 * role label is a STATIC t() lookup the i18n coverage test can see. Falls back to a humanised
 * role string only when no label is given (legacy callers / unknown roles).
 */
export function RoleTag({ role, label }: { role: string; label?: string }) {
  return (
    <span className="inline-flex items-center rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium capitalize text-primary">
      {label ?? role.replace(/_/g, ' ')}
    </span>
  );
}

/**
 * Employee ID (employee_code) rendered in the one consistent way used everywhere.
 * Centralizes the visual contract so a future styling tweak is a one-file change.
 * Renders nothing when there is no code, so callers can pass a nullable value directly.
 */
export function EmployeeCode({ code, className }: { code?: string | null; className?: string }) {
  if (!code) return null;
  return <span className={cn('whitespace-nowrap font-mono text-xs text-muted-foreground', className)}>{code}</span>;
}

/**
 * Employee ID + name in the ONE consistent order used everywhere (feedback 38668d9b): the ID reads
 * FIRST, on the LEFT of the name. Use this anywhere a staff name is shown inline (cards, rows, headers).
 * When there is no code it renders just the name, so callers can pass a nullable code directly.
 * `codeClassName` tunes the ID chip (e.g. spacing); `className` styles the whole inline group.
 * `wrap` (r391) is for a narrow card whose job is recognising people (the org chart): the ID and name flow as
 * ONE line of text that may run onto a second, starting back at the left edge under the ID, and ellipsise
 * only after that. As a flex row the name had a ~70px column beside the ID and lost even short names
 * ("ADLI BIN D…"); as inline flow it gets the card's full width from line two. The ID still reads first.
 * Rows and table cells keep the single-line default.
 */
export function EmployeeName({
  code,
  name,
  className,
  codeClassName,
  wrap = false,
}: {
  code?: string | null;
  name: string;
  className?: string;
  codeClassName?: string;
  wrap?: boolean;
}) {
  if (wrap) {
    return (
      <span className={cn('block min-w-0 whitespace-normal break-words line-clamp-2', className)}>
        <EmployeeCode code={code} className={cn('mr-1.5 whitespace-nowrap', codeClassName)} />
        <span>{name}</span>
      </span>
    );
  }
  return (
    /* r286 — WHY `min-w-0` AND WHY THE NAME CARRIES ITS OWN `truncate`.
     *
     * Callers pass `truncate` in `className` expecting the name to ellipsise (the org-chart card does,
     * beside a sibling role line that truncates correctly). It never worked here: `truncate` is
     * overflow-hidden + text-overflow-ellipsis + nowrap, and on an INLINE-FLEX box the ellipsis applies to
     * the box's own text — of which there is none — never to its flex children. Meanwhile the name span
     * was a flex item at its automatic minimum width, so it refused to shrink and simply overflowed the
     * card. That is the "words overspill" this component was causing in every one of its call sites.
     *
     * `min-w-0` on the group lets it shrink inside whatever flex/grid parent holds it; `min-w-0 truncate`
     * on the name is what actually clips. The CODE keeps `shrink-0` because it is the identifier — a
     * half-eaten employee id is worse than a clipped name, and it is short and fixed-width by nature.
     * In a roomy container nothing changes: `truncate` only bites once the content exceeds the box.
     *
     * r391 — AND `max-w-full`, WITHOUT WHICH NONE OF THE ABOVE EVER BIT. This group is INLINE-level, so it is
     * sized shrink-to-fit, and its min-content width is the whole line (code + a `nowrap` name): `min-w-0`
     * on the name only lowers the floor INSIDE the group, never the group's own size. So the group took its
     * full text width, ran past the org-chart card's border, and the name had nothing to clip against —
     * measured in Chromium: 25px past the card for "CHCE0292 ADLI BIN DAUD" (test/r391-employee-name-fits
     * .browser.test.tsx). The ceiling caps the group at its container; then the name shrinks and ellipsises. */
    <span data-ui-employee-name className={cn('inline-flex min-w-0 max-w-full items-baseline gap-1.5', className)}>
      <EmployeeCode code={code} className={cn('shrink-0', codeClassName)} />
      <span className="min-w-0 truncate">{name}</span>
    </span>
  );
}
