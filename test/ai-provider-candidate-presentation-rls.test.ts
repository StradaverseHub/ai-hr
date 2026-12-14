/** Production-shaped regression: a saved, inactive candidate must survive a settings reload
 * when both its table and metadata reader have a non-bypass owner. No provider requests.
 * AI-native S8: no candidate can be saved any more; one saved before S8 is shown only as "a key your organization
 * saved earlier is no longer used" (legacyKeyStored), never its model, routes or key. */
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,expect,it,vi} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import {getAiConfigView} from '../core/ai-config';
import {providerCandidatesPresentationTx} from '../core/ai-provider-readiness';
import {encryptSecret} from '../lib/ai/crypto';
import {clearOperatorAiAccount} from './helpers/operator-ai-account';
import {readOpenRouterOptions} from '../lib/ai/providers/openrouter-configuration';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase} from './harness';

beforeAll(migrateTestDb);
afterAll(async()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();await closeAll();});
const policy='ai_provider_candidate_owner_presentation';
const migration=readFileSync(new URL('../db/migrations/6500_ai_provider_candidate_presentation_rls.sql',import.meta.url),'utf8');
it('reveals saved metadata only to its current tenant group admin without granting key or command access',async()=>{
 await resetDb();
 vi.stubEnv('AI_CONFIG_SECRET','fictional-candidate-presentation-secret');clearOperatorAiAccount();
 const network=vi.fn(async()=>{throw new Error('Provider calls are forbidden in a settings read');});
 vi.stubGlobal('fetch',network);
 // `bare` saved nothing: with candidates in two other tenants, it must still see none (no cross-tenant read).
 const base=await seedBase(),foreign=await seedBase(),bare=await seedBase(),ctx=adminCtx(base);
 const routing=readOpenRouterOptions({version:1,routing:{allowedProviders:['openai'],allowFallbacks:false,sort:'latency'}});
 // Candidates saved before S8, written directly: no service can save one any more.
 for(const [tenant,model,key] of [[base,'fictional/saved-model','fixture-never-sent-key'],[foreign,'fictional/other-tenant','foreign-never-sent-key']] as const)
  await owner.db.execute(sql`INSERT INTO public.ai_provider_candidate(tenant_id,provider,model,api_key_ciphertext,key_last4,provider_options,updated_by_user_id)
   VALUES(${tenant.tenantId}::uuid,'openrouter',${model},${encryptSecret(key,tenant.tenantId)},'-key',${JSON.stringify(routing)}::jsonb,${tenant.adminUserId}::uuid)`);
 const restricted='provider_display_'+randomUUID().replaceAll('-','');
 const [original]=await owner.db.execute<{tableOwner:string;viewOwner:string}>(sql`SELECT
  (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid='public.ai_provider_candidate'::regclass) AS "tableOwner",
  (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid='app.ai_provider_candidate_view_v1()'::regprocedure) AS "viewOwner"`);
 let roleCreated=false;
 try{
  await owner.db.transaction(async tx=>{
   await tx.execute(sql.raw(`CREATE ROLE ${restricted} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`));
   await tx.execute(sql.raw(`GRANT USAGE,CREATE ON SCHEMA public,app TO ${restricted}`));
   await tx.execute(sql.raw(`GRANT EXECUTE ON FUNCTION app.current_tenant_id(),app._ai_provider_evaluation_actor_valid(),app._ai_provider_presentation_actor_valid() TO ${restricted}`));
   await tx.execute(sql.raw(`ALTER TABLE public.ai_provider_candidate OWNER TO ${restricted}`));
   await tx.execute(sql.raw(`ALTER FUNCTION app.ai_provider_candidate_view_v1() OWNER TO ${restricted}`));
   await tx.execute(sql.raw(`DROP POLICY ${policy} ON public.ai_provider_candidate`));
  });
  roleCreated=true;
  const [security]=await owner.db.execute(sql`SELECT rolsuper,rolbypassrls,pg_has_role('ai_hr_app',oid,'MEMBER') AS member FROM pg_roles WHERE rolname=${restricted}`);
  expect(security).toEqual({rolsuper:false,rolbypassrls:false,member:false});
  const [guard]=await owner.db.execute(sql`SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid='public.ai_provider_candidate'::regclass`);
  expect(guard).toEqual({relrowsecurity:true,relforcerowsecurity:true});
  // The old policy silently returns no candidate, exactly like the production page.
  const before=await getAiConfigView(ctx);
  expect(before).toEqual({operator:null,legacyKeyStored:false});
  // Apply the actual append-only migration AS the restricted installation owner.
  await owner.db.transaction(async tx=>{
   await tx.execute(sql.raw(`SET LOCAL ROLE ${restricted}`));
   await tx.execute(sql.raw(migration));
  });
  const after=await getAiConfigView(ctx);
  expect(after).toEqual({operator:null,legacyKeyStored:true});
  expect(await getAiConfigView(ctx)).toEqual(after); // a second request retains the saved candidate
  const serialized=JSON.stringify(after);
  for(const secret of ['fixture-never-sent-key','foreign-never-sent-key','api_key_ciphertext','fictional/other-tenant','fictional/saved-model'])expect(serialized).not.toContain(secret);
  expect(await getAiConfigView(adminCtx(foreign))).toEqual({operator:null,legacyKeyStored:true});
  expect(await getAiConfigView(adminCtx(bare))).toEqual({operator:null,legacyKeyStored:false});
  // The reader behind legacyKeyStored returns exactly the calling tenant's own row.
  expect((await withTenant(ctx,tx=>providerCandidatesPresentationTx(tx,ctx),{readOnlySnapshot:true})).map(row=>row.model)).toEqual(['fictional/saved-model']);
  expect((await withTenant(adminCtx(foreign),tx=>providerCandidatesPresentationTx(tx,adminCtx(foreign)),{readOnlySnapshot:true})).map(row=>row.model)).toEqual(['fictional/other-tenant']);
  expect(await withTenant(adminCtx(bare),tx=>providerCandidatesPresentationTx(tx,adminCtx(bare)),{readOnlySnapshot:true})).toEqual([]);
  await expect(withTenant(ctx,tx=>tx.execute(sql`SELECT * FROM public.ai_provider_candidate`),{readOnlySnapshot:true})).rejects.toThrow();
  await expect(withTenant(ctx,tx=>tx.execute(sql`SELECT * FROM app.ai_provider_evaluation_candidate_v1('openrouter')`),{readOnlySnapshot:true})).rejects.toThrow();
  await expect(withTenant(ctx,tx=>tx.execute(sql`SELECT app.ai_provider_candidate_remove_v1()`),{readOnlySnapshot:true})).rejects.toThrow();
  await expect(withTenant(ctx,async tx=>{
   await tx.execute(sql`SELECT set_config('app.agent_principal_id',${randomUUID()},true)`);
   return tx.execute(sql`SELECT * FROM app.ai_provider_candidate_view_v1()`);
  },{readOnlySnapshot:true})).rejects.toThrow();
  // A real current company-scoped HR login and ordinary employee remain denied.
  for(const role of ['hr_admin','employee']){
   const [user]=await owner.db.execute<{id:string}>(sql`INSERT INTO app_user(tenant_id,workos_user_id) VALUES(${base.tenantId}::uuid,${'provider-display-'+randomUUID()}) RETURNING id`);
   await owner.db.execute(sql`INSERT INTO role_assignment(tenant_id,app_user_id,company_id,role) VALUES(${base.tenantId}::uuid,${user.id}::uuid,${role==='hr_admin'?base.companyId:null}::uuid,${role}::role)`);
   const denied:SessionContext={...ctx,userId:user.id,roles:[role],grants:[{role,companyId:role==='hr_admin'?base.companyId:null}]};
   await expect(withTenant(denied,tx=>tx.execute(sql`SELECT * FROM app.ai_provider_candidate_view_v1()`),{readOnlySnapshot:true})).rejects.toThrow();
  }
  await owner.db.execute(sql`DELETE FROM role_assignment WHERE tenant_id=${base.tenantId}::uuid AND app_user_id=${base.adminUserId}::uuid`);
  await expect(getAiConfigView(ctx)).rejects.toThrow();
  expect(network).not.toHaveBeenCalled();
 }finally{
  if(roleCreated)await owner.db.transaction(async tx=>{
   await tx.execute(sql`ALTER TABLE public.ai_provider_candidate OWNER TO ${sql.identifier(original.tableOwner)}`);
   await tx.execute(sql`ALTER FUNCTION app.ai_provider_candidate_view_v1() OWNER TO ${sql.identifier(original.viewOwner)}`);
   // Restore the current migrated schema even if the pre-fix assertion failed.
   await tx.execute(sql.raw(`DROP POLICY IF EXISTS ${policy} ON public.ai_provider_candidate`));
   await tx.execute(sql.raw(migration));
   await tx.execute(sql.raw(`DROP OWNED BY ${restricted}`));
   await tx.execute(sql.raw(`DROP ROLE ${restricted}`));
  });
 }
});
