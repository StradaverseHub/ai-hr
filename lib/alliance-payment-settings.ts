import {z} from 'zod';

/**
 * Board 6b7f4edf — Alliance Bank (BizSmart) file settings for one company bank account.
 *
 * Each category has its own output format, set separately; changing one never changes another. A format whose Alliance
 * layout is not built (`ALLIANCE_LAYOUTS`) cannot be chosen. Stage 1 built the salary and LHDN / PCB text files; stages 2
 * and 3 (rev 2 of the board item) build every category in Text and Excel: Salary (Payroll / Bulk Payment and Bulk Single
 * Payment), KWSP / EPF, SOCSO / PERKESO with SKBBK (November 2026 layout), SOCSO EIS / SIP, LHDN / PCB and Zakat.
 * Null still means "not produced" for that category.
 */
export const ALLIANCE_FILE_CATEGORIES = ['salary', 'kwsp', 'socso', 'eis', 'lhdn', 'zakat'] as const;
export type AllianceFileCategory = (typeof ALLIANCE_FILE_CATEGORIES)[number];
export const ALLIANCE_OUTPUTS = ['text', 'excel'] as const;
export type AllianceOutput = (typeof ALLIANCE_OUTPUTS)[number];
/** The outputs whose Alliance layout exists; never lists a layout that is not built. Every one is built since stage 3. */
export const ALLIANCE_LAYOUTS: Readonly<Record<AllianceFileCategory, readonly AllianceOutput[]>> = Object.freeze({
  salary: ['text', 'excel'], kwsp: ['text', 'excel'], socso: ['text', 'excel'], eis: ['text', 'excel'], lhdn: ['text', 'excel'], zakat: ['text', 'excel'],
});
export const allianceLayoutAvailable = (category: AllianceFileCategory, output: AllianceOutput) => ALLIANCE_LAYOUTS[category].includes(output);

/** BizSmart Payment Description: 20 characters, printable English, no field separator or line break. */
export const ALLIANCE_DESCRIPTION_MAX = 20;
const description = z.string().trim().max(ALLIANCE_DESCRIPTION_MAX).regex(/^[\x20-\x7e]*$/).refine(value => !/[|"]/.test(value));

const output = z.enum(ALLIANCE_OUTPUTS).nullable();
export const alliancePaymentSettingsSchema = z.object({
  version: z.literal(1),
  /** bp = Payroll / Bulk Payment (BP_), sbp = Bulk Single Payment (SBP_). */
  salaryFileType: z.enum(['bp', 'sbp']),
  /** Null = the default "SALARY <MON> <YEAR>" of the paid month. */
  description: description.nullable().transform(value => value || null),
  formats: z.object({salary: output, kwsp: output, socso: output, eis: output, lhdn: output, zakat: output}).strict(),
}).strict().superRefine((value, issue) => {
  for (const category of ALLIANCE_FILE_CATEGORIES) {
    const output = value.formats[category];
    if (output && !allianceLayoutAvailable(category, output)) issue.addIssue({code: 'custom', path: ['formats', category], message: 'layoutUnavailable'});
  }
});
export type AlliancePaymentSettings = z.infer<typeof alliancePaymentSettingsSchema>;

/** What the settings form shows before an account's settings are first saved: every built text layout chosen. */
export const DEFAULT_ALLIANCE_PAYMENT_SETTINGS: AlliancePaymentSettings = Object.freeze({
  version: 1, salaryFileType: 'bp', description: null,
  formats: Object.freeze(Object.fromEntries(ALLIANCE_FILE_CATEGORIES.map(category => [category, allianceLayoutAvailable(category, 'text') ? 'text' : null]))) as AlliancePaymentSettings['formats'],
}) as AlliancePaymentSettings;

/** A saved value read back from the database; anything that no longer parses is treated as not configured. */
export function savedAllianceSettings(value: unknown): AlliancePaymentSettings | null {
  const parsed = alliancePaymentSettingsSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
