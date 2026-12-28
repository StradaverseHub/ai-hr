/**
 * The Core screens' refusals in the reader's language. The services answer in fixed English, so the screens and the
 * download routes look the sentence up here and show `performanceCore.refusals.<key>`.
 * test/onehr-core-languages.test.ts fails when a service gains a sentence this list does not have.
 */
export const REFUSAL_KEYS: Readonly<Record<string, string>> = {
  'There is no employment record to show.': 'noEmployment',
  'You cannot open My KPIs.': 'myKpis',
  'You cannot download My KPIs.': 'myKpisDownload',
  'My team is for line managers.': 'team',
  'Team KPIs are for line managers.': 'teamDownload',
  'The Leader view is for HODs, BU CEOs, calibrators, BG CEOs and Group Chiefs.': 'leader',
  'The KPI list is for Group People admins.': 'list',
  'The KPI list download is for Group People admins.': 'listDownload',
  'Sign in to download.': 'downloadSignIn',
  'The download is unavailable.': 'downloadFailed',
  'That KPI record is not found.': 'notFound',
  'That person is not in your list.': 'notInReach',
  'This KPI belongs to the unit: only its weight can be changed here.': 'buLine',
  'Sign in again to correct a record.': 'noActor',
  'This field cannot be left empty.': 'required',
  'Enter a number.': 'number',
  'The order is a whole number from 1 to 999, not used by another line.': 'position',
  'A weight has at most 2 decimals.': 'weightDecimals',
  'A target has at most 4 decimals.': 'targetDecimals',
  'That target is too large.': 'targetSize',
  'Only the super admin corrects a KPI record.': 'superAdminOnly',
  'That field cannot be corrected here.': 'fieldNotHere',
  'A reason is required for a method or unit change.': 'reasonRequired',
  'Keep the reason to 300 words.': 'reasonLength',
  'The reason cannot be saved as written.': 'reasonText',
  'The new value cannot be saved as written.': 'valueText',
  'Method is More is better or Less is better: pick one.': 'method',
  'Pick a unit from the list.': 'unit',
  'A weight is a number from 0 to 100.': 'weightRange',
  'Nothing changes.': 'noChange',
};

/** `t` reads the `performanceCore` messages. A sentence that is not listed is shown as the service wrote it. */
export function refusalWords(t: (key: string) => string, message: string): string {
  return Object.hasOwn(REFUSAL_KEYS, message) ? t(`refusals.${REFUSAL_KEYS[message]}`) : message;
}
