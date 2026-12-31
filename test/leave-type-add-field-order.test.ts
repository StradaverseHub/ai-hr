/**
 * Add Leave Type form — Paid as a captioned Field after Status (feedback dc3ec3c6; Leave Unit removed by 5dce39eb).
 *
 * 5dce39eb (owner-approved plan) removed the Leave Unit field from this dialog: createLeaveTypeAction reads an
 * absent `leaveUnit` as 'day', the column default, so every new type starts in days exactly as the select's
 * default did. The cases below that ordered Leave Unit before Paid now pin its ABSENCE and keep Paid last.
 *
 * Reported defect: in the create-leave-type row (app/admin/leave-config/types/leave-type-list-screen.tsx) the Paid tick-box sat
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
const pageSrc = readFileSync(resolve(here, '../app/admin/leave-config/types/leave-type-list-screen.tsx'), 'utf8');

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
    // a32e894e — Paid is a hidden "on" (new types start paid, as before).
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

  // a32e894e Stage 1 (owner-approved plan) — Description and Paid left the Add dialog. Paid is "This leave type is unpaid"
  // on Leave Policy; a new type still starts PAID, which the dialog now posts as a hidden "on" (the checkbox's
  // old default), so createLeaveTypeAction reads exactly what it read before.
  it('asks for Code, Name and Status only, in that order, and posts Paid as a hidden "on"', () => {
    const names = [...form.matchAll(/\bname="([^"]+)"/g)].map((m) => m[1]);
    expect(names).toEqual(['paid', 'code', 'name', 'active']);
    expect(form).toContain('<input type="hidden" name="paid" value="on" />');
    expect(form).not.toContain("t('paidLabel')");
    expect(form).not.toMatch(/type="checkbox"/);
  });
});
