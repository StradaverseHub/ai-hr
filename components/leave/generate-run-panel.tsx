'use client';

/**
 * THE VIEW RESULTS PANEL AND THE ADDRESS THAT OPENS IT (board fed8129b, revision 2): one panel for the two pages that show a run,
 * the History Log and Generate Entitlement, where the card of a run that has just ended opens it over the steps.
 *
 * THE ADDRESS IS THE ONLY SWITCH. Opening writes the run into it without reading the page again, so a link opens the panel, Back
 * closes it, and what is under it stays as it was. The history entry remembers that it was made here, so closing is a step back; a
 * panel a link opened has nothing to go back to and only loses its run.
 */
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import type { ReadFailed } from '@/components/leave/generate-result';
import { GenerateRunResults, type ReadAdded, type ReadPeople, type ReadRun } from '@/components/leave/generate-run-results';
import { GENERATION_RUN_PARAM } from '@/lib/leave-generation-results';
import type { LeaveGenerationRunRecord } from '@/packs/leave/service';

const OPENED_HERE = 'generationRunOpened';

/** The run whose results are open, as the address says. */
export const useOpenGenerationRun = (): string | null => useSearchParams().get(GENERATION_RUN_PARAM) || null;

const addressWith = (id: string | null) => {
  const query = new URLSearchParams(window.location.search);
  if (id) query.set(GENERATION_RUN_PARAM, id);
  else query.delete(GENERATION_RUN_PARAM);
  const text = query.toString();
  return text ? `${window.location.pathname}?${text}` : window.location.pathname;
};

export function openGenerationRun(id: string): void {
  window.history.pushState({ [OPENED_HERE]: true }, '', addressWith(id));
}

export function GenerateRunPanel({
  rows,
  readRun,
  readAdded,
  readPeople,
  readFailed,
}: {
  /** The runs the page shows: what their lines hold is drawn at once. */
  rows: readonly LeaveGenerationRunRecord[];
  readRun: ReadRun;
  readAdded: ReadAdded;
  readPeople: ReadPeople;
  readFailed: ReadFailed;
}) {
  const openId = useOpenGenerationRun();
  const open = openId !== null;
  /** What the panel holds, kept while it slides out. `n` makes every opening a fresh one. */
  const [held, setHeld] = useState({ id: openId, open, n: 0 });
  if (open !== held.open || (open && openId !== held.id)) setHeld({ id: openId ?? held.id, open, n: held.n + (open ? 1 : 0) });
  // Going back is only finished when the address says so. A second Escape until then would leave the page.
  const leaving = useRef(false);
  useEffect(() => {
    if (!open) leaving.current = false;
  }, [open]);
  const close = () => {
    if (!open || leaving.current) return;
    leaving.current = true;
    if ((window.history.state as Record<string, unknown> | null)?.[OPENED_HERE]) window.history.back();
    else window.history.replaceState(null, '', addressWith(null));
  };
  if (!held.id) return null;
  return (
    <GenerateRunResults
      key={`${held.id}-${held.n}`}
      id={held.id}
      row={rows.find((r) => r.id === held.id)}
      open={open}
      onClose={close}
      read={readRun}
      readAdded={readAdded}
      readPeople={readPeople}
      readFailed={readFailed}
    />
  );
}
