/**
 * Support Tickets pack drift guard (board 773bab8f; ADR-0080 D9/D11, docs/architecture/module-contracts.json).
 *
 * Rule: files outside the pack surface never import the implementation (`core/support-tickets`) directly — they import
 * the facade, `packs/support-tickets/service`. The pack surface is the pack directory itself (wiring, facade, nightly
 * sweep), the implementation file and the module's own routes (app/support/). There is NO allowlist: the module is new,
 * so no existing file may import its implementation. test/ is never scanned.
 *
 * The implementation also never calls a shared per-row access function by name (the access-primitive ratchet scans it
 * too): the desk's company scope comes from the page (scopedAdmin) and the database's read rules decide every row.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { runImportRatchet } from './helpers/import-ratchet';
import '../packs/register-all';
import { modulePackById } from '../packs/registry';

const root = fileURLToPath(new URL('..', import.meta.url));
const ALWAYS_ALLOWED = ['packs/support-tickets/', 'core/support-tickets.ts', 'app/support/'];

describe('773bab8f: Support Tickets pack import boundary', () => {
  const { violations, stale } = runImportRatchet({
    root,
    scan: ['app', 'components', 'core', 'db', 'i18n', 'lib', 'localization', 'middleware.ts', 'packs', 'scripts'],
    boundary: 'core/support-tickets',
    allowedImporters: (rel) => ALWAYS_ALLOWED.some((a) => (a.endsWith('/') ? rel.startsWith(a) : rel === a)),
    allowlist: [],
  });

  it('no file outside the pack surface imports core/support-tickets directly', () => {
    expect(violations, `Import the Support Tickets services from packs/support-tickets/service instead:\n${violations.join('\n')}`).toEqual([]);
    expect(stale).toEqual([]);
  });

  it('declares its facade, its tables and one menu node whose desk row follows the answer permission (132ddc4b), not a role flag', () => {
    const pack = modulePackById('support_tickets');
    expect(pack?.serviceFacade).toBe('packs/support-tickets/service');
    expect(pack?.satelliteTables?.map((t) => t.table)).toEqual([
      'support_ticket', 'support_ticket_counter', 'support_ticket_message', 'support_ticket_attachment', 'support_ticket_event', 'support_ticket_upload',
    ]);
    const node = pack?.navNodes?.find((n) => n.group === 'main');
    expect(node?.children.map((c) => [c.href, c.adminOnly === true])).toEqual([
      ['/support/tickets', false], ['/support/tickets/new', false], ['/support/desk', false],
    ]);
  });

  it('the nightly sweep stays plain Node (scripts/review-sweep.ts is spawned without the Next.js runtime)', () => {
    const sweep = readFileSync(`${root}packs/support-tickets/sweep.ts`, 'utf8');
    const imports = [...sweep.matchAll(/from '([^']+)'/g)].map((m) => m[1]).sort();
    expect(imports).toEqual(['../../db/client', '../../db/events', 'drizzle-orm']);
  });
});
