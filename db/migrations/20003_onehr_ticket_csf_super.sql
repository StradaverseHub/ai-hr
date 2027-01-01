-- A ticket about the CSF scorecard (OneHR's request to remove an action plan) is the super administrator's alone, and
-- nobody is emailed about it, the writer included, as in OneHR. `onehr_topic` marks one and is fixed once sent. Nothing
-- here raises one yet. app.onehr_ticket_ids, the guard and app.onehr_ticket_reply_mail are 20000's and 20002's with that
-- rule; app.private_workflow_mail is 20002's with one condition on the update email.
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
ALTER TABLE public.support_ticket
 ADD COLUMN onehr_topic text,
 ADD CONSTRAINT support_ticket_onehr_topic CHECK (onehr_topic IS NULL OR (onehr AND onehr_topic = 'csf_remove_ap'));
--> statement-breakpoint
-- Where the writer works now; none for a writer with no employment.
CREATE FUNCTION app.onehr_ticket_writer_company(p_tenant uuid, p_employment uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT now_at.company_id FROM public.employment sent
  JOIN public.employment now_at ON now_at.person_id=sent.person_id AND now_at.tenant_id=sent.tenant_id AND now_at.voided_at IS NULL
 WHERE sent.id=p_employment AND sent.tenant_id=p_tenant
 ORDER BY now_at.hired_on<=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date DESC, now_at.hired_on DESC, now_at.id LIMIT 1;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_ticket_writer_company(uuid,uuid) FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_ticket_ids(p_act boolean) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH me AS MATERIALIZED (
  SELECT app.current_tenant_id() AS tenant_id, app.onehr_ye_super() AS super WHERE app.onehr_ticket_desk(p_act)
 ),
 reach AS MATERIALIZED (
  SELECT DISTINCT k.descendant_id AS company_id FROM me CROSS JOIN LATERAL app.access_company_closure_compute(me.tenant_id) k
  WHERE NOT me.super AND k.ancestor_id IN (SELECT app.onehr_my_scope())
 )
 SELECT coalesce(array_agg(t.id),'{}'::uuid[])
 FROM me JOIN public.support_ticket t ON t.tenant_id=me.tenant_id AND t.onehr AND t.status<>'draft'
 WHERE me.super OR (t.onehr_topic IS DISTINCT FROM 'csf_remove_ap'
  AND app.onehr_ticket_writer_company(t.tenant_id,t.reporter_employment_id) IN (SELECT company_id FROM reach));
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.support_ticket_onehr_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF TG_OP='UPDATE' AND (NEW.onehr,NEW.onehr_topic) IS DISTINCT FROM (OLD.onehr,OLD.onehr_topic) THEN
  RAISE EXCEPTION 'A support ticket keeps where it was sent from' USING ERRCODE='42501';
 END IF;
 IF NOT NEW.onehr THEN RETURN NEW; END IF;
 IF NEW.status='draft' THEN RAISE EXCEPTION 'An OneHR ticket is sent at once' USING ERRCODE='23514'; END IF;
 IF NEW.assignee_user_id IS NOT NULL OR NEW.assigned_team IS NOT NULL OR NEW.status='assigned' THEN
  RAISE EXCEPTION 'An OneHR ticket is not assigned' USING ERRCODE='23514';
 END IF;
 IF TG_OP='UPDATE' THEN
  IF NEW.status='closed' AND OLD.status<>'closed' AND NEW.closed_by IS DISTINCT FROM app.current_user_id() THEN
   RAISE EXCEPTION 'An OneHR ticket is closed by the person signed in' USING ERRCODE='42501';
  END IF;
  IF OLD.status='closed' AND NEW.status='closed' AND (NEW.onehr_done,NEW.resolution_summary,NEW.closed_by,NEW.closed_at)
   IS DISTINCT FROM (OLD.onehr_done,OLD.resolution_summary,OLD.closed_by,OLD.closed_at) THEN
   RAISE EXCEPTION 'A closed OneHR ticket keeps how it was closed' USING ERRCODE='42501';
  END IF;
 END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_ticket_reply_mail(p_tenant uuid,p_ticket uuid,p_sequence bigint,p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('subject',format('Your AI+ OneHR report %s is resolved',t.ticket_no),
   'body',format(E'Group People has resolved your report %s (%s).\n\nTheir reply: %s',t.ticket_no,t.subject,t.resolution_summary))
 FROM public.support_ticket t JOIN public.app_user u ON u.id=t.reporter_user_id AND u.tenant_id=t.tenant_id
 WHERE t.id=p_ticket AND t.tenant_id=p_tenant AND t.onehr AND t.onehr_topic IS DISTINCT FROM 'csf_remove_ap' AND t.reporter_user_id=p_user AND t.status='closed'
  AND t.resolution_summary IS NOT NULL AND t.ticket_no ~ '^TKT-[0-9]{4}-[0-9]{6,}$'
  AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)
  AND EXISTS(SELECT 1 FROM public.employment e WHERE e.tenant_id=t.tenant_id AND e.person_id=u.person_id AND e.voided_at IS NULL
   AND (e.terminated_on IS NULL OR e.terminated_on>(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date))
  AND NOT EXISTS(SELECT 1 FROM public.domain_event n WHERE n.tenant_id=t.tenant_id AND n.aggregate_type='support-ticket'
   AND n.aggregate_id=t.id AND n.event_type='support-ticket.closed' AND n.sequence>p_sequence);
$$;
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
 ELSIF e.aggregate_type='support-ticket' AND d.category='support_tickets' AND e.event_type='support-ticket.closed'
  AND EXISTS(SELECT 1 FROM support_ticket t WHERE t.id=e.aggregate_id AND t.tenant_id=d.tenant_id AND t.onehr) THEN
  -- An OneHR ticket's closing email carries the reply; no message at all when app.onehr_ticket_reply_mail has none.
  message:=app.onehr_ticket_reply_mail(d.tenant_id,e.aggregate_id,e.sequence,target.user_id);
 ELSIF e.aggregate_type='support-ticket' AND d.category='support_tickets'
  AND e.event_type IN ('support-ticket.replied','support-ticket.info-requested','support-ticket.resolved','support-ticket.closed','support-ticket.desk-reopened')
  AND NOT EXISTS(SELECT 1 FROM support_ticket t WHERE t.id=e.aggregate_id AND t.tenant_id=d.tenant_id AND t.onehr_topic='csf_remove_ap') THEN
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
