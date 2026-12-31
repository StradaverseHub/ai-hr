/**
 * Board fed8129b: the people the Generate Entitlement tests share, on top of test/helpers/until-month-world.ts (16 November 2026).
 * One of each kind, in two companies, and everything a run writes, row by row. All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { runBulkJobTick, type BulkJobHandler } from '../../core/bulk-job-worker';
import { createLeaveGenerationJob } from '../../core/leave-cohort-job';
import { leaveGenerationJobHandler } from '../../core/leave-cohort-worker';
import { runLeaveGeneration, type LeaveGenerationRequest } from '../../core/leave-generation';
import { hireEmployee } from '../../core/org';
import type { SessionContext } from '../../db/client';
import * as schema from '../../db/schema';
import { adminCtx, createAppUser, owner, seedEntitlement, type Base } from '../harness';
import { everyone, untilMonthWorld } from './until-month-world';

type Handler = typeof leaveGenerationJobHandler;

export function generationPeopleWorld(b: Base) {
  const w = untilMonthWorld(b);
  const finish = async (id: string, handler: Handler = leaveGenerationJobHandler) => {
    for (let i = 0; i < 3000; i += 1) {
      const [row] = await owner.client<{ state: string; notified: boolean }[]>`select state, notified_at is not null as notified from bulk_job where id = ${id}::uuid`;
      if (['completed', 'failed', 'cancelled'].includes(row.state) && row.notified) return row.state;
      if (!(await runBulkJobTick(owner.client, { handlers: [handler as BulkJobHandler<never>] as never }))) await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error('The job did not finish.');
  };
  const secondCompany = async () => {
    const [c] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Fictional Second Sdn Bhd' }).returning({ id: schema.company.id });
    const [d] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: c.id, name: 'Operations' }).returning({ id: schema.department.id });
    return {
      id: c.id,
      hire: async (name: string, hiredOn = '2023-01-02') => (await hireEmployee(w.ctx, {
        person: { fullName: name, primaryEmail: `gp_${randomUUID().slice(0, 8)}@t.local` },
        companyId: c.id, departmentId: d.id, employmentType: 'full_time', hiredOn, gradeId: null, grantLeaveTypes: [],
      })).employmentId,
    };
  };
  /** An information-only correction as core/movement.ts records it. It counts from `effectiveOn`. */
  const correct = (employmentId: string, effectiveOn = '2026-03-01', fields: string[] | null = ['gradeId']) =>
    owner.client`insert into domain_event (tenant_id, aggregate_type, aggregate_id, event_type, actor_type, subject_employment_id, payload)
      values (${b.tenantId}::uuid, 'employment', ${employmentId}::uuid, 'employment.information.corrected', 'system', ${employmentId}::uuid,
        ${JSON.stringify({ effectiveOn, ...(fields ? { fields } : {}) })}::text::jsonb)`;
  return {
    ...w,
    correct,
    finish,
    secondCompany,
    /** Everything the ledger holds, whole rows, by employee: what "their balance did not change" is compared with. */
    ledger: async () => {
      const rows = await owner.client<{ employment_id: string; line: string }[]>`select employment_id, to_jsonb(l)::text as line from leave_ledger l where tenant_id = ${b.tenantId}::uuid order by id`;
      const by = new Map<string, string[]>();
      for (const r of rows) by.set(r.employment_id, [...(by.get(r.employment_id) ?? []), r.line]);
      return by;
    },
    /**
     * Sick Leave has a table for the first company only. Badrul has his days already; Chitra is in the second company, which no table
     * covers; Dayang's record was corrected from 1 March; Aina and Emir have nothing yet.
     */
    mixed: async () => {
      const sick = await w.addType('FICT_SICK', 'Sick Leave');
      await seedEntitlement(w.ctx, { leaveTypeId: sick, annualDays: 14, validFrom: '2020-01-01', companyId: b.companyId });
      const second = await secondCompany();
      const badrul = await w.hire('Fictional Badrul');
      await runLeaveGeneration(w.ctx, everyone(undefined, { leaveTypeIds: [sick] }));
      const aina = await w.hire('Fictional Aina');
      const chitra = await second.hire('Fictional Chitra');
      const dayang = await w.hire('Fictional Dayang');
      const emir = await w.hire('Fictional Emir');
      await correct(dayang);
      return { sick, second, aina, badrul, chitra, dayang, emir, all: [aina, badrul, chitra, dayang, emir] };
    },
    hrOf: async (companyId: string): Promise<SessionContext> => {
      const userId = await createAppUser(b.tenantId, null, 'hr_admin');
      await owner.db.update(schema.roleAssignment).set({ companyId }).where(eq(schema.roleAssignment.appUserId, userId));
      return { ...adminCtx(b), userId, grants: [{ role: 'hr_admin', companyId }] };
    },
    /** The two ways a manual run is made. `during` happens in the background run after every batch is worked out, before it is released. */
    by: {
      'at once': async (request: LeaveGenerationRequest, ctx: SessionContext = w.ctx) => (await runLeaveGeneration(ctx, request)).runId!,
      'in the background': async (request: LeaveGenerationRequest, ctx: SessionContext = w.ctx, during?: () => Promise<unknown>) => {
        const { id } = await createLeaveGenerationJob(ctx, request);
        let due = during;
        const handler: Handler = !during ? leaveGenerationJobHandler : {
          ...leaveGenerationJobHandler,
          finalize: async (...args) => {
            const now = due;
            due = undefined;
            await now?.();
            return leaveGenerationJobHandler.finalize!(...args);
          },
        };
        const state = await finish(id, handler);
        if (state !== 'completed') throw new Error(`The run ended ${state}.`);
        return id;
      },
    },
  };
}
export type GenerationPeopleWorld = ReturnType<typeof generationPeopleWorld>;
