/**
 * 1e25a432 — THE TWO WIDE TABLES OF LEAVE MANAGEMENT (Leave Entitlement and Adjustment History) BESIDE THE EMPLOYEE LIST.
 *
 * With the list open a laptop leaves them 40 to 51rem, and their nine and ten columns would slide sideways in their own box. There
 * each row is a block instead: every figure under its own column name (`data-label`), four beside each other, two where even that
 * is tight. The room the table has decides (`@container`), and 57.5rem is what Leave Entitlement needs as a table, so hiding the
 * list brings the table back. Below `lg` nothing changes: there they scroll in their own box, as before.
 *
 * The same markup in both forms. `display` takes the meaning of a table away in some browsers, so the parts name their roles.
 * `!` where the Atelier theme gives every table cell its own padding and height (app/atelier.css).
 */
export const fold = {
  box: 'lg:@max-[57.5rem]:overflow-visible',
  table: 'lg:@max-[57.5rem]:block',
  head: 'lg:@max-[57.5rem]:sr-only',
  body: 'lg:@max-[57.5rem]:block',
  row: 'lg:@max-[57.5rem]:grid lg:@max-[57.5rem]:grid-cols-4 lg:@max-[57.5rem]:gap-x-4 lg:@max-[57.5rem]:gap-y-3 lg:@max-[57.5rem]:px-4 lg:@max-[57.5rem]:py-3 lg:@max-[32rem]:grid-cols-2',
  /** A row that is one cell: a group's heading, an open line's details. */
  whole: 'lg:@max-[57.5rem]:block',
  /** The name of the row, on its own line above the figures. */
  name: 'lg:@max-[57.5rem]:static lg:@max-[57.5rem]:col-span-full lg:@max-[57.5rem]:block lg:@max-[57.5rem]:bg-transparent lg:@max-[57.5rem]:p-0!',
  cell:
    'lg:@max-[57.5rem]:block lg:@max-[57.5rem]:h-auto! lg:@max-[57.5rem]:min-w-0 lg:@max-[57.5rem]:bg-transparent lg:@max-[57.5rem]:p-0! lg:@max-[57.5rem]:text-left lg:@max-[57.5rem]:[overflow-wrap:anywhere] ' +
    'lg:@max-[57.5rem]:before:mb-0.5 lg:@max-[57.5rem]:before:block lg:@max-[57.5rem]:before:font-sans lg:@max-[57.5rem]:before:text-xs lg:@max-[57.5rem]:before:font-medium lg:@max-[57.5rem]:before:whitespace-normal lg:@max-[57.5rem]:before:text-muted-foreground lg:@max-[57.5rem]:before:content-[attr(data-label)]',
  /** A cell with more to say. */
  wide: 'lg:@max-[57.5rem]:col-span-2',
  /** The button of the row: no name above it, level with the figures beside it. */
  action: 'lg:@max-[57.5rem]:block lg:@max-[57.5rem]:h-auto! lg:@max-[57.5rem]:self-end lg:@max-[57.5rem]:p-0!',
} as const;
