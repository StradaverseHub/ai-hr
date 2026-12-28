'use client';

/**
 * Board 40efe4ea — the client parts of Leave > HR > Application Status: the filter row, the View Details link and the
 * panel it opens. The address is the view: applying puts every field that has a value into it, and the server reads it,
 * narrows, counts and pages. Nothing is filtered here, and nothing here changes a record.
 */
import Link, { useLinkStatus } from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useRef, useState, type ReactNode } from 'react';
import { btnGhost, btnPrimary, inputCls } from '@/components/ui';
import { Combobox, type ComboboxOption } from '@/components/ui/combobox';
import { DateField } from '@/components/ui/date-field';
import { Drawer } from '@/components/ui/drawer';
import type { ApplicationApproverChoice } from '@/packs/leave/service';
import { useAddressDrawer } from './address-drawer';
import { filterFormQuery } from './own-list-filter';

type Values = { q: string; company: string; department: string; type: string; status: string; approver: string; appliedFrom: string; appliedTo: string; from: string; to: string };
type Option = { value: string; label: string };

/** The people applications wait for now, read once when the list is first opened. */
export const APPROVERS_ENDPOINT = '/api/leave/application-status/approvers';

export function ApplicationStatusFilter(props: FilterProps) {
  // Applying or clearing arrives as a new address; the fields start again from it.
  return <FilterForm key={JSON.stringify(props.values)} {...props} />;
}

type FilterProps = {
  path: string;
  values: Values;
  /** Rows per page when it is not the usual 25: applying a filter keeps it. */
  size: string | null;
  companies: { id: string; name: string }[];
  /** `companyId` null: a department every company shares. */
  departments: { id: string; name: string; companyId: string | null; company: string | null }[];
  leaveTypes: Option[];
  statuses: Option[];
  roles: ComboboxOption[];
  /** The person the address already names, so the field reads their name before the list is opened. */
  approver: Option | null;
};

function FilterForm({ path, values, size, companies, departments, leaveTypes, statuses, roles, approver }: FilterProps) {
  const t = useTranslations('leaveApplicationStatus');
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const [company, setCompany] = useState(values.company);
  const [department, setDepartment] = useState(values.department);
  const [round, setRound] = useState(0);
  const [people, setPeople] = useState<{ state: 'idle' | 'loading' | 'failed' } | { state: 'ready'; people: ApplicationApproverChoice[]; more: boolean }>({ state: 'idle' });

  const loadPeople = async () => {
    if (people.state === 'loading' || people.state === 'ready') return;
    setPeople({ state: 'loading' });
    try {
      const response = await fetch(APPROVERS_ENDPOINT, { cache: 'no-store' });
      if (!response.ok) throw new Error('unavailable');
      const read = (await response.json()) as { people: ApplicationApproverChoice[]; more: boolean };
      setPeople({ state: 'ready', people: read.people, more: read.more });
    } catch {
      setPeople({ state: 'failed' });
    }
  };

  const note = (key: 'loading' | 'loadFailed' | 'more', count = 0): ComboboxOption => ({ value: `note:${key}`, label: t(`filter.${key}`, { count }), disabled: true });
  const listed: ComboboxOption[] = people.state === 'ready' ? people.people.map((p) => ({ value: p.id, label: p.name, description: p.code ?? undefined })) : [];
  const approvers: ComboboxOption[] = [
    ...roles,
    // The chosen person stays a choice even when nothing waits for them any more.
    ...(approver && !listed.some((p) => p.value === approver.value) ? [approver] : []),
    ...listed,
    ...(people.state === 'ready' ? (people.more ? [note('more', people.people.length)] : []) : [note(people.state === 'failed' ? 'loadFailed' : 'loading')]),
  ];
  const shownDepartments = company ? departments.filter((d) => d.companyId === null || d.companyId === company) : departments;
  const pickCompany = (next: string) => {
    setCompany(next);
    const kept = departments.find((d) => d.id === department);
    if (next && kept && kept.companyId !== null && kept.companyId !== next) setDepartment('');
  };
  const list = { searchPlaceholder: t('filter.search'), noResultsLabel: t('filter.noResults'), legacySuffix: '' };
  const field = 'block min-w-0';
  const label = 'mb-1 block text-xs font-medium text-muted-foreground';
  const pair = (key: 'applied' | 'leave', from: 'appliedFrom' | 'from', to: 'appliedTo' | 'to') => (
    <fieldset className={field}>
      <legend className={label}>{t(`filter.${key}`)}</legend>
      <div className="grid grid-cols-2 gap-1.5 [&_[data-date-field]]:min-w-0 [&_[data-date-field]]:gap-1">
        <DateField name={from} label={t('filter.fromLabel', { field: t(`filter.${key}`) })} emptyText={t('filter.from')} defaultValue={values[from]} className={`${inputCls} px-2`} />
        <DateField name={to} label={t('filter.toLabel', { field: t(`filter.${key}`) })} emptyText={t('filter.to')} defaultValue={values[to]} className={`${inputCls} px-2`} />
      </div>
    </fieldset>
  );

  return (
    <form
      key={round}
      ref={form}
      method="GET"
      action={path}
      data-testid="application-status-filter"
      onSubmit={(e) => {
        e.preventDefault();
        const query = new URLSearchParams(filterFormQuery(new FormData(e.currentTarget).entries()));
        // The status the screen opens on is not written into the address.
        if (query.get('status') === 'waiting') query.delete('status');
        const qs = query.toString();
        router.push(qs ? `${path}?${qs}` : path, { scroll: false });
      }}
      className="@container"
    >
      {size !== null && <input type="hidden" name="size" value={size} />}
      {/* Two rows of four from a 1280 screen up: the date columns are the widest, so that both dates of a range show whole. */}
      <div className="grid grid-cols-1 gap-x-3 gap-y-3 @xl:grid-cols-2 @min-[58rem]:grid-cols-[minmax(0,1.33fr)_minmax(0,1fr)_repeat(2,minmax(0,1.5fr))]">
        <label className={field}>
          <span className={label}>{t('filter.employee')}</span>
          <input name="q" type="search" maxLength={100} defaultValue={values.q} placeholder={t('filter.employeePlaceholder')} className={inputCls} />
        </label>
        <div className={field}>
          <span className={label} aria-hidden>{t('filter.company')}</span>
          <Combobox name="company" controlled value={company} onValueChange={pickCompany} ariaLabel={t('filter.company')} placeholder={t('filter.allCompanies')} {...list}
            options={companies.map((c) => ({ value: c.id, label: c.name }))} />
        </div>
        <div className={field}>
          <span className={label} aria-hidden>{t('filter.department')}</span>
          <Combobox name="department" controlled value={department} onValueChange={setDepartment} ariaLabel={t('filter.department')} placeholder={t('filter.allDepartments')} {...list}
            options={shownDepartments.map((d) => ({ value: d.id, label: d.name, description: d.company ?? undefined }))} />
        </div>
        <div className={field}>
          <span className={label} aria-hidden>{t('filter.leaveType')}</span>
          <Combobox name="type" value={values.type} ariaLabel={t('filter.leaveType')} placeholder={t('filter.allLeaveTypes')} {...list} options={leaveTypes} />
        </div>
        <label className={field}>
          <span className={label}>{t('filter.status')}</span>
          <select name="status" defaultValue={values.status} className={inputCls}>
            {statuses.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
        <div className={field} onFocus={() => void loadPeople()}>
          <span className={label} aria-hidden>{t('filter.approver')}</span>
          <Combobox name="approver" value={values.approver} ariaLabel={t('filter.approver')} placeholder={t('filter.anyone')} {...list}
            noResultsLabel={people.state === 'ready' ? list.noResultsLabel : t(people.state === 'failed' ? 'filter.loadFailed' : 'filter.loading')} options={approvers} />
        </div>
        {pair('applied', 'appliedFrom', 'appliedTo')}
        {pair('leave', 'from', 'to')}
      </div>
      <div className="mt-4 flex items-center gap-2">
        <button type="submit" className={btnPrimary}>{t('filter.apply')}</button>
        <Link
          href={size !== null ? `${path}?size=${size}` : path}
          scroll={false}
          // Also clears what was chosen but never applied, when the address already shows the opening view.
          onClick={() => { setCompany(''); setDepartment(''); setRound((n) => n + 1); }}
          className={btnGhost}
        >
          {t('filter.clear')}
        </Link>
      </div>
    </form>
  );
}

export const applicationStatusLinkId = (requestId: string) => `application-status-${requestId}`;

/** Dimmed, never resized, while the panel is on its way. */
function LinkText({ children }: { children: ReactNode }) {
  const { pending } = useLinkStatus();
  return <span className={pending ? 'opacity-50' : undefined} aria-busy={pending || undefined}>{children}</span>;
}

export function ViewApplicationLink({ requestId, href, label, children }: { requestId: string; href: string; label: string; children: ReactNode }) {
  return (
    <Link href={href} id={applicationStatusLinkId(requestId)} scroll={false} prefetch={false} aria-haspopup="dialog" aria-label={label}
      className="font-medium text-primary underline underline-offset-4" data-testid="application-status-view">
      <LinkText>{children}</LinkText>
    </Link>
  );
}

export function ApplicationStatusDrawer({ requestId, title, context, closeHref, closeLabel, children }: {
  /** The application the address names, or null. */
  requestId: string | null;
  title: string;
  context: string | null;
  /** The page's address without the panel. */
  closeHref: string;
  closeLabel: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const { open, body, startClosing } = useAddressDrawer(requestId, { requestId, title, context, children });
  return (
    <Drawer
      open={open}
      onOpenChange={(next) => {
        if (next) return;
        startClosing();
        router.push(closeHref, { scroll: false });
      }}
      title={body?.title ?? ''}
      description={body?.context ?? undefined}
      closeLabel={closeLabel}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        if (body?.requestId) document.getElementById(applicationStatusLinkId(body.requestId))?.focus({ preventScroll: true });
      }}
    >
      {body?.children}
    </Drawer>
  );
}
