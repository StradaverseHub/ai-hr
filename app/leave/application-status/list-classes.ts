/** How the list on Leave > HR > Application History is laid out (./page.tsx). Here, so that a test can measure the same classes in a browser. */
import { cn } from '@/lib/utils';

/** Nine columns, and under Pending the tick boxes before them. On a small laptop the gaps between them are narrower, as in the entitlement table list, and a little narrower
 *  again in Tamil, whose words are the longest: every language then fits at 1280. */
export const listCls = cn(
  '@max-3xl:px-4 @max-3xl:[overflow-wrap:anywhere]',
  '@3xl:@max-5xl:[&_:is(td,th):not(:first-child)]:pl-2! @3xl:@max-5xl:[&_:is(td,th):not(:last-child)]:pr-2!',
  '@3xl:@max-5xl:[&:lang(ta)_:is(td,th):not(:first-child)]:pl-1.5! @3xl:@max-5xl:[&:lang(ta)_:is(td,th):not(:last-child)]:pr-1.5!',
);
/** View Details stays at the end of the list whatever the words before it need, so it is never out of sight. Its cells have the
 *  background of their row, or the words that slide under them would show through. */
const lastCls = '@3xl:sticky @3xl:right-0 @3xl:z-[5]';
export const detailsCls = cn(lastCls, 'min-w-32 @3xl:bg-card @3xl:in-[tr:is(:hover,:focus-within)]:atelier:bg-sidebar @3xl:in-[tr:has(td:first-child_:checked)]:bg-[color-mix(in_srgb,var(--primary)_6%,var(--card))]!');
/** A ticked row, in every look. */
export const tickedCls = 'has-[td:first-child_:checked]:bg-[color-mix(in_srgb,var(--primary)_6%,var(--card))]!';
/** The box stands before the name: in a column of its own, or in the title line of the card on a phone, there above the cell of the
 *  name, which would take the press otherwise. */
export const tickCls = 'w-10 @3xl:pr-0! @max-3xl:z-[1] @max-3xl:col-start-1 @max-3xl:row-start-1 @max-3xl:w-5 @max-3xl:leading-none';
/** The heading of that column. A card has no headings: there the bar has the box that ticks them all. */
export const tickHeadCls = 'w-10 @3xl:pr-0! @max-3xl:hidden';
/** The name beside the box, on a phone, in every look: Monolith takes the space around a cell away. */
export const nameCls = '@max-3xl:pl-8!';
export const detailsHeadCls = cn(lastCls, '@3xl:bg-[color-mix(in_srgb,var(--muted)_50%,var(--card))] @3xl:atelier:bg-sidebar @3xl:monolith:bg-card');
