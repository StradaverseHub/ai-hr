'use client';
/** The AI+ box on a Grade H review. Its cards open the page's own move form and confirm box. */
import { useState, useTransition } from 'react';
import { useTranslations } from 'next-intl';
import { Button, Card, inputCls } from '@/components/ui';
import type { HelperCard, HelperReply, HelperTurn } from '@/packs/performance/onehr/gradeh-agent-model';

export function GradehHelperBox({ on, locked, kept, chips, ask, onCard }: {
  on: boolean; locked: boolean; /** What they said here before. */ kept: HelperTurn[]; chips: string[]; ask: (message: string) => Promise<HelperReply>; onCard: (card: HelperCard) => void;
}) {
  const t = useTranslations('gradehHelper');
  const [turns, setTurns] = useState<HelperTurn[]>(kept), [words, setWords] = useState(''), [closed, setClosed] = useState(false);
  const [pending, start] = useTransition();
  const shut = locked || closed, off = shut || !on;

  const send = (text: string) => start(async () => {
    const message = text.trim();
    if (!message) return;
    let reply: HelperReply;
    try {
      reply = await ask(message);
    } catch {
      reply = { say: t('failed') };
    }
    setTurns((was) => [...was, { mine: true, text: message }, { mine: false, text: reply.say, card: reply.card }].slice(-20));
    setWords('');
    if (reply.closed) setClosed(true);
  });

  return (
    <Card className="space-y-3 p-5 text-sm">
      <h3 className="font-semibold">{t('title')}</h3>
      {turns.length > 0 && (
        <ul className="space-y-2" aria-live="polite">
          {turns.map((turn, i) => (
            <li key={i} className={turn.mine ? 'font-medium' : 'whitespace-pre-line'}>
              {turn.text}
              {turn.card && (
                <div className="mt-2">
                  <Button type="button" variant="outline" disabled={off} onClick={() => turn.card && onCard(turn.card)}>
                    {turn.card.type === 'move' ? t('openMove', { name: turn.card.name }) : t('openConfirm')}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {off ? <p>{shut ? t('closed') : t('off')}</p> : (
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); send(words); }}>
          <div className="flex flex-wrap gap-2">
            {chips.map((chip) => <Button key={chip} type="button" variant="outline" disabled={pending} onClick={() => send(chip)}>{chip}</Button>)}
          </div>
          <input className={inputCls} value={words} maxLength={1000} aria-label={t('ask')} placeholder={t('ask')} onChange={(e) => setWords(e.target.value)} />
          <div className="flex justify-end">
            <Button type="submit" disabled={pending || !words.trim()}>{t('send')}</Button>
          </div>
        </form>
      )}
    </Card>
  );
}
