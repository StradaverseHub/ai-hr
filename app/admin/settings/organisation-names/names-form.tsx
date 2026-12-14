'use client';
import { useActionState, useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { ActionButton } from '@/components/ui/action-button';
import { Card, btnPrimary, inputCls } from '@/components/ui';
import { localeNames } from '@/i18n/config';
import { ORGANISATION_LEVEL_FORMS, ORGANISATION_LEVELS, ORGANISATION_NAME_MAX_LENGTH, ORGANISATION_ROLES } from '@/lib/organisation-names';
import type { OrganisationNamesView } from '@/core/organisation-names';
import { saveOrganisationNamesAction, type OrganisationNamesResult } from './actions';

/**
 * One section per language; in each, the three levels (top down) and the role titles. A field shows the tenant's own
 * name, or is blank with the default as its placeholder: blank means "use the default".
 */
export function OrganisationNamesForm({ view }: { view: OrganisationNamesView }) {
  const t = useTranslations('organisationNames');
  const [state, action, pending] = useActionState(saveOrganisationNamesAction, { status: 'idle' } as OrganisationNamesResult);
  // Every catalogue the frame holds was filled with the old names, so a saved change reloads the whole document.
  useEffect(() => { if (state.status === 'saved') window.location.reload(); }, [state.status]);
  const locked = !view.editable || !view.canEdit;
  const notice = !view.editable ? t('readOnly') : !view.canEdit ? t('viewOnly') : null;
  return <form action={action} className="space-y-6">
    <input type="hidden" name="revision" value={state.revision ?? view.revision}/>
    <p className="text-sm leading-relaxed text-muted-foreground">{t('wordsOnly')}</p>
    {notice && <p role="note" className="rounded-md border border-border bg-muted/40 p-3 text-sm">{notice}</p>}
    {view.languages.map(language => {
      const byTerm = new Map(language.terms.map(entry => [entry.term, entry]));
      const field = (term: (typeof language.terms)[number]['term'], label: string) => {
        const entry = byTerm.get(term)!;
        const id = `${language.locale}-${term}`;
        return <label key={term} htmlFor={id} className="block min-w-0 space-y-1">
          <span className="text-xs font-medium text-muted-foreground">{label}</span>
          <input id={id} name={`${language.locale}:${term}`} lang={language.locale} defaultValue={entry.name ?? ''}
            placeholder={entry.defaultName} maxLength={ORGANISATION_NAME_MAX_LENGTH} disabled={locked}
            className={`${inputCls} w-full`}/>
        </label>;
      };
      return <Card key={language.locale} className="p-0">
        <details open={language.locale === 'en'} className="group">
          <summary className="flex min-h-11 cursor-pointer items-center px-5 py-3 text-base font-semibold">
            <span lang={language.locale}>{localeNames[language.locale]}</span>
          </summary>
          <div className="space-y-6 border-t border-border px-5 py-5">
            {ORGANISATION_LEVELS.map(level => <fieldset key={level} className="space-y-3">
              <legend className="text-sm font-semibold">{t(`levels.${level}.title`)}</legend>
              <p className="text-sm text-muted-foreground">{t(`levels.${level}.help`)}</p>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                {ORGANISATION_LEVEL_FORMS.map(form => field(`${level}.${form}`, t(`forms.${form}`)))}
              </div>
            </fieldset>)}
            <fieldset className="space-y-3">
              <legend className="text-sm font-semibold">{t('roles.title')}</legend>
              <p className="text-sm text-muted-foreground">{t('roles.help')}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                {ORGANISATION_ROLES.map(role => field(`role.${role}`, t(`roles.${role}`)))}
              </div>
            </fieldset>
          </div>
        </details>
      </Card>;
    })}
    {!locked && <div className="flex flex-wrap items-center gap-4">
      <ActionButton aria-busy={pending} type="submit" disabled={pending} className={btnPrimary}>{t(pending ? 'saving' : 'save')}</ActionButton>
      {state.status !== 'idle' && <p role={state.status === 'saved' || state.status === 'unchanged' ? 'status' : 'alert'}
        className={`text-sm ${state.status === 'saved' || state.status === 'unchanged' ? 'text-foreground' : 'text-destructive'}`}>{t(`result.${state.status}`)}</p>}
    </div>}
  </form>;
}
