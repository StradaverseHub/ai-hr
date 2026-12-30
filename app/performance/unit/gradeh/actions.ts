'use server';
/** The BU CEO's Grade H review. A refusal comes back as words, so the page keeps what was typed. */
import { revalidatePath } from 'next/cache';
import type { z } from 'zod';
import type { SessionContext } from '@/db/client';
import { requireModule } from '@/lib/authz';
import { publicErrorMessage } from '@/lib/public-error';
import { scopedSession } from '@/lib/scope';
import { gradehBuMoveSchema, gradehBuSignSchema, moveGradehBu, signGradehBu } from '@/packs/performance/onehr/gradeh-buceo-service';

async function run<T extends z.ZodType>(schema: T, input: unknown, write: (ctx: SessionContext, data: z.infer<T>) => Promise<void>): Promise<{ error?: string }> {
  await requireModule('performance');
  const { s } = await scopedSession();
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Not saved.' };
  try {
    await write(s, parsed.data);
    revalidatePath('/performance/unit/gradeh');
    return {};
  } catch (error) {
    return { error: publicErrorMessage(error) };
  }
}

export async function moveGradehBuAction(input: unknown) { return run(gradehBuMoveSchema, input, moveGradehBu); }
export async function signGradehBuAction(input: unknown) { return run(gradehBuSignSchema, input, signGradehBu); }
