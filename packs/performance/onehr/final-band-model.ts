import { pmBands,type PMBand } from './model';
import {ORGANISATION_NAME_DEFAULTS} from '../../../lib/organisation-names';

/** The parent-company tier's short name (the BG CEO seat's tier), filled from the organisation names. */
const GROUP=ORGANISATION_NAME_DEFAULTS.en['groupRoot.short'];

export type GroupMode='after'|'replace'|'blend';
export type BandSuggestion<T=PMBand>={band:T|null;tie:[T,T]|null;why:'bg_only'|'group_only'|'group'|'agree'|'halfway'|'blend'};
export const finalBandExplanation:Record<BandSuggestion['why'],string>={bg_only:`only the ${GROUP} call is available`,group_only:`the calibration group call, with no ${GROUP} call`,group:'the calibration group call',agree:'both calls agree',halfway:'halfway between the two calls',blend:'the weighted blend of the two calls'};
/** Source calib_suggest: blend ordinal ranks, never scores or money; an exact half is a human choice. */
export const suggestFinalBand=(bg:PMBand|null,group:PMBand|null,mode:GroupMode,bgWeight=50)=>suggestBand(pmBands,bg,group,mode,bgWeight);
/** The same rule on either axis; `order` runs from the lowest band up. */
export function suggestBand<T extends string>(order:readonly T[],bg:T|null,group:T|null,mode:GroupMode,bgWeight=50):BandSuggestion<T> {
 if(!group)return {band:bg,tie:null,why:'bg_only'};
 if(!bg||mode!=='blend')return {band:group,tie:null,why:bg?'group':'group_only'};
 if(bg===group)return {band:bg,tie:null,why:'agree'};
 const weighted=order.indexOf(bg)*bgWeight+order.indexOf(group)*(100-bgWeight),lo=Math.floor(weighted/100);
 if(weighted%100===50)return {band:null,tie:[order[lo],order[lo+1]],why:'halfway'};
 return {band:order[Math.floor((weighted+50)/100)],tie:null,why:'blend'};
}
