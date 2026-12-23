'use client';
import * as Dialog from '@radix-ui/react-dialog';
import { requestClockRemovalAction } from './actions';
import type { LocationCaptureStatus } from '@/lib/attendance-removal';
import * as React from 'react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { LogIn, LogOut } from 'lucide-react';
import { Card, Button } from '@/components/ui';
import { formatMinutesToHM } from '@/lib/overtime-duration';
import {liveClockSeconds} from '@/lib/clock-elapsed';
import {cameraBlockedByDocument,forgetCameraReload,readCameraPreference,reloadForCamera,saveCameraPreference} from '@/lib/clock-camera';
import type { ownClockToday } from '@/core/attendance-clock-read';
import {CameraCard,type CameraPause,type CameraProblem,type CameraView} from './camera-card';
import {LocationBox,type LocationFailure,type LocationView} from './location-box';
import {TodayLog,type LoggedCapture} from './today-log';
export type PunchEvent = { time:string; direction:'in'|'out' };
type Today=Awaited<ReturnType<typeof ownClockToday>>;
export type ClockingConfirmation={recordedAt:string;direction:'in'|'out'};
type ClockViewProps={initial:Today;shiftName:string|null;employmentId?:string;embedded?:boolean;initialAction?:'in'|'out';
  onSaved?:(receipt:ClockingConfirmation)=>void;onBusyChange?:(busy:boolean)=>void};
type Geo={lat:number;lng:number;accuracy:number};
/** A moment on both clocks: this page's own and, once known, the server's. */
type Stamp={mono:number;server:number|null};
/** A photo older than this is taken again; an open camera nobody uses for this long is closed. */
const PHOTO_LIFETIME_MS=120_000;
/** Without geofencing, a position this recent stands in when the read at the moment of clocking fails. */
const RECENT_POSITION_MS=60_000;
const LOCATION_FAILURES:Record<string,LocationFailure>={locationDenied:'denied',locationUnavailable:'unavailable',locationTimeout:'timeout',locationUnsupported:'unsupported'};
const locate=(timeout=12000)=>new Promise<Geo>((resolve,reject)=>{
  if (!navigator.geolocation) { reject(new Error('locationUnsupported')); return; }
  navigator.geolocation.getCurrentPosition(p=>resolve({lat:p.coords.latitude,lng:p.coords.longitude,accuracy:p.coords.accuracy}),e=>reject(new Error(e.code===1?'locationDenied':e.code===3?'locationTimeout':'locationUnavailable')),{enableHighAccuracy:true,timeout,maximumAge:0});
});
function newRequestId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6]=(bytes[6]&15)|64; bytes[8]=(bytes[8]&63)|128;
  const hex=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}

/**
 * r430 (board item b8ca6efe) — Current Shift is always the read-only value resolved server-side; Clock In and Clock Out
 * are both offered in any order; no device is registered or presented here.
 *
 * 73490540 — what happens before the button is pressed is on the page:
 *  - The location box fills in by itself (location-box.tsx). The place name is for reading; whether a clocking is
 *    allowed is still the server's geofence answer, and the server decides again when it saves.
 *  - The camera is chosen first (camera-card.tsx). Optional: an On/Off switch that starts Off and remembers the last
 *    choice on this device. Required: on, and it cannot be switched off. Not Required: no photo card. With the camera
 *    on, the clock buttons open once a photo is ready, so the photo is not tied to In or Out.
 *  - The camera is closed after a clocking is saved, after two minutes without use, when the page is hidden and when it
 *    is left. The setting is read server-side and enforced there (AttendancePhotoRequiredError), never by this page.
 */
export function ClockPageClient(props:ClockViewProps){
  return <ClockFlow key={props.employmentId??'legacy'} {...props}/>;
}
function ClockFlow({initial,shiftName,employmentId,embedded=false,initialAction,onSaved,onBusyChange}:ClockViewProps) {
  const t=useTranslations('attendance.clock'), locale=useLocale();
  const [today,setToday]=React.useState(initial), [now,setNow]=React.useState<number|null>(null), [synced,setSynced]=React.useState(false);
  const [removing,setRemoving]=React.useState<LoggedCapture|null>(null),[removalReason,setRemovalReason]=React.useState(''),[removalError,setRemovalError]=React.useState(''),[removalBusy,setRemovalBusy]=React.useState(false);
  const removalSnapshot=React.useRef({baseline:initial.removalBaseline,clockContext:initial.clockContext});
  const removalCommand=React.useRef<{punchId:string;requestId:string;baseline:string;reason:string;clockContext:string;employmentId?:string}|null>(null),removalFlight=React.useRef(false),removalTrigger=React.useRef<HTMLButtonElement|null>(null);
  async function removeClock(){
    if(!removing?.punchId||removalFlight.current)return;
    removalFlight.current=true;setRemovalBusy(true);setRemovalError('');
    removalCommand.current??={punchId:removing.punchId,requestId:newRequestId(),baseline:removalSnapshot.current.baseline,reason:removalReason,clockContext:removalSnapshot.current.clockContext,...(employmentId!==undefined?{employmentId}:{})};
    try{const result=await requestClockRemovalAction(removalCommand.current);if(!result.ok){removalCommand.current=null;setRemovalError(result.message);return;}removalCommand.current=null;setRemoving(null);setSuccess(t('removalRequested'));await refresh();}
    catch{setRemovalError(t('removalUnconfirmed'));}
    finally{removalFlight.current=false;setRemovalBusy(false);}
  }
  const base=React.useRef({server:0,mono:0});
  const serverClock=()=>base.current.server?base.current.server+performance.now()-base.current.mono:null;
  const stamp=():Stamp=>({mono:performance.now(),server:serverClock()});
  // A device that slept can stop this page's own clock; the server's is corrected at the next read. The larger age counts.
  const ageOf=(at:Stamp)=>{const server=serverClock();return Math.max(performance.now()-at.mono,at.server!==null&&server!==null?server-at.server:0);};
  const refreshSequence=React.useRef(0);
  const [busy,setBusy]=React.useState(false);
  /** The message key of the last problem, or empty. Location and camera problems are shown in their own boxes. */
  const [error,setError]=React.useState(''), [success,setSuccess]=React.useState('');
  const [enlarged,setEnlarged]=React.useState<string|null>(null),photoDialog=React.useRef<HTMLDialogElement>(null);
  const command=React.useRef<{body:FormData;requestId:string;direction:'in'|'out'}|null>(null);
  const inFlight=React.useRef(false);
  const [pending,setPending]=React.useState(false);
  const [initialLocationReady,setInitialLocationReady]=React.useState(false),autoStarted=React.useRef(false);
  React.useEffect(()=>{onBusyChange?.(busy||pending);},[busy,pending,onBusyChange]);
  React.useEffect(()=>{if(!pending)return;const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue='';};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn);},[pending]);

  // ── Location ────────────────────────────────────────────────────────────────────────────────────────────────────
  const [location,setLocation]=React.useState<LocationView>({state:'checking'});
  /** `position` is what the page shows and sends with each read; a failed check clears it. `lastFix` outlives that
   *  failure, for the clocking of the next minute only. */
  const position=React.useRef<{geo:Geo;at:Stamp}|null>(null),lastFix=React.useRef<{geo:Geo;at:Stamp}|null>(null);
  const checking=React.useRef(false),locationTurn=React.useRef(0);
  function showPosition(value:Today|null){
    const shown=position.current;if(!shown)return;
    // The time of the check itself, fixed once the server's clock is known; later reads only refresh the name and rule.
    shown.at.server??=base.current.server?base.current.server+shown.at.mono-base.current.mono:value?Date.parse(value.serverNow):null;
    setLocation({state:'detected',...shown.geo,checkedAt:shown.at.server,place:value?.currentPlace??null,allowed:value?.locationValid??todayRef.current.locationValid});
  }
  function showLocationFailure(state:LocationFailure){position.current=null;setLocation({state});}
  const refresh=React.useCallback(async(nextGeo?:Geo|null)=>{
    const sequence=++refreshSequence.current;
    const point=nextGeo===undefined?position.current?.geo??null:nextGeo;
    const query=new URLSearchParams(point?{lat:String(point.lat),lng:String(point.lng),accuracy:String(point.accuracy)}:{});
    if(employmentId!==undefined)query.set('employmentId',employmentId);
    const params=query.size?'?'+query.toString():'';
    const response=await fetch('/api/attendance/today'+params,{cache:'no-store'});
    if(!response.ok) throw new Error(response.status===401?'authentication':'sync');
    const value:Today=await response.json();
    const clockStart=performance.now();
    const clock=await fetch('/api/time',{cache:'no-store'});if(!clock.ok)throw new Error('sync');
    const clockValue=await clock.json(),end=performance.now();
    if(sequence!==refreshSequence.current)return value;
    base.current={server:Date.parse(clockValue.serverNow)+(end-clockStart)/2,mono:end};setNow(base.current.server);setToday(value);setSynced(true);
    // The page is reading again, so an earlier "could not be synchronized" is over.
    setError(current=>current==='syncFailed'?'':current);
    if(point&&!checking.current&&point===position.current?.geo)showPositionRef.current(value);
    return value;
  },[employmentId]);
  const refreshRef=React.useRef(refresh);refreshRef.current=refresh;
  const showPositionRef=React.useRef(showPosition);showPositionRef.current=showPosition;
  const todayRef=React.useRef(today);todayRef.current=today;
  const readProblem=(error:unknown)=>(error as Error).message==='authentication'?'authentication':'syncFailed';
  /** Reads the position and shows the result. Runs when the page opens, on Check again, and when the browser reports
   *  that location was allowed. A newer check, or the page closing, makes this one's result count for nothing. */
  async function checkLocation(timeout=12000){
    const turn=++locationTurn.current;checking.current=true;setLocation({state:'checking'});
    let point:Geo|null=null,failure:LocationFailure='unavailable';
    try{point=await locate(timeout);}catch(error){failure=LOCATION_FAILURES[(error as Error).message]??'unavailable';}
    if(turn!==locationTurn.current)return;
    checking.current=false;
    if(point)position.current=lastFix.current={geo:point,at:stamp()};else showLocationFailure(failure);
    try{const value=await refreshRef.current(point);if(point&&turn===locationTurn.current)showPosition(value);}
    catch(error){if(turn!==locationTurn.current)return;if(point)showPosition(null);setError(readProblem(error));}
  }
  const checkLocationRef=React.useRef(checkLocation);checkLocationRef.current=checkLocation;
  React.useEffect(()=>{
    let live=true;
    void checkLocationRef.current(embedded&&!todayRef.current.geofencingRequired?2000:12000).finally(()=>{if(live)setInitialLocationReady(true);});
    const sync=()=>{setSynced(false);refreshRef.current().catch(error=>{if(live)setError(readProblem(error));});};sync();
    const focus=()=>{if(document.visibilityState==='visible')sync();};
    const tick=setInterval(()=>{if(base.current.server)setNow(base.current.server+performance.now()-base.current.mono);},1000);
    const poll=setInterval(sync,60000);
    window.addEventListener('focus',sync);window.addEventListener('online',sync);document.addEventListener('visibilitychange',focus);
    return()=>{live=false;locationTurn.current++;checking.current=false;clearInterval(tick);clearInterval(poll);window.removeEventListener('focus',sync);window.removeEventListener('online',sync);document.removeEventListener('visibilitychange',focus);};
  },[employmentId,embedded]);
  React.useEffect(()=>{
    let live=true,permission:PermissionStatus|null=null;
    const changed=()=>{if(permission?.state==='granted'&&!checking.current&&!inFlight.current&&!command.current)void checkLocationRef.current();};
    void (async()=>{
      try{const found=await navigator.permissions?.query({name:'geolocation'});if(!live||!found)return;permission=found;found.addEventListener('change',changed);}
      catch{/* This browser cannot report the change; Check again still works. */}
    })();
    return()=>{live=false;permission?.removeEventListener('change',changed);};
  },[]);

  // ── Camera ──────────────────────────────────────────────────────────────────────────────────────────────────────
  const setting=today.attendancePhotoSetting,noPhoto=setting==='not_required';
  const [wanted,setWanted]=React.useState(false),[visible,setVisible]=React.useState(true);
  const cameraOn=setting==='required'||setting==='optional'&&wanted;
  const [camera,setCamera]=React.useState<CameraView>({state:'off'}),cameraRef=React.useRef(camera);cameraRef.current=camera;
  const [photo,setPhoto]=React.useState<Blob|null>(null),[photoUrl,setPhotoUrl]=React.useState<string|null>(null),photoAt=React.useRef<Stamp|null>(null);
  const video=React.useRef<HTMLVideoElement>(null), stream=React.useRef<MediaStream|null>(null), epoch=React.useRef(0);
  const stop=React.useCallback(()=>{stream.current?.getTracks().forEach(track=>track.stop());stream.current=null;},[]);
  /** Every way out of the camera. The new epoch makes a permission answer or a frame that arrives late count for nothing. */
  const closeCamera=React.useCallback((next:CameraView)=>{epoch.current++;stop();setPhoto(null);photoAt.current=null;setCamera(next);},[stop]);
  const pauseCamera=React.useCallback((why:CameraPause)=>closeCamera({state:'paused',why}),[closeCamera]);
  const cameraProblem=React.useCallback((why:CameraProblem)=>closeCamera({state:'problem',why}),[closeCamera]);
  const startCamera=React.useCallback(async()=>{
    if(command.current || inFlight.current)return;
    closeCamera({state:'starting'});
    if(cameraBlockedByDocument()){if(embedded||!reloadForCamera())cameraProblem('blocked');return;}
    forgetCameraReload();
    if(!window.isSecureContext){cameraProblem('cameraContext');return;}
    if(!navigator.mediaDevices?.getUserMedia){cameraProblem('cameraUnavailable');return;}
    const version=epoch.current;
    try {const next=await navigator.mediaDevices.getUserMedia({video:{facingMode:'user'},audio:false});if(version!==epoch.current){next.getTracks().forEach(track=>track.stop());return;}stream.current=next;setCamera({state:'live'});}
    catch(error){if(version!==epoch.current)return;const name=(error as DOMException).name;cameraProblem(name==='NotAllowedError'?'cameraDenied':name==='NotReadableError'?'cameraBusy':'cameraUnavailable');}
  },[closeCamera,cameraProblem,embedded]);
  React.useEffect(()=>{setWanted(readCameraPreference(initial.clockContext));},[initial.clockContext]);
  // The switch and the company's setting decide; this opens the camera for On and closes it for Off or Not Required.
  React.useEffect(()=>{
    if(busy||pending)return;
    if(!cameraOn){if(camera.state!=='off')closeCamera({state:'off'});}
    else if(camera.state==='off'&&visible&&document.visibilityState!=='hidden')void startCamera();
  },[busy,pending,cameraOn,camera.state,visible,startCamera,closeCamera]);
  React.useEffect(()=>{
    const hide=()=>{if(stream.current||cameraRef.current.state==='starting')pauseCamera('hidden');};
    const seen=()=>{const hidden=document.visibilityState==='hidden';setVisible(!hidden);if(hidden)hide();};
    seen();document.addEventListener('visibilitychange',seen);window.addEventListener('pagehide',hide);
    return()=>{document.removeEventListener('visibilitychange',seen);window.removeEventListener('pagehide',hide);epoch.current++;stop();};
  },[pauseCamera,stop]);
  React.useEffect(()=>{if(camera.state==='live'&&video.current&&stream.current){video.current.srcObject=stream.current;const version=epoch.current;void video.current.play().catch(()=>{if(version===epoch.current)cameraProblem('cameraFailed');});}},[camera.state,cameraProblem]);
  const ageRef=React.useRef(ageOf);ageRef.current=ageOf;
  React.useEffect(()=>{
    if(camera.state!=='live'&&camera.state!=='ready')return;
    const since=camera.state==='ready'&&photoAt.current||{mono:performance.now(),server:null};
    const timer=setInterval(()=>{if(!inFlight.current&&!command.current&&ageRef.current(since)>PHOTO_LIFETIME_MS)pauseCamera(camera.state==='live'?'idle':'stale');},1000);
    return()=>clearInterval(timer);
  },[camera,pauseCamera]);
  React.useEffect(()=>{if(!photo){setPhotoUrl(null);return;}const url=URL.createObjectURL(photo);setPhotoUrl(url);return()=>URL.revokeObjectURL(url);},[photo]);
  function switchCamera(on:boolean){
    if(command.current || inFlight.current)return;
    saveCameraPreference(initial.clockContext,on);setWanted(on);
    // Switching off on Home leaves the choice to the buttons: a switch must never send a clocking by itself.
    if(!on){autoStarted.current=true;closeCamera({state:'off'});}
  }
  function capture(){
    // No stream means a frame is already being saved from an earlier press.
    if(!stream.current)return;
    const source=video.current;if(!source?.videoWidth||!source.videoHeight){cameraProblem('cameraFailed');return;}
    const canvas=document.createElement('canvas'),scale=Math.min(1,640/source.videoWidth);canvas.width=Math.round(source.videoWidth*scale);canvas.height=Math.round(source.videoHeight*scale);
    canvas.getContext('2d')?.drawImage(source,0,0,canvas.width,canvas.height);
    stop();
    const version=epoch.current,taken=stamp();
    canvas.toBlob(blob=>{if(version!==epoch.current)return;if(!blob){cameraProblem('cameraFailed');return;}photoAt.current=taken;setPhoto(blob);setCamera({state:'ready'});},'image/jpeg',.8);
  }
  const photoFresh=()=>!!photo&&!!photoAt.current&&ageOf(photoAt.current)<=PHOTO_LIFETIME_MS;

  // ── Clocking ────────────────────────────────────────────────────────────────────────────────────────────────────
  /** The photo FormData field is set only when one exists; the SERVER decides whether that is fatal
   *  (AttendancePhotoRequiredError), never this component. A retained uncertain command is sent again unchanged. */
  async function confirm(direction:'in'|'out'){
    if(inFlight.current)return;
    // Tell an embedding dialog synchronously, before any async command work. It must not close
    // between a command starting and React delivering the busy-state effect.
    onBusyChange?.(true);
    const recovering=command.current!=null;
    inFlight.current=true;setBusy(true);setError('');stop();
    try {
      let receipt: {recordedAt:string;direction:'in'|'out'} | undefined;
      // A transport failure may follow a committed clocking. Check its own receipt before retrying.
      if(command.current){
        const receiptQuery=new URLSearchParams({requestId:command.current.requestId});
        if(employmentId!==undefined)receiptQuery.set('employmentId',employmentId);
        const check=await fetch('/api/attendance/clock?'+receiptQuery,{cache:'no-store'});
        if(check.status===401)throw new Error('authentication');
        if(check.ok) receipt=(await check.json()).receipt;
        else if(check.status!==404)throw new Error('unconfirmed');
      }
      if(!receipt){
        if(!command.current){
          // Read current policy first. Optional location has a bounded best-effort read and can be
          // explicitly absent; a retained uncertain command never enters this branch or changes bytes.
          let value=await refresh(),point:Geo|null=null,locationStatus:LocationCaptureStatus='recorded';
          // Home offers a single next action. A stale card must not repeat a clock-in/out that
          // another accepted record has already completed. Receipt recovery above remains first.
          if(embedded&&((direction==='in'&&value.clockedIn)||(direction==='out'&&!value.clockedIn)))throw new Error('conflict');
          // The read above has corrected the clock, so a photo from before the device slept is seen as old here.
          if(cameraOn&&!photoFresh())throw new Error('photoStale');
          let fresh=false;
          try{point=await locate(value.geofencingRequired?12000:2000);fresh=true;}
          catch(error){
            if(value.geofencingRequired)throw error;
            const failure=LOCATION_FAILURES[(error as Error).message]??'unavailable',recent=lastFix.current;
            // Geofencing off: the second read is often just slow, so a position from the last minute is used. Not after
            // a refusal: an employee who has just switched location off is recorded as having done so.
            if(failure!=='denied'&&recent&&ageOf(recent.at)<=RECENT_POSITION_MS)point=recent.geo;
            else{locationStatus=failure;if(!checking.current)showLocationFailure(failure);}
          }
          if(point&&fresh){locationTurn.current++;checking.current=false;position.current=lastFix.current={geo:point,at:stamp()};}
          if(point)value=await refresh(point);
          if(point&&fresh)showPosition(value);
          if(!value.locationValid)throw new Error('outsideGeofence');
          if(!value.clockContext)throw new Error('sync');
          if(cameraOn&&!photoFresh())throw new Error('photoStale');
          const requestId=newRequestId(),body=new FormData();
          body.set('clockContext',value.clockContext);body.set('locationStatus',locationStatus);
          if(employmentId!==undefined)body.set('employmentId',employmentId);
          for(const [key,val] of Object.entries({action:direction,requestId,...(point??{})}))body.set(key,String(val));
          if(photo)body.set('photo',photo,'attendance.jpg');
          command.current={body,requestId,direction};setPending(true);
        }
        const response=await fetch('/api/attendance/clock',{method:'POST',body:command.current.body});
        // Non-JSON, 5xx and authentication responses cannot prove that the original command failed.
        if(response.status===401)throw new Error('authentication');
        if(response.status>=500)throw new Error('unconfirmed');
        const result=await response.json();
        if(!response.ok){
          if(result.error==='accountChanged')throw new Error('accountChanged');
          const definite=['integrityRequired','origin','invalid','photoInvalid','photoRequired','outsideGeofence','locationRequired','conflict','correctedDay'];
          if(!definite.includes(result.error))throw new Error('unconfirmed');
          // A refusal of this retry cannot prove an earlier uncertain attempt has finished.
          if(!recovering){command.current=null;setPending(false);}
          throw new Error(result.error);
        }
        receipt=result.receipt;
      }
      if(!receipt?.recordedAt || !['in','out'].includes(receipt.direction))throw new Error('unconfirmed');
      const recorded=new Intl.DateTimeFormat(locale,{timeZone:'Asia/Kuala_Lumpur',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(new Date(receipt.recordedAt));
      setSuccess(t(receipt.direction==='in'?'savedIn':'savedOut',{time:recorded}));
      if(cameraRef.current.state!=='off')pauseCamera('saved');
      command.current=null;setPending(false);
      await refresh().catch(()=>{setSynced(false);setError('syncFailed');});
      onSaved?.({recordedAt:receipt.recordedAt,direction:receipt.direction});
    }catch(error){
      const code=(error as Error).message;
      // The photo card and the location box each say what to do about their own problem.
      if(code==='photoStale'){pauseCamera('stale');return;}
      if(LOCATION_FAILURES[code]){showLocationFailure(LOCATION_FAILURES[code]);return;}
      const known=['integrityRequired','outsideGeofence','photoInvalid','photoRequired','conflict','correctedDay','locationRequired','authentication','accountChanged','origin','invalid','sync'];
      setError(code==='sync'?'syncFailed':known.includes(code)?code:'retryFailed');
    }finally{inFlight.current=false;setBusy(false);}
  }
  /** Clock In / Clock Out entry point. BOTH buttons are always offered (see `blocked`), in any order. */
  function startClock(direction:'in'|'out'){
    if(command.current || inFlight.current)return;
    if(cameraOn&&!photoFresh()){pauseCamera('stale');return;}
    setError('');setSuccess('');
    void confirm(direction);
  }
  // `today.clockedIn` never gates either button. With the camera on, a photo must be ready; with it off, or with no photo
  // setting at all, nothing about the camera holds a clocking back. With geofencing on, a position must be on the page and
  // allowed; without it, a missing position never holds a clocking back.
  const blocked=!!removing||busy||pending||!synced||!today.locationValid||(today.geofencingRequired&&location.state!=='detected')||(cameraOn&&!(camera.state==='ready'&&photo));
  const startRef=React.useRef(startClock);startRef.current=startClock;
  // Home opens this with the direction already chosen: it is sent at once with the camera off, or once the photo is ready.
  React.useEffect(()=>{
    if(!initialAction||!synced||!initialLocationReady||blocked||autoStarted.current)return;
    autoStarted.current=true;startRef.current(initialAction);
  },[initialAction,synced,initialLocationReady,blocked]);
  const time=now==null?'--:--:--':new Intl.DateTimeFormat(locale,{timeZone:'Asia/Kuala_Lumpur',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(now);
  const worked=liveClockSeconds(today,now??Date.parse(today.serverNow));
  const currentIn=today.openSince;
  const clockActions=<>
    <div className="grid grid-cols-2 gap-3"><button disabled={blocked} onClick={()=>startClock('in')} className="flex min-h-14 items-center justify-center gap-2 rounded-lg bg-[#12795A] px-3 font-semibold text-white disabled:cursor-not-allowed disabled:opacity-[.35]"><LogIn className="shrink-0" size={20}/><span className="min-w-0 break-words">{t('clockIn')}</span></button><button disabled={blocked} onClick={()=>startClock('out')} className="flex min-h-14 items-center justify-center gap-2 rounded-lg bg-[#B3402A] px-3 font-semibold text-white disabled:cursor-not-allowed disabled:opacity-[.35]"><LogOut className="shrink-0" size={20}/><span className="min-w-0 break-words">{t('clockOut')}</span></button></div>
    {/* Two lines are kept: the note takes two on a phone and the saved time takes one. */}
    <p role="status" className={`min-h-10 text-sm ${success?'text-emerald-700 dark:text-emerald-300':'text-muted-foreground'}`}>{success||t(setting==='required'?'photoHelper':'serverTimeNote')}</p>
  </>;
  return <div className="space-y-5">
    {!embedded&&<header><p className="text-xs text-muted-foreground">{t('breadcrumb')}</p><h1 className="text-2xl font-semibold">{t('webTitle')}</h1></header>}
    {pending&&<div className="flex flex-wrap items-center gap-3 rounded-lg border p-3"><p className="text-sm">{t('pendingCommand')}</p><Button aria-busy={busy} disabled={busy} onClick={()=>{if(command.current)void confirm(command.current.direction);}}>{t('checkSubmission')}</Button></div>}
    {(error==='authentication'||error==='accountChanged')&&<Link href="/login" target="_blank" rel="noopener noreferrer" className="text-sm underline">{t('signInAgain')}</Link>}
    {error&&<p role="alert" className="rounded-lg border border-destructive p-3 text-sm text-destructive">{t(error)}</p>}
    <LocationBox view={location} geofencingRequired={today.geofencingRequired} disabled={busy||pending} onCheckAgain={()=>{setError('');void checkLocation();}}/>
    <div className={`grid gap-5 ${noPhoto?'':'md:grid-cols-2'}`}>
      <Card className="space-y-5 p-5"><p>{new Intl.DateTimeFormat(locale,{timeZone:'Asia/Kuala_Lumpur',weekday:'long',day:'2-digit',month:'long',year:'numeric'}).format(new Date(today.date+'T12:00:00+08:00'))}</p>
        <div className="rounded-lg bg-muted/50 p-3"><div className="flex flex-wrap justify-between gap-2"><span className="font-medium">{t('currentShift')}</span><span className="text-sm">{today.clockedIn?'● '+(currentIn?t('clockedInAt',{time:new Intl.DateTimeFormat(locale,{timeZone:'Asia/Kuala_Lumpur',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(currentIn))}):t('punchIn')):'○ '+t('statusNotClockedIn')}</span></div><p className="mt-1 text-sm">{(today.shift.code===initial.shift.code?shiftName:today.shift.code)??t('noShiftAssigned')} · {today.shift.start??'—'} → {today.shift.end??'—'}</p></div>
        <div className="text-center"><p className="text-xs font-semibold tracking-widest text-muted-foreground">{t('serverTimeLabel')}</p><p className="my-2 font-mono text-4xl tabular-nums sm:text-5xl">{time}</p><p className="text-sm">{t('elapsedToday',{time:formatMinutesToHM(Math.floor(worked/60))})}</p><p className="mt-1 text-xs text-muted-foreground">{t('elapsedHelp')}</p></div>
        {noPhoto&&clockActions}
      </Card>
      {!noPhoto&&<CameraCard required={setting==='required'} on={cameraOn} view={cameraOn&&camera.state==='off'?{state:'starting'}:camera} locked={busy||pending||!!removing} video={video} photoUrl={photoUrl}
        webClockingHref={'/attendance/clock'+(employmentId!==undefined?'?'+new URLSearchParams({employmentId}):'')} onSwitch={switchCamera} onStart={()=>{void startCamera();}} onCapture={capture}>{clockActions}</CameraCard>}
    </div>
    {!embedded&&<TodayLog today={today} employmentId={employmentId} removeDisabled={busy||pending} onOpenPhoto={id=>{setEnlarged(id);photoDialog.current?.showModal();}}
      onRemove={(row,trigger)=>{removalTrigger.current=trigger;removalSnapshot.current={baseline:today.removalBaseline,clockContext:today.clockContext};setRemoving(row);setRemovalReason('');setRemovalError('');removalCommand.current=null;}}/>}
    <Dialog.Root open={!!removing} onOpenChange={open=>{if(!open&&!removalBusy&&!removalCommand.current)setRemoving(null);}}><Dialog.Portal><Dialog.Overlay className="fixed inset-0 z-50 bg-black/50"/><Dialog.Content onCloseAutoFocus={e=>{e.preventDefault();removalTrigger.current?.focus();}} onEscapeKeyDown={e=>{if(removalBusy||removalCommand.current)e.preventDefault();}} onInteractOutside={e=>{if(removalBusy||removalCommand.current)e.preventDefault();}} className="fixed left-1/2 top-1/2 z-50 max-h-[calc(100dvh-2rem)] overflow-y-auto w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-popover p-5 text-popover-foreground shadow-lg"><Dialog.Title className="font-semibold">{t('remove')}</Dialog.Title><Dialog.Description className="mt-2 text-sm text-muted-foreground">{t('removalHelp')}</Dialog.Description>{removing&&<p className="mt-3 text-sm">{removing.date} · {t(removing.direction==='in'?'punchIn':'punchOut')} · {new Intl.DateTimeFormat(locale,{timeZone:'Asia/Kuala_Lumpur',timeStyle:'medium'}).format(new Date(removing.recordedAt))}</p>}<form className="mt-4 space-y-3" onSubmit={e=>{e.preventDefault();void removeClock();}}><label className="block text-sm">{t('removalRemark')}<textarea className="mt-1 w-full rounded-md border border-input bg-background p-2" required maxLength={500} value={removalReason} disabled={removalBusy||!!removalCommand.current} onChange={e=>setRemovalReason(e.target.value)}/></label>{removalError&&<p role="alert" className="text-sm text-destructive">{removalError}</p>}<div className="flex justify-end gap-2"><Button type="button" variant="outline" disabled={removalBusy||!!removalCommand.current} onClick={()=>setRemoving(null)}>{t('cancelPhoto')}</Button><Button type="submit" disabled={removalBusy}>{t(removalCommand.current?'checkSubmission':'requestRemoval')}</Button></div></form></Dialog.Content></Dialog.Portal></Dialog.Root>
    <dialog ref={photoDialog} aria-label={t('photoHeading')} className="max-w-[90vw] rounded-xl bg-background p-4 text-foreground backdrop:bg-black/70"><Button className="min-h-11" onClick={()=>photoDialog.current?.close()}>{t('cancelPhoto')}</Button>{enlarged&&<img src={'/api/attendance/photo/'+enlarged} alt={t('photoHeading')} className="mt-3 max-h-[75vh] max-w-full"/>}</dialog>
  </div>;
}
