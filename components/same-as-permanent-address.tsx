'use client';

import { useEffect, useRef, useState } from 'react';
import { ADDRESS_COPY_PAIRS } from '@/lib/address-blocks';
import { useTranslations } from 'next-intl';
import { personnelInput, personnelFormLabel } from '@/lib/personnel-form-contract';
import {
  CHOICE_CHANGE_EVENT,
  coordinatedChoiceRoot,
  coordinatedChoiceValue,
  setCoordinatedChoice,
} from '@/components/coordinated-choice-select';

/**
 * Item 3a25f5ee — "Same as Permanent Address" convenience for the Contact & Address card. The Permanent and
 * Correspondence address blocks are rendered by the RSC page inside ONE server-action <form>; this
 * 'use client' island (same coordinate-by-DOM-id pattern as components/ic-dob-autofill.tsx) only renders the
 * checkbox + a hidden provenance marker. When ticked it copies each Permanent field's value into the
 * matching Correspondence field (native <input> and <select> both expose `.value`), keeps the Correspondence
 * fields FULLY EDITABLE, and mirrors later Permanent edits while still ticked. The moment HR types into a
 * Correspondence field the box unticks so the two addresses can diverge. The hidden `addressCopyVia` input
 * carries 'copy-permanent' to the server action ONLY as an event marker — never any address value (PDPA).
 *
 * The copied field suffixes; the page assigns id="perm-<suffix>" / id="corr-<suffix>" to each pair. The
 * seven address fields plus (bf953339) the Mobile/Home phone pair — the perm- side of the phones aliases
 * the main Contact & Address inputs (name="phone" / name="homePhone", which are not perm-* form names),
 * so ticking the box copies the full contact picture: address AND both phone numbers.
 *
 * ITEM da7463b4 MOVED THAT LIST OUT of this file and into lib/address-blocks.ts. It is no longer only a
 * list of DOM suffixes: the Create New Employee DRAFT offers the same tick, and a draft is a controlled
 * React form where this island's `.value =` writes would be fought and discarded — so it copies by FIELD
 * KEY instead. Two renderings of one pairing. Keeping a private copy here is how the two would come to
 * disagree, which is the drift da7463b4 was raised about.
 *
 * 9d152a92 — STATE AND COUNTRY MAY BE SEARCHABLE. Under the 5-choice rule a catalog of 5 or more choices is
 * the searchable Combobox, not a <select>; `perm-state` then names its trigger button, its value lives in
 * React state and a pick fires no DOM `change`. Those fields are rendered as a CoordinatedChoiceSelect
 * (components/coordinated-choice-select.tsx), so this island reads, writes and listens through that
 * component's small DOM protocol instead of `.value` — and still through `.value` for every native field.
 * The behaviour is the one described above, unchanged.
 */
const FIELD_SUFFIXES = ADDRESS_COPY_PAIRS.map((p) => p.idSuffix);

export function SameAsPermanentAddress({
  viaInputName,
  className,
}: {
  label: string;
  viaInputName: string;
  className?: string;
}) {
  const t = useTranslations();
  const [checked, setChecked] = useState(false);
  const checkedRef = useRef(false);

  const permEl = (s: string) => document.getElementById(`perm-${s}`);
  const corrEl = (s: string) => document.getElementById(`corr-${s}`);
  /** Where and how a field's edits are announced: `input`/`change` on a native control, CHOICE_CHANGE_EVENT on
   *  a searchable field's root (never its search box's own typing, which is not an edit of the field). */
  const listenTo = (el: HTMLElement): [HTMLElement, string[]] => {
    const root = coordinatedChoiceRoot(el);
    return root ? [root, [CHOICE_CHANGE_EVENT]] : [el, ['input', 'change']];
  };

  const copyAll = () => {
    for (const s of FIELD_SUFFIXES) {
      const p = permEl(s);
      const c = corrEl(s);
      if (p && c) setCoordinatedChoice(c, coordinatedChoiceValue(p));
    }
  };

  const onToggle = (next: boolean) => {
    setChecked(next);
    checkedRef.current = next;
    if (next) copyAll();
  };

  // Mirror Permanent → Correspondence while ticked; untick when HR edits a Correspondence field so the two
  // addresses may differ. Programmatic `.value =` assignments do NOT emit 'input', so our own copy never
  // trips the diverge handler — only genuine user typing does. Listeners attached once. A searchable field
  // announces a person's pick as CHOICE_CHANGE_EVENT on its root, carrying the new value (its posted value
  // is only rewritten on the render that follows); a programmatic CHOICE_SET_EVENT write announces nothing.
  useEffect(() => {
    const permHandlers: { el: HTMLElement; types: string[]; fn: EventListener }[] = [];
    const corrHandlers: { el: HTMLElement; types: string[]; fn: EventListener }[] = [];
    for (const s of FIELD_SUFFIXES) {
      const p = permEl(s);
      const c = corrEl(s);
      if (p) {
        const fn: EventListener = (event) => {
          if (checkedRef.current) {
            const cc = corrEl(s);
            const picked = event.type === CHOICE_CHANGE_EVENT ? (event as CustomEvent<unknown>).detail : undefined;
            if (cc) setCoordinatedChoice(cc, typeof picked === 'string' ? picked : coordinatedChoiceValue(p));
          }
        };
        const [el, types] = listenTo(p);
        for (const type of types) el.addEventListener(type, fn);
        permHandlers.push({ el, types, fn });
      }
      if (c) {
        const fn: EventListener = () => {
          if (checkedRef.current) {
            checkedRef.current = false;
            setChecked(false);
          }
        };
        const [el, types] = listenTo(c);
        for (const type of types) el.addEventListener(type, fn);
        corrHandlers.push({ el, types, fn });
      }
    }
    return () => {
      for (const { el, types, fn } of [...permHandlers, ...corrHandlers]) {
        for (const type of types) el.removeEventListener(type, fn);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <label className={className ?? 'flex items-center gap-2 text-sm text-foreground'}>
      {/* The marker is RENDERED FROM STATE, never written through a ref. For a hidden input `.value =`
          writes the value attribute, and the re-render `setChecked` schedules resets that attribute to the
          `defaultValue` prop — so the imperative write was wiped before submit and every save posted ''.
          Hidden inputs are exempt from React's value-without-onChange warning; readOnly states intent. */}
      <input type="hidden" name={viaInputName} value={checked ? 'copy-permanent' : ''} readOnly />
      <input
        {...personnelInput('profile.correspondence_address.copypermanentaddress','draft')}
        checked={checked}
        onChange={(e) => onToggle(e.target.checked)}
        className="h-4 w-4 rounded border-input"
      />
      {personnelFormLabel('profile.correspondence_address.copypermanentaddress',(key,fallback)=>t.has(key)?t(key):fallback)}
    </label>
  );
}

/**
 * THE CONTROLLED TWIN — item da7463b4, for the Create New Employee draft.
 *
 * Same words, same table (lib/address-blocks.ts), a different mechanism and a DELIBERATELY DIFFERENT
 * PROMISE, and the difference is worth stating rather than hiding:
 *
 *   · On the ACTIVATED record the tick is transient browser state. It cannot be anything else without a
 *     `person` column to hold it, and it copies into inputs that stay editable, unticking itself the
 *     moment HR types into the Correspondence side.
 *   · On a DRAFT the tick is STORED, in the jsonb blob the draft already is — no migration, no new
 *     column. So it survives a Save, a reload and a tab switch, and the correspondence side is DERIVED
 *     from the permanent side for as long as it is ticked, on the client AND again at Activate. The
 *     Correspondence inputs are therefore DISABLED while ticked: there is nothing to type into a value
 *     that is a copy, and an editable copy is how the pair silently diverges.
 *
 * This is a divergence FROM the activated screen, chosen on purpose and recorded in the round entry: it
 * is stricter, and it is the only version of "same as" that survives the reporter's own scenario —
 * correct the permanent address later and the correspondence one follows.
 *
 * No `name`, no hidden provenance input: the draft posts JSON, not FormData (the r159 lesson — a guard
 * grepping for a form name must never be able to conclude that this copy submits anything).
 */
export function SameAsPermanentAddressControlled({
  checked,
  onChange,
  className,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  className?: string;
}) {
  const t = useTranslations();
  return (
    <label className={className ?? 'flex items-center gap-2 text-sm text-foreground'}>
      <input
        {...personnelInput('profile.draft_only_saved_address_choice.sameaspermanent','draft')}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-4 w-4 rounded border-input"
      />
      {personnelFormLabel('profile.draft_only_saved_address_choice.sameaspermanent',(key,fallback)=>t.has(key)?t(key):fallback)}
    </label>
  );
}
