'use client';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

/** What one question got back. While it is being asked again the last answer stays, so nothing on the page moves meanwhile. */
export type Answer<T> = { asking: boolean } & ({ failed: false; value: T } | { failed: true; value?: undefined });

/**
 * 3f49a779 · asks the server each wanted question once, one at a time, and keeps every answer under its own key.
 *
 * Kept by key, a late answer can only ever show under the date it was asked for. One at a time, because Next runs a page's
 * server actions one after another anyway: a question no longer wanted when its turn comes is never sent.
 *
 * `ask` must keep its identity between renders.
 */
export function useAnswers<T>(wanted: readonly string[], ask: (key: string) => Promise<T>) {
  const [answers, setAnswers] = useState<Readonly<Record<string, Answer<T>>>>({});
  const queue = useRef({ wanted, ask, asked: new Set<string>(), running: false });

  const run = useCallback(async () => {
    const q = queue.current;
    if (q.running) return;
    q.running = true;
    for (let key = nextKey(q); key !== undefined; key = nextKey(q)) {
      q.asked.add(key);
      const question = key;
      const answer: Answer<T> = await q.ask(question).then(
        (value) => ({ asking: false, failed: false, value }),
        () => ({ asking: false, failed: true }),
      );
      setAnswers((all) => ({ ...all, [question]: answer }));
    }
    q.running = false;
  }, []);

  const wantedText = JSON.stringify(wanted);
  useEffect(() => {
    const q = queue.current;
    q.wanted = JSON.parse(wantedText) as string[];
    q.ask = ask;
    void run();
    return () => {
      q.wanted = [];
    };
  }, [wantedText, ask, run]);

  const askAgain = useCallback(
    (keys: readonly string[]) => {
      for (const key of keys) queue.current.asked.delete(key);
      setAnswers((all) => ({ ...all, ...Object.fromEntries(keys.filter((key) => all[key]).map((key) => [key, { ...all[key], asking: true }])) }));
      void run();
    },
    [run],
  );

  return { answers, askAgain };
}

const nextKey = (q: { wanted: readonly string[]; asked: ReadonlySet<string> }) => q.wanted.find((key) => !q.asked.has(key));

/**
 * A "Try again" goes away once the read answers. If the focus was on it, it moves to the control beside it instead of falling
 * back to the top of the page. Spread the result on the button. (React does not report a blur for a button it takes away.)
 */
export function useRetryFocus(shown: boolean, next: RefObject<HTMLElement | null>) {
  const held = useRef(false);
  useEffect(() => {
    if (shown) return;
    if (held.current) next.current?.focus();
    held.current = false;
  }, [shown, next]);
  return {
    onFocus: () => {
      held.current = true;
    },
    onBlur: () => {
      held.current = false;
    },
  };
}
