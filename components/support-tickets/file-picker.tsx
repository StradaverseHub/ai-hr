'use client';

import { useEffect, useRef, useState } from 'react';
import { Paperclip, X } from 'lucide-react';
import { btnGhost } from '@/components/ui';
import { SUPPORT_TICKET_ACCEPT } from '@/lib/support-tickets/files';
import { SUPPORT_TICKET_MAX_FILES_PER_MESSAGE, formatSupportTicketFileSize } from '@/lib/support-tickets/model';

export type StagedFile = { id: string; fileName: string; contentType: string; sizeBytes: number };

export type SupportTicketFilePickerLabels = {
  add: string;
  remove: string;
  uploading: string;
  hint: string;
  limit: string;
  /** Upload refusals by code (fileType, fileTooLarge, fileEmpty, fileName, tooManyStaged, failed). */
  errors: Record<string, string>;
};

/**
 * Board 773bab8f — the attachment picker of the ticket, reply and note forms. Each chosen file goes to the upload route
 * (app/support/uploads/route.ts) on its own, so five 10 MB files never ride one request; the server decides the type by
 * content. The form posts only the staged ids (`uploadIds`). Images show a local preview (the file never leaves the
 * browser for that); a file can be removed before sending. Strings arrive translated.
 */
export function SupportTicketFilePicker({ initial = [], labels, name = 'uploadIds' }: {
  initial?: StagedFile[];
  labels: SupportTicketFilePickerLabels;
  name?: string;
}) {
  const [files, setFiles] = useState<StagedFile[]>(initial);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => () => { for (const url of Object.values(previews)) URL.revokeObjectURL(url); }, [previews]);

  async function add(list: FileList | null) {
    if (!list || list.length === 0) return;
    setError(null);
    const room = Math.max(0, SUPPORT_TICKET_MAX_FILES_PER_MESSAGE - files.length);
    const chosen = Array.from(list).slice(0, room);
    if (list.length > chosen.length) setError(labels.limit);
    setBusy(true);
    try {
      for (const file of chosen) {
        const body = new FormData();
        body.set('file', file);
        const response = await fetch('/support/uploads', { method: 'POST', body, credentials: 'same-origin' });
        const json = (await response.json().catch(() => ({}))) as Partial<StagedFile> & { error?: string };
        if (!response.ok || typeof json.id !== 'string') {
          setError(`${file.name}: ${labels.errors[json.error ?? 'failed'] ?? labels.errors.failed}`);
          continue;
        }
        const staged: StagedFile = { id: json.id, fileName: String(json.fileName), contentType: String(json.contentType), sizeBytes: Number(json.sizeBytes) };
        setFiles((prev) => [...prev, staged]);
        if (staged.contentType.startsWith('image/')) setPreviews((prev) => ({ ...prev, [staged.id]: URL.createObjectURL(file) }));
      }
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  async function remove(id: string) {
    await fetch(`/support/uploads?id=${encodeURIComponent(id)}`, { method: 'DELETE', credentials: 'same-origin' }).catch(() => undefined);
    setFiles((prev) => prev.filter((f) => f.id !== id));
  }

  return (
    <div className="space-y-2" data-support-ticket-files>
      {files.map((f) => <input key={f.id} type="hidden" name={name} value={f.id} />)}
      {files.length > 0 && (
        <ul className="space-y-1.5">
          {files.map((f) => (
            <li key={f.id} className="flex items-center gap-2 rounded-md border border-border px-2 py-1.5 text-sm">
              {previews[f.id]
                // eslint-disable-next-line @next/next/no-img-element
                ? <img src={previews[f.id]} alt="" className="h-8 w-8 rounded object-cover" />
                : <Paperclip className="h-4 w-4 text-muted-foreground" aria-hidden />}
              <span className="min-w-0 flex-1 truncate">{f.fileName}</span>
              <span className="text-xs tabular-nums text-muted-foreground">{formatSupportTicketFileSize(f.sizeBytes)}</span>
              <button type="button" className="rounded p-1 text-muted-foreground hover:bg-accent" aria-label={`${labels.remove} ${f.fileName}`} onClick={() => void remove(f.id)}>
                <X className="h-4 w-4" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <label className={`${btnGhost} cursor-pointer ${busy || files.length >= SUPPORT_TICKET_MAX_FILES_PER_MESSAGE ? 'pointer-events-none opacity-50' : ''}`}>
          <Paperclip className="h-4 w-4" aria-hidden />
          {busy ? labels.uploading : labels.add}
          <input ref={input} type="file" multiple accept={SUPPORT_TICKET_ACCEPT} className="sr-only" disabled={busy || files.length >= SUPPORT_TICKET_MAX_FILES_PER_MESSAGE}
            onChange={(e) => void add(e.currentTarget.files)} data-support-ticket-file-input />
        </label>
        <span className="text-xs text-muted-foreground">{labels.hint}</span>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
