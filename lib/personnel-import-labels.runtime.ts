/** Shared server/CLI label data. Web consumers keep the server-only wrapper. */
import en from '../i18n/filled/en';
import ms from '../i18n/filled/ms';
import zh from '../i18n/filled/zh';
import ta from '../i18n/filled/ta';
import th from '../i18n/filled/th';
import vi from '../i18n/filled/vi';
import type {PersonnelLabelResolver} from './personnel-import-contract';
const catalogs:unknown[]=[en,ms,zh,ta,th,vi];
export const personnelImportLabelResolvers:PersonnelLabelResolver[]=catalogs.map(catalog=>(key,fallback)=>{
  let value:unknown=catalog;
  for(const part of key.split('.'))value=value && typeof value==='object' ? (value as Record<string,unknown>)[part] : undefined;
  return typeof value==='string' ? value : fallback;
});
