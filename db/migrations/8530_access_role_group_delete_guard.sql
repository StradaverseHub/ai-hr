-- Board a9cfdca9 (Security Center Role / User Groups, first slice). Reserved 8530 (docs/MIGRATION-ALLOCATION.md).
-- Two CREATE OR REPLACE bodies of 0579 functions, otherwise byte-identical to their only definition:
--  1. app.access_configuration_editor_metadata adds 'groups' [{id, roleKey}] (access_group.legacy_key) so the Role
--     listing can tell default role groups from custom ones. Same configure gate, no personnel row, no new grant.
--  2. app.access_configuration_commit refuses retireGroup for a default role group ('access built in') and for a group
--     with any current member, direct or derived from role_assignment ('access assigned'), under the same tenant lock.
-- No table, column, view, policy, grant, owner or data change. Applies as the restricted owner.
CREATE OR REPLACE FUNCTION app.access_configuration_editor_metadata() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); result jsonb;
BEGIN
 IF NOT app.access_allowed_for(app.current_user_id(),'access.configure',NULL) THEN
  RAISE EXCEPTION 'access configuration unavailable' USING ERRCODE='42501';
 END IF;
 SELECT jsonb_build_object(
  'users',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',u.id,'label',COALESCE(NULLIF(p.full_name,''),u.id::text)) ORDER BY u.id)
   FROM public.app_user u LEFT JOIN public.person p ON p.id=u.person_id AND p.tenant_id=u.tenant_id WHERE u.tenant_id=t),'[]'::jsonb),
  'companies',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',c.id,'label',c.legal_name) ORDER BY c.id) FROM public.company c WHERE c.tenant_id=t),'[]'::jsonb),
  'groups',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',g.id,'roleKey',g.legacy_key) ORDER BY g.id) FROM public.access_group g WHERE g.tenant_id=t),'[]'::jsonb),
  'history',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',h.id,'at',h.occurred_at,'actorId',h.actor_id,
    'operation',CASE WHEN h.event_type='access-configuration.initialized' THEN 'initialized' ELSE h.payload->>'kind' END) ORDER BY h.sequence DESC)
   FROM (SELECT e.id,e.sequence,e.occurred_at,e.actor_id,e.event_type,e.payload FROM public.domain_event e
    WHERE e.tenant_id=t AND e.aggregate_type='access-configuration' AND e.aggregate_id=t
     AND e.event_type IN ('access-configuration.initialized','access-configuration.changed')
    ORDER BY e.sequence DESC LIMIT 100) h),'[]'::jsonb)
 ) INTO result;
 RETURN result;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.access_configuration_editor_metadata() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.access_configuration_editor_metadata() TO ai_hr_app;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.access_configuration_commit(expected uuid,expected_scope text,command jsonb,new_revision uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
 t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); actual uuid;
 kind text; gid uuid; uid uuid; cid uuid; cap text; mode text; enabled boolean;
 group_row public.access_group%ROWTYPE; grant_row record; entry jsonb; intersection uuid;
 audit jsonb; before_grants jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('access-configuration:'||t::text,0));
 IF NOT app.access_allowed_for(actor,'access.configure',NULL) THEN RAISE EXCEPTION 'access ceiling' USING ERRCODE='42501'; END IF;
 SELECT revision INTO actual FROM public.access_configuration WHERE tenant_id=t AND initialized FOR UPDATE;
 IF actual IS DISTINCT FROM expected OR expected_scope IS DISTINCT FROM app.access_scope_fingerprint() THEN RETURN false; END IF;
 IF new_revision IS NULL OR new_revision=expected OR jsonb_typeof(command) IS DISTINCT FROM 'object' THEN
  RAISE EXCEPTION 'access invalid' USING ERRCODE='23514';
 END IF;
 kind:=command->>'kind';
 audit:=jsonb_build_object('kind',kind,'beforeRevision',actual,'afterRevision',new_revision);
 IF kind='createGroup' THEN
  IF NOT app.access_command_keys(command,ARRAY['kind','groupId','name']) OR jsonb_typeof(command->'name')<>'string'
   OR length(btrim(command->>'name')) NOT BETWEEN 1 AND 100 OR command->>'name'<>btrim(command->>'name')
   OR command->>'name' ~ '[[:cntrl:]]' OR (SELECT count(*) FROM public.access_group WHERE tenant_id=t)>=256 THEN
   RAISE EXCEPTION 'access invalid' USING ERRCODE='23514';
  END IF;
  gid:=(command->>'groupId')::uuid;
  IF gid IS NULL THEN RAISE EXCEPTION 'access invalid' USING ERRCODE='23514'; END IF;
  INSERT INTO public.access_group(id,tenant_id,name) VALUES(gid,t,command->>'name');
  audit:=audit||jsonb_build_object('groupId',gid,'created',true);
 ELSIF kind='setOverride' THEN
  IF NOT app.access_command_keys(command,ARRAY['kind','userId','capabilityId','companyId','effect'])
   OR (command->'effect'<>'null'::jsonb AND command->>'effect' NOT IN ('allow','deny')) THEN
   RAISE EXCEPTION 'access invalid' USING ERRCODE='23514';
  END IF;
  uid:=(command->>'userId')::uuid; cid:=(command->>'companyId')::uuid; cap:=command->>'capabilityId'; mode:=command->>'effect';
  IF cap='access.system_admin' AND mode='allow' THEN RAISE EXCEPTION 'access invalid' USING ERRCODE='23514'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.app_user u WHERE u.id=uid AND u.tenant_id=t) THEN RAISE EXCEPTION 'access invalid' USING ERRCODE='23514'; END IF;
  PERFORM app.access_require_delegate(cap,cid);
  audit:=audit||jsonb_build_object('userId',uid,'capabilityId',cap,'companyId',cid,'beforeEffect',
   (SELECT o.effect FROM public.access_user_override o WHERE o.tenant_id=t AND o.user_id=uid AND o.capability_id=cap AND o.company_id IS NOT DISTINCT FROM cid AND o.retired_at IS NULL),'afterEffect',mode);
  UPDATE public.access_user_override SET retired_at=now() WHERE tenant_id=t AND user_id=uid AND capability_id=cap AND company_id IS NOT DISTINCT FROM cid AND retired_at IS NULL;
  IF mode IS NOT NULL THEN INSERT INTO public.access_user_override(tenant_id,user_id,capability_id,company_id,effect) VALUES(t,uid,cap,cid,mode); END IF;
 ELSE
  gid:=(command->>'groupId')::uuid;
  SELECT * INTO group_row FROM public.access_group WHERE id=gid AND tenant_id=t AND retired_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'access invalid' USING ERRCODE='23514'; END IF;
  IF kind='setMembership' THEN
   IF NOT app.access_command_keys(command,ARRAY['kind','groupId','userId','companyId','enabled']) OR jsonb_typeof(command->'enabled')<>'boolean' THEN
    RAISE EXCEPTION 'access invalid' USING ERRCODE='23514';
   END IF;
   uid:=(command->>'userId')::uuid; cid:=(command->>'companyId')::uuid; enabled:=(command->>'enabled')::boolean;
   IF NOT EXISTS(SELECT 1 FROM public.app_user u WHERE u.id=uid AND u.tenant_id=t AND (NOT enabled OR (u.archived_at IS NULL AND NOT app.login_blocked(u.id))))
    OR (cid IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.company c WHERE c.id=cid AND c.tenant_id=t))
    OR group_row.system_administrator
    OR EXISTS(SELECT 1 FROM public.access_effective_membership m WHERE m.tenant_id=t AND m.group_id=gid AND m.user_id=uid AND m.company_id IS NOT DISTINCT FROM cid AND m.derived) THEN
    RAISE EXCEPTION 'access invalid' USING ERRCODE='23514';
   END IF;
   FOR grant_row IN SELECT a.capability_id,a.company_id,c.scope FROM public.access_group_grant a JOIN public.access_capability c ON c.id=a.capability_id WHERE a.tenant_id=t AND a.group_id=gid AND a.retired_at IS NULL LOOP
    IF grant_row.scope='tenant' AND cid IS NOT NULL THEN CONTINUE; END IF;
    IF grant_row.company_id IS NULL THEN intersection:=cid;
    ELSIF cid IS NULL OR app.access_scope_covers(cid,grant_row.company_id,t) THEN intersection:=grant_row.company_id;
    ELSIF app.access_scope_covers(grant_row.company_id,cid,t) THEN intersection:=cid;
    ELSE CONTINUE; END IF;
    PERFORM app.access_require_delegate(grant_row.capability_id,intersection);
   END LOOP;
   IF enabled THEN
    IF NOT EXISTS(SELECT 1 FROM public.access_membership m WHERE m.tenant_id=t AND m.group_id=gid AND m.user_id=uid AND m.company_id IS NOT DISTINCT FROM cid AND m.retired_at IS NULL) THEN
     INSERT INTO public.access_membership(tenant_id,group_id,user_id,company_id) VALUES(t,gid,uid,cid);
    END IF;
   ELSE UPDATE public.access_membership SET retired_at=now() WHERE tenant_id=t AND group_id=gid AND user_id=uid AND company_id IS NOT DISTINCT FROM cid AND retired_at IS NULL;
   END IF;
   audit:=audit||jsonb_build_object('groupId',gid,'userId',uid,'companyId',cid,'enabled',enabled);
  ELSIF kind IN ('renameGroup','retireGroup','replaceGroupGrants') THEN
   FOR grant_row IN SELECT capability_id,company_id FROM public.access_group_grant WHERE tenant_id=t AND group_id=gid AND retired_at IS NULL LOOP
    PERFORM app.access_require_delegate(grant_row.capability_id,grant_row.company_id);
   END LOOP;
   IF kind='renameGroup' THEN
    IF NOT app.access_command_keys(command,ARRAY['kind','groupId','name']) OR jsonb_typeof(command->'name')<>'string'
     OR length(btrim(command->>'name')) NOT BETWEEN 1 AND 100 OR command->>'name'<>btrim(command->>'name') OR command->>'name' ~ '[[:cntrl:]]' THEN
     RAISE EXCEPTION 'access invalid' USING ERRCODE='23514';
    END IF;
    UPDATE public.access_group SET name=command->>'name' WHERE id=gid AND tenant_id=t;
    audit:=audit||jsonb_build_object('groupId',gid,'nameChanged',true);
   ELSIF kind='retireGroup' THEN
    IF NOT app.access_command_keys(command,ARRAY['kind','groupId']) THEN RAISE EXCEPTION 'access invalid' USING ERRCODE='23514'; END IF;
    IF group_row.system_administrator THEN RAISE EXCEPTION 'access last administrator' USING ERRCODE='23514'; END IF;
    -- Board a9cfdca9: default role groups stay; any other group is deleted only when no user holds it.
    IF group_row.legacy_key IS NOT NULL THEN RAISE EXCEPTION 'access built in' USING ERRCODE='23514'; END IF;
    IF EXISTS(SELECT 1 FROM public.access_effective_membership m WHERE m.tenant_id=t AND m.group_id=gid) THEN
     RAISE EXCEPTION 'access assigned' USING ERRCODE='23514';
    END IF;
    UPDATE public.access_group SET retired_at=now() WHERE id=gid AND tenant_id=t;
    audit:=audit||jsonb_build_object('groupId',gid,'retired',true);
   ELSE
    IF NOT app.access_command_keys(command,ARRAY['kind','groupId','grants']) OR jsonb_typeof(command->'grants')<>'array' OR jsonb_array_length(command->'grants')>256 THEN
     RAISE EXCEPTION 'access invalid' USING ERRCODE='23514';
    END IF;
    SELECT COALESCE(jsonb_agg(jsonb_build_object('capabilityId',capability_id,'companyId',company_id) ORDER BY capability_id,company_id NULLS FIRST),'[]'::jsonb)
     INTO before_grants FROM public.access_group_grant WHERE tenant_id=t AND group_id=gid AND retired_at IS NULL;
    FOR entry IN SELECT value FROM jsonb_array_elements(command->'grants') LOOP
     IF NOT app.access_command_keys(entry,ARRAY['capabilityId','companyId']) THEN RAISE EXCEPTION 'access invalid' USING ERRCODE='23514'; END IF;
     IF NOT group_row.system_administrator AND entry->>'capabilityId'='access.system_admin' THEN RAISE EXCEPTION 'access invalid' USING ERRCODE='23514'; END IF;
     PERFORM app.access_require_delegate(entry->>'capabilityId',(entry->>'companyId')::uuid);
    END LOOP;
    IF (SELECT count(*) FROM jsonb_array_elements(command->'grants'))<>(SELECT count(DISTINCT value) FROM jsonb_array_elements(command->'grants')) THEN
     RAISE EXCEPTION 'access invalid' USING ERRCODE='23514';
    END IF;
    UPDATE public.access_group_grant a SET retired_at=now() WHERE a.tenant_id=t AND a.group_id=gid AND a.retired_at IS NULL
     AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(command->'grants') e WHERE e->>'capabilityId'=a.capability_id AND (e->>'companyId')::uuid IS NOT DISTINCT FROM a.company_id);
    FOR entry IN SELECT value FROM jsonb_array_elements(command->'grants') LOOP
     IF NOT EXISTS(SELECT 1 FROM public.access_group_grant a WHERE a.tenant_id=t AND a.group_id=gid AND a.capability_id=entry->>'capabilityId' AND a.company_id IS NOT DISTINCT FROM (entry->>'companyId')::uuid AND a.retired_at IS NULL) THEN
      INSERT INTO public.access_group_grant(tenant_id,group_id,capability_id,company_id) VALUES(t,gid,entry->>'capabilityId',(entry->>'companyId')::uuid);
     END IF;
    END LOOP;
    audit:=audit||jsonb_build_object('groupId',gid,'beforeGrants',before_grants,'afterGrants',command->'grants');
   END IF;
  ELSE RAISE EXCEPTION 'access invalid' USING ERRCODE='23514'; END IF;
 END IF;
 IF (SELECT count(*) FROM public.access_membership WHERE tenant_id=t AND retired_at IS NULL)>100000
  OR (SELECT count(*) FROM public.access_user_override WHERE tenant_id=t AND retired_at IS NULL)>100000 THEN RAISE EXCEPTION 'access invalid' USING ERRCODE='23514'; END IF;
 PERFORM app.access_assert_administrator();
 UPDATE public.access_configuration SET revision=new_revision,updated_at=now() WHERE tenant_id=t AND revision=expected;
 IF NOT FOUND THEN RAISE EXCEPTION 'access changed' USING ERRCODE='40001'; END IF;
 INSERT INTO public.domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload)
 VALUES(t,'access-configuration',t,'access-configuration.changed','user',actor,audit);
 RETURN true;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.access_configuration_commit(uuid,text,jsonb,uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.access_configuration_commit(uuid,text,jsonb,uuid) TO ai_hr_app;
