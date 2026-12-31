/** The largest Budget PDF, checked by the page before it is sent, by the store and by the database (19826). */
export const BUDGET_MAX_BYTES = 5 * 1024 * 1024;

/** The largest one-page figures file, as the source. */
export const LINES_FILE_MAX_BYTES = 21000;
/** The most rows an edit may send; the parser's own limit is lower and has its own words. */
export const LINES_MAX_ROWS = 60;
