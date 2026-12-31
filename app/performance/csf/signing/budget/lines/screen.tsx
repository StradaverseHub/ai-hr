'use client';
import { History, Pencil, Plus, Save, Trash2, X } from 'lucide-react';
import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Button, buttonVariants } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import { Input } from '@/components/ui/input';
import { SectionCard } from '@/components/ui/section-card';
import { StackedTable } from '@/components/ui/stacked-table';
import { LINES_MAX_ROWS } from '@/packs/strategy-scorecard/onehr/csf-budget-limits';
import type { BudgetEdit, BudgetLine, BudgetLinesView } from '@/packs/strategy-scorecard/onehr/csf-budget-lines-store';
import type { SignScope } from '@/packs/strategy-scorecard/onehr/csf-signing-store';
import type { Answer } from '../../actions';
import { editCsfBudgetLines } from '../actions';

type T = ReturnType<typeof useTranslations<'csfSigning'>>;
const kindOf = (t: T, r: { key: string; kind: string; block: string }) =>
  r.block === 'opex' ? t('budgetKindOpexLine') : r.key === 'opex' ? t('budgetKindOpex') : r.kind === 'total' ? t('budgetKindTotal') : t('budgetKindItem');
const BTN = 'min-w-28 gap-2';

export function LinesScreen({ at, view, history }: { at: SignScope; view: BudgetLinesView; history: boolean }) {
  const t = useTranslations('csfSigning');
  const [editing, setEditing] = useState(false);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const name = view.unit ?? t('wholeGroup', { group: view.group });
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t('budgetLinesTitle', { fy: view.fy, unit: name })}</h1>
      {answer && <p role="status" className="text-sm">{answer.message}</p>}
      {editing ? <Editor at={at} view={view} name={name} onClose={() => setEditing(false)} onAnswer={setAnswer} /> : (
        <>
          {!view.onFile && <p className="text-sm text-muted-foreground">{t('budgetLinesNone')}</p>}
          {view.onFile && view.tables.map((table) => (
            <SectionCard key={table.name} title={table.name || name} aside={t('budgetUnit')}>
              <Figures label={table.name || name} fy={view.fy} basis={view.basis} rows={table.rows} />
            </SectionCard>
          ))}
          {view.notes.length > 0 && <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">{view.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
          {view.locked !== null && view.locked !== 'reader' && <p className="text-sm text-muted-foreground">{t(`budgetLocked_${view.locked}`)}</p>}
          {(history || view.locked === null) && (
            <div className="flex flex-wrap justify-end gap-2">
              {history && (
                <Link className={buttonVariants({ variant: 'outline', className: BTN })} href={`/performance/csf/signing/budget/history?${new URLSearchParams({ fy: String(at.fy), group: at.groupId, ...(at.companyId ? { unit: at.companyId } : {}) })}`}>
                  <History className="size-4" aria-hidden />{t('budgetHistory')}
                </Link>
              )}
              {view.locked === null && <Button type="button" className={BTN} onClick={() => { setAnswer(null); setEditing(true); }}><Pencil className="size-4" aria-hidden />{t('budgetEdit')}</Button>}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Figures({ label, fy, basis, rows }: { label: string; fy: number; basis: string; rows: BudgetLine[] }) {
  const t = useTranslations('csfSigning');
  const heads = [t('budgetLine'), t('budgetThisYear', { fy }), basis || t('budgetEarlier')] as const;
  return (
    <StackedTable label={label}>
      <thead role="rowgroup"><tr role="row">{heads.map((h, i) => <th key={i} role="columnheader" scope="col" className={i === 0 ? 'p-2 text-left' : 'p-2 text-right'}>{h}</th>)}</tr></thead>
      <tbody role="rowgroup">
        {rows.map((r, i) => (
          <tr role="row" key={i} className={r.kind === 'total' ? 'border-t font-semibold' : 'border-t'}>
            <td role="cell" data-label={heads[0]} className={r.block === 'opex' ? 'p-2 pl-6' : 'p-2'}>{r.label}</td>
            <td role="cell" data-label={heads[1]} className="p-2 text-right tabular-nums">{r.shown[0]}</td>
            <td role="cell" data-label={heads[2]} className="p-2 text-right tabular-nums">{r.shown[1]}</td>
          </tr>
        ))}
      </tbody>
    </StackedTable>
  );
}

type Typed = { id: number; key: string; label: string; kind: string; block: string; budget: string; prior: string };

function Editor({ at, view, name, onClose, onAnswer }: { at: SignScope; view: BudgetLinesView; name: string; onClose: () => void; onAnswer: (a: Answer) => void }) {
  const t = useTranslations('csfSigning');
  const [basis, setBasis] = useState(view.basis);
  const [reason, setReason] = useState('');
  const [rows, setRows] = useState<Typed[]>(() => (view.tables[0]?.rows ?? []).map((r, id) => ({ id, key: r.key, label: r.label, kind: r.kind, block: r.block, budget: r.typed[0], prior: r.typed[1] })));
  const [asking, setAsking] = useState<{ edit: BudgetEdit; reason: string; seen: number } | null>(null); // what the confirm names is what is sent
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [busy, start] = useTransition();
  const set = (id: number, change: Partial<Typed>) => setRows((all) => all.map((r) => (r.id === id ? { ...r, ...change } : r)));
  // an OPEX line goes above the OPEX total, any other line above the finance cost, as the page is read
  const add = (block: '' | 'opex') => setRows((all) => {
    const before = all.findIndex((r) => r.key === (block === 'opex' ? 'opex' : 'fin_cost'));
    const cut = before < 0 ? all.length : before;
    return [...all.slice(0, cut), { id: Math.max(-1, ...all.map((r) => r.id)) + 1, key: '', label: '', kind: 'item', block, budget: '', prior: '' }, ...all.slice(cut)];
  });
  const summed = rows.some((r) => r.block === 'opex');
  const run = () => {
    if (!asking) return;
    setAsking(null);
    start(async () => {
      const res = await editCsfBudgetLines(at, asking.seen, asking.edit, asking.reason);
      if (!res.ok) return setAnswer(res);
      onAnswer(res);
      onClose();
    });
  };
  const ask = () => {
    setAnswer(null);
    setAsking({ edit: { basis, rows: rows.map(({ key, label, block, budget, prior }) => ({ key, label, block, budget, prior })) }, reason, seen: view.version });
  };
  const heads = [t('budgetLine'), t('budgetKind'), t('budgetThisYear', { fy: view.fy }), basis || t('budgetEarlier'), ''] as const;
  return (
    <SectionCard title={name} aside={t('budgetUnit')}>
      <div className="space-y-3 text-sm">
        <label className="block space-y-1"><span>{t('budgetBasis')}</span><Input value={basis} maxLength={40} disabled={busy} onChange={(e) => setBasis(e.target.value)} /></label>
        <StackedTable label={name}>
          <thead role="rowgroup"><tr role="row">{heads.map((h, i) => <th key={i} role="columnheader" scope="col" className="p-2 text-left">{h}</th>)}</tr></thead>
          <tbody role="rowgroup">
            {rows.map((r) => {
              const total = r.key === 'opex' && summed; // the sum of its lines, worked out on saving
              const title = r.label || t('budgetNewLine');
              return (
                <tr role="row" key={r.id} className="border-t">
                  <td role="cell" data-label={heads[0]} className="p-2">{r.key ? r.label : <Input aria-label={t('budgetLine')} value={r.label} maxLength={60} disabled={busy} onChange={(e) => set(r.id, { label: e.target.value })} />}</td>
                  <td role="cell" data-label={heads[1]} className="p-2 text-muted-foreground">{kindOf(t, r)}</td>
                  <td role="cell" data-label={heads[2]} className="p-2">{total ? '–' : <Input aria-label={`${title}, ${heads[2]}`} className="text-right tabular-nums" value={r.budget} disabled={busy} onChange={(e) => set(r.id, { budget: e.target.value })} />}</td>
                  <td role="cell" data-label={heads[3]} className="p-2">{total ? '–' : <Input aria-label={`${title}, ${heads[3]}`} className="text-right tabular-nums" value={r.prior} disabled={busy} onChange={(e) => set(r.id, { prior: e.target.value })} />}</td>
                  <td role="cell" className="p-2 text-right">{!r.key && <Button type="button" variant="outline" className={BTN} disabled={busy} onClick={() => setRows((all) => all.filter((x) => x.id !== r.id))}><Trash2 className="size-4" aria-hidden />{t('budgetRemove')}</Button>}</td>
                </tr>
              );
            })}
          </tbody>
        </StackedTable>
        {([['opex', 'budgetAddOpex'], ['', 'budgetAddBelow']] as const).map(([block, label]) => (
          <div key={label} className="flex items-center justify-between gap-3">
            <span>{t(label)}</span>
            <Button type="button" variant="outline" className={BTN} disabled={busy || rows.length >= LINES_MAX_ROWS} onClick={() => add(block)}><Plus className="size-4" aria-hidden />{t('budgetAdd')}</Button>
          </div>
        ))}
        <label className="block space-y-1"><span>{t('budgetReasonNeeded')}</span><Input value={reason} maxLength={400} disabled={busy} onChange={(e) => setReason(e.target.value)} /></label>
        {answer && <p role="status">{answer.message}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" className={BTN} disabled={busy} onClick={onClose}><X className="size-4" aria-hidden />{t('budgetCancel')}</Button>
          <Button type="button" className={BTN} disabled={busy || !reason.trim()} onClick={ask}><Save className="size-4" aria-hidden />{t('budgetSave')}</Button>
        </div>
      </div>
      {asking && (
        <ConfirmDialog title={t('budgetSaveAsk', { unit: name })} confirmLabel={t('budgetSave')} onConfirm={run} onCancel={() => setAsking(null)}
          description={t('budgetSaveConfirm', { fy: view.fy, unit: name, reason: asking.reason.trim() })} />
      )}
    </SectionCard>
  );
}
