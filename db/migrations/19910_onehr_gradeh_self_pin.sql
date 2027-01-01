-- A head of department pinned as the person themselves means they have none: a second one cannot share work with nobody.
DO $do$
DECLARE
  old text := pg_get_functiondef('app.onehr_gradeh_hods_set(uuid,uuid,uuid,uuid,integer,boolean,jsonb)'::regprocedure);
  next text;
BEGIN
  next := replace(old, 'IF new2 IS NOT NULL AND new1 IS NULL THEN',
    'IF new2 IS NOT NULL AND (new1 IS NULL OR new1 = wanted_employment) THEN');
  IF next = old THEN RAISE EXCEPTION 'onehr_gradeh_hods_set is not the expected version'; END IF;
  EXECUTE next;
END
$do$;
