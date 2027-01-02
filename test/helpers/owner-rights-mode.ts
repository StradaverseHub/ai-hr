import type postgres from 'postgres';
import { PROJECT_INSTALLED_OWNERSHIP } from './installed-owner-projection';

/** Opt-in: name a login role here and every test database belongs to it, as an installation's belongs to the
 * migration role. Fixtures still connect as the migration login; only what runs with owner rights changes.
 *   AIHR_TEST_OWNER_ROLE=ai_hr_owner pnpm vitest run test/<file>.test.ts
 * The role must exist already; nothing here creates or alters one. */
export const TEST_OWNER_ROLE_ENV = 'AIHR_TEST_OWNER_ROLE';

export function testOwnerRole(env: NodeJS.ProcessEnv = process.env): string | null {
  const role = env[TEST_OWNER_ROLE_ENV] ?? '';
  if (role === '') return null;
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(role)) throw new Error(`${TEST_OWNER_ROLE_ENV}='${role}' is not a usable role name.`);
  return role;
}

/** Hand every schema, table, view, sequence, function and type the connected role owns in this database to `role`. */
export async function handDatabaseToOwner(sql: postgres.Sql | postgres.TransactionSql, role: string): Promise<void> {
  const [attrs] = await sql<{ plain: boolean }[]>`
    SELECT NOT (rolsuper OR rolbypassrls OR rolcreaterole) AS plain FROM pg_catalog.pg_roles WHERE rolname = ${role}`;
  if (!attrs?.plain) throw new Error(`Role ${role} must exist without SUPERUSER, BYPASSRLS or CREATEROLE.`);
  const projection = PROJECT_INSTALLED_OWNERSHIP.replace("target text:='ai_hr_owner'", `target text:='${role}'`);
  if (!projection.includes(`target text:='${role}'`)) throw new Error('The ownership projection no longer names its target role.');
  await sql.unsafe(projection);
  await sql.unsafe(carryInstalledOwnerRights(role));
}

/** Migrations also address rules and grants to `ai_hr_owner` by name, or grant to the role that runs them, which is that
 * same owner on an installation and the connected login here. Give `role` the same ones, in this database only, so
 * nothing is refused here that an installation allows. */
function carryInstalledOwnerRights(role: string): string {
  return `DO $carry$
DECLARE r record;
BEGIN
 FOR r IN SELECT pol.polname,pol.polrelid,(SELECT string_agg(quote_ident(pg_catalog.pg_get_userbyid(x)),',') FROM unnest(pol.polroles) x) AS roles
  FROM pg_catalog.pg_policy pol WHERE 'ai_hr_owner'::regrole::oid=ANY(pol.polroles)
 LOOP EXECUTE format('ALTER POLICY %I ON %s TO %s,%I',r.polname,r.polrelid::regclass,r.roles,'${role}'); END LOOP;
 FOR r IN SELECT c.oid,c.relkind,a.privilege_type FROM pg_catalog.pg_class c CROSS JOIN LATERAL pg_catalog.aclexplode(c.relacl) a
  WHERE a.grantee IN ('ai_hr_owner'::regrole,current_user::regrole)
 LOOP EXECUTE format('GRANT %s ON %s %s TO %I',r.privilege_type,CASE r.relkind WHEN 'S' THEN 'SEQUENCE' ELSE 'TABLE' END,r.oid::regclass,'${role}'); END LOOP;
 FOR r IN SELECT c.attrelid,c.attname,a.privilege_type FROM pg_catalog.pg_attribute c CROSS JOIN LATERAL pg_catalog.aclexplode(c.attacl) a
  WHERE a.grantee IN ('ai_hr_owner'::regrole,current_user::regrole)
 LOOP EXECUTE format('GRANT %s (%I) ON TABLE %s TO %I',r.privilege_type,r.attname,r.attrelid::regclass,'${role}'); END LOOP;
 FOR r IN SELECT p.oid FROM pg_catalog.pg_proc p CROSS JOIN LATERAL pg_catalog.aclexplode(p.proacl) a WHERE a.grantee IN ('ai_hr_owner'::regrole,current_user::regrole)
 LOOP EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',r.oid::regprocedure,'${role}'); END LOOP;
 FOR r IN SELECT n.nspname,a.privilege_type FROM pg_catalog.pg_namespace n CROSS JOIN LATERAL pg_catalog.aclexplode(n.nspacl) a WHERE a.grantee IN ('ai_hr_owner'::regrole,current_user::regrole)
 LOOP EXECUTE format('GRANT %s ON SCHEMA %I TO %I',r.privilege_type,r.nspname,'${role}'); END LOOP;
 -- deploy/runner-control/rewards-deletion-role-prerequisite.sql gives the owner this one on every installation.
 GRANT EXECUTE ON FUNCTION app.reward_setup_allowed(uuid,text) TO ${role};
END $carry$`;
}
