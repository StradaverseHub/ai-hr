/**
 * Reorganize Leave Type Edit Form Layout (feedback 6ef6e355).
 *
 * Reported defect: the leave-type identity edit form laid every field out in a single `flex flex-wrap` row
 * with fixed pixel widths, so the Paid checkbox sat squeezed between text inputs, the Description box looked
 * oversized, and fields compressed instead of wrapping cleanly.
 *
 * The fix is a pure Tailwind re-layout of the identity edit sub-form into a responsive grid:
 *   - container: grid, 1 col → 3 (lg) since 73cbffa1 (was 1 → 2 sm → 4 lg)
 *   - every field input goes w-full (no fixed w-40 / w-52 / w-64)
 *   - Description spans the full row and flows fluid (col-span-full + w-full, keeps resize-y)
 *   - Leave Unit and Paid sat in adjacent cells of their own row (13ec5d3b; regridded by 73cbffa1) so Paid sat immediately beside the
 *     unit select instead of wrapping onto an orphaned row. 5dce39eb removed Leave Unit and Reason for change, so Name takes
 *     two cells and Paid closes that row — still never orphaned, and no row is left with a gap
 *   - Save/Cancel live in their own full-width cell
 *
 * No field, name attr, marker, server action or substrate changed — so this guards the layout invariants
 * statically (the repo convention for this UI-only component; see leave-type-edit-code-field.test.ts).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
/**
 * a6fe37fc ROUND 5 (cutover) — RE-POINTED, NOT DELETED. `components/leave-type-panel.tsx` (3,367 lines)
 * was DELETED with the page that mounted it: the four steps and six sub-steps it carried are the FIVE
 * TABS of `/admin/leave-config/types` (IA §2), which is what this whole item was raised about. The panel
 * became three files, so what this guard scans is their concatenation — the property it pins is about the
 * leave TYPE screen, not about one filename, and pinning it to a file that no longer exists would have
 * taken the guard out rather than moved it.
 */
const LEAVE_TYPE_SCREEN = [
  'app/admin/leave-config/types/page.tsx',
  'app/admin/leave-config/types/leave-type-tabs.tsx',
  'app/admin/leave-config/types/leave-type-sub-forms.tsx',
];
const panelSrc = LEAVE_TYPE_SCREEN.map((f) => readFileSync(resolve(here, '..', f), 'utf8')).join('\n');

/**
 * Isolate the identity edit form (keyed by the `identity` marker input). 3ac01b97 — it is a card of tab 1's one Save,
 * <TabCardForm kind="type" …>, which renders the same <form> with the same className.
 */
function identityForm(): string {
  const marker = panelSrc.indexOf('name="identity"');
  expect(marker).toBeGreaterThan(-1);
  // The <TabCardForm ...> opening tag starts before the marker.
  const formStart = panelSrc.lastIndexOf('<TabCardForm', marker);
  const formEnd = panelSrc.indexOf('</TabCardForm>', marker);
  expect(formStart).toBeGreaterThan(-1);
  expect(formEnd).toBeGreaterThan(formStart);
  return panelSrc.slice(formStart, formEnd + '</TabCardForm>'.length);
}

describe('Leave Type edit form layout (6ef6e355) — responsive grid', () => {
  const form = identityForm();

  it('uses a responsive grid container, not the old flex-wrap row', () => {
    // Container className lives on the opening <form ...> tag (before the first field).
    const openTagEnd = form.indexOf('>');
    const openTag = form.slice(0, openTagEnd);
    // The className with grid classes may sit on a following line inside the tag; search the tag+attrs region.
    const attrsRegion = form.slice(0, form.indexOf('<input'));
    // Pull the actual container className value (ignore the explanatory comment which cites the old layout).
    const classMatch = attrsRegion.match(/className="([^"]*)"/);
    expect(classMatch, 'form container className present').not.toBeNull();
    const containerClass = classMatch![1];
    expect(containerClass).toMatch(/\bgrid\b/);
    // 73cbffa1 — 1 column below lg, 3 at lg. 5dce39eb: Code · Icon · Colour / Name (two cells) · Paid / Description.
    expect(containerClass).toMatch(/grid-cols-1/);
    expect(containerClass).toMatch(/lg:grid-cols-3/);
    expect(containerClass).toMatch(/items-start/);
    // The old squeezed layout must be gone from the actual classes.
    expect(containerClass).not.toMatch(/flex-wrap/);
    // Guard we actually looked at the form open tag.
    expect(openTag).toContain('action={updateTypeAction}');
  });

  it('gives every field input a fluid width — no fixed w-40 / w-52 / w-64 remain', () => {
    expect(form).not.toMatch(/\bw-40\b/);
    expect(form).not.toMatch(/\bw-52\b/);
    expect(form).not.toMatch(/\bw-64\b/);
    // The Name input is fluid. (5dce39eb removed the Reason input.)
    expect(form).toMatch(/name="name"[\s\S]*?w-full/);
    expect(form).not.toContain('name="reason"');
  });

  it('makes Description span the full row and flow fluid, keeping the vertical resize handle', () => {
    // The Description Field wrapper carries col-span-full.
    const descLabelIdx = form.indexOf("t('descriptionLabel')");
    expect(descLabelIdx).toBeGreaterThan(-1);
    // Its enclosing <Field ...> opening tag should have col-span-full.
    const fieldTagStart = form.lastIndexOf('<Field', descLabelIdx);
    const fieldTag = form.slice(fieldTagStart, form.indexOf('>', fieldTagStart));
    expect(fieldTag).toMatch(/col-span-full/);
    // The textarea itself is fluid + resizable.
    const ta = form.slice(form.indexOf('<textarea'), form.indexOf('</textarea') + 1 || form.indexOf('/>', form.indexOf('<textarea')) + 2);
    const taBlock = form.slice(form.indexOf('name="description"'), form.indexOf('/>', form.indexOf('name="description"')) + 2);
    expect(taBlock).toMatch(/w-full/);
    expect(taBlock).toMatch(/resize-y/);
    void ta;
  });

  it('closes the Name row with Paid, leaving no gap — Leave Unit and Reason are gone (13ec5d3b, 73cbffa1, 5dce39eb)', () => {
    // 13ec5d3b's point was that Paid must not be orphaned or squeezed between text inputs. 5dce39eb removed
    // Leave Unit (which Paid used to sit beside) and Reason for change, so Name spans two of the three cells and
    // Paid takes the third: the row is full, and Description follows on its own full-width row.
    expect(form).not.toContain("t('leaveUnitLabel')");
    expect(form).not.toContain("t('reasonLabel')");
    expect(form).not.toContain('name="leaveUnitValue"');
    const nameLabelIdx = form.indexOf("t('nameLabel')");
    const paidLabelIdx = form.indexOf("t('paidLabel')");
    const descLabelIdx = form.indexOf("t('descriptionLabel')");
    expect(nameLabelIdx).toBeGreaterThan(-1);
    expect(paidLabelIdx).toBeGreaterThan(nameLabelIdx);
    expect(descLabelIdx).toBeGreaterThan(paidLabelIdx);
    const nameFieldStart = form.lastIndexOf('<Field', nameLabelIdx);
    const nameFieldTag = form.slice(nameFieldStart, form.indexOf('>', nameFieldStart));
    expect(nameFieldTag).toMatch(/lg:col-span-2/);
    // No other field between Name and Paid.
    const between = form.slice(nameLabelIdx, paidLabelIdx);
    expect(between.match(/<Field/g)?.length ?? 0).toBe(1);
    const paidFieldStart = form.lastIndexOf('<Field', paidLabelIdx);
    const paidFieldTag = form.slice(paidFieldStart, form.indexOf('>', paidFieldStart));
    expect(paidFieldTag).not.toMatch(/justify-self-end/);
    expect(paidFieldTag).not.toMatch(/col-span/);
    const paidBlock = form.slice(form.indexOf('type="checkbox"'), form.indexOf('/>', form.indexOf('type="checkbox"')) + 2);
    expect(paidBlock).toMatch(/name="paid"/);
    expect(paidBlock).toMatch(/defaultChecked=\{paid\}/);
  });

  it('3ac01b97 — Save and Discard changes moved together into the tab\'s one save bar, out of this form', () => {
    // The owner-approved plan: one Save per tab, in a bar at the bottom of the tab with "Discard changes" beside it.
    // The identity form keeps no button of its own; the bar (tab-save.tsx) holds the pair, Discard then Save.
    expect(form).not.toContain("t('save')");
    expect(form).not.toContain("t('discardChanges')");
    expect(form).not.toContain('type="submit"');
    const bar = readFileSync(resolve(here, '../app/admin/leave-config/types/tab-save.tsx'), 'utf8');
    const barStart = bar.indexOf('export function TabSaveBar()');
    expect(barStart).toBeGreaterThan(-1);
    const discardIdx = bar.indexOf("{tLeave('discardChanges')}", barStart);
    const saveIdx = bar.indexOf("tLeave('save')", barStart);
    expect(discardIdx).toBeGreaterThan(barStart);
    expect(saveIdx).toBeGreaterThan(discardIdx);
  });

  it('preserves prior chain work: Code stays surfaced (read-only for statutory, editable for custom)', () => {
    // editcode/37a49524 invariant — a statutory Code field is present, read-only, no name attr…
    expect(form).toMatch(/value=\{code\}/);
    const codeBlock = form.slice(form.indexOf('value={code}') - 60, form.indexOf('/>', form.indexOf('value={code}')) + 2);
    expect(codeBlock).toMatch(/readOnly/);
    expect(codeBlock).not.toMatch(/\sname=/);
    // …and editablecode/a7194511 adds the editable branch (defaultValue + name="code") for custom types.
    expect(form).toMatch(/name="code"/);
    expect(form).toMatch(/defaultValue=\{code\}/);
  });
});
