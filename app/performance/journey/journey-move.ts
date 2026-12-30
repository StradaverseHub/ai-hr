/** Marks a link that leaves the part on screen, with the name of the part it opens ('' when it has none). */
export const MOVE_ATTRIBUTE = 'data-journey-move';
export const journeyMove = (to: string | null) => ({ [MOVE_ATTRIBUTE]: to ?? '' });
