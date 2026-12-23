/** Board item 73490540: the browser facts behind the camera switch on Web Clocking. Browser only; never throws. */

const PREFERENCE='aihr.webClocking.camera.',RELOADED='aihr.webClocking.cameraReload';

/** The last On/Off choice on this device for one person's employment. `key` is the page's own clock context (a digest of
 * tenant, user and employment), so a shared device keeps each person's choice apart. No storage means Off. */
export function readCameraPreference(key:string):boolean{
  try{return window.localStorage.getItem(PREFERENCE+key)==='on';}catch{return false;}
}
export function saveCameraPreference(key:string,on:boolean):void{
  try{window.localStorage.setItem(PREFERENCE+key,on?'on':'off');}catch{/* The switch still works for this visit. */}
}

/** The camera is allowed by a response header on Web Clocking's own address only (next.config.ts). Chromium applies the
 * header of the page that was LOADED, so a page reached by an in-app link still carries the earlier page's refusal, and
 * the clocking window on Home always does. Browsers without this check are treated as allowed; they answer when asked. */
export function cameraBlockedByDocument():boolean{
  try{return (document as Document&{featurePolicy?:{allowsFeature?:(feature:string)=>boolean}}).featurePolicy?.allowsFeature?.('camera')===false;}
  catch{return false;}
}
/** Loads the address once more so its own header applies. False when that was already tried or cannot be remembered, so
 * it never repeats. */
export function reloadForCamera():boolean{
  try{
    if(window.sessionStorage.getItem(RELOADED))return false;
    window.sessionStorage.setItem(RELOADED,'1');
  }catch{return false;}
  window.location.reload();
  return true;
}
/** The camera is allowed here: a later in-app visit may reload once again. */
export function forgetCameraReload():void{
  try{window.sessionStorage.removeItem(RELOADED);}catch{/* Nothing was remembered. */}
}
