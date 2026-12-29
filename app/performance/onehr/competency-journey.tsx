'use client';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import type { CompetencyCardData, PendingAnswers } from '@/packs/performance/onehr/competency-card-model';
import {
  afterSubmitLine, competencyQueue, competencySteps, openingLine, REMARK_ROW, savedLine, signOffCheck, SUBMIT_ROW, switchLine,
  type CompetencyJourney, type SignOffCheck, type SignOffGap,
} from '@/packs/performance/onehr/competency-journey-model';
import { SAVED_ANSWERS, SAVED_REMARK } from '@/packs/performance/onehr/competency-card-text';
import { JourneyChatPanel, useJourneyChat, type ChatLine } from '../journey/journey-chat';
import { JourneyQueuePanel } from '../journey/journey-queue';
import { JourneySignOff } from '../journey/journey-popup';
import { usePartSteps } from '../workspace/journey-panel';
import { WorkspaceRail } from '../workspace/workspace-rail';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import { FRAME_TEXT } from '../journey/journey-text';
import { CompetencyCard, type LeftBehind } from './competency-card';
import { CompetencySummary } from './competency-summary';
import { askCompetencyAgentAction, readCompetencySelfAction, saveCompetencyAnswersAction, saveCompetencyRemarkAction, submitCompetencySelfAction } from './competency-self-actions';

export type CompetencyJourneyProps = {
  reviewId: string; journey: CompetencyJourney;
  /** Where each part still to do is, by the name the agent calls it. */
  partLinks: Readonly<Record<string, string>>;
  /** The saved conversation, null while the part has none (the review conversation is switched off). */
  talk: { revision: number | null; earlier: readonly ChatLine[] } | null; switcher: ReactNode;
};
const PART = { short: 'Competency', full: 'Competency Assessment' }, OFF = 'The assistant is switched off for this cycle.';
type PopUp = { check: SignOffCheck | null; card: CompetencyCardData | null };

/** The card as it reads on screen: the answers picked but not saved yet count as answered in the left panel. */
function withPicks(card: CompetencyCardData, picks: PendingAnswers): CompetencyCardData {
  const fresh = card.groups.flatMap((g) => g.items).filter((i) => i.answer === null && picks[i.assignmentId]).length;
  if (!fresh) return card;
  return { ...card, answered: card.answered + fresh, groups: card.groups.map((g) => ({ ...g, items: g.items.map((i) => ({ ...i, answer: picks[i.assignmentId] ?? i.answer })) })) };
}

/** They left with work not saved: one request that outlives the page (the leave route). It never submits. */
function sendLeft(reviewId: string, left: LeftBehind) {
  void fetch(`/performance/onehr/competency/${reviewId}/leave`, { method: 'POST', keepalive: true, body: JSON.stringify(left) }).catch(() => {});
}

/** The employee's competency part: the left panel, the agent, the card and the confirm pop-up, all from one card. */
export function CompetencyJourneyView({ reviewId, journey: given, partLinks, talk, switcher }: CompetencyJourneyProps) {
  const router = useRouter();
  const [card, setCard] = useState(given.card);
  const [page, setPage] = useState<string>();
  const [goTo, setGoTo] = useState<{ page: string; seq: number }>();
  const [picks, setPicks] = useState<PendingAnswers>({});
  const [startOn, setStartOn] = useState<string>();
  const [popUp, setPopUp] = useState<PopUp | null>(null);
  // Counts the times the card was replaced whole: after a submit it is a different, locked card.
  const [round, setRound] = useState(0);
  const revision = useRef(talk?.revision ?? null);
  const ask = async (words: string) => {
    const reply = await askCompetencyAgentAction(reviewId, revision.current, words);
    if (!reply.ok) return { error: reply.error };
    revision.current = reply.revision;
    // The words may have set answers: the card starts again from what is saved.
    if (JSON.stringify(reply.card) !== JSON.stringify(card)) { setCard(reply.card); setStartOn(undefined); setRound((n) => n + 1); }
    return { say: reply.say };
  };
  const chat = useJourneyChat(talk?.earlier.length ? switchLine(given) : openingLine(given), talk?.earlier ?? [], talk && ask);
  const onPage = useCallback((key: string) => setPage(key), []);
  const move = (to: string) => setGoTo((was) => ({ page: to, seq: (was?.seq ?? 0) + 1 }));

  const openSignOff = async () => {
    const now = await readCompetencySelfAction(reviewId).catch(() => null);
    const fresh = now?.ok ? now.journey : null;
    if (fresh) setCard(fresh.card);
    setPopUp({ card: fresh?.card ?? null, check: fresh && signOffCheck({ ...fresh, partsLeft: given.partsLeft }) });
  };
  const confirm = async (): Promise<string | null> => {
    const sent = await submitCompetencySelfAction(reviewId);
    if (!sent.ok) return sent.error;
    const now = await readCompetencySelfAction(reviewId).catch(() => null);
    const locked = now?.ok && now.journey ? now.journey.card : { ...card, editable: false, addedOnly: false, status: 'submitted' as const };
    setCard(locked); setStartOn(page); setRound((n) => n + 1); setPopUp(null);
    chat.close(afterSubmitLine(given));
    redrawPageKeepingFrame(router);
    return null;
  };
  const goGap = (go: SignOffGap['go']) => {
    setPopUp(null);
    if (go.kind === 'remark') { move(REMARK_ROW); return; }
    const group = card.groups.find((g) => g.items.some((i) => i.assignmentId === go.id));
    const item = group?.items.find((i) => i.assignmentId === go.id);
    if (group && item) move(`${group.category}::${item.title}`);
  };
  const onChip = (chip: string) => {
    if (partLinks[chip]) router.push(partLinks[chip]);
    else void chat.send(chip);
  };
  usePartSteps(PART, competencySteps(card).map((s) => (s.key === 'rate' ? { ...s, count: card.answered } : s)), (key) => move(key === 'rate' ? competencyQueue(card)?.on.id ?? '' : REMARK_ROW));
  const queue = competencyQueue(withPicks(card, picks), page);
  const onRow = (id: string) => move(id === SUBMIT_ROW ? REMARK_ROW : id);

  return (
    <div className="grid gap-3 lg:h-[max(420px,calc(100dvh-16.75rem))] lg:grid-cols-[224px_minmax(0,1fr)]">
      <WorkspaceRail fill label={queue?.toDo ? `${FRAME_TEXT.panel} (${queue.toDo})` : FRAME_TEXT.panel}><JourneyQueuePanel title={PART.full} queue={queue} onGo={onRow} switcher={switcher} /></WorkspaceRail>
      <main className="flex h-[calc(100dvh-10rem)] min-h-[420px] min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-card lg:h-auto lg:min-h-0">
        <JourneyChatPanel chat={chat} onChip={onChip} locked={given.window?.note ?? (talk ? null : OFF)}>
          <CompetencyCard
            key={round} data={card} startOn={startOn} goTo={goTo} onPage={onPage} onPicks={setPicks}
            saveAnswers={async (answers) => {
              const done = await saveCompetencyAnswersAction(reviewId, answers);
              if (done.ok) setCard(done.data);
              return done;
            }}
            saveRemark={async (text) => {
              const done = await saveCompetencyRemarkAction(reviewId, text);
              if (done.ok) setCard((now) => ({ ...now, overallRemark: text }));
              return done;
            }}
            onSaved={(saved, answers) => chat.tell(savedLine(saved), answers ? SAVED_ANSWERS : SAVED_REMARK)}
            onSignOff={() => void openSignOff()} onLeave={(left) => sendLeft(reviewId, left)}
          />
        </JourneyChatPanel>
      </main>
      {popUp && <JourneySignOff check={popUp.check} summary={popUp.card && <CompetencySummary card={popUp.card} />} onClose={() => setPopUp(null)} onGo={goGap} onConfirm={confirm} />}
    </div>
  );
}
