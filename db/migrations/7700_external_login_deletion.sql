-- Board 15c75a96: Security Center > Users. Edit an External User's sign-in details and delete an External login.
--
-- An External login is a login whose Personnel Profile holds no employment (or that has no person). Both actions are
-- group administration only, refuse the actor's own login and a login merged away under a master, and admit a target
-- only when its highest role ranks strictly below the actor's (super_admin 3, group hr_admin 2, company hr_admin 1,
-- others 0; the same ranking as the open account-action authority change). Internal logins never qualify: the person
-- and every employment row are locked before the check, so an employment inserted concurrently is seen and refused.
--
-- 1. public.app_user_deletion: append-only facts for a deleted (tombstoned) login, modelled on app_user_merge (7600).
--    A deletion never removes the app_user or person row and never rewrites an id: history keeps resolving actor
--    names through app_user to person. The login is switched off through archived_at, every external identity binding
--    is revoked, the private auth records are forgotten (core/account-management.ts) and the fact is recorded here.
--    A deleted login is not restorable. Row security is enabled with no application policy and neither PUBLIC nor
--    ai_hr_app holds a table privilege: ai_hr_app reaches it only through the definers below.
-- 2. app_manual_identity_enrollment.released_at (nullable, NULL on every existing row): stamped when the login an
--    enrollment produced is deleted, so its username is free again. manual_identity_username_uq is recreated with the
--    same columns and an extra "released_at IS NULL" predicate; every existing row keeps its current uniqueness.
-- 3. Definers, each with a pinned search path, EXECUTE to ai_hr_app only:
--    app.external_login_admit           admission for both actions (returns the identity subject and the person);
--    app.external_login_contact_email   corrects an External person's work email, refusing an address another
--                                       person's live login or open/accepted invitation holds;
--    app.external_login_change_details  rename and/or new email of an admitted External login;
--    app.external_login_delete          records the deletion, switches the login off and revokes its identities;
--    app.internal_auth_forget           deletes every private auth record owned by a deleted login's subject;
--    app.deleted_login_ids()            the tenant's deleted logins, one set-based read for the Users list;
--    app.released_login_person_ids()    people whose every login is deleted and who hold no employment;
--    app.login_deletion_fact(uuid)      who deleted a login, when and why (group administrators only).
--    Private helpers without application EXECUTE: app.external_login_rank, app.login_email_held.
-- 4. app.create_login_person (latest body 0676) is re-created so a person whose every login is deleted and who holds
--    no employment no longer blocks the address for a new login contact. Nothing else in it changes.
-- No CREATE POLICY, so no access-rule text changes (ADR 0181 rule 2 does not apply). No backfill.
CREATE TABLE public.app_user_deletion(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL,
 app_user_id uuid NOT NULL,
 deleted_by uuid NOT NULL,
 deleted_at timestamp with time zone NOT NULL DEFAULT now(),
 reason text NOT NULL,
 CONSTRAINT app_user_deletion_tenant_fk FOREIGN KEY(tenant_id) REFERENCES public.tenant(id),
 CONSTRAINT app_user_deletion_user_fk FOREIGN KEY(app_user_id) REFERENCES public.app_user(id),
 CONSTRAINT app_user_deletion_deleted_by_fk FOREIGN KEY(deleted_by) REFERENCES public.app_user(id),
 CONSTRAINT app_user_deletion_user_uq UNIQUE(app_user_id),
 CONSTRAINT app_user_deletion_not_self CHECK(app_user_id<>deleted_by),
 CONSTRAINT app_user_deletion_reason CHECK(char_length(btrim(reason)) BETWEEN 5 AND 500)
);
--> statement-breakpoint
CREATE INDEX app_user_deletion_tenant_idx ON public.app_user_deletion(tenant_id,app_user_id);
--> statement-breakpoint
ALTER TABLE public.app_user_deletion ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.app_user_deletion FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
ALTER TABLE public.app_manual_identity_enrollment ADD COLUMN released_at timestamp with time zone;
--> statement-breakpoint
DROP INDEX public.manual_identity_username_uq;
--> statement-breakpoint
CREATE UNIQUE INDEX manual_identity_username_uq ON public.app_manual_identity_enrollment(issuer,lower(username)) WHERE status <> 'cancelled' AND released_at IS NULL;
--> statement-breakpoint
-- The highest role a login holds in the current tenant, as ranked above. Private.
CREATE FUNCTION app.external_login_rank(p_user uuid) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(max(CASE WHEN r.role::text='super_admin' THEN 3 WHEN r.role::text='hr_admin' AND r.company_id IS NULL THEN 2
  WHEN r.role::text='hr_admin' THEN 1 ELSE 0 END),0)::integer
 FROM public.role_assignment r WHERE r.tenant_id=app.current_tenant_id() AND r.app_user_id=p_user;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.external_login_rank(uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- Admission for editing or deleting one External login. The caller holds the exclusive Access lock; this takes the
-- same access-configuration lock, then locks the login, its person and every employment row before the proof.
CREATE FUNCTION app.external_login_admit(p_user uuid,p_issuer text,p_action text)
RETURNS TABLE(subject text,person_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); u public.app_user%ROWTYPE; s text;
BEGIN
 IF t IS NULL OR actor IS NULL OR p_user IS NULL OR p_action IS NULL OR p_action NOT IN ('edit','delete') THEN
  RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('access-configuration:'||t::text,0));
 IF NOT app.principal_snapshot_current() OR NOT app.is_group_admin() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 IF p_user=actor THEN RAISE EXCEPTION 'own login' USING ERRCODE='23514'; END IF;
 SELECT * INTO u FROM public.app_user x WHERE x.id=p_user AND x.tenant_id=t FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public.app_user_deletion d WHERE d.app_user_id=p_user) THEN RAISE EXCEPTION 'deleted login' USING ERRCODE='23514'; END IF;
 IF u.person_id IS NOT NULL THEN
  -- Lock the FK parent and every employment row first: a concurrent new employment must not appear after the proof.
  PERFORM 1 FROM public.person p WHERE p.id=u.person_id AND p.tenant_id=t FOR UPDATE;
  PERFORM 1 FROM public.employment e WHERE e.tenant_id=t AND e.person_id=u.person_id ORDER BY e.id FOR UPDATE;
  IF EXISTS(SELECT 1 FROM public.employment e WHERE e.tenant_id=t AND e.person_id=u.person_id) THEN
   RAISE EXCEPTION 'internal login' USING ERRCODE='23514'; END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM public.app_user_merge m WHERE m.tenant_id=t AND m.undone_at IS NULL AND m.merged_app_user_id=p_user) THEN
  RAISE EXCEPTION 'merged login' USING ERRCODE='23514'; END IF;
 IF p_action='delete' AND EXISTS(SELECT 1 FROM public.app_user_merge m WHERE m.tenant_id=t AND m.undone_at IS NULL AND m.master_app_user_id=p_user) THEN
  RAISE EXCEPTION 'merge master' USING ERRCODE='23514'; END IF;
 IF app.external_login_rank(p_user)>=app.external_login_rank(actor) THEN RAISE EXCEPTION 'higher authority' USING ERRCODE='42501'; END IF;
 IF p_action='delete' AND EXISTS(SELECT 1 FROM public.deployment_identity_operator o JOIN public.app_external_identity i
   ON i.issuer=o.issuer AND i.subject=o.subject WHERE i.app_user_id=p_user AND o.revoked_at IS NULL) THEN
  RAISE EXCEPTION 'installation operator' USING ERRCODE='23514'; END IF;
 SELECT i.subject INTO s FROM public.app_external_identity i WHERE i.app_user_id=p_user AND i.issuer=p_issuer AND i.revoked_at IS NULL FOR UPDATE;
 IF s IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT s,u.person_id;
END; $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.external_login_admit(uuid,text,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.external_login_admit(uuid,text,text) TO ai_hr_app;
--> statement-breakpoint
-- People whose every login is deleted and who hold no employment: their address is free for a new login. Any tenant
-- administrator (the invitation and Users readers run under it); ids only.
CREATE FUNCTION app.released_login_person_ids()
RETURNS TABLE(person_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();
BEGIN
 IF t IS NULL OR app.current_user_id() IS NULL OR NOT app.is_admin() THEN RETURN; END IF;
 RETURN QUERY SELECT DISTINCT u.person_id FROM public.app_user_deletion d JOIN public.app_user u ON u.id=d.app_user_id AND u.tenant_id=d.tenant_id
  WHERE d.tenant_id=t AND u.person_id IS NOT NULL
   AND NOT EXISTS(SELECT 1 FROM public.app_user o WHERE o.tenant_id=t AND o.person_id=u.person_id
    AND NOT EXISTS(SELECT 1 FROM public.app_user_deletion x WHERE x.app_user_id=o.id))
   AND NOT EXISTS(SELECT 1 FROM public.employment e WHERE e.tenant_id=t AND e.person_id=u.person_id)
  ORDER BY 1;
END; $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.released_login_person_ids() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.released_login_person_ids() TO ai_hr_app;
--> statement-breakpoint
-- Whether a lower-cased address is held for sign-in by someone other than p_person: another person's live (not
-- deleted) login, or a pending or accepted invitation for another person who is not released. Private.
CREATE FUNCTION app.login_email_held(p_email text,p_person uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.app_user u JOIN public.person q ON q.id=u.person_id AND q.tenant_id=u.tenant_id
   WHERE u.tenant_id=app.current_tenant_id() AND lower(btrim(q.primary_email))=p_email AND q.id IS DISTINCT FROM p_person
    AND NOT EXISTS(SELECT 1 FROM public.app_user_deletion d WHERE d.app_user_id=u.id))
  OR EXISTS(SELECT 1 FROM public.app_invitation i WHERE i.tenant_id=app.current_tenant_id() AND lower(btrim(i.email))=p_email
   AND i.status IN ('pending','accepted') AND i.person_id IS DISTINCT FROM p_person
   AND (i.person_id IS NULL OR i.person_id NOT IN (SELECT r.person_id FROM app.released_login_person_ids() r)));
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.login_email_held(text,uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- Corrects the work email of an External person (no employment, no deleted login), or only proves the address is
-- free when p_person is NULL (a login linked to no person). Takes the same login-person lock as create_login_person.
-- Returns the person's previous email (NULL without a person).
CREATE FUNCTION app.external_login_contact_email(p_person uuid,p_email text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); e text:=lower(btrim(p_email)); before text;
BEGIN
 IF t IS NULL OR app.current_user_id() IS NULL OR NOT app.principal_snapshot_current() OR NOT app.is_group_admin() THEN
  RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 IF e IS NULL OR length(e)>255 OR e !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN
  RAISE EXCEPTION 'invalid email' USING ERRCODE='22023'; END IF;
 IF p_person IS NOT NULL THEN
  SELECT p.primary_email INTO before FROM public.person p WHERE p.id=p_person AND p.tenant_id=t AND p.voided_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.employment x WHERE x.tenant_id=t AND x.person_id=p_person ORDER BY x.id FOR UPDATE;
  IF EXISTS(SELECT 1 FROM public.employment x WHERE x.tenant_id=t AND x.person_id=p_person) THEN
   RAISE EXCEPTION 'internal login' USING ERRCODE='23514'; END IF;
  IF EXISTS(SELECT 1 FROM public.app_user u JOIN public.app_user_deletion d ON d.app_user_id=u.id WHERE u.tenant_id=t AND u.person_id=p_person) THEN
   RAISE EXCEPTION 'deleted login' USING ERRCODE='23514'; END IF;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('login-person:'||t::text||':'||e,0));
 IF app.login_email_held(e,p_person) THEN RAISE EXCEPTION 'email held' USING ERRCODE='23505'; END IF;
 IF p_person IS NOT NULL AND before IS DISTINCT FROM e THEN
  UPDATE public.person SET primary_email=e WHERE id=p_person AND tenant_id=t;
 END IF;
 RETURN before;
END; $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.external_login_contact_email(uuid,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.external_login_contact_email(uuid,text) TO ai_hr_app;
--> statement-breakpoint
-- The database side of Edit sign-in details for an admitted External login: a new username (NULL: unchanged) must not
-- be held by another manual login setup, and the login's own setup follows it; a new email (NULL: unchanged) goes
-- through external_login_contact_email. The encrypted credential and login index change in the caller's transaction.
CREATE FUNCTION app.external_login_change_details(p_user uuid,p_issuer text,p_username text,p_email text)
RETURNS TABLE(person_id uuid,previous_email text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE a record; before text;
BEGIN
 SELECT * INTO a FROM app.external_login_admit(p_user,p_issuer,'edit');
 IF p_username IS NOT NULL THEN
  IF p_username !~ '^[a-z0-9][a-z0-9._@+-]{2,63}$' OR p_username LIKE 'service-account-%' THEN
   RAISE EXCEPTION 'invalid username' USING ERRCODE='22023'; END IF;
  IF EXISTS(SELECT 1 FROM public.app_manual_identity_enrollment m WHERE m.issuer=p_issuer AND lower(m.username)=p_username
    AND m.status<>'cancelled' AND m.released_at IS NULL AND m.app_user_id IS DISTINCT FROM p_user) THEN
   RAISE EXCEPTION 'username held' USING ERRCODE='23505'; END IF;
  UPDATE public.app_manual_identity_enrollment m SET username=p_username
   WHERE m.app_user_id=p_user AND m.tenant_id=app.current_tenant_id() AND m.status<>'cancelled' AND m.released_at IS NULL;
 END IF;
 IF p_email IS NOT NULL THEN
  before:=app.external_login_contact_email(a.person_id,p_email);
  UPDATE public.app_manual_identity_enrollment m SET email=lower(btrim(p_email))
   WHERE m.app_user_id=p_user AND m.tenant_id=app.current_tenant_id() AND m.status<>'cancelled' AND m.released_at IS NULL;
 END IF;
 RETURN QUERY SELECT a.person_id,before;
END; $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.external_login_change_details(uuid,text,text,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.external_login_change_details(uuid,text,text,text) TO ai_hr_app;
--> statement-breakpoint
-- Deletes (tombstones) one admitted External login: archived_at is set (kept if already set), every identity binding
-- is revoked, the login's manual setup releases its username, and the fact is recorded once. Returns the subject.
CREATE FUNCTION app.external_login_delete(p_user uuid,p_issuer text,p_reason text)
RETURNS TABLE(subject text,person_id uuid,identities_revoked integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); a record; n integer;
BEGIN
 SELECT * INTO a FROM app.external_login_admit(p_user,p_issuer,'delete');
 IF p_reason IS NULL OR char_length(btrim(p_reason)) NOT BETWEEN 5 AND 500 THEN RAISE EXCEPTION 'invalid reason' USING ERRCODE='22023'; END IF;
 UPDATE public.app_user u SET archived_at=coalesce(u.archived_at,now()) WHERE u.id=p_user AND u.tenant_id=t;
 UPDATE public.app_external_identity i SET revoked_at=now() WHERE i.app_user_id=p_user AND i.revoked_at IS NULL;
 GET DIAGNOSTICS n=ROW_COUNT;
 UPDATE public.app_manual_identity_enrollment m SET released_at=now()
  WHERE m.app_user_id=p_user AND m.tenant_id=t AND m.released_at IS NULL;
 INSERT INTO public.app_user_deletion(tenant_id,app_user_id,deleted_by,reason) VALUES(t,p_user,actor,btrim(p_reason));
 RETURN QUERY SELECT a.subject,a.person_id,n;
END; $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.external_login_delete(uuid,text,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.external_login_delete(uuid,text,text) TO ai_hr_app;
--> statement-breakpoint
-- Every private auth record owned by the subject (credential, login index, history, lockout, remembered factors and
-- the session records internal_auth_revoke covers). Only for a subject whose binding is revoked and whose login has a
-- deletion fact in the current tenant. Returns how many records were deleted.
CREATE FUNCTION app.internal_auth_forget(p_subject uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE n integer;
BEGIN
 IF app.current_tenant_id() IS NULL OR NOT EXISTS(SELECT 1 FROM public.app_external_identity i
   JOIN public.app_user_deletion d ON d.app_user_id=i.app_user_id
   WHERE i.subject=p_subject::text AND i.revoked_at IS NOT NULL AND d.tenant_id=app.current_tenant_id()) THEN
  RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 DELETE FROM public.app_internal_auth_record WHERE owner_id=p_subject;
 GET DIAGNOSTICS n=ROW_COUNT;
 RETURN n;
END; $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.internal_auth_forget(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.internal_auth_forget(uuid) TO ai_hr_app;
--> statement-breakpoint
-- The tenant's deleted logins, one set-based read. Any tenant administrator: the Users list leaves deleted logins out
-- for company-scoped administrators too. Ids only; who and why stay group-admin only.
CREATE FUNCTION app.deleted_login_ids()
RETURNS TABLE(app_user_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();
BEGIN
 IF t IS NULL OR app.current_user_id() IS NULL OR NOT app.is_admin() THEN RETURN; END IF;
 RETURN QUERY SELECT d.app_user_id FROM public.app_user_deletion d WHERE d.tenant_id=t ORDER BY d.app_user_id;
END; $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.deleted_login_ids() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.deleted_login_ids() TO ai_hr_app;
--> statement-breakpoint
-- Who deleted one login, when and why, with the actor's name. Group administrators only; no row otherwise.
CREATE FUNCTION app.login_deletion_fact(p_user uuid)
RETURNS TABLE(deleted_at timestamptz,deleted_by uuid,deleted_by_name text,reason text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();
BEGIN
 IF t IS NULL OR app.current_user_id() IS NULL OR NOT app.principal_snapshot_current() OR NOT app.is_group_admin() THEN RETURN; END IF;
 RETURN QUERY SELECT d.deleted_at,d.deleted_by,p.full_name,d.reason FROM public.app_user_deletion d
  LEFT JOIN public.app_user a ON a.id=d.deleted_by AND a.tenant_id=t LEFT JOIN public.person p ON p.id=a.person_id AND p.tenant_id=t
  WHERE d.tenant_id=t AND d.app_user_id=p_user;
END; $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.login_deletion_fact(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.login_deletion_fact(uuid) TO ai_hr_app;
--> statement-breakpoint
-- Login identity (latest: 0676_employment_import_void.sql): a voided person, or a person whose every login is deleted
-- and who holds no employment, no longer holds its email.
CREATE OR REPLACE FUNCTION app.create_login_person(p_name text,p_email text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_person uuid;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('access-configuration:'||app.current_tenant_id()::text,0));
 IF NOT app.access_legacy_configuration_permitted(NULL,NULL,NULL) OR NOT EXISTS(SELECT 1 FROM public.app_user u JOIN public.role_assignment r
   ON r.app_user_id=u.id AND r.tenant_id=u.tenant_id
   WHERE u.id=app.current_user_id() AND u.tenant_id=app.current_tenant_id()
   AND NOT app.login_blocked(u.id)
   AND (r.role='super_admin' OR (r.role='hr_admin' AND r.company_id IS NULL))) THEN
  RAISE EXCEPTION 'manual_identity_forbidden' USING ERRCODE='insufficient_privilege';
 END IF;
 IF p_name IS NULL OR length(btrim(p_name)) NOT BETWEEN 1 AND 200
 OR p_email IS NULL OR length(p_email)>255 OR p_email<>lower(btrim(p_email))
 OR p_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN
  RAISE EXCEPTION 'manual_identity_invalid';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('login-person:'||app.current_tenant_id()::text||':'||p_email,0));
 IF EXISTS(SELECT 1 FROM public.person p WHERE p.tenant_id=app.current_tenant_id() AND p.voided_at IS NULL AND lower(btrim(p.primary_email))=p_email
   AND p.id NOT IN (SELECT r.person_id FROM app.released_login_person_ids() r)) THEN
  RAISE EXCEPTION 'manual_identity_conflict';
 END IF;
 INSERT INTO public.person(tenant_id,full_name,primary_email)
 VALUES(app.current_tenant_id(),btrim(p_name),p_email) RETURNING id INTO v_person;
 PERFORM app.append_auth_event(app.current_tenant_id(),'person',v_person,'person.login-contact-created','user',app.current_user_id(),
   jsonb_build_object('personId',v_person));
 RETURN v_person;
END;
$$;
