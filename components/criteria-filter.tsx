'use client';

/**
 * "WHO DOES THIS COVER", BY CRITERIA: the filter groups of a full-page flow (boards 864b2f2d and ae9af453).
 *
 * The fields come from core/org-criteria-form.ts and are drawn with the controls they always had. This file adds what sits
 * around them: every filter in use as a removable tag, "Find a filter", how many are chosen in each group, Clear All, and
 * the warning that no filter means everybody.
 *
 * THE FORM CONTRACT IS UNCHANGED. Every field posts under its own name: one hidden input for each value of a list, and the
 * date and number boxes themselves. A closed group and a field "Find a filter" hides stay mounted, so they still post.
 *
 * THE PARENT HOLDS THE VALUES (`CriteriaValues`, lib/criteria-values.ts) and hears every change through `onChange`, so its
 * count, its warning and what posts are one fact. `active={false}` (the other selection method is chosen) hides the block
 * and disables its fieldset: the filters are kept, and nothing of them posts.
 *
 * NOTHING HERE REACHES THE FORM AROUND IT. Typing in a list's search box or in "Find a filter" is not a change of the
 * form, and Enter in a box never submits it.
 *
 * IT HOLDS STILL. The tags and the warning share one place of a fixed height (more tags scroll inside it), a group's
 * count keeps its place, and a chosen value shows inside its own control, so choosing a filter moves nothing.
 */
import { useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Minus, Plus, X } from 'lucide-react';
import { Field, inputCls } from '@/components/ui';
import { ChipMultiSelect } from '@/components/ui/chip-multi-select';
import { cn, formatDate } from '@/lib/utils';
import type { CriteriaField, CriteriaSection } from '@/core/org-criteria-form';
import {
  criteriaInUse,
  criteriaTags,
  findCriteriaFields,
  hasCriteria,
  withCriterion,
  withoutTag,
  type CriteriaTag,
  type CriteriaValues,
} from '@/lib/criteria-values';

/** Enter in a one-line box would submit the form around it. */
const keepEnter = (e: KeyboardEvent) => {
  if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault();
};

export function CriteriaFilter({
  sections,
  values,
  onChange,
  active = true,
  leading,
  everyoneWarning,
  clearLabel,
  className,
}: {
  sections: readonly CriteriaSection[];
  values: CriteriaValues;
  onChange: (next: CriteriaValues) => void;
  /** False while people are picked one by one: kept, hidden, and not posted. */
  active?: boolean;
  /** Drawn at the start of the row that holds "Find a filter", whatever `active` says: the choice of method. */
  leading?: ReactNode;
  /** Said in place of the tags while no filter is in use, which means every employee. */
  everyoneWarning: string;
  /** The words on the button that removes every filter; "Clear All" when left out. */
  clearLabel?: string;
  className?: string;
}) {
  const t = useTranslations('components.criteriaFilter');
  const id = useId();
  const blockRef = useRef<HTMLFieldSetElement>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(sections.slice(0, 1).map((s) => s.key)));
  const finding = query.trim() !== '';
  const found = useMemo(() => findCriteriaFields(sections, query), [sections, query]);
  const tags = criteriaTags(sections, values);
  const any = hasCriteria(sections, values);

  const toggle = (key: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  const tagText = (tag: CriteriaTag) =>
    tag.count !== undefined
      ? t('tagMany', { field: tag.field.label, count: tag.count })
      : t('tag', { field: tag.field.label, value: tag.field.kind === 'date' ? formatDate(tag.text) : tag.text });

  return (
    <div className={cn('space-y-3', className)} onKeyDown={keepEnter}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        {leading}
        <input
          type="search"
          hidden={!active}
          value={query}
          onChange={(e) => {
            e.stopPropagation();
            setQuery(e.target.value);
          }}
          onKeyDown={(e) => {
            // Enter goes to the first filter found.
            if (e.key === 'Enter' && finding)
              blockRef.current?.querySelector<HTMLElement>('[data-criteria-field]:not([hidden]) :is(button, input:not([type="hidden"]))')?.focus();
          }}
          placeholder={t('findPlaceholder')}
          aria-label={t('find')}
          aria-controls={id}
          className={cn(inputCls, 'w-full sm:w-72')}
        />
      </div>

      <fieldset
        ref={blockRef}
        id={id}
        hidden={!active}
        disabled={!active}
        className="min-w-0 space-y-3"
        // The parent hears a change through `onChange`; the form around must not also take a search box for a field.
        onChange={(e) => e.stopPropagation()}
        data-testid="criteria-filter"
      >
        {/* One place for both: the warning, or the tags. */}
        <div className="grid">
          <p
            aria-hidden={any || undefined}
            data-testid="criteria-everyone"
            className={cn(
              'col-start-1 row-start-1 rounded-md border-l-4 border-amber-500 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200',
              any && 'invisible',
            )}
          >
            {everyoneWarning}
          </p>
          <div aria-hidden={!any || undefined} className={cn('relative col-start-1 row-start-1 min-h-[4.5rem]', !any && 'invisible')}>
            <div className="absolute inset-0 flex items-start justify-between gap-3">
              <ul aria-label={t('tagsLabel')} className="flex h-full min-w-0 flex-1 flex-wrap content-start gap-2 overflow-y-auto">
                {tags.map((tag) => (
                  <li
                    key={tag.key}
                    className="inline-flex h-8 max-w-full items-center gap-1 rounded-full border border-border bg-card pl-3 pr-1 text-sm"
                  >
                    <span className="truncate">{tagText(tag)}</span>
                    <button
                      type="button"
                      aria-label={t('remove', { filter: tagText(tag) })}
                      onClick={() => onChange(withoutTag(values, tag))}
                      className="grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                    >
                      <X aria-hidden className="size-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                onClick={() => onChange({})}
                className="h-8 shrink-0 text-sm font-medium text-primary underline underline-offset-4 hover:no-underline"
              >
                {clearLabel ?? t('clearAll')}
              </button>
            </div>
          </div>
        </div>

        {sections.map((section) => {
          const here = section.fields.some((f) => found.has(f.name));
          const isOpen = finding ? here : open.has(section.key);
          const count = criteriaInUse(section, values);
          const body = `${id}-${section.key}`;
          return (
            <section key={section.key} hidden={finding && !here} data-criteria-group={section.key} className="rounded-lg border border-border bg-card">
              <h3>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={body}
                  disabled={finding}
                  onClick={() => toggle(section.key)}
                  className="flex min-h-12 w-full items-center justify-between gap-3 px-4 py-2 text-left text-sm font-semibold"
                >
                  {section.title}
                  <span className="flex shrink-0 items-center gap-2 text-sm font-normal text-muted-foreground">
                    {count > 0 ? t('chosen', { count }) : t('noneChosen')}
                    {isOpen ? <Minus aria-hidden className="size-4" /> : <Plus aria-hidden className="size-4" />}
                  </span>
                </button>
              </h3>
              <div id={body} hidden={!isOpen} className="grid gap-x-4 gap-y-3 px-4 pb-4 sm:grid-cols-2 lg:grid-cols-3">
                {section.fields.map((f) => (
                  <div key={f.name} data-criteria-field={f.name} hidden={!found.has(f.name)} className="min-w-0">
                    <CriteriaControl field={f} value={values[f.name]} onChange={(v) => onChange(withCriterion(values, f.name, v))} />
                  </div>
                ))}
                {section.note ? <p className="text-xs text-muted-foreground sm:col-span-2 lg:col-span-3">{section.note}</p> : null}
              </div>
            </section>
          );
        })}
        {finding && found.size === 0 ? (
          <p role="status" className="text-sm text-muted-foreground">
            {t('findNone', { query: query.trim() })}
          </p>
        ) : null}
      </fieldset>
    </div>
  );
}

/** One field, with the control and the posted name it has always had. Exported for a form that lays the fields out itself
 *  (Transaction Submission Settings, board aa66fa72). */
export function CriteriaControl({
  field,
  value,
  onChange,
}: {
  field: CriteriaField;
  value: string[] | string | undefined;
  onChange: (value: string[] | string) => void;
}) {
  const t = useTranslations('components.criteriaFilter');
  if (field.kind !== 'multi') {
    return (
      <Field label={field.label}>
        <input
          name={field.name}
          type={field.kind}
          min={field.kind === 'number' ? 0 : undefined}
          step={field.kind === 'number' ? 1 : undefined}
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => onChange(e.target.value)}
          className={inputCls}
        />
      </Field>
    );
  }
  const chosen = Array.isArray(value) ? value : [];
  const options = field.options ?? [];
  return (
    <ChipMultiSelect
      name={field.name}
      label={field.label}
      options={options}
      value={chosen}
      onSelectionChange={onChange}
      addPlaceholder={t('any')}
      // What is chosen shows on the control itself and in the tags above, never as chips below, which would push the next row.
      triggerSummaryFor={(n, all) =>
        n === 1 ? (options.find((o) => o.value === chosen[0])?.label ?? t('selectedCount', { count: 1 })) : all ? t('allSelected') : t('selectedCount', { count: n })
      }
      summaryThreshold={0}
      removeLabelFor={(label) => t('remove', { filter: label })}
      searchPlaceholder={t('search')}
      noResultsLabel={t('noResults')}
      selectAllLabel={t('selectAll')}
      clearAllLabel={t('deselectAll')}
    />
  );
}
