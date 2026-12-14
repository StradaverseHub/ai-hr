/** Spec v32 (AI-native S6a, owner decision of 14 December 2026; ADR-0169 addendum of that date) — the typedNames
 * section: names in the person's own words leave as text placeholders (core/harness/typed-names.ts). Nothing else
 * changes: no instruction line, gate pattern, budget, offer or disclosure class, and every earlier digest is kept.
 * What the step does to typed words, and a whole turn, are in test/harness-typed-names.test.ts. */
import {describe,expect,it} from 'vitest';
import {HARNESS_SPEC,HARNESS_SPEC_DIGESTS,harnessSpecDigest} from '../core/harness/spec';
import {v31ShapedSpec} from './harness-spec-shapes';

const TYPED_NAMES={rule:1,source:'@person-words',maxChars:200_000,
 note:'A placeholder such as {{T1}} in the person\'s own words, in the conversation goal or in an earlier turn stands for a name they typed; the name itself was not sent to you. Write the same placeholder wherever you refer to that person, and pass it unchanged where a tool asks for a name. Never guess who it is, and never say whether such a person exists or works here unless a tool result shows it.',
 failureReply:'I could not prepare that message safely just now, so nothing was sent. Please try again in a moment, or open the page in the product where this is shown.',
 unsentQuestion:'[The person\'s message could not be prepared safely; it was not sent.]'};

describe('spec v32',()=>{
 it('is v31 with the typedNames section added, and keeps every earlier digest',()=>{
  const v31=v31ShapedSpec();
  expect(v31.version).toBe(31);expect('typedNames' in v31).toBe(false);
  expect(harnessSpecDigest(v31)).toBe(HARNESS_SPEC_DIGESTS[31]);
  expect(HARNESS_SPEC_DIGESTS[31]).toBe('72e606d0853616c03d0c406fa0c8478996caa31de90c571ee32103758d308246');
  expect(HARNESS_SPEC).toEqual({...v31,version:32,typedNames:TYPED_NAMES});
  expect(HARNESS_SPEC.version).toBe(32);expect(harnessSpecDigest()).toBe(HARNESS_SPEC_DIGESTS[32]);
  expect(HARNESS_SPEC_DIGESTS[32]).toBe('2a01b43f3de58c02e5bb8859b403e2e6624a32087935d0ed96999212b6047f4e');
  expect(Object.keys(HARNESS_SPEC_DIGESTS).map(Number).at(-1)).toBe(32);
 });
 it('adds no instruction line and leaves the pre-read gate, the budgets, the offer and the disclosure section as they were',()=>{
  const v31=v31ShapedSpec();
  expect(HARNESS_SPEC.instructions).toEqual(v31.instructions);expect(HARNESS_SPEC.instructions.length).toBeGreaterThan(0);
  expect(HARNESS_SPEC.gateRevision).toBe(4);
  expect(HARNESS_SPEC.budgets).toEqual(v31.budgets);expect(HARNESS_SPEC.offer).toEqual(v31.offer);expect(HARNESS_SPEC.disclosure).toEqual(v31.disclosure);
  expect(HARNESS_SPEC.disclosure.textPlaceholder).toBe('{{T#}}');
 });
 it('names a source no tool can have, a bound above the history budget, and a note that shows the placeholder\'s shape',()=>{
  // A tool's name is letters, digits, _ and - (lib/ai/teras-harness-policy.ts NAME), so no tool can be the source.
  expect(HARNESS_SPEC.typedNames.source).not.toMatch(/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/);
  expect(HARNESS_SPEC.typedNames.maxChars).toBeGreaterThan(HARNESS_SPEC.budgets.maxHistoryChars+HARNESS_SPEC.memory.maxGoalChars);
  expect(HARNESS_SPEC.typedNames.note).toContain(HARNESS_SPEC.disclosure.textPlaceholder.replace('#','1'));
  // The fixed reply and the history marker carry no placeholder, path or name of their own.
  for(const text of [HARNESS_SPEC.typedNames.failureReply,HARNESS_SPEC.typedNames.unsentQuestion])expect(text).not.toMatch(/\{\{|\/[a-z]/);
 });
});
