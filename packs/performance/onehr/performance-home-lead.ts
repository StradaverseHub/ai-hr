/** The agent's line about the person's own step that is due now: the dashboard's and Ask OneHR's one rule. */
import type { PerformanceHomeView } from './performance-home-model';

export function ownStepNote(view: PerformanceHomeView, t: (key: string, values?: Record<string, string>) => string, day: (iso: string) => string): string | null {
  const own = view.next?.primary?.kind === 'own' ? view.next.primary.next : null;
  if (!own) return null;
  const noun = own.kind === 'kpiSetting' ? 'kpiSetting' : 'checkIn';
  return own.dueOn ? t(`closes.${noun}`, { date: day(own.dueOn) }) : t(`open.${noun}`);
}
