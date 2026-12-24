/** Board 73490540, against the real page read, the real clocking routes and a real database. Every name is invented.
 *  - Names come only from the active clocking locations open to the employee's own company, for the current position and
 *    for each clocking of the day, earlier ones included.
 *  - The name is display only: the stored record and the geofence decision do not change because of it.
 *  - The camera choice is a screen matter: the server still refuses a clocking without a photo when one is required.
 *  - Read budget of the page (docs/SCALE-AND-RELEASE-RULES.md): one more bounded read at most, and only when there is a
 *    position to name. It does not grow with the number of locations or of clockings. BUDGET is the CI-measured value
 *    (23 Dec 2026: 5 transactions; 60 statements before the first clocking of the day, 63 after it); budgets only go down. */
import {randomUUID} from 'node:crypto';
import {eq} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import * as schema from '../db/schema';
import type {SessionContext} from '../db/client';
import {hireEmployee} from '../core/org';
import {createCompany} from '../core/admin';
import {archiveClockingLocation,createClockingLocation,setAttendancePhotoSetting,setClockingControl} from '../core/clocking-location';
import {captureEmployeeClock} from '../core/attendance-clock';
import {ownClockToday} from '../core/attendance-clock-read';
import {adminCtx,closeAll,harnessSnapshot,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {todayInKualaLumpur} from '../lib/hr-date';
import {observeStatements} from './helpers/statement-observer';

const caller=vi.hoisted(()=>({ctx:null as unknown}));
vi.mock('../lib/session',async original=>({...await original<typeof import('../lib/session')>(),getSession:async()=>caller.ctx}));
vi.mock('next-intl/server',()=>({getTranslations:async()=>(key:string)=>key}));
const {default:ClockPage}=await import('../app/attendance/clock/page');
const {POST}=await import('../app/api/attendance/clock/route');

const BUDGET={transactions:5,statements:63,nameReads:1};
/** One hundredth of a degree of latitude is 1,111.95 m on the 6,371 km sphere the geofence measures with. */
const OFFICE={lat:3,lng:101};
const north=(metres:number)=>({lat:OFFICE.lat+metres/111_194.93,lng:OFFICE.lng,accuracy:10});
let b:Base;
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{await resetDb();b=await seedBase();});afterEach(()=>vi.useRealTimers());
/** Clockings are a minute apart from 09:00 today, whatever the time of the run. */
let nextClocking=0;
const minuteLater=()=>{nextClocking+=60_000;vi.setSystemTime(nextClocking);};

async function worker(){
 const hired=await hireEmployee(adminCtx(b),{person:{fullName:'Fictional Clocking Person',primaryEmail:randomUUID()+'@example.test'},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:'2024-01-01'});
 const [user]=await owner.db.insert(schema.appUser).values({tenantId:b.tenantId,workosUserId:'user_'+randomUUID(),personId:hired.personId}).returning({id:schema.appUser.id});
 await owner.db.insert(schema.roleAssignment).values({tenantId:b.tenantId,appUserId:user.id,companyId:null,role:'employee'});
 const ctx:SessionContext={tenantId:b.tenantId,userId:user.id,personId:hired.personId,roles:['employee'],entitlements:harnessSnapshot(b.tenantId),grants:[{role:'employee',companyId:null}]};
 caller.ctx=ctx;nextClocking=Date.parse(todayInKualaLumpur()+'T09:00:00+08:00');vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(nextClocking);
 return {...hired,ctx};
}
const location=(name:string,at:{lat:number;lng:number}=OFFICE,companyIds:string[]=[b.companyId])=>createClockingLocation(adminCtx(b),{name,lat:at.lat,lng:at.lng,radiusM:100,companyIds});
const clockAt=(ctx:SessionContext,position:{lat:number;lng:number;accuracy:number}|null,action:'in'|'out'='in')=>{
 minuteLater();return captureEmployeeClock(ctx,{action,requestId:randomUUID(),lat:position?.lat??null,lng:position?.lng??null,accuracy:position?.accuracy??null,locationStatus:position?'recorded':'denied'});};
const stored=()=>owner.db.select().from(schema.attendanceClockCapture).orderBy(schema.attendanceClockCapture.serverRecordedAt,schema.attendanceClockCapture.id);

describe('location names on Web Clocking',()=>{
 it('names the current position inside a location, and gives the distance outside it, up to 5 km',async()=>{
  const {ctx}=await worker();await location('Fictional Office, Klang');
  const placeAt=async(position:ReturnType<typeof north>|undefined)=>(await ownClockToday(ctx,position)).currentPlace;
  expect(await placeAt(north(40))).toEqual({kind:'inside',name:'Fictional Office, Klang'});
  expect(await placeAt(north(323))).toEqual({kind:'near',name:'Fictional Office, Klang',distanceM:320});
  expect(await placeAt(north(4_980))).toEqual({kind:'near',name:'Fictional Office, Klang',distanceM:4_980});
  expect(await placeAt(north(5_100))).toEqual({kind:'unavailable'});
  expect(await placeAt({...north(40),accuracy:1_500})).toEqual({kind:'unavailable'});
  expect(await placeAt(undefined)).toEqual({kind:'no_position'});
 });
 it('never names an archived location or one open only to another company',async()=>{
  const {ctx}=await worker();const other=await createCompany(adminCtx(b),{legalName:'Fictional Other Employer Sdn Bhd'});
  await location('Fictional Other Employer Yard',OFFICE,[other.id]);
  const closed=await location('Fictional Closed Office');await archiveClockingLocation(adminCtx(b),{clockingLocationId:closed.id});
  await clockAt(ctx,north(5));
  const bare=await ownClockToday(ctx,north(5));
  expect(bare.currentPlace).toEqual({kind:'unavailable'});expect(bare.captures.map(c=>c.place)).toEqual([{kind:'unavailable'}]);
  // Not a stale fixture: the same position is named as soon as one of the company's own locations is 300 m away.
  await location('Fictional Own Depot',north(305));
  expect((await ownClockToday(ctx,north(5))).currentPlace).toEqual({kind:'near',name:'Fictional Own Depot',distanceM:300});
 });
 it('names earlier clockings when the page is read, and leaves what was stored alone',async()=>{
  const {ctx}=await worker();
  await clockAt(ctx,north(20));await clockAt(ctx,north(420),'out');await clockAt(ctx,null);await clockAt(ctx,north(6_000),'out');
  const before=await stored();expect(before).toHaveLength(4);expect(before.map(c=>c.clockingLocationId)).toEqual([null,null,null,null]);
  await location('Fictional Office, Klang');
  const read=await ownClockToday(ctx);
  expect(read.captures.map(c=>c.place)).toEqual([{kind:'inside',name:'Fictional Office, Klang'},{kind:'near',name:'Fictional Office, Klang',distanceM:420},{kind:'no_position'},{kind:'unavailable'}]);
  // The matched-location field keeps its meaning (what the geofence matched), and nothing was written by reading.
  expect(read.captures.map(c=>c.locationName)).toEqual([null,null,null,null]);expect(await stored()).toEqual(before);
 });
 it('does not let a name decide a clocking: only an assigned location satisfies geofencing',async()=>{
  const {ctx,employmentId}=await worker();
  const assigned=await location('Fictional Assigned Office');await location('Fictional Nearer Kiosk',north(3_000));
  await setClockingControl(adminCtx(b),{employmentId,enabled:true,clockingLocationIds:[assigned.id]});
  const kiosk=await ownClockToday(ctx,north(3_000));
  expect(kiosk.currentPlace).toEqual({kind:'inside',name:'Fictional Nearer Kiosk'});expect(kiosk.locationValid).toBe(false);
  await expect(clockAt(ctx,north(3_000))).rejects.toThrow();expect(await stored()).toHaveLength(0);
  expect((await ownClockToday(ctx,north(10))).locationValid).toBe(true);await clockAt(ctx,north(10));
  const [row]=(await ownClockToday(ctx)).captures;
  expect(row).toMatchObject({locationName:'Fictional Assigned Office',place:{kind:'inside',name:'Fictional Assigned Office'}});
 });
 it('keeps the matched name of an earlier clocking after its location was archived',async()=>{
  const {ctx,employmentId}=await worker(),office=await location('Fictional Old Office');
  await setClockingControl(adminCtx(b),{employmentId,enabled:true,clockingLocationIds:[office.id]});await clockAt(ctx,north(10));
  await owner.db.update(schema.clockingLocation).set({archivedAt:new Date()}).where(eq(schema.clockingLocation.id,office.id));
  expect((await ownClockToday(ctx)).captures[0].place).toEqual({kind:'inside',name:'Fictional Old Office'});
 });
});

describe('the photo rule stays with the server',()=>{
 const post=(fields:Record<string,string>)=>{const body=new FormData();for(const [key,value] of Object.entries(fields))body.set(key,value);
  return POST(new Request('http://localhost/api/attendance/clock',{method:'POST',headers:{origin:'http://localhost'},body}));};
 it('refuses a direct request without a photo when the setting is Required, and accepts it when Optional',async()=>{
  const {ctx,employmentId}=await worker();
  await setAttendancePhotoSetting(adminCtx(b),{employmentId,setting:'required'});
  const {clockContext}=await ownClockToday(ctx),fields={action:'in',requestId:randomUUID(),clockContext,locationStatus:'denied'};
  const refused=await post(fields);expect(refused.status).toBe(400);expect(await refused.json()).toEqual({error:'photoRequired'});expect(await stored()).toHaveLength(0);
  await setAttendancePhotoSetting(adminCtx(b),{employmentId,setting:'optional'});
  expect((await post({...fields,requestId:randomUUID()})).status).toBe(200);expect(await stored()).toHaveLength(1);
 });
});

describe('read budget',()=>{
 it('reads the page within budget however many locations and clockings there are',async()=>{
  const {ctx}=await worker();
  const nameReads=(statements:readonly {sql:string}[])=>statements.filter(s=>/clocking_location_company/.test(s.sql)&&/"radius_m"/.test(s.sql)).length;
  const measure=async(label:string,work:()=>Promise<unknown>)=>{const seen=await observeStatements(work);
   const row={label,transactions:seen.transactions,statements:seen.statements.length,nameReads:nameReads(seen.statements),ms:Math.round(seen.ms)};
   console.log('WEB_CLOCKING_BUDGET '+JSON.stringify(row));return row;};
  await ClockPage();
  const empty=await measure('page, nothing to name',()=>ClockPage());
  await clockAt(ctx,north(420));
  const one=await measure('page, one clocking',()=>ClockPage());
  const rows=await owner.db.insert(schema.clockingLocation).values(Array.from({length:900},(_,i)=>({tenantId:b.tenantId,name:'Fictional Branch '+i,lat:4+i/1_000,lng:101,radiusM:100}))).returning({id:schema.clockingLocation.id});
  await owner.db.insert(schema.clockingLocationCompany).values(rows.map(r=>({tenantId:b.tenantId,clockingLocationId:r.id,companyId:b.companyId})));
  for(const action of ['out','in','out'] as const)await clockAt(ctx,north(420),action);
  const many=await measure('page, four clockings and 900 locations',()=>ClockPage());
  const located=await measure('today read with a position',()=>ownClockToday(ctx,north(20)));
  expect(empty.nameReads,'no locations are read when there is nothing to name').toBe(0);
  for(const row of [one,many,located])expect(row.nameReads,row.label).toBe(BUDGET.nameReads);
  expect(many.statements,'does not grow with locations or clockings').toBe(one.statements);
  for(const row of [empty,one,many]){expect(row.transactions,row.label).toBeLessThanOrEqual(BUDGET.transactions);expect(row.statements,row.label).toBeLessThanOrEqual(BUDGET.statements);}
 });
 it('gives no derived names, rather than a wrong nearest one, above 1,000 open locations',async()=>{
  const {ctx}=await worker();
  const rows=await owner.db.insert(schema.clockingLocation).values(Array.from({length:1_001},(_,i)=>({tenantId:b.tenantId,name:'Fictional Branch '+i,lat:3,lng:101,radiusM:100}))).returning({id:schema.clockingLocation.id});
  await owner.db.insert(schema.clockingLocationCompany).values(rows.map(r=>({tenantId:b.tenantId,clockingLocationId:r.id,companyId:b.companyId})));
  expect((await ownClockToday(ctx,north(5))).currentPlace).toEqual({kind:'unavailable'});
  await owner.db.delete(schema.clockingLocation).where(eq(schema.clockingLocation.id,rows[0].id));
  expect((await ownClockToday(ctx,north(5))).currentPlace).toMatchObject({kind:'inside'});
 });
});
