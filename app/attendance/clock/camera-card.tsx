'use client';
import * as React from 'react';
import { useTranslations } from 'next-intl';
import { Camera } from 'lucide-react';
import { Card, Button, buttonVariants } from '@/components/ui';
import { cn } from '@/lib/utils';

export type CameraProblem='cameraContext'|'cameraDenied'|'cameraUnavailable'|'cameraBusy'|'cameraFailed'|'blocked';
export type CameraPause='idle'|'hidden'|'saved'|'stale';
export type CameraView=
  |{state:'off'|'starting'|'live'|'ready'}
  |{state:'paused';why:CameraPause}
  |{state:'problem';why:CameraProblem};
const PAUSED={idle:'camera.pausedIdle',hidden:'camera.pausedHidden',saved:'camera.pausedSaved',stale:'camera.pausedStale'} as const;

/** 73490540: the attendance photo, chosen BEFORE clocking. Optional has an On/Off switch; Required shows the same switch
 * locked on. The switch, picture area, hint and photo button keep their places in every state. `children` are the clock
 * buttons, below the photo they depend on. */
export function CameraCard({required,on,view,locked,video,photoUrl,webClockingHref,onSwitch,onStart,onCapture,children}:{
  required:boolean;on:boolean;view:CameraView;
  /** A clocking is being saved or checked: nothing about the photo may change. */
  locked:boolean;
  video:React.RefObject<HTMLVideoElement|null>;photoUrl:string|null;webClockingHref:string;
  onSwitch:(on:boolean)=>void;onStart:()=>void;onCapture:()=>void;children:React.ReactNode;
}){
  const t=useTranslations('attendance.clock'),label=React.useId(),hint=React.useId();
  const problem=view.state==='problem'?view.why:null;
  const message=!on?t('camera.offText'):view.state==='paused'?t(PAUSED[view.why]):problem?t(problem==='blocked'?'camera.blocked':problem):t('camera.starting');
  const photoAction=!on?{text:t('takePhoto'),run:undefined}:view.state==='live'?{text:t('takePhoto'),run:onCapture}:view.state==='ready'?{text:t('retakePhoto'),run:onStart}
    :view.state==='paused'?{text:t('camera.turnOn'),run:onStart}:problem?{text:t('retryCamera'),run:onStart}:{text:t('takePhoto'),run:undefined};
  const photoActionCls='min-h-11 w-full whitespace-normal sm:w-44 sm:shrink-0';
  return <Card className="flex flex-col gap-4 p-5" data-camera-state={on?view.state:'off'}>
    <div className="flex flex-wrap items-center justify-between gap-x-3">
      <h2 className="font-semibold">{t('photoHeading')}</h2>
      <div className="flex items-center gap-2.5 text-sm">
        <span id={label} className="text-muted-foreground">{t('camera.label')}</span>
        <button type="button" role="switch" aria-checked={on} aria-labelledby={label} aria-describedby={hint} disabled={required||locked} onClick={()=>onSwitch(!on)}
          className="inline-flex min-h-11 items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-60">
          <span aria-hidden="true" className={`relative h-6 w-11 rounded-full border transition-colors ${on?'border-primary bg-primary':'border-border bg-muted-foreground/30'}`}>
            <span className={`absolute left-0.5 top-0.5 size-[1.125rem] rounded-full bg-white shadow transition-transform ${on?'translate-x-5':''}`}/></span>
        </button>
        <span aria-hidden="true" className="min-w-8 font-semibold">{t(on?'camera.on':'camera.off')}</span>
        {required&&<span className="rounded-full bg-muted px-3 py-1 text-xs font-medium text-muted-foreground">{t('camera.required')}</span>}
      </div>
    </div>
    <div className="relative flex h-80 items-center justify-center overflow-y-auto overflow-x-hidden rounded-lg border-2 border-dashed border-border bg-muted/30">
      {on&&view.state==='live'?<><video ref={video} autoPlay playsInline muted aria-label={t('liveFront')} className="h-full w-full object-contain"/><div className="pointer-events-none absolute h-3/4 w-1/2 rounded-[50%] border-2 border-white/80"/><span aria-hidden="true" className="absolute left-3 top-3 rounded bg-black/60 px-2 py-1 text-xs text-white">{t('liveFront')}</span></>
        :on&&view.state==='ready'&&photoUrl?<img src={photoUrl} alt={t('photoReview')} className="h-full w-full object-contain"/>
        // A refused camera stops a required photo, so it is an alert there; an employee who can switch it off gets a status.
        :<div role={problem&&required?'alert':on&&view.state!=='starting'?'status':undefined} className="m-auto max-w-sm space-y-2 p-4 text-center text-sm text-muted-foreground"><Camera aria-hidden="true" className="mx-auto size-8"/><p>{message}</p>{problem&&<p>{t(required?'camera.helpRequired':'camera.helpOptional')}</p>}</div>}
    </div>
    <div className="flex flex-col gap-2 sm:min-h-14 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <p id={hint} className="min-h-10 text-sm text-muted-foreground sm:min-h-0">{t(!on?'camera.hintOff':view.state==='ready'?'camera.hintReady':required?'camera.hintRequired':'camera.hintOptional')}</p>
      {/* A full page load, not an in-app link: only a page loaded from this address may open the camera. */}
      {problem==='blocked'&&on?<a href={webClockingHref} className={cn(buttonVariants({variant:'outline'}),photoActionCls)}>{t('camera.openWebClocking')}</a>
        :<Button type="button" variant="outline" className={photoActionCls} disabled={locked||!photoAction.run} onClick={photoAction.run}>{photoAction.text}</Button>}
    </div>
    {children}
  </Card>;
}
