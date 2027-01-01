/**
 * Board 80f9d462: WHAT MOVED BETWEEN TWO TELLINGS of the Annual Leave story (test/helpers/annual-leave-comparison.ts), named by person
 * and field. The first telling has every last day recorded before that item, the second has them recorded now. Nothing here reads the
 * application: it compares two written answers.
 */
/** `who`: the employee the value belongs to; null: a total of a run. `field`: its name in the answer, without the person. */
export type Moved = { who: string | null; field: string; was: unknown; is: unknown };

type Row = Record<string, unknown>;
const isRow = (value: unknown): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value);

/** What names a line that belongs to nobody, such as one credit of a balance or one run's event: its words and dates, not its days. */
const lineOf = (value: unknown): string | null => {
  if (!isRow(value)) return null;
  const words = (row: Row) => Object.entries(row).filter(([, one]) => typeof one === 'string');
  return JSON.stringify([words(value), isRow(value.payload) ? words(value.payload) : []]);
};

/** Every value of the two answers that is not the same. `people`: the names the story gives its employees. */
export function movedBetween(was: string, is: string, people: readonly string[]): Moved[] {
  const moved: Moved[] = [];
  const nameOf = (value: unknown): string | null => {
    // A ledger row is a sentence that starts with the name.
    if (typeof value === 'string') return people.find((name) => value.startsWith(`${name}: `)) ?? null;
    if (!isRow(value)) return null;
    const id = value.employmentId ?? (isRow(value.payload) ? value.payload.employmentId : undefined);
    return typeof id === 'string' && people.includes(id) ? id : null;
  };
  const compare = (a: unknown, b: unknown, field: string, who: string | null): void => {
    if (JSON.stringify(a) === JSON.stringify(b)) return;
    if (isRow(a) && isRow(b)) {
      const own = nameOf(a) ?? who;
      for (const key of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
        if (people.includes(key)) compare(a[key], b[key], field, key);
        else compare(a[key], b[key], field ? `${field}.${key}` : key, own);
      }
      return;
    }
    if (Array.isArray(a) && Array.isArray(b)) {
      for (const name of [null, ...people]) {
        const [x, y] = [a, b].map((list) => list.filter((one) => nameOf(one) === name));
        // The lines that say the same thing in both, or as many lines: compared one by one. Otherwise a line came or went.
        const said = x.map(lineOf);
        const same = y.map(lineOf);
        const byWords = said.every((one, i) => one !== null && said.indexOf(one) === i && same.filter((other) => other === one).length === 1);
        if (x.length === y.length && byWords) x.forEach((one, i) => compare(one, y[same.indexOf(said[i]!)], field, name ?? who));
        else if (x.length === y.length && (name === null || x.length === 1)) x.forEach((one, i) => compare(one, y[i], field, name ?? who));
        else {
          const left = y.map((one) => JSON.stringify(one));
          for (const one of x) {
            const at = left.indexOf(JSON.stringify(one));
            if (at >= 0) left.splice(at, 1);
            else moved.push({ who: name ?? who, field, was: one, is: undefined });
          }
          for (const one of left) moved.push({ who: name ?? who, field, was: undefined, is: JSON.parse(one) as unknown });
        }
      }
      return;
    }
    moved.push({ who, field, was: a, is: b });
  };
  compare(JSON.parse(was), JSON.parse(is), '', null);
  return moved;
}

/** What HR reads of one employee in one answer: the balance as [entitlement, given this year, brought forward, forfeited, available], the
 *  days of a run, or the days a recalculation or a credit run added. Undefined: the answer has no such figure. */
export function figureOf(answer: string, who: string): number | number[] | undefined {
  const all = JSON.parse(answer) as Row;
  const own = all[who];
  if (isRow(own)) {
    if ('totalDelta' in own) return own.totalDelta as number;
    if ('totalAvailable' in own) return [(own.entitlement as Row).displayEntitlementDays, own.currentYearEntitlement, own.broughtForward, own.forfeited, own.totalAvailable] as number[];
  }
  for (const list of [all.employees, all.pairs]) {
    const line = Array.isArray(list) ? (list as Row[]).find((one) => one.employmentId === who) : undefined;
    if (line) return line.days as number;
  }
  return undefined;
}
