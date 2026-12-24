/**
 * Board 8753bcbc, decision D6 — a user without payroll access can import historical records, but the pay figures in the
 * file are left out and the check says so. Every HR administrator has payroll access to the companies they administer
 * today, so the one question the import asks (core/movement-history-pay.ts canWriteMovementHistoryPayTx) is answered
 * "no" here, and everything after it runs for real. Fictional people and amounts.
 */
import {afterAll,beforeAll,beforeEach,expect,it,vi} from 'vitest';
import {eq,sql} from 'drizzle-orm';
import * as s from '../db/schema';
import {canWriteMovementHistoryPayTx} from '../core/movement-history-pay';
import {movementDetail} from '../core/movement';
import {getImportAttempt} from '../core/import-history';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {checkHistorical,day,eventsOf,hire,line,outcome,recorded,rowsOf,save} from './helpers/movement-historical-fixture';

const access=vi.hoisted(()=>({payroll:false}));
vi.mock('../core/movement-history-pay',async original=>{
 const real=await original<typeof import('../core/movement-history-pay')>();
 return{...real,canWriteMovementHistoryPayTx:vi.fn(async(...args:Parameters<typeof real.canWriteMovementHistoryPayTx>)=>access.payroll?real.canWriteMovementHistoryPayTx(...args):false)};
});
let b:Base;
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{await resetDb();b=await seedBase();vi.mocked(canWriteMovementHistoryPayTx).mockClear();access.payroll=false;
 await owner.db.update(s.company).set({companyLabel:'ACME',country:'MY'}).where(eq(s.company.id,b.companyId));});
const stored=async()=>(await owner.db.execute<{n:number}>(sql`select count(*)::int as n from app.movement_history_pay_evidence`))[0].n;

it('leaves the pay figures out, says so, and saves the record',async()=>{
 const a=adminCtx(b),id=await hire(a,b,'PAY-01');
 const rows=[line('PAY-01',day(-300),'Promotion',{'Basic salary':'48765.43','Job Grade':'Old grade'}),line('PAY-01',day(-200),'Transfer',{'Department':'Old department'})];
 const checked=await checkHistorical(a,rows);
 expect(canWriteMovementHistoryPayTx).toHaveBeenCalledTimes(1);
 expect(outcome(checked.preview)).toEqual([['promotion','valid',null,[]],['transfer','valid',null,[]]]);
 const [promotion,transfer]=rowsOf(checked.preview);
 expect(promotion.historical).toMatchObject({payWithheld:true,given:[{column:'gradeId',value:'Old grade'}]});
 expect(promotion.historical).not.toHaveProperty('payKept');
 expect(transfer.historical).not.toHaveProperty('payWithheld');
 expect(await save(a,checked)).toMatchObject({imported:2,failed:0});
 expect(vi.mocked(canWriteMovementHistoryPayTx).mock.calls.length).toBeGreaterThan(1);
 expect(await stored()).toBe(0);
 const [row]=await recorded(a,id);
 expect((await movementDetail(a,id,row.id))!.historicalRecord).toMatchObject({pay:null,payHidden:false});
 expect(JSON.stringify([await eventsOf(id),(await getImportAttempt(a,checked.attemptId))!.items])).not.toMatch(/\b48,?765\b/);
},120_000);

it('asks again at the save: access lost after the check saves nothing for that employee',async()=>{
 const a=adminCtx(b),id=await hire(a,b,'PAY-01');access.payroll=true;
 const checked=await checkHistorical(a,[line('PAY-01',day(-300),'Promotion',{'Basic salary':'48765.43'})]);
 expect(rowsOf(checked.preview)[0].historical).toMatchObject({payKept:['basicSalary']});
 access.payroll=false;
 expect(outcome(await save(a,checked))).toEqual([['promotion','failed',null,['historical_check_again']]]);
 expect(await recorded(a,id)).toEqual([]);expect(await stored()).toBe(0);
},120_000);
