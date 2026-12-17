import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Card, Field, PageHeader, btnGhost, btnPrimary, inputCls, pageWideCls } from '@/components/ui';
import { Pager } from '@/components/pager';
import { SupportTicketTable } from '@/components/support-tickets/ticket-views';
import { requireModule } from '@/lib/authz';
import { scopedSession } from '@/lib/scope';
import { keysetPageState, parseKeysetPageQuery } from '@/lib/pagination';
import {
  SUPPORT_TICKET_CATEGORIES, SUPPORT_TICKET_MODULES, SUPPORT_TICKET_PRIORITIES, SUPPORT_TICKET_SORTS, SUPPORT_TICKET_STATUSES,
} from '@/lib/support-tickets/model';
import { listMySupportTickets, type SupportTicketListFilters } from '@/packs/support-tickets/service';

type Search = Record<string, string | undefined>;
const FILTERS = ['ticketNo', 'category', 'moduleCode', 'priority', 'status', 'submittedOn', 'sort'] as const;

/**
 * Board 773bab8f — My Tickets: the signed-in person's own tickets and drafts, newest change first, with keyset paging
 * and a capped count (ADR 0181). Every role may use it while the Support Tickets module is on. Reads: one page and its
 * capped count, in one read-only transaction.
 */
export default async function MyTicketsPage({ searchParams }: { searchParams: Promise<Search> }) {
  await requireModule('support_tickets');
  const { s } = await scopedSession();
  const t = await getTranslations('supportTickets');
  const sp = await searchParams;
  const active: Record<string, string> = {};
  for (const key of FILTERS) if (typeof sp[key] === 'string' && sp[key] !== '') active[key] = String(sp[key]).slice(0, 40);
  const pq = parseKeysetPageQuery({ ...sp, size: sp.size === 'all' ? '200' : sp.size });
  const page = await listMySupportTickets(s, { filters: active as SupportTicketListFilters, page: pq });
  const state = keysetPageState(pq, page, page.rows.map((r) => r.id));
  const filtered = FILTERS.some((key) => key !== 'sort' && active[key]);
  const select = (name: string, values: readonly string[], label: (v: string) => string) => (
    <select name={name} defaultValue={active[name] ?? ''} className={inputCls}>
      <option value="">{t('filters.all')}</option>
      {values.map((v) => <option key={v} value={v}>{label(v)}</option>)}
    </select>
  );
  return (
    <div className={pageWideCls}>
      <PageHeader title={t('list.title')} description={t('list.description')}
        actions={<Link href="/support/tickets/new" className={btnPrimary} data-submit-ticket>{t('list.submit')}</Link>} />
      <Card data-tour="support-tickets-mine">
        <form className="grid grid-cols-1 items-end gap-3 p-4 sm:grid-cols-3 lg:grid-cols-4" role="search" aria-label={t('filters.label')}>
          <Field label={t('fields.ticketNo')}>
            <input name="ticketNo" defaultValue={active.ticketNo ?? ''} placeholder="TKT-2026-000001" className={inputCls} autoComplete="off" spellCheck={false} />
          </Field>
          <Field label={t('fields.category')}>{select('category', SUPPORT_TICKET_CATEGORIES, (v) => t(`category.${v}`))}</Field>
          <Field label={t('fields.module')}>{select('moduleCode', SUPPORT_TICKET_MODULES, (v) => t(`module.${v}`))}</Field>
          <Field label={t('fields.priority')}>{select('priority', SUPPORT_TICKET_PRIORITIES, (v) => t(`priority.${v}`))}</Field>
          <Field label={t('fields.status')}>{select('status', SUPPORT_TICKET_STATUSES, (v) => t(`status.${v}`))}</Field>
          <Field label={t('filters.submittedOn')}><input type="date" name="submittedOn" defaultValue={active.submittedOn ?? ''} className={inputCls} /></Field>
          <Field label={t('filters.sort')}>
            <select name="sort" defaultValue={active.sort ?? 'updated'} className={inputCls}>
              {SUPPORT_TICKET_SORTS.map((v) => <option key={v} value={v}>{t(`sort.${v}`)}</option>)}
            </select>
          </Field>
          <div className="flex items-center gap-3">
            <button type="submit" className={btnGhost}>{t('filters.apply')}</button>
            {filtered && <Link href="/support/tickets" className="text-sm text-primary hover:underline">{t('filters.clear')}</Link>}
          </div>
        </form>
      </Card>
      <SupportTicketTable rows={page.rows} view="writer" />
      <Pager basePath="/support/tickets" params={active} state={state} maxPageSize={200} />
    </div>
  );
}
