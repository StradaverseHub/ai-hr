'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { FEEDBACK_COMMENT_MAX } from '@/packs/performance/onehr/journey-feedback-model';
import type { FeedbackOffer, FeedbackWrite } from '@/packs/performance/onehr/journey-feedback-service';
import { journeyFeedbackAction } from './journey-feedback-actions';

const keyOf = (offer: FeedbackOffer) => `${offer.cycleId}.${offer.persona}`;
const MOUTHS = [
  'M8 16.6c1.2-1.6 2.5-2.3 4-2.3s2.8.7 4 2.3', 'M8.6 16.1c1-.9 2.2-1.3 3.4-1.3s2.4.4 3.4 1.3', 'M9 15.4h6',
  'M8.6 14.4c1 1 2.1 1.5 3.4 1.5s2.4-.5 3.4-1.5', 'M7.8 13.8c1.1 1.9 2.5 2.8 4.2 2.8s3.1-.9 4.2-2.8',
];

/**
 * A card is asked in the turn a part finishes, never on page load: what is already finished when the screen opens is only
 * noted, and a part that appears afterwards is shown once, one card at a time.
 */
export function JourneyFeedbackCard({ offers }: { offers: FeedbackOffer[] }) {
  const seen = useRef<Set<string> | null>(null);
  const askedCycles = useRef(new Set<string>());
  const [queue, setQueue] = useState<FeedbackOffer[]>([]);
  const [current, setCurrent] = useState<FeedbackOffer | null>(null);

  useEffect(() => {
    if (!seen.current) {
      seen.current = new Set(offers.map(keyOf));
      return;
    }
    const fresh = offers.filter((offer) => !seen.current!.has(keyOf(offer)));
    if (!fresh.length) return;
    for (const offer of fresh) seen.current.add(keyOf(offer));
    setQueue((waiting) => [...waiting, ...fresh]);
  }, [offers]);

  useEffect(() => {
    if (current || !queue.length) return;
    const timer = setTimeout(() => {
      const [next, ...rest] = queue;
      const repeat = next.repeat || askedCycles.current.has(next.cycleId);
      askedCycles.current.add(next.cycleId);
      setQueue(rest);
      setCurrent({ ...next, repeat });
    }, 450);
    return () => clearTimeout(timer);
  }, [current, queue]);

  return current && <Card key={keyOf(current)} offer={current} onDone={() => setCurrent(null)} />;
}

function Card({ offer, onDone }: { offer: FeedbackOffer; onDone: () => void }) {
  const t = useTranslations('onehrFeedback');
  const [step, setStep] = useState<'faces' | 'words' | 'thanks'>('faces');
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const target = { cycleId: offer.cycleId, persona: offer.persona };

  async function send(write: FeedbackWrite) {
    try {
      const result = await journeyFeedbackAction(write);
      return result.ok ? '' : result.message;
    } catch {
      return t('unreachable');
    }
  }
  // The row is made when the card is shown. A refusal here takes the card away again.
  const asked = useRef<Promise<string> | null>(null);
  useEffect(() => {
    asked.current ??= send({ action: 'asked', ...target });
    void asked.current.then((refused) => { if (refused) onDone(); });
    // Once per card: the card is keyed by its cycle and persona.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (step !== 'thanks') return;
    const timer = setTimeout(onDone, 3000);
    return () => clearTimeout(timer);
  }, [step, onDone]);

  async function take(write: FeedbackWrite, after: () => void) {
    if (busy) return;
    setBusy(true);
    setError('');
    await asked.current;
    const refused = await send(write);
    setBusy(false);
    if (refused) setError(refused);
    else after();
  }
  const pick = (value: number) => take({ action: 'rate', ...target, rating: value }, () => { setRating(value); setStep('words'); });
  const skip = () => take({ action: 'close', ...target }, () => setStep('thanks'));
  const submit = () => (comment.trim() ? take({ action: 'comment', ...target, comment }, () => setStep('thanks')) : skip());
  // The X before a face is picked closes without feedback; after it, the face is already saved.
  const dismiss = () => {
    if (step === 'faces') void asked.current?.then(() => send({ action: 'close', ...target }));
    onDone();
  };

  if (step === 'thanks') {
    return (
      <div role="status" aria-live="polite" className="fixed bottom-20 right-6 z-50 flex max-w-[calc(100vw-1.5rem)] items-center gap-3">
        <div className="rounded-md border border-border bg-popover p-3 text-sm shadow-lg">
          <p className="font-bold">
            {offer.repeat ? t('thanksAgain') : offer.first ? t('thankYou', { first: offer.first }) : t('thankYouNoName')}
          </p>
          {!offer.repeat && <p className="text-xs text-muted-foreground">{t('helps')}</p>}
        </div>
        <Mascot />
      </div>
    );
  }

  const persona = `personas.${offer.persona}` as const;
  const part = t(`${persona}.part`);
  const half = offer.kind === 'year_end' ? t('yearEnd') : offer.kind === 'mid_year' ? t('midYear') : '';
  const title = offer.repeat
    ? offer.first ? t('repeatTitle', { first: offer.first, repeat: t(`${persona}.repeat`) }) : t('repeatTitleNoName', { repeat: t(`${persona}.repeat`) })
    : offer.first ? t('title', { first: offer.first, title: t(`${persona}.title`) }) : t('titleNoName', { title: t(`${persona}.title`) });
  const label = rating ? t(`faces.${rating}`) : '';
  return (
    <div
      role="dialog"
      aria-label={title}
      onKeyDown={(event) => { if (event.key === 'Escape') dismiss(); }}
      className="fixed bottom-20 right-6 z-50 flex w-[21.25rem] max-w-[calc(100vw-1.5rem)] flex-col gap-3.5 rounded-lg border border-border bg-popover p-4 text-popover-foreground shadow-lg"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[0.9375rem] font-bold">{step === 'faces' ? title : t('more')}</h2>
          {step === 'faces'
            ? !offer.repeat && <p className="text-xs text-muted-foreground">{t('sub', { question: t(`${persona}.question`) })}</p>
            : <p className="text-xs text-muted-foreground">{t('saved', { label })}</p>}
        </div>
        <Button variant="ghost" size="icon" aria-label={step === 'faces' ? t('closeNone') : t('close')} onClick={dismiss}>
          <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
            <path d="M6 6l12 12" /><path d="M18 6L6 18" />
          </svg>
        </Button>
      </div>
      {step === 'faces' ? (
        <>
          <div role="radiogroup" aria-label={t('scale')} className="flex justify-between">
            {MOUTHS.map((mouth, index) => (
              <div key={mouth} className="flex w-14 flex-col items-center gap-1">
                <button
                  type="button"
                  role="radio"
                  aria-checked={rating === index + 1}
                  aria-label={t(`faces.${index + 1}`)}
                  disabled={busy}
                  onClick={() => void pick(index + 1)}
                  className="flex size-[3.25rem] items-center justify-center rounded-full border border-border bg-card hover:bg-accent"
                >
                  <svg viewBox="0 0 24 24" className="size-8" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                    <circle cx="12" cy="12" r="9" />
                    <circle cx="9" cy="10" r=".9" fill="currentColor" /><circle cx="15" cy="10" r=".9" fill="currentColor" />
                    <path d={mouth} />
                  </svg>
                </button>
                <span className="text-[max(10px,0.6875rem)] text-muted-foreground">{t(`faces.${index + 1}`)}</span>
              </div>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            {half
              ? t('partLine', { year: offer.year, half, part })
              : t('partLineNoYear', { part: part.charAt(0).toUpperCase() + part.slice(1) })}
          </p>
        </>
      ) : (
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {t('what', { label: label.toLowerCase() })}
            <textarea
              autoFocus
              value={comment}
              maxLength={FEEDBACK_COMMENT_MAX}
              placeholder={t(`${persona}.hint`) || t('hintAny')}
              onChange={(event) => setComment(event.target.value)}
              className="max-h-32 min-h-[2.375rem] w-full rounded border border-border bg-card p-2 text-sm text-foreground"
            />
            <span className="self-end">{t('counter', { length: comment.length, max: FEEDBACK_COMMENT_MAX })}</span>
          </label>
          <div className="flex justify-end gap-3">
            <Button variant="outline" disabled={busy} onClick={() => void skip()}>{t('skip')}</Button>
            <Button disabled={busy} onClick={() => void submit()}>{t('send')}</Button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

/** The thank-you mascot. Its colours are the drawing's own, not the screen's tokens. */
function Mascot() {
  const up = 'M76 110 Q86 62 100 16 Q114 62 124 110 Z', down = 'M78 110 Q88 160 100 198 Q112 160 122 110 Z';
  const left = 'M100 90 Q56 100 14 110 Q56 120 100 130 Z', right = 'M100 90 Q144 100 186 110 Q144 120 100 130 Z';
  return (
    <svg viewBox="0 0 200 210" className="h-24 w-[5.75rem] shrink-0" aria-hidden="true">
      <g fill="#282460" stroke="#282460" strokeWidth="10" strokeLinejoin="round">
        <path d={up} /><path d={down} /><path d={left} /><circle cx="100" cy="110" r="42" />
      </g>
      <g>
        <path d={right} fill="#282460" stroke="#282460" strokeWidth="10" strokeLinejoin="round" />
        <path d={right} fill="#fff" />
      </g>
      <g fill="#fff"><path d={up} /><path d={down} /><path d={left} /><circle cx="100" cy="110" r="42" /></g>
      <g fill="#282460"><ellipse cx="86" cy="104" rx="5.5" ry="7.5" /><ellipse cx="114" cy="104" rx="5.5" ry="7.5" /></g>
      <g fill="#fff"><circle cx="88" cy="101" r="2" /><circle cx="116" cy="101" r="2" /></g>
      <g fill="#F4A3A6"><ellipse cx="74" cy="118" rx="7" ry="4.5" /><ellipse cx="126" cy="118" rx="7" ry="4.5" /></g>
      <path d="M88 117 Q100 131 112 117" fill="none" stroke="#282460" strokeWidth="4.5" strokeLinecap="round" />
      <path d="M156 26 L159.5 36.5 L170 40 L159.5 43.5 L156 54 L152.5 43.5 L142 40 L152.5 36.5 Z" fill="#DF1E26" />
    </svg>
  );
}
