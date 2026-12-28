import { Card, SectionHeader } from '@/components/ui';
import { cn } from '@/lib/utils';
import type { ReactNode } from 'react';
import { FIELD_BLANK, FIELD_LABEL, FIELD_VALUE } from './field-look';

/** The section head on My Profile in Monolith: a mono index-style label, no rule under it, flush left (r401). */
export const MONO_ME_SECTION_HEAD =
  'monolith:border-b-0 monolith:px-0 monolith:pt-3 monolith:pb-2 monolith:font-mono monolith:text-[11px] monolith:font-normal monolith:uppercase monolith:tracking-[0.12em] monolith:text-mid';
/** Every field label inside a card, in Monolith: DM Mono, uppercase, mid (`.fd > .mono`). */
const MONO_LABELS =
  'monolith:[&_dt]:font-mono monolith:[&_dt]:text-[11px] monolith:[&_dt]:font-normal monolith:[&_dt]:uppercase monolith:[&_dt]:tracking-[0.12em] monolith:[&_dt]:text-mid';

/**
 * MY PROFILE — the read-only field, the read-only card, and nothing else.
 *
 * ── PLAIN TEXT, NOT A DISABLED BOX (board 07c1e459, 28 Dec 2026) ────────────────────────────────────
 * Until then this drew the disabled <input> of HR's Personnel screens (r259), and an employee could not tell a
 * page they were reading from one they could fill in. On My Profile a value is now text while viewing, and light
 * grey while the page is being edited, because nobody may change it here (app/me/field-look.ts, shared with
 * profile-editor.tsx). HR's Personnel screens keep their boxes.
 *
 * These cards are drawn by the server and stay so: they follow the mode through the page root's
 * `data-profile-mode`, without state of their own. What the disabled box gave is kept: the value is no control, so
 * no form next to it can send it, and in Edit a screen reader hears "View only" after the name of the field.
 */

/**
 * One label + one value.
 *
 * ── r260 STAGE TWO: `pending` DRAWS A REQUESTED VALUE BESIDE THE MASTER ONE, NEVER OVER IT ──────────
 * The approved plan's wording, which this prop exists to keep: "A field with a request waiting shows
 * both values — what it is now and what was asked for — so nobody is confused about which one is real."
 *
 * So the MASTER value stays in the same place it was before a request existed, and the requested value is a
 * second line underneath it, labelled as awaited. The alternative — swapping the displayed value for the
 * requested one and marking it "pending" — is the failure the sentence describes: an employee would read their
 * record and see a number that is not yet their number, on the same screen their payslip is generated from.
 */
export function ReadField({
  label,
  value,
  notSet,
  viewOnly,
  className,
  title,
  pending,
}: {
  label: string;
  /** Already-resolved display text. Null/undefined/'' all render `notSet`. */
  value: string | null | undefined;
  /** The caller's "not recorded" text — Personnel uses people.detail.optionNotSet; passed in so this
   *  file needs no translation namespace of its own and cannot introduce a second wording. */
  notSet: string;
  /** The caller's "View only", spoken after the label while the page is being edited. */
  viewOnly: string;
  className?: string;
  title?: string;
  /**
   * A change waiting on an approver: the requested value, already resolved to display text by the
   * caller, and the caller's own "requested, awaiting approval" wording.
   */
  pending?: { value: string; label: string } | null;
}) {
  const blank = value == null || value === '';
  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <dt className={FIELD_LABEL}>
        {label}
        <span className="sr-only group-data-[profile-mode=view]/profile:hidden"> {viewOnly}</span>
      </dt>
      <dd title={title} className={cn(FIELD_VALUE, blank && FIELD_BLANK)}>{blank ? notSet : value}</dd>
      {pending ? (
        <dd className="flex flex-wrap items-baseline gap-1 text-[11px] text-amber-700 dark:text-amber-400 monolith:text-signal-text">
          <span className="font-medium">{pending.label}</span>
          <span className="font-semibold">{pending.value}</span>
        </dd>
      ) : null}
    </div>
  );
}

/**
 * One card on My Profile: the Personnel section title, then a full-width responsive grid of fields.
 *
 * FULL WIDTH AND FOUR ACROSS is the plan's own wording — "full width, arranged in cards, so a section
 * reads across the screen instead of being scrolled past". Four columns matches the Personnel cards'
 * `sm:grid-cols-4`, so a section that reads as one band there reads as one band here.
 */
export function ReadCard({ title, children, id }: { title: string; children: ReactNode; id?: string }) {
  return (
    <Card id={id}>
      <SectionHeader title={title} className={MONO_ME_SECTION_HEAD} />
      <dl className={cn('grid grid-cols-1 items-end gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4', 'monolith:gap-x-5 monolith:gap-y-4 monolith:px-0 monolith:pt-1', MONO_LABELS)}>
        {children}
      </dl>
    </Card>
  );
}
