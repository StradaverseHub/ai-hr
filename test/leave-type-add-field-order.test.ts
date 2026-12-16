/**
 * Add Leave Type form — Paid as a captioned Field after Status (feedback dc3ec3c6; Leave Unit removed by 5dce39eb).
 *
 * 5dce39eb (owner-approved plan) removed the Leave Unit field from this dialog: createLeaveTypeAction reads an
 * absent `leaveUnit` as 'day', the column default, so every new type starts in days exactly as the select's
 * default did. The cases below that ordered Leave Unit before Paid now pin its ABSENCE and keep Paid last.
 *
 * Reported defect: in the create-leave-type row (app/admin/leave-config/types/page.tsx) the Paid tick-box sat
 * wedged between the Status and Leave Unit dropdowns, and it was the only control in the row without the small
 * grey caption above it (it used a bare inline <label>).
 *
 * The fix swaps the two fields (Status → Leave Unit → Paid) and upgrades Paid to the same <Field> + explicit
 * aria-label pattern the edit form already uses (components/leave-type-panel.tsx). FormData lookup is
 * name-keyed, so DOM order changes nothing about what createLeaveTypeAction reads — this is guarded
 * statically (the repo convention for UI-only changes in this feature area; see
 * test/leave-type-edit-layout.test.ts, whose form-slicing helper this file mirrors).
 *
 * 8cc268c4: the form moved into the workspace's "Add Leave Type" pop-up, so the six-column page-row grid
 * became the modal two-column grid (see test/leave-type-add-form-layout.test.ts) and Paid's old
 * justify-self-end right-pin (a page-row concern — it sat beside the Add button) was dropped. The
 * dc3ec3c6 substance — Leave Unit BEFORE Paid, captioned Paid with an explicit aria-label — is unchanged
 * and still guarded here.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const pageSrc = readFileSync(resolve(here, '../app/admin/leave-config/types/page.tsx'), 'utf8');

/** Isolate the create-leave-type <form> (keyed by its action). The page contains other forms (and the string
 *  "leaveUnit" appears elsewhere, e.g. as a LeaveTypePanel prop), so a whole-file indexOf would pass whether
 *  or not the change was made — form isolation is mandatory. */
function createForm(): string {
  const marker = pageSrc.indexOf('action={createLeaveTypeAction}');
  expect(marker).toBeGreaterThan(-1);
  const formStart = pageSrc.lastIndexOf('<form', marker);
  const formEnd = pageSrc.indexOf('</form>', marker);
  expect(formStart).toBeGreaterThan(-1);
  expect(formEnd).toBeGreaterThan(formStart);
  return pageSrc.slice(formStart, formEnd + '</form>'.length);
}

describe('dc3ec3c6 · Add Leave Type form field order (Leave Unit → Paid) + captioned Paid', () => {
  const form = createForm();

  it('has no Leave Unit field (5dce39eb) — the column default, day, applies', () => {
    expect(form).not.toContain('name="leaveUnit"');
    expect(form).not.toContain("t('leaveUnitLabel')");
    expect(form.indexOf('name="paid"')).toBeGreaterThan(-1);
  });

  it('keeps the modal two-column grid container (8cc268c4)', () => {
    const openTag = form.slice(0, form.indexOf('>'));
    void openTag; // className may sit on a following line inside the tag; check the pre-first-Field region.
    const attrsRegion = form.slice(0, form.indexOf('<Field'));
    const classMatch = attrsRegion.match(/className="([^"]*)"/);
    expect(classMatch, 'form container className present').not.toBeNull();
    expect(classMatch![1]).toMatch(/sm:grid-cols-2/);
  });

  it('keeps Paid as the last field, straight after Status (positional, not just textual, order)', () => {
    // Exactly four named fields precede Paid, with Status (name="active") the last of them, so Status and Paid
    // share the dialog's last row. The requirement is POSITIONAL — insert any field before Paid and the pair
    // lands on different grid rows even though a bare ordering check would stay green.
    const names = [...form.matchAll(/\bname="([^"]+)"/g)].map((m) => m[1]);
    expect(names).toEqual(['code', 'name', 'description', 'active', 'paid']);
  });

  it('gives Paid the captioned Field wrapper with an explicit aria-label', () => {
    const paidIdx = form.indexOf('name="paid"');
    const fieldTagStart = form.lastIndexOf('<Field', paidIdx);
    expect(fieldTagStart).toBeGreaterThan(-1);
    const fieldTag = form.slice(fieldTagStart, form.indexOf('>', fieldTagStart));
    expect(fieldTag).toContain("label={t('paidLabel')}");
    // The checkbox itself: explicit accessible name (it no longer sits inside a bare wrapping <label>).
    const paidInput = form.slice(form.lastIndexOf('<input', paidIdx), form.indexOf('/>', paidIdx) + 2);
    expect(paidInput).toMatch(/aria-label=\{t\('paidLabel'\)\}/);
    // defaultChecked survives the restructure — dropping it would flip the default for every new type.
    expect(paidInput).toMatch(/defaultChecked/);
  });
});
