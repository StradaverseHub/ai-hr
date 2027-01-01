-- The SQL twin of isEarlyYearCycle (packs/performance/onehr/model.ts): 'early_year' and nothing else.
-- An unknown or missing kind is not an Early Year.
CREATE OR REPLACE FUNCTION app.onehr_is_early_year(policy jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog
AS $$ SELECT coalesce(policy->>'kind', '') = 'early_year' $$;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.onehr_is_early_year(jsonb) TO ai_hr_app;
