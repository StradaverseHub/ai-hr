'use client';
import { useRef, useState, type ReactNode } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { CircleAlert, CircleCheck } from 'lucide-react';
import type { SignOffCheck, SignOffGap } from '@/packs/performance/onehr/competency-journey-model';
import { POPUP_TEXT } from './journey-text';

const plain = 'rounded-lg border border-border bg-card px-4 py-2 text-sm enabled:hover:bg-muted disabled:opacity-55';
const main = 'rounded-lg bg-primary px-[18px] py-2 text-sm font-semibold text-primary-foreground disabled:opacity-55';

function Gaps({ check, onGo }: { check: SignOffCheck; onGo: (go: SignOffGap['go']) => void }) {
  return (
    <>
      <p className="mb-2 text-sm">{POPUP_TEXT.before}</p>
      <ul className="max-h-[40vh] divide-y divide-border overflow-y-auto rounded-lg border border-border">
        {check.todo.map((t) => (
          <li key={t.text} className="flex items-center justify-between gap-3 px-3 py-2 text-[0.93rem] leading-[1.45]">
            <span className="min-w-0">{t.text}</span>
            <button type="button" onClick={() => onGo(t.go)} aria-label={`${POPUP_TEXT.goTo}: ${t.text}`} className="flex-none rounded-md border border-border px-2.5 py-1 text-xs font-semibold text-primary hover:bg-muted">{POPUP_TEXT.goTo}</button>
          </li>
        ))}
        {!check.todo.length && check.blockers.map((b) => <li key={b} className="px-3 py-2 text-[0.93rem]">{b}</li>)}
      </ul>
    </>
  );
}

/** The sign-off pop-up of every part (signoffDialog, journey_chat.js 10068). `check` null means it could not be read.
 * Confirm is the only thing on the page that submits. */
export function JourneySignOff({ check, summary, onClose, onGo, onConfirm }: {
  check: SignOffCheck | null; summary: ReactNode; onClose: () => void; onGo: (go: SignOffGap['go']) => void;
  /** Null when it went through, else why not. */
  onConfirm: () => Promise<string | null>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The main button has the focus, but a tall pop-up still opens at its top.
  const first = useRef<HTMLButtonElement>(null);
  const ready = !!check?.ready;
  let title: string = POPUP_TEXT.failed;
  if (check?.already) title = POPUP_TEXT.already;
  else if (check) title = ready ? check.title : POPUP_TEXT.notReady;
  const confirm = async () => {
    if (busy) return;
    setBusy(true); setError(null);
    try {
      const why = await onConfirm();
      if (why !== null) setError(why || POPUP_TEXT.refused);
    } catch { setError(POPUP_TEXT.offline); } finally { setBusy(false); }
  };
  const Icon = ready || check?.already ? CircleCheck : CircleAlert;
  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <Dialog.Portal>
        <div data-area-theme="performance">
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40" />
        <Dialog.Content aria-describedby={undefined} onOpenAutoFocus={(e) => { e.preventDefault(); first.current?.focus({ preventScroll: true }); }} className="fixed left-1/2 top-1/2 z-50 max-h-[calc(100vh-40px)] w-[calc(100vw-32px)] max-w-[680px] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-border bg-card p-5 shadow-xl outline-none">
          <div className="mb-3 flex items-center gap-3">
            <Icon aria-hidden className={`size-6 flex-none ${ready || check?.already ? 'text-primary' : 'text-destructive'}`} />
            <Dialog.Title className="text-base font-semibold">{title}</Dialog.Title>
          </div>
          {!check && <p className="text-sm">{POPUP_TEXT.failedWhy}</p>}
          {check?.already && <p className="text-sm">{check.done}</p>}
          {check && !check.already && !ready && <Gaps check={check} onGo={onGo} />}
          {check && ready && (
            <>
              <div className="mb-3.5">{summary}</div>
              <p className="rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2.5 text-sm"><strong className="mb-0.5 block">{POPUP_TEXT.final}</strong>{check.detail}</p>
              {error && <p role="alert" className="mt-2.5 text-[0.9rem] text-destructive">{error}</p>}
            </>
          )}
          <div className="mt-4 flex justify-end gap-2.5">
            {ready && check ? (
              <>
                <button type="button" disabled={busy} onClick={onClose} className={plain}>{POPUP_TEXT.cancel}</button>
                <button type="button" ref={first} disabled={busy} onClick={() => void confirm()} className={main}>{busy ? POPUP_TEXT.submitting : check.confirm}</button>
              </>
            ) : <button type="button" ref={first} onClick={onClose} className={main}>{check && !check.already ? POPUP_TEXT.back : POPUP_TEXT.ok}</button>}
          </div>
        </Dialog.Content>
        </div>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
