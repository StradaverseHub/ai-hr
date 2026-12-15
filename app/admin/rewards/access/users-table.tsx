'use client';
import { Fragment, useEffect, useMemo, useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Button, Field, inputCls, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { Combobox, type ComboboxOption } from '@/components/ui/combobox';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import { todayInKualaLumpur } from '@/lib/hr-date';
import type { AccessUserRow } from '@/packs/rewards/access-users-model';
import { HomePill } from '../../../rewards/home/pills';
import { searchOrgEmployeesAction } from '../organisation/actions';
import { beginRewardViewAsAction } from './policy-actions';
import { markRewardAccessReviewedAction, saveRewardAccessUserAction } from './users-actions';
import { previewRewardAccessBatchAction, saveRewardAccessBatchAction } from './actions';

type FormRole = 'gr' | 'ctro' | 'hr_admin' | 'ec' | 'er_contact' | 'bu' | 'bg' | 'pbp' | 'payroll' | 'proxy';
const WHOLE_GROUP: readonly FormRole[] = ['gr', 'ctro', 'hr_admin', 'ec', 'er_contact'];
/** Granted by a holder of full set-up rights (Group Rewards, HR Admin (Rewards) or CTRO for the whole group). */
const FULL_RIGHTS: readonly FormRole[] = ['gr', 'ctro', 'hr_admin', 'er_contact'];
const ORG: readonly FormRole[] = ['bu', 'bg'];
const EXTRA_PAGES = ['review.view', 'analytics.view', 'approvals.view', 'rules.view'] as const;
/** 6b85f06a: the pills use the menu names (Team Review, Analytics, Approvals, Rules). */
const EXTRA_KEY: Record<(typeof EXTRA_PAGES)[number], string> = { 'review.view': 'review', 'analytics.view': 'analytics', 'approvals.view': 'approvals', 'rules.view': 'rules' };
const INITIALS: Record<string, string> = { bu: 'CO', bg: 'BU', proxy_bg: 'PX', gr: 'GR', ctro: 'CT', hr_admin: 'HR', ec: 'EC', pbp: 'PB', payroll: 'PY', er_contact: 'ER' };
type Person = { id: string; name: string; description: string };
type Scope = { id: string; name: string };
type Unit = Scope & { buCeoUserId: string | null; buCeoName: string | null };
type Mode = 'add' | 'edit' | 'end' | 'revoke';
type Draft = {
  key: string | null; mode: Mode; userId: string; role: FormRole | ''; wholeGroup: boolean; companyIds: string[]; unitIds: string[]; coversUserId: string;
  validFrom: string; validTo: string; status: 'active' | 'revoked'; reason: string; extraPages: string[]; legacySetupId: string | null;
  /** Company CEO / BU CEO: the company or Business Unit seat and the employee named for it (Organisation & route's record). */
  scopeId: string; employmentId: string; employeeName: string;
};
type Decide = { row: AccessUserRow; keep: boolean | null; wholeGroup: boolean; companyIds: string[]; validFrom: string; validTo: string; reason: string };
type Employee = { employmentId: string; name: string; code: string | null; grade: string | null; company: string | null };
export type AccessReviewState = { last: { on: string; by: string | null } | null; due: boolean; canReview: boolean } | null;

/** Board b47378d2 — the one user table (v42 Access › Users). Board 6b85f06a: Rewards access has one owner, this table.
 * Every Rewards role (Group Rewards, HR Admin (Rewards), CTRO, Executive Chairman, Company CEO, BU CEO, PBP, Payroll) is
 * given, changed, given an end date or revoked here through each row's Actions menu (Edit, Set end date, View as, Revoke).
 * Company CEO and BU CEO change Organisation & route's own seat record. Pending confirmation rows (the one-time carry-over
 * from Security Center) have no access until Group Rewards keeps or revokes them. Save stays disabled until every error
 * is fixed; the server re-checks everything, including the self rule and the last-holder rules. */
export function RewardAccessUsersTable({ rows, people, companies, units, cycleId, canEditGroup, bootstrap = false, canEditEc = canEditGroup, canEditExtras, canEditOrg = false,
  selfUserId, extrasByUser, unitRevisions, allCompanies = [], review = null, canDecide = false }: {
  rows: AccessUserRow[]; people: Person[]; companies: Scope[]; units: Unit[]; cycleId: string | null; canEditGroup: boolean; bootstrap?: boolean; canEditEc?: boolean;
  canEditExtras: boolean; canEditOrg?: boolean; selfUserId: string | null; extrasByUser: Record<string, string[]>; unitRevisions: Record<string, number>;
  allCompanies?: Scope[]; review?: AccessReviewState; canDecide?: boolean;
}) {
  const t = useTranslations('rewardDeskAccess'), router = useRouter();
  const [draft, setDraft] = useState<Draft | null>(null), [decide, setDecide] = useState<Decide | null>(null), [menu, setMenu] = useState<string | null>(null);
  const [onlyPending, setOnlyPending] = useState(false);
  const [error, setErrorState] = useState(''), [errorRole, setErrorRole] = useState<string | null>(null), [busy, start] = useTransition();
  const setError = (code: string, role: string | null = null) => { setErrorState(code); setErrorRole(role); };
  const today = todayInKualaLumpur();
  const options: ComboboxOption[] = useMemo(() => people.filter(p => p.id !== selfUserId).map(p => ({ value: p.id, label: p.name, description: p.description })), [people, selfUserId]);
  const editing = draft?.key ? rows.find(r => r.key === draft.key) ?? null : null;
  const hrCompanies = allCompanies.length ? allCompanies : companies;
  const allowedRole = (r: FormRole) => r === 'gr' ? canEditGroup || bootstrap : FULL_RIGHTS.includes(r) ? canEditGroup : r === 'ec' ? canEditEc
    : ORG.includes(r) ? canEditOrg && !!cycleId : !bootstrap || canEditGroup;
  const listed: FormRole[] = [...WHOLE_GROUP, ...(cycleId ? ['bu', 'bg', 'pbp', 'payroll', 'proxy'] as const : [])];
  const roles: FormRole[] = listed.filter(allowedRole);
  const pending = rows.filter(r => r.source === 'pending');
  const shown = onlyPending ? pending : rows;
  const blank = { wholeGroup: false, companyIds: [], unitIds: [], coversUserId: '', scopeId: '', employmentId: '', employeeName: '' };
  const fresh = (): Draft => ({ key: null, mode: 'add', userId: '', role: '', ...blank, validFrom: today, validTo: '', status: 'active', reason: '', extraPages: [], legacySetupId: null });
  const open = (row: AccessUserRow | null, mode: Mode = 'edit') => {
    setError(''); setMenu(null); setDecide(null);
    if (!row) { setDraft(fresh()); return; }
    const g = row.grant;
    setDraft({ key: row.key, mode, userId: row.userId ?? '', role: row.role === 'proxy_bg' ? 'proxy' : row.role as FormRole, wholeGroup: row.source === 'group' || !!g?.wholeGroup,
      companyIds: g?.companies.map(c => c.id) ?? [], unitIds: g?.units.map(u => u.id) ?? [], coversUserId: g?.coversUserId ?? '',
      validFrom: g?.validFrom ?? row.group?.validFrom ?? row.validFrom ?? today, validTo: g?.validTo ?? row.group?.validTo ?? row.validTo ?? '',
      status: mode === 'revoke' || row.status === 'revoked' ? 'revoked' : 'active', reason: '',
      extraPages: row.userId ? extrasByUser[row.userId] ?? [] : [], legacySetupId: row.setup?.id ?? null,
      scopeId: row.orgSeats?.[0]?.scopeId ?? '', employmentId: '', employeeName: '' });
  };
  const openDecide = (row: AccessUserRow, keep: boolean) => {
    setError(''); setMenu(null); setDraft(null);
    const c = row.carryover!;
    setDecide({ row, keep, wholeGroup: c.proposedWholeGroup, companyIds: c.proposedCompanies.map(x => x.id), validFrom: today, validTo: '', reason: '' });
  };
  const set = (patch: Partial<Draft>) => { setError(''); setDraft(d => d ? { ...d, ...patch } : d); };
  const toggle = (list: string[], id: string) => list.includes(id) ? list.filter(x => x !== id) : [...list, id];
  const org = !!draft && ORG.includes(draft.role as FormRole);
  const hrScoped = !!draft && draft.role === 'hr_admin' && !(editing?.source === 'group' || editing?.source === 'setup');
  const whole = !!draft && WHOLE_GROUP.includes(draft.role as FormRole) && !(hrScoped && !draft.wholeGroup);
  const locked = !!draft && (draft.mode === 'end' || draft.mode === 'revoke');
  const problems = draft ? [
    !org && !draft.userId && 'person', !draft.role && 'role',
    org && !draft.scopeId && 'orgScope', org && draft.mode !== 'revoke' && !draft.employmentId && 'employee',
    draft.role === 'proxy' && !draft.unitIds.length && 'units', draft.role === 'proxy' && !draft.coversUserId && 'covers', draft.role === 'proxy' && !draft.validTo && 'validTo',
    draft.mode === 'end' && !draft.validTo && 'endDate',
    (draft.role === 'pbp' || draft.role === 'payroll' || hrScoped) && !draft.wholeGroup && !draft.companyIds.length && 'companies',
    !org && !draft.validFrom && 'validFrom', !org && draft.validTo && draft.validTo < draft.validFrom && 'dates',
    !!draft.role && !draft.key && !allowedRole(draft.role as FormRole) && 'roleAuthority',
    draft.reason.trim().length < 10 && 'reason',
  ].filter((x): x is string => !!x) : [];
  const run = (input: unknown, done: () => void) => start(async () => {
    setError('');
    try {
      const result = await saveRewardAccessUserAction(input);
      if (result.ok) { done(); redrawPageKeepingFrame(router); } else setError(result.error, result.role);
    } catch { setError('system'); }
  });
  const save = () => {
    if (!draft) return;
    const reason = draft.reason.trim();
    if (org) {
      run({ kind: 'org', cycleId, seat: draft.role, scopeId: draft.scopeId, employmentId: draft.mode === 'revoke' ? null : draft.employmentId, reason }, () => setDraft(null));
      return;
    }
    // A whole-group role granted again (Add user on someone revoked) continues its grant's revision.
    const g = editing?.grant, group = editing?.group ?? rows.find(r => r.source === 'group' && r.userId === draft.userId && r.role === draft.role)?.group;
    // An old company-scoped set-up grant: Revoked ends it; Active makes it Whole group and ends the old grant (df0567ea).
    const input = editing?.setup && draft.status === 'revoked'
      ? { kind: 'setup', id: editing.setup.id, revision: editing.setup.revision, reason }
      : hrScoped && !draft.wholeGroup
      ? { kind: 'hr_admin', id: g?.id ?? null, revision: g?.revision ?? 0, userId: draft.userId, companyIds: draft.companyIds, validFrom: draft.validFrom,
        validTo: draft.validTo || null, status: draft.status, reason }
      : whole
      ? { kind: 'group', userId: draft.userId, role: draft.role, status: draft.status, revision: group?.revision ?? 0, validFrom: draft.validFrom,
        validTo: draft.validTo || null, legacySetupId: editing?.setup ? editing.setup.id : null, reason }
      : { kind: 'scope', id: g?.id ?? null, revision: g?.revision ?? 0, cycleId, userId: draft.userId, role: draft.role,
        coversUserId: draft.role === 'proxy' ? draft.coversUserId : null, wholeGroup: draft.role === 'proxy' ? false : draft.wholeGroup,
        companyIds: draft.role === 'proxy' || draft.wholeGroup ? [] : draft.companyIds, unitIds: draft.role === 'proxy' ? draft.unitIds : [],
        validFrom: draft.validFrom, validTo: draft.validTo || null, status: draft.status, reason, extraPages: canEditExtras ? draft.extraPages : (extrasByUser[draft.userId] ?? []) };
    run(input, () => setDraft(null));
  };
  const decideProblems = decide ? [
    decide.keep === null && 'decision',
    decide.keep && !decide.wholeGroup && !decide.companyIds.length && 'companies',
    decide.keep && !decide.validFrom && 'validFrom', decide.keep && decide.validTo && decide.validTo < decide.validFrom && 'dates',
    decide.reason.trim().length < 10 && 'reason',
  ].filter((x): x is string => !!x) : [];
  const saveDecision = () => decide && decide.keep !== null && run({ kind: 'carryover', id: decide.row.carryover!.id, revision: decide.row.carryover!.revision, keep: decide.keep,
    wholeGroup: decide.keep ? decide.wholeGroup : false, companyIds: decide.keep && !decide.wholeGroup ? decide.companyIds : [],
    validFrom: decide.keep ? decide.validFrom : null, validTo: decide.keep ? decide.validTo || null : null, reason: decide.reason.trim() }, () => setDecide(null));
  const markReviewed = () => start(async () => {
    setError('');
    try { const result = await markRewardAccessReviewedAction(''); if (result.ok) redrawPageKeepingFrame(router); else setError(result.error); } catch { setError('system'); }
  });
  // Old review-by-review access: removed through the existing all-or-nothing access batch (preview, then save).
  const removeOld = (row: AccessUserRow) => start(async () => {
    setError(''); setMenu(null);
    const changes = (row.seats ?? []).filter(s => !s.locked).map(s => ({ unitId: s.unitId, revision: unitRevisions[s.unitId] ?? 0, before: { userId: row.userId!, role: s.role }, after: null }));
    if (!changes.length) return;
    const reason = t('users.removeOldReason');
    try {
      const preview = await previewRewardAccessBatchAction({ changes, reason });
      if (!preview.ok) { setError(preview.error); return; }
      const saved = await saveRewardAccessBatchAction({ changes, reason }, preview.preview.digest);
      if (saved.ok) redrawPageKeepingFrame(router); else setError(saved.error);
    } catch { setError('system'); }
  });
  const pill = (on: boolean) => `rounded-full border px-3 py-1 text-sm ${on ? 'border-primary bg-primary/10 font-semibold text-primary' : 'border-border hover:bg-muted'}`;
  const roleName = (role: string) => t(`roles.${role}`);
  const errorText = (role: string | null) => t(`users.errors.${error}`, { role: role ? roleName(role) : '' });
  const formTitle = draft ? t(draft.mode === 'add' ? 'users.form.addTitle' : draft.mode === 'end' ? 'users.form.endTitle' : draft.mode === 'revoke' ? 'users.form.revokeTitle' : 'users.form.editTitle') : '';
  const form = draft && <tr><td colSpan={7} className="bg-muted/40 px-3 py-4">
    <div role="group" aria-label={formTitle} className="grid gap-4 lg:grid-cols-2">
      <div className="grid gap-3 sm:grid-cols-2">
        {!org && <Field label={t('users.form.person')}>{draft.key ? <input className={inputCls} readOnly value={editing?.name ?? ''}/>
          : <Combobox value={draft.userId} options={options} placeholder={t('users.form.choosePerson')} searchPlaceholder={t('users.form.searchPerson')} noResultsLabel={t('users.form.noPeople')} legacySuffix="" onValueChange={v => set({ userId: v })}/>}</Field>}
        <Field label={t('users.form.role')}><select className={inputCls} value={draft.role} disabled={!!draft.key} onChange={e => set({ role: e.target.value as FormRole, ...blank })}>
          <option value="">{t('users.form.chooseRole')}</option>
          {(draft.key && !listed.includes(draft.role as FormRole) ? [draft.role as FormRole, ...listed] : listed).map(r => <option key={r} value={r} disabled={!draft.key && !allowedRole(r)}
            title={allowedRole(r) ? undefined : t(r === 'ec' ? 'users.form.ecOnly' : 'users.form.groupOnly')}>{roleName(r === 'proxy' ? 'proxy_bg' : r)}{allowedRole(r) ? '' : ` — ${t(r === 'ec' ? 'users.form.ecOnly' : 'users.form.groupOnly')}`}</option>)}</select></Field>
        <div className="sm:col-span-2"><span className="mb-1 block text-sm font-medium">{t('users.form.scope')}</span>
          {!draft.role ? <p className="text-sm text-muted-foreground">{t('users.form.scopeFirst')}</p>
          : org ? <OrgScope draft={draft} set={set} editing={editing} companies={companies} units={units} pill={pill}/>
          : hrScoped ? <div className="flex flex-wrap gap-2">
              {!draft.key && <button type="button" aria-pressed={draft.wholeGroup} className={pill(draft.wholeGroup)} onClick={() => set({ wholeGroup: !draft.wholeGroup, companyIds: [] })}>{t('users.wholeGroup')}</button>}
              {hrCompanies.map(c => <button key={c.id} type="button" aria-pressed={draft.companyIds.includes(c.id)} disabled={draft.wholeGroup || locked} className={pill(draft.companyIds.includes(c.id))} onClick={() => set({ companyIds: toggle(draft.companyIds, c.id) })}>{c.name}</button>)}</div>
          : whole ? <p className="rounded-md border border-border bg-muted px-3 py-2 text-sm">{t('users.form.wholeGroupFixedRole')}</p>
          : draft.role === 'proxy' ? <div className="flex flex-wrap gap-2">{units.map(u => <button key={u.id} type="button" aria-pressed={draft.unitIds.includes(u.id)} disabled={locked} className={pill(draft.unitIds.includes(u.id))}
              onClick={() => set({ unitIds: toggle(draft.unitIds, u.id), coversUserId: draft.coversUserId || u.buCeoUserId || '' })}>{u.name}</button>)}</div>
          : <div className="flex flex-wrap gap-2"><button type="button" aria-pressed={draft.wholeGroup} disabled={locked} className={pill(draft.wholeGroup)} onClick={() => set({ wholeGroup: !draft.wholeGroup, companyIds: [] })}>{t('users.wholeGroup')}</button>
              {companies.map(c => <button key={c.id} type="button" aria-pressed={draft.companyIds.includes(c.id)} disabled={draft.wholeGroup || locked} className={pill(draft.companyIds.includes(c.id))} onClick={() => set({ companyIds: toggle(draft.companyIds, c.id) })}>{c.name}</button>)}</div>}
        </div>
        {draft.role === 'proxy' && <Field label={t('users.form.covers')}><select className={inputCls} value={draft.coversUserId} disabled={locked} onChange={e => set({ coversUserId: e.target.value })}>
          <option value="">{t('users.form.chooseCovers')}</option>
          {[...new Map(units.filter(u => u.buCeoUserId && (!draft.unitIds.length || draft.unitIds.includes(u.id))).map(u => [u.buCeoUserId!, u.buCeoName ?? ''])).entries()].map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></Field>}
        {!org && draft.mode !== 'revoke' && <>
          <Field label={t('users.form.validFrom')}><input type="date" className={inputCls} value={draft.validFrom} readOnly={locked} onChange={e => set({ validFrom: e.target.value })}/></Field>
          <Field label={t(draft.mode === 'end' ? 'users.form.validToEnd' : draft.role === 'proxy' ? 'users.form.validToRequired' : 'users.form.validTo')}><input type="date" className={inputCls} min={draft.validFrom} value={draft.validTo} onChange={e => set({ validTo: e.target.value })}/></Field></>}
        {editing?.setup && <p className="text-sm text-muted-foreground sm:col-span-2">{t(draft.status === 'revoked' ? 'users.form.revokeOld' : 'users.form.convertOld')}</p>}
      </div>
      <div className="space-y-3">
        {!org && <div><span className="mb-1 block text-sm font-medium">{t('users.form.extra')}</span>
          <div className="flex flex-wrap gap-2">{EXTRA_PAGES.map(p => <button key={p} type="button" aria-pressed={draft.extraPages.includes(p)} disabled={whole || hrScoped || !canEditExtras || locked} className={`${pill(draft.extraPages.includes(p))} disabled:opacity-50`}
            onClick={() => set({ extraPages: toggle(draft.extraPages, p) })}>{t(`extra.${EXTRA_KEY[p]}`)}</button>)}</div>
          {(whole || hrScoped || !canEditExtras) && <p className="mt-1 text-xs text-muted-foreground">{t(whole || hrScoped ? 'users.form.extraWholeGroup' : 'users.form.extraGroupRewards')}</p>}</div>}
        {!org && draft.mode !== 'end' && <div><span className="mb-1 block text-sm font-medium">{t('users.form.status')}</span>
          <div className="flex gap-2">{(['active', 'revoked'] as const).map(s => <button key={s} type="button" aria-pressed={draft.status === s} className={pill(draft.status === s)} onClick={() => set({ status: s })}>{t(`users.${s}`)}</button>)}</div></div>}
        {draft.mode === 'revoke' && <p className="text-sm text-muted-foreground">{t('users.form.revokeNote', { name: editing?.name ?? '' })}</p>}
        <Field label={t('users.form.reason')}><input className={inputCls} value={draft.reason} placeholder={t('users.form.reasonPlaceholder')} maxLength={2000} onChange={e => set({ reason: e.target.value })}/></Field>
        {problems.length > 0 && <ul className="space-y-0.5 text-sm text-destructive">{problems.map(p => <li key={p}>{t(`users.form.problems.${p}`)}</li>)}</ul>}
        {error && <p role="alert" className="text-sm text-destructive">{errorText(errorRole)}</p>}
        <p className="text-xs text-muted-foreground">{t('users.form.logged')}</p>
        <div className="flex gap-2"><Button type="button" disabled={busy || problems.length > 0} aria-busy={busy} onClick={save}>{t('users.form.save')}</Button>
          <Button type="button" variant="outline" disabled={busy} onClick={() => { setDraft(null); setError(''); }}>{t('users.form.cancel')}</Button></div>
      </div>
    </div>
  </td></tr>;
  const decision = decide && <tr><td colSpan={7} className="bg-muted/40 px-3 py-4">
    <div role="dialog" aria-label={t('users.confirm.title', { name: decide.row.name })} className="max-w-2xl space-y-3 rounded-lg border border-border bg-card p-4">
      <h3 className="font-semibold">{t('users.confirm.title', { name: decide.row.name })}</h3>
      <p className="text-sm text-muted-foreground">{t('users.confirm.source', { source: t(`users.confirm.from.${decide.row.carryover!.sourceRole}`) })}</p>
      <div className="flex gap-2">{([true, false] as const).map(k => <button key={String(k)} type="button" aria-pressed={decide.keep === k} className={pill(decide.keep === k)}
        onClick={() => { setError(''); setDecide(d => d ? { ...d, keep: k } : d); }}>{t(k ? 'users.confirm.keep' : 'users.confirm.revoke')}</button>)}</div>
      {decide.keep ? <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('users.confirm.role')}><input className={inputCls} readOnly value={roleName('hr_admin')}/></Field>
        <div className="sm:col-span-2"><span className="mb-1 block text-sm font-medium">{t('users.form.scope')}</span>
          <div className="flex flex-wrap gap-2"><button type="button" aria-pressed={decide.wholeGroup} className={pill(decide.wholeGroup)} onClick={() => setDecide(d => d ? { ...d, wholeGroup: !d.wholeGroup, companyIds: [] } : d)}>{t('users.wholeGroup')}</button>
            {hrCompanies.map(c => <button key={c.id} type="button" aria-pressed={decide.companyIds.includes(c.id)} disabled={decide.wholeGroup} className={pill(decide.companyIds.includes(c.id))}
              onClick={() => setDecide(d => d ? { ...d, companyIds: toggle(d.companyIds, c.id) } : d)}>{c.name}</button>)}</div></div>
        <Field label={t('users.form.validFrom')}><input type="date" className={inputCls} value={decide.validFrom} onChange={e => setDecide(d => d ? { ...d, validFrom: e.target.value } : d)}/></Field>
        <Field label={t('users.form.validTo')}><input type="date" className={inputCls} min={decide.validFrom} value={decide.validTo} onChange={e => setDecide(d => d ? { ...d, validTo: e.target.value } : d)}/></Field>
      </div> : decide.keep === false ? <p className="text-sm">{t('users.confirm.revokeNote', { name: decide.row.name })}</p> : null}
      <Field label={t('users.form.reason')}><input className={inputCls} value={decide.reason} placeholder={t('users.form.reasonPlaceholder')} maxLength={2000} onChange={e => { setError(''); setDecide(d => d ? { ...d, reason: e.target.value } : d); }}/></Field>
      {decideProblems.length > 0 && <ul className="space-y-0.5 text-sm text-destructive">{decideProblems.map(p => <li key={p}>{t(`users.form.problems.${p}`)}</li>)}</ul>}
      {error && <p role="alert" className="text-sm text-destructive">{errorText(errorRole)}</p>}
      <p className="text-xs text-muted-foreground">{t('users.confirm.logged', { name: decide.row.name })}</p>
      <div className="flex gap-2"><Button type="button" disabled={busy || decideProblems.length > 0} aria-busy={busy} onClick={saveDecision}>{t('users.confirm.save')}</Button>
        <Button type="button" variant="outline" disabled={busy} onClick={() => { setDecide(null); setError(''); }}>{t('users.form.cancel')}</Button></div>
    </div>
  </td></tr>;
  return <div className="space-y-3">
    {review && <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-3 text-sm">
      <p>{review.last ? t('users.review.last', { date: review.last.on, name: review.last.by ?? '—' }) : t('users.review.never')}
        {review.due && <span className="ml-2 font-semibold text-amber-700 dark:text-amber-300">{t('users.review.due')}</span>}</p>
      {review.canReview && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={markReviewed}>{t('users.review.mark')}</Button>}
    </div>}
    {pending.length > 0 && <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">
      <p>{t('users.pendingBanner', { count: pending.length })}</p>
      <button type="button" aria-pressed={onlyPending} className="font-semibold text-primary underline" onClick={() => setOnlyPending(v => !v)}>{t(onlyPending ? 'users.showAll' : 'users.showPending')}</button>
    </div>}
    {bootstrap && <p className="rounded-lg border border-border bg-muted px-4 py-3 text-sm">{t('users.bootstrap')}</p>}
    <div className="flex justify-end"><Button type="button" disabled={busy || !roles.length} onClick={() => open(null)}>{t('users.addUser')}</Button></div>
    {error && !draft && !decide && <p role="alert" className="text-sm text-destructive">{errorText(errorRole)}</p>}
    <div className={`${tableWrapCls} bg-card`}><table className="w-full min-w-[960px] text-sm">
      <thead className={theadCls}><tr>{(['user', 'role', 'scope', 'extra', 'valid', 'status'] as const).map(k => <th key={k} scope="col" className={thCls}>{t(`users.columns.${k}`)}</th>)}<th scope="col" className={`${thCls} text-right`}>{t('users.columns.action')}</th></tr></thead>
      <tbody className={tbodyCls}>
        {!draft?.key && form}
        {shown.map(row => {
          const revoked = row.status === 'revoked', own = !!row.userId && row.userId === selfUserId;
          const editable = !own && (row.source === 'grant' || (row.source === 'group' && allowedRole(row.role as FormRole)) || (row.source === 'setup' && canEditGroup)
            || (row.source === 'org' && canEditOrg && !!cycleId && !!row.orgSeats?.length));
          const items: { key: string; label: string; aria: string; act: () => void }[] = [];
          if (row.source === 'pending') {
            if (canDecide && !own) {
              items.push({ key: 'keep', label: t('users.confirm.keep'), aria: t('users.keepFor', { name: row.name }), act: () => openDecide(row, true) });
              items.push({ key: 'revoke', label: t('users.revoke'), aria: t('users.revokeFor', { name: row.name }), act: () => openDecide(row, false) });
            }
          } else {
            if (editable && !revoked) items.push({ key: 'edit', label: t('users.edit'), aria: t('users.editFor', { name: row.name }), act: () => open(row) });
            if (editable && !revoked && row.source !== 'org' && row.source !== 'setup') items.push({ key: 'end', label: t('users.setEnd'), aria: t('users.setEndFor', { name: row.name }), act: () => open(row, 'end') });
            if (row.status === 'active' && row.userId && !own) items.push({ key: 'view', label: t('users.viewAs'), aria: t('users.viewAsFor', { name: row.name }), act: () => {} });
            if (editable && !revoked) items.push({ key: 'revoke', label: t('users.revoke'), aria: t('users.revokeFor', { name: row.name }), act: () => open(row, 'revoke') });
            if (row.source === 'seat' && row.seats?.some(s => !s.locked)) items.push({ key: 'remove', label: t('users.removeOld'), aria: t('users.removeOldFor', { name: row.name }), act: () => removeOld(row) });
          }
          return <Fragment key={row.key}><tr className={`align-top ${revoked ? 'text-muted-foreground opacity-60' : ''}`}>
            <th scope="row" className="px-3 py-3 text-left font-semibold">{row.name}{row.email && row.email !== row.name && <span className="block text-xs font-normal text-muted-foreground">{row.email}</span>}</th>
            <td className="px-3 py-3"><span className="inline-flex items-center gap-1.5"><span aria-hidden className="inline-flex size-6 items-center justify-center rounded-full bg-foreground text-[10px] font-bold text-background">{INITIALS[row.role]}</span>{roleName(row.role)}</span>
              {row.coversName && <span className="block text-xs text-muted-foreground">{t('users.covers', { name: row.coversName })}</span>}
              {row.carryover && <span className="block text-xs text-muted-foreground">{t('users.carriedFrom', { source: t(`users.confirm.from.${row.carryover.sourceRole}`) })}</span>}</td>
            <td className="px-3 py-3 text-[12.5px]">{row.wholeGroup ? t('users.wholeGroup') : row.scope.join(', ') || '—'}
              {row.notes.includes('orgRoute') && <span className="block text-xs text-muted-foreground">{t('users.fromOrganisation')}</span>}
              {row.notes.includes('oldSetup') && <span className="block text-xs text-muted-foreground">{t('users.oldSetup')}</span>}
              {row.notes.includes('oldSetupGrant') && <span className="block text-xs text-muted-foreground">{t('users.oldSetupGrant')}</span>}</td>
            <td className="px-3 py-3 text-[12.5px]">{row.extra.join(', ') || '—'}</td>
            <td className="px-3 py-3 text-[12.5px]">{row.validFrom ? `${row.validFrom} – ${row.validTo ?? ''}` : '—'}</td>
            <td className="px-3 py-3"><HomePill tone={row.status === 'active' ? 'ok' : row.status === 'inactive' || row.status === 'pending' ? 'warn' : 'mute'}>{t(`users.${row.status}`)}{row.notes.filter(n => n !== 'orgRoute' && n !== 'oldSetup' && n !== 'oldSetupGrant').map(n => ` · ${t(`users.notes.${n}`)}`).join('')}</HomePill></td>
            <td className="px-3 py-3 text-right">{items.length > 0
              ? <RowMenu label={t('users.actions')} aria={t('users.actionsFor', { name: row.name })} open={menu === row.key} onToggle={() => setMenu(m => m === row.key ? null : row.key)} onClose={() => setMenu(null)}>
                  {items.map(item => item.key === 'view'
                    ? <form key="view" action={beginRewardViewAsAction}><input type="hidden" name="userId" value={row.userId!}/>
                        <button type="submit" role="menuitem" aria-label={item.aria} className="block w-full rounded px-3 py-1.5 text-left hover:bg-muted">{item.label}</button></form>
                    : <button key={item.key} type="button" role="menuitem" aria-label={item.aria} disabled={busy} onClick={item.act}
                        className={`block w-full rounded px-3 py-1.5 text-left hover:bg-muted disabled:opacity-60 ${item.key === 'revoke' ? 'text-destructive' : ''}`}>{item.label}</button>)}
                </RowMenu>
              : row.source === 'pending' ? <span className="text-xs text-muted-foreground">{t('users.waitingForGroupRewards')}</span> : null}</td>
          </tr>{draft?.key === row.key && form}{decide?.row.key === row.key && decision}</Fragment>;
        })}
        {!shown.length && !draft && <tr><td colSpan={7} className="px-3 py-6 text-sm text-muted-foreground">{t('users.empty')}</td></tr>}
      </tbody></table></div>
  </div>;
}

/** One row's Actions menu: a button that opens a short list of actions; the button again, Escape or choosing an action closes it. */
function RowMenu({ label, aria, open, onToggle, onClose, children }: { label: string; aria: string; open: boolean; onToggle: () => void; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [open, onClose]);
  return <div className="relative inline-block text-left">
    <Button type="button" size="sm" variant="outline" aria-haspopup="menu" aria-expanded={open} aria-label={aria} onClick={onToggle}>{label} ▾</Button>
    {open && <div role="menu" aria-label={aria} className="absolute right-0 z-20 mt-1 min-w-[160px] rounded-md border border-border bg-popover p-1 text-sm shadow-lg">{children}</div>}
  </div>;
}

/** Company CEO / BU CEO: the company or Business Unit seat (one per save) and the employee named for it, searched among
 *  active employees by name or employee code (Organisation & route's picker and writer). Revoke clears the seat. */
function OrgScope({ draft, set, editing, companies, units, pill }: { draft: Draft; set: (patch: Partial<Draft>) => void; editing: AccessUserRow | null;
  companies: Scope[]; units: Unit[]; pill: (on: boolean) => string }) {
  const t = useTranslations('rewardDeskAccess');
  const [q, setQ] = useState(''), [found, setFound] = useState<Employee[]>([]), [searching, setSearching] = useState(false);
  useEffect(() => {
    if (q.trim().length < 2) { setFound([]); return; }
    let live = true; setSearching(true);
    const timer = setTimeout(() => { void searchOrgEmployeesAction(q).then(r => { if (live) { setFound(r); setSearching(false); } }); }, 250);
    return () => { live = false; clearTimeout(timer); };
  }, [q]);
  const scopes: Scope[] = editing?.orgSeats?.length ? editing.orgSeats.map(s => ({ id: s.scopeId, name: s.scopeName ?? '—' })) : draft.role === 'bu' ? companies : units;
  return <div className="space-y-2">
    <div className="flex flex-wrap gap-2">{scopes.map(s => <button key={s.id} type="button" aria-pressed={draft.scopeId === s.id} className={pill(draft.scopeId === s.id)} onClick={() => set({ scopeId: s.id })}>{s.name}</button>)}</div>
    {draft.mode !== 'revoke' && <div className="space-y-1">
      <input type="search" value={q} onChange={e => setQ(e.currentTarget.value)} placeholder={t('users.form.searchEmployee')} aria-label={t('users.form.searchEmployee')} className={inputCls} autoComplete="off"/>
      {draft.employeeName && <p className="text-sm">{t('users.form.employeeChosen', { name: draft.employeeName })}</p>}
      <div className="max-h-48 overflow-y-auto">{found.map(r => <button key={r.employmentId} type="button" aria-pressed={draft.employmentId === r.employmentId}
        className="flex w-full flex-col items-start rounded px-2 py-1.5 text-left text-[13px] hover:bg-muted" onClick={() => set({ employmentId: r.employmentId, employeeName: r.name })}>
        <b className="font-medium">{r.name}</b><span className="text-muted-foreground">{[r.grade ? `JG ${r.grade}` : null, r.company, r.code].filter(Boolean).join(' · ')}</span></button>)}
        {q.trim().length >= 2 && !searching && !found.length && <p className="px-2 py-1.5 text-xs text-muted-foreground">{t('users.form.noPeople')}</p>}</div>
    </div>}
  </div>;
}
