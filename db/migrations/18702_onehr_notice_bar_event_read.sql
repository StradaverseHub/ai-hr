-- The OneHR notice bar's own events (posted, changed, ended) are OneHR's, so they follow 18700's rule. They share the
-- 'notice' record type with the notice board, whose own events are all named notice.*, so the name alone tells them
-- apart. The read policy, the Audit Trail query and its anchors all ask this one function.
--
-- Rollback: restore 18701's function.
CREATE OR REPLACE FUNCTION app.onehr_written_event(kind text,name text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
 SELECT kind IN ('onehr','performance-leader','assessment-reminder','assessment-reminder-run')
  OR (kind='review-cycle' AND name IN ('review-cycle.participation-changed','review-cycle.minimum-grade-changed',
   'review-cycle.unit-exclusion-set','review-cycle.unit-exclusion-ended'))
  OR (kind='notice' AND name IN ('onehr.bar.posted','onehr.bar.changed','onehr.bar.ended'))
$$;
