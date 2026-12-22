/**
 * Rewards pack drift guard (ADR-0080 D9/D11; CLAUDE.md §8: a core/ file imports packs/<pack>/service, never a
 * pack's internals).
 *
 * Unlike the claims or performance packs, the Rewards implementation lives INSIDE the pack directory
 * (`packs/rewards/*.ts`), so the boundary is every file there except the facade (`service.ts`), the
 * client-safe wiring (`index.ts`, imported by packs/register-all.ts) and the tool contracts (`tools.ts`, which
 * packs/register-tools.ts loads; AI-native rebuild P4-2). Derived from disk, so a new internal file is guarded the
 * day it is created. The tools file is declared surface, not an exception, and reaches the pack through the facade
 * alone: its own imports of the pack are pinned below.
 *
 * Before this guard existed `core/approvals-inbox.ts` imported the task provider from the pack internal
 * `packs/rewards/tasks` and no test noticed (P1 wave 1 moved it into the facade).
 *
 * Scope, stated rather than implied: app/, components/, core/, i18n/, lib/, localization/, middleware.ts and
 * the other packs. NOT scanned: db/ — db/schema.ts types the reward jsonb columns with type-only
 * `import('../packs/rewards/model')` expressions, the schema's own data contract — and scripts/, whose dev
 * fixtures read the model directly. The pack's own routes (app/rewards/, app/admin/rewards/) are its surface
 * and may read its pure model modules. The scheduled notification worker uses one Node-safe
 * Rewards recipient port so it does not load web-only modules. Other callers stay on the facade.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { runImportRatchet } from './helpers/import-ratchet';

const root = fileURLToPath(new URL('..', import.meta.url));
// The pack's declared surface: the service facade, the client-safe wiring and the tool contracts (P4-2), whose own
// imports of the pack are pinned to the facade below.
const FACADE = new Set(['service.ts', 'index.ts', 'tools.ts']);
const PACK = fileURLToPath(new URL('../packs/rewards', import.meta.url));
const BOUNDARIES = readdirSync(PACK)
  .filter((f) => /\.tsx?$/.test(f) && !FACADE.has(f))
  .map((f) => `packs/rewards/${f.replace(/\.tsx?$/, '')}`);

const ALWAYS_ALLOWED = [
  'packs/rewards/', // the pack: internals import each other, the facade re-exports them
  'app/rewards/', // the pack's routes
  'app/admin/rewards/', // the pack's Module Config routes
];

describe('ADR-0080 D9: rewards pack import ratchet', () => {
  it('finds the internal files it is meant to guard (a guard over nothing proves nothing)', () => {
    expect(BOUNDARIES.length).toBeGreaterThanOrEqual(8);
    expect(BOUNDARIES).toContain('packs/rewards/model');
    expect(BOUNDARIES).toContain('packs/rewards/engine');
    expect(BOUNDARIES).not.toContain('packs/rewards/service');
    expect(BOUNDARIES).not.toContain('packs/rewards/index');
    expect(BOUNDARIES).not.toContain('packs/rewards/tools');
  });

  it('the tools file reaches the pack through the service facade only', () => {
    // tools.ts is surface so that packs/register-tools.ts may load it; it may not itself reach past the facade.
    const source = readFileSync(join(PACK, 'tools.ts'), 'utf8');
    const specs = [...source.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
    expect(specs).toContain('./service');
    const own = specs.filter((spec) => {
      const target = spec.startsWith('@/') ? spec.slice(2) : spec.startsWith('.') ? relative(root, resolve(PACK, spec)) : spec;
      return target.startsWith('packs/rewards');
    });
    expect(own).toEqual(['./service']);
  });

  const results = BOUNDARIES.map((boundary) =>
    runImportRatchet({
      root,
      scan: ['app', 'components', 'core', 'i18n', 'lib', 'localization', 'middleware.ts', 'packs'],
      boundary,
      allowedImporters: (rel) => ALWAYS_ALLOWED.some((a) => rel.startsWith(a)) ||
        (rel === 'core/notifications.ts' && boundary === 'packs/rewards/notification-recipients'),
      allowlist: [],
    }),
  );

  it('no file outside the pack surface imports a rewards internal (import packs/rewards/service instead)', () => {
    const violations = [...new Set(results.flatMap((r) => r.violations))].sort();
    expect(violations, `Import packs/rewards/service instead:\n${violations.join('\n')}`).toEqual([]);
  });

  it('core/approvals-inbox.ts reaches the Rewards task provider through the facade', () => {
    const importers = new Set(results.flatMap((r) => r.importers));
    expect(importers.has('core/approvals-inbox.ts')).toBe(false);
  });
});
