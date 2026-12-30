/** The KPI part's queue, steps, pop-up and words: what the frame needs, worked out from the server's card. */
import type { JourneyQueue, JourneyStep, QueueRow, SignOffCheck, SignOffGap } from './competency-journey-model';
import type { KpiSelf } from './kpi-self-service';

export const KPI_REMARK = 'remark', KPI_SUBMIT = 'confirm';

function state({ card }: KpiSelf) {
  const own = card.lines.filter((l) => !l.byPeople);
  const unkeyed = own.filter((l) => l.actual === null), unfiled = own.filter((l) => l.needsFile);
  return { own, unkeyed, unfiled, written: card.added || !!card.remark.trim(), submitted: !card.editable && !unkeyed.length };
}

export function kpiQueue(data: KpiSelf, onRow?: string): JourneyQueue | null {
  const { own, unkeyed, written, submitted } = state(data);
  if (!data.card.lines.length) return null;
  const rows: QueueRow[] = [
    ...own.map((l): QueueRow => {
      const why = l.actual === null ? 'To key in' : l.needsFile ? 'Evidence required' : 'Keyed in';
      return { id: l.id, name: l.title, line: why, state: why === 'Keyed in' ? 'done' : 'turn' };
    }),
    { id: KPI_REMARK, name: 'Overall remark', line: written ? 'Written' : 'Required', state: written ? 'done' : 'turn' },
    { id: KPI_SUBMIT, name: 'Save & submit', line: submitted ? 'Submitted' : 'Final step', state: submitted ? 'done' : 'turn' },
  ];
  const at = Math.max(0, rows.findIndex((r) => r.id === onRow));
  const open = (r: QueueRow) => r.state === 'turn';
  const pending = [...rows.slice(at + 1), ...rows.slice(0, at)].filter(open);
  return {
    progress: `${own.length - unkeyed.length} of ${own.length} keyed in`,
    on: rows[at], prev: rows[at - 1] ?? null, next: rows[at + 1] ?? null,
    up: pending.slice(0, 3), more: pending.slice(3), done: rows.filter((r) => !open(r)),
    segs: rows.map((r) => ({ state: r.state, here: r.id === rows[at].id, name: r.name })),
    toDo: rows.filter(open).length,
  };
}

export function kpiSteps(data: KpiSelf): JourneyStep[] {
  const { unkeyed, unfiled, written, submitted } = state(data);
  const done = [!unkeyed.length && !unfiled.length, written, submitted];
  const current = done.indexOf(false);
  return ([['rate', 'Results', 'Key in your results'], ['remark', 'Remark', 'Write your overall remark'], ['submit', 'Submit', 'Save & submit']] as const)
    .map(([key, label, tip], i) => ({ key, label, tip, done: done[i], current: i === current }));
}

export function kpiSignOff(data: KpiSelf): SignOffCheck {
  const { unkeyed, unfiled, written } = state(data);
  const blockers: string[] = [], todo: SignOffGap[] = [];
  // The shared pop-up knows two places to go; a KPI line travels as an item.
  const line = (id: string, text: string): SignOffGap => ({ text, go: { kind: 'tc_item', id } });
  if (data.card.editable) {
    if (unkeyed.length) blockers.push(`Still to key: ${unkeyed.map((l) => l.title).join(', ')}.`);
    if (unfiled.length) blockers.push(`Attach a supporting file to every Above Expectation or Outstanding KPI before submitting: ${unfiled.map((l) => l.title).join(', ')}.`);
    todo.push(...unkeyed.map((l) => line(l.id, `Key in ${l.title}.`)), ...unfiled.map((l) => line(l.id, `Attach a file to ${l.title}.`)));
    if (!written) {
      blockers.push('Write your overall remark.');
      todo.push({ text: 'Write your overall remark.', go: { kind: 'remark' } });
    }
  }
  return {
    ready: data.card.editable && !blockers.length, already: !data.card.editable, blockers, todo,
    title: data.card.added ? 'Submit the added KPI?' : 'Submit your KPI results?', detail: 'After you submit, you cannot change them.',
    confirm: 'Confirm & submit', done: 'Your KPI results are submitted.',
  };
}

export const kpiOpening = (data: KpiSelf) => ({
  say: data.window?.note ?? (data.card.added
    ? `Group People added a KPI after you submitted: ${data.card.lines.filter((l) => !l.locked).map((l) => l.title).join(', ')}. Key in its result and submit it. Everything else stays as you submitted it.`
    : data.card.editable
    ? `${data.firstName ? `${data.firstName}, k` : 'K'}ey in your results below. Your typing is saved as you go.`
    : 'Your KPI results are submitted.'),
  chips: [],
});
