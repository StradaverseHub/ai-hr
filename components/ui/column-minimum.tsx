import { cn } from '@/lib/utils';

/**
 * 939767d3 — inside a column heading: how narrow that column may become, WHATEVER ITS ROWS SAY. A table that sizes itself by its
 * rows moves every heading when a filter or a page brings other rows. Give each column a share of the table, let its cells break
 * anywhere (`[overflow-wrap:anywhere]`), and put the longest thing the column can hold here: `words` as they are drawn in a cell
 * (its longest word counts, so every language gets the room it needs), or a width for a date or a name. `max-w-*` is where a very
 * long word goes to a second line instead. Takes no height, is not seen and is not read out.
 */
export function ColumnMinimum({ words = [], className }: { words?: readonly string[]; className?: string }) {
  return <span aria-hidden data-words={words.join(' ')} className={cn('invisible block h-0 overflow-hidden normal-case tracking-normal after:content-[attr(data-words)]', className)} />;
}

/** For such a table: a long Employee ID or name goes to the next line. */
export const employeeInColumnCls =
  '[&_[data-ui-employee-name]]:flex-wrap [&_[data-ui-employee-name]]:gap-y-0 [&_[data-ui-employee-name]>*]:whitespace-normal! [&_[data-ui-employee-name]>:first-child]:shrink!';
