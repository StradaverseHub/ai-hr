'use client';
import { useCallback, useRef, useState } from 'react';
import type { KpiKept, KpiSelf } from '@/packs/performance/onehr/kpi-self-service';
import { addKpiFileAction, removeKpiFileAction, saveKpiSelfAction } from './kpi-self-actions';

type Typed = { values: Record<string, string>; remark: string };
const typedOf = (data: KpiSelf): Typed => ({
  values: Object.fromEntries(data.card.lines.map((l) => [l.id, l.actual === null ? '' : String(l.actual)])),
  remark: data.card.remark,
});
const same = (a: Typed, b: Typed) => a.remark === b.remark && Object.keys(a.values).every((k) => a.values[k] === b.values[k]);
const figure = (text: string) => (text.trim() ? Number(text.replace(/,/g, '')) : null);
const LOST = 'That did not reach OneHR. Your words are still here. Try again.';

/** What is typed stays typed: a save replaces what the server said, never the boxes. */
export function useKpiDraft(reviewId: string, given: KpiSelf) {
  const [data, setData] = useState(given);
  const [typed, setTyped] = useState(() => typedOf(given));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const now = useRef({ data: given, typed: typedOf(given), saved: typedOf(given), chain: Promise.resolve<unknown>(undefined) });

  const type = useCallback((change: (was: Typed) => Typed) => {
    now.current.typed = change(now.current.typed);
    setTyped(now.current.typed);
  }, []);

  /** One write at a time: each one carries the revision the one before it returned. */
  const write = useCallback((call: () => Promise<KpiKept>): Promise<boolean> => {
    const next = now.current.chain.then(async () => {
      setBusy(true);
      const done = await call().catch((): KpiKept => ({ ok: false, error: LOST }));
      setBusy(false);
      setError(done.ok ? '' : done.error);
      if (done.ok) { now.current.data = done.data; setData(done.data); }
      return done.ok;
    });
    now.current.chain = next;
    return next;
  }, []);

  const save = useCallback((): Promise<boolean> => {
    const { typed: sent, saved, data: at } = now.current;
    if (!at.card.editable || same(sent, saved)) return now.current.chain.then(() => same(now.current.typed, now.current.saved));
    const own = at.card.lines.filter((l) => !l.byPeople);
    const bad = own.find((l) => Number.isNaN(figure(sent.values[l.id])));
    if (bad) { setError(`Enter a number for ${bad.title}.`); return Promise.resolve(false); }
    return write(async () => {
      const { data: latest } = now.current;
      const done = await saveKpiSelfAction(reviewId, { revision: latest.revision, draftRevision: latest.draftRevision },
        { lines: own.map((l) => ({ id: l.id, actual: figure(sent.values[l.id]), note: l.note })), remark: sent.remark });
      if (done.ok) now.current.saved = sent;
      return done;
    });
  }, [reviewId, write]);

  const addFile = useCallback(async (kpiId: string, file: File) => {
    await save();
    const form = new FormData();
    form.set('reviewId', reviewId); form.set('kpiId', kpiId); form.set('file', file);
    await write(() => addKpiFileAction(form));
  }, [reviewId, save, write]);

  const removeFile = useCallback((id: string) => write(() => removeKpiFileAction(reviewId, id)), [reviewId, write]);

  /** After a submit: the server's card is the card. */
  const settle = useCallback((next: KpiSelf) => {
    Object.assign(now.current, { data: next, typed: typedOf(next), saved: typedOf(next) });
    setData(next); setTyped(now.current.typed); setError('');
  }, []);

  return {
    data, typed, error, busy, dirty: !same(typed, now.current.saved), save, addFile, removeFile, settle,
    latest: () => now.current.data,
    setValue: (id: string, text: string) => type((was) => ({ ...was, values: { ...was.values, [id]: text } })),
    setRemark: (remark: string) => type((was) => ({ ...was, remark })),
  };
}
export type KpiDraft = ReturnType<typeof useKpiDraft>;
