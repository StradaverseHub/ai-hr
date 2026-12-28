'use client';

/**
 * OT Claimable Condition, the Templates tab (board b0cdd1da): the ordered list with its row actions. The server decides everything; an
 * action answers with a value, a refusal is said as a message, and the list is drawn again inside the page's frame.
 *
 * IT HOLDS STILL. Words that change with a row's state (Active or Inactive, Enable or Disable) take the room of the longer one.
 */
import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { Badge, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { DeleteConfirm } from '@/components/ui/delete-confirm';
import { SameSpace } from '@/components/ui/same-space';
import { useActionFeedbackToast } from '@/components/ui/toast-trigger';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import type { OvertimeClaimEntitlement } from '@/lib/overtime-claim';
import { deleteOvertimeClaimTemplateAction, moveOvertimeClaimTemplateAction, setOvertimeClaimTemplateActiveAction } from './actions';
import { overtimeClaimHref } from './navigation';

export type TemplateListRow = {
  id: string; versionId: string; place: number; aboveId: string | null; belowId: string | null; name: string; code: string;
  companies: string; conditions: { key: string; text: string }[]; entitlement: OvertimeClaimEntitlement; active: boolean; legalNoteOpen: boolean; writable: boolean;
};
const TONE = { pay: 'info', leave: 'warning', both: 'success', none: 'danger' } as const;
const linkBtn = 'rounded text-sm font-medium text-primary hover:underline disabled:cursor-not-allowed disabled:text-muted-foreground/60 disabled:no-underline';
const moveBtn = 'inline-flex size-7 items-center justify-center rounded border border-border text-muted-foreground hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40';

export function TemplateList({ rows, last }: { rows: TemplateListRow[]; /** Shown under the last template: what happens when none matches. */ last: boolean }) {
  const t = useTranslations('overtimeClaim'), router = useRouter(), showFeedback = useActionFeedbackToast();
  const [busy, start] = useTransition();
  const [deleting, setDeleting] = useState<TemplateListRow | null>(null);
  const run = (work: () => Promise<{ ok: boolean; error?: string }>, done: string) => start(async () => {
    const answer = await work();
    showFeedback(new URLSearchParams(answer.ok ? { toast: done } : { error: answer.error ?? t('errors.stale') }));
    redrawPageKeepingFrame(router);
  });
  const word = (entitlement: OvertimeClaimEntitlement) => <Badge variant={TONE[entitlement]} className="whitespace-nowrap normal-case">{t(`entitlement.${entitlement}`)}</Badge>;

  return (
    <div className={tableWrapCls}>
      <table className="w-full min-w-[64rem] text-sm" data-claim-templates aria-busy={busy}>
        <thead className={theadCls}>
          <tr>
            {(['order', 'template', 'companies', 'conditions', 'entitlement', 'status', 'actions'] as const).map((column) => <th key={column} scope="col" className={thCls}>{t(`list.${column}`)}</th>)}
          </tr>
        </thead>
        <tbody className={tbodyCls}>
          {rows.map((row) => (
            <tr key={row.id} className="align-top" data-claim-template={row.code}>
              <td className="px-3 py-3">
                <div className="flex items-center gap-1.5">
                  <span className="min-w-6 text-right tabular-nums">{row.place}</span>
                  {(['up', 'down'] as const).map((direction) => {
                    const neighbourId = direction === 'up' ? row.aboveId : row.belowId, Icon = direction === 'up' ? ChevronUp : ChevronDown;
                    return (
                      <button key={direction} type="button" className={moveBtn} aria-label={t(direction === 'up' ? 'list.moveUp' : 'list.moveDown', { name: row.name })}
                        disabled={busy || !row.writable || neighbourId === null}
                        onClick={() => run(() => moveOvertimeClaimTemplateAction({ id: row.id, neighbourId: neighbourId!, up: direction === 'up' }), t('toast.moved', { name: row.name }))}>
                        <Icon className="size-4" aria-hidden />
                      </button>
                    );
                  })}
                </div>
              </td>
              <td className="px-3 py-3"><div className="font-medium [overflow-wrap:anywhere]">{row.name}</div><div className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{row.code}</div></td>
              <td className="max-w-56 px-3 py-3">{row.companies}</td>
              <td className="max-w-80 px-3 py-3">
                {row.conditions.length > 0 ? row.conditions.map((line) => <div key={line.key} className="[overflow-wrap:anywhere]">{line.text}</div>) : <span className="text-muted-foreground">{t('list.everyone')}</span>}
              </td>
              <td className="px-3 py-3">{word(row.entitlement)}{row.legalNoteOpen && <div className="mt-1 text-xs text-amber-700 dark:text-amber-300">{t('list.legalOpen')}</div>}</td>
              <td className="px-3 py-3">
                <SameSpace show={row.active ? 'active' : 'inactive'} options={[
                  { key: 'active', text: <Badge variant="success">{t('status.active')}</Badge> }, { key: 'inactive', text: <Badge>{t('status.inactive')}</Badge> },
                ]} />
              </td>
              <td className="whitespace-nowrap px-3 py-3">
                <div className="flex items-center gap-3">
                  <Link href={overtimeClaimHref({ edit: row.id })} className={linkBtn} aria-label={t(row.writable ? 'list.editOf' : 'list.viewOf', { name: row.name })}>{t(row.writable ? 'list.edit' : 'list.view')}</Link>
                  {row.writable && <>
                    <button type="button" className={linkBtn} disabled={busy} aria-label={t(row.active ? 'list.disableOf' : 'list.enableOf', { name: row.name })}
                      onClick={() => run(() => setOvertimeClaimTemplateActiveAction({ id: row.id, versionId: row.versionId, active: !row.active }), t(row.active ? 'toast.disabled' : 'toast.enabled', { name: row.name }))}>
                      <SameSpace show={row.active ? 'disable' : 'enable'} options={[{ key: 'disable', text: t('list.disable') }, { key: 'enable', text: t('list.enable') }]} />
                    </button>
                    <button type="button" className={`${linkBtn} text-destructive`} disabled={busy} aria-label={t('list.deleteOf', { name: row.name })} onClick={() => setDeleting(row)}>{t('list.delete')}</button>
                  </>}
                </div>
              </td>
            </tr>
          ))}
          {last && (
            <tr className="bg-muted/30 align-top text-muted-foreground" data-claim-default>
              <td className="px-3 py-3">{t('list.last')}</td>
              <td className="px-3 py-3"><div className="font-medium text-foreground">{t('list.noMatch')}</div><div className="text-xs">{t('list.alwaysThere')}</div></td>
              <td className="px-3 py-3">{t('allCompanies')}</td>
              <td className="px-3 py-3">{t('list.everyoneElse')}</td>
              <td className="px-3 py-3">{word('both')}</td>
              <td className="px-3 py-3" /><td className="px-3 py-3" />
            </tr>
          )}
        </tbody>
      </table>
      {deleting && (
        <DeleteConfirm name={deleting.name} effect="recordsKept" onCancel={() => setDeleting(null)}
          onConfirm={() => { const { id, versionId, name } = deleting; setDeleting(null); run(() => deleteOvertimeClaimTemplateAction({ id, versionId }), t('toast.deleted', { name })); }} />
      )}
    </div>
  );
}
