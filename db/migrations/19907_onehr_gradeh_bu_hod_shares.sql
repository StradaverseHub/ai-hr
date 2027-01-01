-- For the BU CEO's view: both heads and their shares, for the people two of them share. bu_mine keeps it to that CEO's own unit.
CREATE OR REPLACE FUNCTION app.onehr_gradeh_bu_hod_shares(wanted_cycle uuid, wanted_company uuid)
  RETURNS TABLE (employment_id uuid, hod_name text, share integer)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.employment_id, k.hod_name, k.share::integer
  FROM app.onehr_gradeh_bu_mine(wanted_cycle, wanted_company) m
  JOIN app.onehr_gradeh_hods(wanted_cycle) k ON k.employment_id = m.employment_id
  WHERE k.share < 100
  ORDER BY m.employment_id, k.slot
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.onehr_gradeh_bu_hod_shares(uuid, uuid) FROM PUBLIC, ai_hr_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_gradeh_bu_hod_shares(uuid, uuid) TO ai_hr_app;
