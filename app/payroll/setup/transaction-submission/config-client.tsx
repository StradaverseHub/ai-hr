'use client';

import { useEffect, useId, useRef, useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { inAppHref, redrawPageKeepingFrame } from '@/lib/action-navigation';
import { AFTER_CUTOFF, type AfterCutoff } from '@/lib/payroll-txn-submission-model';
import { criteriaInUse, withCriterion, type CriteriaValues } from '@/lib/criteria-values';
import type { CriteriaField } from '@/core/org-criteria-form';
import { CriteriaControl } from '@/components/criteria-filter';
import { Card, inputCls } from '@/components/ui';
import { Button } from '@/components/ui/button';
import { ChipMultiSelect } from '@/components/ui/chip-multi-select';
import { submissionLookupAction, submissionSettingsAction, type SubmissionActionResult } from '../../transaction-submission/actions';
import { useRefusal } from '../../transaction-submission/submission-client';

/**
 * Board aa66fa72 (6e7d2d2f before it) — the islands of Payroll > Settings > Transaction Submission Settings: the one form of a
 * configuration (who submits, for whom, which Pay Items, until when), its on/off button and a company's notices. What they
 * send is checked again and stored by core/payroll-txn-submission-config.ts; after a save the page below the app frame is
 * drawn again, so the table shows what the server saved.
 *
 * THE FORM HOLDS STILL. Search results open over the page, chosen people, companies and Pay Items sit in boxes of a fixed
 * height that scroll inside, a chosen filter shows on its own control, and the number of matching employees keeps its place
 * while it is counted again.
 */
type Person = { appUserId: string; name: string; employeeCode: string | null; employedBy: string | null };
type Named = { id: string; name: string };
type PayItem = Named & { code: string };
export type EditedConfig = {
  id: string; version: number; name: string; description: string | null; active: boolean; manageable: boolean; used: boolean; outsideCompanies: number;
  companyIds: string[]; masterEmployees: Person[]; payItems: PayItem[]; criteria: Record<string, unknown>; cutoffDay: number | null; afterCutoff: AfterCutoff;
};
const BASE = '/payroll/setup/transaction-submission';
/** Offers shown at once under a search box; typing narrows them. */
const OFFERS = 50;

/** What is chosen, each with its remove button, in a box of a fixed height. */
function Chosen({ items, onRemove, empty, tall = false }: { items: { id: string; text: string }[]; onRemove?: (id: string) => void; empty: string; tall?: boolean }) {
  const t = useTranslations('payroll.transactionSubmission');
  return (
    <ul className={`flex flex-wrap content-start gap-2 overflow-y-auto text-sm ${tall ? 'h-28' : 'h-16'}`} data-chosen>
      {!items.length && <li className="text-muted-foreground">{empty}</li>}
      {items.map((i) => (
        <li key={i.id} className="inline-flex h-7 max-w-full items-center gap-1 rounded-md bg-primary/10 pl-2.5 pr-1 text-primary">
          <span className="truncate">{i.text}</span>
          {onRemove && <button type="button" className="grid size-6 shrink-0 place-items-center rounded hover:bg-primary/20" aria-label={t('settings.removePerson', { name: i.text })} onClick={() => onRemove(i.id)}>×</button>}
        </li>
      ))}
    </ul>
  );
}

type Offer = { id: string; text: string; note?: string | null };
/** A search box whose results open over the page. `find` answers the typed text (null: type more first). */
function PickBox({ name, placeholder, none, find, chosen, onPick }: {
  name: string; placeholder: string; none: string; find: (term: string) => Promise<Offer[] | null> | Offer[] | null; chosen: readonly string[]; onPick: (offer: Offer) => void;
}) {
  const t = useTranslations('payroll.transactionSubmission');
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const latest = useRef(0);
  const [term, setTerm] = useState('');
  const [offers, setOffers] = useState<Offer[] | null>(null);
  const [open, setOpen] = useState(false);
  const ask = (text: string, wait: number) => {
    const turn = ++latest.current;
    setTimeout(async () => {
      if (turn !== latest.current) return;
      const found = await find(text.trim());
      if (turn === latest.current) setOffers(found);
    }, wait);
  };
  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', outside);
    return () => document.removeEventListener('mousedown', outside);
  }, [open]);
  return (
    <div ref={root} className="relative max-w-xl" data-pick-box={name} onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); } }}>
      <input type="search" className={inputCls} value={term} maxLength={100} placeholder={placeholder} aria-label={placeholder} aria-expanded={open && offers !== null} aria-controls={id} autoComplete="off"
        onFocus={() => { setOpen(true); ask(term, 0); }} onChange={(e) => { setTerm(e.target.value); setOpen(true); ask(e.target.value, 250); }}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); setOpen(true); ask(term, 0); } }} />
      {open && offers && (
        <ul id={id} className="absolute inset-x-0 z-50 mt-1 max-h-64 divide-y divide-border overflow-y-auto rounded-md border border-border bg-popover text-sm text-popover-foreground shadow-lg">
          {!offers.length && <li role="status" className="px-3 py-2 text-muted-foreground">{none}</li>}
          {offers.map((o) => {
            const there = chosen.includes(o.id);
            return (
              <li key={o.id}>
                <button type="button" className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-muted disabled:text-muted-foreground disabled:hover:bg-transparent" disabled={there} onClick={() => onPick(o)}>
                  <span className="min-w-0"><span className="block truncate">{o.text}</span>{o.note && <span className="block truncate text-xs text-muted-foreground">{o.note}</span>}</span>
                  <span className="shrink-0 text-xs">{t(there ? 'settings.added' : 'settings.addPerson')}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

type Matches = { count: number; employees: { employeeCode: string | null; name: string; company: string }[] };
/** "N employees match today", counted by the server for the companies and fields as they stand, with the list on request. */
function MatchBar({ companyIds, criteria }: { companyIds: string[]; criteria: CriteriaValues }) {
  const t = useTranslations('payroll.transactionSubmission');
  const [found, setFound] = useState<Matches | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [counting, setCounting] = useState(false);
  const [listed, setListed] = useState(false);
  const asked = JSON.stringify([companyIds, criteria]);
  useEffect(() => {
    const [ids, fields] = JSON.parse(asked) as [string[], CriteriaValues];
    setError(null);
    if (!ids.length) { setFound(null); setCounting(false); return; }
    let current = true;
    setCounting(true);
    const timer = setTimeout(async () => {
      const r = await submissionLookupAction({ kind: 'eligible', companyIds: ids, criteria: fields });
      if (!current) return;
      setCounting(false);
      if (r.ok) setFound(r.eligible ?? null); else setError(r.code);
    }, 400);
    return () => { current = false; clearTimeout(timer); };
  }, [asked]);
  const known = !error && companyIds.length > 0 && found;
  return (
    <div className="rounded-md border border-border bg-accent/40" data-match-bar aria-busy={counting}>
      <p role="status" className="flex flex-col items-start gap-x-3 gap-y-1 px-3 py-2 text-sm sm:flex-row sm:items-center">
        <strong className={`min-h-10 font-semibold sm:min-h-0 ${counting ? 'text-muted-foreground' : ''}`} data-match-count={known && !counting ? found.count : undefined}>
          {error ? t(`error.${error}` as never) : !companyIds.length ? t('settings.matchNoCompany') : known ? t('settings.matchCount', { count: found.count }) : t('settings.matchCounting')}</strong>
        <button type="button" className="text-primary underline underline-offset-4 hover:no-underline disabled:text-muted-foreground disabled:no-underline" disabled={!known || !found.count} aria-expanded={listed}
          onClick={() => setListed(!listed)}>{t(listed ? 'settings.matchHide' : 'settings.matchSee')}</button>
      </p>
      {listed && known && found.count > 0 && (
        <div className="max-h-64 overflow-y-auto border-t border-border px-3 py-2 text-sm" data-match-list>
          <ul className="space-y-1">
            {found.employees.map((e, i) => <li key={i}>{e.employeeCode ?? '—'} {e.name} <span className="text-xs text-muted-foreground">{e.company}</span></li>)}
          </ul>
          {found.count > found.employees.length && <p className="mt-1 text-xs text-muted-foreground">{t('settings.matchMore', { count: found.count - found.employees.length })}</p>}
        </div>
      )}
    </div>
  );
}

function Part({ title, help, className, children, part }: { title: string; help?: string; className?: string; children: ReactNode; part: string }) {
  return (
    <Card className={`space-y-3 p-4 ${className ?? ''}`} data-config-part={part}>
      <h2 className="text-sm font-semibold">{title}</h2>
      {help && <p className="text-sm text-muted-foreground">{help}</p>}
      {children}
    </Card>
  );
}
/** The stored fields as the controls hold them: lists as they are, a date or a number as text. */
const valuesOf = (criteria: Record<string, unknown>): CriteriaValues => Object.fromEntries(Object.entries(criteria).map(([k, v]) => [k, Array.isArray(v) ? v.map(String) : String(v)]));

/** Create or change one configuration, on one page. Read-only when it holds a company outside the caller's administration. */
export function ConfigEditor({ config, companies, payItems, fields, moreFields }: {
  config: EditedConfig | null; companies: Named[]; payItems: PayItem[];
  /** The eligibility fields always shown, and those behind "More fields" (core/org-criteria-form.ts, with this caller's choices). */
  fields: CriteriaField[]; moreFields: CriteriaField[];
}) {
  const t = useTranslations('payroll.transactionSubmission');
  const tc = useTranslations('components.criteriaFilter');
  const router = useRouter();
  const refusal = useRefusal();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const shown = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (message) shown.current?.scrollIntoView?.({ block: 'nearest' }); }, [message]);
  const [name, setName] = useState(config?.name ?? '');
  const [description, setDescription] = useState(config?.description ?? '');
  const [active, setActive] = useState(config?.active ?? true);
  const [companyIds, setCompanyIds] = useState<string[]>(config?.companyIds ?? (companies.length === 1 ? [companies[0].id] : []));
  const [people, setPeople] = useState<Offer[]>(config?.masterEmployees.map(personOffer) ?? []);
  const [criteria, setCriteria] = useState<CriteriaValues>(() => valuesOf(config?.criteria ?? {}));
  const [items, setItems] = useState<Offer[]>(config?.payItems.map(payItemOffer) ?? []);
  const [cutoffDay, setCutoffDay] = useState(config?.cutoffDay == null ? '' : String(config.cutoffDay));
  const [afterCutoff, setAfterCutoff] = useState<AfterCutoff>(config?.afterCutoff ?? 'refuse');
  const moreInUse = criteriaInUse({ key: 'more', title: '', fields: moreFields }, criteria);
  const [more, setMore] = useState(moreInUse > 0);
  const readOnly = config !== null && !config.manageable;
  const offered = new Set(payItems.map((p) => p.id));
  const companyName = new Map(companies.map((c) => [c.id, c.name]));
  const finish = (r: SubmissionActionResult) => {
    setMessage(refusal(r));
    const next = r.ok ? inAppHref(r.navigate) : null;
    if (next) router.push(next);
  };
  const save = () => start(async () => finish(await submissionSettingsAction({ op: 'saveConfig', ...(config ? { id: config.id, expectedVersion: config.version } : {}), name,
    ...(config?.description ? { description } : {}), active, companyIds, masterEmployeeIds: people.map((p) => p.id), criteria, componentIds: items.map((i) => i.id), cutoffDay: cutoffDay.trim() || null, afterCutoff })));
  const findPeople = async (term: string): Promise<Offer[] | null> => {
    if (term.length < 2) return null;
    const r = await submissionLookupAction({ kind: 'people', term });
    return r.ok ? (r.people ?? []).map(personOffer) : [];
  };
  const findPayItems = (term: string): Offer[] => payItems.map(payItemOffer).filter((p) => p.text.toLowerCase().includes(term.toLowerCase())).slice(0, OFFERS);
  const control = (f: CriteriaField) => (
    <div key={f.name} data-criteria-field={f.name} className="min-w-0"><CriteriaControl field={f} value={criteria[f.name]} onChange={(v) => setCriteria((cur) => withCriterion(cur, f.name, v))} /></div>
  );
  const caption = 'block text-xs font-medium text-muted-foreground';
  return (
    <div className="space-y-4" data-config-editor={config?.id ?? 'new'}>
      {readOnly && <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm" data-config-read-only>{t('settings.readOnly', { count: config.outsideCompanies })}</p>}
      <fieldset className="min-w-0 space-y-4" disabled={pending || readOnly}>
        <Part part="information" title={t('settings.partInformation')}>
          <div className="grid grid-cols-1 gap-x-4 gap-y-3 md:grid-cols-3">
            <label className="space-y-1.5"><span className={caption}>{t('settings.name')} *</span>
              <input className={inputCls} value={name} maxLength={120} required onChange={(e) => setName(e.target.value)} /></label>
            <div className="min-w-0 space-y-1.5" data-config-companies>
              <ChipMultiSelect name="companyIds" label={`${t('settings.companies')} *`} options={companies.map((c) => ({ value: c.id, label: c.name }))} value={companyIds} onSelectionChange={setCompanyIds}
                addPlaceholder={t('settings.companiesChoose')} removeLabelFor={(label) => t('settings.removePerson', { name: label })} searchPlaceholder={tc('search')} noResultsLabel={tc('noResults')}
                triggerSummaryFor={(n) => tc('selectedCount', { count: n })} summaryThreshold={0} />
              <Chosen items={companyIds.map((id) => ({ id, text: companyName.get(id) ?? '—' }))} empty={t('settings.companiesNone')} onRemove={readOnly ? undefined : (id) => setCompanyIds((cur) => cur.filter((c) => c !== id))} />
            </div>
            <label className="space-y-1.5"><span className={caption}>{t('statusLabel')}</span>
              <select className={inputCls} value={active ? 'active' : 'inactive'} onChange={(e) => setActive(e.target.value === 'active')}>
                <option value="active">{t('settings.active')}</option><option value="inactive">{t('settings.inactive')}</option>
              </select></label>
            {config?.description && <label className="space-y-1.5 md:col-span-3"><span className={caption}>{t('descriptionLabel')}</span>
              <input className={inputCls} value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} /></label>}
          </div>
        </Part>

        <Part part="people" title={t('settings.partPeople')} help={t('settings.partPeopleHelp')}>
          {!readOnly && <PickBox name="people" placeholder={t('settings.peopleSearch')} none={t('settings.nobodyFound')} find={findPeople} chosen={people.map((p) => p.id)} onPick={(p) => setPeople((cur) => [...cur, p])} />}
          <Chosen tall items={people} empty={t('settings.none')} onRemove={readOnly ? undefined : (id) => setPeople((cur) => cur.filter((p) => p.id !== id))} />
        </Part>

        <Part part="eligibility" title={t('settings.partEligibility')} help={t('settings.partEligibilityHelp')}>
          <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
            {fields.map(control)}
            <div className="flex items-end pb-2">
              <button type="button" className="text-sm text-primary underline underline-offset-4 hover:no-underline" aria-expanded={more} onClick={() => setMore(!more)}>
                {t(more ? 'settings.fewerFields' : 'settings.moreFields')}{!more && moreInUse > 0 ? ` (${tc('chosen', { count: moreInUse })})` : ''}</button>
            </div>
          </div>
          {more && <div className="grid grid-cols-1 gap-x-4 gap-y-3 border-t border-border pt-3 sm:grid-cols-2 lg:grid-cols-3" data-more-fields>{moreFields.map(control)}</div>}
          <p className="text-xs text-muted-foreground">{t('settings.eligibilityWhen')}</p>
          <MatchBar companyIds={companyIds} criteria={criteria} />
        </Part>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Part part="pay-items" title={t('settings.partPayItems')}>
            {!readOnly && <PickBox name="pay-items" placeholder={t('settings.payItemsSearch')} none={t('settings.noPayItemFound')} find={findPayItems} chosen={items.map((i) => i.id)} onPick={(p) => setItems((cur) => [...cur, p])} />}
            <Chosen tall items={items.map((i) => (offered.has(i.id) ? i : { id: i.id, text: `${i.text} (${t('settings.notOffered')})` }))} empty={t('settings.none')} onRemove={readOnly ? undefined : (id) => setItems((cur) => cur.filter((i) => i.id !== id))} />
          </Part>
          <Part part="cutoff" title={t('settings.partCutoff')}>
            <label className="flex flex-wrap items-center gap-3 text-sm">
              <input type="number" min={1} max={31} step={1} inputMode="numeric" className={`${inputCls} max-w-24`} aria-label={t('settings.partCutoffDay')} value={cutoffDay} onChange={(e) => setCutoffDay(e.target.value)} />
              <span className="min-w-0 flex-1 text-muted-foreground">{t('settings.cutoffOf')}</span>
            </label>
            <fieldset className="space-y-1.5 text-sm disabled:opacity-60" disabled={!cutoffDay.trim()}>
              <legend className="mb-1.5">{t('settings.cutoffAfter')}</legend>
              {AFTER_CUTOFF.map((v) => (
                <label key={v} className="flex items-center gap-2"><input type="radio" name="afterCutoff" value={v} checked={afterCutoff === v} onChange={() => setAfterCutoff(v)} /> {t(`settings.afterCutoff.${v}`)}</label>
              ))}
            </fieldset>
            <p className="text-xs text-muted-foreground">{t('settings.cutoffReturned')}</p>
          </Part>
        </div>
      </fieldset>

      {/* Why it was not saved stands beside the buttons (under them on a phone), so nothing moves when it comes or goes. */}
      <div className="flex flex-wrap items-start gap-2">
        {config && !readOnly && (
          <span className="flex min-h-9 flex-wrap items-center gap-2">
            <Button type="button" variant="outline" disabled={pending || config.used} data-config-delete onClick={() => {
              if (!window.confirm(t('settings.deleteConfirm', { name: config.name }))) return;
              start(async () => finish(await submissionSettingsAction({ op: 'deleteConfig', id: config.id, expectedVersion: config.version })));
            }}>{t('settings.delete')}</Button>
            {config.used && <span className="text-xs text-muted-foreground">{t('settings.usedHint')}</span>}
          </span>
        )}
        {message && <p ref={shown} role="alert" className="order-last basis-full py-2 text-sm text-destructive sm:order-none sm:min-w-0 sm:flex-1 sm:basis-64">{message}</p>}
        <span className="ml-auto flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={pending} onClick={() => router.push(BASE)}>{t(readOnly ? 'settings.close' : 'cancel')}</Button>
          {!readOnly && <Button type="button" disabled={pending} data-config-save onClick={save}>{t('settings.save')}</Button>}
        </span>
      </div>
    </div>
  );
}
const personOffer = (p: Person): Offer => ({ id: p.appUserId, text: `${p.employeeCode ?? '—'} ${p.name}`, note: p.employedBy });
const payItemOffer = (p: PayItem): Offer => ({ id: p.id, text: `${p.code} ${p.name}` });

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
    <fieldset className="space-y-2" disabled={pending} aria-label={t('settings.noticeTitle')} data-notice-editor>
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
