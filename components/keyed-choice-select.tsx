'use client';
import { memo } from 'react';
import { ChoiceSelect, type ChoiceSelectProps } from '@/components/ui/choice-select';

/**
 * 9d152a92 — a ChoiceSelect for a list that renders one picker per row. The Personnel import reviews can show
 * one per column (up to 128) or one per field of ten records (up to 1,280 on a page), each with about 120 choices.
 *
 * It re-renders only when ITS OWN props change. The caller passes:
 *  · the list's ONE memoized `options` array (the same array to every row, never one built per row);
 *  · primitive props for the row (value, blank, id, aria-*, disabled);
 *  · a stable `onPick(rowKey, value)` (useCallback over state setters), told which row picked.
 * An inline `onChange` would be a new function on every render of the list and would re-render every row's
 * picker, each scanning its choices, on every keystroke anywhere in that list.
 *
 * Everything else is ChoiceSelect: the 5-choice rule, the native select below it, the posted value above it.
 */
export type KeyedChoiceSelectProps = Omit<ChoiceSelectProps, 'onChange' | 'defaultValue'> & {
  rowKey: string;
  onPick: (rowKey: string, value: string) => void;
};

export const KeyedChoiceSelect = memo(function KeyedChoiceSelect({ rowKey, onPick, ...props }: KeyedChoiceSelectProps) {
  return <ChoiceSelect {...props} onChange={(value) => onPick(rowKey, value)} />;
});
