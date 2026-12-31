'use client';

/**
 * 86f2a191 — WHO A WORKFLOW APPLIES TO: the companies first, then up to ten eligibility groups. Within a group every filled field has to
 * fit, any value of a field does; an employee who fits any group is covered; an empty field means everyone in the chosen companies.
 *
 * EVERY LIST IS SEARCHED ON THE SERVER, a page at a time, and offers only what the chosen companies use (core/leave-workflow-values.ts).
 * The browser holds the names of what is chosen and of the page in front.
 *
 * TAKING A COMPANY AWAY NEVER CHANGES A CONDITION BY ITSELF (D5). A value that no chosen company has any more stays, marked, and has to
 * be removed before the workflow can be saved: dropped in silence, its field would be empty, and empty means everyone.
 *
 * Until a company is chosen the fields stand in their place, greyed.
 *
 * bf9cab9e — THE WORDS OF THE GROUPS ARE ATTENDANCE'S OWN (`attendanceWorkflow.groups`), and each group ends with the line that says whom it
 * matches. The line has the space of the longest sentence it can say of an empty group, so a first choice moves nothing.
 */
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui';
import { SameSpace } from '@/components/ui/same-space';
import { PagedSearchBox, PagedSearchPager, usePagedSearch, type SearchAnswer } from '@/components/paged-search';
import { visibleHorizontalBounds } from '@/components/ui/anchored-panel';
import { useFitToView } from '@/components/ui/fit-to-view';
import { typeHelpCls, typeLabelCls } from '@/components/ui/section-card';
import type { LeaveWorkflowValue, LeaveWorkflowValueKey, LeaveWorkflowValuePage } from '@/core/leave-workflow-values';
import { LEAVE_WORKFLOW_GROUP_LIMIT, foreignValuesToRemove, leaveWorkflowEligibilityOf, leaveWorkflowGroupIsEmpty, leaveWorkflowGroups, type LeaveWorkflowEligibility, type LeaveWorkflowField, type LeaveWorkflowGroup, type LeaveWorkflowReach } from '@/lib/leave-workflow-order';
import { cn } from '@/lib/utils';
import type { checkLeaveWorkflowValuesAction, searchLeaveWorkflowCompaniesAction, searchLeaveWorkflowValuesAction } from './actions';
import { WHO_MAIN_FIELDS, WHO_MORE_FIELDS } from './who-fields';

export type ReachDraft = { allCompanies: boolean; companyIds: string[]; groups: { key: string; values: LeaveWorkflowGroup }[] };
export type ReachActions = { companies: typeof searchLeaveWorkflowCompaniesAction; values: typeof searchLeaveWorkflowValuesAction; check: typeof checkLeaveWorkflowValuesAction };
type NamedValue = Pick<LeaveWorkflowValue, 'label' | 'code'>;

const COMPANY = 'company';
type Field = LeaveWorkflowField | typeof COMPANY;
const valueKey = (field: string, value: string) => `${field}:${value}`;

export const reachDraftOf = (reach: { allCompanies: boolean; companyIds: readonly string[]; eligibility: LeaveWorkflowEligibility }): ReachDraft => ({
  allCompanies: reach.allCompanies, companyIds: [...reach.companyIds], groups: leaveWorkflowGroups(reach.eligibility).map((values, index) => ({ key: `group-${index}`, values })),
});
export const reachOf = (draft: ReachDraft) => ({
  allCompanies: draft.allCompanies, companyIds: draft.allCompanies ? [] : draft.companyIds, eligibility: leaveWorkflowEligibilityOf(draft.groups.map((group) => group.values)),
});
const chosenValues = (draft: ReachDraft): string[] =>
  draft.groups.flatMap(({ values }) => Object.entries(values).flatMap(([field, ids]) => (ids ?? []).map((id) => valueKey(field, id))));

/**
 * Everything the section needs beside the draft: names learnt from the lists, and the values that no chosen company has. `checkFirst`:
 * the form opened with other companies than its values were chosen for, as a copy can. `held`: what the workflow being edited has stored.
 */
export function useReach(draft: ReachDraft, loaded: Record<string, LeaveWorkflowValue>, companies: readonly { id: string; name: string }[], check: ReachActions['check'], checkFirst: boolean, held: LeaveWorkflowReach | null) {
  const [names, setNames] = useState<ReadonlyMap<string, NamedValue>>(() => new Map<string, NamedValue>([
    ...Object.entries(loaded), ...companies.map(({ id, name }) => [valueKey(COMPANY, id), { label: name, code: null }] as const),
  ]));
  const learn = useCallback((field: Field, row: LeaveWorkflowValue) => setNames((now) => new Map(now).set(valueKey(field, row.value), row)), []);
  const [foreign, setForeign] = useState<ReadonlySet<string>>(new Set());
  const mark = useCallback((values: readonly { field: string; value: string }[]) => setForeign(new Set(values.map(({ field, value }) => valueKey(field, value)))), []);

  // Asked when the companies change, not when a value does: a value is chosen from a list of what they use.
  const reach = JSON.stringify([draft.allCompanies, [...draft.companyIds].sort()]);
  const latest = useRef(draft);
  useEffect(() => { latest.current = draft; });
  const asOpened = useRef(!checkFirst);
  const stored = useRef(held);
  useEffect(() => {
    if (asOpened.current) { asOpened.current = false; return; }
    const now = latest.current;
    if ((!now.allCompanies && now.companyIds.length === 0) || chosenValues(now).length === 0) return;
    let current = true;
    void (async () => {
      try {
        const answer = await check(reachOf({ ...now, groups: now.groups.filter((group) => !leaveWorkflowGroupIsEmpty(group.values)) }));
        if (current && answer.ok) mark(foreignValuesToRemove(answer.value, stored.current, now));
      } catch { /* The save asks the same question. */ }
    })();
    return () => { current = false; };
  }, [reach, check, mark]);

  const chosen = new Set(chosenValues(draft));
  const left = new Set([...foreign].filter((key) => chosen.has(key)));
  const noCompany = !draft.allCompanies && draft.companyIds.length === 0;
  const emptyGroup = draft.groups.length > 1 && draft.groups.some((group) => leaveWorkflowGroupIsEmpty(group.values));
  return { names, learn, foreign: left, mark, ready: !noCompany && !emptyGroup && left.size === 0 };
}
export type Reach = ReturnType<typeof useReach>;

export function WhoItAppliesTo({ draft, onChange, reach, everyCompany, actions }: {
  draft: ReachDraft; onChange: (next: ReachDraft) => void; reach: Reach; everyCompany: boolean; actions: ReachActions;
}) {
  const t = useTranslations('leaveApprovalTemplates.workflows.who');
  const groupWords = useTranslations('attendanceWorkflow.groups');
  const root = useId();
  const added = useRef(0);
  const focus = useRef<string | null>(null);
  const [said, setSaid] = useState('');
  useEffect(() => {
    if (!focus.current) return;
    document.getElementById(focus.current)?.focus();
    focus.current = null;
  }, [draft.groups]);
  const off = !draft.allCompanies && draft.companyIds.length === 0;
  const companyKey = draft.companyIds.join(',');
  const searchValues = useCallback((field: LeaveWorkflowField) => (input: { search: string; after: LeaveWorkflowValueKey | null }) =>
    actions.values({ ...input, field, allCompanies: draft.allCompanies, companyIds: draft.allCompanies || !companyKey ? [] : companyKey.split(',') }), [actions, draft.allCompanies, companyKey]);
  const setGroups = (groups: ReachDraft['groups'], say: string, to: string) => { focus.current = `${root}${to}`; setSaid(say); onChange({ ...draft, groups }); };

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <ValuePicker field={COMPANY} number={1} label={t('company')} required value={draft.companyIds} names={reach.names} learn={reach.learn} empty={t('searchCompanies')}
          off={draft.allCompanies ? t('allCompanies') : null} search={actions.companies} onChange={(companyIds) => onChange({ ...draft, companyIds })} />
        <label className={cn('flex min-h-11 w-fit items-center gap-3 text-sm', everyCompany ? 'cursor-pointer' : 'text-muted-foreground')}>
          <input type="checkbox" className="size-4 shrink-0" checked={draft.allCompanies} disabled={!everyCompany} aria-describedby={`${root}all-help`}
            onChange={(e) => onChange({ ...draft, allCompanies: e.target.checked })} />
          <span>{t('allCompanies')}<span id={`${root}all-help`} className={cn('block', typeHelpCls)}>{everyCompany ? t('allCompaniesHelp') : t('allCompaniesNotYours')}</span></span>
        </label>
      </div>
      <div className="space-y-3">
        <p className="text-sm"><StepNumber of={2} /><span className="font-medium">{t('eligibility')}</span> <span className="text-muted-foreground">{groupWords('help')}</span></p>
        {draft.groups.map((group, index) => (
          <div key={group.key} className="space-y-3">
            {index > 0 && (
              <p className="flex items-center gap-3 text-xs font-semibold uppercase tracking-wide text-primary">
                <span aria-hidden="true" className="h-px flex-1 bg-border" />{groupWords('or')}<span aria-hidden="true" className="h-px flex-1 bg-border" />
              </p>
            )}
            <EligibilityGroup id={`${root}${group.key}`} number={index + 1} values={group.values} off={off ? t('companyFirst') : null} reach={reach} searchValues={searchValues}
              alone={draft.groups.length === 1}
              onChange={(values) => onChange({ ...draft, groups: draft.groups.map((one) => (one.key === group.key ? { ...one, values } : one)) })}
              onRemove={index === 0 ? null : () => setGroups(draft.groups.filter((one) => one.key !== group.key), t('groupRemoved', { number: index + 1 }), 'add')} />
          </div>
        ))}
        <Button type="button" id={`${root}add`} variant="outline" className="min-h-11 border-dashed" disabled={off || draft.groups.length >= LEAVE_WORKFLOW_GROUP_LIMIT}
          onClick={() => {
            const key = `group-new-${++added.current}`;
            setGroups([...draft.groups, { key, values: {} }], t('groupAdded', { number: draft.groups.length + 1 }), key);
          }}>
          {groupWords('add')}
        </Button>
        <p className="sr-only" aria-live="polite">{said}</p>
      </div>
    </div>
  );
}

function EligibilityGroup({ id, number, values, off, reach, searchValues, alone, onChange, onRemove }: {
  id: string; number: number; values: LeaveWorkflowGroup; off: string | null; reach: Reach; alone: boolean;
  searchValues: (field: LeaveWorkflowField) => (input: { search: string; after: LeaveWorkflowValueKey | null }) => Promise<SearchAnswer<LeaveWorkflowValuePage>>;
  onChange: (values: LeaveWorkflowGroup) => void; onRemove: (() => void) | null;
}) {
  const t = useTranslations('leaveApprovalTemplates.workflows.who');
  const words = useTranslations('attendanceWorkflow');
  const groupWords = useTranslations('attendanceWorkflow.groups');
  const format = useFormatter();
  const nameOf = useValueName(reach.names);
  const filled = WHO_MORE_FIELDS.filter(([field]) => values[field]?.length).length;
  // Open by itself when it holds something; after that HR opens and closes it.
  const [open, setOpen] = useState(filled > 0);
  const conditions = [...WHO_MAIN_FIELDS, ...WHO_MORE_FIELDS].flatMap(([field, word]) => (values[field]?.length ? [groupWords('condition', {
    field: word ? words(word) : t('employee'), values: format.list(values[field].map((one) => nameOf(field, one).label), { type: 'disjunction' }),
  })] : []));
  const matches = conditions.length ? groupWords('summary', { conditions: format.list(conditions, { type: 'conjunction' }) }) : groupWords('everyone');
  const unfinished = !alone && conditions.length === 0;
  const moreWords = (what: string) => <>{groupWords('more')} <span className="font-normal text-muted-foreground">({what})</span></>;
  const picker = ([field, word]: (typeof WHO_MAIN_FIELDS)[number] | (typeof WHO_MORE_FIELDS)[number]) => (
    <FieldPicker key={field} field={field} label={word ? words(word) : t('employees')} value={values[field] ?? NONE} off={off} reach={reach} searchValues={searchValues}
      onChange={(next) => { const rest = { ...values }; if (next.length) rest[field] = next; else delete rest[field]; onChange(rest); }} />
  );
  return (
    <section id={id} tabIndex={-1} aria-labelledby={`${id}-title`} className="space-y-4 rounded-xl border border-border p-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-4">
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-2">
        <h3 id={`${id}-title`} className="text-sm font-semibold">{groupWords('groupNumber', { number })}</h3>
        {onRemove && <Button type="button" variant="outline" className="min-h-11" aria-label={groupWords('remove', { number })} onClick={onRemove}>{t('removeGroup')}</Button>}
      </div>
      <div className="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3">{WHO_MAIN_FIELDS.map(picker)}</div>
      <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary className="min-h-11 cursor-pointer content-center text-sm font-medium">
          {/* The list of the eight names keeps its lines once something is set, so the fields under it stay where they are. */}
          <span className="inline-block max-w-[calc(100%-1.5rem)]">
            <SameSpace show={filled ? 'set' : 'names'} options={[{ key: 'names', text: moreWords(format.list(WHO_MORE_FIELDS.map(([, word]) => words(word)), { type: 'unit' })) }, { key: 'set', text: moreWords(groupWords('moreSet', { count: filled })) }]} />
          </span>
        </summary>
        <div className="mt-2 grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">{WHO_MORE_FIELDS.map(picker)}</div>
      </details>
      <p aria-live="polite" data-matches className={cn('rounded-md bg-muted px-3 py-2 text-sm', unfinished && 'font-medium text-amber-800 dark:text-amber-300')}>
        <SameSpace show={unfinished ? 'unfinished' : 'matches'} options={[{ key: 'matches', text: matches }, { key: 'unfinished', text: t('groupEmpty') }]} />
      </p>
    </section>
  );
}
const NONE: string[] = [];
/** What a chosen value is called: an employment type by its translation, everything else by the name the form learnt. */
function useValueName(names: ReadonlyMap<string, NamedValue>): (field: Field, value: string) => NamedValue {
  const t = useTranslations('leaveApprovalTemplates.workflows.who');
  const types = useTranslations('org.types');
  return (field, value) => (field === 'employmentTypes' ? { label: types.has(value) ? types(value) : value, code: null } : names.get(valueKey(field, value)) ?? { label: t('unavailable'), code: null });
}
/** The two steps of this section, companies first. A screen reader has the order from the page itself. */
const StepNumber = ({ of }: { of: number }) => <span aria-hidden="true">{of}. </span>;

/** One eligibility field: its own search keeps its identity while the companies stay the same. */
function FieldPicker({ field, searchValues, reach, ...rest }: {
  field: LeaveWorkflowField; label: string; value: string[]; off: string | null; reach: Reach; onChange: (value: string[]) => void;
  searchValues: Parameters<typeof EligibilityGroup>[0]['searchValues'];
}) {
  const t = useTranslations('leaveApprovalTemplates.workflows.who');
  const search = useMemo(() => searchValues(field), [searchValues, field]);
  return <ValuePicker {...rest} field={field} names={reach.names} learn={reach.learn} foreign={reach.foreign} empty={t('all')} search={search} />;
}

/** The list is wider than a narrow field. Under a field at the right it moves left, so that it ends inside the page. */
function useInsideSideways(open: boolean, panel: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const el = panel.current;
    if (!open || !el) return;
    const place = () => {
      el.style.left = '';
      const box = el.getBoundingClientRect(), seen = visibleHorizontalBounds(el), over = Math.min(box.right - seen.right + 8, box.left - seen.left - 8);
      if (over > 0) el.style.left = `${-over}px`;
    };
    place();
    window.addEventListener('resize', place, { passive: true });
    return () => window.removeEventListener('resize', place);
  }, [open, panel]);
}

/**
 * Several values, as chips in a box, and the list they come from under it. The list is a page of the server's search. Choosing keeps the
 * list open; Escape, a press elsewhere or the arrow closes it, and the focus is back on the box.
 */
function ValuePicker({ field, number, label, required = false, value, names, learn, foreign, empty, off, search, onChange }: {
  field: Field; number?: number; label: string; required?: boolean; value: string[]; names: ReadonlyMap<string, NamedValue>; learn: (field: Field, row: LeaveWorkflowValue) => void;
  foreign?: ReadonlySet<string>;
  /** What the box says while nothing is chosen. */
  empty: string;
  /** Why it cannot be used now, which it then says instead. */
  off: string | null;
  search: (input: { search: string; after: LeaveWorkflowValueKey | null }) => Promise<SearchAnswer<LeaveWorkflowValuePage>>;
  onChange: (value: string[]) => void;
}) {
  const t = useTranslations('leaveApprovalTemplates.workflows.who');
  const types = useTranslations('org.types');
  const valueName = useValueName(names);
  const id = useId();
  const root = useRef<HTMLDivElement>(null), panel = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null);
  const [wanted, setOpen] = useState(false);
  const [openedAt, setOpenedAt] = useState(0);
  const open = wanted && off === null;
  const list = usePagedSearch<LeaveWorkflowValue, LeaveWorkflowValueKey>(search, open);
  useFitToView(open, panel, list.rows.length);
  useInsideSideways(open, panel);
  useEffect(() => {
    if (!open) return;
    document.getElementById(`${id}search`)?.focus();
    const outside = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', outside);
    return () => document.removeEventListener('mousedown', outside);
  }, [open, id]);

  const codeOf = (one: string) => (field === 'employeeIds' ? valueName(field, one).code : null);
  const nameOf = (one: string): string => { const code = codeOf(one), { label: name } = valueName(field, one); return code ? `${name} (${code})` : name; };
  const chosen = new Set(value);
  const stray = value.filter((one) => foreign?.has(valueKey(field, one)));
  const remove = (one: string) => { onChange(value.filter((other) => other !== one)); trigger.current?.focus(); };
  return (
    <div ref={root} role="group" aria-labelledby={`${id}label`} className="relative min-w-0"
      onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); setOpen(false); trigger.current?.focus(); } }}
      onBlur={(e) => { if (e.relatedTarget && !root.current?.contains(e.relatedTarget as Node)) setOpen(false); }}>
      <span id={`${id}label`} className={cn('block', typeLabelCls)}>{number && <StepNumber of={number} />}{label}{required && <span aria-hidden="true"> *</span>}</span>
      <div className={cn('flex min-h-11 w-full items-center gap-1.5 rounded-lg border px-2 py-1 text-sm', off !== null ? 'border-dashed border-border bg-muted text-muted-foreground' : 'border-input bg-background', stray.length > 0 && 'border-destructive')}>
        {/* The arrow has its own place beside the values. A value of a narrow field may take two small lines in the height of one, so the
            first one moves nothing. */}
        {value.length > 0 && (
          <div className="flex min-w-0 flex-wrap gap-1.5">
            {value.map((one) => {
              const name = nameOf(one), code = codeOf(one), bad = stray.includes(one);
              return (
                <span key={one} data-stray={bad || undefined} className={cn('inline-flex min-w-0 max-w-full items-center rounded-full bg-muted pl-3 text-foreground', bad && 'bg-red-50 text-red-900 ring-1 ring-destructive dark:bg-red-950 dark:text-red-100', off !== null && !bad && 'opacity-60')}>
                  <span className={cn('min-w-0 break-words', field === COMPANY ? 'py-1' : 'text-xs leading-4')}>
                    {/* An employee number is not broken at its dash. */}
                    {code ? <>{valueName(field, one).label} <span className="inline-block max-w-full">({code})</span></> : name}
                  </span>
                  <button type="button" className="grid size-8 shrink-0 place-items-center rounded-full hover:bg-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" disabled={off !== null && !bad}
                    aria-label={t('remove', { name })} onClick={() => remove(one)}><span aria-hidden="true">×</span></button>
                </span>
              );
            })}
          </div>
        )}
        <button ref={trigger} type="button" disabled={off !== null} aria-expanded={open} aria-controls={open ? `${id}panel` : undefined} aria-labelledby={`${id}label ${id}now`}
          aria-describedby={stray.length ? `${id}stray` : undefined} onClick={() => { setOpenedAt(root.current?.offsetHeight ?? 0); setOpen(!open); }}
          className={cn(value.length === 0 ? 'min-w-0' : field === COMPANY ? 'min-w-11 sm:min-w-48' : 'min-w-11', 'flex min-h-9 flex-1 items-center justify-between self-stretch gap-2 rounded-md px-2 text-left text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed')}>
          {/* Beside values the words are for screen readers, but for the company's on a wide page. */}
          <span id={`${id}now`} className={cn('min-w-0', value.length === 0 ? off !== null && field !== COMPANY && 'break-words text-xs' : field === COMPANY ? 'truncate max-sm:sr-only' : 'sr-only')}>
            {off ?? (value.length === 0 || field === COMPANY ? empty : t('addMore'))}
          </span>
          <ChevronDown aria-hidden="true" className="ml-auto size-4 shrink-0" />
        </button>
      </div>
      {stray.length > 0 && <p id={`${id}stray`} className="mt-1 text-sm font-medium text-destructive">{t('stray', { count: stray.length })}</p>}
      {open && (
        // As tall as the field was when its list opened: the list stays under the hand while the values take another line.
        <div className="pointer-events-none absolute inset-x-0 top-0" style={{ height: openedAt }}>
          <div ref={panel} id={`${id}panel`} role="group" aria-label={label} className="pointer-events-auto absolute left-0 top-full z-50 mt-1 w-full min-w-[min(20rem,85vw)] rounded-lg border border-border bg-popover text-popover-foreground shadow-lg"
            onKeyDown={(e) => { if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault(); }}>
            <div className="p-2"><PagedSearchBox id={`${id}search`} list={list} label={t('searchIn', { field: label })} placeholder={t('search')} className="min-h-11" /></div>
            <ul aria-label={label} aria-busy={list.busy} className="h-56 overflow-y-auto border-t border-border p-1">
              {list.rows.map((row) => {
                const on = chosen.has(row.value);
                return (
                  <li key={row.value}>
                    <button type="button" role="checkbox" aria-checked={on} className="flex min-h-11 w-full items-center gap-3 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      onClick={() => { learn(field, row); onChange(on ? value.filter((one) => one !== row.value) : [...value, row.value]); }}>
                      <Tick on={on} />
                      <span className="min-w-0 break-words">{field === 'employmentTypes' && types.has(row.value) ? types(row.value) : row.label}{row.code && <span className="block text-xs text-muted-foreground">{row.code}</span>}</span>
                    </button>
                  </li>
                );
              })}
              {list.page && list.rows.length === 0 && <li className="px-3 py-6 text-center text-sm text-muted-foreground">{t('nothing')}</li>}
            </ul>
            <PagedSearchPager list={list} className="h-11 border-t border-border px-3" />
          </div>
        </div>
      )}
    </div>
  );
}
const Tick = ({ on }: { on: boolean }): ReactNode => (
  <svg aria-hidden="true" viewBox="0 0 16 16" className={cn('size-4 shrink-0 fill-none stroke-current', on && 'text-primary')}>
    <rect x="1" y="1" width="14" height="14" rx="3" />{on && <path d="m4 8 3 3 5-6" strokeWidth="2" />}
  </svg>
);
