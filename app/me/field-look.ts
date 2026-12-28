/** Board 07c1e459 — how one field of My Profile is drawn, for the editor (profile-editor.tsx) and for the server-drawn Payroll
 * cards (read-field.tsx) alike. The page's root says `data-profile-mode` view or edit; a value follows it without any state:
 *   · viewing: plain text, no box;
 *   · editing: a field the person may not change is light grey with softer text. One they may change is the shared input.
 * All three are as tall as the shared input — 2.75rem where app/globals.css makes controls that tall for a finger — so a row
 * keeps its height when Edit is pressed. HR's Personnel screens use none of this. */
export const FIELD_GRID='grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3';
export const FIELD_LABEL='text-xs font-medium text-muted-foreground';
export const FIELD_VALUE='flex min-h-9 items-center py-2 text-sm [overflow-wrap:anywhere] [@media(max-width:640px)]:min-h-11 pointer-coarse:min-h-11 group-data-[profile-mode=edit]/profile:cursor-default group-data-[profile-mode=edit]/profile:rounded-md group-data-[profile-mode=edit]/profile:bg-muted group-data-[profile-mode=edit]/profile:px-3 group-data-[profile-mode=edit]/profile:text-muted-foreground';
/** Nothing recorded, or not available: softer than a value in both modes. */
export const FIELD_BLANK='text-muted-foreground';
