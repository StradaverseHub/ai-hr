'use client';

import { createContext, useContext, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Card, inputCls } from '@/components/ui';
import { SameSpace } from '@/components/ui/same-space';
import { DecisionGateProvider } from '@/app/approvals/decision-gate';

/**
 * 8c6b510b — WHY THE PERSON DECIDES FOR THE APPROVER, asked once above the tables and sent with every decision of the page
 * (app/approvals/decision-gate.tsx). It lives in the page only: never in the address, and gone with the page or the approver.
 * A decision without it is not sent; the field is then shown, focused, with what is missing in the place of its hint.
 */
type Note = { value: string; set: (value: string) => void; missing: boolean; field: RefObject<HTMLInputElement | null> };
const ActingNoteContext = createContext<Note | null>(null);

export function ActingNoteProvider({ children }: { children: ReactNode }) {
  const [value, set] = useState('');
  const [asked, setAsked] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const note = value.trim();
  const gate = useMemo(() => ({
    ready: () => {
      if (note) return true;
      setAsked(true);
      field.current?.focus({ preventScroll: true });
      field.current?.scrollIntoView({ block: 'center' });
      return false;
    },
    fields: { note },
    steady: true,
  }), [note]);
  const shown = useMemo(() => ({ value, set, missing: asked && !note, field }), [value, asked, note]);
  return (
    <ActingNoteContext.Provider value={shown}>
      <DecisionGateProvider value={gate}>{children}</DecisionGateProvider>
    </ActingNoteContext.Provider>
  );
}

export function ActingNoteField({ label, hint, missingText, maxLength }: { label: string; hint: string; missingText: string; maxLength: number }) {
  const note = useContext(ActingNoteContext), id = useId();
  if (!note) throw new Error('The acting note must render inside <ActingNoteProvider>');
  return (
    <Card className="p-5" data-acting-note="">
      <label htmlFor={id} className="block text-sm font-medium">{label}</label>
      <input
        ref={note.field}
        id={id}
        type="text"
        autoComplete="off"
        value={note.value}
        onChange={(event) => note.set(event.target.value)}
        maxLength={maxLength}
        aria-required
        aria-invalid={note.missing || undefined}
        aria-describedby={`${id}-hint`}
        className={`${inputCls} mt-1 w-full`}
      />
      <p id={`${id}-hint`} className="mt-1 text-xs text-muted-foreground">
        <SameSpace show={note.missing ? 'missing' : 'hint'} options={[{ key: 'hint', text: hint }, { key: 'missing', text: <span className="text-destructive">{missingText}</span> }]} />
      </p>
    </Card>
  );
}
