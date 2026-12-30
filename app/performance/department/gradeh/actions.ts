'use server';
/** The head of department's Grade H review. A refusal comes back as words, so the page keeps what was typed. */
import { revalidatePath } from 'next/cache';
import type { z } from 'zod';
import type { SessionContext } from '@/db/client';
import { requireModule } from '@/lib/authz';
import { publicErrorMessage } from '@/lib/public-error';
import { scopedSession } from '@/lib/scope';
import {
  agreeGradehHod, gradehHodAgreeSchema, gradehHodMoveSchema, gradehHodSignSchema, moveGradehHod, signGradehHod,
} from '@/packs/performance/onehr/gradeh-hod-service';

async function run<T extends z.ZodType>(schema: T, input: unknown, write: (ctx: SessionContext, data: z.infer<T>) => Promise<void>): Promise<{ error?: string }> {
  await requireModule('performance');
  const { s } = await scopedSession();
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Not saved.' };
  try {
    await write(s, parsed.data);
    revalidatePath('/performance/department/gradeh');
    return {};
  } catch (error) {
    return { error: publicErrorMessage(error) };
  }
}

export async function moveGradehHodAction(input: unknown) { return run(gradehHodMoveSchema, input, moveGradehHod); }
export async function agreeGradehHodAction(input: unknown) { return run(gradehHodAgreeSchema, input, agreeGradehHod); }
export async function signGradehHodAction(input: unknown) { return run(gradehHodSignSchema, input, signGradehHod); }
