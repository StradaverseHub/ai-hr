-- The write side of onehr_ye_pbt_achievement (12760), for the import: super admin only. 12760 is earlier in the journal
-- once the branches are joined; until then this branch has no table and there is nothing to grant.
DO $$
BEGIN
  IF to_regclass('public.onehr_ye_pbt_achievement') IS NULL THEN RETURN; END IF;
  GRANT INSERT, UPDATE ON public.onehr_ye_pbt_achievement TO ai_hr_app;
  CREATE POLICY onehr_ye_pbt_achievement_insert_super ON public.onehr_ye_pbt_achievement
    AS RESTRICTIVE FOR INSERT WITH CHECK ((SELECT app.onehr_ye_super()));
  CREATE POLICY onehr_ye_pbt_achievement_update_super ON public.onehr_ye_pbt_achievement
    AS RESTRICTIVE FOR UPDATE USING ((SELECT app.onehr_ye_super())) WITH CHECK ((SELECT app.onehr_ye_super()));
END $$;
