import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { peopleSettingsBack } from '@/app/admin/settings/people/back';
import { Pager, type PagerHrefOver } from '@/components/pager';
import { PeopleSettingsNavigation } from '@/components/people-settings-navigation';
import { SettingsSearch } from '@/components/settings-list';
import { Badge, Card, ErrorBanner, PageHeader, SectionHeader, btnPrimary, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { SameSpace } from '@/components/ui/same-space';
import { readWorkEmailSettings, WORK_EMAIL_TEMPLATE_NAME_MAX, type WorkEmailSettingsPage as WorkEmailSettings } from '@/core/work-email-generator';
import { keysetPageState, parseKeysetPageQuery } from '@/lib/pagination';
import { scopedAdmin } from '@/lib/scope';
import type { WorkEmailUsernameRule, WorkEmailWhenTaken } from '@/lib/work-email-rule';
import { deleteWorkEmailTemplateAction, saveWorkEmailTemplateAction, setWorkEmailGeneratorAction, setWorkEmailTemplateActiveAction } from './actions';
import { WorkEmailSwitch } from './generator-switch';
import { newWorkEmailTemplateHref, workEmailHref, workEmailListHref } from './navigation';
import { WorkEmailTemplateForm, type WorkEmailTemplateFormValues } from './template-form';
import { WorkEmailTemplateRowActions } from './template-row-actions';

/**
 * Board 59c30760: People > Settings > Auto Email Address Generator.
 *
 * The switch, the templates by name with search and the keyset pager, and one form under them, all from one read-only snapshot
 * (core/work-email-generator.ts readWorkEmailSettings). The list follows the top bar's company scope; an all-companies template
 * is in every scope. Templates can be prepared while the switch is off. The service decides what this administrator may change:
 * a template for all companies, or one that also names somebody else's company, is shown without Edit.
 */
export default async function WorkEmailSettingsPage({ searchParams }: {
  searchParams: Promise<{ q?: string; edit?: string; new?: string; from?: string; page?: string; size?: string; after?: string; before?: string; last?: string; count?: string }>;
}) {
  const { s, scopeIds } = await scopedAdmin();
  const t = await getTranslations('workEmailSettings');
  const sp = await searchParams;
  const q = (sp.q ?? '').trim().slice(0, 100);
  const pq = parseKeysetPageQuery({ ...sp, size: sp.size === 'all' ? '200' : sp.size });
  const read = await readWorkEmailSettings(s, { companyIds: scopeIds, q, page: pq, templateId: sp.edit ?? (sp.new ? sp.from : null) });
  const { list, template, companies, groupAdmin } = read;

  const address = (over: Partial<PagerHrefOver>) => {
    const usp = new URLSearchParams();
    const size = over.size ?? (sp.size ? pq.size : undefined);
    if (q) usp.set('q', q);
    if (size) usp.set('size', String(size));
    if (over.page) usp.set('page', String(over.page));
    if (over.after) usp.set('after', over.after);
    if (over.before) usp.set('before', over.before);
    if (over.last) usp.set('last', '1');
    if (over.count) usp.set('count', over.count);
    return usp.toString();
  };
  /** Where the list is now; every link that opens or closes the form keeps it. */
  const place = address({ page: pq.page, after: pq.after, before: pq.before, last: pq.last, count: pq.exactCount ? 'exact' : undefined });
  const form = formFor(read, sp, (name) => t('copyName', { name }));
  const refused = sp.edit ? (!template ? t('problem.not_found') : !template.editable ? t('notYours') : null) : null;

  const ruleName: Record<WorkEmailUsernameRule, string> = {
    first: t('rule.first'), last: t('rule.last'), first_initial: t('rule.first_initial'), last_initial: t('rule.last_initial'),
    first_last: t('rule.first_last'), first_initial_last: t('rule.first_initial_last'), first_last_initial: t('rule.first_last_initial'), initials: t('rule.initials'),
  };
  const takenName: Record<WorkEmailWhenTaken, string> = { number: t('taken.number'), random_number: t('taken.random_number'), random_username: t('taken.random_username') };
  // One size for both words, so the columns stay where they are when a template is switched on or off.
  const statusWords = [
    { key: 'active', text: <Badge variant="success">{t('active')}</Badge> },
    { key: 'inactive', text: <Badge>{t('inactive')}</Badge> },
  ] as const;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <PageHeader title={t('title')} description={t('description')} back={await peopleSettingsBack()} />
      <PeopleSettingsNavigation />
      {refused && <ErrorBanner message={refused} />}

      <Card>
        <WorkEmailSwitch on={read.enabled} canChange={groupAdmin} setEnabled={setWorkEmailGeneratorAction} />
      </Card>

      <Card className="overflow-hidden" data-work-email-templates>
        <div data-ui-card-header className="flex flex-wrap items-center gap-x-3 border-b border-border">
          <SectionHeader className="mr-auto border-b-0" title={t('listTitle')} count={list.total.count} countCapped={list.total.capped} />
          {/* The search box is wide enough for its hint, and is not bold like the heading beside it. */}
          <div className="mx-4 my-2 flex flex-wrap items-center gap-3 font-normal [&_input[type=search]]:w-72">
            <SettingsSearch action={workEmailHref} value={q} placeholder={t('searchPlaceholder')} hidden={{ size: sp.size ? String(pq.size) : undefined }} />
            <Link href={newWorkEmailTemplateHref(place)} data-work-email-new className={btnPrimary}>{t('create')}</Link>
          </div>
        </div>
        <Pager hrefFor={(over) => workEmailListHref(address(over))} state={keysetPageState(pq, list, list.rows.map((row) => row.id))} maxPageSize={200} />
        {/* `relative`: a hidden heading is positioned, and it must stay inside the table's own scroll, not widen the page. */}
        <div className={`${tableWrapCls} relative`}>
          <table className="w-full text-sm">
            <thead className={theadCls}>
              <tr>
                <th className={thCls}>{t('colName')}</th>
                <th className={thCls}>{t('colCompanies')}</th>
                <th className={thCls}>{t('colUsername')}</th>
                <th className={thCls}>{t('colTaken')}</th>
                <th className={thCls}>{t('colDomain')}</th>
                <th className={thCls}>{t('colStatus')}</th>
                <th className={thCls}><span className="sr-only">{t('colActions')}</span></th>
              </tr>
            </thead>
            <tbody className={tbodyCls}>
              {list.rows.map((row) => (
                <tr key={row.id} data-work-email-template={row.id} className={form?.id === row.id ? 'bg-primary/5' : undefined}>
                  <td className="min-w-32 px-3 py-2 font-medium [overflow-wrap:anywhere]">{row.name}</td>
                  <td className="whitespace-nowrap px-3 py-2">
                    {row.allCompanies ? t('allCompanies') : <span title={companyTitle(row, (count) => t('andMore', { count }))}>{t('companyCount', { count: row.companyCount })}</span>}
                  </td>
                  <td className="min-w-36 px-3 py-2">{ruleName[row.rule]}</td>
                  <td className="min-w-32 px-3 py-2">{takenName[row.whenTaken]}</td>
                  <td className="min-w-42 px-3 py-2 [overflow-wrap:anywhere]">{row.domain}</td>
                  <td className="px-3 py-2"><SameSpace show={row.active ? 'active' : 'inactive'} options={statusWords} /></td>
                  <td className="px-3 py-2">
                    <WorkEmailTemplateRowActions template={{ id: row.id, name: row.name, active: row.active, editable: row.editable }} place={place} open={form?.id === row.id}
                      setActive={setWorkEmailTemplateActiveAction} remove={deleteWorkEmailTemplateAction} />
                  </td>
                </tr>
              ))}
              {list.rows.length === 0 && (
                <tr><td colSpan={7} className="px-3 py-8 text-center text-muted-foreground">{q ? t('emptySearch') : t('empty')}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {form && (
        <WorkEmailTemplateForm key={`${form.id ?? `new:${sp.from ?? ''}`}:${form.version}`} initial={form} groupAdmin={groupAdmin} companies={companies}
          listHref={workEmailListHref(place)} nameMax={WORK_EMAIL_TEMPLATE_NAME_MAX} saveAction={saveWorkEmailTemplateAction} />
      )}
    </div>
  );
}

/** The companies behind "2 companies", for the pointer. The list carries the first ones only. */
function companyTitle(row: { companyCount: number; companyNames: string[] }, more: (count: number) => string): string {
  const rest = row.companyCount - row.companyNames.length;
  return [...row.companyNames, ...(rest > 0 ? [more(rest)] : [])].join(', ');
}

/** What the form opens with. A copy starts Inactive with a name of its own, for companies this administrator may choose. */
function formFor(read: WorkEmailSettings, sp: { edit?: string; new?: string }, copyName: (name: string) => string): WorkEmailTemplateFormValues | null {
  const { template, companies, groupAdmin } = read;
  if (sp.edit) return template?.editable ? template : null;
  if (!sp.new) return null;
  if (template) return {
    ...template, id: null, version: 0, active: false, name: [...copyName(template.name)].slice(0, WORK_EMAIL_TEMPLATE_NAME_MAX).join(''),
    allCompanies: template.allCompanies && groupAdmin, companyIds: template.companyIds.filter((id) => companies.some((company) => company.id === id)),
  };
  return { id: null, version: 0, name: '', allCompanies: groupAdmin, companyIds: groupAdmin || companies.length !== 1 ? [] : [companies[0].id], rule: 'initials', whenTaken: 'number', domain: '', active: true };
}
