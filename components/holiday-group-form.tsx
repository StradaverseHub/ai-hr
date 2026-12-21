import { ActionButton } from '@/components/ui/action-button';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { Card, Field, SectionHeader, btnPrimary, inputCls } from '@/components/ui';
import { countryPacks } from '@/localization/registry';
import { groupHolidaySets, type HolidaySet } from '@/lib/holiday-sets';
import { HolidayGroupYearPicker, type HolidayGroupPickerYear } from '@/components/holiday-group-year-picker';

/** A holiday row rendered in the tick-list (subset of listHolidays' shape). */
export type PickableHoliday = {
  id: string;
  holidayDate: string;
  name: string;
  holidayType: string;
  state: string | null;
  /** 2f9fa1de — the rows of one multi-state holiday share it; NULL = a set of its own row. */
  holidaySetId: string | null;
  companyId?: string | null;
  companyName?: string | null;
  holidayGroupId?: string | null;
  holidayGroupName?: string | null;
};

export type HolidayGroupFormValue = {
  id?: string;
  name: string;
  code: string | null;
  description: string | null;
  active: boolean;
  states: string[];
  archetype: string;
  parentGroupId: string | null;
};

/**
 * 66b8f5a8 — the dedicated Holiday Group add/edit form (shared by /groups/new and /groups/[id]).
 * Section 1 (Holiday group information): code, name, description, status — PLUS the state engine controls
 * (member states, kind, parent group) which are KEPT so Malaysian state auto-resolution + parent-to-child
 * inheritance keep working (the plan's compliance decision). Section 2 (Holiday selection): the reporter's
 * tick-list — every master holiday with a checkbox; ticked holidays are UNIONed with the automatic
 * state/archetype/inheritance result at resolution.
 *
 * 66b9acc6 (stage 1) — screens only, nobody's holidays change:
 *   · Both pages are full width (pageWideCls), not a max-w-4xl column.
 *   · The tick list is grouped by year (components/holiday-group-year-picker.tsx): folding sections, "x of y
 *     selected", per-year Select all / Deselect all as client-side helpers, the same `holidayIds` post. A holiday
 *     for several states shows once with its states; each line says National, its states, or its fixed scope.
 *   · Kind, Parent Group and Member States STAY (removing them changes who gets which holiday — stage 2, which needs
 *     owner decisions), inside a box labelled "Automatic holidays (being retired in Stage 2)". Their field names and
 *     values are unchanged, so the actions and the service read exactly what they read before.
 */
export async function HolidayGroupForm({
  action,
  value,
  holidays,
  selectedIds,
  parentCandidates,
}: {
  action: (formData: FormData) => void | Promise<void>;
  value: HolidayGroupFormValue;
  holidays: PickableHoliday[];
  selectedIds: string[];
  parentCandidates: { id: string; name: string }[];
}) {
  const t = await getTranslations('admin.holidayGroups');
  const th = await getTranslations('admin.holidays');
  const selected = new Set(selectedIds);
  // Rung 5b (ADR-0080 D4/D6): the member-state options come from the registered packs' state
  // vocabulary (the rung-5a countryPacks() union pattern for tenant-level reads with no acting
  // company — MY-only today, so byte-identical to the old MY_STATES import). Order is the packs'
  // declared order.
  const stateOptions = countryPacks().flatMap((p) => p.states);

  const ARCHETYPES = ['standard', 'extended', 'custom'] as const;
  const archetypeLabel: Record<(typeof ARCHETYPES)[number], string> = {
    standard: t('archetype.standard'),
    extended: t('archetype.extended'),
    custom: t('archetype.custom'),
  };
  const HOLIDAY_TYPES = ['public', 'company', 'optional'] as const;
  const typeLabel: Record<(typeof HOLIDAY_TYPES)[number], string> = {
    public: th('holidayType.public'),
    company: th('holidayType.company'),
    optional: th('holidayType.optional'),
  };
  const typeOf = (v: string): (typeof HOLIDAY_TYPES)[number] =>
    (HOLIDAY_TYPES as readonly string[]).includes(v) ? (v as (typeof HOLIDAY_TYPES)[number]) : 'public';
  const currentArchetype = (ARCHETYPES as readonly string[]).includes(value.archetype)
    ? (value.archetype as (typeof ARCHETYPES)[number])
    : 'standard';

  // 66b9acc6 — one line per holiday SET (2f9fa1de), grouped by the year of its date, oldest year first. listHolidays
  // orders by date, so each year's lines stay in date order. The scope label is the Holidays list's own: a company or
  // holiday-group row shows its fixed scope, otherwise the set's states, or National when it has none.
  const scopeLabelOf = (h: HolidaySet<PickableHoliday>): string =>
    h.companyId
      ? th('scopeBadge', { label: th('scope.group'), name: h.companyName ?? '' })
      : h.holidayGroupId
        ? th('scopeBadge', { label: th('scope.holidayGroup'), name: h.holidayGroupName ?? '' })
        : h.states.length
          ? h.states.join(', ')
          : th('national');
  const byYear = new Map<string, HolidayGroupPickerYear>();
  for (const h of groupHolidaySets(holidays)) {
    const year = h.holidayDate.slice(0, 4);
    let bucket = byYear.get(year);
    if (!bucket) byYear.set(year, (bucket = { year, lines: [] }));
    bucket.lines.push({
      key: h.holidaySetId ?? h.id,
      ids: h.ids,
      holidayDate: h.holidayDate,
      name: h.name,
      scopeLabel: scopeLabelOf(h),
      typeLabel: typeLabel[typeOf(h.holidayType)],
    });
  }
  const years = [...byYear.values()].sort((x, y) => x.year.localeCompare(y.year));
  // Open the years that already hold a tick; with none anywhere (a new group), open the newest year.
  const openYears = years.filter((y) => y.lines.some((l) => l.ids.some((id) => selected.has(id)))).map((y) => y.year);
  const defaultOpenYears = openYears.length ? openYears : years.length ? [years[years.length - 1].year] : [];

  return (
    <form action={action} className="space-y-6">
      {value.id && <input type="hidden" name="id" value={value.id} />}

      {/* Section 1 — Holiday group information */}
      <Card className="overflow-hidden">
        <SectionHeader title={t('infoSectionTitle')} />
        <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 xl:grid-cols-4">
          <Field label={t('codeLabel')}>
            <input name="code" defaultValue={value.code ?? ''} placeholder={t('codePlaceholder')} className={inputCls} />
          </Field>
          <Field label={t('nameLabel')}>
            <input name="name" required defaultValue={value.name} placeholder={t('namePlaceholder')} className={inputCls} />
          </Field>
          <Field label={t('descriptionLabel')}>
            <input
              name="description"
              defaultValue={value.description ?? ''}
              placeholder={t('descriptionPlaceholder')}
              className={inputCls}
            />
          </Field>
          <label className="flex items-center gap-2 self-end pb-2.5 text-sm text-muted-foreground">
            <input type="checkbox" name="active" defaultChecked={value.active} className="size-4" />
            {t('activeLabel')}
          </label>
        </div>
        {/* State engine controls — KEPT for Malaysian state auto-resolution + inheritance (66b9acc6: retired in
            stage 2, which needs owner decisions; until then they sit in their own labelled box). */}
        <fieldset
          className="mx-4 mb-4 rounded-md border border-dashed border-border px-4 pb-4 pt-2"
          data-testid="holiday-group-automatic-box"
        >
          <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {t('automaticBoxTitle')}
          </legend>
          <p className="mb-3 text-xs text-muted-foreground">{t('automaticBoxHint')}</p>
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
            <Field label={t('archetypeLabel')}>
              <select name="archetype" defaultValue={currentArchetype} className={inputCls}>
                {ARCHETYPES.map((a) => (
                  <option key={a} value={a}>
                    {archetypeLabel[a]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t('parentGroupLabel')}>
              <select name="parentGroupId" defaultValue={value.parentGroupId ?? ''} className={inputCls}>
                <option value="">{t('parentGroupNone')}</option>
                {parentCandidates
                  .filter((p) => p.id !== value.id)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label={t('statesLabel')}>
              <select name="states" multiple defaultValue={value.states} className={`${inputCls} h-32`}>
                {stateOptions.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <ul className="mt-3 space-y-1 text-xs text-muted-foreground">
            <li>{t('archetypeHint')}</li>
            <li>{t('parentGroupHint')}</li>
            <li>{t('statesHint')}</li>
          </ul>
        </fieldset>
      </Card>

      {/* Section 2 — Holiday selection (tick-list) */}
      <Card className="overflow-hidden">
        <SectionHeader title={t('holidaysSectionTitle')} count={years.reduce((n, y) => n + y.lines.length, 0)} />
        {years.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground">{t('noHolidays')}</p>
        ) : (
          <HolidayGroupYearPicker
            years={years}
            initialSelectedIds={selectedIds}
            defaultOpenYears={defaultOpenYears}
            labels={{
              selectCol: t('selectCol'),
              dateCol: t('dateCol'),
              holidayNameCol: t('holidayNameCol'),
              nationalStateCol: th('nationalStateColumn'),
              typeCol: t('typeCol'),
              selectAll: t('yearSelectAll'),
              deselectAll: t('yearDeselectAll'),
              // The placeholders go back in and are filled in the island (a bare t() of a message with an
              // argument would fail to format).
              selectedOfTemplate: t('yearSelectedOf', { selected: '{selected}', total: '{total}' }),
              selectAllYearTemplate: t('yearSelectAllAria', { year: '{year}' }),
              deselectAllYearTemplate: t('yearDeselectAllAria', { year: '{year}' }),
            }}
          />
        )}
        <p className="border-t border-border px-4 py-2.5 text-xs text-muted-foreground">{t('holidaysSectionHint')}</p>
      </Card>

      <div className="flex items-center gap-3">
        <ActionButton actionKind="saving" className={btnPrimary}>{t('save')}</ActionButton>
        <Link
          href="/admin/holidays/groups"
          className="text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          {t('cancel')}
        </Link>
      </div>
    </form>
  );
}
