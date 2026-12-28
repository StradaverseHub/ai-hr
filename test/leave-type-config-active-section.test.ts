/**
 * Leave-type config: active-step indicator on the workspace step bar (feedback 27136ea6, restructured by
 * c979aa8b — the five 123c1e76 accordion cards became the steps of a horizontal step flow, shortened and
 * reordered by b8fcae73 to General / Condition / Entitlement / Custom, ONE section visible at a time).
 *
 * The 27136ea6 requirement — HR can tell at a glance which section they are editing — now lives on the step
 * bar: the CURRENT step's pill carries the accent wash (bg-accent), a semibold label and aria-current="step";
 * inactive steps stay muted. Unlike the accordion era, exactly ONE step is active at a time (the
 * step-switcher invariant), and only that step's section renders.
 *
 * Static source guard (the repo convention for this DOM-runner-less component; see
 * leave-type-config-categories.test.ts / leave-type-edit-layout.test.ts). A static test CANNOT prove the
 * accent pill actually renders highlighted, nor that switching steps swaps the visible section — those are
 * assigned to browser verification and that assignment is not optional.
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
const stepsSrc = readFileSync(resolve(here, '../lib/leave-configuration-tabs.ts'), 'utf8');

/**
 * ⚠️ a6fe37fc ROUND 5 — THE FOUR `STEP_KEYS` ARE GONE AND THESE ARE THEIR SUCCESSORS.
 *
 * `['general', 'ess', 'entitlement', 'custom']` were the four steps c979aa8b built and IA §1.2 names as
 * the arrangement the reporter complained about — sections grouped by how the code grew. The five tabs
 * below are grouped by what is being configured, in the order the decisions are made (IA §2). 27136ea6's
 * requirement is untouched by that and is what this file still guards: HR can tell AT A GLANCE which
 * section they are editing, and exactly one renders at a time.
 */
// ea12f4c1 (owner-approved plan) removed `eligibility`, "Who is eligible".
const TAB_KEYS = ['identity', 'entitlement', 'application', 'approvers'] as const;

/**
 * 69d66f90 Stage 1 (owner-approved plan) — THE STEP BAR IS GONE. Each tab is one page; 27136ea6's requirement (HR can
 * tell at a glance which section they are editing) is met by the section headings, each a titled card, and by the
 * unsaved / failed dots that now sit on those headings. Rendered behaviour: test/69d66f90-leave-policy-one-page.dom.test.tsx
 * and the browser check test/69d66f90-leave-config-rendered.test.ts.
 */
describe('27136ea6 · 69d66f90 · each section is named by its heading, with its own dots', () => {
  it('no step buttons and no aria-current="step" remain on the screen', () => {
    expect(panelSrc).not.toContain('const tabActive = activeTab === key');
    expect(panelSrc).not.toMatch(/aria-current=\{tabActive/);
    expect(panelSrc).not.toContain('const tabBtn');
  });

  it('every section is drawn on its own key, as a <section> with its heading marker, and none is hidden', () => {
    for (const key of TAB_KEYS) {
      expect(panelSrc.includes(`{drawn('${key}') && (`), `section for '${key}' drawn on its own key`).toBe(true);
      expect(panelSrc.includes(`<section data-step-section="${key}" id={sectionId('${key}')}`), `section for '${key}'`).toBe(true);
      expect(panelSrc.includes(`<SectionMarker section="${key}" />`), `dots on '${key}'`).toBe(true);
    }
    expect(panelSrc).not.toContain('hiddenStep');
    expect(panelSrc).toContain('const drawn = (key: TabKey) => (steps as readonly string[]).includes(key);');
    // Every view stacks the sections it owns (565e61c4: there is no view that draws none, so nothing asks any more).
    expect(stepsSrc).toMatch(/type: \['identity', 'approvers'\],\s*policy: \['entitlement'\],\s*application: \['application'\],\s*payroll: \['payroll'\],/);
    expect(panelSrc.includes('openCards')).toBe(false);
    expect(panelSrc.includes("{activeStep === '")).toBe(false);
  });
});
