/** Board 73490540: the name shown beside a clocking position (lib/clocking-place.ts). Pure; every name is invented. The
 * distance function here is flat (1 degree = 100 km), so each expected value can be worked out by hand. */
import {describe,expect,it} from 'vitest';
import {clockingPlace,nameableClockingPosition,MAX_NAMED_CLOCKING_LOCATIONS,type ClockingSite} from '../lib/clocking-place';
const flat=(lat:number,lng:number,siteLat:number,siteLng:number)=>Math.hypot(lat-siteLat,lng-siteLng)*100_000;
const site=(id:string,lat:number,radiusM:number|null=100,name='Fictional '+id):ClockingSite=>({id,name,lat,lng:0,radiusM});
const at=(lat:number|null,accuracyM:number|null=10,lng:number|null=0)=>({lat,lng,accuracyM});
const place=(position:Parameters<typeof clockingPlace>[0],...sites:ClockingSite[])=>clockingPlace(position,sites,flat);

describe('clockingPlace',()=>{
 it('names the location whose radius holds the position, the edge included',()=>{
  expect(place(at(0.0009),site('office',0))).toEqual({kind:'inside',name:'Fictional office'});
  // 0.0009765625 degrees is 97.65625 m exactly in this flat measure.
  expect(place(at(0.0009765625),site('office',0,97.65625))).toEqual({kind:'inside',name:'Fictional office'});
 });
 it('gives the distance to the nearest location outside every radius, to the nearest 10 m',()=>{
  expect(place(at(0.00324),site('office',0),site('depot',0.03))).toEqual({kind:'near',name:'Fictional office',distanceM:320});
  expect(place(at(0.00326),site('office',0))).toEqual({kind:'near',name:'Fictional office',distanceM:330});
 });
 it('prefers a location that holds the position over a nearer one that does not',()=>{
  expect(place(at(0.001),site('kiosk',0.0012,5),site('campus',0,500))).toEqual({kind:'inside',name:'Fictional campus'});
 });
 it('names the nearer of two that hold the position, and the smaller id when they are equally far, in any order',()=>{
  expect(place(at(0.001),site('a',0,500),site('b',0.0012,500))).toEqual({kind:'inside',name:'Fictional b'});
  for(const sites of [[site('a',1),site('b',1)],[site('b',1),site('a',1)]])expect(clockingPlace(at(1.01),sites,flat)).toEqual({kind:'near',name:'Fictional a',distanceM:1000});
 });
 it('mentions a location up to 5 km away and no further',()=>{
  expect(place(at(0.0499),site('office',0))).toEqual({kind:'near',name:'Fictional office',distanceM:4990});
  expect(place(at(0.0501),site('office',0))).toEqual({kind:'unavailable'});
 });
 it('never says 0 m, and reads a location without a radius as a point',()=>{
  expect(place(at(0.00001),site('gate',0,null))).toEqual({kind:'near',name:'Fictional gate',distanceM:10});
 });
 it('gives no name when the position is too inexact, when there are no locations, or when there are too many',()=>{
  expect(place(at(0,1_000),site('office',0))).toEqual({kind:'inside',name:'Fictional office'});
  for(const accuracy of [1_001,-1,Number.NaN,Number.POSITIVE_INFINITY])expect(place(at(0,accuracy),site('office',0))).toEqual({kind:'unavailable'});
  expect(place(at(0,null),site('office',0))).toEqual({kind:'inside',name:'Fictional office'});
  expect(place(at(0))).toEqual({kind:'unavailable'});
  const many=Array.from({length:MAX_NAMED_CLOCKING_LOCATIONS},(_,i)=>site('office'+i,0));
  expect(clockingPlace(at(0),many,flat).kind).toBe('inside');
  expect(clockingPlace(at(0),[...many,site('one-more',0)],flat)).toEqual({kind:'unavailable'});
 });
 it('says so when there is no usable position',()=>{
  for(const position of [at(null),at(0,10,null),at(91),at(Number.NaN),at(0,10,181)]){
   expect(place(position,site('office',0))).toEqual({kind:'no_position'});expect(nameableClockingPosition(position)).toBe(false);
  }
  expect(nameableClockingPosition(at(0))).toBe(true);expect(nameableClockingPosition(at(0,1_001))).toBe(false);
 });
});
