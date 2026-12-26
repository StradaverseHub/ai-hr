'use client';

/**
 * ef42c78b: one question at a time to a server action that answers with a value. The question is a string (JSON), so the same
 * question is never asked twice and `ask` can live outside the component. An answer to an older question is dropped, and what
 * was read last stays available while the next is on its way.
 */
import { useEffect, useState } from 'react';
import type { CoverageAnswer } from './coverage-actions';

export function useAnswer<T>(
  /** Null: nothing to ask. */
  question: string | null,
  /** Outside the component, or in useCallback. */
  ask: (question: string) => Promise<CoverageAnswer<T>>,
) {
  const [tries, setTries] = useState(0);
  const [last, setLast] = useState<{ key: string; error: string | null } | null>(null);
  const [read, setRead] = useState<{ question: string; value: T } | null>(null);
  const key = question === null ? null : `${tries} ${question}`;
  useEffect(() => {
    if (question === null || key === null) return;
    let dropped = false;
    void ask(question)
      .catch(() => ({ ok: false as const, error: '' }))
      .then((answer) => {
        if (dropped) return;
        setLast({ key, error: answer.ok ? null : answer.error });
        if (answer.ok) setRead({ question, value: answer.value });
      });
    return () => {
      dropped = true;
    };
  }, [ask, key, question]);
  const answered = key !== null && last?.key === key;
  return {
    /** The last value read, whichever question it answers. */
    latest: read ? read.value : undefined,
    /** The answer to THIS question; undefined until it is here. */
    value: question !== null && read?.question === question ? read.value : undefined,
    busy: key !== null && !answered,
    /** Why this question was not answered; '' when no reason can be shown. Null otherwise. */
    error: answered ? last.error : null,
    retry: () => setTries((n) => n + 1),
  };
}
