'use client';

import {useEffect, useState} from 'react';
import {bulkJobActive, type BulkJobProgress, type BulkJobWorkerStatus} from '@/lib/bulk-job';

const POLL_MS = 2000, RETRY_MS = 5000;
export type CloseJobReply = {job: BulkJobProgress; worker: BulkJobWorkerStatus; range: {from: string; to: string} | null};
/** null: the last question was answered. `retrying`: no answer, it is asked again. `gone`: it is not there for this person any more. */
export type CloseJobSeen<T> = {reply: T | null; lost: null | 'retrying' | 'gone'};

/** Board 77cc26d7, step 2 — follows one check or closing until it has ended. An answer for another job is thrown away. */
export function useCloseJob<T extends CloseJobReply>(path: 'checks' | 'closes', id: string | null): CloseJobSeen<T> {
  const [seen, setSeen] = useState<(CloseJobSeen<T> & {id: string}) | null>(null);
  useEffect(() => {
    if (!id) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const request = new AbortController(), {signal} = request;
    const ask = async () => {
      let again = POLL_MS;
      try {
        const response = await fetch(`/attendance/payroll-results/${path}/${id}`, {cache: 'no-store', signal});
        if (response.status === 404) {if (!signal.aborted) setSeen({id, reply: null, lost: 'gone'}); return;}
        if (!response.ok) throw new Error(String(response.status));
        const reply = await response.json() as T;
        if (signal.aborted) return;
        setSeen({id, reply, lost: null});
        if (!bulkJobActive(reply.job.state)) return;
      } catch {
        if (signal.aborted) return;
        again = RETRY_MS;
        setSeen((was) => ({id, reply: was?.id === id ? was.reply : null, lost: 'retrying'}));
      }
      timer = setTimeout(ask, again);
    };
    void ask();
    return () => {request.abort(); clearTimeout(timer);};
  }, [path, id]);
  return seen && seen.id === id ? seen : {reply: null, lost: null};
}
