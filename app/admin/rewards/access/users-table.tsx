'use client';
import { Fragment, useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Button, Field, inputCls, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { Combobox, type ComboboxOption } from '@/components/ui/combobox';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import { todayInKualaLumpur } from '@/lib/hr-date';
import type { AccessUserRow } from '@/packs/rewards/access-users-model';
import { HomePill } from '../../../rewards/home/pills';
import { beginRewardViewAsAction } from './policy-actions';
import { saveRewardAccessUserAction } from './users-actions';
import { previewRewardAccessBatchAction, saveRewardAccessBatchAction } from './actions';

type FormRole = 'gr' | 'ctro' | 'hr_admin' | 'ec' | 'er_contact' | 'pbp' | 'payroll' | 'proxy';
const WHOLE_GROUP: readonly FormRole[] = ['gr', 'ctro', 'hr_admin', 'ec', 'er_contact'];
/** df0567ea: granted by a holder of Group Rewards, HR Admin or CTRO, or a group administrator. */
const FULL_RIGHTS: readonly FormRole[] = ['gr', 'ctro', 'hr_admin'];
const EXTRA_PAGES = ['review.view', 'analytics.view', 'approvals.view', 'rules.view'] as const;
const INITIALS: Record<string, string> = { bu: 'CO', bg: 'BU', proxy_bg: 'PX', gr: 'GR', ctro: 'CT', hr_admin: 'HR', ec: 'EC', pbp: 'PB', payroll: 'PY' };
type Person = { id: string; name: string; description: string };
type Scope = { id: string; name: string };
type Unit = Scope & { buCeoUserId: string | null; buCeoName: string | null };
type Draft = {
  key: string | null; userId: string; role: FormRole | ''; wholeGroup: boolean; companyIds: string[]; unitIds: string[]; coversUserId: string;
  validFrom: string; validTo: string; status: 'active' | 'revoked'; reason: string; extraPages: string[]; legacySetupId: string | null;
};

/** Board b47378d2 — the one user table with its inline Add / Edit form (v42 Access › Users). Company CEO and BU CEO
 * rows come from Organisation & route and are changed there; PBP, Payroll and BU CEO proxies are saved as scope grants.
 * Board df0567ea: Group Rewards, HR Admin and CTRO (scope fixed to Whole group, start / optional end date, status and a
 * reason) are granted by a holder of one of them or a group administrator, Executive Chairman by a group administrator;
 * for anyone else those roles are greyed out with the reason. Old company-scoped set-up grants are edited to Whole group or
 * revoked; platform group-wide HR Admins are read only (changed in Security Center). Save stays disabled until every
 * error is fixed; the server re-checks everything, including the last-holder rules. */
export function RewardAccessUsersTable({ rows, people, companies, units, cycleId, canEditGroup, canEditEc = canEditGroup, canEditExtras, selfUserId, extrasByUser, unitRevisions }: {
  rows: AccessUserRow[]; people: Person[]; companies: Scope[]; units: Unit[]; cycleId: string | null; canEditGroup: boolean; canEditEc?: boolean; canEditExtras: boolean;
  selfUserId: string | null; extrasByUser: Record<string, string[]>; unitRevisions: Record<string, number>;
}) {
  const t = useTranslations('rewardDeskAccess'), policy = useTranslations('rewardAccessPolicy'), router = useRouter();
  const [draft, setDraft] = useState<Draft | null>(null), [error, setErrorState] = useState(''), [errorRole, setErrorRole] = useState<string | null>(null), [busy, start] = useTransition();
  const setError = (code: string, role: string | null = null) => { setErrorState(code); setErrorRole(role); };
  const today = todayInKualaLumpur();
  const options: ComboboxOption[] = useMemo(() => people.filter(p => p.id !== selfUserId).map(p => ({ value: p.id, label: p.name, description: p.description })), [people, selfUserId]);
  const editing = draft?.key ? rows.find(r => r.key === draft.key) ?? null : null;
  const allowedRole = (r: FormRole) => FULL_RIGHTS.includes(r) || r === 'er_contact' ? canEditGroup : r === 'ec' ? canEditEc : true;
  const listed: FormRole[] = [...WHOLE_GROUP, ...(cycleId ? ['pbp', 'payroll', 'proxy'] as const : [])];
  const roles: FormRole[] = listed.filter(allowedRole);
  const fresh = (): Draft => ({ key: null, userId: '', role: '', wholeGroup: false, companyIds: [], unitIds: [], coversUserId: '', validFrom: today, validTo: '', status: 'active', reason: '', extraPages: [], legacySetupId: null });
  const open = (row: AccessUserRow | null, revoke = false) => {
    setError('');
    if (!row) { setDraft(fresh()); return; }
    const g = row.grant;
    setDraft({ key: row.key, userId: row.userId ?? '', role: row.role === 'proxy_bg' ? 'proxy' : row.role as FormRole, wholeGroup: !!g?.wholeGroup,
      companyIds: g?.companies.map(c => c.id) ?? [], unitIds: g?.units.map(u => u.id) ?? [], coversUserId: g?.coversUserId ?? '',
      validFrom: g?.validFrom ?? row.group?.validFrom ?? row.validFrom ?? today, validTo: g?.validTo ?? row.group?.validTo ?? row.validTo ?? '',
      status: revoke || row.status === 'revoked' ? 'revoked' : 'active', reason: '',
      extraPages: row.userId ? extrasByUser[row.userId] ?? [] : [], legacySetupId: row.setup?.id ?? null });
  };
  const set = (patch: Partial<Draft>) => { setError(''); setDraft(d => d ? { ...d, ...patch } : d); };
  const toggle = (list: string[], id: string) => list.includes(id) ? list.filter(x => x !== id) : [...list, id];
  const whole = !!draft && WHOLE_GROUP.includes(draft.role as FormRole);
  const problems = draft ? [
    !draft.userId && 'person', !draft.role && 'role',
    draft.role === 'proxy' && !draft.unitIds.length && 'units', draft.role === 'proxy' && !draft.coversUserId && 'covers', draft.role === 'proxy' && !draft.validTo && 'validTo',
    (draft.role === 'pbp' || draft.role === 'payroll') && !draft.wholeGroup && !draft.companyIds.length && 'companies',
    !draft.validFrom && 'validFrom', draft.validTo && draft.validTo < draft.validFrom && 'dates',
    !!draft.role && !draft.key && !allowedRole(draft.role as FormRole) && 'roleAuthority',
    draft.reason.trim().length < 10 && 'reason',
  ].filter((x): x is string => !!x) : [];
  const save = () => draft && start(async () => {
    setError('');
    // A whole-group role granted again (Add user on someone revoked) continues its grant's revision.
    const g = editing?.grant, group = editing?.group ?? rows.find(r => r.source === 'group' && r.userId === draft.userId && r.role === draft.role)?.group;
    // An old company-scoped set-up grant: Revoked ends it; Active makes it Whole group and ends the old grant (df0567ea).
    const input = editing?.setup && draft.status === 'revoked'
      ? { kind: 'setup', id: editing.setup.id, revision: editing.setup.revision, reason: draft.reason.trim() }
      : whole
      ? { kind: 'group', userId: draft.userId, role: draft.role, status: draft.status, revision: group?.revision ?? 0, validFrom: draft.validFrom,
        validTo: draft.validTo || null, legacySetupId: editing?.setup ? editing.setup.id : null, reason: draft.reason.trim() }
      : { kind: 'scope', id: g?.id ?? null, revision: g?.revision ?? 0, cycleId, userId: draft.userId, role: draft.role,
        coversUserId: draft.role === 'proxy' ? draft.coversUserId : null, wholeGroup: draft.role === 'proxy' ? false : draft.wholeGroup,
        companyIds: draft.role === 'proxy' || draft.wholeGroup ? [] : draft.companyIds, unitIds: draft.role === 'proxy' ? draft.unitIds : [],
        validFrom: draft.validFrom, validTo: draft.validTo || null, status: draft.status, reason: draft.reason.trim(), extraPages: canEditExtras ? draft.extraPages : (extrasByUser[draft.userId] ?? []) };
    try {
      const result = await saveRewardAccessUserAction(input);
      if (result.ok) { setDraft(null); redrawPageKeepingFrame(router); } else setError(result.error, result.role);
    } catch { setError('system'); }
  });
  // Old review-by-review access: removed through the existing all-or-nothing access batch (preview, then save).
  const removeOld = (row: AccessUserRow) => start(async () => {
    setError('');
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
  const form = draft && <tr><td colSpan={7} className="bg-muted/40 px-3 py-4">
    <div role="group" aria-label={t(draft.key ? 'users.form.editTitle' : 'users.form.addTitle')} className="grid gap-4 lg:grid-cols-2">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('users.form.person')}>{draft.key ? <input className={inputCls} readOnly value={editing?.name ?? ''}/>
          : <Combobox value={draft.userId} options={options} placeholder={t('users.form.choosePerson')} searchPlaceholder={t('users.form.searchPerson')} noResultsLabel={t('users.form.noPeople')} legacySuffix="" onValueChange={v => set({ userId: v })}/>}</Field>
        <Field label={t('users.form.role')}><select className={inputCls} value={draft.role} disabled={!!draft.key} onChange={e => set({ role: e.target.value as FormRole, wholeGroup: false, companyIds: [], unitIds: [], coversUserId: '' })}>
          <option value="">{t('users.form.chooseRole')}</option>
          {(draft.key && !listed.includes(draft.role as FormRole) ? [draft.role as FormRole, ...listed] : listed).map(r => <option key={r} value={r} disabled={!draft.key && !allowedRole(r)}
            title={allowedRole(r) ? undefined : t(r === 'ec' ? 'users.form.ecOnly' : 'users.form.groupOnly')}>{roleName(r === 'proxy' ? 'proxy_bg' : r)}{allowedRole(r) ? '' : ` — ${t(r === 'ec' ? 'users.form.ecOnly' : 'users.form.groupOnly')}`}</option>)}</select></Field>
        <div className="sm:col-span-2"><span className="mb-1 block text-sm font-medium">{t('users.form.scope')}</span>
          {!draft.role ? <p className="text-sm text-muted-foreground">{t('users.form.scopeFirst')}</p>
          : whole ? <p className="rounded-md border border-border bg-muted px-3 py-2 text-sm">{t('users.form.wholeGroupFixedRole')}</p>
          : draft.role === 'proxy' ? <div className="flex flex-wrap gap-2">{units.map(u => <button key={u.id} type="button" aria-pressed={draft.unitIds.includes(u.id)} className={pill(draft.unitIds.includes(u.id))}
              onClick={() => set({ unitIds: toggle(draft.unitIds, u.id), coversUserId: draft.coversUserId || u.buCeoUserId || '' })}>{u.name}</button>)}</div>
          : <div className="flex flex-wrap gap-2"><button type="button" aria-pressed={draft.wholeGroup} className={pill(draft.wholeGroup)} onClick={() => set({ wholeGroup: !draft.wholeGroup, companyIds: [] })}>{t('users.wholeGroup')}</button>
              {companies.map(c => <button key={c.id} type="button" aria-pressed={draft.companyIds.includes(c.id)} disabled={draft.wholeGroup} className={pill(draft.companyIds.includes(c.id))} onClick={() => set({ companyIds: toggle(draft.companyIds, c.id) })}>{c.name}</button>)}</div>}
        </div>
        {draft.role === 'proxy' && <Field label={t('users.form.covers')}><select className={inputCls} value={draft.coversUserId} onChange={e => set({ coversUserId: e.target.value })}>
          <option value="">{t('users.form.chooseCovers')}</option>
          {[...new Map(units.filter(u => u.buCeoUserId && (!draft.unitIds.length || draft.unitIds.includes(u.id))).map(u => [u.buCeoUserId!, u.buCeoName ?? ''])).entries()].map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></Field>}
        <Field label={t('users.form.validFrom')}><input type="date" className={inputCls} value={draft.validFrom} onChange={e => set({ validFrom: e.target.value })}/></Field>
        <Field label={t(draft.role === 'proxy' ? 'users.form.validToRequired' : 'users.form.validTo')}><input type="date" className={inputCls} min={draft.validFrom} value={draft.validTo} onChange={e => set({ validTo: e.target.value })}/></Field>
        {editing?.setup && <p className="text-sm text-muted-foreground sm:col-span-2">{t(draft.status === 'revoked' ? 'users.form.revokeOld' : 'users.form.convertOld')}</p>}
      </div>
      <div className="space-y-3">
        <div><span className="mb-1 block text-sm font-medium">{t('users.form.extra')}</span>
          <div className="flex flex-wrap gap-2">{EXTRA_PAGES.map(p => <button key={p} type="button" aria-pressed={draft.extraPages.includes(p)} disabled={whole || !canEditExtras} className={`${pill(draft.extraPages.includes(p))} disabled:opacity-50`}
            onClick={() => set({ extraPages: toggle(draft.extraPages, p) })}>{policy(`permissions.${p}`)}</button>)}</div>
          {(whole || !canEditExtras) && <p className="mt-1 text-xs text-muted-foreground">{t(whole ? 'users.form.extraWholeGroup' : 'users.form.extraGroupRewards')}</p>}</div>
        <div><span className="mb-1 block text-sm font-medium">{t('users.form.status')}</span>
          <div className="flex gap-2">{(['active', 'revoked'] as const).map(s => <button key={s} type="button" aria-pressed={draft.status === s} className={pill(draft.status === s)} onClick={() => set({ status: s })}>{t(`users.${s}`)}</button>)}</div></div>
        <Field label={t('users.form.reason')}><input className={inputCls} value={draft.reason} placeholder={t('users.form.reasonPlaceholder')} maxLength={2000} onChange={e => set({ reason: e.target.value })}/></Field>
        {problems.length > 0 && <ul className="space-y-0.5 text-sm text-destructive">{problems.map(p => <li key={p}>{t(`users.form.problems.${p}`)}</li>)}</ul>}
        {error && <p role="alert" className="text-sm text-destructive">{t(`users.errors.${error}`, { role: errorRole ? roleName(errorRole) : '' })}</p>}
        <div className="flex gap-2"><Button type="button" disabled={busy || problems.length > 0} aria-busy={busy} onClick={save}>{t('users.form.save')}</Button>
          <Button type="button" variant="outline" disabled={busy} onClick={() => { setDraft(null); setError(''); }}>{t('users.form.cancel')}</Button></div>
      </div>
    </div>
  </td></tr>;
  return <div className="space-y-3">
    <div className="flex justify-end"><Button type="button" disabled={busy || !roles.length} onClick={() => open(null)}>{t('users.addUser')}</Button></div>
    {error && !draft && <p role="alert" className="text-sm text-destructive">{t(`users.errors.${error}`, { role: errorRole ? roleName(errorRole) : '' })}</p>}
    <div className={`${tableWrapCls} bg-card`}><table className="w-full min-w-[960px] text-sm">
      <thead className={theadCls}><tr>{(['user', 'role', 'scope', 'extra', 'valid', 'status'] as const).map(k => <th key={k} scope="col" className={thCls}>{t(`users.columns.${k}`)}</th>)}<th scope="col" className={`${thCls} text-right`}>{t('users.columns.action')}</th></tr></thead>
      <tbody className={tbodyCls}>
        {!draft?.key && form}
        {rows.map(row => {
          const revoked = row.status === 'revoked', own = !!row.userId && row.userId === selfUserId;
          const editable = row.source === 'grant' || (row.source === 'group' && !own && allowedRole(row.role as FormRole)) || (row.source === 'setup' && !own && canEditGroup);
          return <Fragment key={row.key}><tr className={`align-top ${revoked ? 'text-muted-foreground opacity-60' : ''}`}>
            <th scope="row" className="px-3 py-3 text-left font-semibold">{row.name}{row.email && row.email !== row.name && <span className="block text-xs font-normal text-muted-foreground">{row.email}</span>}</th>
            <td className="px-3 py-3"><span className="inline-flex items-center gap-1.5"><span aria-hidden className="inline-flex size-6 items-center justify-center rounded-full bg-foreground text-[10px] font-bold text-background">{INITIALS[row.role]}</span>{roleName(row.role)}</span>
              {row.coversName && <span className="block text-xs text-muted-foreground">{t('users.covers', { name: row.coversName })}</span>}</td>
            <td className="px-3 py-3 text-[12.5px]">{row.wholeGroup ? t('users.wholeGroup') : row.scope.join(', ') || '—'}
              {row.notes.includes('orgRoute') && <span className="block text-xs text-muted-foreground">{t('users.fromOrganisation')}</span>}
              {row.notes.includes('oldSetup') && <span className="block text-xs text-muted-foreground">{t('users.oldSetup')}</span>}
              {row.notes.includes('oldSetupGrant') && <span className="block text-xs text-muted-foreground">{t('users.oldSetupGrant')}</span>}
              {row.notes.includes('security') && <span className="block text-xs text-muted-foreground">{t('users.fromSecurity')}</span>}</td>
            <td className="px-3 py-3 text-[12.5px]">{row.extra.join(', ') || '—'}</td>
            <td className="px-3 py-3 text-[12.5px]">{row.validFrom ? `${row.validFrom} – ${row.validTo ?? ''}` : '—'}</td>
            <td className="px-3 py-3"><HomePill tone={row.status === 'active' ? 'ok' : row.status === 'inactive' ? 'warn' : 'mute'}>{t(`users.${row.status}`)}{row.notes.filter(n => n !== 'orgRoute' && n !== 'oldSetup' && n !== 'oldSetupGrant' && n !== 'security').map(n => ` · ${t(`users.notes.${n}`)}`).join('')}</HomePill></td>
            <td className="px-3 py-3"><div className="flex flex-wrap justify-end gap-1.5">
              {editable && !revoked && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => open(row)} aria-label={t('users.editFor', { name: row.name })}>{t('users.edit')}</Button>}
              {row.source === 'setup' && editable && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => open(row, true)} aria-label={t('users.revokeFor', { name: row.name })}>{t('users.revoke')}</Button>}
              {row.source === 'security' && <span className="text-xs text-muted-foreground">{t('users.changeInSecurity')}</span>}
              {row.source === 'seat' && row.seats?.some(s => !s.locked) && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => removeOld(row)} aria-label={t('users.removeOldFor', { name: row.name })}>{t('users.removeOld')}</Button>}
              {row.status === 'active' && row.userId && row.userId !== selfUserId && <form action={beginRewardViewAsAction}><input type="hidden" name="userId" value={row.userId}/>
                <Button type="submit" size="sm" variant="outline" aria-label={t('users.viewAsFor', { name: row.name })}>{t('users.viewAs')}</Button></form>}
            </div></td>
          </tr>{draft?.key === row.key && form}</Fragment>;
        })}
        {!rows.length && !draft && <tr><td colSpan={7} className="px-3 py-6 text-sm text-muted-foreground">{t('users.empty')}</td></tr>}
      </tbody></table></div>
  </div>;
}
