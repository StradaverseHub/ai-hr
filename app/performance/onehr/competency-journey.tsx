'use client';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import type { CompetencyCardData, PendingAnswers } from '@/packs/performance/onehr/competency-card-model';
import {
  TEAM_NOT_NOW, afterSubmitLine, competencyQueue, competencySteps, openingLine, REMARK_ROW, savedLine, signOffCheck, SUBMIT_ROW, switchLine,
  type CompetencyJourney, type SignOffCheck, type SignOffGap,
} from '@/packs/performance/onehr/competency-journey-model';
import { cardMark } from '@/packs/performance/onehr/journey-reminder-model';
import { SAVED_ANSWERS, SAVED_REMARK } from '@/packs/performance/onehr/competency-card-text';
import type { ChatLine, JourneyChat } from '../journey/journey-chat';
import { JourneyFrame } from '../journey/journey-frame';
import type { JourneyPart } from '../journey/journey-part';
import { JourneySignOff } from '../journey/journey-popup';
import type { AgentLine } from '@/packs/performance/onehr/competency-journey-model';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import { CompetencyCard, type LeftBehind } from './competency-card';
import { CompetencySummary } from './competency-summary';
import { askCompetencyAgentAction, readCompetencySelfAction, saveCompetencyAnswersAction, saveCompetencyRemarkAction, submitCompetencySelfAction } from './competency-self-actions';

export type CompetencyJourneyProps = {
  reviewId: string; journey: CompetencyJourney;
  /** Where each part still to do is, by the name the agent calls it. */
  partLinks: Readonly<Record<string, string>>;
  /** The saved conversation, null while the part has none (the review conversation is switched off). */
  talk: { revision: number | null; earlier: readonly ChatLine[] } | null; switcher: ReactNode; foot?: ReactNode;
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
export function CompetencyJourneyView({ reviewId, journey: given, partLinks, talk, switcher, foot, welcome }: CompetencyJourneyProps & {
  /** The first-time welcome, when the person lands here before anything else. */
  welcome?: { lines: readonly AgentLine[]; links: Readonly<Record<string, string>> };
}) {
  const router = useRouter();
  const [card, setCard] = useState(given.card);
  const [page, setPage] = useState<string>();
  const [goTo, setGoTo] = useState<{ page: string; seq: number }>();
  const [picks, setPicks] = useState<PendingAnswers>({});
  const [signOffAsk, setSignOffAsk] = useState(0);
  const [startOn, setStartOn] = useState<string>();
  const [popUp, setPopUp] = useState<PopUp | null>(null);
  // Counts the times the card was replaced whole: after a submit it is a different, locked card.
  const [round, setRound] = useState(0);
  const revision = useRef(talk?.revision ?? null);
  // The last word waits for the redrawn page: what is still open is read from there, not from when the page loaded.
  const closing = useRef<JourneyChat | null>(null);
  useEffect(() => {
    const chat = closing.current;
    if (!chat) return;
    closing.current = null;
    chat.close(afterSubmitLine(given));
  }, [given]);
  const ask = async (words: string) => {
    const reply = await askCompetencyAgentAction(reviewId, revision.current, words);
    if (!reply.ok) return { error: reply.error };
    revision.current = reply.revision;
    // "confirm & submit" typed: as Save & submit, it saves what is ticked and opens the check; only its Confirm submits.
    if (reply.openSignOff) { setSignOffAsk((n) => n + 1); return { say: reply.say }; }
    // The words may have set answers: the card starts again from what is saved.
    if (JSON.stringify(reply.card) !== JSON.stringify(card)) { setCard(reply.card); setStartOn(undefined); setRound((n) => n + 1); }
    return { say: reply.say };
  };
  const onPage = useCallback((key: string) => setPage(key), []);
  const move = (to: string) => setGoTo((was) => ({ page: to, seq: (was?.seq ?? 0) + 1 }));

  const openSignOff = async () => {
    const now = await readCompetencySelfAction(reviewId).catch(() => null);
    const fresh = now?.ok ? now.journey : null;
    if (fresh) setCard(fresh.card);
    setPopUp({ card: fresh?.card ?? null, check: fresh && signOffCheck({ ...fresh, partsLeft: given.partsLeft }) });
  };
  const confirm = async (chat: JourneyChat): Promise<string | null> => {
    const sent = await submitCompetencySelfAction(reviewId);
    if (!sent.ok) return sent.error;
    const now = await readCompetencySelfAction(reviewId).catch(() => null);
    const locked = now?.ok && now.journey ? now.journey.card : { ...card, editable: false, addedOnly: false, status: 'submitted' as const };
    setCard(locked); setStartOn(page); setRound((n) => n + 1); setPopUp(null);
    closing.current = chat;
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
  const onCard = withPicks(card, picks);
  const ready = !given.window && signOffCheck({ ...given, card: onCard }).ready;
  // The ring counts what is on the card now; a tick still waits for the save (journey_chat.js, nqLive).
  const rated = { count: onCard.total >= 10 ? onCard.answered : `${onCard.answered}/${onCard.total}`, frac: onCard.total ? onCard.answered / onCard.total : 0,
    tip: `${onCard.answered} of ${onCard.total} competencies rated` };
  const part: JourneyPart = {
    key: 'competency', title: PART.full, shortTitle: PART.short,
    queue: competencyQueue(onCard, page), onRow: (id) => move(id === SUBMIT_ROW ? REMARK_ROW : id),
    steps: competencySteps(card).map((s) => (s.key === 'rate' ? { ...s, ...rated } : s)),
    onStep: (key) => move(key === 'rate' ? competencyQueue(card)?.on.id ?? '' : REMARK_ROW),
    opening: talk?.earlier.length ? switchLine(given) : welcome?.lines ?? openingLine(given), earlier: talk?.earlier ?? [], ask: talk && ask,
    links: welcome ? { ...welcome.links, ...partLinks } : partLinks,
    onChip: (words, chat) => {
      if (words !== TEAM_NOT_NOW || !given.teamLater) return false;
      chat.tell({ say: given.teamLater, chips: [] }, words);
      return true;
    },
    leave: !ready ? null : { id: `competency-${reviewId}`, mark: cardMark([onCard.groups.map((g) => g.items.map((i) => [i.assignmentId, picks[i.assignmentId] ?? i.answer])), onCard.overallRemark]),
      kind: 'submit', part: PART.full, closesOn: given.closesOn, onSubmit: () => setSignOffAsk((n) => n + 1) },
    locked: given.window?.note ?? (talk ? null : OFF),
  };

  return (
    <JourneyFrame
      frame={{ switcher, foot }} part={part}
      popUp={(chat) => popUp && <JourneySignOff check={popUp.check} summary={popUp.card && <CompetencySummary card={popUp.card} />} onClose={() => setPopUp(null)} onGo={goGap} onConfirm={() => confirm(chat)} />}
    >
      {(chat) => (
      <CompetencyCard
        key={round} data={card} startOn={startOn} goTo={goTo} signOffAsk={signOffAsk} onPage={onPage} onPicks={setPicks}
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
      )}
    </JourneyFrame>
  );
}
