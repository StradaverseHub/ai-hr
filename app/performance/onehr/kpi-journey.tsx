'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import { kpiOpening, kpiQueue, kpiSignOff, kpiSteps, KPI_REMARK, KPI_SUBMIT } from '@/packs/performance/onehr/kpi-journey-model';
import type { KpiSelf } from '@/packs/performance/onehr/kpi-self-service';
import type { AgentLine, SignOffCheck, SignOffGap } from '@/packs/performance/onehr/competency-journey-model';
import { cardMark } from '@/packs/performance/onehr/journey-reminder-model';
import type { ChatLine, JourneyChat } from '../journey/journey-chat';
import { JourneyFrame } from '../journey/journey-frame';
import type { JourneyPart } from '../journey/journey-part';
import { JourneySignOff } from '../journey/journey-popup';
import { KpiCardTable } from './kpi-card';
import { useKpiDraft } from './kpi-draft';
import { submitKpiSelfAction } from './kpi-self-actions';

export type KpiJourneyProps = {
  reviewId: string; self: KpiSelf; earlier: ChatLine[]; switcher: ReactNode; foot?: ReactNode;
  welcome?: { lines: readonly AgentLine[]; links: Readonly<Record<string, string>> };
};

const AFTER = 'Your KPI results are submitted.';

export function KpiJourneyView({ reviewId, self, earlier, switcher, foot, welcome }: KpiJourneyProps) {
  const router = useRouter();
  const draft = useKpiDraft(reviewId, self);
  const [popUp, setPopUp] = useState<SignOffCheck | null>(null);
  const [onRow, setOnRow] = useState<string>();
  const closing = useRef<JourneyChat | null>(null);
  useEffect(() => {
    closing.current?.close({ say: AFTER, chips: [] });
    closing.current = null;
  }, [self]);
  const data = draft.data;
  const goTo = (id: string) => {
    setOnRow(id);
    const target = id === KPI_REMARK ? document.getElementById('kpi-remark')
      : document.querySelector<HTMLElement>(`[data-line="${CSS.escape(id)}"] input`);
    target?.scrollIntoView?.({ block: 'center' });
    target?.focus();
  };
  const ask = () => { void draft.save().then((ok) => { if (ok) setPopUp(kpiSignOff(draft.latest())); }); };
  const row = (id: string) => (id === KPI_SUBMIT ? ask() : goTo(id));
  const goGap = (go: SignOffGap['go']) => { setPopUp(null); goTo(go.kind === 'tc_item' ? go.id : KPI_REMARK); };
  const confirm = async (chat: JourneyChat): Promise<string | null> => {
    const latest = draft.latest();
    const done = await submitKpiSelfAction(reviewId, { revision: latest.revision, draftRevision: latest.draftRevision });
    if (!done.ok) return done.error;
    setPopUp(null);
    draft.settle(done.data);
    closing.current = chat;
    redrawPageKeepingFrame(router);
    return null;
  };
  const queue = kpiQueue(data, onRow);
  const part: JourneyPart = {
    key: 'kpi', title: 'KPI results', shortTitle: 'KPI', queue, onRow: row,
    steps: kpiSteps(data), onStep: (key) => row(key === 'submit' ? KPI_SUBMIT : key === 'remark' ? KPI_REMARK
      : queue?.up.find((r) => r.id !== KPI_REMARK)?.id ?? data.card.lines[0]?.id ?? KPI_REMARK),
    opening: welcome?.lines ?? kpiOpening(data), earlier, ask: null, links: welcome?.links,
    leave: kpiSignOff(data).ready ? {
      id: `kpi-${reviewId}`, mark: cardMark([data.card.lines.map((l) => [l.id, l.actual]), data.card.remark]),
      kind: 'submit', part: 'KPI results', closesOn: data.closesOn, onSubmit: ask,
    } : null,
    locked: data.window?.note ?? null,
  };
  return (
    <JourneyFrame
      frame={{ switcher, foot }} part={part}
      popUp={(chat) => popUp && <JourneySignOff check={popUp} summary={null} onClose={() => setPopUp(null)} onGo={goGap} onConfirm={() => confirm(chat)} />}
    >
      {() => <KpiCardTable draft={draft} />}
    </JourneyFrame>
  );
}
