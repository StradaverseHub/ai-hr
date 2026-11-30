import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {ModuleKind,transpileModule} from 'typescript';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {LocationCaptureError} from '../mobile/lib/errors';
import {ClockLocationCommand} from '../lib/mobile-api/contract';
function fixture(){
  const state={currentState:'active'};
  const permission={status:'granted',canAskAgain:true,ios:{accuracy:'full'},android:{accuracy:'fine'}};
  const fix={timestamp:Date.now(),mocked:false,coords:{latitude:3,longitude:101,accuracy:5}};
  const location={getForegroundPermissionsAsync:vi.fn(async()=>permission),requestForegroundPermissionsAsync:vi.fn(async()=>permission),hasServicesEnabledAsync:vi.fn(async()=>true),getCurrentPositionAsync:vi.fn(async()=>fix),Accuracy:{High:4}};
  const camera={requestCameraPermissionsAsync:vi.fn(async()=>({granted:true})),launchCameraAsync:vi.fn(async()=>({canceled:true})),CameraType:{front:'front'}};
  const module={exports:{} as {capturePhoto:(assertCurrent?:()=>void)=>Promise<unknown>;capturePosition:(assertCurrent?:()=>void)=>Promise<{lat:number;lng:number;accuracy:number;sampledAt:number;permissionAccuracy:string}>}};
  const code=transpileModule(readFileSync('mobile/lib/capture.ts','utf8'),{compilerOptions:{module:ModuleKind.CommonJS}}).outputText;
  runInNewContext(code,{exports:module.exports,module,Date,setTimeout,clearTimeout,require:(id:string)=>{
    if(id==='expo-location')return location;
    if(id==='expo-image-picker')return camera;
    if(['expo-image-manipulator','expo-file-system','expo-crypto'].includes(id))return {};
    if(id==='react-native')return {AppState:state,Platform:{OS:'android'}};
    if(id==='./i18n')return {t:(key:string)=>key};
    if(id==='./location-permission')return {requestAndroidLocationPermission:(request:()=>Promise<unknown>)=>request()};
    if(id==='./errors')return {LocationCaptureError};
    throw new Error(id);
  }});
  return {capture:module.exports.capturePosition,capturePhoto:module.exports.capturePhoto,camera,location,permission,fix,state};
}
afterEach(()=>vi.useRealTimers());
describe('foreground location quality',()=>{
  it('normalizes the installed iOS SDK fractional-millisecond timestamp to the published command contract',async()=>{
    const f=fixture();f.fix.timestamp=Date.now()-.375;const result=await f.capture();
    expect(f.location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
    expect(result.sampledAt).toBe(Math.trunc(f.fix.timestamp));expect(f.fix.timestamp-result.sampledAt).toBeLessThan(1);
    expect(ClockLocationCommand.safeParse({lat:result.lat,lng:result.lng,accuracy:result.accuracy,sampledAt:result.sampledAt}).success).toBe(true);
  });
  it('distinguishes denied and blocked permission before any position request',async()=>{
    const f=fixture();f.permission.status='denied';
    await expect(f.capture()).rejects.toMatchObject({issue:'permission_denied'});f.permission.canAskAgain=false;
    await expect(f.capture()).rejects.toMatchObject({issue:'permission_blocked'});expect(f.location.getCurrentPositionAsync).not.toHaveBeenCalled();
  });
  it('retains approximate permission as quality metadata without inventing a stricter geofence policy',async()=>{
    const f=fixture();f.permission.ios.accuracy='reduced';
    await expect(f.capture()).resolves.toMatchObject({accuracy:5,permissionAccuracy:'approximate'});
    f.permission.ios.accuracy='full';f.permission.android.accuracy='coarse';
    await expect(f.capture()).resolves.toMatchObject({permissionAccuracy:'approximate'});
  });
  it('preserves only the source facts the OS exposed and never invents iPhone source flags',async()=>{
    const f=fixture();await expect(f.capture()).resolves.toMatchObject({source:{provider:null,mock:false,simulated:null,accessory:null}});
    Reflect.deleteProperty(f.fix,'mocked');await expect(f.capture()).resolves.toMatchObject({source:{provider:null,mock:null,simulated:null,accessory:null}});
  });
  it('reports disabled services and refuses mock-provider evidence',async()=>{
    const f=fixture();f.location.hasServicesEnabledAsync.mockResolvedValueOnce(false);
    await expect(f.capture()).rejects.toMatchObject({issue:'services_disabled'});expect(f.location.getCurrentPositionAsync).not.toHaveBeenCalled();
    f.fix.mocked=true;await expect(f.capture()).rejects.toMatchObject({issue:'mock_location'});
  });
  it('rejects stale, future, invalid and negative-uncertainty fixes',async()=>{
    const f=fixture();f.fix.timestamp=Date.now()-180000;await expect(f.capture()).rejects.toMatchObject({issue:'stale_fix'});
    f.fix.timestamp=Date.now()+180000;await expect(f.capture()).rejects.toMatchObject({issue:'future_fix'});
    f.fix.timestamp=Date.now();f.fix.coords.accuracy=-1;await expect(f.capture()).rejects.toMatchObject({issue:'invalid_fix'});
    f.fix.coords.accuracy=0;f.fix.coords.latitude=91;await expect(f.capture()).rejects.toMatchObject({issue:'invalid_fix'});
    f.fix.coords.latitude=3;f.fix.timestamp=NaN;await expect(f.capture()).rejects.toMatchObject({issue:'invalid_fix'});
  });
  it('checks foreground state again after a delayed native response',async()=>{
    const f=fixture();f.location.getCurrentPositionAsync.mockImplementationOnce(async()=>{f.state.currentState='background';return f.fix;});
    await expect(f.capture()).rejects.toThrow('unlockContinue');
  });
  it('bounds one position request without launching another automatically',async()=>{
    vi.useFakeTimers();const f=fixture();f.location.getCurrentPositionAsync.mockImplementationOnce(()=>new Promise(()=>{}));
    const result=f.capture().catch(error=>error);await vi.advanceTimersByTimeAsync(20001);
    expect(await result).toMatchObject({issue:'unavailable'});expect(f.location.getCurrentPositionAsync).toHaveBeenCalledOnce();
  });
  it('does not start a late position query after a stalled services check has timed out',async()=>{
    vi.useFakeTimers();const f=fixture();let release!:(enabled:boolean)=>void;
    f.location.hasServicesEnabledAsync.mockImplementationOnce(()=>new Promise(resolve=>{release=resolve;}));
    const result=f.capture().catch(error=>error);await vi.advanceTimersByTimeAsync(20001);
    expect(await result).toMatchObject({issue:'unavailable'});release(true);await Promise.resolve();await Promise.resolve();
    expect(f.location.getCurrentPositionAsync).not.toHaveBeenCalled();
  });
});


describe('capture operation owner',()=>{
 it('does not start GPS after a permission dialog invalidates its screen owner',async()=>{
  const f=fixture();let current=true;
  f.location.getForegroundPermissionsAsync.mockResolvedValueOnce({...f.permission,status:"undetermined"});
  f.location.requestForegroundPermissionsAsync.mockImplementationOnce(async()=>{current=false;return f.permission;});
  await expect(f.capture(()=>{if(!current)throw new Error('obsolete');})).rejects.toThrow('obsolete');
  expect(f.location.hasServicesEnabledAsync).not.toHaveBeenCalled();expect(f.location.getCurrentPositionAsync).not.toHaveBeenCalled();
 });
 it('checks the operation again after a delayed location-services query',async()=>{
  const f=fixture();let current=true;f.location.hasServicesEnabledAsync.mockImplementationOnce(async()=>{current=false;return true;});
  await expect(f.capture(()=>{if(!current)throw new Error('obsolete');})).rejects.toMatchObject({issue:'unavailable'});
  expect(f.location.getCurrentPositionAsync).not.toHaveBeenCalled();
 });
 it('does not launch a camera after its permission dialog invalidates the owner',async()=>{
  const f=fixture();let current=true;f.camera.requestCameraPermissionsAsync.mockImplementationOnce(async()=>{current=false;return {granted:true};});
  await expect(f.capturePhoto(()=>{if(!current)throw new Error('obsolete');})).rejects.toThrow('obsolete');
  expect(f.camera.launchCameraAsync).not.toHaveBeenCalled();
 });
});
