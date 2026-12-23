'use client';
import * as React from 'react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { Card, Button } from '@/components/ui';
import { StackedBody, StackedHead, StackedRow, StackedTable, StackedTd, StackedTh } from '@/components/ui/stacked-table';
import { fmtCoord, osmPointHref } from '@/components/attendance-format';
import type { ownClockToday } from '@/core/attendance-clock-read';
import { usePlaceName } from './location-box';

type Today=Awaited<ReturnType<typeof ownClockToday>>;
export type LoggedCapture=Today['captures'][number];

/** 73490540: each clocking with its location name, latitude and longitude. Columns on a wide page, labelled values on a
 * phone. A name is worked out when the page is read; the recorded position itself is never changed. */
export function TodayLog({today,employmentId,removeDisabled,onRemove,onOpenPhoto}:{today:Pick<Today,'captures'|'legacy'>;employmentId?:string;removeDisabled:boolean;
  onRemove:(capture:LoggedCapture,trigger:HTMLButtonElement)=>void;onOpenPhoto:(captureId:string)=>void}){
  const t=useTranslations('attendance.clock'),locale=useLocale(),placeName=usePlaceName();
  const label={photo:t('log.photo'),clocking:t('log.clocking'),name:t('log.locationName'),lat:t('log.latitude'),lng:t('log.longitude'),rule:t('log.rule'),actions:t('log.actions')};
  const clock=(at:string)=>new Intl.DateTimeFormat(locale,{timeZone:'Asia/Kuala_Lumpur',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(new Date(at));
  // A dotted line rather than `underline`: the theme draws an underlined link in a table cell as a padded row button,
  // which would push the numbers out of their column.
  const coordinate=(c:LoggedCapture,value:number|null)=>c.lat!=null&&c.lng!=null&&value!=null
    ?<a className="border-b border-dotted border-muted-foreground hover:text-primary" target="_blank" rel="noopener noreferrer" href={osmPointHref(c.lat,c.lng)}>{fmtCoord(value)}</a>:'—';
  return <Card className="overflow-hidden"><div className="flex flex-wrap items-center justify-between gap-2 px-5 pb-3 pt-5"><h2 className="font-semibold">{t('todayLog')}</h2><Link className="text-sm text-primary underline underline-offset-4" href={employmentId?'/attendance/my-records?'+new URLSearchParams({employmentId}):'/attendance/my-records'}>{t('viewOverview')}</Link></div>
    {!today.captures.length&&!today.legacy.length?<p className="px-5 pb-5 text-sm text-muted-foreground">{t('noPunches')}</p>:
    <StackedTable label={t('todayLog')} className="px-5 pb-3"><StackedHead><StackedTh>{label.photo}</StackedTh><StackedTh>{label.clocking}</StackedTh><StackedTh>{label.name}</StackedTh><StackedTh>{label.lat}</StackedTh><StackedTh>{label.lng}</StackedTh><StackedTh>{label.rule}</StackedTh><StackedTh><span className="sr-only">{label.actions}</span></StackedTh></StackedHead>
      <StackedBody>
        {today.captures.map(c=>{const name=placeName(c.place)??c.locationName,positioned=c.lat!=null&&c.lng!=null;return <StackedRow key={c.id}>
          <StackedTd label={label.photo} role="aside" className="@max-3xl:justify-self-end">{c.photoAvailable?<button type="button" className="h-12 w-12 overflow-hidden rounded" aria-label={t('openPhoto')} onClick={()=>onOpenPhoto(c.id)}><img src={'/api/attendance/photo/'+c.id+'?thumbnail=1'} alt="" className="h-12 w-12 object-cover"/></button>:<span className="whitespace-nowrap text-muted-foreground">{t('log.noPhoto')}</span>}</StackedTd>
          <StackedTd label={label.clocking} role="title" className="whitespace-nowrap tabular-nums"><span className="font-semibold">{t(c.direction==='in'?'punchIn':'punchOut')}</span> · {clock(c.recordedAt)}</StackedTd>
          <StackedTd label={label.name} role="full">{name?<span className="font-semibold">{name}</span>:<span className="text-muted-foreground">{positioned?t('locationBox.nameUnavailable'):t(`log.noPosition.${c.locationStatus&&c.locationStatus!=='recorded'?c.locationStatus:'unknown'}`)}</span>}{positioned&&c.accuracyM!=null&&<span className="block text-xs text-muted-foreground">{t('log.accuracy',{accuracy:new Intl.NumberFormat(locale).format(Math.max(1,Math.round(c.accuracyM)))})}</span>}</StackedTd>
          <StackedTd label={label.lat} className="tabular-nums">{coordinate(c,c.lat)}</StackedTd>
          <StackedTd label={label.lng} className="tabular-nums">{coordinate(c,c.lng)}</StackedTd>
          <StackedTd label={label.rule} role="full" className="text-muted-foreground">{c.geofencingRequired!=null?t(c.geofencingRequired?'geofenceEnforced':'geofencingNotRequired'):'—'}</StackedTd>
          <StackedTd label={label.actions} role="full" hideLabel className="text-right @max-3xl:text-left">{c.removalRequested?<span className="text-muted-foreground">{t('removalRequested')}</span>:c.punchId&&!c.removalBlocked?<Button type="button" size="sm" variant="outline" disabled={removeDisabled} onClick={e=>onRemove(c,e.currentTarget)}>{t('remove')}</Button>:null}</StackedTd>
        </StackedRow>;})}
        {today.legacy.map((c,i)=><StackedRow key={'legacy'+i}>
          <StackedTd label={label.photo} role="aside" className="text-muted-foreground"><span className="whitespace-nowrap">{t('log.noPhoto')}</span></StackedTd>
          <StackedTd label={label.clocking} role="title" className="whitespace-nowrap tabular-nums"><span className="font-semibold">{t(c.direction==='in'?'punchIn':'punchOut')}</span> · {c.time}</StackedTd>
          <StackedTd label={label.name} role="full" className="text-muted-foreground">{t('noHistoricalPhoto')}</StackedTd>
          <StackedTd label={label.lat}>—</StackedTd><StackedTd label={label.lng}>—</StackedTd><StackedTd label={label.rule} role="full">—</StackedTd><StackedTd label={label.actions} role="full" hideLabel/>
        </StackedRow>)}
      </StackedBody></StackedTable>}
  </Card>;
}
