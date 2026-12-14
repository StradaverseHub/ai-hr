/**
 * AI-native S6b — the frozen word-list rule that decides a SEEDED type's "keep this name from the AI" mark.
 *
 * Migration 9500 marked every existing leave type, claim type, claim item and pay item sensitive exactly when a name the
 * application shows for it matched the AI disclosure step's word list as it stood on 14 December 2026. A type an
 * administrator or an import creates afterwards starts sensitive (the column default). The product's own writers of
 * standard types — the country pack's leave catalogue, the default pay catalogue, Back Pay and Replacement Leave — set
 * the mark from this same rule instead, so a new tenant's catalogue is marked exactly as an existing tenant's was
 * (coordinator ruling, 14 December 2026).
 *
 * This is a COPY, frozen on purpose: the harness's live list is gone (part B, spec v33: each type's mark decides what
 * reaches the model, in the harness disclosure step), and a seeded catalogue must not change with the harness. test/ai-sensitive-type-mark-parity.test.ts proves it equals the migration's SQL
 * pattern and the frozen test copy on the same fixtures. No imports: every writer can use it.
 */
export const FROZEN_SENSITIVE_LABEL =
  /\b(?:medical|sick|ill(?:ness)?|hospital(?:i[sz]ation)?|outpatient|inpatient|clinic|dental|optical|health|surgery|quarantine|covid|cancer|chemo\w*|mental|counsell?ing|rehab\w*|disab\w*|maternity|paternity|pregnan\w*|prenatal|antenatal|miscarriage|fertility|ivf|hajj?|haji|umrah|pilgrim\w*|zakat|fitrah|religio\w*|baptism|union|court|garnish\w*|sakit|perubatan|rawatan|bersalin|kesihatan|kesatuan|mahkamah)\b/i;

/** True when any of the names matches the frozen list. Missing and empty names never match. */
export function namesAreAiSensitive(names: Iterable<string | null | undefined>): boolean {
  for (const name of names) if (typeof name === 'string' && FROZEN_SENSITIVE_LABEL.test(name)) return true;
  return false;
}

/**
 * The names a leave type shows, read the way migration 9500 reads them: its name, and each localized name
 * (`i18n.<locale>.name`) when the value is an object holding a string name.
 */
export function leaveTypeShownNames(name: string, i18n: unknown): string[] {
  const names = [name];
  if (i18n && typeof i18n === 'object' && !Array.isArray(i18n)) {
    for (const value of Object.values(i18n as Record<string, unknown>)) {
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        const localized = (value as Record<string, unknown>).name;
        if (typeof localized === 'string') names.push(localized);
      }
    }
  }
  return names;
}

/** A seeded leave type's mark: its name or any localized name matches. */
export const seededLeaveTypeAiSensitive = (name: string, i18n: unknown): boolean =>
  namesAreAiSensitive(leaveTypeShownNames(name, i18n));

/** A seeded pay item's mark: its name or its payslip label matches. */
export const seededPayItemAiSensitive = (name: string, label?: string | null): boolean => namesAreAiSensitive([name, label]);
