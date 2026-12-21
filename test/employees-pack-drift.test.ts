/**
 * Employees pack drift guard (AI-native rebuild phase 2, P2-1; ADR-0080 D9/D11, docs/architecture/module-contracts.json).
 *
 * Rule: files outside the pack surface import the employee document store through the facade, packs/employees/service,
 * never core/employee-documents directly. The pack surface is the pack directory and the store itself. The seventeen files that
 * imported the store before the pack existed (owner decision, 21 December 2026, "Grant the catalogue line") are listed
 * below; the list only shrinks. test/ is never scanned.
 */
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { runImportRatchet } from './helpers/import-ratchet';
import { MODULE_CATALOG } from '../packs/catalog';
import '../packs/register-all';
import { modulePackById } from '../packs/registry';

const root = fileURLToPath(new URL('..', import.meta.url));
const ALWAYS_ALLOWED = ['packs/employees/', 'core/employee-documents.ts'];
/** Importers from before the pack. Move one to the facade and remove it here. */
const BEFORE_THE_PACK = [
  'app/admin/personnel/[employmentId]/actions.ts',
  'app/admin/personnel/[employmentId]/document/[docId]/route.ts',
  'app/admin/personnel/[employmentId]/documents-section.tsx',
  'core/assistant-actions/document-metadata-source.ts',
  'core/automation-email-assets.ts',
  'core/automation-email-case-files.ts',
  'core/contract-management.ts',
  'core/letters.ts',
  'core/notice.ts',
  'packs/lifecycle/v9/service.ts',
  'packs/recruitment/agencies.ts',
  'packs/recruitment/agency-portal.ts',
  'packs/recruitment/background-checks.ts',
  'packs/recruitment/candidates.ts',
  'packs/recruitment/careers.ts',
  'packs/recruitment/referrals.ts',
  'scripts/dev-fixture-system-testing.mts',
];

describe('Employees pack import boundary', () => {
  const { violations, stale } = runImportRatchet({
    root,
    scan: ['app', 'components', 'core', 'db', 'i18n', 'lib', 'localization', 'middleware.ts', 'packs', 'scripts'],
    boundary: 'core/employee-documents',
    allowedImporters: (rel) => ALWAYS_ALLOWED.some((a) => (a.endsWith('/') ? rel.startsWith(a) : rel === a)),
    allowlist: BEFORE_THE_PACK,
  });

  it('no new file outside the pack surface imports core/employee-documents directly, and the list only shrinks', () => {
    expect(violations, `Import the document store from packs/employees/service instead:\n${violations.join('\n')}`).toEqual([]);
    expect(stale, 'these no longer import the store: remove them from BEFORE_THE_PACK').toEqual([]);
  });

  it('declares its facade and the document table, adds no menu, and stays a core module', () => {
    const pack = modulePackById('employees');
    expect(pack?.serviceFacade).toBe('packs/employees/service');
    expect(pack?.satelliteTables?.map((t) => t.table)).toEqual(['employee_document']);
    expect(pack?.navNodes ?? []).toEqual([]);
    expect(pack?.navLinks ?? []).toEqual([]);
    const row = MODULE_CATALOG.find((m) => m.code === 'employees');
    expect(row).toMatchObject({ category: 'core', isCore: true, billable: false, parentModule: null, packBacked: true });
  });
});
