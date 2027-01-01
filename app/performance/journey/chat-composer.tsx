'use client';
import { useEffect, useRef, type ReactNode } from 'react';
import { Send } from 'lucide-react';
import { FRAME_TEXT } from './journey-text';

type Props = {
  value: string; onChange: (value: string) => void; onSend: () => void;
  /** The name a screen reader reads; the placeholder is OneHR's. */
  label: string; sendLabel: string; id?: string; placeholder?: string;
  disabled?: boolean; sendDisabled?: boolean;
  /** Controls inside the box: `before` left of the words, `after` just before send. */
  before?: ReactNode; after?: ReactNode; className?: string;
};

/** OneHR's reply box: one line that grows, the send button inside on the right, Enter sends. */
export function ChatComposer({ value, onChange, onSend, label, sendLabel, id, placeholder = FRAME_TEXT.reply, disabled, sendDisabled, before, after, className = '' }: Props) {
  const box = useRef<HTMLTextAreaElement>(null);
  // A browser without field-sizing still grows with the words, and shrinks once they are sent.
  useEffect(() => {
    const field = box.current;
    if (!field) return;
    field.style.height = '';
    if (value && field.scrollHeight) field.style.height = `${Math.min(field.scrollHeight, 160)}px`;
  }, [value]);
  return (
    <form data-composer onSubmit={(e) => { e.preventDefault(); onSend(); }} className={`relative mx-3.5 mb-3.5 mt-2 flex shrink-0 max-lg:ml-12 max-sm:mb-1.5 max-sm:mr-2 items-end gap-2 rounded-xl border border-border bg-card py-1.5 pl-2 pr-1.5 shadow-md ${className}`}>
      {before}
      <textarea ref={box} id={id} rows={1} value={value} disabled={disabled} aria-label={label} placeholder={placeholder} maxLength={2500}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (!sendDisabled) onSend(); } }}
        className="max-h-40 min-h-9 min-w-0 flex-1 resize-none appearance-none border-0 bg-transparent px-1.5 py-1.5 text-[0.95rem] shadow-none outline-none! [field-sizing:content]" />
      {after}
      <button type="submit" disabled={sendDisabled} aria-label={sendLabel} title={sendLabel} className="grid size-9 flex-none place-items-center rounded-lg bg-destructive text-white disabled:opacity-45"><Send aria-hidden className="size-4" /></button>
    </form>
  );
}
