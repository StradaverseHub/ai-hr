/**
 * 1e25a432 — THE TWO WIDE TABLES OF LEAVE MANAGEMENT (Leave Entitlement and Adjustment History) BESIDE THE EMPLOYEE LIST.
 *
 * With the list open a laptop leaves them 40 to 51rem, and their nine and ten columns would slide sideways in their own box. There
 * each row is a block instead: every figure under its own column name (`data-label`), four beside each other, two where even that
 * is tight. The room the table has decides (`@container`): a 1280 wide screen has 57rem and more without the list, in every theme,
 * so hiding the list brings the table back. Below `lg` nothing changes: there they scroll in their own box, as before.
 *
 * The same markup in both forms. `display` takes the meaning of a table away in some browsers, so the parts name their roles.
 * `!` where the Atelier theme gives every table cell its own padding and height (app/atelier.css).
 */
export const fold = {
  box: 'lg:@max-[56rem]:overflow-visible',
  table: 'lg:@max-[56rem]:block',
  head: 'lg:@max-[56rem]:sr-only',
  body: 'lg:@max-[56rem]:block',
  row: 'lg:@max-[56rem]:grid lg:@max-[56rem]:grid-cols-4 lg:@max-[56rem]:gap-x-4 lg:@max-[56rem]:gap-y-3 lg:@max-[56rem]:px-4 lg:@max-[56rem]:py-3 lg:@max-[32rem]:grid-cols-2',
  /** A row that is one cell: a group's heading, an open line's details. */
  whole: 'lg:@max-[56rem]:block',
  /** The name of the row, on its own line above the figures. */
  name: 'lg:@max-[56rem]:static lg:@max-[56rem]:col-span-full lg:@max-[56rem]:block lg:@max-[56rem]:bg-transparent lg:@max-[56rem]:p-0!',
  cell:
    'lg:@max-[56rem]:block lg:@max-[56rem]:h-auto! lg:@max-[56rem]:min-w-0 lg:@max-[56rem]:bg-transparent lg:@max-[56rem]:p-0! lg:@max-[56rem]:text-left lg:@max-[56rem]:[overflow-wrap:anywhere] ' +
    'lg:@max-[56rem]:before:mb-0.5 lg:@max-[56rem]:before:block lg:@max-[56rem]:before:font-sans lg:@max-[56rem]:before:text-xs lg:@max-[56rem]:before:font-medium lg:@max-[56rem]:before:whitespace-normal lg:@max-[56rem]:before:text-muted-foreground lg:@max-[56rem]:before:content-[attr(data-label)]',
  /** A cell with more to say. */
  wide: 'lg:@max-[56rem]:col-span-2',
  /** The button of the row: no name above it, level with the figures beside it. */
  action: 'lg:@max-[56rem]:block lg:@max-[56rem]:h-auto! lg:@max-[56rem]:self-end lg:@max-[56rem]:p-0!',
} as const;
