import type { ReactNode } from 'react';
import type { AgentLine, JourneyQueue, QueueRow } from '@/packs/performance/onehr/competency-journey-model';
import type { AskAgent, ChatLine } from './journey-chat';

/**
 * What an area hands the journey frame for its part. The frame draws the left list, the chat and the numbered
 * steps from it; the area's own card sits under the chat. Types only: each area builds its part in its own files.
 */
export type { AgentLine, JourneyQueue, QueueRow };

export type JourneyPartKey = 'kpi' | 'feedback' | 'competency' | 'career' | 'calibration';

export type JourneyStep = { key: string; label: string; done: boolean; current: boolean; tip: string; count?: number };

export type JourneyPart = {
  key: JourneyPartKey;
  /** The part's full and short names, as its tab reads. */
  title: string; shortTitle: string;
  queue: JourneyQueue | null; onRow: (id: string) => void;
  steps: JourneyStep[]; onStep: (key: string) => void;
  /** The one message the part opens with, what was said before, and how words are answered (null: switched off). */
  opening: AgentLine; earlier: readonly ChatLine[]; ask: AskAgent | null;
  /** True when the chip was the part's to act on; anything else is said to the agent. */
  onChip?: (chip: string) => boolean;
  /** Why the chat box is closed, or null. */
  locked: string | null;
};

/** What the frame brings to every part. */
export type JourneyFrameData = { switcher: ReactNode };
