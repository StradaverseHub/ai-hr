// The keys of the Grade H appraisal form's words, and the shape of its achievement scales. The words, the scale edges and
// which company uses which scale live in the database (onehr_form_text), loaded from a private file by
// scripts/onehr-form-text.ts: this repository never holds them. Pure: no database.
import { z } from 'zod';
import { GRADEH_ATTRIBUTES, GRADEH_BU_RATED_SCALES, GRADEH_SCALE_KINDS, GRADEH_STATEMENTS } from './gradeh-model';

export const GRADEH_FORM = 'gradeh-appraisal';
export const GRADEH_FORM_VERSION = 1;
/** The scales sit in the same table, one row a company, with no language. */
export const GRADEH_SCALE = 'gradeh-scale';
export const NO_LANGUAGE = '-';
export const FORM_TEXT_MISSING = 'The form text isn\'t loaded yet, so this can\'t be submitted.';

export type FormText = Readonly<Record<string, string>>;

const LEVELS = [1, 2, 3, 4, 5];
/** Examples under a statement: two, except where named here. */
const EXAMPLES: Readonly<Record<string, number>> = { '1.2': 3 };
export const exampleKeys = (lp: number, stmt: number): string[] =>
  Array.from({ length: EXAMPLES[`${lp}.${stmt}`] ?? 2 }, (_, i) => `topic.${lp}.statement.${stmt}.example.${i + 1}`);

/** Every key the form needs. Text missing any of them counts as not loaded. */
export const GRADEH_FORM_KEYS: readonly string[] = [
  ...LEVELS.map((n) => `level.${n}`),
  ...GRADEH_ATTRIBUTES.flatMap((k) => [`attribute.${k}.title`, `attribute.${k}.question`, ...LEVELS.map((n) => `attribute.${k}.level.${n}`)]),
  ...[...new Set(GRADEH_STATEMENTS.map(([lp]) => lp))].flatMap((lp) => [`topic.${lp}.title`, `topic.${lp}.note`]),
  ...GRADEH_STATEMENTS.flatMap(([lp, stmt]) => [`topic.${lp}.statement.${stmt}.text`, ...exampleKeys(lp, stmt)]),
  'comment.achievements', 'comment.achievements.placeholder', 'comment.strengths', 'comment.development',
  'promotion.yes', 'conversation',
];

export const isWholeForm = (text: FormText): boolean => GRADEH_FORM_KEYS.every((k) => Boolean(text[k]?.trim()));

/** Four edges, rising: they part the five ratings. */
export const scaleSchema = z.object({
  kind: z.enum(GRADEH_SCALE_KINDS),
  edges: z.array(z.number().positive().max(1000)).length(4).refine((e) => e.every((n, i) => i === 0 || n > (e[i - 1] as number))),
}).strict();
const companySchema = z.string().trim().min(1).max(200).refine((c) => !GRADEH_BU_RATED_SCALES.includes(c));

const fileSchema = z.object({
  form: z.literal(GRADEH_FORM), version: z.literal(GRADEH_FORM_VERSION), language: z.string().regex(/^[a-z]{2}$/),
  text: z.record(z.string(), z.string().trim().min(1).max(2000)),
  scales: z.record(companySchema, scaleSchema).refine((v) => Object.keys(v).length > 0),
}).strict();
export type FormTextFile = z.infer<typeof fileSchema>;

/** A file is taken whole or refused. A refusal names keys and places, never words. */
export function readFormTextFile(raw: unknown): FormTextFile {
  const parsed = fileSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`The file does not fit the form: check ${[...new Set(parsed.error.issues.map((i) => (i.path[0] === 'scales' ? 'scales' : i.path.join('.')) || 'its top level'))].join(', ')}.`);
  }
  const known = new Set(GRADEH_FORM_KEYS), has = new Set(Object.keys(parsed.data.text));
  const unknown = [...has].filter((k) => !known.has(k)), missing = GRADEH_FORM_KEYS.filter((k) => !has.has(k));
  if (unknown.length || missing.length) {
    throw new Error([
      unknown.length ? `Unknown keys (${unknown.length}): ${unknown.join(', ')}.` : '',
      missing.length ? `Missing keys (${missing.length}): ${missing.join(', ')}.` : '',
    ].filter(Boolean).join(' '));
  }
  return parsed.data;
}
