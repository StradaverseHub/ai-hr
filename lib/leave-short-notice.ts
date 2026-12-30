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
export type ShortNoticeSetting = {
  /** The minimum advance notice the setting goes by, and the days it is counted in. */
  days: number;
  workingDays: boolean;
  to: ShortNoticeSubmission | null;
};

/** The server's answer in a preview: the rule that converts this application, as `overrides` lists it. */
type Override = { action: string; toTypeName?: string | null };
export const noticeConversionIn = <T extends Override>(overrides: readonly T[] | null | undefined): T | null =>
  overrides?.find((rule) => rule.action === 'convert_to_emergency') ?? null;

/** The leave type a converted application is submitted as, or null: the server found no active one. The server's answer decides;
 *  the setting the form was opened with only says more about that type, and is older where the two disagree. */
export function submissionOf(
  setting: ShortNoticeSetting | null | undefined,
  conversion: Override | null,
  splits: boolean,
): ShortNoticeSubmission | null {
  if (!conversion || conversion.toTypeName == null) return null;
  return setting?.to ?? { id: '', label: conversion.toTypeName, splits, takesFrom: null, reasonRule: { setting: 'optional', reasonIds: [] } };
}

/** The leave type whose balance pays for it: its own, which answers with the balance it takes its days from, or for one that is
 *  divided the leave type that is used first. '' when the form does not know it. */
export const balanceTypeIdOf = (to: ShortNoticeSubmission): string => to.splits ? (to.takesFrom?.id ?? '') : to.id;
