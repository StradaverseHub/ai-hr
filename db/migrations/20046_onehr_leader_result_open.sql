-- 20046: one answer for one person's bands. app.onehr_leader_result asks app.onehr_led_person_open itself, as the list does, so the
-- page asks one function and app.onehr_led_person_open is called from here only.
CREATE OR REPLACE FUNCTION app.onehr_leader_result(wanted_review uuid) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT app.onehr_result_as(wanted_review,l.leader,l.leader<>'lm' OR coalesce(app.onehr_360_result_out(wanted_review),false)) FROM (SELECT app.onehr_leader_role(wanted_review) AS leader) l WHERE app.onehr_led_person_open(wanted_review)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_led_person_open(uuid) FROM ai_hr_app;
