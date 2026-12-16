/**
 * THE PERSONNEL RECORD'S CATALOG DROPDOWNS RENDER ON THE SERVER (9d152a92 regression, staging 16 Dec 2026).
 *
 * components/profile-option-select.tsx has no 'use client': app/admin/personnel/[employmentId]/page.tsx (a server
 * component) renders it for the Emergency-contact Relationship (the "Add emergency contact" form and each saved
 * contact) and the Family Study country. It called legacyChoice() imported from components/ui/choice-select.tsx,
 * a 'use client' module. On the server a client module's exports are client references: rendering its component
 * is the island pattern, calling one of its functions throws "Attempted to call legacyChoice() from the server
 * but legacyChoice is on the client". Build 7prsG1FeP6OcbFegdRwRk logged that on every record load, and opening
 * "Add emergency contact" replaced the page with "This page could not be displayed".
 *
 * jsdom ignores the directive, so an ordinary render cannot see this. Here the two client modules this component
 * crosses into are replaced by what the server actually holds: each component becomes a reference that records
 * the props React would have to serialise, and every other export throws if it is called or read as a value.
 * Then the component is rendered with react-dom/server, as the page renders it, for each server path.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

const server = vi.hoisted(() => {
  const references: { module: string; component: string; props: Record<string, unknown> }[] = [];
  /** What a server component receives from a 'use client' module. */
  const asClientReferences = (module: string, real: Record<string, unknown>) =>
    Object.fromEntries(
      Object.entries(real).map(([name, value]) => {
        if (typeof value === 'function' && /^[A-Z]/.test(name)) {
          const reference = (props: Record<string, unknown>) => {
            references.push({ module, component: name, props });
            return null;
          };
          return [name, reference];
        }
        const refuse = () => {
          throw new Error(`Attempted to call ${name}() from the server but ${name} is on the client (${module}).`);
        };
        return [name, typeof value === 'function' ? refuse : { [Symbol.toPrimitive]: refuse, toJSON: refuse }];
      }),
    );
  return { references, asClientReferences };
});

vi.mock('../components/ui/choice-select', async (importOriginal) =>
  server.asClientReferences('components/ui/choice-select.tsx', await importOriginal<Record<string, unknown>>()),
);
vi.mock('../components/coordinated-choice-select', async (importOriginal) =>
  server.asClientReferences('components/coordinated-choice-select.tsx', await importOriginal<Record<string, unknown>>()),
);

const { ProfileOptionSelect } = await import('../components/profile-option-select');

// Repository-relative, as the other DOM tests read sources: under jsdom `new URL(…, import.meta.url)` is jsdom's URL,
// which node:fs does not accept.
const read = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8');
const directive = (file: string) => /^\s*['"]use client['"]/.test(read(file));

/** React refuses to send anything but plain data to a client component. */
function unserialisable(value: unknown, path: string): string[] {
  if (value === null || value === undefined || ['string', 'number', 'boolean'].includes(typeof value)) return [];
  if (typeof value !== 'object') return [`${path} is a ${typeof value}`];
  if (Array.isArray(value)) return value.flatMap((item, i) => unserialisable(item, `${path}[${i}]`));
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return [`${path} is a ${proto?.constructor?.name ?? 'class instance'}`];
  return Object.entries(value).flatMap(([key, item]) => unserialisable(item, `${path}.${key}`));
}

// Eight relationships (as the tenant catalog has), so the list is the searchable one; ids as profile_option rows.
const RELATIONSHIPS = ['Spouse', 'Father', 'Mother', 'Son', 'Daughter', 'Brother', 'Sister', 'Friend'].map((label, i) => ({
  id: `rel-${i}`,
  value: label,
  label,
}));
const COUNTRIES = ['Malaysia', 'Singapore', 'Australia'].map((label, i) => ({ id: `country-${i}`, value: label, label }));

function serverRender(props: Parameters<typeof ProfileOptionSelect>[0]) {
  server.references.length = 0;
  renderToStaticMarkup(<ProfileOptionSelect {...props} />);
  expect(server.references, 'the select did not reach the client component').toHaveLength(1);
  const [reference] = server.references;
  expect(unserialisable(reference.props, 'props'), 'a prop React cannot send to the browser').toEqual([]);
  return reference;
}

describe('ProfileOptionSelect renders on the server without calling into a client module', () => {
  it('the premise still holds: the select is server-rendered and the two modules it crosses into are client modules', () => {
    expect(directive('components/profile-option-select.tsx')).toBe(false);
    expect(directive('components/ui/choice-select.tsx')).toBe(true);
    expect(directive('components/coordinated-choice-select.tsx')).toBe(true);
    expect(directive('components/ui/choice-options.ts'), 'the pure helpers must stay callable on the server').toBe(false);
    // The record page renders it for both fields named in the report.
    const page = read('app/admin/personnel/[employmentId]/page.tsx');
    expect(directive('app/admin/personnel/[employmentId]/page.tsx')).toBe(false);
    expect(page).toMatch(/<ProfileOptionSelect name=\{personnelFormName\('profile\.emergency_contact\.relationship'\)\}/);
    expect(page).toMatch(/<ProfileOptionSelect name=\{personnelFormName\('family\.family_and_dependents\.studycountry'\)\}/);
  });

  it('"Add emergency contact": a blank Relationship renders, with the catalog and no legacy row', () => {
    const { module, component, props } = serverRender({
      name: 'emergencyRelationship',
      personnelFieldId: 'profile.emergency_contact.relationship',
      value: undefined,
      options: RELATIONSHIPS,
      placeholder: 'Not set',
      legacySuffix: '(existing value)',
    });
    expect([module, component]).toEqual(['components/ui/choice-select.tsx', 'ChoiceSelect']);
    expect(props).toMatchObject({ name: 'emergencyRelationship', defaultValue: '', blank: 'Not set', legacy: null });
    expect((props.options as { value: string }[]).map((o) => o.value)).toEqual(RELATIONSHIPS.map((o) => o.value));
  });

  it('a saved contact whose relationship left the catalog keeps it as a pre-selected legacy row, built on the server', () => {
    const { props } = serverRender({
      name: 'emergencyRelationship',
      value: 'Godparent',
      options: RELATIONSHIPS,
      placeholder: 'Not set',
      legacySuffix: '(existing value)',
    });
    expect(props).toMatchObject({ defaultValue: 'Godparent', legacy: { value: 'Godparent', label: 'Godparent (existing value)' } });
  });

  it('a saved contact whose relationship is offered has no legacy row', () => {
    expect(serverRender({ name: 'r', value: 'Mother', options: RELATIONSHIPS, placeholder: 'Not set', legacySuffix: '(x)' }).props).toMatchObject({
      defaultValue: 'Mother',
      legacy: null,
    });
  });

  it('Family Study country (a short catalog) renders the same way', () => {
    const { props } = serverRender({
      name: 'studyCountry',
      personnelFieldId: 'family.family_and_dependents.studycountry',
      value: 'Japan',
      options: COUNTRIES,
      placeholder: 'Not set',
      legacySuffix: '(existing value)',
    });
    expect(props).toMatchObject({ defaultValue: 'Japan', legacy: { value: 'Japan', label: 'Japan (existing value)' } });
  });

  it('with a DOM id it renders the coordinated client select instead, with serialisable props', () => {
    const { module, component, props } = serverRender({
      name: 'permanentState',
      id: 'perm-state',
      value: 'Selangor',
      options: RELATIONSHIPS,
      placeholder: 'Not set',
      legacySuffix: '(existing value)',
    });
    expect([module, component]).toEqual(['components/coordinated-choice-select.tsx', 'CoordinatedChoiceSelect']);
    expect(props).toMatchObject({ id: 'perm-state', legacy: { value: 'Selangor' } });
  });

  it('the client module exports only its component, so no server file can call a helper from it again', () => {
    const src = read('components/ui/choice-select.tsx');
    const values = [...src.matchAll(/^export\s+(?:async\s+)?(?:function|const|let|class)\s+(\w+)/gm)].map((m) => m[1]);
    expect(values).toEqual(['ChoiceSelect']);
  });
});
