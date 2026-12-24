import 'server-only';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Pager, type PagerHrefOver } from '@/components/pager';
import { SettingsSearch, SettingsStatusFilter, SettingsToolbar, parseSettingsStatus, type SettingsStatus } from '@/components/settings-list';
import { Badge, Card, SectionHeader, btnPrimary, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { SameSpace } from '@/components/ui/same-space';
import { listHiringTemplates } from '@/core/hiring-templates';
import type { SessionContext } from '@/db/client';
import { hiringTemplateFieldLabelKey } from '@/lib/hiring-template-schema';
import { keysetPageState, parseKeysetPageQuery } from '@/lib/pagination';
import { deleteHiringTemplateAction, setHiringTemplateActiveAction } from './actions';
import { hiringDefaultsHref, newHiringTemplateHref } from './navigation';
import { HiringTemplateRowActions } from './template-row-actions';

/** This list's own part of the address, beside the company list's `q`, `status`, `page` and `size` on the same page. */
export type HiringTemplateListParams = {
  tq?: string; tstatus?: string; tpage?: string; tsize?: string; tafter?: string; tbefore?: string; tlast?: string; tcount?: string;
};
/** With fewer templates than this nobody needs to search for one. */
const SEARCH_FROM = 10;

/**
 * Board 85115f2d: the template list on Hiring Defaults, drawn only while the switch is On. The templates of the companies in
 * the top bar's scope and the all-companies ones, by name, with the keyset pager. An inactive template stays listed.
 */
export async function HiringTemplatesCard({ s, scopeIds, params, others }: {
  s: SessionContext;
  scopeIds: readonly string[];
  params: HiringTemplateListParams;
  /** The company list's own view, kept in every link of this one. */
  others: Record<string, string | undefined>;
}) {
  const t = await getTranslations('hiringDefaults.templates');
  const tRoot = await getTranslations();
  const q = (params.tq ?? '').trim().slice(0, 100);
  const status: SettingsStatus = parseSettingsStatus(params.tstatus, 'all');
  const pq = parseKeysetPageQuery({
    page: params.tpage, size: params.tsize === 'all' ? '200' : params.tsize, after: params.tafter, before: params.tbefore, last: params.tlast, count: params.tcount,
  });
  const read = await listHiringTemplates(s, { companyIds: scopeIds, q, status, page: pq });
  const state = keysetPageState(pq, read, read.rows.map((r) => r.id));
  const filtered = q !== '' || status !== 'all';

  const href = (over: { status?: SettingsStatus } & Partial<PagerHrefOver>) => {
    const usp = new URLSearchParams();
    for (const [key, value] of Object.entries(others)) if (value) usp.set(key, value);
    const nextStatus = over.status ?? status;
    const size = over.size ?? (params.tsize ? pq.size : undefined);
    if (q) usp.set('tq', q);
    if (nextStatus !== 'all') usp.set('tstatus', nextStatus);
    if (size) usp.set('tsize', String(size));
    if (over.page) usp.set('tpage', String(over.page));
    if (over.after) usp.set('tafter', over.after);
    if (over.before) usp.set('tbefore', over.before);
    if (over.last) usp.set('tlast', '1');
    if (over.count) usp.set('tcount', over.count);
    const text = usp.toString();
    return text ? `${hiringDefaultsHref}?${text}` : hiringDefaultsHref;
  };
  // One size for every status, so the columns stay where they are when a template changes.
  const statusWords = [
    { key: 'active', text: <Badge variant="success">{tRoot('hiringDefaults.statusActive')}</Badge> },
    { key: 'attention', text: <Badge variant="warning">{t('statusAttention')}</Badge> },
    { key: 'inactive', text: <Badge>{tRoot('hiringDefaults.statusInactive')}</Badge> },
  ] as const;
  const fieldName = (id: string) => { const key = hiringTemplateFieldLabelKey(id); return key && tRoot.has(key) ? tRoot(key) : id; };

  return (
    <Card className="overflow-hidden" data-hiring-templates>
      <div data-ui-card-header className="flex flex-wrap items-center justify-between gap-x-3 border-b border-border">
        <SectionHeader className="border-b-0" title={t('listTitle')} count={read.total.count} countCapped={read.total.capped} />
        <Link href={newHiringTemplateHref} data-hiring-template-create className={`${btnPrimary} mx-4 my-2`}>{t('create')}</Link>
      </div>
      {(filtered || read.total.count > SEARCH_FROM) && (
        <SettingsToolbar>
          <SettingsSearch action={hiringDefaultsHref} name="tq" value={q} placeholder={t('searchPlaceholder')}
            hidden={{ ...others, tstatus: status === 'all' ? undefined : status, tsize: params.tsize ? String(pq.size) : undefined }} />
          <SettingsStatusFilter current={status} options={[
            { value: 'all', href: href({ status: 'all' }), label: tRoot('hiringDefaults.statusAll') },
            { value: 'active', href: href({ status: 'active' }), label: tRoot('hiringDefaults.statusActive') },
            { value: 'inactive', href: href({ status: 'inactive' }), label: tRoot('hiringDefaults.statusInactive') },
          ]} />
        </SettingsToolbar>
      )}
      <Pager hrefFor={href} state={state} maxPageSize={200} />
      {/* `relative`: a hidden heading is positioned, and it must stay inside the table's own scroll, not widen the page. */}
      <div className={`${tableWrapCls} relative`}>
        <table className="w-full text-sm">
          <thead className={theadCls}>
            <tr>
              <th className={thCls}>{t('colName')}</th>
              <th className={thCls}>{t('colFor')}</th>
              <th className={thCls}>{tRoot('hiringDefaults.colStatus')}</th>
              <th className={`${thCls} text-right`}>{t('colUsed')}</th>
              <th className={thCls}><span className="sr-only">{t('colActions')}</span></th>
            </tr>
          </thead>
          <tbody className={tbodyCls}>
            {read.rows.map((row) => {
              const shown = !row.active ? 'inactive' : row.attention.length > 0 ? 'attention' : 'active';
              return (
                <tr key={row.id} data-hiring-template={row.id}>
                  <td className="px-3 py-2 font-medium [overflow-wrap:anywhere]">
                    {row.name}
                    {row.attention.length > 0 && <span className="block text-xs font-normal text-muted-foreground">{t('attentionReason', { fields: row.attention.map(fieldName).join(', ') })}</span>}
                  </td>
                  <td className="min-w-32 px-3 py-2">{row.companyId === null ? t('allCompanies') : row.company}</td>
                  <td className="px-3 py-2">
                    <SameSpace show={shown} options={statusWords} />
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{row.used}</td>
                  <td className="px-3 py-2">
                    <HiringTemplateRowActions template={{ id: row.id, name: row.name, active: row.active, used: row.used, editable: row.editable }}
                      setActive={setHiringTemplateActiveAction} remove={deleteHiringTemplateAction} />
                  </td>
                </tr>
              );
            })}
            {read.rows.length === 0 && (
              <tr><td colSpan={5} className="px-3 py-8 text-center text-muted-foreground">{t(filtered ? 'emptySearch' : 'empty')}</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
