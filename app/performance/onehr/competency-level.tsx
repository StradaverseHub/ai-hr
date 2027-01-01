'use client';
import { useState } from 'react';
import { ABILITIES_SHOWN, type CardAnswer, type CardItem } from '@/packs/performance/onehr/competency-card-model';
import { CARD_TEXT, moreLine } from '@/packs/performance/onehr/competency-card-text';

/** tcAbilities (journey_chat.js 3253): three abilities, then a fold that opens in place. */
function Abilities({ items }: { items: string[] }) {
  const [open, setOpen] = useState(false);
  if (!items.length) return null;
  const extra = items.length - ABILITIES_SHOWN;
  return (
    <div>
      <ul className="mt-1.5 list-disc pl-4 text-[0.8rem] leading-snug text-muted-foreground">
        {(open ? items : items.slice(0, ABILITIES_SHOWN)).map((line, i) => <li key={`${i}:${line}`} className="my-px">{line}</li>)}
      </ul>
      {extra > 0 && (
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
          className="mt-1 rounded py-0.5 text-[0.8rem] font-semibold text-primary hover:bg-muted">
          {open ? CARD_TEXT.less : moreLine(extra)}
        </button>
      )}
    </div>
  );
}

const TICKED: Record<CardAnswer, string> = {
  yes: 'border-emerald-500/40 bg-emerald-500/15 font-bold text-emerald-700 dark:text-emerald-300',
  no: 'border-amber-500/40 bg-amber-500/15 font-bold text-amber-700 dark:text-amber-300',
};

/** One level of the page's competency (tcRow, 3372). The two levels are never named to the person. */
export function CompetencyLevel({ item, answer, disabled, todo, onAnswer }: {
  item: CardItem; answer: CardAnswer | null; disabled: boolean; todo: boolean; onAnswer: (answer: CardAnswer) => void;
}) {
  const open = todo && answer === null;
  return (
    <div role="group" aria-label={item.detail || item.title} data-assignment={item.assignmentId} data-todo={open || undefined}
      className={`flex flex-col rounded-[10px] border bg-card px-3 py-2.5 ${open ? 'border-destructive/50 shadow-[inset_3px_0_0_var(--destructive)]' : 'border-border'}`}>
      <div className="min-w-0 flex-auto">
        {item.detail && <p className="text-[0.86rem] leading-snug">{item.detail}</p>}
        <Abilities items={item.abilities} />
      </div>
      <div className="mt-2.5 flex flex-wrap justify-end gap-1.5 border-t border-border pt-2.5">
        {(['yes', 'no'] as const).map((value) => (
          <button key={value} type="button" disabled={disabled} aria-pressed={answer === value} onClick={() => onAnswer(value)}
            className={`rounded-full border px-3.5 py-1.5 text-[0.84rem] ${answer === value ? TICKED[value] : 'border-border bg-card font-semibold enabled:hover:bg-muted'}`}>
            {CARD_TEXT[value]}
          </button>
        ))}
      </div>
    </div>
  );
}
