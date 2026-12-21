import { ActionButton } from '@/components/ui/action-button';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { Card, Field, SectionHeader, btnPrimary, inputCls } from '@/components/ui';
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
};

/** 66b9acc6 (stage 2) — what a year the group has NOT saved still gives (owner decision D1): the stored automatic
 *  rule, read only to say it in words. The parent's Kind and states when the group has a parent; a new group has none. */
export type HolidayGroupAutomaticRule = {
  archetype: string;
  states: string[];
  parentName: string | null;
};

/**
 * 66b8f5a8 — the dedicated Holiday Group add/edit form (shared by /groups/new and /groups/[id]).
 * Section 1 (Holiday group information): code, name, description, status. Section 2 (Holiday selection): the
 * reporter's tick-list — every master holiday with a checkbox.
 *
 * 66b9acc6 (stage 1) — screens only, nobody's holidays change:
 *   · Both pages are full width (pageWideCls), not a max-w-4xl column.
 *   · The tick list is grouped by year (components/holiday-group-year-picker.tsx): folding sections, "x of y
 *     selected", per-year Select all / Deselect all as client-side helpers, the same `holidayIds` post. A holiday
 *     for several states shows once with its states; each line says National, its states, or its fixed scope.
 *
 * 66b9acc6 (stage 2; owner decisions D1–D3, 21 Dec 2026) — the Kind, Parent Group and Member States controls are gone.
 * A group is the holidays ticked for each year: a saved year is exactly its ticks plus the group's own extra days
 * (core/holidays.ts). Migration 10320 wrote every group's existing calendar in as ticks, so the page opens with what
 * each year already gave. A year with nothing ticked says "Not set up yet" and what its employees follow meanwhile
 * (the stored rule, `automaticRule`); a ticked year short of 11 public holidays carries the s.60D warning.
 */
export async function HolidayGroupForm({
  action,
  value,
  holidays,
  selectedIds,
  automaticRule,
}: {
  action: (formData: FormData) => void | Promise<void>;
  value: HolidayGroupFormValue;
  holidays: PickableHoliday[];
  selectedIds: string[];
  automaticRule: HolidayGroupAutomaticRule;
}) {
  const t = await getTranslations('admin.holidayGroups');
  const th = await getTranslations('admin.holidays');
  const selected = new Set(selectedIds);
  // 66b9acc6 (stage 2) — what an unsaved year follows, in words (D1).
  const followRule =
    automaticRule.archetype === 'custom'
      ? t('notSetUpRuleCustom')
      : automaticRule.states.length
        ? t('notSetUpRuleStates', { states: automaticRule.states.join(', ') })
        : t('notSetUpRuleNational');
  const notSetUp = automaticRule.parentName
    ? t('notSetUpParent', { parent: automaticRule.parentName, rule: followRule })
    : t('notSetUp', { rule: followRule });
  const HOLIDAY_TYPES = ['public', 'company', 'optional'] as const;
  const typeLabel: Record<(typeof HOLIDAY_TYPES)[number], string> = {
    public: th('holidayType.public'),
    company: th('holidayType.company'),
    optional: th('holidayType.optional'),
  };
  const typeOf = (v: string): (typeof HOLIDAY_TYPES)[number] =>
    (HOLIDAY_TYPES as readonly string[]).includes(v) ? (v as (typeof HOLIDAY_TYPES)[number]) : 'public';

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
      isPublic: typeOf(h.holidayType) === 'public',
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
              notSetUp,
              fewPublicTemplate: t('yearFewPublic', { count: '{count}', year: '{year}' }),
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
