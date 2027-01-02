/**
 * The shape of one email's pick: who gets it and who is left out, each with one reason. The sender, the calendar's count,
 * the day and the re-check read the same answer. The function that returns it checks the reader is the tenant-wide super
 * admin. Ids only.
 */
export const LEFT_OUT_REASONS = [
  'opted_out', 'sign_in_blocked', 'left', 'admin_account', 'executive_chairman', 'role_off', 'nothing_to_do', 'part_closed',
  'results_released', 'already_sent', 'day_skipped', 'email_off', 'other_email_today', 'no_email', 'not_send_day',
] as const;
export type LeftOutReason = (typeof LEFT_OUT_REASONS)[number];
export type LeftOut = { userId: string; reason: LeftOutReason };
/** What stops the whole day's email. */
export type Held = Extract<LeftOutReason, 'email_off' | 'day_skipped'>;
/** `recipients` is who it is for; `held` says none of them gets it that day. */
export type EmailPick<R extends { userId: string }> = { recipients: R[]; held: Held | null; leftOut: LeftOut[] };

/** Who is sent it and who is not, a held day taken into account. */
export function outcome<R extends { userId: string }>({ recipients, held, leftOut }: EmailPick<R>): { to: R[]; leftOut: LeftOut[] } {
  return held ? { to: [], leftOut: [...leftOut, ...recipients.map((r) => ({ userId: r.userId, reason: held }))] } : { to: recipients, leftOut };
}
