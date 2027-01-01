'use client';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ActionButton } from '@/components/ui/action-button';
import { Button } from '@/components/ui/button';
import { inputCls } from '@/components/ui';
import { ThinkingIndicator } from '@/components/assistant/thinking-indicator';
import type { PerformanceGuideReply } from '@/packs/performance/onehr/guide-service';

export type GuideTurn = { question: string; reply?: PerformanceGuideReply; error?: string };
export type GuideOpening = { lead: string; suggestions: string[] };
const SOURCE = { 'Your dashboard': 'dashboard', 'Your record': 'record', 'Performance guide': 'performanceGuide' } as const;
const BUBBLE = 'rounded-xl bg-muted px-3 py-2 text-sm';

/** What Ask OneHR's panel shows: the agent's opening line, the questions to try, then each question, its answer and the cards. */
export function GuidePanelView({ opening, openError, turns, pending, question, input, bottom, onQuestion, onAsk, onClose }: {
  opening?: GuideOpening; openError?: string; turns: GuideTurn[]; pending: boolean; question: string;
  input?: React.Ref<HTMLTextAreaElement>; bottom?: React.Ref<HTMLDivElement>;
  onQuestion: (value: string) => void; onAsk: (value: string) => void; onClose: () => void;
}) {
  const t = useTranslations('onehr.ask'), words = useTranslations('onehr.yearendAsk'), agent = useTranslations('performanceDashboard.agent');
  const last = turns[turns.length - 1];
  const tries = !turns.length ? opening?.suggestions : last?.reply?.quickReplies;
  return <div className="flex h-full flex-col">
    <header className="flex items-center justify-between gap-3 border-b border-border px-5 py-3">
      <div className="min-w-0"><h2 className="font-semibold">{t('title')}</h2><p className="text-xs text-muted-foreground">{agent('sub')}</p></div>
      <button type="button" onClick={onClose} className="min-h-11 px-3 text-sm hover:bg-muted">{t('close')}</button>
    </header>
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
      {opening ? <p className={BUBBLE}>{opening.lead}</p> : openError ? <p role="alert" className="text-sm text-destructive">{openError}</p> : <ThinkingIndicator label={t('thinking')} />}
      <div role="log" aria-live="polite" aria-label={t('conversation')} className="space-y-4">
        {turns.map((turn, i) => <section key={i} className="space-y-3">
          <p className="ml-8 rounded-xl border border-border px-3 py-2 text-sm">{turn.question}</p>
          {turn.error ? <p role="alert" className="text-sm text-destructive">{turn.error}</p> : turn.reply ? <Answer reply={turn.reply} /> : <ThinkingIndicator label={t('thinking')} />}
        </section>)}
        <div ref={bottom} />
      </div>
      {!!tries?.length && <div className="space-y-2">
        <p className="text-xs text-muted-foreground">{words('try')}</p>
        <div className="flex flex-wrap gap-2">{tries.map((q) => <button key={q} type="button" disabled={pending} onClick={() => onAsk(q)} className="min-h-11 rounded-full border border-border px-3 py-2 text-left text-sm hover:bg-muted">{q}</button>)}</div>
      </div>}
    </div>
    <form onSubmit={(event) => { event.preventDefault(); onAsk(question); }} className="space-y-2 border-t border-border p-4">
      <label htmlFor="performance-guide-question" className="sr-only">{t('question')}</label>
      <textarea ref={input} id="performance-guide-question" value={question} onChange={(event) => onQuestion(event.target.value)} maxLength={600} rows={2} placeholder={words('placeholder')} className={`${inputCls} resize-none`} disabled={pending} />
      <p className="text-xs text-muted-foreground">{agent('foot')} {t('privacy')}</p>
      <div className="flex justify-end"><ActionButton aria-busy={pending} disabled={pending || !question.trim()} className="min-h-11 rounded-md bg-primary px-4 text-sm text-primary-foreground disabled:opacity-50">{t('send')}</ActionButton></div>
    </form>
  </div>;
}

/** One message, then its cards. A card's button is bottom right. */
function Answer({ reply }: { reply: PerformanceGuideReply }) {
  const t = useTranslations('onehr.ask'), words = useTranslations('onehr.yearendAsk');
  return <>
    <p className={`${BUBBLE} whitespace-pre-wrap leading-relaxed`}>{reply.text}</p>
    {reply.cards ? reply.cards.map((card, i) => card.href ? <div key={i} className="rounded-md border border-border p-3 text-sm">
      <p className="font-medium">{card.title ?? card.label}</p>
      {card.sub && <p>{card.sub}</p>}
      <p className="text-xs text-muted-foreground">{card.source}</p>
      <div className="mt-2 flex justify-end"><Button asChild><Link href={card.href}>{card.label}</Link></Button></div>
    </div> : null) : reply.facts.map((fact) => <Link key={fact.id} href={fact.href} className="block rounded-md border border-border px-3 py-3 text-sm hover:bg-muted">
      <span className="font-medium text-primary">{fact.label} →</span>
      <span className="mt-1 block text-xs text-muted-foreground">{words(`source.${SOURCE[fact.source]}`)}</span>
      {reply.mode === 'search' && <span className="mt-2 block text-sm">{fact.text}</span>}
    </Link>)}
    {reply.mode === 'search' && !reply.facts.length && <p className="text-sm text-muted-foreground">{t('noMatches')}</p>}
  </>;
}
