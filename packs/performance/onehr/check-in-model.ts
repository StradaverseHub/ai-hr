/** OneHR's mid-cycle KPI check-in (Python `review_checkin`): which lines are asked, and in what words. */
import type { Access } from './access';
import type { checkInAnswers, KPI } from './model';

export const checkInWords = {
  title: 'Your review',
  stage: 'KPI Check-in',
  question: (kpi: string) => `Where is ${kpi} heading?`,
  weight: (bp: number) => `Weight ${bp / 100}%`,
  notePlaceholder: 'Anything worth saying? (optional)',
  noteLabel: (kpi: string) => `Note for ${kpi}`,
  done: 'That is every line checked in on.',
  none: 'You have no KPI lines to check in on yet.',
} as const;

export const checkInAnswerWords: Record<(typeof checkInAnswers)[number], string> = {
  on_track: 'On track',
  at_risk: 'At risk',
  off_track: 'Off track',
  nothing_yet: 'Nothing yet',
};

type Line = Pick<KPI, 'id' | 'hrOwned' | 'checkIn'>;

/** May this person check in at all: the user role has KPIs, and no BG CEO or Group Chief seat (no KPI of their own). */
export function mayCheckInAs(access: Pick<Access, 'module' | 'link'>): boolean {
  return access.module('pm') && !access.link.roles.some((r) => r === 'bg_ceo' || r === 'group_chief');
}

/** Every line of a person's own, agreed or not. BU lines are HR's, never asked. */
export function askedLines<T extends Line>(kpis: T[]): T[] {
  return kpis.filter((k) => !k.hrOwned);
}

/** `later`: nothing to ask. `open`: a line is unanswered. "Nothing yet" is an answer. */
export function checkInState(kpis: Line[]): 'later' | 'open' | 'done' {
  const lines = askedLines(kpis);
  return !lines.length ? 'later' : lines.every((k) => k.checkIn) ? 'done' : 'open';
}

/** The one line on screen: the picked one when it is asked, else the first unanswered. */
export function currentLine<T extends Line>(kpis: T[], picked?: string): T | null {
  const lines = askedLines(kpis);
  return lines.find((k) => k.id === picked) ?? lines.find((k) => !k.checkIn) ?? null;
}
