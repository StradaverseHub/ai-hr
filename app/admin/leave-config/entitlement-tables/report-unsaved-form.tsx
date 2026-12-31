'use client';

/**
 * 10581fd1 — tells the leave type's screen that the form this stands in holds a change nobody has saved, so the ways out of the
 * Entitlement Table step ask first, as they do on the other steps (components/leave-type-unsaved-guard.tsx). The form keeps its
 * fields, its own Save and what it posts. Nothing listens on the page of every leave type's tables, where no such screen is
 * around it.
 *
 * CHANGED is read as on the other steps (types/tab-save.tsx `TabCardForm`): what the form would post differs from what it would
 * have posted before anybody touched it. A refused save may put fields back by itself, so a reset is looked at too.
 */
import { useEffect, useRef, useState } from 'react';
import { useReportLeaveTypeUnsaved } from '@/components/leave-type-unsaved';
import { entriesOf } from '../types/tab-save';

const EDITS = ['input', 'change', 'click', 'keydown', 'focusin', 'reset'] as const;

export function ReportUnsavedForm({ name }: { /** Which form of the step: each is counted on its own. */ name: string }) {
  const here = useRef<HTMLSpanElement>(null);
  const [changed, setChanged] = useState(false);
  useReportLeaveTypeUnsaved(name, changed ? 1 : 0);
  useEffect(() => {
    const form = here.current?.closest('form');
    if (!form) return;
    const posted = () => JSON.stringify(entriesOf(form));
    let before = posted();
    let touched = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const compare = () => {
      timer = undefined;
      const now = posted();
      if (touched) setChanged(now !== before);
      else before = now;
    };
    // After React has applied what the edit changed (a controlled field, a range added by a button).
    const later = () => {
      timer ??= setTimeout(compare, 0);
    };
    const edited = () => {
      touched = true;
      later();
    };
    for (const type of EDITS) form.addEventListener(type, edited);
    const observer = new MutationObserver(later);
    observer.observe(form, { subtree: true, childList: true, attributes: true });
    return () => {
      for (const type of EDITS) form.removeEventListener(type, edited);
      observer.disconnect();
      clearTimeout(timer);
    };
  }, []);
  return <span ref={here} hidden />;
}
