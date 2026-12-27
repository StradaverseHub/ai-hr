import 'server-only';
import { getTranslations } from 'next-intl/server';
import { formatDmy } from './date-display';
import { OvertimeClaimNotAllowedError, OvertimeClaimUnavailableError } from './overtime-claim';

/** The sentence of an OT Claimable Condition refusal (b0cdd1da) in the reader's language; null for any other error. The same words
 *  for an employee, and for whoever files for one: never the template, its salary range or the reason. */
export async function overtimeClaimRefusalMessage(error: unknown, forSomeoneElse: boolean): Promise<string | null> {
  if (!(error instanceof OvertimeClaimNotAllowedError) && !(error instanceof OvertimeClaimUnavailableError)) return null;
  const t = await getTranslations('overtimeClaim.apply');
  if (error instanceof OvertimeClaimUnavailableError) return t('unavailable');
  if (error.kind === 'none') return t(forSomeoneElse ? 'noneBehalf' : 'none');
  return t(forSomeoneElse ? 'leaveOnlyBehalf' : 'leaveOnly', { date: formatDmy(error.date) });
}
