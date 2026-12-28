import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import en from '../messages/en.json';
import { todayInKualaLumpur } from '../lib/hr-date';
const clockDate=todayInKualaLumpur();
import { ClockPageClient } from '../app/attendance/clock/clock-client';
import { requestClockRemovalAction } from '../app/attendance/clock/actions';
import * as clockCamera from '../lib/clock-camera';
vi.mock('../app/attendance/clock/actions',()=>({requestClockRemovalAction:vi.fn()}));
vi.mock('../lib/clock-camera',async original=>({...await original<typeof import('../lib/clock-camera')>(),reloadForCamera:vi.fn(()=>false)}));
vi.mock('next/link',()=>({default:({children,...props}:React.ComponentProps<'a'>)=><a {...props}>{children}</a>}));
const initial={clockContext:'a'.repeat(64),date:clockDate,serverNow:clockDate+'T00:00:00Z',workedSeconds:0,clockedIn:false,openSince:null,locationValid:true,locationAvailable:true,geofencingRequired:false,attendancePhotoSetting:'optional',captures:[],legacy:[],shift:{code:'SF',start:'07:00',end:'20:00'}} as unknown as React.ComponentProps<typeof ClockPageClient>['initial'];
let selectedSetting:'required'|'optional'|'not_required';
let geofencingRequired=false,insideAssignedLocation=true;
let currentPlace:unknown;
let serverNow='';
const clock=en.attendance.clock,box=clock.locationBox,cameraText=clock.camera;
let captureRows:typeof initial.captures=[];
let post=vi.fn<(url:string,options?:RequestInit)=>Promise<Response>>();
let lookup=vi.fn<(url:string,options?:RequestInit)=>Promise<Response>>();
let getUserMedia=vi.fn<()=>Promise<MediaStream>>();
const receipt={recordedAt:clockDate+'T01:00:00Z',direction:'in',id:'capture',date:clockDate};
type Setting='required'|'optional'|'not_required';
function mount(setting:Setting='optional',employmentId?:string,props:Partial<React.ComponentProps<typeof ClockPageClient>>={}){
  selectedSetting=setting;
  return render(<NextIntlClientProvider locale="en" messages={en}><ClockPageClient initial={{...initial,captures:captureRows,geofencingRequired,locationValid:!geofencingRequired,attendancePhotoSetting:setting}} shiftName="Semi Flexi" employmentId={employmentId} {...props}/></NextIntlClientProvider>);
}
const byName=(name:string)=>screen.getByRole('button',{name});
const cameraSwitch=()=>screen.getByRole('switch',{name:cameraText.label});
const clockInReady=()=>waitFor(()=>expect(byName(clock.clockIn)).toBeEnabled());
const bodyOf=(call=0)=>post.mock.calls[call][1]!.body as FormData;
const locationFails=(code:number)=>(_ok:PositionCallback,fail?:PositionErrorCallback|null)=>fail?.({code} as GeolocationPositionError);
const getPosition=()=>vi.mocked(navigator.geolocation.getCurrentPosition);
/** The page's own clock runs on by this much; the server's clock does not (that is `serverNow`). */
function letTimePass(){let offset=0;const real=performance.now.bind(performance);vi.spyOn(performance,'now').mockImplementation(()=>real()+offset);return (ms:number)=>{offset+=ms;};}
function hidePage(hidden:boolean){
  Object.defineProperty(document,'visibilityState',{value:hidden?'hidden':'visible',configurable:true});
  act(()=>{document.dispatchEvent(new Event('visibilitychange'));});
}
beforeEach(()=>{
  selectedSetting='optional';geofencingRequired=false;insideAssignedLocation=true;currentPlace={kind:'unavailable'};serverNow=initial.serverNow;captureRows=[];
  window.localStorage.clear();vi.mocked(clockCamera.reloadForCamera).mockReset().mockReturnValue(false);
  Object.defineProperty(window,'isSecureContext',{value:true,configurable:true});
  Object.defineProperty(navigator,'geolocation',{value:{getCurrentPosition:vi.fn((ok)=>ok({coords:{latitude:3,longitude:101,accuracy:10}}))},configurable:true});
  getUserMedia=vi.fn<()=>Promise<MediaStream>>().mockRejectedValue(new DOMException('Denied','NotAllowedError'));
  Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia},configurable:true});
  post=vi.fn<(url:string,options?:RequestInit)=>Promise<Response>>().mockImplementation(async()=>Response.json({receipt}));lookup=vi.fn<(url:string,options?:RequestInit)=>Promise<Response>>().mockImplementation(async()=>Response.json({receipt}));
  vi.stubGlobal('fetch',vi.fn((url:string,options?:RequestInit)=>{
    if(options?.method==='POST')return post(url,options);
    if(url.startsWith('/api/attendance/clock?'))return lookup(url,options);
    if(url==='/api/time')return Promise.resolve(Response.json({serverNow}));
    const located=url.includes('?lat=');
    return Promise.resolve(Response.json({...initial,serverNow,captures:captureRows,attendancePhotoSetting:selectedSetting,geofencingRequired,
      locationValid:!geofencingRequired||located&&insideAssignedLocation,locationAvailable:located,currentPlace:located?currentPlace:{kind:'no_position'}}));
  }));
});
afterEach(()=>{
  cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();
  Reflect.deleteProperty(document,'visibilityState');Reflect.deleteProperty(document,'featurePolicy');Reflect.deleteProperty(navigator,'permissions');
});
/** A wait that proves nothing happened in the meantime, inside React's own scope. */
async function clockInDisabledFor(ms:number){await act(async()=>{await new Promise(resolve=>setTimeout(resolve,ms));});expect(byName(clock.clockIn)).toBeDisabled();}
async function begin(){await waitFor(()=>expect((screen.getByRole('button',{name:en.attendance.clock.clockIn}) as HTMLButtonElement).disabled).toBe(false));fireEvent.click(screen.getByRole('button',{name:en.attendance.clock.clockIn}));}
function allowCamera() {
  const stop = vi.fn(), revoke = vi.fn(), photo = new Blob(['synthetic-camera-frame'], {type: 'image/jpeg'});
  getUserMedia.mockResolvedValue({getTracks: () => [{stop}]} as unknown as MediaStream);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({drawImage: vi.fn()} as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(callback => callback(photo));
  const NativeURL = URL;
  vi.stubGlobal('URL', class extends NativeURL {
    static createObjectURL() { return 'blob:synthetic-camera-frame'; }
    static revokeObjectURL = revoke;
  });
  return {stop, revoke, photo};
}
/** Camera on (by the switch when optional), then Take photo. Nothing is clocked yet. */
async function takeFrame(setting: 'required' | 'optional') {
  if (setting === 'optional') fireEvent.click(cameraSwitch());
  await waitFor(() => expect(document.querySelector('video')).not.toBeNull());
  Object.defineProperties(document.querySelector('video')!, {videoWidth: {value: 640}, videoHeight: {value: 480}});
  fireEvent.click(screen.getByRole('button', {name: en.attendance.clock.takePhoto}));
  await screen.findByAltText(en.attendance.clock.photoReview);
}
describe('Web Clocking optional camera and uncertain commands',()=>{
  it('does not repeat a stale Home clock-in after the canonical read is already clocked in',async()=>{
    selectedSetting='not_required';const saved=vi.fn();
    const stale={...initial,attendancePhotoSetting:'not_required' as const,clockedIn:true,openSince:initial.serverNow};
    vi.mocked(fetch).mockImplementation(async(url)=>String(url)==='/api/time'?Response.json({serverNow:initial.serverNow}):Response.json(stale));
    render(<NextIntlClientProvider locale="en" messages={en}><ClockPageClient initial={{...initial,attendancePhotoSetting:'not_required'}} shiftName={null} employmentId="own" embedded initialAction="in" onSaved={saved}/></NextIntlClientProvider>);
    await screen.findByText(en.attendance.clock.conflict);expect(post).not.toHaveBeenCalled();expect(saved).not.toHaveBeenCalled();
  });
  it('starts one embedded explicit intent and reports only the confirmed selected receipt',async()=>{
    selectedSetting='not_required';const saved=vi.fn(),busy=vi.fn(),employmentId='f554c043-bdd1-4ba4-a2aa-11ca98719828';
    render(<NextIntlClientProvider locale="en" messages={en}><ClockPageClient initial={{...initial,attendancePhotoSetting:'not_required'}} shiftName={null} employmentId={employmentId} embedded initialAction="in" onSaved={saved} onBusyChange={busy}/></NextIntlClientProvider>);
    await waitFor(()=>expect(saved).toHaveBeenCalledWith({recordedAt:receipt.recordedAt,direction:'in'}));expect(post).toHaveBeenCalledTimes(1);
    expect((post.mock.calls[0][1]!.body as FormData).get('employmentId')).toBe(employmentId);expect(screen.queryByRole('heading',{name:en.attendance.clock.todayLog})).toBeNull();expect(getUserMedia).not.toHaveBeenCalled();
  });
  it('preserves the selected employment through refresh, submission and uncertain receipt recovery',async()=>{
    const employmentId='f554c043-bdd1-4ba4-a2aa-11ca98719828';
    post.mockRejectedValueOnce(new TypeError('Response lost'));
    mount('not_required',employmentId);await begin();
    await screen.findByText(en.attendance.clock.pendingCommand);
    const body=post.mock.calls[0][1]!.body as FormData;
    expect(body.get('employmentId')).toBe(employmentId);expect(body.get('clockContext')).toBe(initial.clockContext);
    const refreshes=vi.mocked(fetch).mock.calls.map(([url])=>String(url)).filter(url=>url.startsWith('/api/attendance/today'));
    expect(refreshes.length).toBeGreaterThan(0);
    for(const url of refreshes)expect(new URL(url,'http://localhost').searchParams.get('employmentId')).toBe(employmentId);
    fireEvent.click(screen.getByRole('button',{name:en.attendance.clock.checkSubmission}));
    await waitFor(()=>expect(lookup).toHaveBeenCalledTimes(1));
    const query=new URL(lookup.mock.calls[0][0],'http://localhost').searchParams;
    expect(query.get('employmentId')).toBe(employmentId);expect(query.get('requestId')).toBe(body.get('requestId'));
    await waitFor(()=>expect(screen.queryByText(en.attendance.clock.pendingCommand)).toBeNull());expect(post).toHaveBeenCalledTimes(1);
  });
  it.each(['optional', 'not_required'] as const)('does not promise photo capture when the setting is %s', setting => {
    mount(setting);
    expect(screen.getByText(clock.serverTimeNote)).toBeInTheDocument();
    expect(screen.queryByText(clock.photoHelper)).toBeNull();
  });
  it.each(['required', 'optional'] as const)('reviews a granted %s camera frame before submitting its photo and showing the server time', async setting => {
    const {stop, revoke} = allowCamera(); mount(setting); await takeFrame(setting);
    expect(stop).toHaveBeenCalledTimes(1); expect(post).not.toHaveBeenCalled();
    await begin();
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(bodyOf().get('action')).toBe('in');
    expect(bodyOf().get('photo')).toMatchObject({type: 'image/jpeg', size: new Blob(['synthetic-camera-frame']).size});
    expect(await screen.findByText(clock.savedIn.replace('{time}', '09:00:00'))).toHaveAttribute('role', 'status');
    expect(screen.queryByText(clock.pendingCommand)).toBeNull();
    await waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:synthetic-camera-frame'));
    // Saved: the camera is closed and the next clocking needs its own photo.
    expect(await screen.findByText(cameraText.pausedSaved)).toBeVisible();
    expect(byName(clock.clockOut)).toBeDisabled(); expect(getUserMedia).toHaveBeenCalledTimes(1);
  });
  it('takes the photo before a direction is chosen, so the same photo can clock out', async () => {
    allowCamera(); mount('required'); await takeFrame('required');
    await waitFor(() => expect(byName(clock.clockOut)).toBeEnabled()); fireEvent.click(byName(clock.clockOut));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(bodyOf().get('action')).toBe('out'); expect(bodyOf().has('photo')).toBe(true);
  });
  it('retains the exact captured photo body after an uncertain response and a missing receipt', async () => {
    allowCamera(); post.mockRejectedValueOnce(new TypeError('Photo response lost'));
    lookup.mockResolvedValueOnce(Response.json({error: 'notFound'}, {status: 404}));
    mount(); await takeFrame('optional'); await begin();
    await screen.findByText(en.attendance.clock.pendingCommand);
    const original = post.mock.calls[0][1]!.body as FormData, originalPhoto = original.get('photo');
    expect(originalPhoto).not.toBeNull();
    expect(screen.getByRole('button', {name: en.attendance.clock.retakePhoto})).toBeDisabled();
    expect(cameraSwitch()).toBeDisabled();
    fireEvent.click(screen.getByRole('button', {name: en.attendance.clock.checkSubmission}));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(post.mock.calls[1][1]!.body).toBe(original);
    expect((post.mock.calls[1][1]!.body as FormData).get('photo')).toBe(originalPhoto);
    await waitFor(() => expect(screen.queryByText(en.attendance.clock.pendingCommand)).toBeNull());
  });
  it('starts with an optional camera off, clocks without a photo and never asks for the camera',async()=>{
    mount();expect(cameraSwitch()).toHaveAttribute('aria-checked','false');expect(screen.getByText(cameraText.offText)).toBeVisible();
    expect(byName(clock.takePhoto)).toBeDisabled();
    await begin();await waitFor(()=>expect(post).toHaveBeenCalledTimes(1));
    expect(bodyOf().has('photo')).toBe(false);expect(getUserMedia).not.toHaveBeenCalled();
    await screen.findByText('Clocked in at 09:00:00');
  });
  it('holds the clock buttons while an optional camera is on without a photo, and frees them when it is switched off',async()=>{
    const {stop}=allowCamera();mount();await clockInReady();fireEvent.click(cameraSwitch());
    expect(cameraSwitch()).toHaveAttribute('aria-checked','true');
    await waitFor(()=>expect(document.querySelector('video')).not.toBeNull());
    expect(byName(clock.clockIn)).toBeDisabled();expect(byName(clock.clockOut)).toBeDisabled();expect(screen.getByText(cameraText.hintOptional)).toBeVisible();
    fireEvent.click(byName(clock.clockIn));expect(post).not.toHaveBeenCalled();
    fireEvent.click(cameraSwitch());expect(stop).toHaveBeenCalledTimes(1);expect(document.querySelector('video')).toBeNull();
    await begin();await waitFor(()=>expect(post).toHaveBeenCalledTimes(1));expect(bodyOf().has('photo')).toBe(false);
  });
  it('discards a photo already taken when the camera is switched off',async()=>{
    allowCamera();mount();await takeFrame('optional');fireEvent.click(cameraSwitch());
    expect(screen.queryByAltText(clock.photoReview)).toBeNull();
    await begin();await waitFor(()=>expect(post).toHaveBeenCalledTimes(1));expect(bodyOf().has('photo')).toBe(false);
  });
  it('locks a required camera on and explains why',async()=>{
    allowCamera();mount('required');
    expect(cameraSwitch()).toHaveAttribute('aria-checked','true');expect(cameraSwitch()).toBeDisabled();expect(screen.getByText(cameraText.required)).toBeVisible();
    // Opens by itself, once.
    await waitFor(()=>expect(document.querySelector('video')).not.toBeNull());expect(getUserMedia).toHaveBeenCalledTimes(1);
    fireEvent.click(cameraSwitch());expect(cameraSwitch()).toHaveAttribute('aria-checked','true');expect(document.querySelector('video')).not.toBeNull();
    expect(byName(clock.clockIn)).toBeDisabled();
  });
  it('remembers the last optional choice on this device for one employment only',async()=>{
    allowCamera();const first=mount();fireEvent.click(cameraSwitch());await waitFor(()=>expect(document.querySelector('video')).not.toBeNull());first.unmount();
    const second=mount();await waitFor(()=>expect(cameraSwitch()).toHaveAttribute('aria-checked','true'));second.unmount();
    const other=mount('optional',undefined,{initial:{...initial,clockContext:'b'.repeat(64)}});
    await clockInReady();expect(cameraSwitch()).toHaveAttribute('aria-checked','false');other.unmount();
    mount();await waitFor(()=>expect(cameraSwitch()).toHaveAttribute('aria-checked','true'));fireEvent.click(cameraSwitch());cleanup();
    mount();await clockInReady();expect(cameraSwitch()).toHaveAttribute('aria-checked','false');
  });
  it('starts off, and still switches, when the browser refuses storage',async()=>{
    vi.spyOn(Storage.prototype,'getItem').mockImplementation(()=>{throw new DOMException('Refused','SecurityError');});
    vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw new DOMException('Refused','SecurityError');});
    allowCamera();mount();await clockInReady();expect(cameraSwitch()).toHaveAttribute('aria-checked','false');
    fireEvent.click(cameraSwitch());await waitFor(()=>expect(document.querySelector('video')).not.toBeNull());
  });
  it('explains a denied optional camera and clocks once it is switched off',async()=>{
    mount();fireEvent.click(cameraSwitch());
    expect(await screen.findByText(clock.cameraDenied)).toBeVisible();expect(screen.getByText(cameraText.helpOptional)).toBeVisible();
    expect(byName(clock.clockIn)).toBeDisabled();
    fireEvent.click(cameraSwitch());await begin();await waitFor(()=>expect(post).toHaveBeenCalledTimes(1));expect(bodyOf().has('photo')).toBe(false);
  });
  it('opens a denied camera again after the permission changes',async()=>{
    mount();fireEvent.click(cameraSwitch());await screen.findByText(clock.cameraDenied);
    allowCamera();fireEvent.click(byName(clock.retryCamera));
    await waitFor(()=>expect(document.querySelector('video')).not.toBeNull());expect(post).not.toHaveBeenCalled();
  });
  it.each([['NotReadableError','cameraBusy'],['NotFoundError','cameraUnavailable']] as const)('names a %s camera problem',async(name,key)=>{
    getUserMedia.mockRejectedValue(new DOMException('Fictional',name));mount();fireEvent.click(cameraSwitch());
    expect(await screen.findByText(clock[key])).toBeVisible();expect(byName(clock.retryCamera)).toBeEnabled();
  });
  it('switches off while permission is unresolved and stops a camera granted too late',async()=>{
    let grant!:(stream:MediaStream)=>void;
    getUserMedia.mockImplementation(()=>new Promise(resolve=>{grant=resolve;}));
    mount();fireEvent.click(cameraSwitch());await screen.findByText(cameraText.starting);fireEvent.click(cameraSwitch());
    const stop=vi.fn();await act(async()=>{grant({getTracks:()=>[{stop}]} as unknown as MediaStream);});
    expect(stop).toHaveBeenCalledTimes(1);expect(document.querySelector('video')).toBeNull();
    await begin();await waitFor(()=>expect(post).toHaveBeenCalledTimes(1));expect(bodyOf().has('photo')).toBe(false);
  });
  it('shows no late camera error after the camera was switched off',async()=>{
    let reject!:(reason:Error)=>void;
    getUserMedia.mockImplementation(()=>new Promise((_,no)=>{reject=no;}));
    mount();fireEvent.click(cameraSwitch());await screen.findByText(cameraText.starting);fireEvent.click(cameraSwitch());
    await act(async()=>{reject(new DOMException('Late denial','NotAllowedError'));});
    await clockInReady();expect(screen.queryByText(clock.cameraDenied)).toBeNull();expect(post).not.toHaveBeenCalled();
  });
  it.each([
    ['the page is hidden',()=>hidePage(true),'pausedHidden'],
    ['the page is left',()=>{act(()=>{window.dispatchEvent(new Event('pagehide'));});},'pausedHidden'],
  ] as const)('closes the camera when %s and waits to be asked again',async(_name,leave,message)=>{
    const {stop}=allowCamera();mount('required');await waitFor(()=>expect(document.querySelector('video')).not.toBeNull());
    leave();expect(stop).toHaveBeenCalledTimes(1);expect(document.querySelector('video')).toBeNull();expect(screen.getByText(cameraText[message])).toBeVisible();
    hidePage(false);await clockInDisabledFor(60);expect(getUserMedia).toHaveBeenCalledTimes(1);
    fireEvent.click(byName(cameraText.turnOn));await waitFor(()=>expect(document.querySelector('video')).not.toBeNull());expect(getUserMedia).toHaveBeenCalledTimes(2);
  });
  it('closes the camera when the page goes away',async()=>{
    const {stop}=allowCamera(),view=mount('required');await waitFor(()=>expect(document.querySelector('video')).not.toBeNull());
    view.unmount();expect(stop).toHaveBeenCalledTimes(1);
  });
  it('closes a camera nobody has used for two minutes',async()=>{
    const pass=letTimePass(),{stop}=allowCamera();getUserMedia.mockImplementation(async()=>{pass(110_000);return {getTracks:()=>[{stop}]} as unknown as MediaStream;});mount('required');await waitFor(()=>expect(document.querySelector('video')).not.toBeNull());
    // The picture is drawn before React runs the effect that starts the two minutes. Time that passed in between would not count.
    await act(async()=>{});
    await clockInDisabledFor(1100);expect(stop).not.toHaveBeenCalled();
    pass(11_000);await screen.findByText(cameraText.pausedIdle,{},{timeout:3000});expect(stop).toHaveBeenCalledTimes(1);expect(document.querySelector('video')).toBeNull();
  });
  it('never sends a photo older than two minutes',async()=>{
    const pass=letTimePass();allowCamera();mount('required');await takeFrame('required');await clockInReady();
    pass(121_000);fireEvent.click(byName(clock.clockIn));
    expect(await screen.findByText(cameraText.pausedStale)).toBeVisible();expect(screen.queryByAltText(clock.photoReview)).toBeNull();
    expect(byName(clock.clockIn)).toBeDisabled();expect(post).not.toHaveBeenCalled();
  });
  it('sees that a photo is old after the device slept, when only the server clock moved on',async()=>{
    allowCamera();mount('required');await takeFrame('required');await clockInReady();
    serverNow=clockDate+'T00:03:00Z';fireEvent.click(byName(clock.clockIn));
    expect(await screen.findByText(cameraText.pausedStale)).toBeVisible();expect(post).not.toHaveBeenCalled();
  });
  it('sends the kept request unchanged even when its photo is by then more than two minutes old',async()=>{
    const pass=letTimePass();allowCamera();post.mockRejectedValueOnce(new TypeError('Photo response lost'));
    lookup.mockResolvedValueOnce(Response.json({error:'notFound'},{status:404}));
    mount();await takeFrame('optional');await begin();await screen.findByText(clock.pendingCommand);const original=bodyOf();
    pass(600_000);fireEvent.click(byName(clock.checkSubmission));
    await waitFor(()=>expect(post).toHaveBeenCalledTimes(2));expect(post.mock.calls[1][1]!.body).toBe(original);expect(original.has('photo')).toBe(true);
  });
  it('never opens a camera for Not Required',async()=>{
    mount('not_required');await begin();await waitFor(()=>expect(post).toHaveBeenCalledTimes(1));expect(getUserMedia).not.toHaveBeenCalled();
  });
  it('checks the accepted receipt after a 500 and never posts a second clocking',async()=>{
    post.mockResolvedValueOnce(new Response('Unknown',{status:500}));mount('not_required');await begin();
    await screen.findByText(en.attendance.clock.pendingCommand);
    expect((screen.getByRole('button',{name:en.attendance.clock.clockOut}) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button',{name:en.attendance.clock.checkSubmission}));
    await waitFor(()=>expect(lookup).toHaveBeenCalledTimes(1));
    await waitFor(()=>expect(screen.queryByText(en.attendance.clock.pendingCommand)).toBeNull());expect(post).toHaveBeenCalledTimes(1);
  });
  it('reposts the identical FormData only when the receipt is not yet found',async()=>{
    post.mockRejectedValueOnce(new TypeError('Network lost'));lookup.mockResolvedValueOnce(Response.json({error:'notFound'},{status:404}));
    mount();await begin();await screen.findByText(en.attendance.clock.pendingCommand);
    const original=post.mock.calls[0][1]!.body;
    // Nothing on the page may change what is waiting to be checked.
    expect(cameraSwitch()).toBeDisabled();expect(byName(box.checkAgain)).toBeDisabled();
    fireEvent.click(screen.getByRole('button',{name:en.attendance.clock.checkSubmission}));await waitFor(()=>expect(post).toHaveBeenCalledTimes(2));
    expect(post.mock.calls[1][1]!.body).toBe(original);
  });
  it('retains the original command after a retry refusal while its earlier response is uncertain',async()=>{
    post.mockRejectedValueOnce(new TypeError('Response lost')).mockResolvedValueOnce(Response.json({error:'origin'},{status:403}));
    lookup.mockResolvedValueOnce(Response.json({error:'notFound'},{status:404}));
    mount('not_required');await begin();await screen.findByText(en.attendance.clock.pendingCommand);
    const original=post.mock.calls[0][1]!.body;
    fireEvent.click(screen.getByRole('button',{name:en.attendance.clock.checkSubmission}));await screen.findByText(en.attendance.clock.origin);
    expect(screen.getByText(en.attendance.clock.pendingCommand)).toBeTruthy();expect(post.mock.calls[1][1]!.body).toBe(original);
    expect((screen.getByRole('button',{name:en.attendance.clock.clockOut}) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button',{name:en.attendance.clock.checkSubmission}));
    await waitFor(()=>expect(screen.queryByText(en.attendance.clock.pendingCommand)).toBeNull());expect(post).toHaveBeenCalledTimes(2);
  });
  it('retains an uncertain request across authentication expiry and offers sign-in in another tab',async()=>{
    post.mockResolvedValueOnce(Response.json({error:'authentication'},{status:401}));mount('not_required');await begin();
    const signIn=await screen.findByRole('link',{name:en.attendance.clock.signInAgain});expect(signIn.getAttribute('target')).toBe('_blank');
    fireEvent.click(screen.getByRole('button',{name:en.attendance.clock.checkSubmission}));await waitFor(()=>expect(lookup).toHaveBeenCalledTimes(1));expect(post).toHaveBeenCalledTimes(1);
  });
  it('keeps the original uncertain command when a different account tries to retry',async()=>{post.mockRejectedValueOnce(new TypeError('Network lost')).mockResolvedValueOnce(Response.json({error:'accountChanged'},{status:409}));lookup.mockResolvedValueOnce(Response.json({error:'notFound'},{status:404}));mount('not_required');await begin();await screen.findByText(en.attendance.clock.pendingCommand);const original=post.mock.calls[0][1]!.body;fireEvent.click(screen.getByRole('button',{name:en.attendance.clock.checkSubmission}));await screen.findByText(en.attendance.clock.accountChanged);expect(screen.getByText(en.attendance.clock.pendingCommand)).toBeTruthy();expect(post.mock.calls[1][1]!.body).toBe(original);expect((original as FormData).get('clockContext')).toBe(initial.clockContext);});
  it('clocks without fabricated coordinates after GPS denial when geofencing is off',async()=>{mount('not_required');await begin();await waitFor(()=>expect(post).toHaveBeenCalledTimes(1));post.mockClear();vi.mocked(navigator.geolocation.getCurrentPosition).mockImplementationOnce((_ok,fail)=>fail?.({code:1} as GeolocationPositionError));await begin();await waitFor(()=>expect(post).toHaveBeenCalledTimes(1));const body=post.mock.calls[0][1]!.body as FormData;expect(body.has('lat')).toBe(false);expect(body.has('lng')).toBe(false);expect(body.has('accuracy')).toBe(false);expect(screen.queryByText(en.attendance.clock.locationDenied)).toBeNull();});
  it('still refuses missing GPS when the freshly read setting requires geofencing',async()=>{mount('not_required');await begin();await waitFor(()=>expect(post).toHaveBeenCalledTimes(1));post.mockClear();geofencingRequired=true;vi.mocked(navigator.geolocation.getCurrentPosition).mockImplementationOnce((_ok,fail)=>fail?.({code:1} as GeolocationPositionError));await begin();await screen.findByText(box.deniedTitle);expect(byName(clock.clockIn)).toBeDisabled();expect(post).not.toHaveBeenCalled();expect(screen.queryByText(en.attendance.clock.pendingCommand)).toBeNull();});
  it('gives a refused required camera no way round the photo',async()=>{
    mount('required');expect(await screen.findByText(clock.cameraDenied)).toBeVisible();
    expect(screen.getByText(cameraText.helpRequired)).toBeVisible();
    expect(cameraSwitch()).toBeDisabled();expect(byName(clock.clockIn)).toBeDisabled();expect(screen.queryByRole('button',{name:clock.skipPhoto})).toBeNull();
    fireEvent.click(byName(clock.clockIn));expect(post).not.toHaveBeenCalled();
  });
});

describe('the location box (73490540)',()=>{
  const state=()=>document.querySelector('[data-location-state]')!.getAttribute('data-location-state');
  it('fills in by itself with the place name, coordinates, accuracy and time of the check',async()=>{
    currentPlace={kind:'inside',name:'Fictional Office, Klang'};serverNow=clockDate+'T00:00:30Z';
    getPosition().mockImplementation(ok=>ok({coords:{latitude:3.1390123,longitude:101.6869456,accuracy:18.4}} as GeolocationPosition));
    mount('not_required');
    expect(await screen.findByText('Fictional Office, Klang')).toBeVisible();expect(screen.getByText(box.detected)).toBeVisible();
    expect(screen.getByText('Latitude 3.13901 · Longitude 101.68695 · accurate to 18 m · checked at 08:00')).toBeVisible();
    expect(screen.queryByRole('button',{name:'Check location'})).toBeNull();
  });
  it('says how far the nearest named location is, or that there is no name',async()=>{
    currentPlace={kind:'near',name:'Fictional Office, Klang',distanceM:320};const near=mount('not_required');
    expect(await screen.findByText('About 320 m from Fictional Office, Klang')).toBeVisible();near.unmount();
    currentPlace={kind:'unavailable'};const far=mount('not_required');expect(await screen.findByText(box.nameUnavailable)).toBeVisible();far.unmount();
    // A response from before this change carries no place at all.
    currentPlace=undefined;mount('not_required');expect(await screen.findByText(box.nameUnavailable)).toBeVisible();await clockInReady();
  });
  it('checks again on request and keeps the box while it does',async()=>{
    mount('not_required');await clockInReady();const before=getPosition().mock.calls.length;let answer!:PositionCallback;
    getPosition().mockImplementationOnce(ok=>{answer=ok;});
    fireEvent.click(byName(box.checkAgain));expect(state()).toBe('checking');expect(screen.getByText(box.checkingTitle)).toBeVisible();expect(byName(box.checkAgain)).toBeDisabled();
    // Without geofencing a clocking does not wait for the check.
    expect(byName(clock.clockIn)).toBeEnabled();
    currentPlace={kind:'inside',name:'Fictional Warehouse, Ipoh'};act(()=>answer({coords:{latitude:4,longitude:101,accuracy:5}} as GeolocationPosition));
    expect(await screen.findByText('Fictional Warehouse, Ipoh')).toBeVisible();expect(getPosition().mock.calls.length).toBe(before+1);
  });
  const FAILURES=[['denied',1],['unavailable',2],['timeout',3]] as const;
  it.each(FAILURES)('explains a %s location and still clocks when geofencing is off',async(key,code)=>{
    getPosition().mockImplementation(locationFails(code));mount('not_required');
    expect(await screen.findByText(box[`${key}Title`])).toBeVisible();expect(screen.getByText(box[key])).toBeVisible();expect(screen.getByText(box[`${key}Help`])).toBeVisible();
    expect(screen.getByText(box.geofenceOff)).toBeVisible();expect(screen.queryByRole('alert')).toBeNull();
    await begin();await waitFor(()=>expect(post).toHaveBeenCalledTimes(1));
    expect(bodyOf().get('locationStatus')).toBe(key);expect(bodyOf().has('lat')).toBe(false);
  });
  it.each(FAILURES)('holds both buttons on a %s location when geofencing is on, until a check succeeds',async(key,code)=>{
    geofencingRequired=true;getPosition().mockImplementation(locationFails(code));mount('not_required');
    expect(await screen.findByText(box[`${key}Title`])).toBeVisible();expect(within(screen.getByRole('alert')).getByText(box.geofenceBlocked)).toBeVisible();
    await clockInDisabledFor(60);expect(byName(clock.clockOut)).toBeDisabled();
    getPosition().mockImplementation(ok=>ok({coords:{latitude:3,longitude:101,accuracy:10}} as GeolocationPosition));
    fireEvent.click(byName(box.checkAgain));await clockInReady();expect(screen.queryByRole('alert')).toBeNull();expect(screen.getByText(clock.withinLocation)).toBeVisible();
  });
  it('says when the browser cannot give a location at all',async()=>{
    Object.defineProperty(navigator,'geolocation',{value:undefined,configurable:true});mount('not_required');
    expect(await screen.findByText(box.unsupportedTitle)).toBeVisible();await begin();await waitFor(()=>expect(post).toHaveBeenCalledTimes(1));expect(bodyOf().get('locationStatus')).toBe('unsupported');
  });
  it('lets the geofence decide, whatever the place name says',async()=>{
    geofencingRequired=true;insideAssignedLocation=false;currentPlace={kind:'inside',name:'Fictional Office, Klang'};mount('not_required');
    expect(await screen.findByText('Fictional Office, Klang')).toBeVisible();
    const alert=within(screen.getByRole('alert'));expect(alert.getByText(clock.outsideLocation)).toBeVisible();expect(alert.getByText(box.geofenceOutside)).toBeVisible();
    expect(byName(clock.clockIn)).toBeDisabled();
  });
  it('checks by itself when the browser reports that location was allowed',async()=>{
    const permission=Object.assign(new EventTarget(),{state:'denied'});
    Object.defineProperty(navigator,'permissions',{value:{query:vi.fn(async()=>permission)},configurable:true});
    getPosition().mockImplementation(locationFails(1));mount('not_required');await screen.findByText(box.deniedTitle);
    getPosition().mockImplementation(ok=>ok({coords:{latitude:3,longitude:101,accuracy:10}} as GeolocationPosition));
    permission.state='granted';act(()=>{permission.dispatchEvent(new Event('change'));});
    expect(await screen.findByText(box.detected)).toBeVisible();
  });
  it.each([[50_000,true],[61_000,false]] as const)('without geofencing, uses a position %i ms old when the last read fails: %s',async(age,used)=>{
    const pass=letTimePass();mount('not_required');await screen.findByText(box.detected);await clockInReady();
    getPosition().mockImplementation(locationFails(3));pass(age);await begin();await waitFor(()=>expect(post).toHaveBeenCalledTimes(1));
    expect(bodyOf().get('locationStatus')).toBe(used?'recorded':'timeout');expect(bodyOf().get('lat')).toBe(used?'3':null);expect(bodyOf().get('accuracy')).toBe(used?'10':null);
  });
  it('without geofencing, records a refusal as a refusal although a position is seconds old',async()=>{
    mount('not_required');await screen.findByText(box.detected);await clockInReady();
    getPosition().mockImplementation(locationFails(1));await begin();await waitFor(()=>expect(post).toHaveBeenCalledTimes(1));
    expect(bodyOf().get('locationStatus')).toBe('denied');expect(bodyOf().has('lat')).toBe(false);
  });
  it('with geofencing, never uses an earlier position',async()=>{
    geofencingRequired=true;mount('not_required');await clockInReady();
    getPosition().mockImplementation(locationFails(3));fireEvent.click(byName(clock.clockIn));
    expect(await screen.findByText(box.timeoutTitle)).toBeVisible();expect(post).not.toHaveBeenCalled();expect(byName(clock.clockIn)).toBeDisabled();
  });
});

describe('the clocking window on Home follows the same rules (73490540)',()=>{
  const employmentId='f554c043-bdd1-4ba4-a2aa-11ca98719828',home={embedded:true,initialAction:'in' as const};
  it('sends the chosen direction at once with an optional camera off',async()=>{
    const saved=vi.fn();mount('optional',employmentId,{...home,onSaved:saved});
    await waitFor(()=>expect(saved).toHaveBeenCalledTimes(1));expect(post).toHaveBeenCalledTimes(1);expect(bodyOf().get('action')).toBe('in');expect(bodyOf().has('photo')).toBe(false);
  });
  it('waits for the photo when the camera is required, then sends once',async()=>{
    allowCamera();const saved=vi.fn();mount('required',employmentId,{...home,onSaved:saved});
    await waitFor(()=>expect(document.querySelector('video')).not.toBeNull());await clockInDisabledFor(60);expect(post).not.toHaveBeenCalled();
    await takeFrame('required');await waitFor(()=>expect(saved).toHaveBeenCalledTimes(1));expect(post).toHaveBeenCalledTimes(1);expect(bodyOf().has('photo')).toBe(true);
  });
  it('does not clock by itself because the camera was switched off',async()=>{
    allowCamera();window.localStorage.clear();clockCamera.saveCameraPreference(initial.clockContext,true);mount('optional',employmentId,home);
    await waitFor(()=>expect(document.querySelector('video')).not.toBeNull());fireEvent.click(cameraSwitch());await clockInReady();
    await new Promise(resolve=>setTimeout(resolve,60));expect(post).not.toHaveBeenCalled();
    fireEvent.click(byName(clock.clockIn));await waitFor(()=>expect(post).toHaveBeenCalledTimes(1));expect(bodyOf().has('photo')).toBe(false);
  });
  const refuseCamera=()=>Object.defineProperty(document,'featurePolicy',{value:{allowsFeature:(name:string)=>name!=='camera'},configurable:true});
  it('sends the employee to Web Clocking when this page may not open a camera',async()=>{
    refuseCamera();mount('required',employmentId,home);
    expect(await screen.findByText(cameraText.blocked)).toBeVisible();expect(getUserMedia).not.toHaveBeenCalled();expect(clockCamera.reloadForCamera).not.toHaveBeenCalled();
    expect(screen.getByRole('link',{name:cameraText.openWebClocking})).toHaveAttribute('href','/attendance/clock?employmentId='+employmentId);
  });
  it('loads Web Clocking once more when it was reached by an in-app link, and shows the way when that did not help',async()=>{
    refuseCamera();vi.mocked(clockCamera.reloadForCamera).mockReturnValueOnce(true);const first=mount('required');
    await waitFor(()=>expect(clockCamera.reloadForCamera).toHaveBeenCalledTimes(1));expect(screen.getByText(cameraText.starting)).toBeVisible();first.unmount();
    mount('required');expect(await screen.findByText(cameraText.blocked)).toBeVisible();expect(screen.getByRole('link',{name:cameraText.openWebClocking})).toHaveAttribute('href','/attendance/clock');
  });
});

const captureRow=(overrides:Partial<typeof initial.captures[number]>={}):typeof initial.captures[number]=>({
  id:'capture-a',requestId:'request-a',direction:'in',date:clockDate,recordedAt:clockDate+'T01:00:00Z',
  deviceId:null,lat:null,lng:null,accuracyM:null,locationStatus:null,geofencingRequired:false,locationName:null,
  punchId:'punch-a',removalRequested:false,removalBlocked:false,photoAvailable:false,purgedAt:undefined,photoDigest:undefined,...overrides,
} as typeof initial.captures[number]);
const loggedRow=()=>within(within(screen.getByRole('table',{name:clock.todayLog})).getAllByRole('row')[1]);
it.each([null,'denied','unavailable','timeout','unsupported'] as const)('shows recorded %s location evidence separately from geofencing policy',async status=>{
  captureRows=[captureRow({locationStatus:status})];mount();await clockInReady();
  const row=loggedRow();
  expect(row.getByText(clock.log.noPosition[status??'unknown'])).toBeVisible();
  expect(row.getByText(clock.geofencingNotRequired)).toBeVisible();expect(row.getByText(clock.log.noPhoto)).toBeVisible();
  expect(row.queryByRole('link')).toBeNull();
});
it('renders captured coordinates and accuracy without inventing a historical geofencing policy',async()=>{
  captureRows=[captureRow({lat:3.12,lng:101.6,accuracyM:8,locationStatus:'recorded',geofencingRequired:null})];mount();await clockInReady();
  const row=loggedRow();
  for(const value of ['3.12000','101.60000'])expect(row.getByRole('link',{name:value})).toHaveAttribute('target','_blank');
  expect(row.getByText('Accurate to 8 m')).toBeVisible();
  // A row read before this change has no place: it says so and does not fail.
  expect(row.getByText(box.nameUnavailable)).toBeVisible();
  expect(row.queryByText(clock.geofencingNotRequired)).toBeNull();expect(row.queryByText(clock.geofenceEnforced)).toBeNull();
});
it('shows each clocking with its location name, latitude and longitude in named columns',async()=>{
  const positioned={lat:3.12,lng:101.6,accuracyM:8,locationStatus:'recorded' as const};
  captureRows=[captureRow({...positioned,place:{kind:'inside',name:'Fictional Office, Klang'}}),
    captureRow({...positioned,id:'capture-b',punchId:'punch-b',direction:'out',place:{kind:'near',name:'Fictional Office, Klang',distanceM:320}})];mount();await clockInReady();
  const table=within(screen.getByRole('table',{name:clock.todayLog}));
  expect(table.getAllByRole('columnheader').map(h=>h.textContent)).toEqual(['Photo','Clocking','Location name','Latitude','Longitude','Rule','Actions']);
  const [,first,second]=table.getAllByRole('row');
  expect(within(first).getByText('Fictional Office, Klang')).toBeVisible();expect(first).toHaveTextContent('In · 09:00:00');
  expect(within(second).getByText('About 320 m from Fictional Office, Klang')).toBeVisible();expect(second).toHaveTextContent('Out · 09:00:00');
});
it('blocks both clock intents while reviewing a removal and restores them on cancellation',async()=>{
  captureRows=[captureRow()];mount();
  const clockIn=screen.getByRole('button',{name:en.attendance.clock.clockIn}),clockOut=screen.getByRole('button',{name:en.attendance.clock.clockOut});
  await waitFor(()=>expect(clockIn).toBeEnabled());fireEvent.click(screen.getByRole('button',{name:en.attendance.clock.remove}));
  expect(clockIn).toBeDisabled();expect(clockOut).toBeDisabled();
  expect(within(screen.getByRole('dialog')).getByRole('textbox')).toBeRequired();
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:en.attendance.clock.cancelPhoto}));
  expect(clockIn).toBeEnabled();expect(clockOut).toBeEnabled();expect(post).not.toHaveBeenCalled();
});
it('retains the selected employment in the canonical removal action',async()=>{
  const employmentId='f554c043-bdd1-4ba4-a2aa-11ca98719828';
  vi.mocked(requestClockRemovalAction).mockResolvedValueOnce({ok:true,correctionId:'fictional-request'});
  captureRows=[captureRow()];mount('not_required',employmentId);
  await waitFor(()=>expect(screen.getByRole('button',{name:en.attendance.clock.clockIn})).toBeEnabled());
  fireEvent.click(screen.getByRole('button',{name:en.attendance.clock.remove}));
  const dialog=within(screen.getByRole('dialog'));
  fireEvent.change(dialog.getByRole('textbox'),{target:{value:'Fictional removal remark'}});
  fireEvent.click(dialog.getByRole('button',{name:en.attendance.clock.requestRemoval}));
  await waitFor(()=>expect(requestClockRemovalAction).toHaveBeenCalledWith(expect.objectContaining({employmentId,punchId:'punch-a',clockContext:initial.clockContext,reason:'Fictional removal remark'})));
});
