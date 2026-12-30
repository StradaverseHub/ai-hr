import { readFileSync } from 'node:fs';

const read = (file: string) => readFileSync(new URL(`../../app/leave/${file}`, import.meta.url), 'utf8');

/** What is written on Leave Request: its page, then the screen the page draws. Board 8c6b510b moved the balance cards, Apply Leave
 *  and Upcoming Leave from the first file into the second, which Request on Behalf draws too. */
export const leaveRequestSource = (): string => `${read('page.tsx')}\n${read('leave-request-screen.tsx')}`;
