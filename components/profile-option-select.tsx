import { organisationChoiceLabels } from '@/lib/organisation-choice-label';
import { inputCls } from '@/components/ui';
import { ChoiceSelect } from '@/components/ui/choice-select';
// The legacy row is built HERE, on the server: it must come from the directive-free module (see its header).
import { legacyChoice, type ChoiceSelectOption } from '@/components/ui/choice-options';
import { CoordinatedChoiceSelect } from '@/components/coordinated-choice-select';

/**
 * The narrow shape either rendering needs: a value, its label, and a stable React key.
 * `core/profile-options.ts`'s `ProfileOptionRow` satisfies it, and so does the trimmed `{ id, value, label }` the Create New Employee wizard receives —
 * that screen is a client component, and shipping a catalog row's sort order and active flag across the
 * boundary would put columns in the browser bundle that nothing on the page reads.
 */
export type ProfileOptionChoice = { id?: string; value: string; label: string };

/**
 * A dropdown for a configurable profile field (religion / race / nationality / state / country /
 * relationship), fed by the tenant's profile_option catalog (7d309da7). Server-rendered inside the
 * Profile-tab forms.
 *
 * LEGACY-VALUE TOLERANCE: if the currently-stored `value` is not among the active catalog options (an
 * option that was renamed, deactivated, deleted, or imported as free text before this feature existed), it
 * is rendered as an extra, PRE-SELECTED option so the form's defaultValue matches and a Save does NOT blank
 * it. The extra option is labelled with `legacySuffix` so HR sees it is off-catalog.
 *
 * 9d152a92 — the 5-choice rule. Both renderings are a ChoiceSelect: a catalog of fewer than 5 choices is the
 * same native <select> as before, 5 or more opens with a search box. The placeholder and legacy rows are not
 * counted. With an `id`, the field stays addressable by the DOM-id islands that coordinate it (see
 * components/coordinated-choice-select.tsx) in either mode.
 */
export function ProfileOptionSelect({
  name,
  personnelFieldId,
  value,
  options,
  placeholder,
  legacySuffix,
  className,
  id,
}: {
  name: string;
  personnelFieldId?: string;
  value: string | null | undefined;
  // Widened to the narrow shape (a72610af) so the SAME props satisfy both renderings; every existing
  // caller still passes full `ProfileOptionRow`s, which are assignable to it.
  options: ProfileOptionChoice[];
  placeholder: string;
  legacySuffix: string;
  className?: string;
  // 3a25f5ee — optional DOM id so client islands (e.g. "Same as Permanent Address") can coordinate the
  // rendered <select> by id, matching the ic-dob-autofill pattern.
  id?: string;
}) {
  const current = value ?? '';
  const field = {
    'data-personnel-field': personnelFieldId,
    id,
    name,
    defaultValue: current,
    className: className ?? inputCls,
    ...profileOptionChoices(current, options, placeholder, legacySuffix),
  };
  return id ? <CoordinatedChoiceSelect {...field} /> : <ChoiceSelect {...field} />;
}

/**
 * THE CATALOG'S OPTION LIST, INCLUDING THE LEGACY-TOLERANCE EXTRA — one definition, two renderings.
 *
 * Item a72610af needed the SAME dropdown on the Create New Employee wizard, where the value is held in
 * the draft's React state rather than read out of FormData at submit. The legacy rule is the part that
 * must not be copied: an off-catalog stored value is rendered as a pre-selected extra so a save never
 * blanks it, and a second copy of that is a second place for it to rot. Both components below build
 * their options here.
 */
function profileOptionChoices(
  current: string,
  options: ProfileOptionChoice[],
  placeholder: string,
  legacySuffix: string,
): { blank: string; legacy: ChoiceSelectOption | null; options: ChoiceSelectOption[] } {
  const rows = organisationChoiceLabels(options).map((o) => ({ value: o.value, label: o.displayLabel }));
  return {
    blank: placeholder,
    // Checked against the catalog values, exactly as before (the display label may be qualified).
    legacy: legacyChoice(current, options, (stored) => `${stored} ${legacySuffix}`),
    options: rows,
  };
}

/**
 * The CONTROLLED twin of `ProfileOptionSelect` (item a72610af) — the same catalog, the same legacy
 * tolerance, the same placeholder, driven by `value` + `onChange` and carrying NO `name` at all.
 *
 * NO `name` IS DELIBERATE and is the r159 lesson: the Create New Employee wizard submits its draft as
 * JSON, not as FormData, so a guard grepping for `name="religion"` must never be able to conclude that
 * this copy posts anything.
 */
export function ProfileOptionSelectControlled({
  value,
  personnelFieldId,
  options,
  placeholder,
  legacySuffix,
  className,
  onChange,
  id,
  disabled,
}: {
  value: string | null | undefined;
  personnelFieldId?: string;
  options: ProfileOptionChoice[];
  placeholder: string;
  legacySuffix: string;
  className?: string;
  onChange: (value: string) => void;
  // da7463b4 — an optional DOM id, matching the `form` twin above, so a caller's markup can be addressed
  // by id (the draft's address blocks render `perm-state` / `corr-state` exactly as the record does).
  id?: string;
  // da7463b4 — the draft's Correspondence block is a DERIVED view while "same as permanent" is ticked, and
  // a derived value is not something to type into. See components/same-as-permanent-address.tsx.
  disabled?: boolean;
}) {
  const current = value ?? '';
  return (
    <ChoiceSelect
      data-personnel-field={personnelFieldId}
      id={id}
      value={current}
      disabled={disabled}
      onChange={onChange}
      className={className ?? inputCls}
      {...profileOptionChoices(current, options, placeholder, legacySuffix)}
    />
  );
}
