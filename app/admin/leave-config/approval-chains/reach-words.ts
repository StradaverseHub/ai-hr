type Translate = (key: string, values?: Record<string, string | number>) => string;

/**
 * 86f2a191 — what an active workflow says when the workflows above it already cover everyone it could cover: which leave types still
 * use it, or that nobody reaches it. Null when nothing above covers it. `above` are the names of those workflows, `types` the leave
 * types that chose it, in words. A plain module: the list is a client component and the View page is not.
 */
export function reachNote(t: Translate, above: readonly string[], types: string | null): string | null {
  if (above.length === 0) return null;
  const values = { names: above.join(', '), count: above.length };
  return types ? t('reachedByTypes', { ...values, types }) : t('notReached', values);
}
