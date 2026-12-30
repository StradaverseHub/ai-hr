// OneHR's greeting, in its own fixed words (no model): the first-time welcome (_journey_intro_steps), the one line
// that opens a named part (_journey_short_opening, _journey_switch_line) and the team line (_journey_team_switch_line).
import type { AgentLine } from './competency-journey-model';

export type WelcomePart = 'KPI check-in' | '360 feedback' | 'Competency';
export const QUESTION_CHIP = 'I have a question';
const KPI_CHIP = 'KPI check-in';
export const BU_CHIP = 'KPIs and a note (optional)';

export type Welcome = {
  firstName: string; periodName: string; yearEnd: boolean; manages: boolean;
  /** Every KPI is a business unit result that Group People fills in. */
  buOnly: boolean; managerName?: string;
  /** The person's own parts that exist here: a part not listed is never offered. */
  has: { pm: boolean; tm: boolean; idp: boolean };
  /** Live parts still to do, in offer order. */
  todo: readonly WelcomePart[];
};

const hi = (firstName: string) => firstName || 'there';
const listed = (words: string[]) => words.length < 3 ? words.join(' and ') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;

export function welcomeLines(w: Welcome): AgentLine[] {
  const period = w.periodName.replace(/\s*\([^)]*\)/g, '').trim();
  const modules = [w.has.pm && 'Performance Management (PM)', w.has.tm && 'Talent Management (TM)', w.has.idp && 'Individual Development Plan (IDP)'].filter(Boolean) as string[];
  const say = (text: string, chips: string[] = []): AgentLine => ({ say: text, chips });
  const lines = [
    say(`Hi ${hi(w.firstName)}, I'm OneHR Agent, your AI assistant for your ${period} review. I'll go through it with you part by part, from your performance results to ${w.has.idp ? 'your development plan' : 'your talent review'}, and you can ask me anything along the way.`),
    say(`First, a quick look around. The tabs at the top are the modules: ${listed(modules)}. Your To do list (the panel on the left, or the To do button on a phone) shows what's still to do; tap an item to go to it. Fill in the card here and tap Save, then Save & submit when it's all in. Nothing is submitted until you confirm.${w.manages ? " If you manage a team, the switch above the left panel takes you to your team's reviews." : ''}`),
    say(`Here's how I can help. Ask me what any KPI, rating scale or competency means. I'll help you write your remarks in your own words.`),
  ];
  const tmParts = w.todo.filter((p) => p !== KPI_CHIP);
  const order = w.has.pm && w.has.idp
    ? 'Your KPI check-in and the TM parts (360 feedback and competency) come first. Your Career Plan opens once your KPI check-in and competency are done.'
    : w.has.pm && w.has.tm ? 'This round is your KPI check-in and the TM parts, 360 feedback and competency.' : '';
  if (w.buOnly) {
    const note = `Your KPIs are business unit results that Group People fills in, so there's nothing for you to key or submit there; you can leave a note for ${w.managerName || 'your line manager'} on your KPI card if you'd like.`;
    const rest = !w.has.tm ? '' : w.has.idp ? ' The TM parts, 360 feedback and competency, come first. Your Career Plan opens once your competency is done.' : ' The rest of this round is the TM parts, 360 feedback and competency.';
    return [...lines, offer(`${note}${rest}`, tmParts.length ? [BU_CHIP, ...tmParts] : [BU_CHIP], w.todo)];
  }
  const chips = w.todo.map((p) => (p === KPI_CHIP && w.todo.length > 1 ? `${p} (recommended)` : p));
  return [...lines, chips.length ? offer(order, chips, w.todo) : say(order || 'Ask me anything as you go.', [QUESTION_CHIP])];
}

function offer(intro: string, chips: string[], todo: readonly WelcomePart[]): AgentLine {
  const lead = intro ? `${intro} ` : '';
  if (chips.length === 1 && chips[0] === BU_CHIP) return { say: intro, chips: [BU_CHIP, QUESTION_CHIP] };
  if (chips.length === 1) return { say: `${lead}Would you like to start with your ${todo[0]}?`, chips: ["Yes, let's begin", QUESTION_CHIP] };
  const suggest = chips[0]!.endsWith('(recommended)') ? " I'd suggest your KPI check-in first." : '';
  return { say: `${lead}Where would you like to start?${suggest}`, chips };
}

/** Why a part can't be worked on: its window has not opened, or has closed. */
export type Shut = { state: 'not_open'; opens?: string } | { state: 'closed'; note?: string } | null;
const AS_YOU_GO = ' Ask me anything as you go.';
const opened = (firstName: string, say: string): AgentLine => ({ say: `Hi ${hi(firstName)}. ${say}`, chips: [] });

export function kpiOpening(firstName: string, f: { total: number; answered: number; remark: boolean; submitted: boolean; next?: string; buOnly: boolean; managerName?: string; shut: Shut }): AgentLine {
  const line = (say: string) => opened(firstName, say);
  if (f.shut?.state === 'closed') return line(`${f.shut.note ?? 'The KPI check-in has closed.'} You can still look through it.`);
  if (f.shut) return line(f.shut.opens ? `Your KPI check-in opens on ${f.shut.opens}. You can look through your KPIs now, and ask me how it works.` : "Your KPI check-in isn't open yet. You can look through it now.");
  if (f.submitted) return line("Your KPI check-in is submitted, so it's read-only now. Here's what you sent.");
  if (f.buOnly) return line(`Here are your KPIs. They're business unit results that Group People fills in, so there's nothing to key or submit; you can leave a note for ${f.managerName || 'your line manager'} under them if you'd like.`);
  if (!f.total) return line("Here's your KPI check-in.");
  if (!f.answered) return line(`Here's your KPI check-in: ${f.total} KPI${f.total === 1 ? '' : 's'}. Enter each result in the table, and ask me about any KPI as you go.`);
  if (f.answered < f.total) return line(`Back to your KPI check-in: ${f.answered} of ${f.total} results in.${f.next ? ` Next up: ${f.next}.` : ''}${AS_YOU_GO}`);
  return line(`All ${f.total} results are in${f.remark ? ", and your overall remark is written. Save & submit when you're ready." : ". Add your overall remark, then Save & submit when you're ready."}${AS_YOU_GO}`);
}

export function feedbackOpening(firstName: string, f: { total: number; done: number; next?: string; shut: Shut }): AgentLine {
  const line = (say: string) => opened(firstName, say);
  if (f.shut) return line(f.shut.state === 'closed' ? '360 feedback has closed. You can still look through it.' : "360 feedback isn't open yet. You can look through it now.");
  if (!f.total) return line('You have no colleagues to give feedback on right now.');
  if (f.done >= f.total) return line('All your 360 feedback is in. Thank you.');
  const next = f.next ? (f.done ? ` Next up: ${f.next}.` : ` First up: ${f.next}.`) : '';
  return line(f.done
    ? `Back to your 360 Feedback: ${f.done} of ${f.total} colleagues done.${next}${AS_YOU_GO}`
    : `Here's your 360 Feedback: ${f.total} colleague${f.total === 1 ? '' : 's'} to give feedback on.${next}${AS_YOU_GO}`);
}

export function careerOpening(firstName: string, f: { locked: boolean; shared: boolean; shut: Shut }): AgentLine {
  const line = (say: string) => opened(firstName, say);
  if (f.locked) return line('Your Career Plan opens once your KPI check-in and Competency Assessment are submitted.');
  if (f.shut) return line(f.shut.state === 'closed' ? 'The Career Plan has closed. You can still look through it.' : "The Career Plan isn't open yet. You can look through it now.");
  if (f.shared) return line("Your Career Plan is shared with your line manager, so it's read-only now.");
  return line(`Here's your Career Plan.${AS_YOU_GO}`);
}

const TEAM_NOUN = { pm: 'KPI reviews', tm: 'competency reviews', idp: 'Career Plan reviews' } as const;
export type TeamRow = { name: string; state: 'open' | 'waiting' | 'later' | 'done'; shut?: boolean };

export function teamOpening(firstName: string, module: keyof typeof TEAM_NOUN, rows: readonly TeamRow[]): AgentLine {
  const noun = TEAM_NOUN[module], done = rows.filter((r) => r.state === 'done').length;
  if (!rows.length) return opened(firstName, `You have no one to review in your team's ${noun} right now.`);
  if (done === rows.length) return opened(firstName, `Your team's ${noun} are all done.`);
  const count = `Your team's ${noun}: ${done} of ${rows.length} done.`;
  const next = rows.find((r) => r.state === 'open' && !r.shut);
  if (next) return opened(firstName, `${count} Next up: ${next.name}.${AS_YOU_GO}`);
  return opened(firstName, `${count} ${rows.every((r) => r.state === 'done' || r.shut) ? 'Your dates have closed for the rest.' : 'The rest are waiting on someone else.'}`);
}
