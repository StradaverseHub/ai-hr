'use client';
import { useLocale, useTranslations } from 'next-intl';
import { Card } from '@/components/ui';
import { fmtCoord } from '@/components/attendance-format';
import type { ClockingPlace } from '@/lib/clocking-place';

export type LocationFailure='denied'|'unavailable'|'timeout'|'unsupported';
export type LocationView=
  |{state:'checking'}
  |{state:'detected';lat:number;lng:number;accuracy:number;checkedAt:number|null;place:ClockingPlace|null;allowed:boolean}
  |{state:LocationFailure};

/** The words for a place name, shared by the location box and Today's log. Null when there is no name to show. */
export function usePlaceName(){
  const t=useTranslations('attendance.clock'),locale=useLocale();
  return (place:ClockingPlace|null|undefined):string|null=>place?.kind==='inside'?place.name
    :place?.kind==='near'?t('locationBox.near',{distance:new Intl.NumberFormat(locale).format(place.distanceM),name:place.name}):null;
}

const TONE={
  good:'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200',
  bad:'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200',
  warn:'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200',
  plain:'bg-muted text-muted-foreground',
};

/** 73490540: where the browser says the employee is. It fills in by itself; Check again repeats the check. The box keeps
 * one height while its state changes, so nothing below it moves. The name is for reading only: whether a clocking is
 * allowed comes from the server's geofence answer (`allowed`). */
export function LocationBox({view,geofencingRequired,disabled,onCheckAgain}:{view:LocationView;geofencingRequired:boolean;disabled:boolean;onCheckAgain:()=>void}){
  const t=useTranslations('attendance.clock'),locale=useLocale(),placeName=usePlaceName();
  const detected=view.state==='detected'?view:null,outside=!!detected&&geofencingRequired&&!detected.allowed;
  const failed=view.state!=='checking'&&!detected,blocked=geofencingRequired&&(failed||outside);
  const tone=view.state==='checking'?TONE.plain:outside||view.state==='denied'?TONE.bad:failed?TONE.warn:TONE.good;
  const name=placeName(detected?.place);
  const checked=detected?.checkedAt==null?'--:--':new Intl.DateTimeFormat(locale,{timeZone:'Asia/Kuala_Lumpur',hour:'2-digit',minute:'2-digit',hour12:false}).format(detected.checkedAt);
  return <Card className="relative p-5" data-location-state={view.state}>
    {/* An alert only when the employee cannot clock; otherwise a quiet status. */}
    <div role={blocked?'alert':'status'}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pr-28"><h2 className="font-semibold">{t('locationBox.heading')}</h2>
        <span className={`rounded-full px-3 py-1 text-sm font-medium ${tone}`}>{outside?t('outsideLocation'):t(`locationBox.${view.state}`)}</span></div>
      <div className="mt-3 min-h-[8.5rem] space-y-0.5 text-sm text-muted-foreground sm:min-h-[4.75rem]">
        {detected?<>
          <p className={`break-words text-base ${name?'font-semibold text-foreground':''}`}>{name??t('locationBox.nameUnavailable')}</p>
          <p className="tabular-nums">{t('locationBox.coordinates',{lat:fmtCoord(detected.lat),lng:fmtCoord(detected.lng),accuracy:new Intl.NumberFormat(locale).format(Math.max(1,Math.round(detected.accuracy))),time:checked})}</p>
          {geofencingRequired&&<p>{t(outside?'locationBox.geofenceOutside':'withinLocation')}</p>}
        </>:<>
          <p className="text-base font-semibold text-foreground">{t(`locationBox.${view.state}Title`)}</p>
          <p>{t(`locationBox.${view.state}Help`)}</p>
          {failed&&<p>{t(geofencingRequired?'locationBox.geofenceBlocked':'locationBox.geofenceOff')}</p>}
        </>}
      </div>
    </div>
    <button type="button" disabled={disabled||view.state==='checking'} onClick={onCheckAgain} className="absolute right-5 top-3 min-h-11 max-w-28 text-right text-sm text-primary underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50">{t('locationBox.checkAgain')}</button>
  </Card>;
}
