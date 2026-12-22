'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { inAppHref, redrawPageKeepingFrame } from '@/lib/action-navigation';
import { inputCls, tableWrapCls, tbodyCls, theadCls } from '@/components/ui';
import { Button } from '@/components/ui/button';
import { submissionLookupAction, submissionSettingsAction, type SubmissionActionResult } from '../../transaction-submission/actions';
import { useRefusal } from '../../transaction-submission/submission-client';

/**
 * Board 6e7d2d2f (plan revision 2) — the islands of Payroll > Settings > Transaction Submission Settings. What they send is
 * checked again and stored by core/payroll-txn-submission-config.ts; after a save the page below the app frame is drawn
 * again, so the table shows what the server saved.
 */
type Person = { appUserId: string; name: string; employeeCode: string | null; employedBy: string | null };
type Submitter = Person & { companyIds: string[]; inactiveCompanyIds: string[] };
type Named = { id: string; name: string };
type PayItem = Named & { code: string };
export type EditedConfig = {
  id: string; version: number; name: string; description: string | null; active: boolean; manageable: boolean; used: boolean; outsideCompanies: number;
  masters: Person[]; submitters: Submitter[]; payItems: PayItem[];
};
/** Up to this many companies are shown as ticks in the row; more open in a list. */
const INLINE_COMPANIES = 8;
const label = (p: Person) => `${p.employeeCode ?? '—'} ${p.name}`;

/** Find a person's login by Employee ID or name, in any company the caller administers payroll for, and add them. */
function PeopleSearch({ name, onPick, chosen }: { name: string; onPick: (p: Person) => void; chosen: string[] }) {
  const t = useTranslations('payroll.transactionSubmission');
  const [pending, start] = useTransition();
  const [term, setTerm] = useState('');
  const [found, setFound] = useState<Person[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const search = () => start(async () => {
    if (term.trim().length < 2) return;
    const r = await submissionLookupAction({ kind: 'people', term });
    setError(r.ok ? null : t(`error.${r.code}` as never));
    setFound(r.ok ? r.people ?? [] : null);
  });
  return (
    <div className="space-y-2" data-people-search={name}>
      <span className="flex max-w-xl gap-2">
        <input className={inputCls} aria-label={t(`settings.${name}Search` as never)} placeholder={t(`settings.${name}Search` as never)} value={term} maxLength={100} onChange={(e) => setTerm(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); search(); } }} />
        <Button type="button" variant="outline" disabled={pending} onClick={search}>{t('search')}</Button>
      </span>
      {error && <p role="status" className="text-sm text-destructive">{error}</p>}
      {found && !found.length && <p role="status" className="text-sm text-muted-foreground">{t('settings.nobodyFound')}</p>}
      {!!found?.length && (
        <ul className="max-h-60 max-w-xl divide-y divide-border overflow-auto rounded-md border border-border text-sm">
          {found.map((p) => (
            <li key={p.appUserId} className="flex items-center justify-between gap-3 px-3 py-1.5">
              <span>{label(p)}<span className="block text-xs text-muted-foreground">{p.employedBy ?? '—'}</span></span>
              <Button type="button" size="sm" variant="outline" disabled={chosen.includes(p.appUserId)} onClick={() => onPick(p)}>{t(chosen.includes(p.appUserId) ? 'settings.added' : 'settings.addPerson')}</Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The companies one submitter may submit for: one tick each, and no "all companies". */
function CompanyTicks({ companies, submitter, onChange }: { companies: Named[]; submitter: Submitter; onChange: (ids: string[]) => void }) {
  const t = useTranslations('payroll.transactionSubmission');
  const [open, setOpen] = useState(false);
  const ticked = new Set(submitter.companyIds);
  const inline = companies.length <= INLINE_COMPANIES;
  const toggle = (id: string) => onChange(ticked.has(id) ? submitter.companyIds.filter((c) => c !== id) : [...submitter.companyIds, id]);
  return (
    <div className="space-y-1">
      {!inline && <p>{companies.filter((c) => ticked.has(c.id)).map((c) => c.name).join(', ') || t('settings.noCompanyTicked')}{' '}
        <button type="button" className="text-primary hover:underline" aria-expanded={open} onClick={() => setOpen(!open)}>{t(open ? 'settings.closeCompanies' : 'settings.chooseCompanies')}</button></p>}
      {(inline || open) && (
        <div className={inline ? 'flex flex-wrap gap-x-4 gap-y-1' : 'grid max-h-60 gap-1 overflow-auto rounded-md border border-border p-2 md:grid-cols-2'}>
          {companies.map((c) => (
            <label key={c.id} className="flex items-center gap-2">
              <input type="checkbox" checked={ticked.has(c.id)} onChange={() => toggle(c.id)} aria-label={t('settings.tickCompany', { person: submitter.name, company: c.name })} /> {c.name}
            </label>
          ))}
        </div>
      )}
      {submitter.inactiveCompanyIds.some((c) => !ticked.has(c)) && <p className="text-xs text-muted-foreground">{t('settings.carriedOver', {
        list: companies.filter((c) => submitter.inactiveCompanyIds.includes(c.id) && !ticked.has(c.id)).map((c) => c.name).join(', ') })}</p>}
    </div>
  );
}

/** Create or change one configuration. Read-only when it holds a company outside the caller's administration. */
export function ConfigEditor({ config, companies, payItems }: { config: EditedConfig | null; companies: Named[]; payItems: PayItem[] }) {
  const t = useTranslations('payroll.transactionSubmission');
  const router = useRouter();
  const refusal = useRefusal();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [name, setName] = useState(config?.name ?? '');
  const [description, setDescription] = useState(config?.description ?? '');
  const [active, setActive] = useState(config?.active ?? true);
  const [masters, setMasters] = useState<Person[]>(config?.masters ?? []);
  const [submitters, setSubmitters] = useState<Submitter[]>(config?.submitters ?? []);
  const [items, setItems] = useState<string[]>(config?.payItems.map((p) => p.id) ?? []);
  const readOnly = config !== null && !config.manageable;
  // A permitted Pay Item that can no longer be offered (archived, or priced differently now) stays listed until it is unticked.
  const offered = new Set(payItems.map((p) => p.id));
  const listed = [...payItems, ...(config?.payItems.filter((p) => !offered.has(p.id)) ?? [])];
  const finish = (r: SubmissionActionResult) => {
    const refused = refusal(r);
    setMessage(refused);
    const next = r.ok ? inAppHref(r.navigate) : null;
    if (next) router.push(next);
  };
  const save = () => start(async () => finish(await submissionSettingsAction({ op: 'saveConfig', ...(config ? { id: config.id, expectedVersion: config.version } : {}), name, description, active,
    masterIds: masters.map((p) => p.appUserId), submitters: submitters.map((p) => ({ appUserId: p.appUserId, companyIds: p.companyIds })), componentIds: items })));
  return (
    <div className="space-y-5" data-config-editor={config?.id ?? 'new'}>
      <h2 className="text-base font-semibold">{!config ? t('settings.newTitle') : t(readOnly ? 'settings.viewTitle' : 'settings.editTitle', { name: config.name })}</h2>
      {readOnly && <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm" data-config-read-only>{t('settings.readOnly', { count: config.outsideCompanies })}</p>}
      <fieldset className="space-y-5" disabled={pending || readOnly}>
        <div className="grid gap-3 md:grid-cols-3">
          <label className="space-y-1 text-sm"><span>{t('settings.name')}</span>
            <input className={inputCls} value={name} maxLength={120} required onChange={(e) => setName(e.target.value)} /></label>
          <label className="space-y-1 text-sm"><span>{t('descriptionLabel')}</span>
            <input className={inputCls} value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} /></label>
          <label className="space-y-1 text-sm"><span>{t('statusLabel')}</span>
            <select className={inputCls} value={active ? 'active' : 'inactive'} onChange={(e) => setActive(e.target.value === 'active')}>
              <option value="active">{t('settings.active')}</option><option value="inactive">{t('settings.inactive')}</option>
            </select></label>
        </div>

        <section className="space-y-2" data-config-masters>
          <h3 className="text-sm font-medium">{t('settings.masters')}</h3>
          <p className="text-xs text-muted-foreground">{t('settings.mastersHelp')}</p>
          {!readOnly && <PeopleSearch name="masters" chosen={masters.map((p) => p.appUserId)} onPick={(p) => setMasters((cur) => [...cur, p])} />}
          {masters.length === 0 ? <p className="text-sm text-muted-foreground">{t('settings.none')}</p> : (
            <ul className="flex flex-wrap gap-2 text-sm">
              {masters.map((p) => (
                <li key={p.appUserId} className="inline-flex items-center gap-2 rounded-full border border-border px-3 py-1">{label(p)}
                  <button type="button" className="text-muted-foreground hover:text-foreground" aria-label={t('settings.removePerson', { name: p.name })}
                    onClick={() => setMasters((cur) => cur.filter((x) => x.appUserId !== p.appUserId))}>×</button></li>
              ))}
            </ul>
          )}
        </section>

        <section className="space-y-2" data-config-submitters>
          <h3 className="text-sm font-medium">{t('settings.submittersTitle')}</h3>
          {!readOnly && <PeopleSearch name="submitters" chosen={submitters.map((p) => p.appUserId)}
            onPick={(p) => setSubmitters((cur) => [...cur, { ...p, companyIds: [], inactiveCompanyIds: [] }])} />}
          {submitters.length === 0 ? <p className="text-sm text-muted-foreground">{t('settings.none')}</p> : (
            <div className={tableWrapCls}>
              <table className="w-full text-sm">
                <thead className={theadCls}><tr><th className="px-3 py-2">{t('employee')}</th><th className="px-3 py-2">{t('settings.employedBy')}</th>
                  <th className="px-3 py-2">{t('settings.maySubmitFor')}</th><th className="px-3 py-2"><span className="sr-only">{t('settings.remove')}</span></th></tr></thead>
                <tbody className={tbodyCls}>
                  {submitters.map((p) => (
                    <tr key={p.appUserId} data-submitter={p.appUserId}>
                      <td className="px-3 py-2">{label(p)}</td>
                      <td className="px-3 py-2">{p.employedBy ?? '—'}</td>
                      <td className="px-3 py-2"><CompanyTicks companies={companies} submitter={p}
                        onChange={(companyIds) => setSubmitters((cur) => cur.map((x) => (x.appUserId === p.appUserId ? { ...x, companyIds } : x)))} /></td>
                      <td className="px-3 py-2"><button type="button" className="text-primary hover:underline" aria-label={t('settings.removePerson', { name: p.name })}
                        onClick={() => setSubmitters((cur) => cur.filter((x) => x.appUserId !== p.appUserId))}>{t('settings.remove')}</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-xs text-muted-foreground">{t('settings.submittersHelp')}</p>
        </section>

        <section className="space-y-2" data-config-pay-items>
          <h3 className="text-sm font-medium">{t('settings.payItemsTitle')}</h3>
          {listed.length === 0 && <p className="text-sm text-muted-foreground">{t('settings.noPayItems')}</p>}
          <div className="grid max-h-80 gap-1 overflow-auto md:grid-cols-3">
            {listed.map((p) => (
              <label key={p.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={items.includes(p.id)} onChange={() => setItems((cur) => (cur.includes(p.id) ? cur.filter((x) => x !== p.id) : [...cur, p.id]))} />
                {p.code} {p.name}{!offered.has(p.id) && <span className="text-xs text-muted-foreground">({t('settings.notOffered')})</span>}
              </label>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">{t('settings.payItemsHelp')}</p>
        </section>
      </fieldset>

      {message && <p role="alert" className="rounded-md border border-destructive/40 px-3 py-2 text-sm text-destructive">{message}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {!readOnly && <Button type="button" disabled={pending} onClick={save}>{t('settings.save')}</Button>}
        <Button type="button" variant="outline" disabled={pending} onClick={() => router.push('/payroll/setup/transaction-submission')}>{t(readOnly ? 'settings.close' : 'cancel')}</Button>
        {config && !readOnly && (
          <>
            <Button type="button" variant="outline" disabled={pending || config.used} data-config-delete onClick={() => {
              if (!window.confirm(t('settings.deleteConfirm', { name: config.name }))) return;
              start(async () => finish(await submissionSettingsAction({ op: 'deleteConfig', id: config.id, expectedVersion: config.version })));
            }}>{t('settings.delete')}</Button>
            {config.used && <span className="text-xs text-muted-foreground">{t('settings.usedHint')}</span>}
          </>
        )}
      </div>
    </div>
  );
}

/** Activate or deactivate a configuration from the list. */
export function ConfigStatusButton({ id, version, active }: { id: string; version: number; active: boolean }) {
  const t = useTranslations('payroll.transactionSubmission');
  const router = useRouter();
  const refusal = useRefusal();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  return (
    <>
      <button type="button" className="text-primary hover:underline disabled:opacity-50" disabled={pending} data-config-toggle={active ? 'deactivate' : 'activate'} onClick={() => {
        if (active && !window.confirm(t('settings.deactivateConfirm'))) return;
        start(async () => {
          const refused = refusal(await submissionSettingsAction({ op: 'setConfigActive', id, expectedVersion: version, active: !active }));
          setMessage(refused);
          if (!refused) redrawPageKeepingFrame(router);
        });
      }}>{t(active ? 'settings.deactivate' : 'settings.activate')}</button>
      {message && <span role="alert" className="block whitespace-normal text-xs text-destructive">{message}</span>}
    </>
  );
}

/** Who is told when a submission of this company is sent. With nobody chosen, every payroll administrator of it is. */
export function NoticeEditor({ companyId, recipients, candidates }: {
  companyId: string; recipients: { id: string; appUserId: string; name: string; active: boolean }[]; candidates: { appUserId: string; name: string }[];
}) {
  const t = useTranslations('payroll.transactionSubmission');
  const router = useRouter();
  const refusal = useRefusal();
  const [pending, start] = useTransition();
  const [picked, setPicked] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const chosen = new Set(recipients.map((r) => r.appUserId));
  const done = (r: SubmissionActionResult) => {
    const refused = refusal(r);
    setMessage(refused ?? t('saved'));
    if (!refused) { setPicked(''); redrawPageKeepingFrame(router); }
  };
  return (
    <fieldset className="space-y-2 rounded-md border border-border p-3" disabled={pending} data-notice-editor>
      <legend className="px-1 text-sm font-medium">{t('settings.noticeTitle')}</legend>
      <p className="text-sm text-muted-foreground" data-notice-fallback={recipients.some((r) => r.active) ? 'chosen' : 'administrators'}>
        {t(recipients.some((r) => r.active) ? 'settings.noticeChosen' : 'settings.noticeFallback')}</p>
      {recipients.length > 0 && (
        <ul className="space-y-1 text-sm">
          {recipients.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-2">
              <span>{r.name}{!r.active && <span className="text-xs text-muted-foreground"> ({t('settings.noticeInactive')})</span>}</span>
              <Button type="button" size="sm" variant="outline" aria-label={t('settings.removePerson', { name: r.name })}
                onClick={() => start(async () => done(await submissionSettingsAction({ op: 'removeReviewer', reviewerId: r.id })))}>{t('settings.remove')}</Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex max-w-xl flex-wrap items-end gap-2">
        <select className={inputCls} aria-label={t('settings.noticePick')} value={picked} onChange={(e) => setPicked(e.target.value)}>
          <option value="">{t('settings.noticePick')}</option>
          {candidates.filter((c) => !chosen.has(c.appUserId)).map((c) => <option key={c.appUserId} value={c.appUserId}>{c.name}</option>)}
        </select>
        <Button type="button" variant="outline" disabled={!picked} onClick={() => start(async () => done(await submissionSettingsAction({ op: 'addReviewer', companyId, appUserId: picked })))}>{t('settings.addPerson')}</Button>
      </div>
      {message && <p role="status" className="text-sm">{message}</p>}
    </fieldset>
  );
}

/** The company's optional monthly cut-off day (owner, 19 Dec 2026). Later submissions are accepted, marked Late. */
export function CutoffEditor({ companyId, cutoffDay }: { companyId: string; cutoffDay: number | null }) {
  const t = useTranslations('payroll.transactionSubmission');
  const router = useRouter();
  const refusal = useRefusal();
  const [pending, start] = useTransition();
  const [day, setDay] = useState(cutoffDay == null ? '' : String(cutoffDay));
  const [message, setMessage] = useState<string | null>(null);
  return (
    <fieldset className="space-y-2 rounded-md border border-border p-3" disabled={pending} data-cutoff-editor>
      <legend className="px-1 text-sm font-medium">{t('settings.cutoffTitle')}</legend>
      <p className="text-sm text-muted-foreground">{t('settings.cutoffHelp')}</p>
      {message && <p role="status" className="text-sm">{message}</p>}
      <div className="flex flex-wrap items-end gap-2">
        <label className="space-y-1 text-sm">
          <span>{t('settings.cutoffDay')}</span>
          <input type="number" min={1} max={31} step={1} inputMode="numeric" className={inputCls} value={day} onChange={(e) => setDay(e.target.value)} />
        </label>
        <Button type="button" onClick={() => start(async () => {
          const r = await submissionSettingsAction({ op: 'cutoff', companyId, cutoffDay: day.trim() === '' ? null : Number(day) });
          const refused = refusal(r);
          setMessage(refused ?? t('saved'));
          if (!refused) redrawPageKeepingFrame(router);
        })}>{t('settings.saveCutoff')}</Button>
      </div>
    </fieldset>
  );
}
