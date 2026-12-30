import type { ReactNode } from 'react';
import type { AgentLine, JourneyQueue, QueueRow } from '@/packs/performance/onehr/competency-journey-model';
import type { LeaveReady } from '@/packs/performance/onehr/journey-reminder-model';
import type { AskAgent, ChatLine, JourneyChat } from './journey-chat';

/**
 * What an area hands the journey frame for its part. The frame draws the left list, the chat and the numbered
 * steps from it; the area's own card sits under the chat. Types only: each area builds its part in its own files.
 */
export type { AgentLine, JourneyQueue, QueueRow };

export type JourneyPartKey = 'kpi' | 'feedback' | 'competency' | 'career' | 'calibration';

export type JourneyStep = { key: string; label: string; done: boolean; current: boolean; tip: string;
  /** For the step that counts: what its ring says, and how much of the ring is filled (0 to 1). */
  count?: number | string; frac?: number };

export type JourneyPart = {
  key: JourneyPartKey;
  /** The part's full and short names, as its tab reads. */
  title: string; shortTitle: string;
  queue: JourneyQueue | null; onRow: (id: string) => void;
  steps: JourneyStep[]; onStep: (key: string) => void;
  /** The one message the part opens with, what was said before, and how words are answered (null: switched off). */
  opening: AgentLine | readonly AgentLine[]; earlier: readonly ChatLine[]; ask: AskAgent | null;
  /** True when the chip was the part's to act on; anything else is said to the agent. */
  onChip?: (chip: string, chat: JourneyChat) => boolean;
  /** Chips that open another part, and where each one goes. The frame takes them there. */
  links?: Readonly<Record<string, string>>;
  /** Set while everything is filled in and not submitted: the frame reminds them before they go to another part.
   * `onSubmit` saves the card and opens the part's own check; it never submits. */
  leave?: (LeaveReady & { onSubmit: () => void }) | null;
  /** Why the chat box is closed, or null. */
  locked: string | null;
};

/** What the frame brings to every part. */
export type JourneyFrameData = { switcher: ReactNode; foot?: ReactNode };
