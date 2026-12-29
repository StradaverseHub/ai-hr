/**
 * 10581fd1 — THE FRAME OF A LEAVE TYPE'S SCREEN, one definition for all five steps, so that the four buttons, the steps and the
 * form stand at the same place on each. From the top: the name, the bar with the buttons (tab-save.tsx), the steps
 * (leave-type-steps.tsx), and the part that scrolls.
 *
 * FROM 640 px ON the screen is as tall as the window and only its last part scrolls. A window too low for that (a phone on its
 * side, a large zoom) keeps a workable height and the page scrolls with it. On a phone the whole page scrolls, and the bar
 * stays at the top.
 */

/** Marks the screen: app/globals.css and app/atelier.css give it the room at the sides and below. */
export const LEAVE_TYPE_WORKSPACE_ATTR = 'data-leave-type-workspace';

/** The whole screen. Its side padding is the room a focus ring at the edge of the scrolling part needs. */
export const WORKSPACE_CLS = 'flex flex-col gap-2 sm:h-full sm:min-h-[30rem] sm:px-1';

/** A box between the screen and the part that scrolls: it passes the height on. */
export const WORKSPACE_PASS_CLS = 'flex flex-col gap-2 sm:min-h-0 sm:flex-1';

/** The part that scrolls. The room of its scrollbar is always kept, so a form that grows past the window does not get narrower. */
export const WORKSPACE_BODY_CLS =
  'relative sm:-mx-1 sm:min-h-0 sm:flex-1 sm:overflow-y-auto sm:px-1 sm:pb-4 sm:pt-1 sm:[scrollbar-gutter:stable]';

/** A notice below the part that scrolls (a recalculation that is running): it comes and goes without moving what is above it. */
export const WORKSPACE_FOOT_CLS = 'empty:hidden sm:max-h-[40%] sm:shrink-0 sm:overflow-y-auto sm:pb-2';

/** Around a list on a leave type's screen. Safari counts the words of a choice that is longer than its field as part of the page, which
 *  then slides sideways: they are kept inside, with room for the field's focus ring. */
export const LIST_ROOM_CLS = '-m-1 flex overflow-hidden p-1';
