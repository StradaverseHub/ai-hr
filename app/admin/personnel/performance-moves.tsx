'use client';
import {useTranslations} from 'next-intl';
import type {PerformanceMovesView} from '@/packs/performance/onehr/profile-change-preview-service';

/** What Performance does once the change on this screen is saved. The server sends nothing to a reader who may not see
 * Performance admin, and then nothing shows. `named` gives the heading of each person where the screen lists several. */
export function PerformanceMoves({view,named}:{view:PerformanceMovesView|null;named?:(employmentId:string)=>string}){
 const t=useTranslations('performanceMoves');
 if(!view||(!view.failed&&!view.people.length&&!view.more))return null;
 return <div className="space-y-2 rounded-lg border p-3 text-sm" data-testid="performance-moves">
  <p className="font-medium">{t('title')}</p>
  {view.failed&&<p className="text-muted-foreground">{t('failed')}</p>}
  {view.people.map(person=><div key={person.employmentId} className="space-y-1">
   {named&&<p className="text-xs font-medium text-muted-foreground">{named(person.employmentId)}</p>}
   {person.missingUnits.length>0&&<p className="text-amber-700 dark:text-amber-400">{t('missing',{units:person.missingUnits.join(', ')})}</p>}
   {person.refusals.length>0&&<p className="text-destructive">{t('refused')}</p>}
   {[...person.refusals,...person.moves].length>0&&<ul className="list-disc space-y-1 pl-5">{[...person.refusals,...person.moves].map(words=><li key={words} className="break-words">{words}</li>)}</ul>}
  </div>)}
  {view.more>0&&<p className="text-muted-foreground">{t('more',{count:view.more})}</p>}
 </div>;
}
