'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Send, Sparkles } from 'lucide-react';
import type { AgentLine } from '@/packs/performance/onehr/competency-journey-model';
import { FRAME_TEXT } from './journey-text';

export type ChatLine = { id: string; who: 'agent' | 'user'; say: string; chips: readonly string[]; /** Said once the part was sent: it stands under the card, which stays where it was. */ after?: boolean };
/** Sends the person's words and answers with what the agent says back. It only ever answers: no reply submits. */
export type AskAgent = (words: string) => Promise<{ say: string } | { error: string }>;
export type JourneyChat = {
  lines: readonly ChatLine[]; waiting: boolean; error: string | null;
  /** A line the page itself knows the answer to: no model is asked. */
  tell: (line: AgentLine, userSaid?: string) => void;
  /** The part's last word: this line, and all that follows it, comes after the card. */
  close: (line: AgentLine) => void;
  send: (words: string) => Promise<boolean>;
};

/** One conversation for the part on screen: what was said before, the agent's opening, then what follows, in order. */
export function useJourneyChat(opening: AgentLine | readonly AgentLine[], earlier: readonly ChatLine[], ask: AskAgent | null): JourneyChat {
  const [lines, setLines] = useState<readonly ChatLine[]>(() => [...earlier, ...[opening].flat().map((line, i): ChatLine => ({ id: i ? `opening-${i}` : 'opening', who: 'agent', ...line }))]);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const count = useRef(0);
  const closed = useRef(false);
  const add = (who: ChatLine['who'], say: string, chips: readonly string[] = []) => {
    count.current += 1;
    const id = `line-${count.current}`;
    const after = closed.current;
    setLines((now) => [...now, { id, who, say, chips, after }]);
  };
  const tell = (line: AgentLine, userSaid?: string) => {
    if (userSaid) add('user', userSaid);
    add('agent', line.say, line.chips);
  };
  const close = (line: AgentLine) => { closed.current = true; tell(line); };
  const send = async (words: string) => {
    const text = words.trim();
    if (!text || !ask || waiting) return false;
    add('user', text); setError(null); setWaiting(true);
    try {
      const reply = await ask(text);
      if ('error' in reply) { setError(reply.error); return false; }
      add('agent', reply.say);
      return true;
    } catch { setError(FRAME_TEXT.noReply); return false; } finally { setWaiting(false); }
  };
  return { lines, waiting, error, tell, close, send };
}

export function Bubble({ line }: { line: ChatLine }) {
  if (line.who === 'user') {
    return <p className="max-w-[80%] self-end whitespace-pre-wrap rounded-[14px] rounded-br-[4px] bg-primary px-3.5 py-2.5 text-[0.97rem] leading-normal text-primary-foreground"><span className="sr-only">{FRAME_TEXT.you}: </span>{line.say}</p>;
  }
  return (
    <div className="flex max-w-[80%] items-start gap-2 self-start">
      <span aria-hidden className="grid size-[26px] flex-none place-items-center rounded-lg bg-destructive"><Sparkles className="size-[15px] text-white!" fill="currentColor" /></span>
      <div className="min-w-0">
        <p className="whitespace-pre-wrap rounded-[14px] rounded-bl-[4px] bg-muted px-3.5 py-2.5 text-[0.97rem] leading-normal"><span className="sr-only">{FRAME_TEXT.agent}: </span>{line.say}</p>
      </div>
    </div>
  );
}

/** The white chat panel: the conversation, then the part's card after the latest line, then the reply box. */
export function JourneyChatPanel({ chat, onChip, locked, foot, children }: {
  chat: JourneyChat; onChip: (chip: string) => void;
  /** The part is shut: the reply box is off and says why. */
  locked: string | null; children: ReactNode;
  /** Shown last in the conversation, such as the reminder before leaving. */
  foot?: ReactNode;
}) {
  const [words, setWords] = useState('');
  const view = useRef<HTMLDivElement>(null);
  const latest = useRef<HTMLDivElement>(null);
  const last = chat.lines.at(-1);
  // The newest line comes to the top with the card under it; one said after the card shows at the foot. Only the
  // conversation moves, never the page.
  useEffect(() => {
    const box = view.current, line = latest.current;
    if (!box || !line || !last || last.id.startsWith('opening')) return;
    box.scrollTo?.({ top: last.after ? box.scrollHeight : box.scrollTop + line.getBoundingClientRect().top - box.getBoundingClientRect().top - 12, behavior: 'smooth' });
  }, [last]);
  const submit = async () => {
    const text = words;
    setWords('');
    if (!(await chat.send(text))) setWords((now) => now || text);
  };
  const closed = !!last?.after;
  const said = (after: boolean) => chat.lines.filter((l) => !!l.after === after).map((l) => <div key={l.id} ref={l === last ? latest : undefined} className="flex flex-col"><Bubble line={l} /></div>);
  const waiting = chat.waiting && <p role="status" className="ml-[34px] self-start rounded-[14px] bg-muted px-3.5 py-2.5"><span className="sr-only">{FRAME_TEXT.agent}</span><span aria-hidden className="animate-pulse">•••</span></p>;
  return (
    <section className="flex min-h-0 flex-1 flex-col">
      <div ref={view} className="relative min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
        <div role="log" aria-live="polite" className="flex flex-col gap-3 px-4 pb-3 pt-4">
          {said(false)}
          {!closed && waiting}
          <div aria-live="off" className="md:w-4/5">{children}</div>
          {said(true)}
          {closed && waiting}
          {foot}
        </div>
      </div>
      {last && last.chips.length > 0 && (
        <div className="flex flex-wrap gap-2 px-4 pt-2">
          {last.chips.map((c) => <button key={c} type="button" disabled={chat.waiting} onClick={() => onChip(c)} className="rounded-full border border-border bg-card px-3.5 py-1.5 text-sm hover:border-primary hover:bg-muted">{c}</button>)}
        </div>
      )}
      {chat.error && <p role="alert" className="px-4 text-sm text-destructive">{chat.error}</p>}
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="mx-3.5 mb-3.5 mt-2 flex items-end gap-2 rounded-xl border border-border bg-card py-1.5 pl-2 pr-1.5 shadow-md">
        <textarea rows={1} value={words} disabled={!!locked} aria-label={FRAME_TEXT.reply} placeholder={locked ?? FRAME_TEXT.reply} maxLength={2500}
          onChange={(e) => setWords(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(); } }}
          className="max-h-40 min-h-9 flex-1 resize-none appearance-none border-0 bg-transparent px-1.5 py-1.5 text-[0.95rem] shadow-none outline-none! [field-sizing:content]" />
        <button type="submit" disabled={!!locked || chat.waiting || !words.trim()} aria-label={FRAME_TEXT.send} title={FRAME_TEXT.send} className="grid size-9 flex-none place-items-center rounded-lg bg-destructive text-white disabled:opacity-45"><Send aria-hidden className="size-4" /></button>
      </form>
    </section>
  );
}
