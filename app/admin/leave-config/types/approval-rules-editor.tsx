'use client';
/**
 * d2736b4c part 2 — leave type tab 5 "Who approves it": the leave type's priority rules.
 *
 * Priority | Who it applies to | Days | Template, checked from the lowest priority number; the first rule that fits the
 * employee and the length of the request decides the template. "Everyone else" (the tenant's default template, else
 * the built-in Direct Superior → HR Admin) is the last line and cannot be removed. Who a rule applies to is edited
 * with the Attendance approval workflow's own OR-group editor (one component, two mount points), plus Grade group.
 *
 * Before the tenant's one-off conversion the tab shows the current read-out and the conversion card instead: the
 * old assignments keep deciding until the conversion has replayed every employee and found no difference.
 *
 * The list is saved whole (`saveLeaveTypeApprovalRulesAction`), with the versions it was loaded at; the service
 * refuses a stale list, and a company-scoped administrator can change only rules all of whose companies they look
 * after (the other rows are shown locked). The checks below are the service's own (lib/leave-approval-rules.ts), run
 * here first so a problem is named before the round trip.
 *
 * 3ac01b97 (owner-approved plan) — ON THE LEAVE TYPE'S TAB 5 THE LIST IS SAVED BY THE TAB'S ONE SAVE. The editor takes
 * part in the tab's save bar (tab-save.tsx `useTabSaveCard`): it reports whether the list changed, runs the same
 * checks when Save is pressed, and hands over the same list and versions, which `saveLeaveTypeTabAction` saves through
 * the same service in the tab's one transaction (with the per-date approval card when that changed too). Its own Save
 * and Discard show only where no tab bar owns saving. Add rule and Remove still edit the list immediately.
 */
import { useMemo, useRef, useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useFormatter, useTranslations } from 'next-intl';
import { Badge, Button, inputCls, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { ChipMultiSelect } from '@/components/ui/chip-multi-select';
import { attendanceWorkflowCriteriaFields } from '@/lib/attendance-workflow';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import {
  LeaveRuleError,
  leaveRuleGroups,
  nextLeaveRulePriority,
  validateLeaveRuleList,
  type LeaveRuleCriteria,
  type LeaveRuleCriteriaGroup,
  type LeaveRuleDraft,
  type LeaveRuleProblemCode,
} from '@/lib/leave-approval-rules';
import type { ApprovalTemplatePreview } from '@/core/leave';
import { AssignmentGroupsEditor, type AssignmentField } from '../../attendance/approval-workflow/assignment-groups';
import type { CriteriaEmployee } from '../../attendance/approval-workflow/employee-criteria-picker';
import { ApprovalPreviewResult } from '../approval-chains/template-preview';
import type { ApprovalPreviewLabels } from '../approval-chains/labels';
import {
  convertLeaveApprovalAssignmentsAction,
  saveLeaveTypeApprovalRulesAction,
  searchLeaveRuleEmployeesAction,
  previewLeaveTypeApprovalAction,
} from './approval-rules-actions';
import { useTabSaveCard } from './tab-save';

type Option = { id: string; name: string };
/** A saved rule as the page hands it over. */
export type LeaveRuleRowData = Omit<LeaveRuleDraft, 'lineageId'> & { lineageId: string; version: number };
export type LeaveRuleTemplateOption = { id: string; name: string; summary: string; active: boolean; isTenantDefault: boolean };
/** Everything tab 5 needs that is the same for every leave type: read once for the page. */
export type ApprovalRulesEditorData = {
  active: boolean;
  adminCompanyIds: string[];
  companies: Option[];
  departments: Option[];
  businessUnits: Option[];
  grades: Option[];
  gradeGroups: Option[];
  positions: Option[];
  divisions: Option[];
  profileFields: Record<string, Option[]>;
  templates: LeaveRuleTemplateOption[];
  employees: CriteriaEmployee[];
  /** The built-in chain in words ("Direct Superior → HR Admin"), used when there is no default template. */
  fallbackSummary: string;
  previewLabels: ApprovalPreviewLabels;
};

type Row = { key: number; lineageId: string | null; priority: string; companyIds: string[]; criteria: LeaveRuleCriteria; minDays: string; maxDays: string; templateId: string };
const toRow = (r: LeaveRuleRowData, key: number): Row => ({
  key, lineageId: r.lineageId, priority: String(r.priority), companyIds: [...r.companyIds], criteria: r.criteria,
  minDays: r.minDays === null ? '' : String(r.minDays), maxDays: r.maxDays === null ? '' : String(r.maxDays), templateId: r.templateId,
});
const whole = (value: string): number | null | string => (value.trim() === '' ? null : /^\d+$/.test(value.trim()) ? Number(value.trim()) : value);
/** The list as the service receives it, in priority order. Text that is not a whole number is passed through so
 *  the shared check names the problem. */
const toDrafts = (rows: Row[]) => rows.map((r) => ({
  lineageId: r.lineageId, priority: whole(r.priority) ?? r.priority, companyIds: r.companyIds, criteria: r.criteria,
  minDays: whole(r.minDays), maxDays: whole(r.maxDays), templateId: r.templateId,
}));

export function LeaveTypeApprovalRules({ leaveTypeId, rules, data, readout }: {
  leaveTypeId: string;
  rules: LeaveRuleRowData[];
  data: ApprovalRulesEditorData;
  /** The pre-conversion read-out (server-composed), shown until the conversion. */
  readout?: ReactNode;
}) {
  if (!data.active) return <>{readout}<ConversionCard /></>;
  return <RulesEditor leaveTypeId={leaveTypeId} rules={rules} data={data} />;
}

function RulesEditor({ leaveTypeId, rules, data }: { leaveTypeId: string; rules: LeaveRuleRowData[]; data: ApprovalRulesEditorData }) {
  const t = useTranslations('leaveApprovalRules');
  const errors = useTranslations('leaveApprovalRules.errors');
  const choices = useTranslations('admin.leave');
  const g = useTranslations('attendanceWorkflow.groups');
  const aw = useTranslations('attendanceWorkflow');
  const employmentTypeLabel = useTranslations('people.wizard.employmentType');
  const format = useFormatter();
  const router = useRouter();

  // The loaded list. A save refreshes the page; new versions arrive as new props and reset the editor.
  const signature = rules.map((r) => `${r.lineageId}:${r.version}`).join(',');
  const initial = () => [...rules].sort((a, b) => a.priority - b.priority).map(toRow);
  const [loaded, setLoaded] = useState(signature);
  const [rows, setRows] = useState<Row[]>(initial);
  const [nextKey, setNextKey] = useState(rules.length);
  const [editing, setEditing] = useState<number | null>(null);
  const [problem, setProblem] = useState<{ code: LeaveRuleProblemCode | 'failed'; row: number | null; text: string } | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  // 3ac01b97 — the list the tab's Save just stored, until the page brings it back with its new versions.
  const [savedList, setSavedList] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  if (signature !== loaded) {
    setLoaded(signature);
    setRows(initial());
    setEditing(null);
    setSavedList(null);
  }

  const admin = useMemo(() => new Set(data.adminCompanyIds), [data.adminCompanyIds]);
  const companyName = useMemo(() => new Map(data.companies.map((c) => [c.id, c.name])), [data.companies]);
  const templateById = useMemo(() => new Map(data.templates.map((x) => [x.id, x])), [data.templates]);
  const defaultTemplate = data.templates.find((x) => x.isTenantDefault && x.active) ?? null;
  const fields: AssignmentField[] = useMemo(() => {
    const base = attendanceWorkflowCriteriaFields({
      companies: data.companies, departments: data.departments, businessUnits: data.businessUnits, grades: data.grades,
      divisions: data.divisions, positions: data.positions, employees: data.employees, profileFields: data.profileFields,
    }, (key) => employmentTypeLabel(key));
    const at = base.findIndex((f) => f.key === 'gradeIds') + 1;
    return [...base.slice(0, at), { key: 'gradeGroupIds', label: 'grade', labelText: t('gradeGroup'), options: data.gradeGroups }, ...base.slice(at)];
  }, [data, employmentTypeLabel, t]);
  const known = useMemo(() => new Map(data.employees.map((e) => [e.id, e])), [data.employees]);

  const locked = (r: Row) => r.companyIds.some((id) => !admin.has(id));
  const currentList = JSON.stringify(toDrafts(rows));
  const dirty = currentList !== JSON.stringify(toDrafts(initial())) && currentList !== savedList;
  const change = (key: number, patch: Partial<Row>) => { setSaved(false); setProblem(null); setRows((old) => old.map((r) => (r.key === key ? { ...r, ...patch } : r))); };

  const valueName = (field: AssignmentField, id: string) => {
    if (field.key === 'employeeIds') { const p = known.get(id); return p ? (p.employeeCode ? `${p.employeeCode} · ${p.name}` : p.name) : aw('unavailable', { value: id }); }
    return field.options.find((o) => o.id === id)?.name ?? aw('unavailable', { value: id });
  };
  const groupSummary = (group: LeaveRuleCriteriaGroup) => {
    const conditions = fields.filter((f) => (group as Record<string, string[] | undefined>)[f.key]?.length).map((f) =>
      g('condition', { field: f.labelText ?? aw(f.label), values: format.list((group as Record<string, string[]>)[f.key].map((id) => valueName(f, id)), { type: 'disjunction' }) }));
    return conditions.length ? format.list(conditions, { type: 'conjunction' }) : null;
  };
  const whoSummary = (r: Row) => {
    const companies = format.list(r.companyIds.map((id) => companyName.get(id) ?? aw('unavailable', { value: id })), { type: 'conjunction' });
    const groups = leaveRuleGroups(r.criteria).map(groupSummary).filter((x): x is string => !!x);
    return { companies, who: groups.length ? groups.join(` ${g('or')} `) : t('everyoneInCompanies') };
  };
  const daysSummary = (r: Row) => {
    const min = r.minDays.trim(), max = r.maxDays.trim();
    if (!min && !max) return t('daysAny');
    if (min && max) return t('daysBetween', { min, max });
    return min ? t('daysFrom', { min }) : t('daysUpTo', { max });
  };
  const templateLabel = (id: string) => {
    const x = templateById.get(id);
    if (!x) return t('templateMissing');
    return x.active ? x.name : t('templateInactive', { name: x.name });
  };

  const add = () => {
    const priority = nextLeaveRulePriority(rows.map((r) => Number(r.priority)).filter(Number.isFinite));
    const key = nextKey;
    setNextKey(key + 1);
    setSaved(false);
    setProblem(null);
    const companyIds = data.companies.filter((c) => admin.has(c.id)).length === 1 ? data.companies.filter((c) => admin.has(c.id)).map((c) => c.id) : [];
    setRows((old) => [...old, { key, lineageId: null, priority: String(priority), companyIds, criteria: {}, minDays: '', maxDays: '', templateId: defaultTemplate?.id ?? '' }]);
    setEditing(key);
  };
  const remove = (key: number) => { setSaved(false); setProblem(null); setRows((old) => old.filter((r) => r.key !== key)); if (editing === key) setEditing(null); };
  const discard = () => { setRows(initial()); setEditing(null); setProblem(null); };

  const ordered = [...rows].sort((a, b) => (Number(a.priority) || 0) - (Number(b.priority) || 0));
  const save = () => {
    setSaved(false);
    // Send in priority order so a row number in a refusal is the row on screen.
    const list = toDrafts(ordered);
    try {
      validateLeaveRuleList(list);
    } catch (e) {
      if (e instanceof LeaveRuleError) { setProblem({ code: e.code, row: e.row, text: errors(e.code) }); return; }
      throw e;
    }
    start(async () => {
      try {
        const result = await saveLeaveTypeApprovalRulesAction({ leaveTypeId, rules: list, basis: rules.map((r) => ({ lineageId: r.lineageId, version: r.version })) });
        if (result.ok) { setProblem(null); setSaved(true); setEditing(null); redrawPageKeepingFrame(router); }
        else setProblem({ code: result.code, row: result.row, text: result.error });
      } catch {
        setProblem({ code: 'failed', row: null, text: errors('failed') });
      }
    });
  };

  // 3ac01b97 — inside the leave type's tab the bar owns Save: the same checks, the same list, the same versions.
  const inBar = useTabSaveCard({
    dirty,
    element: rootRef,
    collect: () => {
      const list = toDrafts(ordered);
      try {
        validateLeaveRuleList(list);
      } catch (e) {
        if (e instanceof LeaveRuleError) {
          setProblem({ code: e.code, row: e.row, text: errors(e.code) });
          return { refused: true };
        }
        throw e;
      }
      return { card: { kind: 'approvalRules', rules: list, basis: rules.map((r) => ({ lineageId: r.lineageId, version: r.version })) } };
    },
    saved: () => {
      setProblem(null);
      setSaved(true);
      setEditing(null);
      setSavedList(currentList);
    },
    showProblem: (p) =>
      setProblem(p ? { code: (p.code as LeaveRuleProblemCode | 'failed' | undefined) ?? 'failed', row: p.row ?? null, text: p.message ?? errors('failed') } : null),
  });

  const edited = editing === null ? null : rows.find((r) => r.key === editing) ?? null;
  const myCompanies = data.companies.filter((c) => admin.has(c.id));
  return (
    <div ref={rootRef} className="space-y-4">
      <p className="text-sm text-muted-foreground">{t('help')}</p>
      <div className={tableWrapCls}>
        <table className="w-full text-sm">
          <thead className={theadCls}>
            <tr>
              <th scope="col" className={thCls}>{t('priority')}</th>
              <th scope="col" className={thCls}>{t('appliesTo')}</th>
              <th scope="col" className={thCls}>{t('days')}</th>
              <th scope="col" className={thCls}>{t('template')}</th>
              <th scope="col" className={thCls}><span className="sr-only">{t('actions')}</span></th>
            </tr>
          </thead>
          <tbody className={tbodyCls}>
            {ordered.length === 0 && (
              <tr><td colSpan={5} className="px-3 py-3 text-muted-foreground">{t('noRules')}</td></tr>
            )}
            {ordered.map((r, index) => {
              const who = whoSummary(r), isLocked = locked(r);
              const flagged = problem?.row === index + 1;
              return (
                <tr key={r.key} className={flagged ? 'bg-destructive/5' : editing === r.key ? 'bg-muted/40' : undefined}>
                  <td className="px-3 py-2 align-top tabular-nums">{r.priority}</td>
                  <td className="px-3 py-2 align-top">
                    <p className="font-medium">{who.companies}</p>
                    <p className="text-muted-foreground">{who.who}</p>
                    {isLocked && <Badge variant="info" className="mt-1">{t('locked')}</Badge>}
                  </td>
                  <td className="px-3 py-2 align-top">{daysSummary(r)}</td>
                  <td className="px-3 py-2 align-top">
                    <p>{templateLabel(r.templateId)}</p>
                    {templateById.get(r.templateId) && <p className="text-xs text-muted-foreground">{templateById.get(r.templateId)!.summary}</p>}
                  </td>
                  <td className="px-3 py-2 text-right align-top whitespace-nowrap">
                    {!isLocked && (
                      <>
                        <Button type="button" variant="link" size="sm" aria-expanded={editing === r.key} onClick={() => setEditing(editing === r.key ? null : r.key)}>
                          {editing === r.key ? t('close') : t('edit')}
                        </Button>
                        <Button type="button" variant="link" size="sm" className="text-destructive" onClick={() => remove(r.key)}>
                          {t('remove', { priority: r.priority })}
                        </Button>
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
            <tr className="bg-muted/30">
              <td className="px-3 py-2 align-top text-muted-foreground">—</td>
              <td className="px-3 py-2 align-top"><p className="font-medium">{t('everyoneElse')}</p><p className="text-muted-foreground">{t('everyoneElseHelp')}</p></td>
              <td className="px-3 py-2 align-top">{t('daysAny')}</td>
              <td className="px-3 py-2 align-top">
                {defaultTemplate
                  ? <><p>{t('defaultTemplate', { name: defaultTemplate.name })}</p><p className="text-xs text-muted-foreground">{defaultTemplate.summary}</p></>
                  : <p>{t('builtIn', { chain: data.fallbackSummary })}</p>}
              </td>
              <td />
            </tr>
          </tbody>
        </table>
      </div>

      {edited && (
        <fieldset className="space-y-4 rounded-lg border border-border p-4" aria-label={t('editing', { priority: edited.priority })}>
          <legend className="px-1 text-sm font-semibold">{t('editing', { priority: edited.priority })}</legend>
          <div className="grid gap-4 sm:grid-cols-3">
            <label className="block space-y-1 text-sm">
              <span className="font-medium">{t('priority')}</span>
              <input className={inputCls} inputMode="numeric" value={edited.priority} onChange={(e) => change(edited.key, { priority: e.target.value })} />
              <span className="block text-xs text-muted-foreground">{t('priorityHelp')}</span>
            </label>
            <label className="block space-y-1 text-sm">
              <span className="font-medium">{t('minDays')}</span>
              <input className={inputCls} inputMode="numeric" value={edited.minDays} onChange={(e) => change(edited.key, { minDays: e.target.value })} />
            </label>
            <label className="block space-y-1 text-sm">
              <span className="font-medium">{t('maxDays')}</span>
              <input className={inputCls} inputMode="numeric" value={edited.maxDays} onChange={(e) => change(edited.key, { maxDays: e.target.value })} />
            </label>
          </div>
          <p className="text-xs text-muted-foreground">{t('daysHelp')}</p>
          <ChipMultiSelect key={`companies-${edited.key}`} name={`companies-${edited.key}`} label={t('companies')}
            options={myCompanies.map((c) => ({ value: c.id, label: c.name }))} defaultSelected={edited.companyIds}
            addPlaceholder={choices('eligibilityChipAddPlaceholder')} removeLabelFor={(value) => choices('chipRemoveAria', { name: value })}
            searchPlaceholder={choices('adjustmentsSearchPlaceholder')} selectAllLabel={choices('adjustmentsSelectAll')} clearAllLabel={choices('adjustmentsDeselectAll')}
            onSelectionChange={(companyIds) => change(edited.key, { companyIds })} />
          <div className="space-y-2">
            <p className="text-sm font-medium">{t('appliesTo')}</p>
            <AssignmentGroupsEditor key={`criteria-${edited.key}`} criteria={edited.criteria} fields={fields} employees={data.employees}
              companyIds={edited.companyIds.length ? edited.companyIds : myCompanies.map((c) => c.id)}
              onChange={(criteria) => change(edited.key, { criteria: criteria as LeaveRuleCriteria })} search={searchLeaveRuleEmployeesAction} />
          </div>
          <label className="block max-w-xl space-y-1 text-sm">
            <span className="font-medium">{t('template')}</span>
            <select className={inputCls} value={edited.templateId} onChange={(e) => change(edited.key, { templateId: e.target.value })}>
              <option value="">{t('templatePlaceholder')}</option>
              {data.templates.filter((x) => x.active || x.id === edited.templateId).map((x) => (
                <option key={x.id} value={x.id}>{x.active ? x.name : t('templateInactive', { name: x.name })}</option>
              ))}
            </select>
            {templateById.get(edited.templateId) && <span className="block text-xs text-muted-foreground">{templateById.get(edited.templateId)!.summary}</span>}
          </label>
        </fieldset>
      )}

      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {problem.row !== null ? t('rowProblem', { row: problem.row, problem: problem.text }) : problem.text}
        </p>
      )}
      {!inBar && saved && !dirty && <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">{t('saved')}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="secondary" onClick={add} disabled={pending}>{t('addRule')}</Button>
        {!inBar && <Button type="button" onClick={save} disabled={!dirty || pending} aria-busy={pending}>{pending ? t('saving') : t('save')}</Button>}
        {!inBar && dirty && <Button type="button" variant="ghost" onClick={discard} disabled={pending}>{t('discard')}</Button>}
        {!inBar && dirty && <span className="text-xs text-muted-foreground">{t('unsaved')}</span>}
      </div>

      <TestEmployee leaveTypeId={leaveTypeId} companyIds={myCompanies.map((c) => c.id)} labels={data.previewLabels} templateName={(id) => templateById.get(id)?.name ?? null} />
    </div>
  );
}

/** "Test an employee": which line decides for one real employee and a number of days, and the chain it gives them.
 *  It reads the SAVED rules through the submission path's own resolver. */
function TestEmployee({ leaveTypeId, companyIds, labels, templateName }: {
  leaveTypeId: string; companyIds: string[]; labels: ApprovalPreviewLabels; templateName: (id: string) => string | null;
}) {
  const t = useTranslations('leaveApprovalRules.test');
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<CriteriaEmployee[]>([]);
  const [chosen, setChosen] = useState<CriteriaEmployee | null>(null);
  const [days, setDays] = useState('1');
  const [result, setResult] = useState<{ source: string; ruleId: string | null; templateId: string | null; preview: ApprovalTemplatePreview } | null | undefined>(undefined);
  const [error, setError] = useState('');
  const [pending, start] = useTransition();
  const search = () => start(async () => {
    setError('');
    try {
      const r = await searchLeaveRuleEmployeesAction({ companyIds, query, after: null });
      if (r.ok) setFound(r.value.rows); else { setFound([]); setError(r.error); }
    } catch { setError(t('failed')); }
  });
  const run = () => {
    if (!chosen) return;
    const n = Number(days);
    start(async () => {
      setError('');
      try {
        const r = await previewLeaveTypeApprovalAction({ employmentId: chosen.id, leaveTypeId, days: n });
        if (r.ok) setResult(r.result); else { setResult(undefined); setError(r.error); }
      } catch { setError(t('failed')); }
    });
  };
  const decidedBy = (r: NonNullable<typeof result>) => {
    const name = r.templateId ? templateName(r.templateId) : null;
    if (r.ruleId && name) return t('byRule', { name });
    if (r.source === 'tenant-default' && name) return t('byDefault', { name });
    if (r.source === 'fallback') return t('byBuiltIn');
    return name ? t('byTemplate', { name }) : t('byOld');
  };
  return (
    <section className="space-y-3 rounded-lg border border-border p-4" aria-labelledby={`test-${leaveTypeId}`}>
      <h3 id={`test-${leaveTypeId}`} className="font-semibold">{t('title')}</h3>
      <p className="text-xs text-muted-foreground">{t('help')}</p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="block w-full max-w-sm space-y-1 text-sm">
          <span className="font-medium">{t('employee')}</span>
          <span className="flex gap-2">
            <input type="search" className={inputCls} value={query} maxLength={100} placeholder={t('searchPlaceholder')}
              onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); search(); } }} />
            <Button type="button" variant="outline" onClick={search} disabled={pending || companyIds.length === 0}>{t('search')}</Button>
          </span>
        </label>
        <label className="block w-28 space-y-1 text-sm">
          <span className="font-medium">{t('days')}</span>
          <input className={inputCls} inputMode="decimal" value={days} onChange={(e) => setDays(e.target.value)} />
        </label>
        <Button type="button" onClick={run} disabled={!chosen || pending || !(Number(days) >= 0)} aria-busy={pending}>{t('run')}</Button>
      </div>
      {found.length > 0 && !chosen && (
        <ul className="max-h-56 space-y-1 overflow-y-auto text-sm" aria-label={t('results')}>
          {found.map((p) => (
            <li key={p.id}>
              <Button type="button" variant="link" size="sm" onClick={() => { setChosen(p); setFound([]); setResult(undefined); }}>
                {p.employeeCode ? `${p.employeeCode} · ${p.name}` : p.name}{p.company ? ` (${p.company})` : ''}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {chosen && (
        <p className="text-sm">
          {t('chosen', { name: chosen.employeeCode ? `${chosen.employeeCode} · ${chosen.name}` : chosen.name })}{' '}
          <Button type="button" variant="link" size="sm" onClick={() => { setChosen(null); setResult(undefined); }}>{t('change')}</Button>
        </p>
      )}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {result === null && <p className="text-sm text-muted-foreground">{t('none')}</p>}
      {result && (
        <div aria-live="polite" className="space-y-3">
          <p className="text-sm font-medium">{decidedBy(result)}</p>
          <ApprovalPreviewResult preview={result.preview} labels={labels} />
        </div>
      )}
    </section>
  );
}

/** Before the conversion: check it (a dry run that replays every employee) and then apply it. */
function ConversionCard() {
  const t = useTranslations('leaveApprovalRules.convert');
  const router = useRouter();
  const [report, setReport] = useState<Extract<Awaited<ReturnType<typeof convertLeaveApprovalAssignmentsAction>>, { ok: true }>['report'] | null>(null);
  const [error, setError] = useState('');
  const [pending, start] = useTransition();
  const go = (apply: boolean) => start(async () => {
    setError('');
    try {
      const r = await convertLeaveApprovalAssignmentsAction({ apply });
      if (!r.ok) { setError(r.error); return; }
      setReport(r.report);
      if (r.report.applied) redrawPageKeepingFrame(router);
    } catch { setError(t('failed')); }
  });
  return (
    <section className="space-y-3 rounded-lg border border-border p-4">
      <h3 className="font-semibold">{t('title')}</h3>
      <p className="text-sm text-muted-foreground">{t('help')}</p>
      {report && (
        <div className="space-y-1 text-sm" aria-live="polite">
          <p>{t('summary', { oldRules: report.oldRules, newRules: report.newRules, cases: report.casesChecked })}</p>
          {report.unreachable > 0 && <p>{t('unreachable', { count: report.unreachable })}</p>}
          {report.templatesCreated.length > 0 && <p>{t('templatesCreated', { names: report.templatesCreated.map((x) => x.name).join(', ') })}</p>}
          {report.differences === 0
            ? <p className="text-emerald-700 dark:text-emerald-400">{report.applied ? t('done') : t('noDifferences')}</p>
            : (
              <div className="space-y-1">
                <p className="text-destructive">{t('differences', { count: report.differences })}</p>
                <details>
                  <summary className="cursor-pointer text-xs text-muted-foreground">{t('details')}</summary>
                  <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap text-xs">{JSON.stringify(report.sample, null, 2)}</pre>
                </details>
              </div>
            )}
        </div>
      )}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={() => go(false)} disabled={pending} aria-busy={pending}>{t('check')}</Button>
        {report && !report.applied && report.differences === 0 && (
          <Button type="button" onClick={() => go(true)} disabled={pending}>{t('apply')}</Button>
        )}
      </div>
    </section>
  );
}
