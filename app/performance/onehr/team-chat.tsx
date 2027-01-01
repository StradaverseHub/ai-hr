'use client';
/**
 * The line manager's team chat for Year-End, on the journey frame's own chat. It opens a person on their usual card and
 * shows what locking, approving or closing would record; only Confirm does those. Typed comments are saved at once.
 */
import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ActionButton } from '@/components/ui/action-button';
import type { TeamProposal, TeamReply } from '@/packs/performance/onehr/team-chat-service';
import { askTeamChatAction, confirmTeamActAction } from '../team-chat-actions';
import { JourneyChatPanel, useJourneyChat } from '../journey/journey-chat';

export function TeamChat({ opening, locked, fixed }: {
  opening: { say: string; chips: string[] }; locked: string | null;
  /** On a tab route, the route and the one module it shows. */
  fixed: { path: string; module: string } | null;
}) {
  const t = useTranslations('onehr.teamChat');
  const router = useRouter();
  const open = useRef<string | null>(null);
  const [chips, setChips] = useState<string[]>(opening.chips);
  const [proposal, setProposal] = useState<TeamProposal | null>(null);
  const take = (reply: TeamReply) => {
    setChips(reply.chips);
    setProposal(reply.proposal ?? null);
    if (reply.open) {
      open.current = reply.open.reviewId;
      const { cycleId, module, reviewId } = reply.open;
      // Staying on the same route keeps the conversation on screen.
      router.push(fixed?.module === module ? `${fixed.path}?${new URLSearchParams({ cycle: cycleId, review: reviewId })}`
        : `/performance/workspace?${new URLSearchParams({ cycle: cycleId, view: 'team', module, review: reviewId })}`, { scroll: false });
    }
  };
  const chat = useJourneyChat({ say: opening.say, chips: [] }, [], async (words) => {
    setProposal(null);
    const reply = await askTeamChatAction(words, open.current, crypto.randomUUID());
    if ('error' in reply) return reply;
    take(reply);
    return { say: reply.say };
  });
  const confirm = async (p: TeamProposal) => {
    const reply = await confirmTeamActAction({ reviewId: p.reviewId, act: p.act, kpiId: p.kpiId, heldOn: p.heldOn, text: p.text, stamp: p.stamp, requestId: crypto.randomUUID() });
    if ('error' in reply) { chat.tell({ say: reply.error, chips: [] }); return; }
    chat.tell({ say: reply.say, chips: [] });
    setChips(reply.chips);
    setProposal(null);
    router.refresh();
  };
  return <details className="rounded-lg border border-border bg-card">
    <summary className="flex min-h-11 cursor-pointer items-center px-4 text-sm font-semibold">{t('title')}</summary>
    <div className="flex h-[28rem] flex-col border-t border-border">
      <JourneyChatPanel chat={chat} onChip={(chip) => void chat.send(chip)} locked={locked}>
        {proposal && <section aria-label={`${proposal.label}: ${proposal.name}`} className="space-y-2 rounded-lg border border-border p-4 text-sm">
          <h3 className="font-semibold">{proposal.label}: {proposal.name}</h3>
          <ul className="space-y-1 text-muted-foreground">{proposal.lines.map((line, i) => <li key={i} className="whitespace-pre-wrap">{line}</li>)}</ul>
          <div className="flex justify-end gap-2">
            <button type="button" className="min-h-11 rounded-md border border-border px-4" onClick={() => setProposal(null)}>{t('cancel')}</button>
            <ActionButton type="button" className="min-h-11 rounded-md bg-primary px-4 font-medium text-primary-foreground" onClick={() => confirm(proposal)}>{t('confirm', { label: proposal.label })}</ActionButton>
          </div>
        </section>}
        {chips.length > 0 && <div className="mt-2 flex flex-wrap gap-2">
          {chips.map((c) => <button key={c} type="button" disabled={chat.waiting || !!locked} onClick={() => void chat.send(c)} className="rounded-full border border-border bg-card px-3.5 py-1.5 text-sm hover:border-primary hover:bg-muted">{c}</button>)}
        </div>}
      </JourneyChatPanel>
    </div>
  </details>;
}
