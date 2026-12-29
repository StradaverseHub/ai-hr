'use client';
import type { ReactNode } from 'react';
import { usePartSteps } from '../workspace/journey-panel';
import { WorkspaceRail } from '../workspace/workspace-rail';
import { JourneyChatPanel, useJourneyChat, type JourneyChat } from './journey-chat';
import type { JourneyFrameData, JourneyPart } from './journey-part';
import { JourneyQueuePanel } from './journey-queue';
import { FRAME_TEXT } from './journey-text';

/** The one shell every part of the journey sits in: the left list, then the agent and the part's card. */
export function JourneyFrame({ frame, part, popUp, children }: {
  frame: JourneyFrameData; part: JourneyPart;
  popUp?: (chat: JourneyChat) => ReactNode; children: (chat: JourneyChat) => ReactNode;
}) {
  const chat = useJourneyChat(part.opening, part.earlier, part.ask);
  const onChip = (words: string) => {
    if (!part.onChip?.(words)) void chat.send(words);
  };
  usePartSteps({ short: part.shortTitle, full: part.title }, part.steps, part.onStep);
  const toDo = part.queue?.toDo;

  return (
    <div className="grid gap-3 lg:h-[max(420px,calc(100dvh-16.75rem))] lg:grid-cols-[224px_minmax(0,1fr)]">
      <WorkspaceRail fill label={toDo ? `${FRAME_TEXT.panel} (${toDo})` : FRAME_TEXT.panel}><JourneyQueuePanel title={part.title} queue={part.queue} onGo={part.onRow} switcher={frame.switcher} /></WorkspaceRail>
      <main className="flex h-[calc(100dvh-10rem)] min-h-[420px] min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-card lg:h-auto lg:min-h-0">
        <JourneyChatPanel chat={chat} onChip={onChip} locked={part.locked}>{children(chat)}</JourneyChatPanel>
      </main>
      {popUp?.(chat)}
    </div>
  );
}
