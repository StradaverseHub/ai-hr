import { listLine, listQueue, type ListItem } from '@/packs/performance/onehr/journey-list-model';
import { JourneyQueuePanel } from './journey-queue';
import { countLine, FRAME_TEXT, LIST_TEXT, listProgress } from './journey-text';

/** The left list of a part other than one's own card: the same panel, filled from the rows the page already read. */
export function JourneyList<T extends ListItem>({ title, items, current, href, relationships }: {
  title: string; items: T[]; current?: string; href: (item: T) => string; relationships: Record<string, string>;
}) {
  const first = items[0];
  const turnKey = first?.view !== 'mine' ? LIST_TEXT.keys.team.turn : first.stage === 'feedback' ? LIST_TEXT.keys.feedback.turn : undefined;
  const line = (item: T) => {
    const l = listLine(item);
    return 'total' in l ? countLine(l.kind, l.answered, l.total) : l.kind === 'relationship' ? relationships[l.value] ?? LIST_TEXT.matrixReport : LIST_TEXT.line[l.kind];
  };
  const queue = listQueue(items, current, { title, line, turnKey, progress: listProgress, summary: { open: FRAME_TEXT.summaryOpen, done: FRAME_TEXT.summaryDone } });
  return <JourneyQueuePanel title={title} queue={queue} hrefs={Object.fromEntries(items.map((i) => [i.key, href(i)]))} />;
}
