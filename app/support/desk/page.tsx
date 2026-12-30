import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Card, Field, PageHeader, btnGhost, inputCls, pageWideCls } from '@/components/ui';
import { Pager } from '@/components/pager';
import { SupportTicketTable } from '@/components/support-tickets/ticket-views';
import { requireModule } from '@/lib/authz';
import { scopedSession } from '@/lib/scope';
import { keysetPageState, parseKeysetPageQuery } from '@/lib/pagination';
import {
  SUBMITTED_STATUSES, SUPPORT_TICKET_CATEGORIES, SUPPORT_TICKET_MODULES, SUPPORT_TICKET_PRIORITIES, SUPPORT_TICKET_SORTS,
} from '@/lib/support-tickets/model';
import { listDeskSupportTickets, supportTicketCompanyChoices, type SupportTicketListFilters } from '@/packs/support-tickets/service';
import { supportDeskScope } from './scope';

type Search = Record<string, string | undefined>;
const FILTERS = ['source', 'companyId', 'ticketNo', 'category', 'moduleCode', 'priority', 'status', 'assignee', 'sort'] as const;

/**
 * Board 773bab8f — the Support Desk: the submitted tickets of the companies this person answers support tickets for
 * (board 132ddc4b: the "Answer support tickets" permission, by default each customer's HR administrators and System
 * administrators; no operator desk), within the current company context. Keyset paging, a capped count and two capped
 * counters (New, Waiting for us), all with one company-array parameter. Reads: the desk's companies (one statement),
 * then the company names and one page, its count and the two counters in one read-only transaction.
 */
export default async function SupportDeskPage({ searchParams }: { searchParams: Promise<Search> }) {
  await requireModule('support_tickets');
  const { s } = await scopedSession();
  const { scopeIds, onehr, onehrOverview } = await supportDeskScope(s);
  const t = await getTranslations('supportTickets');
  const sp = await searchParams;
  const active: Record<string, string> = {};
  for (const key of FILTERS) if (typeof sp[key] === 'string' && sp[key] !== '') active[key] = String(sp[key]).slice(0, 40);
  if (scopeIds.length === 0 && !onehr) {
    return (
      <div className={pageWideCls}>
        <PageHeader title={t('desk.title')} description={t('desk.description')} />
        <Card className="p-6 text-sm text-muted-foreground">{t('desk.noCompanies')}</Card>
      </div>
    );
  }
  const pq = parseKeysetPageQuery({ ...sp, size: sp.size === 'all' ? '200' : sp.size });
  const [companies, page] = await Promise.all([
    supportTicketCompanyChoices(s, scopeIds),
    listDeskSupportTickets(s, scopeIds, { filters: active as SupportTicketListFilters, page: pq, onehr }),
  ]);
  const state = keysetPageState(pq, page, page.rows.map((r) => r.id));
  const filtered = FILTERS.some((key) => key !== 'sort' && active[key]);
  const count = (total: { count: number; capped: boolean }) => (total.capped ? t('desk.countCapped', { count: total.count }) : String(total.count));
  const select = (name: string, values: readonly string[], label: (v: string) => string) => (
    <select name={name} defaultValue={active[name] ?? ''} className={inputCls}>
      <option value="">{t('filters.all')}</option>
      {values.map((v) => <option key={v} value={v}>{label(v)}</option>)}
    </select>
  );
  return (
    <div className={pageWideCls}>
      <PageHeader title={t('desk.title')} description={t('desk.description')} />
      <div className="grid grid-cols-2 gap-3 sm:max-w-md" data-tour="support-desk-queue">
        <Link href="/support/desk?status=new" className="rounded-lg border border-border p-4 hover:bg-accent" data-desk-counter="new">
          <div className="text-xs text-muted-foreground">{t('desk.newCount')}</div>
          <div className="text-2xl font-semibold tabular-nums">{count(page.newCount)}</div>
        </Link>
        <Link href="/support/desk?status=waiting" className="rounded-lg border border-border p-4 hover:bg-accent" data-desk-counter="waiting">
          <div className="text-xs text-muted-foreground">{t('desk.waitingCount')}</div>
          <div className="text-2xl font-semibold tabular-nums">{count(page.waitingCount)}</div>
        </Link>
      </div>
      <Card>
        <form className="grid grid-cols-1 items-end gap-3 p-4 sm:grid-cols-3 lg:grid-cols-4" role="search" aria-label={t('filters.label')}>
          {onehr && scopeIds.length > 0 && <Field label={t('fields.source')}>{select('source', ['onehr', 'other'], (v) => t(`desk.source.${v}`))}</Field>}
          {companies.length > 1 && (
            <Field label={t('fields.company')}>
              <select name="companyId" defaultValue={active.companyId ?? ''} className={inputCls}>
                <option value="">{t('filters.all')}</option>
                {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
          )}
          <Field label={t('fields.ticketNo')}>
            <input name="ticketNo" defaultValue={active.ticketNo ?? ''} placeholder="TKT-2026-000001" className={inputCls} autoComplete="off" spellCheck={false} />
          </Field>
          <Field label={t('fields.category')}>{select('category', SUPPORT_TICKET_CATEGORIES, (v) => t(`category.${v}`))}</Field>
          <Field label={t('fields.module')}>{select('moduleCode', SUPPORT_TICKET_MODULES, (v) => t(`module.${v}`))}</Field>
          <Field label={t('fields.priority')}>{select('priority', SUPPORT_TICKET_PRIORITIES, (v) => t(`priority.${v}`))}</Field>
          <Field label={t('fields.status')}>{select('status', ['waiting', ...SUBMITTED_STATUSES], (v) => (v === 'waiting' ? t('desk.waitingCount') : t(`status.${v}`)))}</Field>
          <Field label={t('fields.assignee')}>{select('assignee', ['me', 'none'], (v) => t(`desk.assignee.${v}`))}</Field>
          <Field label={t('filters.sort')}>
            <select name="sort" defaultValue={active.sort ?? 'updated'} className={inputCls}>
              {SUPPORT_TICKET_SORTS.map((v) => <option key={v} value={v}>{t(`sort.${v}`)}</option>)}
            </select>
          </Field>
          <div className="flex items-center gap-3">
            <button type="submit" className={btnGhost}>{t('filters.apply')}</button>
            {filtered && <Link href="/support/desk" className="text-sm text-primary hover:underline">{t('filters.clear')}</Link>}
          </div>
        </form>
      </Card>
      {onehrOverview && <div className="flex justify-end"><Link href="/support/desk/overview" className={btnGhost}>{t('overview.title')}</Link></div>}
      <SupportTicketTable rows={page.rows} view="desk" />
      <Pager basePath="/support/desk" params={active} state={state} maxPageSize={200} />
    </div>
  );
}
