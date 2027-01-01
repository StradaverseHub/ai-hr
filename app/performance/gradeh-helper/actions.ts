'use server';
/** The Grade H helper. It only reads; a refusal comes back as words. */
import type { z } from 'zod';
import type { SessionContext } from '@/db/client';
import { requireModule } from '@/lib/authz';
import { publicErrorMessage } from '@/lib/public-error';
import { scopedSession } from '@/lib/scope';
import type { HelperReply } from '@/packs/performance/onehr/gradeh-agent-model';
import { askGradehBuHelper, askGradehHodHelper, gradehHelperBuSchema, gradehHelperHodSchema } from '@/packs/performance/onehr/gradeh-agent-service';

async function run<T extends z.ZodType>(schema: T, input: unknown, ask: (ctx: SessionContext, data: z.infer<T>) => Promise<HelperReply>): Promise<HelperReply> {
  await requireModule('performance');
  const { s } = await scopedSession();
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { say: parsed.error.issues[0]?.message ?? 'Type a question first.' };
  try {
    return await ask(s, parsed.data);
  } catch (error) {
    return { say: publicErrorMessage(error) };
  }
}

export async function askGradehHodHelperAction(input: unknown) { return run(gradehHelperHodSchema, input, askGradehHodHelper); }
export async function askGradehBuHelperAction(input: unknown) { return run(gradehHelperBuSchema, input, askGradehBuHelper); }
