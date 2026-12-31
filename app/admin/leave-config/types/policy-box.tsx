'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { InquiryNote } from '@/components/leave/inquiry-note';
import { cn } from '@/lib/utils';

/**
 * 4a310717 — HOW A SETTING IS DRAWN ON LEAVE POLICY: its name, one short sentence about it, and its field. The longer
 * explanation is behind the small "i" beside the name, for whoever asks for it. What HR must not miss stays on the page
 * instead: a statutory note, a type that earns nothing, a setting that is not applied.
 */
export type LongHelp = readonly (string | false | null | undefined)[];

/** `htmlFor`: the title is the name of one field, so it is that field's label instead of a heading. */
export function TitleWithNote({ title, more, id, htmlFor }: { title: string; more?: LongHelp; id?: string; htmlFor?: string }) {
  const t = useTranslations('admin.leaveConfigTypes');
  return (
    // The height of the "i" whether or not there is one, so boxes beside each other start their fields at the same place.
    <div className="flex min-h-7 items-center gap-0.5">
      {htmlFor ? (
        <label id={id} htmlFor={htmlFor} className="text-sm font-medium text-foreground">{title}</label>
      ) : (
        <h4 id={id} className="text-sm font-medium text-foreground">{title}</h4>
      )}
      <Note label={t('moreAbout', { title })} more={more} />
    </div>
  );
}

/** The small "i" alone, for a setting whose name is not a title. */
export function Note({ label, more }: { label: string; more?: LongHelp }) {
  const lines = (more ?? []).filter((line): line is string => !!line);
  if (lines.length === 0) return null;
  return (
    <InquiryNote label={label}>
      {lines.map((line) => (
        <span key={line} className="mb-2 block last:mb-0">
          {line}
        </span>
      ))}
    </InquiryNote>
  );
}

/** A sentence with its longer explanation behind the "i", for a folded section whose heading already names the setting. */
export function HintWithNote({ about, hint, more }: { about: string; hint: string; more: LongHelp }) {
  const t = useTranslations('admin.leaveConfigTypes');
  return (
    <div className="flex min-h-7 items-center gap-0.5">
      <p className="text-xs text-muted-foreground">{hint}</p>
      <Note label={t('moreAbout', { title: about })} more={more} />
    </div>
  );
}

/** One bordered box of Leave Policy. `id` is the place a link opens (lib/leave-configuration-tabs.ts `LEAVE_POLICY_PLACES`). */
export function PolicyBox({
  id,
  testId,
  titleId,
  title,
  hint,
  more,
  aside,
  className,
  children,
}: {
  id?: string;
  testId?: string;
  /** For what is named after the box, such as the settings a choice in it opens. */
  titleId?: string;
  title: string;
  hint?: ReactNode;
  more?: LongHelp;
  /** At the right of the title: that the setting is optional, whether it is on. */
  aside?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} data-testid={testId} className={cn('min-w-0 scroll-mt-2 space-y-2 rounded-lg border border-border p-4', className)}>
      {aside == null ? (
        <TitleWithNote id={titleId} title={title} more={more} />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <TitleWithNote id={titleId} title={title} more={more} />
          <div className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">{aside}</div>
        </div>
      )}
      {hint == null ? null : <div className="text-xs text-muted-foreground">{hint}</div>}
      {children}
    </section>
  );
}

/**
 * One sentence out of several, in the place of the longest: the line under it stays where it is whichever is shown. Only
 * the shown one is read out or found.
 */
export function OneOf({ lines, shown }: { lines: readonly string[]; shown: string }) {
  return (
    <span className="grid">
      {[...new Set([shown, ...lines])].map((line) => (
        <span key={line} aria-hidden={line === shown ? undefined : true} className={cn('col-start-1 row-start-1', line !== shown && 'invisible')}>
          {line}
        </span>
      ))}
    </span>
  );
}
