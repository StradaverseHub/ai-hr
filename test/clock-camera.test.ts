/** Board 73490540: the browser facts behind the camera switch (lib/clock-camera.ts), with a stand-in browser. */
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {cameraBlockedByDocument,forgetCameraReload,readCameraPreference,reloadForCamera,saveCameraPreference} from '../lib/clock-camera';
const store=()=>{const values=new Map<string,string>();return {getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>{values.set(k,v);},removeItem:(k:string)=>{values.delete(k);}};};
const refusing=()=>{throw new DOMException('Refused','SecurityError');};
let reload=vi.fn();
beforeEach(()=>{reload=vi.fn();vi.stubGlobal('window',{localStorage:store(),sessionStorage:store(),location:{reload}});});
afterEach(()=>vi.unstubAllGlobals());

describe('camera choice',()=>{
 it('is off until chosen, and is kept apart for each person and employment',()=>{
  expect(readCameraPreference('one')).toBe(false);saveCameraPreference('one',true);
  expect(readCameraPreference('one')).toBe(true);expect(readCameraPreference('two')).toBe(false);
  saveCameraPreference('one',false);expect(readCameraPreference('one')).toBe(false);
 });
 it('is off, without failing, when the browser refuses storage',()=>{
  vi.stubGlobal('window',{localStorage:{getItem:refusing,setItem:refusing}});
  expect(()=>saveCameraPreference('one',true)).not.toThrow();expect(readCameraPreference('one')).toBe(false);
 });
});
describe('a page that may not open a camera',()=>{
 it('is known only when the browser says so',()=>{
  vi.stubGlobal('document',{});expect(cameraBlockedByDocument()).toBe(false);
  vi.stubGlobal('document',{featurePolicy:{allowsFeature:(name:string)=>name!=='camera'}});expect(cameraBlockedByDocument()).toBe(true);
  vi.stubGlobal('document',{featurePolicy:{allowsFeature:()=>true}});expect(cameraBlockedByDocument()).toBe(false);
  vi.stubGlobal('document',{featurePolicy:{allowsFeature:refusing}});expect(cameraBlockedByDocument()).toBe(false);
 });
 it('is loaded once more, never in a circle, and again only after the camera was allowed',()=>{
  expect(reloadForCamera()).toBe(true);expect(reloadForCamera()).toBe(false);expect(reload).toHaveBeenCalledTimes(1);
  forgetCameraReload();expect(reloadForCamera()).toBe(true);expect(reload).toHaveBeenCalledTimes(2);
 });
 it('is not loaded again when that could not be remembered',()=>{
  vi.stubGlobal('window',{sessionStorage:{getItem:refusing,setItem:refusing,removeItem:refusing},location:{reload}});
  expect(reloadForCamera()).toBe(false);expect(()=>forgetCameraReload()).not.toThrow();expect(reload).not.toHaveBeenCalled();
 });
});
