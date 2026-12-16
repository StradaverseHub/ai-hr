'use client';

/** Shared passport controls. Non-local employees require the number; dates/country/code are optional.
 * Controlled drafts persist their values; activation and native writes use country-owned validation. */
import { useTranslations } from 'next-intl';
import { ChoiceSelect, type ChoiceSelectOption } from '@/components/ui/choice-select';
import { legacyChoice } from '@/components/ui/choice-options';
import { inputCls } from '@/components/ui';
import { PersonnelField } from '@/components/personnel-field';
import { personnelControl, personnelInput, personnelFormLabel } from '@/lib/personnel-form-contract';
import { DateField } from '@/components/ui/date-field';
import { COUNTRY_CODE_OPTIONS } from '@/lib/countries';

export type PassportValue = {
  passportNumber?: string | null;
  passportIssueDate?: string | null;
  passportExpiryDate?: string | null;
  passportIssuingCountry?: string | null;
  passportIssuingCountryCode?: string | null;
  passportRemark?: string | null;
};

/**
 * What a controlled caller RECEIVES on a change — narrower than `PassportValue` on purpose: reading
 * tolerates `null` (a database column holds one), but a control can only emit a string and the draft blob
 * stores strings.
 */
export type PassportPatch = { [K in keyof PassportValue]?: string };

/** Legacy block keys retained for consumers; requiredness is determined per field. */
export const PASSPORT_TRIO = ['passportNumber', 'passportIssueDate', 'passportExpiryDate'] as const;

type Common = {
  value: PassportValue;
  /** The international country list for the Issuing Country picker, resolved by the caller. */
  countryOptions: ChoiceSelectOption[];
  /** Extra classes on the remark TEXTAREA, so each screen's own grid decides its span. Applied to the
   *  textarea rather than to the Field, which is where the Personnel card has always put it. */
  remarkClassName?: string;
};

/** The block's own heading, in the Personnel card's words — so a screen that needs the title can have it
 *  without opening a second translation namespace of its own. */
export function PassportSectionTitle({ className }: { className?: string }) {
  const t = useTranslations('people.detail');
  return <p className={className ?? 'text-sm font-medium text-foreground'}>{t('passportInfoTitle')}</p>;
}

export function PassportFields(
  props:
    | (Common & {
        mode: 'form';
        /** Personnel only: require the number for a non-local employee; date fields remain optional. */
        requiredTrio: boolean;
        /** r422 — OPT-IN: draw the two dates as DD-MMM-YYYY (components/ui/date-field.tsx), posting the same
         *  names and ISO values. The Personnel profile passes it; the Create New Employee draft (controlled
         *  mode) does not. */
        dmyDisplay?: boolean;
      })
    | (Common & { mode: 'controlled'; onChange: (patch: PassportPatch) => void }),
) {
  const t = useTranslations('people.detail');
  const v = props.value;
  const mode=props.mode==='controlled'?'draft':'edit';
  const context={passportTrio:props.mode==='form'&&props.requiredTrio};
  const fields={passportNumber:'profile.identity_and_passport.passportnumber',passportIssueDate:'profile.identity_and_passport.passportissuedate',passportExpiryDate:'profile.identity_and_passport.passportexpirydate',passportIssuingCountry:'profile.identity_and_passport.passportissuingcountry',passportIssuingCountryCode:'profile.identity_and_passport.passportissuingcountrycode',passportRemark:'profile.identity_and_passport.passportremark'} as const;
  const label=(key:keyof PassportValue)=>personnelFormLabel(fields[key],(key,fallback)=>key.startsWith('people.detail.')?t(key.slice(14)):fallback);

  /** One text or date box, in whichever of the two shapes this screen needs. */
  const box = (key: keyof PassportValue, extra: Record<string, unknown> = {}) => (
    <input
      className={inputCls}
      {...extra}
      {...personnelInput(fields[key],mode,context)}
      {...(props.mode === 'form'
        ? { defaultValue: v[key] ?? '' }
        : { value: v[key] ?? '', onChange: (e) => props.onChange({ [key]: e.target.value }) })}
    />
  );

  /** A date box: the r422 DD-MMM-YYYY field where the caller opted in, else the native one as before. */
  const dateBox = (key: 'passportIssueDate' | 'passportExpiryDate') =>
    props.mode === 'form' && props.dmyDisplay ? (
      <DateField {...personnelControl(fields[key],mode,context)} defaultValue={v[key] ?? ''} className={inputCls} label={label(key)} />
    ) : (
      box(key)
    );

  /** One catalog picker, in both dialects (a `name`d field that posts, or `value` + `onChange`). 9d152a92 — a
   *  ChoiceSelect: searchable from 5 countries, the plain select below that; the legacy row keeps an
   *  off-catalog stored country. */
  const picker = (key: 'passportIssuingCountry' | 'passportIssuingCountryCode', options: ChoiceSelectOption[]) => (
    <ChoiceSelect
      {...personnelControl(fields[key],mode)}
      {...(props.mode === 'form'
        ? { defaultValue: v[key] ?? '' }
        : { value: v[key] ?? '', onChange: (value: string) => props.onChange({ [key]: value }) })}
      blank={t('optionNotSet')}
      legacy={legacyChoice(v[key], options, (stored) => `${stored} ${t('optionLegacySuffix')}`)}
      options={options}
      searchPlaceholder={t('passportIssuingCountrySearchPlaceholder')}
      noResultsLabel={t('passportIssuingCountryNoResults')}
    />
  );

  return (
    <>
      <PersonnelField fieldId={fields.passportNumber} mode={mode} context={context}>
        {box('passportNumber', { placeholder: t('passportNumberPlaceholder') })}
      </PersonnelField>
      <PersonnelField fieldId={fields.passportIssueDate} mode={mode} context={context}>{dateBox('passportIssueDate')}</PersonnelField>
      <PersonnelField fieldId={fields.passportExpiryDate} mode={mode} context={context}>{dateBox('passportExpiryDate')}</PersonnelField>
      <PersonnelField fieldId={fields.passportIssuingCountry} mode={mode} context={context}>{picker('passportIssuingCountry', props.countryOptions)}</PersonnelField>
      {/* e4b541c6 — the ISO alpha-2 the CP39's `Kod Negara` column wants. A SEPARATE field from the
          issuing country above, which is fed from the tenant's nationality list and therefore holds a
          demonym: "Malaysian" is not "MY", and deriving one from the other would print an invented code
          on a tax document. HR picks it. */}
      <PersonnelField fieldId={fields.passportIssuingCountryCode} mode={mode} context={context}>
        {picker('passportIssuingCountryCode', COUNTRY_CODE_OPTIONS)}
      </PersonnelField>
      <PersonnelField fieldId={fields.passportRemark} mode={mode} context={context}>
        {props.mode === 'form' ? (
          <textarea
            {...personnelControl(fields.passportRemark,mode)}
            rows={2}
            defaultValue={v.passportRemark ?? ''}
            className={`${inputCls}${props.remarkClassName ? ` ${props.remarkClassName}` : ''}`}
          />
        ) : (
          <textarea
            {...personnelControl(fields.passportRemark,mode)}
            rows={2}
            value={v.passportRemark ?? ''}
            onChange={(e) => props.onChange({ passportRemark: e.target.value })}
            className={`${inputCls}${props.remarkClassName ? ` ${props.remarkClassName}` : ''}`}
          />
        )}
      </PersonnelField>
    </>
  );
}
