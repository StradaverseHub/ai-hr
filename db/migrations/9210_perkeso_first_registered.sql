-- Board f9b437f4 (15 December 2026): "Date first registered with PERKESO" for the Auto SOCSO category of a non-citizen.
-- Allocated 9210 (docs/MIGRATION-ALLOCATION.md). One nullable, person-owned date on employee_statutory_my: the day the
-- worker first entered the PERKESO scheme. Auto for a non-citizen picks the First Category when the worker entered before
-- age 55 (and is under 60), else the Second Category; a blank date is estimated from the employment's Group Join Date.
-- No existing row has a value (NULL = not recorded), so every existing payroll result is unchanged until HR fills it in.
-- The table-level grant of 0004 already covers the new column for ai_hr_app, and the person-scoped RLS policies (0492,
-- 0683) are column-blind, so no grant or policy changes. ADD COLUMN without a default is a catalogue-only change: no
-- table rewrite, only a brief ACCESS EXCLUSIVE lock, bounded below so a busy table fails the release fast instead of
-- queueing reads behind it.
SET LOCAL lock_timeout='5s';
ALTER TABLE public.employee_statutory_my ADD COLUMN perkeso_first_registered_on date;
SET LOCAL lock_timeout TO DEFAULT;
