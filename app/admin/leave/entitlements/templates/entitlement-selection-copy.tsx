'use client';

/**
 * 4a310717 — "COPY FROM ANOTHER TABLE", so the same group is not picked twice. The list is read when HR opens it, and never
 * before: every table with a selection, of every leave type, and never the name of an employee. Choosing one fills the
 * choice on screen; nothing is stored until Save.
 */
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { selectionBtn } from '@/components/employee-selection-drawer';
import { inputCls } from '@/components/ui';
import type { SelectionSource } from '@/packs/leave/service';
import { listEntitlementSelectionSourcesAction } from './selection-actions';

/** `leaveTypeId`: the leave type of a table that is being created, which no stored table can tell. */
export function CopySelection({ templateLineageId, leaveTypeId, onCopy }: { templateLineageId: string; leaveTypeId?: string; onCopy: (source: SelectionSource) => void }) {
  const t = useTranslations('admin.entitlementSelection');
  const [open, setOpen] = useState(false);
  const [sources, setSources] = useState<SelectionSource[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  const read = async () => {
    setError(null);
    try {
      const res = await listEntitlementSelectionSourcesAction({ templateLineageId, leaveTypeId });
      if (res.ok) setSources(res.value);
      else setError(res.error);
    } catch {
      setError(t('panel.readFailed'));
    }
  };
  const toggle = () => {
    setOpen(!open);
    setSearch('');
    if (!open) void read();
  };

  useEffect(() => {
    if (!open) return;
    const outside = (e: globalThis.MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    // The drawer hears Escape in the document's capture phase; this list is in front of it, so it hears it first.
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener('mousedown', outside);
    window.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('mousedown', outside);
      window.removeEventListener('keydown', escape, true);
    };
  }, [open]);

  const choose = (source: SelectionSource) => {
    if (source.outsideScope) {
      setError(t('errorOutOfScope'));
      return;
    }
    setOpen(false);
    trigger.current?.focus();
    onCopy(source);
  };
  const wanted = search.trim().toLowerCase();
  const listed = (sources ?? []).filter((s) => `${s.leaveType}: ${s.name}`.toLowerCase().includes(wanted));

  return (
    <div ref={root}>
      <button ref={trigger} type="button" className={selectionBtn} aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={toggle} data-testid="entitlement-selection-copy">
        {t('panel.copy')}
      </button>
      {open ? (
        <div id={panelId} className="absolute right-0 top-full z-50 mt-1 flex max-h-80 w-80 max-w-full flex-col gap-2 rounded-lg border border-border bg-popover p-2 text-sm text-popover-foreground shadow-lg">
          <input className={inputCls} value={search} aria-label={t('panel.copySearch')} placeholder={t('panel.copySearch')} onChange={(e) => setSearch(e.target.value)} />
          <p className="px-1 text-xs text-muted-foreground">{t('panel.copyHint')}</p>
          {error ? (
            <p role="alert" className="px-1 text-destructive">
              {error}
            </p>
          ) : null}
          {!sources && !error ? <p className="px-1 text-muted-foreground">{t('loading')}</p> : null}
          {sources && listed.length === 0 ? <p className="px-1 text-muted-foreground">{sources.length === 0 ? t('panel.copyNone') : t('panel.copyNoMatch')}</p> : null}
          <ul className="min-h-0 overflow-y-auto">
            {listed.map((s) => (
              <li key={s.lineageId}>
                <button type="button" className="w-full rounded-md px-2 py-1.5 text-left hover:bg-muted" onClick={() => choose(s)}>
                  <span className="block [overflow-wrap:anywhere]">{t('panel.copyRow', { leaveType: s.leaveType, table: s.name })}</span>
                  <span className="block text-xs text-muted-foreground">
                    {s.mode === 'named' ? t('panel.copyByName', { count: s.employees ?? 0 }) : t('panel.byGroup')}
                    {s.takesOut ? <>. {t('panel.copyExcept')}</> : null}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
