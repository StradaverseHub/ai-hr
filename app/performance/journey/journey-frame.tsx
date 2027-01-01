'use client';
import type { ReactNode } from 'react';
import { usePartSteps } from '../workspace/journey-panel';
import { WorkspaceRail } from '../workspace/workspace-rail';
import { JourneyChatPanel, useJourneyChat, type JourneyChat } from './journey-chat';
import type { JourneyFrameData, JourneyPart } from './journey-part';
import { JourneyQueuePanel } from './journey-queue';
import { JourneyReminder, useLeaveReminder } from './journey-reminder';
import { FRAME_TEXT } from './journey-text';

/** The one shell every part of the journey sits in: the left list, then the agent and the part's card. */
export function JourneyFrame({ frame, part, popUp, children }: {
  frame: JourneyFrameData; part: JourneyPart;
  popUp?: (chat: JourneyChat) => ReactNode; children: (chat: JourneyChat) => ReactNode;
}) {
  const chat = useJourneyChat(part.opening, part.earlier, part.ask);
  const reminder = useLeaveReminder(part.leave ?? null);
  const onChip = (words: string) => {
    const to = part.links?.[words];
    if (to) { reminder.move(to, words); return; }
    if (!part.onChip?.(words, chat)) void chat.send(words);
  };
  usePartSteps({ short: part.shortTitle, full: part.title }, part.steps, part.onStep);
  const toDo = part.queue?.toDo;

  return (
    <div className="grid gap-3 lg:h-[max(420px,calc(100dvh-16.75rem))] lg:grid-cols-[224px_minmax(0,1fr)]">
      <WorkspaceRail fill beside label={FRAME_TEXT.panel} count={toDo} foot={frame.foot}><JourneyQueuePanel title={part.title} queue={part.queue} onGo={part.onRow} switcher={frame.switcher} /></WorkspaceRail>
      <main className="flex h-[calc(100dvh-10rem)] min-h-[420px] max-sm:h-[max(420px,calc(100dvh-23.5rem))] min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-card lg:h-auto lg:min-h-0">
        <JourneyChatPanel chat={chat} onChip={onChip} locked={part.locked} foot={reminder.up && part.leave && <JourneyReminder ready={part.leave} to={reminder.up.to} onLater={reminder.later} onSubmit={part.leave.onSubmit} />}>{children(chat)}</JourneyChatPanel>
      </main>
      {popUp?.(chat)}
    </div>
  );
}
