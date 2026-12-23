/**
 * WHAT A CRITERIA FORM HOLDS, as plain data (boards 864b2f2d and ae9af453).
 *
 * components/criteria-filter.tsx draws the controls; the screen around it keeps their values in one object of this shape,
 * keyed by the field names of core/org-criteria-form.ts. The tags, the counts, the "this covers every employee" warning
 * and the live count are all read from that object, so none of them can describe filters the form does not hold.
 *
 * No React and no database, so the client component, a screen and a unit test read the same rules.
 */
import type { CriteriaField, CriteriaSection } from '@/core/org-criteria-form';

/** Field name to the chosen values of a list, or the text of a date or number box. A field with nothing in it is absent. */
export type CriteriaValues = Record<string, string[] | string>;

/** What one field narrows by, or null when it narrows nothing. THE SAME ANSWER as `orgCriteriaFromFields` in
 *  core/org-criteria.ts, which this file cannot import (it reads the database): a half-typed date or a negative number of
 *  years is not a filter there, so it must not hide the "every employee" warning here. test/criteria-values.test.ts holds
 *  the two together. */
function inUse(field: CriteriaField, value: string[] | string | undefined): string[] | string | null {
  if (field.kind === 'multi') {
    const chosen = Array.isArray(value) ? value.filter(Boolean) : [];
    return chosen.length ? chosen : null;
  }
  const text = typeof value === 'string' ? value.trim() : '';
  if (field.kind === 'date') return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
  const number = Number(text);
  return text && Number.isFinite(number) && number >= 0 ? text : null;
}

/** How many of a group's fields narrow the selection. */
export function criteriaInUse(section: CriteriaSection, values: CriteriaValues): number {
  return section.fields.filter((f) => inUse(f, values[f.name]) !== null).length;
}

/** False means the form holds no filter at all, which the resolver reads as EVERY employee. */
export function hasCriteria(sections: readonly CriteriaSection[], values: CriteriaValues): boolean {
  return sections.some((s) => criteriaInUse(s, values) > 0);
}

/** `values` with one field changed. An emptied field leaves the object, so "nothing chosen" has one shape. */
export function withCriterion(values: CriteriaValues, name: string, value: string[] | string): CriteriaValues {
  const next = { ...values };
  if (value.length) next[name] = value;
  else delete next[name];
  return next;
}

/** One removable tag: a filter in use. `option` is the single value it removes; without it, the whole field. */
export type CriteriaTag =
  | { key: string; field: CriteriaField; option: string; count?: undefined; text: string }
  | { key: string; field: CriteriaField; option?: undefined; count: number }
  | { key: string; field: CriteriaField; option?: undefined; count?: undefined; text: string };

/** Above this many values, one field is one tag with a count: two hundred departments are not two hundred tags. */
export const CRITERIA_TAGS_PER_FIELD = 6;

/** The filters in use, in the order of the form. */
export function criteriaTags(sections: readonly CriteriaSection[], values: CriteriaValues): CriteriaTag[] {
  return sections.flatMap((s) =>
    s.fields.flatMap((field): CriteriaTag[] => {
      const used = inUse(field, values[field.name]);
      if (used === null) return [];
      if (typeof used === 'string') return [{ key: field.name, field, text: used }];
      if (used.length > CRITERIA_TAGS_PER_FIELD) return [{ key: field.name, field, count: used.length }];
      const labels = new Map(field.options?.map((o) => [o.value, o.label]));
      return used.map((v) => ({ key: `${field.name}:${v}`, field, option: v, text: labels.get(v) ?? v }));
    }),
  );
}

/** `values` after a tag's remove button. */
export function withoutTag(values: CriteriaValues, tag: CriteriaTag): CriteriaValues {
  const held = values[tag.field.name];
  return withCriterion(values, tag.field.name, tag.option !== undefined && Array.isArray(held) ? held.filter((v) => v !== tag.option) : []);
}

/** The fields whose name contains the typed text; every field when nothing is typed. */
export function findCriteriaFields(sections: readonly CriteriaSection[], query: string): Set<string> {
  const wanted = query.trim().toLocaleLowerCase();
  return new Set(sections.flatMap((s) => s.fields.filter((f) => f.label.toLocaleLowerCase().includes(wanted)).map((f) => f.name)));
}
