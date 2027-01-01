-- The confirmation cut-off is set while the year-end is running, as the Grade H settings page offers it, so it joins the parts
-- of an opened policy that may change. Only the super admin may change it, and a closed cycle stays as it was.
-- Two exact edits to app.onehr_validate_links; anything else in the function is untouched, and a changed function stops this.
DO $edit$
DECLARE def text := pg_get_functiondef('app.onehr_validate_links()'::regprocedure);
 keys constant text := $q$'framework','leadershipPrinciples','panelTarget','raterCap']$q$;
 at constant text := $q$IF TG_TABLE_NAME='performance_onehr_cycle' AND n->'participation_opened_on' IS DISTINCT FROM$q$;
BEGIN
 IF (length(def) - length(replace(def, keys, ''))) / length(keys) <> 2 OR (length(def) - length(replace(def, at, ''))) / length(at) <> 1 THEN
  RAISE EXCEPTION 'app.onehr_validate_links is not the version this migration edits';
 END IF;
 def := replace(def, keys, $q$'framework','leadershipPrinciples','panelTarget','raterCap','confirmCutoff']$q$);
 def := replace(def, at, $q$IF TG_TABLE_NAME='performance_onehr_cycle' AND n->'policy'->'confirmCutoff' IS DISTINCT FROM o->'policy'->'confirmCutoff' AND EXISTS(SELECT 1 FROM review_cycle c WHERE c.id=(n->>'cycle_id')::uuid AND c.status<>'draft') AND NOT app.onehr_ye_super() THEN RAISE EXCEPTION 'Only the super admin may change the confirmation cut-off'; END IF;
  $q$ || at);
 EXECUTE def;
END
$edit$;
