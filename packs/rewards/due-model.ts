/** Board f25224d0 / 2a0572ae (Reward Desk v42): the due chip shown on Home rows and in the bell. Pure and client-safe.
 * v42 dueInfo: the calendar days from today (the HR date owner's Kuala Lumpur day) to the due date; red once overdue,
 * amber today and tomorrow, grey otherwise. */
import {isCalendarDate} from '../../lib/calendar-date';
export type RewardDueTone='overdue'|'soon'|'later';
export type RewardDue={due:string;days:number;tone:RewardDueTone};
const dayNumber=(iso:string)=>Date.UTC(Number(iso.slice(0,4)),Number(iso.slice(5,7))-1,Number(iso.slice(8,10)))/864e5;
export function rewardDue(due:string|null|undefined,today:string):RewardDue|null{
 if(!due||!isCalendarDate(due)||!isCalendarDate(today))return null;
 const days=Math.round(dayNumber(due)-dayNumber(today));
 return {due,days,tone:days<0?'overdue':days<=1?'soon':'later'};
}
/** "Fri 11 Dec" in the viewer's language; the date is a calendar day, so it is formatted in UTC. */
export function rewardDueDay(due:string,locale:string){
 return new Intl.DateTimeFormat(locale==='en'?'en-GB':locale,{weekday:'short',day:'numeric',month:'short',timeZone:'UTC'}).format(new Date(`${due}T00:00:00Z`));
}
/** Chip classes in v42's colours (p-block / p-warn / p-mute). */
export const REWARD_DUE_TONE_CLASS:Record<RewardDueTone,string>={
 overdue:'bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300',
 soon:'bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-300',
 later:'bg-muted text-muted-foreground',
};
