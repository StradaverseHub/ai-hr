-- Board 179689a3: Security Center > Users. First-time login temporary password for Pending Activation accounts.
--
-- A group administrator sets a username and a temporary password for a person waiting for a login (or replaces it while
-- the login has never been used). The login is created through the existing manual setup (0526) and stays Pending
-- Activation until the employee's first session: forced password change and authenticator enrolment first. An open
-- invitation and the temporary password work side by side; whichever the employee completes first activates the
-- account and the other is withdrawn in the same transaction, so a person never ends with a second way in.
--
-- 1. app_manual_identity_enrollment.awaiting_first_login_since (nullable, NULL on every existing row): set while the
--    login a manual setup produced is waiting for its first sign-in with a temporary password; cleared at that first
--    session or when an invitation withdraws the login. CHECK: only an active enrollment can await a first sign-in
--    (every existing writer leaves the column NULL; reviewed: reserve, prepare, link, finish, 7700 delete).
-- 2. Definers, each with a pinned search path, EXECUTE to ai_hr_app only:
--    app.first_login_role_admitted               the intended role ranks strictly below the actor (live grants);
--    app.manual_identity_await_first_login       marks a just-finished temporary-password setup (group admin);
--    app.first_login_password_admit              admission for replace/rename of a pending login, and its writes;
--    app.manual_identity_first_login_complete    the first session: revoke the person's open invitations, clear mark;
--    app.identity_invitation_replaceable_subject the pending manual subject an invitation would withdraw (lock order).
-- 3. app.consume_identity_invitation (latest body 0526) is re-created with the same signature, owner, SECURITY DEFINER,
--    search path and grants. New: when the invited person's only login is a manual login awaiting its first sign-in,
--    the invitation withdraws it (binding revoked, its private auth records deleted, its username released) and binds
--    the accepting identity to the same login. A login carrying a grant the invitation does not confer is refused,
--    exactly as guard B of app.consume_invitation refuses a rebind. Everything else is unchanged.
-- No CREATE POLICY, no table grant, no backfill. No password, token or secret is ever a parameter or an event field.
ALTER TABLE public.app_manual_identity_enrollment ADD COLUMN awaiting_first_login_since timestamp with time zone;
--> statement-breakpoint
ALTER TABLE public.app_manual_identity_enrollment ADD CONSTRAINT manual_identity_awaiting_first_login_active
 CHECK (awaiting_first_login_since IS NULL OR status='active');
--> statement-breakpoint
-- The role a temporary-password login will carry must rank strictly below the actor's highest live role (super_admin 3,
-- group hr_admin 2, company hr_admin 1, others 0; the ranking of 7700 and the open account-action authority change).
CREATE FUNCTION app.first_login_role_admitted(p_issuer text,p_role text,p_company uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF app.current_tenant_id() IS NULL OR app.current_user_id() IS NULL OR p_role IS NULL THEN RETURN false; END IF;
 IF NOT app.principal_snapshot_current() OR NOT app.manual_identity_authorized(p_issuer) THEN RETURN false; END IF;
 RETURN (CASE WHEN p_role='super_admin' THEN 3 WHEN p_role='hr_admin' AND p_company IS NULL THEN 2 WHEN p_role='hr_admin' THEN 1 ELSE 0 END)
  < app.external_login_rank(app.current_user_id());
END; $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.first_login_role_admitted(text,text,uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.first_login_role_admitted(text,text,uuid) TO ai_hr_app;
--> statement-breakpoint
-- After app.manual_identity_finish: the login is enabled but has never been used. Group administrators only (through
-- app.manual_identity_read). Idempotent.
CREATE FUNCTION app.manual_identity_await_first_login(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v public.app_manual_identity_enrollment%ROWTYPE;
BEGIN
 SELECT * INTO v FROM app.manual_identity_read(p_id,true);
 IF v.status<>'active' OR v.released_at IS NOT NULL OR NOT EXISTS(SELECT 1 FROM public.app_external_identity i
   WHERE i.issuer=v.issuer AND i.subject=v.subject AND i.app_user_id=v.app_user_id AND i.revoked_at IS NULL) THEN
  RAISE EXCEPTION 'manual_identity_conflict'; END IF;
 IF v.awaiting_first_login_since IS NULL THEN
  UPDATE public.app_manual_identity_enrollment SET awaiting_first_login_since=now() WHERE id=p_id;
 END IF;
END; $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.manual_identity_await_first_login(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.manual_identity_await_first_login(uuid) TO ai_hr_app;
--> statement-breakpoint
-- Admission for replacing the temporary password (and optionally the username) of a manual login that has not been
-- used yet. Group administrators only (live grants), never the actor's own login, the 2106 scope proof (which takes the
-- exclusive Access lock and locks the login, person and employment rows), not deleted or merged away, and a target
-- ranking strictly below the actor. The caller proves the pending state on the encrypted credential under the subject
-- lock. With p_apply the enrollment is marked as awaiting its first sign-in and, when given, takes the new username:
-- manual_identity_username_uq refuses a username another manual setup holds. Returns the identity subject.
CREATE FUNCTION app.first_login_password_admit(p_user uuid,p_issuer text,p_username text,p_apply boolean) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); s text; v public.app_manual_identity_enrollment%ROWTYPE;
BEGIN
 IF t IS NULL OR actor IS NULL OR p_user IS NULL OR p_apply IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 IF NOT app.principal_snapshot_current() OR NOT app.manual_identity_authorized(p_issuer) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 IF p_user=actor THEN RAISE EXCEPTION 'own login' USING ERRCODE='23514'; END IF;
 s:=app.account_management_subject(p_user,p_issuer);
 IF s IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public.app_user_deletion d WHERE d.app_user_id=p_user) THEN RAISE EXCEPTION 'deleted login' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT 1 FROM public.app_user_merge m WHERE m.tenant_id=t AND m.undone_at IS NULL AND m.merged_app_user_id=p_user) THEN
  RAISE EXCEPTION 'merged login' USING ERRCODE='23514'; END IF;
 IF app.external_login_rank(p_user)>=app.external_login_rank(actor) THEN RAISE EXCEPTION 'higher authority' USING ERRCODE='42501'; END IF;
 SELECT * INTO v FROM public.app_manual_identity_enrollment e
  WHERE e.tenant_id=t AND e.app_user_id=p_user AND e.issuer=p_issuer AND e.subject=s AND e.status='active' AND e.released_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'not pending' USING ERRCODE='23514'; END IF;
 IF p_apply THEN
  IF p_username IS NOT NULL AND p_username<>v.username THEN
   IF p_username !~ '^[a-z0-9][a-z0-9._@+-]{2,63}$' OR p_username LIKE 'service-account-%' THEN
    RAISE EXCEPTION 'invalid username' USING ERRCODE='22023'; END IF;
   UPDATE public.app_manual_identity_enrollment SET username=p_username WHERE id=v.id;
  END IF;
  UPDATE public.app_manual_identity_enrollment SET awaiting_first_login_since=coalesce(awaiting_first_login_since,now()) WHERE id=v.id;
 END IF;
 RETURN s;
END; $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.first_login_password_admit(uuid,text,text,boolean) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.first_login_password_admit(uuid,text,text,boolean) TO ai_hr_app;
--> statement-breakpoint
-- The employee's first session after a temporary password (lib/internal-auth/service.ts makeSession, under the subject
-- lock, after the forced change and authenticator enrolment). Revokes the person's open invitations and clears the
-- mark, in the same transaction as the session. Lock order is the one app.consume_identity_invitation uses: the
-- person's open invitations, then the enrollment row. The identity must still be bound. Returns the invitations revoked.
CREATE FUNCTION app.manual_identity_first_login_complete(p_issuer text,p_subject text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v public.app_manual_identity_enrollment%ROWTYPE; inv record; n integer:=0;
BEGIN
 SELECT * INTO v FROM public.app_manual_identity_enrollment e
  WHERE e.issuer=p_issuer AND e.subject=p_subject AND e.status='active' AND e.released_at IS NULL;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.app_external_identity i
   WHERE i.issuer=p_issuer AND i.subject=p_subject AND i.app_user_id=v.app_user_id AND i.revoked_at IS NULL) THEN
  RAISE EXCEPTION 'first login refused' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.app_invitation i WHERE i.tenant_id=v.tenant_id AND i.person_id=v.person_id AND i.status='pending' ORDER BY i.id FOR UPDATE;
 SELECT * INTO v FROM public.app_manual_identity_enrollment e WHERE e.id=v.id FOR UPDATE;
 IF v.status<>'active' OR v.released_at IS NOT NULL THEN RAISE EXCEPTION 'first login refused' USING ERRCODE='42501'; END IF;
 FOR inv IN UPDATE public.app_invitation i SET status='revoked'
   WHERE i.tenant_id=v.tenant_id AND i.person_id=v.person_id AND i.status='pending' RETURNING i.id,i.email LOOP
  PERFORM app.append_auth_event(v.tenant_id,'app-invitation',inv.id,'app-user.invitation.revoked','system',NULL,
   jsonb_build_object('email',inv.email,'reason','first-login-password'));
  n:=n+1;
 END LOOP;
 UPDATE public.app_manual_identity_enrollment SET awaiting_first_login_since=NULL WHERE id=v.id AND awaiting_first_login_since IS NOT NULL;
 RETURN n;
END; $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.manual_identity_first_login_complete(text,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.manual_identity_first_login_complete(text,text) TO ai_hr_app;
--> statement-breakpoint
-- The subject of the pending manual login an invitation (proved by its raw token) would withdraw, or NULL. Invitation
-- acceptance takes that subject's lock before the username and invitation locks, the order sign-in already holds.
CREATE FUNCTION app.identity_invitation_replaceable_subject(p_raw_token text,p_issuer text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT e.subject FROM public.app_invitation i
 JOIN public.app_manual_identity_enrollment e ON e.tenant_id=i.tenant_id AND e.person_id=i.person_id
 WHERE i.token_hash=encode(sha256(convert_to(p_raw_token,'UTF8')),'hex') AND i.status='pending' AND i.expires_at>now()
  AND e.issuer=p_issuer AND e.status='active' AND e.released_at IS NULL AND e.awaiting_first_login_since IS NOT NULL
 ORDER BY e.created_at,e.id LIMIT 1;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.identity_invitation_replaceable_subject(text,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.identity_invitation_replaceable_subject(text,text) TO ai_hr_app;
--> statement-breakpoint
-- Restated from 0526. Marked "7840" lines are new; every other line is unchanged.
CREATE OR REPLACE FUNCTION app.consume_identity_invitation(p_raw_token text,p_issuer text,p_subject text,p_email text)
RETURNS TABLE(app_user_id uuid,tenant_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_inv public.app_invitation%ROWTYPE;
  v_existing uuid;
  v_legacy text;
  v_result record;
  v_replace public.app_manual_identity_enrollment%ROWTYPE; -- 7840
  v_forgotten integer:=0; -- 7840
BEGIN
  IF p_issuer IS NULL OR p_issuer='' OR p_subject IS NULL OR p_subject='' OR p_email IS NULL THEN RETURN; END IF;
  SELECT * INTO v_inv FROM public.app_invitation i
    WHERE i.token_hash=encode(sha256(convert_to(p_raw_token,'UTF8')),'hex')
      AND i.status='pending' AND i.expires_at>now() AND lower(i.email)=lower(p_email)
    FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM 1 FROM public.person p WHERE p.id=v_inv.person_id AND p.tenant_id=v_inv.tenant_id FOR UPDATE;
  SELECT i.app_user_id,u.workos_user_id INTO v_existing,v_legacy
    FROM public.app_external_identity i JOIN public.app_user u ON u.id=i.app_user_id
    WHERE i.issuer=p_issuer AND i.subject=p_subject AND i.revoked_at IS NULL;
  IF v_existing IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.app_user u WHERE u.id=v_existing AND u.tenant_id=v_inv.tenant_id) THEN
    RAISE EXCEPTION 'identity belongs to another tenant' USING ERRCODE='insufficient_privilege';
  END IF;
  -- 7840: the invitation completed first, so it withdraws the person's manual login that has never been used. The
  -- login keeps its id; only a login whose sole identity is that manual one, and whose grants the invitation confers
  -- (guard B of app.consume_invitation), is taken over by the accepting identity.
  IF v_inv.person_id IS NOT NULL AND v_existing IS NULL THEN
    SELECT e.* INTO v_replace FROM public.app_manual_identity_enrollment e
      WHERE e.tenant_id=v_inv.tenant_id AND e.person_id=v_inv.person_id AND e.issuer=p_issuer AND e.status='active'
        AND e.released_at IS NULL AND e.awaiting_first_login_since IS NOT NULL
      FOR UPDATE;
    IF FOUND THEN
      IF NOT EXISTS(SELECT 1 FROM public.app_external_identity i WHERE i.issuer=v_replace.issuer AND i.subject=v_replace.subject
           AND i.app_user_id=v_replace.app_user_id AND i.revoked_at IS NULL)
         OR EXISTS(SELECT 1 FROM public.app_external_identity i WHERE i.app_user_id=v_replace.app_user_id
           AND NOT (i.issuer=v_replace.issuer AND i.subject=v_replace.subject)) THEN
        RAISE EXCEPTION 'invitation cannot replace an enrolled identity' USING ERRCODE='insufficient_privilege';
      END IF;
      IF EXISTS(SELECT 1 FROM public.role_assignment ra WHERE ra.app_user_id=v_replace.app_user_id
           AND NOT app.invitation_confers(v_inv.role::text,v_inv.company_id,ra.role::text,ra.company_id)) THEN
        RAISE EXCEPTION 'invitation refused: the login awaiting its first sign-in carries a grant this invitation does not confer (invitation %)', v_inv.id
          USING ERRCODE='insufficient_privilege';
      END IF;
      UPDATE public.app_external_identity i SET revoked_at=now()
        WHERE i.issuer=v_replace.issuer AND i.subject=v_replace.subject AND i.revoked_at IS NULL;
      UPDATE public.app_user u SET workos_user_id='oidc:'||encode(sha256(convert_to(p_issuer||chr(10)||p_subject,'UTF8')),'hex')
        WHERE u.id=v_replace.app_user_id;
      UPDATE public.app_manual_identity_enrollment e SET awaiting_first_login_since=NULL,released_at=now() WHERE e.id=v_replace.id;
      IF v_replace.subject ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        DELETE FROM public.app_internal_auth_record r WHERE r.owner_id=v_replace.subject::uuid;
        GET DIAGNOSTICS v_forgotten=ROW_COUNT;
      END IF;
      PERFORM app.append_auth_event(v_inv.tenant_id,'app-user',v_replace.app_user_id,'app-user.first-login-password-withdrawn','system',NULL,
        jsonb_build_object('invitationId',v_inv.id,'enrollmentId',v_replace.id,'authRecordsRemoved',v_forgotten));
    END IF;
  END IF;
  IF v_inv.person_id IS NOT NULL AND EXISTS(
    SELECT 1 FROM public.app_user u JOIN public.app_external_identity i ON i.app_user_id=u.id
    WHERE u.tenant_id=v_inv.tenant_id AND u.person_id=v_inv.person_id AND u.id IS DISTINCT FROM v_existing
      AND (v_replace.id IS NULL OR NOT (i.issuer=v_replace.issuer AND i.subject=v_replace.subject)) -- 7840
  ) THEN RAISE EXCEPTION 'invitation cannot replace an enrolled identity' USING ERRCODE='insufficient_privilege'; END IF;
  IF v_existing IS NOT NULL AND (v_inv.person_id IS NULL OR app.login_blocked(v_existing)) THEN
    RAISE EXCEPTION 'existing identity requires its active person-targeted invitation' USING ERRCODE='insufficient_privilege';
  END IF;
  v_legacy:=COALESCE(v_legacy,'oidc:'||encode(sha256(convert_to(p_issuer||chr(10)||p_subject,'UTF8')),'hex'));
  SELECT * INTO v_result FROM app.consume_invitation(p_raw_token,v_legacy);
  IF v_result.app_user_id IS NULL THEN RETURN; END IF;
  IF v_existing IS NOT NULL AND v_existing<>v_result.app_user_id THEN
    RAISE EXCEPTION 'invitation target differs from enrolled identity' USING ERRCODE='insufficient_privilege';
  END IF;
  IF v_replace.id IS NOT NULL AND v_result.app_user_id<>v_replace.app_user_id THEN -- 7840
    RAISE EXCEPTION 'invitation target differs from the withdrawn login' USING ERRCODE='insufficient_privilege';
  END IF;
  INSERT INTO public.app_external_identity(issuer,subject,app_user_id)
    VALUES(p_issuer,p_subject,v_result.app_user_id) ON CONFLICT(issuer,subject) DO NOTHING;
  IF NOT EXISTS(SELECT 1 FROM public.app_external_identity i WHERE i.issuer=p_issuer AND i.subject=p_subject AND i.app_user_id=v_result.app_user_id AND i.revoked_at IS NULL) THEN
    RAISE EXCEPTION 'identity binding conflict' USING ERRCODE='insufficient_privilege';
  END IF;
  RETURN QUERY SELECT v_result.app_user_id::uuid,v_result.tenant_id::uuid;
END;
$$;
