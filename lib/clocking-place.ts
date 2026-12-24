/** Board item 73490540: the NAME shown beside a clocking position. Display only. The geofence decision has its own owner
 * (lib/geofence-assessment.ts) and never reads this result, and nothing here is stored. The names come only from the
 * company's own clocking locations; no outside map service is asked. */
export type ClockingSite=Readonly<{id:string;name:string;lat:number;lng:number;radiusM:number|null}>;
export type ClockingPlace=
  |Readonly<{kind:'inside';name:string}>
  |Readonly<{kind:'near';name:string;distanceM:number}>
  |Readonly<{kind:'unavailable'}>
  |Readonly<{kind:'no_position'}>;

/** Beyond this distance a location is not mentioned. */
export const NEAR_CLOCKING_LOCATION_M=5_000;
/** A position reported as less exact than this cannot be tied to a place. */
export const MAX_NAMED_ACCURACY_M=1_000;
/** One bounded read: a company with more open locations than this gets no derived names rather than a wrong nearest. */
export const MAX_NAMED_CLOCKING_LOCATIONS=1_000;

type Position=Readonly<{lat:number|null;lng:number|null;accuracyM:number|null}>;
const positioned=(p:Position):p is Readonly<{lat:number;lng:number;accuracyM:number|null}>=>p.lat!==null&&p.lng!==null
  &&Number.isFinite(p.lat)&&Number.isFinite(p.lng)&&Math.abs(p.lat)<=90&&Math.abs(p.lng)<=180;

/** Whether a position can be named at all, so a page with nothing to name reads no locations. */
export const nameableClockingPosition=(p:Position)=>positioned(p)&&(p.accuracyM===null||p.accuracyM>=0&&p.accuracyM<=MAX_NAMED_ACCURACY_M);

/** Inside a location's own radius: its name. Otherwise the nearest one within 5 km, with the distance to the nearest
 * 10 m. Equal distances go to the smaller id, so the same position always reads the same. */
export function clockingPlace(position:Position,sites:readonly ClockingSite[],
  distance:(lat:number,lng:number,siteLat:number,siteLng:number)=>number):ClockingPlace{
  if(!positioned(position))return {kind:'no_position'};
  if(!nameableClockingPosition(position)||sites.length>MAX_NAMED_CLOCKING_LOCATIONS)return {kind:'unavailable'};
  type Found={site:ClockingSite;metres:number};
  const closer=(metres:number,site:ClockingSite,best:Found|null)=>!best||metres<best.metres||metres===best.metres&&site.id<best.site.id;
  let inside:Found|null=null,near:Found|null=null;
  for(const site of sites){
    const metres=distance(position.lat,position.lng,site.lat,site.lng);
    if(!Number.isFinite(metres)||metres<0)continue;
    if(site.radiusM!==null&&metres<=site.radiusM&&closer(metres,site,inside))inside={site,metres};
    if(metres<=NEAR_CLOCKING_LOCATION_M&&closer(metres,site,near))near={site,metres};
  }
  if(inside)return {kind:'inside',name:inside.site.name};
  return near?{kind:'near',name:near.site.name,distanceM:Math.max(10,Math.round(near.metres/10)*10)}:{kind:'unavailable'};
}
