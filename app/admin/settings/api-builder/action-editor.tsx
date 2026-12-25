'use client';

import { useMemo, useState } from 'react';
import { useFormStatus } from 'react-dom';
import { useTranslations } from 'next-intl';
import { Field, btnGhost, btnPrimary, inputCls } from '@/components/ui';

/**
 * Board 4972accf — the API action editor: name, companies, the connection and path, who is included, the fields and
 * the names the receiver sees, the body shape and batch size. Everything is posted as one JSON field to
 * saveActionAction, which checks the shape; the service checks every value and the person's access to every field in
 * every company. Sensitive fields start unticked and carry a mark. The editor never shows employee data.
 */
export type EditorField = { id: string; label: string; section: string; sensitive: boolean; key: string };
export type EditorConnection = { id: string; name: string; receiverName: string; companyIds: string[] };
export type ActionDraft = {
  id: string | null; expectedVersionId: string | null; name: string; companyIds: string[]; connectionId: string;
  population: 'current' | 'current_and_leavers'; fields: { id: string; key: string }[]; method: 'POST' | 'PUT'; path: string;
  headers: { name: string; value: string }[]; shape: 'envelope' | 'list'; batchSize: number;
};

function Submit({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return <button type="submit" className={btnPrimary} disabled={pending} aria-busy={pending}>{label}</button>;
}

export function ActionEditor({ initial, companies, connections, fields, unreadable, save, cancelHref }: {
  initial: ActionDraft; companies: { id: string; name: string }[]; connections: EditorConnection[]; fields: EditorField[];
  unreadable: string[]; save: (fd: FormData) => Promise<void>; cancelHref: string;
}) {
  const t = useTranslations('apiBuilder');
  const [draft, setDraft] = useState<ActionDraft>(initial);
  const [search, setSearch] = useState('');
  const set = <K extends keyof ActionDraft>(key: K, value: ActionDraft[K]) => setDraft(current => ({ ...current, [key]: value }));
  const chosen = useMemo(() => new Map(draft.fields.map(field => [field.id, field.key])), [draft.fields]);
  const byId = useMemo(() => new Map(fields.map(field => [field.id, field])), [fields]);
  const connection = connections.find(row => row.id === draft.connectionId);
  const uncovered = connection ? draft.companyIds.filter(id => !connection.companyIds.includes(id)) : [];
  const needle = search.trim().toLowerCase();
  const visible = fields.filter(field => !needle || field.label.toLowerCase().includes(needle) || field.section.toLowerCase().includes(needle));
  const toggleField = (field: EditorField, on: boolean) => set('fields', on ? [...draft.fields, { id: field.id, key: field.key }] : draft.fields.filter(row => row.id !== field.id));
  const rename = (id: string, key: string) => set('fields', draft.fields.map(row => row.id === id ? { ...row, key } : row));
  const toggleCompany = (id: string, on: boolean) => set('companyIds', on ? [...draft.companyIds, id] : draft.companyIds.filter(row => row !== id));

  return (
    <form action={save} className="space-y-6">
      <input type="hidden" name="payload" value={JSON.stringify(draft)} />
      <section className="grid gap-4 sm:grid-cols-2" aria-label={t('editor.basics')}>
        <Field label={t('editor.name')} required><input className={inputCls} value={draft.name} maxLength={120} required onChange={event => set('name', event.target.value)} /></Field>
        <Field label={t('editor.connection')} required>
          <select className={inputCls} value={draft.connectionId} required onChange={event => set('connectionId', event.target.value)}>
            <option value="" disabled>{t('editor.chooseConnection')}</option>
            {connections.map(row => <option key={row.id} value={row.id}>{row.name} · {row.receiverName}</option>)}
          </select>
        </Field>
      </section>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t('editor.companies')}</legend>
        <p className="text-xs text-muted-foreground">{t('editor.companiesHelp')}</p>
        <div className="grid max-h-56 gap-1 overflow-y-auto rounded-md border border-border p-3 sm:grid-cols-2">
          {companies.map(company => (
            <label key={company.id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={draft.companyIds.includes(company.id)} onChange={event => toggleCompany(company.id, event.target.checked)} />{company.name}
            </label>
          ))}
        </div>
        {uncovered.length > 0 && <p role="alert" className="text-sm text-destructive">{t('editor.connectionUncovered')}</p>}
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t('editor.population')}</legend>
        {(['current', 'current_and_leavers'] as const).map(value => (
          <label key={value} className="flex items-center gap-2 text-sm">
            <input type="radio" name="population-choice" checked={draft.population === value} onChange={() => set('population', value)} />{t(`population.${value}`)}
          </label>
        ))}
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="text-sm font-medium">{t('editor.fields', { count: draft.fields.length })}</legend>
        <p className="text-xs text-muted-foreground">{t('editor.fieldsHelp')}</p>
        {unreadable.length > 0 && <p role="alert" className="text-sm text-destructive">{t('editor.unreadable', { fields: unreadable.map(id => byId.get(id)?.label ?? id).join(', ') })}</p>}
        {draft.fields.length > 0 && (
          <ol className="space-y-2" aria-label={t('editor.chosenFields')}>
            {draft.fields.map((row, index) => {
              const field = byId.get(row.id);
              return (
                <li key={row.id} className="grid items-center gap-2 sm:grid-cols-[1fr_16rem_auto]">
                  <span className="text-sm">{index + 1}. {field?.label ?? row.id}{field?.sensitive && <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900 dark:bg-amber-500/15 dark:text-amber-200">{t('editor.sensitive')}</span>}</span>
                  <input className={inputCls} aria-label={t('editor.receiverName', { field: field?.label ?? row.id })} value={row.key} maxLength={64} onChange={event => rename(row.id, event.target.value)} />
                  <button type="button" className={btnGhost} onClick={() => set('fields', draft.fields.filter(other => other.id !== row.id))}>{t('editor.remove')}</button>
                </li>
              );
            })}
          </ol>
        )}
        <Field label={t('editor.searchFields')}><input className={inputCls} type="search" value={search} onChange={event => setSearch(event.target.value)} /></Field>
        <div className="grid max-h-72 gap-1 overflow-y-auto rounded-md border border-border p-3 sm:grid-cols-2">
          {visible.map(field => (
            <label key={field.id} className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" checked={chosen.has(field.id)} onChange={event => toggleField(field, event.target.checked)} />
              <span>{field.label} <span className="text-xs text-muted-foreground">· {field.section}</span>{field.sensitive && <span className="ml-1 text-xs text-amber-700 dark:text-amber-300">({t('editor.sensitive')})</span>}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-[8rem_1fr]">
        <legend className="mb-2 text-sm font-medium">{t('editor.sending')}</legend>
        <Field label={t('editor.method')}>
          <select className={inputCls} value={draft.method} onChange={event => set('method', event.target.value as ActionDraft['method'])}><option>POST</option><option>PUT</option></select>
        </Field>
        <Field label={t('editor.path')} required><input className={inputCls} value={draft.path} maxLength={1000} required placeholder="/employees" onChange={event => set('path', event.target.value)} /></Field>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t('editor.headers')}</legend>
        <p className="text-xs text-muted-foreground">{t('editor.headersHelp')}</p>
        {draft.headers.map((header, index) => (
          <div key={index} className="grid gap-2 sm:grid-cols-[14rem_1fr_auto]">
            <input className={inputCls} aria-label={t('editor.headerName')} value={header.name} maxLength={100} onChange={event => set('headers', draft.headers.map((row, i) => i === index ? { ...row, name: event.target.value } : row))} />
            <input className={inputCls} aria-label={t('editor.headerValue')} value={header.value} maxLength={1000} onChange={event => set('headers', draft.headers.map((row, i) => i === index ? { ...row, value: event.target.value } : row))} />
            <button type="button" className={btnGhost} onClick={() => set('headers', draft.headers.filter((_, i) => i !== index))}>{t('editor.remove')}</button>
          </div>
        ))}
        {draft.headers.length < 20 && <button type="button" className={btnGhost} onClick={() => set('headers', [...draft.headers, { name: '', value: '' }])}>{t('editor.addHeader')}</button>}
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-medium">{t('editor.body')}</legend>
        <div className="space-y-2">
          {(['envelope', 'list'] as const).map(value => (
            <label key={value} className="flex items-start gap-2 text-sm">
              <input type="radio" className="mt-1" name="shape-choice" checked={draft.shape === value} onChange={() => set('shape', value)} />
              <span>{t(`shape.${value}`)}<span className="block text-xs text-muted-foreground">{t(`shape.${value}Help`)}</span></span>
            </label>
          ))}
        </div>
        <Field label={t('editor.batchSize')}><input className={inputCls} type="number" min={1} max={1000} value={draft.batchSize} onChange={event => set('batchSize', Number(event.target.value))} /></Field>
      </fieldset>

      <div className="flex flex-wrap gap-2">
        <Submit label={t(draft.id ? 'editor.saveChanges' : 'editor.create')} />
        <a href={cancelHref} className={btnGhost}>{t('editor.cancel')}</a>
      </div>
      {draft.id && <p className="text-xs text-muted-foreground">{t('editor.reapprovalNote')}</p>}
    </form>
  );
}
