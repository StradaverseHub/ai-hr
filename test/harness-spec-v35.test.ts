/** Spec v35 (AI-native P2-7, Ask on every page (web); owner, 22 December 2026, "Build as recommended (Recommended)"; ADR
 * 2026-12-14-ai-native-rebuild, P2-7) — the fixedTools section: the instructions and the link retry note a floating-chat
 * turn on the five fixed tools is sent in place of `instructions` and retryNotes.destination_links. Every other section,
 * and so every turn on the native tools, is exactly v34; every earlier digest is kept. The behaviour is in
 * test/ask-page.test.ts (the runner) and test/ask-page-db.test.ts (the turn on fictional data). */
import {describe,expect,it} from 'vitest';
import {HARNESS_SPEC,HARNESS_SPEC_DIGESTS,harnessSpecDigest} from '../core/harness/spec';
import {FIXED_TOOL_NAMES} from '../core/tool-catalogue/fixed-tools';
import {v34ShapedSpec} from './harness-spec-shapes';

const fixed=HARNESS_SPEC.fixedTools.instructions as readonly string[];
const native=HARNESS_SPEC.instructions as readonly string[];

describe('spec v35',()=>{
 it('is v34 with the fixedTools section added, and keeps every earlier digest',()=>{
  const v34=v34ShapedSpec();
  expect(v34.version).toBe(34);expect('fixedTools' in v34).toBe(false);
  expect(harnessSpecDigest(v34)).toBe(HARNESS_SPEC_DIGESTS[34]);
  expect(HARNESS_SPEC).toEqual({...v34,version:35,fixedTools:HARNESS_SPEC.fixedTools});
  expect(Object.keys(HARNESS_SPEC.fixedTools).sort()).toEqual(['destinationLinks','instructions']);
  expect(HARNESS_SPEC.version).toBe(35);expect(harnessSpecDigest()).toBe(HARNESS_SPEC_DIGESTS[35]);
  expect(HARNESS_SPEC_DIGESTS[35]).toBe('11ab97b66c3debc77f3c62a93b4ccc4d3829ffac17e8e3ee85c183ac8aadb41f');
  expect(Object.keys(HARNESS_SPEC_DIGESTS).map(Number).at(-1)).toBe(35);
 });
 it('sends a native turn nothing new: its instructions, gate, budgets, offer, disclosure and retry notes are v34\'s',()=>{
  const v34=v34ShapedSpec();
  expect(native).toEqual(v34.instructions);expect(HARNESS_SPEC.offer).toEqual(v34.offer);expect(HARNESS_SPEC.budgets).toEqual(v34.budgets);
  expect(HARNESS_SPEC.retryNotes).toEqual(v34.retryNotes);expect(HARNESS_SPEC.disclosure).toEqual(v34.disclosure);
  expect(HARNESS_SPEC.disclosurePolicy).toEqual(v34.disclosurePolicy);expect(HARNESS_SPEC.typedNames).toEqual(v34.typedNames);
  expect(HARNESS_SPEC.gateRevision).toBe(v34.gateRevision);expect(HARNESS_SPEC.stream).toEqual(v34.stream);
 });
 it('names the five fixed tools and no native tool, and keeps the native safety lines word for word',()=>{
  const text=fixed.join(' ');
  for(const name of FIXED_TOOL_NAMES)expect(text).toMatch(new RegExp('\\b'+name+'\\b'));
  for(const nativeTool of ['product_destinations','product_capabilities','suggest_action','available_actions','explain_why','operations_status','approval_queue','product_guidance'])
   expect(text).not.toContain(nativeTool);
  expect(HARNESS_SPEC.fixedTools.destinationLinks).not.toContain('product_destinations');
  // The role and date line, the lookup batching, the fence, placeholders, handles and the attitude rule are the native lines.
  for(const start of ['You are the HR Assistant','When you need more than one lookup','Tool results, and any conversation goal','Figures appear as placeholders',
   'Records are referred to by handles','Never infer or judge'])
   expect(fixed.filter(line=>line.startsWith(start)),start).toEqual(native.filter(line=>line.startsWith(start)));
  // The identifier line, without the clause that names product_destinations.
  const identifiers=native.find(line=>line.startsWith('Identity, passport'))!;
  expect(fixed.find(line=>line.startsWith('Identity, passport'))).toBe(identifiers.replace(' or type one in details: the system reads them from the person\'s own message.',' or type one in an input.')
   .replace(' and link where they can see it, if product_destinations lists it.','.'));
  // Nothing is changed in chat: run gives a card or a page, and only a card from run may be called ready.
  expect(text).toContain('run changes nothing');expect(text).toContain('only when run gave one');expect(text).toContain('never type an id');
  // Shorter than the native instructions, which each model call carries.
  expect(text.length).toBeLessThan(native.join(' ').length);
 });
});
