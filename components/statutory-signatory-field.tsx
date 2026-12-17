'use client';

/**
 * Board 3c2cbc4e — ONE STATUTORY BODY'S AUTHORISED SIGNATORY, on its card of the Statutory setup screen
 * (components/statutory-setup-screen.tsx): the server-searched field, and the warning with its "Keep this signatory
 * for now" tick while a saved signatory who has left is still selected.
 *
 * Its own component, in its own file, because it holds the one piece of client state the card needs: which person is
 * selected right now, so the warning and the tick go away the moment the administrator picks someone else or clears
 * the box. The card itself keeps no client state (r353's open-card state stays gone; the card IS the form,
 * test/company-panel-bank-statutory-layout.test.ts).
 *
 * Renders two siblings into the card's grid: the captioned field, and (only while the saved, inactive signatory is
 * still selected) the warning spanning the row.
 */
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  SignatorySearchField,
  selectionFromSaved,
  type SignatorySearchLabels,
  type SignatorySelection,
} from './signatory-search-field';
import type { SavedSignatory, SignatoryCandidate } from '@/lib/signatory-candidate';

export function StatutorySignatoryField({
  authority,
  companyId,
  companyName,
  savedPersonId,
  saved,
  search,
}: {
  authority: string;
  companyId: string;
  /** Heading of the search's first result group (this company's employees). */
  companyName: string;
  /** The signatory id on record for this body, if any (company_statutory_authority.signatory_person_id). */
  savedPersonId: string | null;
  /** That person as the shared signatory owner describes them (core/statutory-signatory.ts), when it could. */
  saved: SavedSignatory | null;
  search: (companyId: string, query: string) => Promise<SignatoryCandidate[]>;
}) {
  const t = useTranslations('admin.organization');
  const ts = useTranslations('people.employeeStatus');
  /**
   * THE SAVED SIGNATORY, NAMED. The page reads it through the shared signatory owner, wherever they work, so a
   * director employed by a sister company is shown by name rather than as "Former employee".
   * `authoritySignatoryFormer` survives only for a saved id that owner could not describe, so the hidden input still
   * posts the id already on record.
   */
  const initial: SignatorySelection | null = saved
    ? selectionFromSaved(saved)
    : savedPersonId
      ? { personId: savedPersonId, name: t('authoritySignatoryFormer'), employeeCode: null, position: null,
          companyName: null, sameCompany: true, active: true, employed: false, status: null }
      : null;
  /** The saved signatory has left: named, warned, never replaced without the administrator choosing. */
  const savedInactive = !!saved && !saved.active;
  const [chosen, setChosen] = useState<string | null>(initial?.personId ?? null);
  const keepingInactive = savedInactive && chosen === saved?.personId;
  const labels: SignatorySearchLabels = {
    placeholder: t('signatorySearchPlaceholder'),
    ariaLabel: t('signatorySearchLabel'),
    resultsLabel: t('signatorySearchResults'),
    noMatches: t('signatoryNoMatches'),
    searching: t('signatorySearching'),
    clear: t('signatoryClear'),
    otherCompanies: t('signatoryGroupOtherCompanies'),
    otherCompany: t('signatoryOtherCompany'),
    last: (details) => t('signatoryLast', { details }),
    inactive: ts('resigned'),
    notEmployee: t('signatoryNotEmployee'),
    status: {
      probation: ts('probation'),
      active: ts('active'),
      active_serving_notice: ts('active_serving_notice'),
      resigned: ts('resigned'),
      blacklisted: ts('blacklisted'),
      withhold: ts('withhold'),
    },
  };

  return (
    <>
      {/* Not a <Field>: that WRAPS its children in a <label>, and this control is a div holding two inputs plus a
          clear button — a wrapping label would attach itself to whichever input came first and every click on the
          row would re-focus the text box. The caption points at the field's own id instead. `fieldLabel` is kept
          on the prop because lib/tab-save-dom.ts reads it for a change summary (§4 of
          test/15e5bd93-statutory-screen.dom.test.tsx). */}
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`sig-${authority}`} className="text-xs font-medium text-muted-foreground">
          {t('authoritySignatory')}
        </label>
        <SignatorySearchField
          id={`sig-${authority}`}
          name="signatoryPersonId"
          fieldLabel={t('authoritySignatory')}
          companyId={companyId}
          companyName={companyName || t('signatoryGroupThisCompany')}
          initial={initial}
          search={search}
          labels={labels}
          onSelectionChange={(next) => setChosen(next?.personId ?? null)}
        />
      </div>
      {/**
       * A SAVED SIGNATORY WHO HAS LEFT. Named and warned, never replaced or removed without the administrator
       * choosing: while they are still selected, this card saves only with "Keep this signatory for now" ticked
       * (`required`, so the save scope's own validation stops the Save first; the server checks it again). Choosing
       * someone else, or clearing the box, takes the tick away with the warning.
       */}
      {keepingInactive && saved && (
        <div className="space-y-2 sm:col-span-3" data-signatory-inactive={authority}>
          <div
            role="status"
            className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200"
          >
            <p className="font-semibold">
              {t('signatoryInactiveWarningTitle', {
                signatory: saved.employeeCode ? `${saved.name} (${saved.employeeCode})` : saved.name,
              })}
            </p>
            <p>{t('signatoryInactiveWarningBody')}</p>
          </div>
          <label className="flex items-start gap-2 text-xs">
            <input
              type="checkbox"
              name="keepInactiveSignatory"
              value={t('signatoryKeepValue')}
              required
              aria-describedby={`sig-keep-hint-${authority}`}
              className="mt-0.5"
            />
            <span className="text-sm text-foreground">{t('signatoryKeep')}</span>
          </label>
          <p id={`sig-keep-hint-${authority}`} className="pl-6 text-xs text-muted-foreground">
            {t('signatoryKeepHint')}
          </p>
        </div>
      )}
    </>
  );
}
