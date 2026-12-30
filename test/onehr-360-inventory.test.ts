/**
 * The list of everything that can hand out 360 scores, remarks, answers, raters or counts, held to the migrated
 * catalog. A new function, policy, view, column grant or service reader that touches the 360 tables fails here until
 * someone adds its line (who gets it, and what) to test/onehr-360-inventory.json. Read that file's neighbours first:
 * names beside content are the super admin's; a manager reads the unnamed result after release with three other
 * colleagues; the person reads the released result without the overall remarks; a scoped admin after closing; a rater
 * their own card.
 */
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {closeAll,migrateTestDb,owner} from './harness';
import {catalogDifferences,inventory360,readerDifferences} from './helpers/onehr-360-catalog';

const list=inventory360();
beforeAll(migrateTestDb);
afterAll(closeAll);

/** Runs the check with an extra object in place, then takes it back. */
async function withObject(statement:string){
  let found:string[]=[];
  await owner.db.transaction(async tx=>{await tx.execute(sql.raw(statement));found=await catalogDifferences(tx,list);tx.rollback();}).catch((e:unknown)=>{if(!found.length)throw e;});
  return found;
}

describe('the 360 inventory',()=>{
  it('lists every function, policy, view and column that touches the 360 tables',async()=>{
    expect(await catalogDifferences(owner.db,list)).toEqual([]);
  });
  it('lists every service file that reads 360 content',()=>{expect(readerDifferences(list)).toEqual([]);});
  it('says who gets each one, and what',()=>{
    for(const entry of [...Object.values(list.functions),...Object.values(list.policies)]){expect(entry.to.length).toBeGreaterThan(3);expect(entry.what.length).toBeGreaterThan(3);}
    for(const what of Object.values(list.readers))expect(what.length).toBeGreaterThan(3);
  });
  it('fails on a new function that reads the tables',async()=>{
    expect(await withObject(`CREATE FUNCTION app.example_new_reader(r uuid) RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS 'SELECT count(*) FROM public.performance_onehr_panel WHERE review_id=r'`)).toEqual(['function example_new_reader: not in the inventory']);
  });
  it('fails on a new function that only calls a listed one',async()=>{
    expect(await withObject(`CREATE FUNCTION app.example_wrapper(r uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS 'SELECT app.assessment_working_result(r)'`)).toEqual(['function example_wrapper: not in the inventory']);
  });
  it('fails on a new policy, a new view and a new column grant',async()=>{
    expect(await withObject(`CREATE POLICY example_new_policy ON public.performance_onehr_panel FOR SELECT TO ai_hr_app USING (true)`)).toEqual(['policy performance_onehr_panel.example_new_policy: not in the inventory']);
    expect(await withObject(`CREATE VIEW public.example_new_view AS SELECT request_id FROM public.performance_onehr_panel`)).toEqual(['view example_new_view: not in the inventory']);
    expect(await withObject(`GRANT SELECT (result) ON public.performance_onehr_result TO ai_hr_app`)).toEqual(['column performance_onehr_result.result: not in the inventory']);
  });
  it('fails on a new service reader',()=>{
    expect(readerDifferences(list,{'packs/example.ts':'sql`SELECT app.onehr_result_card(${id})`'})).toEqual(['reader packs/example.ts: not in the inventory']);
  });
});
