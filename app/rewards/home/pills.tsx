import type {ReactNode} from 'react';
import {useLocale,useTranslations} from 'next-intl';
import {dateTimeFormatter} from '@/lib/date-time-formatter';
import type {RewardHomeDue,RewardHomeTone} from '@/packs/rewards/home-model';

/** v42 pill colours on the AIHR theme tokens (light and dark). */
const TONE:Record<RewardHomeTone,string>={
 mute:'bg-muted text-muted-foreground',
 info:'bg-primary/10 text-primary',
 warn:'bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-300',
 exc:'bg-violet-100 text-violet-800 dark:bg-violet-500/15 dark:text-violet-300',
 ok:'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300',
 block:'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300',
};
export function HomePill({tone,children,title,className=''}:{tone:RewardHomeTone;children:ReactNode;title?:string;className?:string}){
 return <span title={title} className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${TONE[tone]} ${className}`}>{children}</span>;
}

/** "Fri 11 Dec" in the viewer's language, from an ISO date (calendar date, no time zone shift). */
export function useHomeDate(){
 const locale=useLocale(),tag=locale==='en'?'en-GB':locale;
 return {
  day:(iso:string)=>dateTimeFormatter(tag,{weekday:'short',day:'numeric',month:'short',timeZone:'UTC'}).format(new Date(`${iso}T00:00:00Z`)),
  long:(iso:string)=>dateTimeFormatter(tag,{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(`${iso}T00:00:00Z`)),
 };
}

/** v42 duePill: "Due Fri 11 Dec · tomorrow", red when overdue, amber today or tomorrow, grey otherwise. */
export function DuePill({due,prefix=true}:{due:RewardHomeDue;prefix?:boolean}){
 const t=useTranslations('rewardHome'),date=useHomeDate(),day=date.day(due.date);
 const relative=t(`relative.${due.wording}`,{days:Math.abs(due.days)});
 return <HomePill tone={due.tone} title={date.long(due.date)}>{prefix?t('dueChip',{date:day,relative}):t('dateChip',{date:day,relative})}</HomePill>;
}
