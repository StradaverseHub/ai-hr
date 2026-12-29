'use client';
import { useEffect, useRef, useState } from 'react';
import { REVIEW_REMARK_MAX_WORDS, wordCount } from '@/packs/performance/onehr/midyear-competency-model';
import { remarkBand, type RemarkTone } from '@/packs/performance/onehr/competency-card-model';
import { CARD_TEXT, remarkNeed, remarkPlaceholder, tooLongLine, wordsLine } from '@/packs/performance/onehr/competency-card-text';

export type RemarkSave = (text: string) => Promise<{ ok: true } | { ok: false; error: string }>;
/** What the card holds for its remark box: the words not saved yet stay here while the person turns pages. */
export type RemarkDraft = {
  text: string; saved: string; saving: boolean; error: string | null;
  change: (text: string) => void; flush: () => Promise<boolean>;
  /** Words typed and not saved, when they may be saved: what leaving the page still has to send. */
  unsent: () => string | null;
};
export const REMARK_FIELD = 'competency-remark';
const SAVE_AFTER_MS = 700;

/** cardRmSave / cardRmFlush (journey_chat.js 1779): saved as they type; Save and Save & submit wait for it. */
export function useRemarkDraft(initial: string, save: RemarkSave): RemarkDraft {
  const [text, setText] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const live = useRef({ text: initial, saved: initial });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const running = useRef<Promise<boolean> | null>(null);

  const stop = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; };
  useEffect(() => stop, []);

  const send = async (): Promise<boolean> => {
    const words = live.current.text.trim();
    if (words === live.current.saved.trim()) return true;
    if (wordCount(words) > REVIEW_REMARK_MAX_WORDS) { setError(tooLongLine(REVIEW_REMARK_MAX_WORDS)); return false; }
    setSaving(true);
    try {
      const done = await save(words);
      if (!done.ok) { setError(done.error || CARD_TEXT.remarkFailed); return false; }
      live.current.saved = words; setSaved(words); setError(null);
      return true;
    } catch { setError(CARD_TEXT.remarkOffline); return false; } finally { setSaving(false); }
  };
  // One save at a time, and words typed during a save are sent after it.
  const flush = async (): Promise<boolean> => {
    stop();
    while (running.current) await running.current;
    running.current = send();
    try { return await running.current; } finally { running.current = null; }
  };
  const change = (next: string) => {
    live.current.text = next; setText(next); setError(null); stop();
    timer.current = setTimeout(() => { timer.current = null; void flush(); }, SAVE_AFTER_MS);
  };
  const unsent = () => {
    const words = live.current.text.trim();
    return words !== live.current.saved.trim() && wordCount(words) <= REVIEW_REMARK_MAX_WORDS ? words : null;
  };
  return { text, saved, saving, error, change, flush, unsent };
}

/** cardRemarkSection (journey_chat.js 1731): the one overall remark, under the last competency. */
export function CompetencyRemark({ draft, tone }: { draft: RemarkDraft; tone: RemarkTone }) {
  const words = wordCount(draft.text);
  const clean = draft.text.trim() === draft.saved.trim();
  let note = remarkNeed(tone);
  if (draft.error) note = draft.error;
  else if (words && draft.saving) note = CARD_TEXT.saving;
  else if (words && clean) note = CARD_TEXT.saved;
  const missing = words === 0;
  const edge = draft.error ? 'border-destructive' : missing ? 'border-amber-500' : 'border-border';
  return (
    <section className="mt-1 grid gap-3 border-t border-border pt-3" aria-label={CARD_TEXT.remarks}>
      <h4 className="text-[0.72rem] font-extrabold uppercase tracking-wider text-muted-foreground">{CARD_TEXT.remarks}</h4>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={REMARK_FIELD} className="text-[0.8rem] font-bold">{CARD_TEXT.remarkLabel}</label>
        <div className={`flex flex-col rounded-lg border bg-card focus-within:border-primary ${edge}`} data-words={remarkBand(words)}>
          <textarea
            id={REMARK_FIELD} rows={4} value={draft.text} placeholder={remarkPlaceholder(tone)}
            aria-describedby="competency-remark-note" aria-invalid={draft.error !== null}
            onChange={(e) => draft.change(e.target.value)} onBlur={() => { if (!clean) void draft.flush(); }}
            className="max-h-80 min-h-[88px] w-full resize-y appearance-none border-0 bg-transparent px-3 pb-1 pt-2 text-[0.84rem] leading-normal shadow-none outline-none! [field-sizing:content]"
          />
          <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 px-3 pb-2 text-[0.72rem] text-muted-foreground">
            <span id="competency-remark-note" role="status" className={`font-semibold ${draft.error ? 'text-destructive' : missing ? 'text-amber-700 dark:text-amber-300' : ''}`}>{note}</span>
            <span className={remarkBand(words) === 'good' ? 'text-emerald-700 dark:text-emerald-300' : ''}>{wordsLine(words)}</span>
          </div>
        </div>
      </div>
    </section>
  );
}
