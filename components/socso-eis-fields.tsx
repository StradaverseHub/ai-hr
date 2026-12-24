'use client';

/**
 * SOCSO & EIS — number plus the two contribution CATEGORY selects. The SEVENTH shared field group of item
 * 35b7af0a (Create New Employee wizard ↔ Personnel (Admin) Bank & Statutory tab). Same shape as groups
 * 1–6: one definition, a discriminated `mode`, both screens render it.
 *
 * ## THE WIZARD WAS A WHOLE CONSOLIDATION BEHIND, and that is not cosmetic
 *
 * Item `a7271737` made the CATEGORY the single per-scheme control on the Personnel screen, replacing the
 * old Subject-to-SOCSO / Subject-to-EIS booleans — 'No contribution' is the scheme off, 'Auto' keeps the
 * PERKESO age/citizenship derivation, and SOCSO additionally offers First and Second category.
 * `setStatutoryProfileMY` derives the legacy booleans FROM the category so the stored row stays
 * internally consistent.
 *
 * The wizard never followed. It still offered a single "EIS eligible" yes/no — the legacy boolean — and
 * no SOCSO category at all. So a hire created through the wizard could not be put in SOCSO First or
 * Second category at all, and whoever opened the same employee on the Personnel screen a minute later
 * saw a different question with more answers.
 *
 * It also had no SOCSO NUMBER default. The Personnel card has long defaulted a Malaysian employee's blank
 * SOCSO/EIS number to their (normalised) IC, because PERKESO registers locals under their MyKad. The
 * wizard left it blank, so hires created there arrived with an empty number that someone had to notice.
 *
 * ## BACK-COMPAT WITH DRAFTS SAVED BEFORE THIS CHANGE
 *
 * A draft may hold the legacy `eisEligible: 'yes' | 'no'` and no categories. `completeEmployeeDraft` maps
 * it forward ('no' ⇒ eisCategory 'none', anything else ⇒ 'auto'), so an old draft creates exactly the
 * employee it always would have. That mapping lives in the writer, not here — this component only
 * renders what it is given, and a draft that carries no category shows the same 'Auto' default the
 * Personnel card shows for a row that has none.
 *
 *   mode: 'form'        → `name`d inputs read out of FormData by setStatutoryAction (the Personnel card).
 *   mode: 'controlled'  → value/onChange bound to the wizard's draft state, and NO `name` at all.
 *
 * Board f9b437f4 — "Date first registered with PERKESO" sits beside the number. For a foreign worker on Auto it decides
 * the SOCSO category (First Category when they first entered PERKESO before 55); blank, the payroll estimates it from
 * the Group Join Date and a payroll check lists them. It is OPT-IN (`perkesoFirstRegistered`): the Personnel card
 * and the Create Employee wizard render it; any other caller of this group keeps exactly the inputs it had.
 *
 * Board f9b437f4 revision 3 — SOCSO and EIS on Auto decide Malaysian or Non-Malaysian from the NATIONALITY (Profile), not
 * EPF citizenship. With `autoExplain` (OPT-IN, the Personnel card and the wizard; the reviewed AI statutory panel keeps
 * exactly its inputs) the group also renders:
 *   - "Malaysian Permanent Resident", only while the Nationality is filled in and not Malaysian (ticked, SOCSO and EIS
 *     are calculated as for a Malaysian). In form mode a hidden `__present` marker tells the save the tick was on the
 *     form, so an unticked box clears it and a form without it keeps the stored value;
 *   - one "Auto: ..." line under each category while it is on Auto, from the SAME pack leaf the payroll reads
 *     (`pack.statutory.socsoEisAuto`), so the card cannot say something the payroll does not do;
 *   - the PERKESO date only for a non-Malaysian (it decides nothing for anyone else; hidden, it is not posted, so the
 *     stored date is kept).
 *
 * LABELS ARE READ WHERE THEY LIVE — `people.detail.*`, the Personnel card's own keys. The wizard's
 * `fields.socsoNumber` and `fields.eisEligible` are retired with this change. Checked first, per the trap
 * that nearly cost three keys in r159: `missingByTab` never returns either name, so the Review step's
 * computed t(`fields.${f}`) cannot ask for them.
 */
import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { inputCls } from '@/components/ui';
import { DateField } from '@/components/ui/date-field';
import { PersonnelField, TemplateYesNoField, useTemplateForm } from '@/components/personnel-field';
import { personnelControl,personnelInput,personnelFormChoices,personnelFormLabel,personnelPresence } from '@/lib/personnel-form-contract';
import { fullYearsBetween } from '@/lib/hr-date';
import { PERSONNEL_SOCSO_CATEGORIES,PERSONNEL_EIS_CATEGORIES } from '@/lib/personnel-choice-vocabulary';
import { clientPackFor } from '@/localization/registry.client';

/** SOCSO contribution categories, in the order both screens show them. */
export const SOCSO_CATEGORIES = PERSONNEL_SOCSO_CATEGORIES;
/** EIS has no First/Second split — only automatic derivation or off. */
export const EIS_CATEGORIES = PERSONNEL_EIS_CATEGORIES;

export type SocsoEisValue = {
  socsoNumber?: string | null;
  socsoCategory?: string | null;
  eisCategory?: string | null;
  perkesoFirstRegisteredOn?: string | null;
  /** Board f9b437f4 revision 3 — "Malaysian Permanent Resident" (the wizard's draft holds 'yes' / 'no'). */
  socsoEisPermanentResident?: boolean | string | null;
};

const PERKESO_FIRST_REGISTERED = 'bank_statutory.socso_eis_and_others_statutory.perkesofirstregisteredon';
const PERMANENT_RESIDENT = 'bank_statutory.socso_eis_and_others_statutory.socsoeispermanentresident';
const ticked = (v: boolean | string | null | undefined) => v === true || v === 'yes';

type Common = {
  /** Drives the Malaysian-IC default for a blank number; both screens pass what they know. */
  icNumber?: string | null;
  nationality?: string | null;
  /** ISO alpha-2 of the employing company, so the default comes from that country's pack, not a guess. */
  country?: string | null;
  /** Board f9b437f4 — render "Date first registered with PERKESO" after the number (opt-in). */
  perkesoFirstRegistered?: boolean;
  /** Board f9b437f4 revision 3 — the Permanent Resident tick and the "Auto: ..." lines (opt-in; see the header). The
   *  facts the payroll reads besides this card's own: the date of birth, the employment's Group Join Date, and the day
   *  the age is worked out on (today; the payroll uses the pay month's last day). */
  autoExplain?: { dateOfBirth?: string | null; groupJoinDate?: string | null; asOf: string };
};

export function SocsoEisFields(
  props:
    | (Common & { mode: 'form'; defaults: SocsoEisValue })
    // The wizard's draft is `string | undefined` (JSON, no nulls), while the Personnel card reads
    // nullable db columns — so the controlled patch is narrowed to what a draft can actually hold.
    | (Common & {
        mode: 'controlled';
        value: SocsoEisValue;
        onChange: (patch: { socsoNumber?: string; socsoCategory?: string; eisCategory?: string; perkesoFirstRegisteredOn?: string; socsoEisPermanentResident?: string }) => void;
      }),
) {
  const t = useTranslations('people.detail');
  const mode=props.mode==='controlled'?'draft':'edit';
  const label=(id:string)=>personnelFormLabel(id,(key,fallback)=>key.startsWith('people.detail.')?t(key.slice(14)):fallback);
  const current = props.mode === 'form' ? props.defaults : props.value;
  // Board 85115f2d: on a Hiring Default Template an unset category stays unset, and the "Auto: ..." lines, which are about
  // one person's age and dates, are not shown.
  const template = !!useTemplateForm();

  // The SAME default the Personnel card applies, from the company's own country pack rather than a
  // hardcoded jurisdiction. Undefined when the pack has no opinion (non-Malaysian, or a value already
  // entered), in which case the field simply shows what is stored.
  const pack = clientPackFor(props.country);
  const numberDefault =
    pack?.statutory?.defaultSocsoEisNumber({
      socsoNumber: current.socsoNumber,
      icNumber: props.icNumber,
      nationality: props.nationality,
    }) ?? current.socsoNumber ?? '';

  // Form mode keeps its inputs uncontrolled (the save reads FormData), but the Auto lines and the tick's effect follow
  // what is chosen on screen, so the four inputs that change them are mirrored here.
  const [formSocsoCat, setFormSocsoCat] = useState(current.socsoCategory ?? 'auto');
  const [formEisCat, setFormEisCat] = useState(current.eisCategory ?? 'auto');
  const [formPr, setFormPr] = useState(ticked(current.socsoEisPermanentResident));
  const [formPerkeso, setFormPerkeso] = useState(current.perkesoFirstRegisteredOn ?? '');
  const socsoCat = props.mode === 'form' ? formSocsoCat : current.socsoCategory || (template ? '' : 'auto');
  const eisCat = props.mode === 'form' ? formEisCat : current.eisCategory || (template ? '' : 'auto');
  const permanentResident = props.mode === 'form' ? formPr : ticked(current.socsoEisPermanentResident);
  const perkesoDate = props.mode === 'form' ? formPerkeso : current.perkesoFirstRegisteredOn ?? '';

  // Board f9b437f4 revision 3 — what Auto does, from the pack leaf the payroll reads. Absent: no tick, no lines, and the
  // PERKESO date shows exactly as `perkesoFirstRegistered` asks (the pre-revision-3 behaviour).
  const dob = props.autoExplain?.dateOfBirth || null;
  const age = dob && props.autoExplain ? fullYearsBetween(dob, props.autoExplain.asOf) : null;
  const explain = props.autoExplain && pack?.statutory?.socsoEisAuto
    ? pack.statutory.socsoEisAuto({
        nationality: props.nationality, permanentResident,
        age, dateOfBirth: dob, recordedEntryDate: perkesoDate || null,
        groupJoinDate: props.autoExplain.groupJoinDate || null,
      })
    : null;
  const prApplicable = !!explain && !!pack?.statutory?.socsoEisPermanentResidentApplicable?.(props.nationality);
  const showPerkeso = !!props.perkesoFirstRegistered && (!explain || explain.residency.residency === 'foreign');
  const nationalityText = (props.nationality ?? '').trim();
  const lead = explain
    ? explain.residency.basis === 'nationality_blank' ? t('socsoEisAutoBlank')
      : explain.residency.residency === 'permanent_resident' ? t('socsoEisAutoPermanentResident')
        : explain.residency.residency === 'foreign' ? t('socsoEisAutoForeign', { nationality: nationalityText })
          : t('socsoEisAutoMalaysian')
    : '';
  // The blank-Nationality sentence already says "calculated as Malaysian": the outcome is added only when it is not the
  // ordinary one (Second Category, or no EIS).
  const withOutcome = (outcome: string, ordinary: boolean) =>
    explain?.residency.basis === 'nationality_blank' && ordinary ? lead : t('socsoEisAutoLine', { lead, outcome });
  const socsoLine = (() => {
    if (!explain) return '';
    const basis = explain.socso.basis;
    const category = explain.socso.category;
    if (!basis) return withOutcome(t(category === 2 ? 'socsoAutoSecondAge60' : 'socsoAutoFirst'), category === 1);
    if (age != null && age >= 60) return withOutcome(t('socsoAutoSecondAge60'), false);
    if (basis.entryAge == null) return withOutcome(t('socsoAutoSecondUnknown'), false);
    const key = basis.entrySource === 'recorded'
      ? category === 1 ? 'socsoAutoFirstRegistered' : 'socsoAutoSecondRegistered'
      : category === 1 ? 'socsoAutoFirstEstimated' : 'socsoAutoSecondEstimated';
    return withOutcome(t(key, { age: String(basis.entryAge) }), false);
  })();
  const eisLine = explain
    ? withOutcome(t(explain.eisReason === null ? 'eisAutoApplies' : explain.eisReason === 'age_60_plus' ? 'eisAutoAge60' : 'eisAutoNotApplicable'), explain.eisReason === null)
    : '';
  const socsoLineId = useId();
  const eisLineId = useId();

  return (
    <>
      <PersonnelField fieldId="bank_statutory.socso_eis_and_others_statutory.socsonumber" mode={mode}>
        {props.mode === 'form' ? (
          <input {...personnelInput('bank_statutory.socso_eis_and_others_statutory.socsonumber',mode)} defaultValue={numberDefault} className={inputCls} />
        ) : (
          <input {...personnelInput('bank_statutory.socso_eis_and_others_statutory.socsonumber',mode)}
            value={numberDefault}
            onChange={(e) => props.onChange({ socsoNumber: e.target.value })}
            className={inputCls}
            aria-label={label('bank_statutory.socso_eis_and_others_statutory.socsonumber')}
          />
        )}
      </PersonnelField>

      {prApplicable && template && props.mode === 'controlled' ? (
        <TemplateYesNoField fieldId={PERMANENT_RESIDENT} value={typeof current.socsoEisPermanentResident === 'string' ? current.socsoEisPermanentResident : undefined}
          onChange={(v) => props.onChange({ socsoEisPermanentResident: v })} hint={t('socsoEisPermanentResidentHint')} />
      ) : prApplicable ? (
        <div className="flex flex-col gap-1.5">
          <label className="flex items-center gap-2 text-sm">
            {props.mode === 'form' ? (
              <>
                <input {...personnelInput(PERMANENT_RESIDENT, mode)} defaultChecked={formPr} onChange={(e) => setFormPr(e.target.checked)} className="size-4 rounded" />
                {/* Present only while the tick is on the form: an unticked box then clears it, and a form without it
                    (a Malaysian or blank Nationality) keeps whatever is stored. */}
                <input {...personnelPresence(PERMANENT_RESIDENT)} value="1" />
              </>
            ) : (
              <input {...personnelInput(PERMANENT_RESIDENT, mode)}
                checked={permanentResident}
                onChange={(e) => props.onChange({ socsoEisPermanentResident: e.target.checked ? 'yes' : 'no' })}
                className="size-4 rounded"
              />
            )}
            {label(PERMANENT_RESIDENT)}
          </label>
          <p className="text-xs text-muted-foreground">{t('socsoEisPermanentResidentHint')}</p>
        </div>
      ) : null}

      {showPerkeso ? (
        <PersonnelField fieldId={PERKESO_FIRST_REGISTERED} mode={mode}>
          {props.mode === 'form' ? (
            // r422: the profile draws every date as DD-MMM-YYYY; the native input inside still posts yyyy-mm-dd.
            <DateField {...personnelControl(PERKESO_FIRST_REGISTERED,mode)} defaultValue={current.perkesoFirstRegisteredOn ?? ''} onChange={(e) => setFormPerkeso(e.target.value)} title={t('perkesoFirstRegisteredOnHint')} className={inputCls} label={label(PERKESO_FIRST_REGISTERED)} />
          ) : (
            <input {...personnelInput(PERKESO_FIRST_REGISTERED,mode)}
              value={current.perkesoFirstRegisteredOn ?? ''}
              onChange={(e) => props.onChange({ perkesoFirstRegisteredOn: e.target.value })}
              title={t('perkesoFirstRegisteredOnHint')}
              className={inputCls}
              aria-label={label(PERKESO_FIRST_REGISTERED)}
            />
          )}
        </PersonnelField>
      ) : null}

      <div className="flex flex-col gap-1">
      <PersonnelField fieldId="bank_statutory.socso_eis_and_others_statutory.socsocategory" mode={mode}>
        {props.mode === 'form' ? (
          <select {...personnelControl('bank_statutory.socso_eis_and_others_statutory.socsocategory',mode)} defaultValue={socsoCat} onChange={(e) => setFormSocsoCat(e.target.value)} title={t('socsoCategoryHint')} className={inputCls}
            aria-describedby={explain && socsoCat === 'auto' ? socsoLineId : undefined}>
            {personnelFormChoices('bank_statutory.socso_eis_and_others_statutory.socsocategory').map(({value:c,labelKey}) => (
              <option key={c} value={c}>
                {t(labelKey.slice(14))}
              </option>
            ))}
          </select>
        ) : (
          <select {...personnelControl('bank_statutory.socso_eis_and_others_statutory.socsocategory',mode)}
            value={socsoCat}
            onChange={(e) => props.onChange({ socsoCategory: e.target.value })}
            title={t('socsoCategoryHint')}
            className={inputCls}
            aria-label={label('bank_statutory.socso_eis_and_others_statutory.socsocategory')}
            aria-describedby={explain && !template && socsoCat === 'auto' ? socsoLineId : undefined}
          >
            {template && <option value="">{t('optionNotSet')}</option>}
            {personnelFormChoices('bank_statutory.socso_eis_and_others_statutory.socsocategory').map(({value:c,labelKey}) => (
              <option key={c} value={c}>
                {t(labelKey.slice(14))}
              </option>
            ))}
          </select>
        )}
      </PersonnelField>

      {explain && !template && socsoCat === 'auto' ? <p id={socsoLineId} className="text-xs text-muted-foreground" data-testid="socso-auto-line">{socsoLine}</p> : null}
      </div>

      <div className="flex flex-col gap-1">
      <PersonnelField fieldId="bank_statutory.socso_eis_and_others_statutory.eiscategory" mode={mode}>
        {props.mode === 'form' ? (
          <select {...personnelControl('bank_statutory.socso_eis_and_others_statutory.eiscategory',mode)} defaultValue={eisCat} onChange={(e) => setFormEisCat(e.target.value)} title={t('eisCategoryHint')} className={inputCls}
            aria-describedby={explain && eisCat === 'auto' ? eisLineId : undefined}>
            {personnelFormChoices('bank_statutory.socso_eis_and_others_statutory.eiscategory').map(({value:c,labelKey}) => (
              <option key={c} value={c}>
                {t(labelKey.slice(14))}
              </option>
            ))}
          </select>
        ) : (
          <select {...personnelControl('bank_statutory.socso_eis_and_others_statutory.eiscategory',mode)}
            value={eisCat}
            onChange={(e) => props.onChange({ eisCategory: e.target.value })}
            title={t('eisCategoryHint')}
            className={inputCls}
            aria-label={label('bank_statutory.socso_eis_and_others_statutory.eiscategory')}
            aria-describedby={explain && !template && eisCat === 'auto' ? eisLineId : undefined}
          >
            {template && <option value="">{t('optionNotSet')}</option>}
            {personnelFormChoices('bank_statutory.socso_eis_and_others_statutory.eiscategory').map(({value:c,labelKey}) => (
              <option key={c} value={c}>
                {t(labelKey.slice(14))}
              </option>
            ))}
          </select>
        )}
      </PersonnelField>
      {explain && !template && eisCat === 'auto' ? <p id={eisLineId} className="text-xs text-muted-foreground" data-testid="eis-auto-line">{eisLine}</p> : null}
      </div>
    </>
  );
}
