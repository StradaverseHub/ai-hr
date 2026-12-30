// The one reader and the one writer of the appraisal form's words and its achievement scales. Row security decides who may read or write them.
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '../../../db/client';
import { actorOf, appendEvent } from '../../../db/events';
import { onehrFormText as T } from '../../../db/onehr-gradeh-schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import {
  GRADEH_FORM, GRADEH_FORM_VERSION, GRADEH_HELP, GRADEH_SCALE, isWholeForm, NO_LANGUAGE, readFormTextFile, readHelpTextFile, scaleSchema, type FormText,
} from './form-text-model';
import type { GradehScale, GradehScales } from './gradeh-model';

/** The form's words in the reader's language, else English. Null when neither is loaded whole. */
export async function gradehFormText(tx: Tx, locale = 'en'): Promise<FormText | null> {
  const languages = [...new Set([locale.slice(0, 2).toLowerCase(), 'en'])];
  const rows = await tx.select({ language: T.language, key: T.key, value: T.value }).from(T)
    .where(and(eq(T.form, GRADEH_FORM), eq(T.version, GRADEH_FORM_VERSION), inArray(T.language, languages)));
  for (const language of languages) {
    const text = Object.fromEntries(rows.filter((r) => r.language === language).map((r) => [r.key, r.value]));
    if (isWholeForm(text)) return text;
  }
  return null;
}

/** The staff page's fixed questions in the reader's language, else English; empty when none are loaded. */
export async function gradehHelpText(tx: Tx, locale = 'en'): Promise<FormText> {
  const languages = [...new Set([locale.slice(0, 2).toLowerCase(), 'en'])];
  const rows = await tx.select({ language: T.language, key: T.key, value: T.value }).from(T)
    .where(and(eq(T.form, GRADEH_HELP), eq(T.version, GRADEH_FORM_VERSION), inArray(T.language, languages)));
  const language = languages.find((x) => rows.some((r) => r.language === x));
  return Object.fromEntries(rows.filter((r) => r.language === language).map((r) => [r.key, r.value]));
}

/** The loaded scales by company. A company with none is left out, and its rating is refused. */
export async function gradehScales(tx: Tx): Promise<GradehScales> {
  const rows = await tx.select({ key: T.key, value: T.value }).from(T)
    .where(and(eq(T.form, GRADEH_SCALE), eq(T.version, GRADEH_FORM_VERSION), eq(T.language, NO_LANGUAGE)));
  return Object.fromEntries(rows.map((r): [string, GradehScale] => [r.key, scaleSchema.parse(JSON.parse(r.value))]));
}

/** Loads one file whole. Loading the same file again changes nothing. */
export async function loadFormText(ctx: SessionContext, raw: unknown) {
  const help = readHelpTextFile(raw), whole = help ? null : readFormTextFile(raw);
  const file = (help ?? whole)!;
  const userId = ctx.userId;
  if (!userId) throw new Error('Sign in to load the form text.');
  return withPerformanceTenant(ctx, async (tx) => {
    const [who] = await tx.select({ ok: sql<boolean>`app.onehr_ye_super()` }).from(sql`(SELECT 1) one`);
    if (!who?.ok) throw new Error('Only the super admin loads the form text.');
    const counts = { added: 0, changed: 0, unchanged: 0 };
    const put = async (form: string, language: string, values: Readonly<Record<string, string>>) => {
      const place = and(eq(T.form, form), eq(T.version, file.version), eq(T.language, language));
      const before = new Map((await tx.select({ key: T.key, value: T.value }).from(T).where(place)).map((r) => [r.key, r.value]));
      const dropped = [...before.keys()].filter((key) => !Object.hasOwn(values, key)).length;
      if (dropped) throw new Error(`The file leaves out ${dropped} already loaded, so nothing was changed.`);
      for (const [key, value] of Object.entries(values)) {
        if (before.get(key) === value) { counts.unchanged++; continue; }
        if (before.has(key)) counts.changed++; else counts.added++;
        const set = { value, updatedAt: new Date() as never, updatedBy: userId };
        await tx.insert(T).values({ tenantId: ctx.tenantId, form, version: file.version, language, key, ...set })
          .onConflictDoUpdate({ target: [T.tenantId, T.form, T.version, T.language, T.key], set });
      }
    };
    await put(file.form, file.language, file.text);
    if (whole) await put(GRADEH_SCALE, NO_LANGUAGE, Object.fromEntries(Object.entries(whole.scales)
      .map(([company, { kind, edges }]) => [company, JSON.stringify({ kind, edges })])));
    if (counts.added || counts.changed) {
      await appendEvent(tx, {
        tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: ctx.tenantId, eventType: 'onehr.form_text_loaded',
        actor: actorOf(ctx), payload: { form: file.form, version: file.version, language: file.language, ...counts },
      });
    }
    return counts;
  });
}
