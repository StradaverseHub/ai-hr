/** Localisation uses the same descriptor label owner without depending on a Next request in the renderer. */
import {personnelFieldLabel} from './personnel-field-label';
import type {PersonnelFieldDescriptor} from './personnel-field-registry';
const catalogues={en:()=>import('../i18n/filled/en'),ms:()=>import('../i18n/filled/ms'),zh:()=>import('../i18n/filled/zh'),vi:()=>import('../i18n/filled/vi'),ta:()=>import('../i18n/filled/ta'),th:()=>import('../i18n/filled/th')};
export async function employeeMasterFieldLabels(fields:readonly PersonnelFieldDescriptor[],locale:string):Promise<PersonnelFieldDescriptor[]>{
 const load=catalogues[locale as keyof typeof catalogues]??catalogues.en,all=(await load()).default;
 const resolve=(key:string,fallback:string):string=>{let value:unknown=all;for(const part of key.split('.')){if(!value||typeof value!=='object'||Array.isArray(value))return fallback;value=(value as Record<string,unknown>)[part];}return typeof value==='string'?value:fallback;};
 return fields.map(field=>({...field,label:personnelFieldLabel(field,resolve)}));
}
