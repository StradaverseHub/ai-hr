/** Authored two-connection DB acceptance; UNRUN until the coordinated runtime window. */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type Tx } from '../db/client';
import { lockAccessConfigurationTx, lockAccessConfigurationWriteTx } from '../core/access-configuration-lock';
import { lockLeaveDependenciesTx, lockLeaveDependenciesWaitTx, lockLeaveDependencyConfigurationTx, lockLeaveDependencyConfigurationWaitTx, lockLeaveDependencyReadConfigurationTx,lockLeaveReadOnlySourceConfigurationTx,lockLeaveReadOnlySourceDependenciesTx, LeaveDependencyUnavailable } from '../core/leave-dependency-lock';
import { adminCtx, closeAll, harnessSnapshot, migrateTestDb, resetDb, seedBase, type Base } from './harness';
import { saveTakingItsTurn, savesWaiting } from './helpers/leave-settings-turn';
import { observeStatements } from './helpers/statement-observer';

const signal = () => {
  let resolve!: () => void, reject!: (error: unknown) => void;
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
describe('participating leave dependency locks, not universal fencing', () => {
  let base: Base;
  beforeAll(async () => { await migrateTestDb(); });
  beforeEach(async () => { await resetDb(); base = await seedBase(); });
  afterAll(async () => { await closeAll(); });
  async function held(acquire: (tx: Tx) => Promise<void>, check: () => Promise<void>) {
    const ready = signal(), release = signal();
    // This watchdog bounds the test's owned transaction even if an assertion/handshake fails.
    const timer = setTimeout(() => { ready.reject(new Error('owned lock handshake timed out')); release.resolve(); }, 10_000);
    const holder = withTenant(adminCtx(base), async tx => { await acquire(tx); ready.resolve(); await release.promise; });
    void holder.catch(ready.reject);
    try { await ready.promise; await check(); }
    finally { release.resolve(); clearTimeout(timer); await holder; }
  }
  it('refuses a competing same-employment command and permits a different subject', async () => {
    const subject = randomUUID(), other = randomUUID(), ctx = adminCtx(base);
    await held(tx => lockLeaveDependenciesTx(tx, base.tenantId, [subject]), async () => {
      await expect(withTenant(ctx, tx => lockLeaveDependenciesTx(tx, base.tenantId, [subject])))
        .rejects.toThrow(LeaveDependencyUnavailable);
      await withTenant(ctx, tx => lockLeaveDependenciesTx(tx, base.tenantId, [other]));
    });
    await withTenant(ctx, tx => lockLeaveDependenciesTx(tx, base.tenantId, [subject]));
  });
  it('keeps configuration exclusive against an existing participant until rollback/commit', async () => {
    await held(tx => lockLeaveDependenciesTx(tx, base.tenantId, [randomUUID()]), async () => {
      await expect(withTenant(adminCtx(base), tx => lockLeaveDependencyConfigurationTx(tx, base.tenantId)))
        .rejects.toThrow(LeaveDependencyUnavailable);
    });
    await withTenant(adminCtx(base), tx => lockLeaveDependencyConfigurationTx(tx, base.tenantId));
  });
  it('keeps new participants out while a configuration writer owns the barrier', async () => {
    await held(tx => lockLeaveDependencyConfigurationTx(tx, base.tenantId), async () => {
      await expect(withTenant(adminCtx(base), tx => lockLeaveDependenciesTx(tx, base.tenantId, [randomUUID()])))
        .rejects.toThrow(LeaveDependencyUnavailable);
    });
  });
  it('treats accepted UUID case aliases as the SAME subject in both holder directions', async()=>{
    const subject='abcdefab-cdef-4abc-8def-abcdefabcdef',ctx=adminCtx(base);
    for(const upperHolder of [false,true]){
      const heldSubject=upperHolder?subject.toUpperCase():subject,competing=upperHolder?subject:subject.toUpperCase();
      await held(tx=>lockLeaveDependenciesTx(tx,base.tenantId,[heldSubject]),async()=>{
        await expect(withTenant(ctx,tx=>lockLeaveDependenciesTx(tx,base.tenantId.toUpperCase(),[competing]))).rejects.toThrow(LeaveDependencyUnavailable);
        await withTenant(ctx,tx=>lockLeaveDependenciesTx(tx,base.tenantId,[randomUUID()]));
      });
      await withTenant(ctx,tx=>lockLeaveDependenciesTx(tx,base.tenantId.toUpperCase(),[competing,heldSubject]));
    }
  });
  it('uses one physical configuration key for accepted uppercase tenant aliases in all entry phases',async()=>{
    const lower=base.tenantId.toLowerCase(),upper=base.tenantId.toUpperCase(),ctx=adminCtx(base);
    for(const holderTenant of [lower,upper])await held(tx=>lockLeaveDependencyConfigurationTx(tx,holderTenant),async()=>{
      for(const tenant of [lower,upper]){
        await expect(withTenant(ctx,tx=>lockLeaveDependencyReadConfigurationTx(tx,tenant))).rejects.toThrow(LeaveDependencyUnavailable);
        await expect(withTenant(ctx,tx=>lockLeaveDependencyConfigurationTx(tx,tenant))).rejects.toThrow(LeaveDependencyUnavailable);
        await expect(withTenant(ctx,tx=>lockLeaveDependenciesTx(tx,tenant,[randomUUID()]))).rejects.toThrow(LeaveDependencyUnavailable);
      }
    });
    await withTenant(ctx,tx=>lockLeaveDependencyReadConfigurationTx(tx,upper));
  });
  async function readonlySource<T>(read:(tx:Tx)=>Promise<T>){return withTenant(adminCtx(base),async tx=>{await tx.execute(sql`set transaction read only`);return read(tx);});}
  it('lets actual read-only source readers share exact subject keys while refusing ordinary exclusive writers and configuration writers',async()=>{
    const subject=randomUUID(),other=randomUUID();
    await held(async tx=>{await tx.execute(sql`set transaction read only`);await lockLeaveReadOnlySourceDependenciesTx(tx,base.tenantId,[subject]);},async()=>{
      await readonlySource(tx=>lockLeaveReadOnlySourceDependenciesTx(tx,base.tenantId,[subject]));
      await expect(withTenant(adminCtx(base),tx=>lockLeaveDependenciesTx(tx,base.tenantId,[subject]))).rejects.toThrow(LeaveDependencyUnavailable);
      await withTenant(adminCtx(base),tx=>lockLeaveDependenciesTx(tx,base.tenantId,[other]));
      await expect(withTenant(adminCtx(base),tx=>lockLeaveDependencyConfigurationTx(tx,base.tenantId))).rejects.toThrow(LeaveDependencyUnavailable);
    });
    await withTenant(adminCtx(base),tx=>lockLeaveDependenciesTx(tx,base.tenantId,[subject]));
  });
  it('keeps read-only source readers out of actual ordinary employment and configuration writer intervals, using the same canonical UUID aliases',async()=>{
    const subject='abcdefab-cdef-4abc-8def-abcdefabcdef';
    await held(tx=>lockLeaveDependenciesTx(tx,base.tenantId,[subject]),async()=>{
      await expect(readonlySource(tx=>lockLeaveReadOnlySourceDependenciesTx(tx,base.tenantId.toUpperCase(),[subject.toUpperCase()]))).rejects.toThrow(LeaveDependencyUnavailable);
      await readonlySource(tx=>lockLeaveReadOnlySourceDependenciesTx(tx,base.tenantId,[randomUUID()]));
    });
    await held(tx=>lockLeaveDependencyConfigurationTx(tx,base.tenantId),async()=>{
      await expect(readonlySource(tx=>lockLeaveReadOnlySourceConfigurationTx(tx,base.tenantId.toUpperCase()))).rejects.toThrow(LeaveDependencyUnavailable);
      await expect(readonlySource(tx=>lockLeaveReadOnlySourceDependenciesTx(tx,base.tenantId,[subject]))).rejects.toThrow(LeaveDependencyUnavailable);
    });
  });
  it('preserves disjoint actual transaction-mode contracts: source-read helpers refuse writable, ordinary writers still refuse read-only, and no helper changes mode',async()=>{
    const id=randomUUID();
    await expect(withTenant(adminCtx(base),tx=>lockLeaveReadOnlySourceConfigurationTx(tx,base.tenantId))).rejects.toThrow(LeaveDependencyUnavailable);
    await expect(withTenant(adminCtx(base),tx=>lockLeaveReadOnlySourceDependenciesTx(tx,base.tenantId,[id]))).rejects.toThrow(LeaveDependencyUnavailable);
    for(const acquire of [lockLeaveDependencyReadConfigurationTx,lockLeaveDependencyConfigurationTx])await expect(readonlySource(tx=>acquire(tx,base.tenantId))).rejects.toThrow(LeaveDependencyUnavailable);
    await expect(readonlySource(tx=>lockLeaveDependenciesTx(tx,base.tenantId,[id]))).rejects.toThrow(LeaveDependencyUnavailable);
    await readonlySource(async tx=>{await lockLeaveReadOnlySourceDependenciesTx(tx,base.tenantId,[id]);const [mode]=await tx.execute<{readonly:string}>(sql`select current_setting('transaction_read_only') as readonly`);expect(mode.readonly).toBe('on');});
  });
  it('rolls earlier partial source-read ownership back when a later ordered employment is busy',async()=>{
    const [first,last]=[randomUUID(),randomUUID()].sort();
    await held(tx=>lockLeaveDependenciesTx(tx,base.tenantId,[last]),async()=>{
      await expect(readonlySource(tx=>lockLeaveReadOnlySourceDependenciesTx(tx,base.tenantId,[last,first,last]))).rejects.toThrow(LeaveDependencyUnavailable);
      // A shared first-subject lock leaked from the failed source reader would refuse this writer.
      await withTenant(adminCtx(base),tx=>lockLeaveDependenciesTx(tx,base.tenantId,[first]));
    });
  });
  it('refuses malformed/foreign read-only source ownership without widening the actual carrier or snapshot',async()=>{
    for(const [tenant,ids] of [[randomUUID(),[randomUUID()]],[base.tenantId,[]],[base.tenantId,['invalid']]] as [string,string[]][]){await expect(readonlySource(tx=>lockLeaveReadOnlySourceDependenciesTx(tx,tenant,ids))).rejects.toThrow(LeaveDependencyUnavailable);}
    await expect(withTenant(adminCtx(base),tx=>lockLeaveReadOnlySourceDependenciesTx(tx,base.tenantId,[randomUUID()]),{readOnlySnapshot:true})).rejects.toThrow(LeaveDependencyUnavailable);
  });
  it('admits the demo/staging fixture ids, which PostgreSQL accepts but RFC 9562 does not (db:seed setLeaveTypeRules)', async () => {
    // db/seed.ts uses tenant 11111111-… and users 22222222-…: valid PostgreSQL uuid, no RFC version/variant.
    // A strict zod uuid() here refused the demo tenant, so pnpm db:seed failed at setLeaveTypeRules.
    const demo = '11111111-1111-1111-1111-111111111111', employment = '22222222-2222-2222-2222-222222222222';
    const ctx = { ...adminCtx(base), tenantId: demo, entitlements: harnessSnapshot(demo) };
    for (const tenant of [demo, demo.toUpperCase()]) {
      await withTenant(ctx, tx => lockLeaveDependencyConfigurationTx(tx, tenant));
      await withTenant(ctx, tx => lockLeaveDependencyReadConfigurationTx(tx, tenant));
      await withTenant(ctx, tx => lockLeaveDependenciesTx(tx, tenant, [employment, employment.toUpperCase()]));
    }
    await expect(withTenant(ctx, tx => lockLeaveDependencyConfigurationTx(tx, '11111111-1111-1111-1111-11111111111g')))
      .rejects.toThrow(LeaveDependencyUnavailable);
  });
  // 0daeb440: the waiting form, for a save a person is waiting for.
  const refusedAfter = async (work: (tx: Tx) => Promise<unknown>) => {
    const started = performance.now();
    await expect(withTenant(adminCtx(base), work)).rejects.toMatchObject({ name: 'LeaveDependencyUnavailable', reason: 'busy' });
    return performance.now() - started;
  };
  it('a save waits its turn behind a command and behind another save, and gets it when they are done', async () => {
    const ctx = adminCtx(base), save = () => withTenant(ctx, async tx => { await lockLeaveDependencyConfigurationWaitTx(tx, base.tenantId.toUpperCase()); return 'saved'; });
    await expect(save(), 'nobody in front of it').resolves.toBe('saved');
    expect(await saveTakingItsTurn(ctx, tx => lockLeaveDependenciesTx(tx, base.tenantId, [randomUUID()]), save)).toBe('saved');
    expect(await saveTakingItsTurn(ctx, tx => lockLeaveDependencyConfigurationTx(tx, base.tenantId), save)).toBe('saved');
  });
  it('with nobody in front of it a save sends exactly what the no-wait form sends: one statement for the lock', async () => {
    const sent = async (work: (tx: Tx) => Promise<void>) => (await observeStatements(() => withTenant(adminCtx(base), work))).statements.length;
    const nothing = await sent(async () => {});
    expect(await sent(tx => lockLeaveDependencyConfigurationTx(tx, base.tenantId)) - nothing).toBe(1);
    expect(await sent(tx => lockLeaveDependencyConfigurationWaitTx(tx, base.tenantId)) - nothing).toBe(1);
  });
  it('while it waits nothing new goes in front of it, so a long run of steps lets it in after the step it is on', async () => {
    const ctx = adminCtx(base), order: string[] = [], other = randomUUID();
    let step: Promise<unknown> | undefined;
    await saveTakingItsTurn(ctx, tx => lockLeaveDependenciesTx(tx, base.tenantId, [randomUUID()]),
      () => withTenant(ctx, async tx => { await lockLeaveDependencyConfigurationWaitTx(tx, base.tenantId); order.push('save'); }),
      async () => {
        // A worker that does not wait is refused as busy and tries again; one that waits stands behind the save.
        await expect(withTenant(ctx, tx => lockLeaveDependenciesTx(tx, base.tenantId, [other]))).rejects.toMatchObject({ reason: 'busy' });
        step = withTenant(ctx, async tx => { await lockLeaveDependenciesWaitTx(tx, base.tenantId, [other]); order.push('step'); });
        step.catch(() => {});
        await new Promise(resolve => setTimeout(resolve, 200));
        expect(order).toEqual([]);
      });
    await step;
    expect(order).toEqual(['save', 'step']);
    await withTenant(ctx, tx => lockLeaveDependenciesTx(tx, base.tenantId, [other]));
  });
  it('a save that holds the settings runs an ordinary command inside its own transaction, also while another save is queued behind it', async () => {
    const ctx = adminCtx(base), mine = randomUUID(), taken = randomUUID();
    const employee = (id: string) => sql`select pg_advisory_xact_lock(hashtextextended(${`leave-dependency-employment:${base.tenantId}:${id}`},0))`;
    let queued: Promise<unknown> | undefined;
    await held(async tx => { await tx.execute(employee(taken)); }, async () => {
      await withTenant(ctx, async tx => {
        await lockLeaveDependencyConfigurationWaitTx(tx, base.tenantId);
        queued = withTenant(ctx, next => lockLeaveDependencyConfigurationWaitTx(next, base.tenantId));
        queued.catch(() => {});
        for (let i = 0; i < 400 && (await savesWaiting(base.tenantId)) === 0; i++) await new Promise(resolve => setTimeout(resolve, 10));
        expect(await savesWaiting(base.tenantId), 'another save stands behind this one').toBe(1);
        await lockLeaveDependencyReadConfigurationTx(tx, base.tenantId);
        await lockLeaveDependenciesTx(tx, base.tenantId, [mine]);
        await lockLeaveDependenciesTx(tx, base.tenantId, [mine, randomUUID()]);
        await lockLeaveDependenciesWaitTx(tx, base.tenantId, [mine]);
        // Its own hold covers the settings only: an employee somebody else holds is refused as before.
        await expect(lockLeaveDependenciesTx(tx, base.tenantId, [taken])).rejects.toMatchObject({ reason: 'busy' });
        await expect(lockLeaveDependenciesTx(tx, base.tenantId, [mine, taken])).rejects.toMatchObject({ reason: 'busy' });
      });
      await queued;
    });
  });
  it('it waits about five seconds at most, half a second when it holds the exclusive Access lock, and never past a tighter limit of its caller', async () => {
    await held(tx => lockLeaveDependenciesTx(tx, base.tenantId, [randomUUID()]), async () => {
      const wait = (tx: Tx) => lockLeaveDependencyConfigurationWaitTx(tx, base.tenantId);
      const underAccess = await refusedAfter(async tx => { await lockAccessConfigurationWriteTx(tx, base.tenantId); await wait(tx); });
      expect([underAccess >= 450, underAccess < 1000], `${underAccess} ms`).toEqual([true, true]);
      const tighter = await refusedAfter(async tx => { await tx.execute(sql`set local lock_timeout='200ms'`); await wait(tx); });
      expect([tighter >= 180, tighter < 700], `${tighter} ms`).toEqual([true, true]);
      const plain = await refusedAfter(async tx => { await lockAccessConfigurationTx(tx, base.tenantId); await wait(tx); });
      expect([plain >= 4900, plain < 7000], `${plain} ms`).toEqual([true, true]);
      expect(await savesWaiting(base.tenantId), 'a refused save leaves nothing in the queue').toBe(0);
    });
  });
  it('the waiting form refuses a foreign or malformed tenant, a read-only transaction and a snapshot at once', async () => {
    const wait = (tenant: string) => (tx: Tx) => lockLeaveDependencyConfigurationWaitTx(tx, tenant);
    await expect(withTenant(adminCtx(base), wait('invalid'))).rejects.toMatchObject({ reason: 'changed' });
    for (const attempt of [() => withTenant(adminCtx(base), wait(randomUUID())), () => readonlySource(wait(base.tenantId)), () => withTenant(adminCtx(base), wait(base.tenantId), { readOnlySnapshot: true })])
      await expect(attempt()).rejects.toBeInstanceOf(LeaveDependencyUnavailable);
  });
  it('refuses a foreign tenant carrier and empty or malformed subject sets', async () => {
    for (const [tenant, subjects] of [[randomUUID(), [randomUUID()]], [base.tenantId, []],
      [base.tenantId, ['invalid']]] as [string, string[]][]) {
      await expect(withTenant(adminCtx(base), tx => lockLeaveDependenciesTx(tx, tenant, subjects)))
        .rejects.toThrow(LeaveDependencyUnavailable);
    }
  });
});
