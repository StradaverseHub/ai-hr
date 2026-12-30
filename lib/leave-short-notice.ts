import type { LeaveReasonRule } from './leave-reason-choice';

/**
 * 559b2b0e — what an application of one leave type is submitted as when the minimum advance notice is not met and HR's setting
 * "When the minimum advance notice is not met, submit as Emergency Leave" is on for it. What the application form needs to
 * draw that leave type's own balance, reason and buttons; whether an application IS converted is the server's answer
 * (core/leave.ts submittedLeaveTypeTx), which the form shows and the submission decides again.
 */
export type ShortNoticeSubmission = {
  id: string;
  /** In the reader's language. */
  label: string;
  /** It has no balance of its own: the submission divides it into Sick, Annual and Unpaid Leave. */
  splits: boolean;
  /** The leave type its days come from, or null when it has its own balance. */
  takesFrom: { id: string; label: string } | null;
  reasonRule: LeaveReasonRule;
};

/** On a leave type for which the setting is on. `to` null: there is no active Emergency Leave, so an application with too little
 *  notice cannot be submitted. The property is absent where the setting is off. */
export type ShortNoticeSetting = { to: ShortNoticeSubmission | null };
