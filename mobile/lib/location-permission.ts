import { AppState } from 'react-native';
import native from '../modules/aihr-integrity/src/AihrIntegrityModule';
import { SessionChangedError } from './errors';

let active=false;
const updates=new Set<()=>void>();
const interruptions=new Set<()=>void>();
export const permissionPromptActive=()=>active;
export function observePermissionPrompt(listener:()=>void){updates.add(listener);return ()=>{updates.delete(listener);};}
export function observePermissionInterruption(listener:()=>void){interruptions.add(listener);return ()=>{interruptions.delete(listener);};}
function setActive(value:boolean){active=value;updates.forEach(listener=>listener());}

/** Keep the clock screen mounted behind an opaque cover only while the OS owns the permission dialog. */
export async function requestAndroidLocationPermission<T>(request:()=>Promise<T>):Promise<T>{
  if(active)throw new SessionChangedError();
  if(!native?.beginLocationPermission||!native.locationPermissionWindow||!native.endLocationPermission)return request();
  if(!await native.beginLocationPermission())throw new SessionChangedError();
  setActive(true);
  let returned=false;
  try{
    const result=await request();
    // Permission results can precede the host's focus and React Native's active event.
    for(let attempt=0;attempt<20;attempt++){
      const window=await native.locationPermissionWindow();
      if(window==='interrupted')break;
      if(window==='focused'&&AppState.currentState==='active'){returned=true;return result;}
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    throw new SessionChangedError();
  }finally{
    if(!returned)interruptions.forEach(listener=>listener());
    setActive(false);
    await native.endLocationPermission();
  }
}
