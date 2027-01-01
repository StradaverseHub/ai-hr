-- OneHR's closing email goes out in the platform's email frame with a greeting and a footer, worded in the recipient's
-- email language. This function hands the sender the parts (name, ticket, topic, reply); subject and body stay as
-- 20002's. Who is mailed, and when, is unchanged.
SET LOCAL lock_timeout='5s';
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.onehr_ticket_reply_mail(p_tenant uuid,p_ticket uuid,p_sequence bigint,p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('subject',format('Your AI+ OneHR report %s is resolved',t.ticket_no),
   'body',format(E'Group People has resolved your report %s (%s).\n\nTheir reply: %s',t.ticket_no,t.subject,t.resolution_summary),
   'onehrReply',jsonb_build_object('name',p.full_name,'ticketNo',t.ticket_no,'topic',t.subject,'reply',t.resolution_summary))
 FROM public.support_ticket t JOIN public.app_user u ON u.id=t.reporter_user_id AND u.tenant_id=t.tenant_id
  JOIN public.person p ON p.id=u.person_id
 WHERE t.id=p_ticket AND t.tenant_id=p_tenant AND t.onehr AND t.onehr_topic IS DISTINCT FROM 'csf_remove_ap' AND t.reporter_user_id=p_user AND t.status='closed'
  AND t.resolution_summary IS NOT NULL AND t.ticket_no ~ '^TKT-[0-9]{4}-[0-9]{6,}$'
  AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)
  AND EXISTS(SELECT 1 FROM public.employment e WHERE e.tenant_id=t.tenant_id AND e.person_id=u.person_id AND e.voided_at IS NULL
   AND (e.terminated_on IS NULL OR e.terminated_on>(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date))
  AND NOT EXISTS(SELECT 1 FROM public.domain_event n WHERE n.tenant_id=t.tenant_id AND n.aggregate_type='support-ticket'
   AND n.aggregate_id=t.id AND n.event_type='support-ticket.closed' AND n.sequence>p_sequence);
$$;
