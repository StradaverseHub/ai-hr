/** OneHR's text size setting: the reader's own choice, kept in their browser. Rendering only. */
export const TEXT_SIZE_COOKIE = 'ui_text_size';
export const TEXT_SIZES = ['s', 'm', 'l', 'xl'] as const;
export type TextSize = (typeof TEXT_SIZES)[number];
export const DEFAULT_TEXT_SIZE: TextSize = 'm';
export const TEXT_SIZE_ATTRIBUTE = 'data-text';

export function isTextSize(value: unknown): value is TextSize {
  return typeof value === 'string' && (TEXT_SIZES as readonly string[]).includes(value);
}

export function resolveTextSize(value: string | null | undefined): TextSize {
  return isTextSize(value) ? value : DEFAULT_TEXT_SIZE;
}
