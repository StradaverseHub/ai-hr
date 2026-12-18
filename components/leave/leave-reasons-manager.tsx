'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Plus, Search } from 'lucide-react';

import { Button, Field, StatusBadge, inputCls, tableWrapCls, tbodyCls, thCls, theadCls } from '../ui';
import { ConfirmSubmit } from '../ui/confirm-submit';

type Action = (fd: FormData) => void | Promise<void>;

export type LeaveReasonsManagerRow = { id: string; name: string; active: boolean };

/** 10190's leave_reason_name_check, repeated for the input's maxLength (the service checks it again). */
const NAME_MAX = 100;

/**
 * f03e1456 — Leave Settings > Leave Reasons: ONE flat table (Reason · Status · Actions), a search box and an
 * "Add New Reason" button above it. No categories, groups or leave-type grouping. A reason is never deleted:
 * Deactivate (confirmed first) takes it off new applications, Activate brings it back, Edit renames it.
 *
 * The search filters the rows already on the page (the list is the tenant's own reasons, a few dozen at most), so
 * it reads nothing from the server. Every form posts a server action that returns to this page with a toast or
 * an error banner; the page keys this component on the rows, so a save re-mounts it with every form closed.
 */
export function LeaveReasonsManager({
  reasons,
  actions,
}: {
  reasons: LeaveReasonsManagerRow[];
  actions: { create: Action; rename: Action; setActive: Action };
}) {
  const t = useTranslations('admin.leaveReasons');
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const shown = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    return q ? reasons.filter((r) => r.name.toLocaleLowerCase().includes(q)) : reasons;
  }, [reasons, query]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="relative w-full max-w-xs">
          <span className="sr-only">{t('searchLabel')}</span>
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('searchPlaceholder')}
            className={`${inputCls} pl-8`}
            data-testid="leave-reasons-search"
          />
        </label>
        {!adding && (
          <Button type="button" onClick={() => { setAdding(true); setEditingId(null); }} className="gap-1.5" data-testid="leave-reasons-add">
            <Plus className="size-4" />
            {t('add')}
          </Button>
        )}
      </div>

      {adding && (
        <form action={actions.create} className="space-y-3 rounded-md border border-border bg-card p-4" data-testid="leave-reasons-add-form">
          <h2 className="text-sm font-semibold">{t('addTitle')}</h2>
          <Field label={t('fieldName')}>
            <input name="name" required maxLength={NAME_MAX} autoFocus className={inputCls} placeholder={t('fieldNamePlaceholder')} />
          </Field>
          <p className="text-xs text-muted-foreground">{t('addStatusNote')}</p>
          <div className="flex gap-2">
            <Button type="submit">{t('save')}</Button>
            <Button type="button" variant="outline" onClick={() => setAdding(false)}>{t('cancel')}</Button>
          </div>
        </form>
      )}

      {reasons.length === 0 ? (
        <p className="rounded-md border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground" data-testid="leave-reasons-empty">
          {t('empty')}
        </p>
      ) : (
        <div className={tableWrapCls}>
          <table className="w-full text-sm" data-testid="leave-reasons-table">
            <thead className={theadCls}>
              <tr>
                <th className={thCls}>{t('columnReason')}</th>
                <th className={`${thCls} w-32`}>{t('columnStatus')}</th>
                <th className={`${thCls} w-56 text-right`}>{t('columnActions')}</th>
              </tr>
            </thead>
            <tbody className={tbodyCls}>
              {shown.length === 0 ? (
                <tr>
                  <td colSpan={3} className="px-3 py-6 text-center text-muted-foreground">{t('noMatch', { query: query.trim() })}</td>
                </tr>
              ) : shown.map((r) => (
                <tr key={r.id} data-testid="leave-reasons-row" data-active={r.active ? 'true' : 'false'}>
                  <td className="px-3 py-2">
                    {editingId === r.id ? (
                      <form action={actions.rename} className="flex flex-wrap items-center gap-2">
                        <input type="hidden" name="id" value={r.id} />
                        <input
                          name="name"
                          required
                          maxLength={NAME_MAX}
                          defaultValue={r.name}
                          autoFocus
                          aria-label={t('fieldName')}
                          className={`${inputCls} max-w-sm`}
                        />
                        <Button type="submit" size="sm">{t('save')}</Button>
                        <Button type="button" size="sm" variant="outline" onClick={() => setEditingId(null)}>{t('cancel')}</Button>
                      </form>
                    ) : (
                      <span className={r.active ? undefined : 'text-muted-foreground'}>{r.name}</span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <StatusBadge status={r.active ? 'active' : 'inactive'} label={r.active ? t('statusActive') : t('statusInactive')} />
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex justify-end gap-2">
                      {editingId !== r.id && (
                        <Button type="button" size="sm" variant="outline" onClick={() => { setEditingId(r.id); setAdding(false); }}>
                          {t('edit')}
                        </Button>
                      )}
                      <form action={actions.setActive}>
                        <input type="hidden" name="id" value={r.id} />
                        <input type="hidden" name="active" value={r.active ? 'false' : 'true'} />
                        {r.active ? (
                          <ConfirmSubmit
                            size="sm"
                            variant="outline"
                            confirmVariant="destructive"
                            title={t('deactivateTitle')}
                            description={t('deactivateDescription', { name: r.name })}
                            confirmLabel={t('deactivate')}
                            disableWhilePending
                          >
                            {t('deactivate')}
                          </ConfirmSubmit>
                        ) : (
                          <Button type="submit" size="sm" variant="outline">{t('activate')}</Button>
                        )}
                      </form>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
