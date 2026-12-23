import { registerPack, type ModulePack } from '../registry';

/**
 * Employees pack (AI-native rebuild, phase 2 — docs/adr/2026-12-14-ai-native-rebuild.md, "P2-1"). Client-safe
 * declaration: no menu of its own, because the People and Personnel rows stay where the shell inventory puts them
 * (lib/navigation/shell-inventory.ts). The module stays core: never billable and never switched off.
 *
 * Owner, 21 December 2026, "Grant the catalogue line": the core Employees catalogue row becomes pack-backed so the
 * People and documents tool contracts have a service facade (packs/employees/service). The pack starts with the employee
 * document store; the person and employment records are the spine every module reads and are declared by no pack.
 */
export const employeesPack: ModulePack = {
  id: 'employees',
  kind: 'module',
  serviceFacade: 'packs/employees/service',
  satelliteTables: [
    { table: 'employee_document', note: 'one employee document: title, category, file and who uploaded or changed it (sealed letters read through their artefact)' },
  ],
};

// Static module-load registration (ADR-0080 D8 wiring convention). Idempotent under dev HMR.
registerPack(employeesPack);
