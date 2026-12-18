-- 10160 — Support Tickets: ticket notices by email (board f092b402), 18 December 2026.
--
-- Owner 18 Dec 2026: Support ticket emails are opt-in like every other email type (superseding the plan's default-on).
--  1. A new workflow email category, support_tickets. notification_email_policy_category_check is restated with it
--     (last restated in 0603). No policy row is inserted: every customer's switch stays off until a group administrator
--     turns it on (as 0527/0564), and each person opts in through the existing verified-identity consent flow.
--  2. app.notification_email_enqueue (last restated in 0564) is restated with support_tickets in its category list;
--     nothing else in it changes (policy, consent binding, verified identity, login block and admin scope unchanged).
--  3. app.private_workflow_mail (last restated in 4200) gains one branch: for the five writer notices (replied,
--     info-requested, resolved, closed, desk-reopened) under support_tickets, the email carries only the Ticket ID in
--     six languages, and only when the delivery's recipient is the ticket's writer; otherwise no message (skipped).
--     Both delivery paths read it (embedded login: app.private_workflow_mail; the compatibility relay:
--     identity_email.private_workflow_mail, which wraps it), so no relay template changes.
--  4. app.assistant_module_action_review_complete (0622), the Assistant's own email-preferences completion check, is
--     restated with support_tickets in its fixed category list (it requires one preference row per category), so the
--     Assistant preference flow keeps completing once preference saving writes the new category's row.
--
-- Not changed: identity_email.delivery_target and its employment/letter halves, contact erasure, preference saving,
-- the in-app notices, desk notices (bell only) and internal notes (they raise no event, so they never email).
-- Locks: ACCESS EXCLUSIVE on notification_email_policy for the constraint swap (a small per-tenant table; the new
-- constraint is validated against existing rows, all of which hold old categories); catalogue locks for the functions.
DO $support_ticket_email_predecessor$
DECLARE p pg_catalog.pg_proc%ROWTYPE; held text[]; expected text[]:=ARRAY['attendance','claims','delegation','leave','letters','notice','offboarding','onboarding','payroll','performance','profile','readiness','review','rewards','toil','employee_master_reports'];
BEGIN
 SELECT * INTO STRICT p FROM pg_catalog.pg_proc WHERE oid='app.notification_email_enqueue(uuid,text,bigint)'::regprocedure;
 IF pg_catalog.md5(p.prosrc) IS DISTINCT FROM 'd6e769c5f50a662a43edeb3ddf49bf44' OR NOT p.prosecdef OR p.provolatile<>'v' THEN
  RAISE EXCEPTION 'Unexpected app.notification_email_enqueue(uuid,text,bigint) predecessor' USING ERRCODE='55000';
 END IF;
 SELECT * INTO STRICT p FROM pg_catalog.pg_proc WHERE oid='app.private_workflow_mail(uuid,uuid,text,boolean)'::regprocedure;
 IF pg_catalog.md5(p.prosrc) IS DISTINCT FROM '59b83a3de40143fce007f98834f687c8' OR NOT p.prosecdef OR p.provolatile<>'s' THEN
  RAISE EXCEPTION 'Unexpected app.private_workflow_mail(uuid,uuid,text,boolean) predecessor' USING ERRCODE='55000';
 END IF;
 SELECT * INTO STRICT p FROM pg_catalog.pg_proc WHERE oid='app.assistant_module_action_review_complete(uuid,text,text,uuid)'::regprocedure;
 IF pg_catalog.md5(p.prosrc) IS DISTINCT FROM 'f9d333821b93cf5b509c521bb60bb0d3' OR NOT p.prosecdef OR p.provolatile<>'v' THEN
  RAISE EXCEPTION 'Unexpected app.assistant_module_action_review_complete(uuid,text,text,uuid) predecessor' USING ERRCODE='55000';
 END IF;
 SELECT array_agg(m[1] ORDER BY m[1]) INTO held
  FROM pg_catalog.pg_constraint c CROSS JOIN LATERAL regexp_matches(pg_catalog.pg_get_constraintdef(c.oid),'''([a-z_]+)''','g') m
  WHERE c.conrelid='public.notification_email_policy'::regclass AND c.conname='notification_email_policy_category_check';
 IF held IS DISTINCT FROM (SELECT array_agg(x ORDER BY x) FROM unnest(expected) x) THEN
  RAISE EXCEPTION 'Unexpected notification_email_policy_category_check predecessor' USING ERRCODE='55000';
 END IF;
END;
$support_ticket_email_predecessor$;
--> statement-breakpoint
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
ALTER TABLE notification_email_policy DROP CONSTRAINT notification_email_policy_category_check;
--> statement-breakpoint
ALTER TABLE notification_email_policy ADD CONSTRAINT notification_email_policy_category_check CHECK(category IN
 ('attendance','claims','delegation','leave','letters','notice','offboarding','onboarding','payroll','performance','profile','readiness','review','rewards','support_tickets','toil','employee_master_reports'));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.notification_email_enqueue(p_notification uuid,p_category text,p_sequence bigint)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT app.is_admin() THEN RAISE EXCEPTION 'notification dispatcher required' USING ERRCODE='insufficient_privilege'; END IF;
 INSERT INTO notification_delivery(tenant_id,notification_id,channel,recipient_user_id,source_event_id,kind,category)
 SELECT n.tenant_id,n.id,'email',u.id,n.source_event_id,n.kind,p_category
 FROM notification n JOIN domain_event ev ON ev.id=n.source_event_id AND ev.tenant_id=n.tenant_id
 JOIN employment e ON e.id=n.recipient_employment_id AND e.tenant_id=n.tenant_id
 JOIN app_user u ON u.person_id=e.person_id AND u.tenant_id=n.tenant_id
 JOIN notification_pref pref ON pref.tenant_id=n.tenant_id AND pref.recipient_employment_id=e.id
   AND pref.category=p_category AND pref.channel='email' AND pref.enabled
   AND pref.email_consent_user_id=u.id AND pref.email_after_sequence IS NOT NULL AND ev.sequence>pref.email_after_sequence
 JOIN notification_email_policy policy ON policy.tenant_id=n.tenant_id AND policy.category=p_category
   AND policy.enabled AND ev.sequence>policy.after_sequence
 WHERE n.id=p_notification AND n.tenant_id=app.current_tenant_id() AND ev.sequence=p_sequence
 AND app.can_admin_employment(e.id)
 AND p_category IN ('attendance','claims','delegation','leave','notice','offboarding','onboarding','payroll','performance','profile','readiness','review','rewards','support_tickets','toil') AND NOT app.login_blocked(u.id)
 AND EXISTS(SELECT 1 FROM app_external_identity i WHERE i.app_user_id=u.id AND i.revoked_at IS NULL)
 ON CONFLICT DO NOTHING;
END; $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.private_workflow_mail(p_delivery uuid,p_token uuid,p_origin text,p_compatibility boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE target record;d notification_delivery;e domain_event;message jsonb;open_count integer;ticket_no text;
BEGIN
 IF p_compatibility THEN
  SELECT * INTO target FROM identity_email.delivery_target(p_delivery,p_token,p_origin);
 ELSE
  SELECT * INTO target FROM app.internal_auth_notification_target(p_delivery,p_token,p_origin);
 END IF;
 IF NOT FOUND THEN RETURN jsonb_build_object('required',true,'message',NULL);END IF;
 SELECT * INTO d FROM notification_delivery WHERE id=p_delivery AND recipient_user_id=target.user_id;
 IF NOT FOUND THEN RETURN jsonb_build_object('required',true,'message',NULL);END IF;
 SELECT * INTO e FROM domain_event WHERE id=d.source_event_id AND tenant_id=d.tenant_id;
 IF e.event_type='probation.notification-due' THEN
  IF to_regprocedure('app.probation_notification_content(uuid,uuid,uuid)') IS NOT NULL THEN
   EXECUTE 'SELECT app.probation_notification_content($1,$2,$3)' INTO message USING d.tenant_id,e.id,target.user_id;
  END IF;
 ELSIF e.event_type='contract.notification-due' THEN
  IF to_regprocedure('app.contract_notification_content(uuid,uuid,uuid)') IS NOT NULL THEN
   EXECUTE 'SELECT app.contract_notification_content($1,$2,$3)' INTO message USING d.tenant_id,e.id,target.user_id;
  END IF;
 ELSIF e.event_type='teras-loop.employee-digest-queued' THEN
  open_count:=app.employee_loop_digest_open_count(e);
  IF open_count>0 THEN
   message:=CASE target.locale
    WHEN 'ms' THEN jsonb_build_object('subject','Ringkasan tindakan harian anda','body',format('%s perkara memerlukan perhatian anda. Buka Hari Ini untuk menyemak senarai dan membuat tindakan.',open_count))
    WHEN 'zh' THEN jsonb_build_object('subject','您的每日待办摘要','body',format('您有 %s 项待办事项。请打开「今天」查看并处理。',open_count))
    WHEN 'vi' THEN jsonb_build_object('subject','Tóm tắt việc cần làm hằng ngày','body',format('Có %s việc cần bạn xử lý. Mở Hôm nay để xem danh sách và thực hiện.',open_count))
    WHEN 'ta' THEN jsonb_build_object('subject','உங்கள் தினசரி பணி சுருக்கம்','body',format('%s பணிகளுக்கு உங்கள் கவனம் தேவை. பட்டியலைப் பார்க்கவும் செயல்படவும் இன்றைய பக்கத்தைத் திறக்கவும்.',open_count))
    WHEN 'th' THEN jsonb_build_object('subject','สรุปสิ่งที่ต้องทำประจำวัน','body',format('มี %s รายการที่คุณต้องดำเนินการ เปิดหน้าวันนี้เพื่อดูรายการและดำเนินการ',open_count))
    ELSE jsonb_build_object('subject','Your daily action digest','body',format('%s item%s need%s your attention. Open Today to review and act on the list.',open_count,
     CASE WHEN open_count=1 THEN '' ELSE 's' END, CASE WHEN open_count=1 THEN 's' ELSE '' END))
   END;
  END IF;
 ELSIF e.aggregate_type='support-ticket' AND d.category='support_tickets'
  AND e.event_type IN ('support-ticket.replied','support-ticket.info-requested','support-ticket.resolved','support-ticket.closed','support-ticket.desk-reopened') THEN
  -- f092b402 (10160): only the Ticket ID, and only for the person who raised the ticket. Never its subject, description,
  -- messages, internal notes or files. Anyone else (or a draft, or a ticket of another tenant) gets no message: skipped.
  SELECT t.ticket_no INTO ticket_no FROM support_ticket t
   WHERE t.id=e.aggregate_id AND t.tenant_id=d.tenant_id AND t.reporter_user_id=target.user_id AND t.status<>'draft'
    AND t.ticket_no ~ '^TKT-[0-9]{4}-[0-9]{6,}$';
  IF ticket_no IS NOT NULL THEN
   message:=CASE target.locale
    WHEN 'ms' THEN jsonb_build_object('subject',format('Tiket sokongan %s',ticket_no),'body',format('Terdapat kemas kini pada tiket sokongan anda %s. Buka tiket dalam AIHR untuk melihatnya.',ticket_no))
    WHEN 'zh' THEN jsonb_build_object('subject',format('支持工单 %s',ticket_no),'body',format('您的支持工单 %s 有更新。请在 AIHR 中打开工单查看。',ticket_no))
    WHEN 'vi' THEN jsonb_build_object('subject',format('Phiếu hỗ trợ %s',ticket_no),'body',format('Phiếu hỗ trợ %s của bạn có cập nhật. Mở phiếu trong AIHR để xem.',ticket_no))
    WHEN 'ta' THEN jsonb_build_object('subject',format('ஆதரவு டிக்கெட் %s',ticket_no),'body',format('உங்கள் ஆதரவு டிக்கெட் %s இல் புதுப்பிப்பு உள்ளது. பார்க்க AIHR இல் டிக்கெட்டைத் திறக்கவும்.',ticket_no))
    WHEN 'th' THEN jsonb_build_object('subject',format('ทิกเก็ตช่วยเหลือ %s',ticket_no),'body',format('ทิกเก็ตช่วยเหลือ %s ของคุณมีการอัปเดต เปิดทิกเก็ตใน AIHR เพื่อดู',ticket_no))
    ELSE jsonb_build_object('subject',format('Support ticket %s',ticket_no),'body',format('There is an update on your support ticket %s. Open the ticket in AIHR to see it.',ticket_no))
   END;
  END IF;
 ELSE RETURN jsonb_build_object('required',false,'message',NULL);
 END IF;
 RETURN jsonb_build_object('required',true,'message',message);
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.assistant_module_action_review_complete(p_id uuid,p_kind text,p_reviewed_digest text,p_event uuid) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r app.assistant_own_leave_review%ROWTYPE;d public.domain_event%ROWTYPE;t uuid:=app.current_tenant_id();u uuid:=app.current_user_id();
 categories text[]:=ARRAY['attendance','claims','delegation','leave','notice','offboarding','payroll','onboarding','performance','profile','readiness','review','rewards','support_tickets','toil','employee_master_reports'];
BEGIN
 IF p_kind IS DISTINCT FROM 'notifications.email_preferences.save' OR t IS NULL OR u IS NULL
  OR current_setting('transaction_isolation')<>'read committed' OR current_setting('transaction_read_only')<>'off' THEN
  RAISE EXCEPTION 'Module review unavailable' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('access-configuration:'||t::text,0));
 SELECT * INTO r FROM app.assistant_own_leave_review WHERE id=p_id AND action_kind=p_kind AND tenant_id=t AND user_id=u FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Module review unavailable' USING ERRCODE='42501';END IF;
 PERFORM app._assistant_own_leave_review_identity(r.person_id,r.employment_id,r.company_id);
 IF p_event IS NULL THEN RAISE EXCEPTION 'Module review unavailable' USING ERRCODE='42501';END IF;
 IF r.state='completed' THEN
  IF r.notification_event_id IS DISTINCT FROM p_event THEN RAISE EXCEPTION 'Module review unavailable' USING ERRCODE='42501';END IF;
 ELSIF r.state='awaiting_confirmation' AND clock_timestamp()<r.expires_at THEN
  IF p_reviewed_digest IS DISTINCT FROM r.reviewed_digest THEN RAISE EXCEPTION 'Module review unavailable' USING ERRCODE='42501';END IF;
  SELECT * INTO d FROM public.domain_event WHERE id=p_event AND tenant_id=t AND actor_type='user' AND actor_id=u
   AND aggregate_type='employment' AND aggregate_id=r.employment_id AND subject_employment_id=r.employment_id
   AND event_type='notification-email.consent-changed' AND xmin=pg_current_xact_id()::xid;
  IF NOT FOUND OR jsonb_typeof(d.payload->'enabledCategories') IS DISTINCT FROM 'array'
   OR (d.payload-'enabledCategories'-'locale')<>'{}'::jsonb
   OR d.payload->>'locale' IS NULL OR d.payload->>'locale' NOT IN ('en','ms','zh','vi','ta','th') THEN
   RAISE EXCEPTION 'Module review unavailable' USING ERRCODE='42501';END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(d.payload->'enabledCategories') v
    WHERE jsonb_typeof(v)<>'string' OR NOT (v#>>'{}')=ANY(categories))
   OR jsonb_array_length(d.payload->'enabledCategories')<>(SELECT count(DISTINCT v) FROM jsonb_array_elements(d.payload->'enabledCategories') v)
   OR (SELECT count(*) FROM public.notification_pref p WHERE p.tenant_id=t AND p.recipient_employment_id=r.employment_id AND p.channel='email')<>cardinality(categories)
   OR EXISTS(SELECT 1 FROM public.notification_pref p WHERE p.tenant_id=t AND p.recipient_employment_id=r.employment_id AND p.channel='email'
    AND (NOT p.category=ANY(categories) OR p.xmin<>pg_current_xact_id()::xid
     OR p.enabled IS DISTINCT FROM ((d.payload->'enabledCategories') ? p.category)
     OR p.email_locale IS DISTINCT FROM d.payload->>'locale'
     OR (p.enabled AND p.email_consent_user_id IS DISTINCT FROM u))) THEN
   RAISE EXCEPTION 'Module review unavailable' USING ERRCODE='42501';END IF;
  UPDATE app.assistant_own_leave_review SET intent_digest=NULL,reviewed_digest=NULL,state='completed',notification_event_id=p_event WHERE id=r.id;
  DELETE FROM app.assistant_own_leave_review_content WHERE action_id=r.id;
 ELSE RAISE EXCEPTION 'Module review unavailable' USING ERRCODE='42501';END IF;
 RETURN app._assistant_module_action_review_json(r.id);
END $$;
