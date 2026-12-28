/** Board 84b2355f, against a real database: a new company starts with the page's new name; a text that was saved with the old name
 * is given back word for word; and no function of the database shows the old name to anybody. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import type { SessionContext } from '../db/client';
import { v9SaveConfig, v9Setup, v9Workspace } from '../packs/lifecycle/service';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';

let base: Base, admin: SessionContext;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  base = await seedBase();
  await setModule(base.tenantId, 'lifecycle', 'active');
  admin = await entitledCtx(base);
});
const OLD = 'Personnel Management', NEW = 'Employee Management';

describe('ready-made and saved texts', () => {
  it('a new company gets the joining form with the new name', async () => {
    await v9Setup(admin);
    const saved = JSON.stringify((await v9Workspace(admin)).config);
    expect(saved).toContain(`Details we already hold in ${NEW} are filled in for you.`);
    expect(saved).not.toContain(OLD);
  });

  it('a form and an email saved with the old name come back unchanged, also after another save', async () => {
    await v9Setup(admin);
    // The company was set up before the name changed: its stored form says the old name.
    await owner.db.execute(sql`update lc_v9_config set data=replace(data::text,${NEW},${OLD})::jsonb where tenant_id=${base.tenantId}::uuid`);
    const before = (await v9Workspace(admin)).config!;
    expect(JSON.stringify(before.templates)).toContain(`Details we already hold in ${OLD} are filled in for you.`);
    // HR writes an email that says the old name, and saves.
    const next = structuredClone(before), email = next.emails.find((item) => item.module === 'onb')!;
    email.body = `Please check your details in ${OLD} before your first day.`;
    await v9SaveConfig(admin, before.revision, next);
    const after = (await v9Workspace(admin)).config!;
    expect(after.templates).toEqual(before.templates);
    expect(after.emails.find((item) => item.id === email.id)!.body).toBe(`Please check your details in ${OLD} before your first day.`);
    expect(JSON.stringify(after)).not.toContain(NEW);
    // The ready-made texts are used once, for a company that has none. They never replace a saved one.
    await expect(v9Setup(admin)).rejects.toThrow('already configured');
    expect((await v9Workspace(admin)).config!.templates).toEqual(before.templates);
  });
});

describe('functions of the database that hold the old name', () => {
  /** Applied migrations are not edited, so these keep their words. None of them is shown: what each one says is replaced in the
   * application. A new function must not name the page by its old name. */
  const REPLACED: Record<string, string> = {
    personnel_posting_create: 'core/personnel-posting.ts answers with its own sentence.',
    personnel_posting_edit: 'core/personnel-posting.ts answers with its own sentence.',
    personnel_posting_approve: 'core/personnel-posting.ts answers with its own sentence.',
    offboarding_posting_edit_event: 'core/personnel-posting.ts answers with its own sentence.',
    contract_shared_adopt: 'core/contract-shared-tracker.ts and core/contract-shared-commands.ts answer with their own sentences.',
    contract_shared_create_posting: 'core/contract-shared-postings.ts replaces the reason.',
    probation_letter_edit_content: 'The Probation actions show only their own sentences.',
    v9_personnel_completion_update: 'The On/Off Boarding and My Profile actions show only their own sentences.',
  };
  it('are the eight known ones, and the replaced reason is still the sentence the function gives', async () => {
    const rows = await owner.db.execute<{ name: string; source: string }>(sql`select p.proname as name,p.prosrc as source from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('app','public') and p.prosrc ~* 'personnel\\s+management'`);
    const known = Object.keys(REPLACED);
    expect([...rows].map((row) => row.name).filter((name) => !known.some((start) => name === start || name.startsWith(start + '_')))).toEqual([]);
    // If this sentence changes in a later migration, the replacement in the application would stop working without a sound.
    expect([...rows].filter((row) => row.source.includes('Ending is handed to Offboarding; People Ops records termination manually in Personnel Management.')).map((row) => row.name)).toHaveLength(1);
  });
});
