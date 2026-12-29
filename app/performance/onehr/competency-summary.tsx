'use client';
import { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { CompetencyCardData } from '@/packs/performance/onehr/competency-card-model';
import { CARD_TEXT, sectionsLine } from '@/packs/performance/onehr/competency-card-text';

/** What they are about to submit (competencySummary, journey_chat.js 18676): one category a page, answers beside each
 * competency, the remark in full. Read only. */
export function CompetencySummary({ card }: { card: CompetencyCardData }) {
  const groups = card.groups.filter((g) => g.items.length);
  const [at, setAt] = useState(0);
  const items = groups.flatMap((g) => g.items), group = groups[at];
  if (!group) return null;
  const turn = (by: number, label: string, Icon: typeof ChevronLeft) => (
    <button type="button" aria-label={label} disabled={!groups[at + by]} onClick={() => setAt(at + by)}
      className="flex w-5 flex-none items-center justify-center text-muted-foreground enabled:hover:text-primary disabled:opacity-40"><Icon aria-hidden className="size-4" /></button>
  );
  return (
    <div className="flex min-w-0 flex-col gap-2 text-[0.86rem]">
      <div className="flex items-center gap-3 px-0.5 text-[0.78rem] font-semibold">
        <span className="text-emerald-700 dark:text-emerald-300">{CARD_TEXT.yes} {items.filter((i) => i.answer === 'yes').length}</span>
        <span className="text-amber-700 dark:text-amber-300">{CARD_TEXT.no} {items.filter((i) => i.answer === 'no').length}</span>
        <span className="ml-auto font-medium text-muted-foreground">{sectionsLine(groups.length)}</span>
      </div>
      <div className="flex items-stretch overflow-hidden rounded-xl border border-border bg-muted">
        {groups.length > 1 && turn(-1, 'Previous', ChevronLeft)}
        <div className="flex min-w-0 flex-1 flex-col gap-1.5 px-2.5 pb-2.5 pt-2">
          <p className="flex items-baseline gap-2 text-[0.8rem] font-semibold"><span>{group.category || 'Other'}</span>{groups.length > 1 && <span className="flex-none font-normal text-muted-foreground">({at + 1} of {groups.length})</span>}</p>
          {group.items.map((i) => (
            <div key={i.assignmentId} className="flex items-start gap-2.5 rounded-[10px] border border-border bg-card px-3 py-2">
              <div className="min-w-0 flex-1"><p className="font-semibold text-primary">{i.title}</p>{i.detail && <p className="mt-0.5 text-[0.82rem] leading-[1.35] text-muted-foreground">{i.detail}</p>}</div>
              <span className={`flex-none whitespace-nowrap rounded-full px-2.5 py-0.5 text-[0.74rem] font-bold ${i.answer === 'yes' ? 'bg-emerald-600/15 text-emerald-800 dark:text-emerald-200' : 'bg-amber-500/15 text-amber-800 dark:text-amber-200'}`}>{i.answer === 'yes' ? CARD_TEXT.yes : CARD_TEXT.no}</span>
            </div>
          ))}
        </div>
        {groups.length > 1 && turn(1, 'Next', ChevronRight)}
      </div>
      {card.overallRemark && (
        <div className="rounded-lg bg-muted px-2.5 py-2">
          <p className="text-[0.7rem] font-semibold uppercase text-muted-foreground">{CARD_TEXT.summaryRemark}</p>
          <p className="whitespace-pre-wrap leading-[1.45] [overflow-wrap:anywhere]">{card.overallRemark}</p>
        </div>
      )}
    </div>
  );
}
