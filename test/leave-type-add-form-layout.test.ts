/**
 * Add Leave Type form layout — the modal two-column grid (feedback 750732c3 → a9c5870a → 8cc268c4).
 *
 * History: 750732c3 widened Description to 3 of the 6 equal sm+ columns; a9c5870a healed the resulting orphan
 * second row with an explicit one-row lg grid-template. 8cc268c4 then moved the form off the page entirely —
 * it now renders ONLY inside the list's "Add Leave" pop-up (app/admin/leave-config/types/leave-type-list.tsx),
 * so the page-row concerns (six sm columns, the one-row lg template, the right-pinned Add button) are
 * superseded by a modal-width layout:
 *   - mobile: grid-cols-1 stacks everything full-width, unchanged
 *   - sm+: two equal columns — Code/Name share a row, Description spans the full modal width
 *     (sm:col-span-2), Status/Leave Unit shared a row, then Paid — 5dce39eb removed Leave Unit, so Status and
 *     Paid now share the last row
 *   - the footer is the standard bottom-right modal pair: Cancel (AddLeaveTypeCancel → Dialog.Close) then
 *     Save (btnPrimary submit) in a col-span-full flex justify-end row.
 *
 * No field, name attr, server action or substrate changed — so this guards the layout invariants statically
 * (the repo convention for UI-only changes in this feature area; see test/leave-type-edit-layout.test.ts,
 * whose form-slicing helper this file mirrors).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const pageSrc = readFileSync(resolve(here, '../app/admin/leave-config/types/leave-type-list-screen.tsx'), 'utf8');

/** Isolate the create-leave-type <form> with an ANCHORED slice (keyed by its action). The page contains other
 *  forms — an unanchored lastIndexOf('<form') would grab the later setCompanyLeaveCycleAction form — so the
 *  slice anchors on the action marker first, exactly like leave-type-edit-layout.test.ts. */
function createForm(): string {
  const marker = pageSrc.indexOf('action={createLeaveTypeAction}');
  expect(marker).toBeGreaterThan(-1);
  const formStart = pageSrc.lastIndexOf('<form', marker);
  const formEnd = pageSrc.indexOf('</form>', marker);
  expect(formStart).toBeGreaterThan(-1);
  expect(formEnd).toBeGreaterThan(formStart);
  return pageSrc.slice(formStart, formEnd + '</form>'.length);
}

describe('8cc268c4 · Add Leave Type form layout — modal two-column grid with Cancel/Save footer', () => {
  const form = createForm();

  it('keeps the responsive grid container: mobile stack, two sm+ columns, no page-row chrome', () => {
    // className may sit on a following line inside the <form ...> tag; check the pre-first-Field region.
    const attrsRegion = form.slice(0, form.indexOf('<Field'));
    const classMatch = attrsRegion.match(/className="([^"]*)"/);
    expect(classMatch, 'form container className present').not.toBeNull();
    const containerClass = classMatch![1];
    expect(containerClass).toMatch(/\bgrid\b/);
    // grid-cols-1 is the mobile-stack promise — on a phone the boxes stack one per line exactly as before.
    expect(containerClass).toMatch(/\bgrid-cols-1\b/);
    // sm+ is the modal-width two-column layout the 8cc268c4 build note prescribes for the dialog.
    expect(containerClass).toMatch(/sm:grid-cols-2/);
    expect(containerClass).toMatch(/\bitems-end\b/);
    expect(containerClass).toMatch(/\bgap-3\b/);
    // The old page-row chrome (top border + p-4 gutters) is gone — the dialog shell provides the padding.
    expect(containerClass).not.toMatch(/border-t/);
    // …and so is the a9c5870a page-only one-row lg template.
    expect(containerClass).not.toMatch(/lg:\[grid-template-columns/);
  });

  // a32e894e Stage 1 (owner-approved plan) — Description and Paid left the dialog (saved descriptions are kept;
  // Paid is "This leave type is unpaid" on Leave Policy, and a new type starts paid through a hidden "on").
  it('asks for no Description (a32e894e)', () => {
    expect(form).not.toContain("t('descriptionLabel')");
    expect(form).not.toContain('name="description"');
  });

  it('keeps the field order: Code, Name, then Status', () => {
    const codeIdx = form.indexOf('name="code"');
    const nameIdx = form.indexOf('name="name"');
    const statusIdx = form.indexOf('name="active"');
    expect(codeIdx).toBeGreaterThan(-1);
    expect(nameIdx).toBeGreaterThan(codeIdx);
    expect(statusIdx).toBeGreaterThan(nameIdx);
    const statusBlock = form.slice(form.lastIndexOf('<select', statusIdx), form.indexOf('</select>', statusIdx));
    expect(statusBlock).toContain('name="active"');
  });

  it('follows Status with the bottom-right Cancel/Save footer (8cc268c4; 5dce39eb removed Leave Unit, a32e894e Paid)', () => {
    const statusIdx = form.indexOf('name="active"');
    expect(form).not.toContain('name="leaveUnit"');
    expect(statusIdx).toBeGreaterThan(-1);
    const footerIdx = form.indexOf('col-span-full mt-1', statusIdx);
    expect(footerIdx).toBeGreaterThan(statusIdx);
    const footer = form.slice(footerIdx, form.indexOf('</div>', footerIdx));
    expect(footer).toMatch(/flex justify-end gap-2/);
    const cancelIdx = form.indexOf('<AddLeaveTypeCancel>', footerIdx);
    const saveIdx = form.indexOf('<ActionButton', footerIdx);
    expect(cancelIdx).toBeGreaterThan(footerIdx);
    expect(saveIdx).toBeGreaterThan(cancelIdx);
    const buttonTag = form.slice(saveIdx, form.indexOf('>', saveIdx));
    expect(buttonTag).toMatch(/btnPrimary/);
    expect(form.slice(saveIdx)).toContain("{t('save')}");
  });

  it('keeps every posted field name — validations and data-saving behaviour unchanged', () => {
    for (const name of ['code', 'name', 'active', 'paid']) {
      expect(form).toContain(`name="${name}"`);
    }
    expect(form).toContain('<input type="hidden" name="paid" value="on" />');
    // 5dce39eb — Leave Unit is no longer posted; createLeaveTypeAction reads its absence as 'day'.
    expect(form).not.toContain('name="leaveUnit"');
  });
});
