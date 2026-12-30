-- OneHR's supporting-file rules: up to 5 MB, PowerPoint allowed. The rest of the check is unchanged.
CREATE OR REPLACE FUNCTION app.assessment_file_validate() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE e performance_onehr_evidence%ROWTYPE; r performance_onehr_review%ROWTYPE;
BEGIN
 SELECT * INTO r FROM performance_onehr_review WHERE review_id=NEW.review_id AND tenant_id=NEW.tenant_id;
 IF r.review_id IS NULL THEN
  IF NEW.evidence_id IS NOT NULL THEN RAISE EXCEPTION 'Evidence files require an assessment'; END IF;
  RETURN NEW;
 END IF;
 IF NEW.employment_id<>r.employment_id THEN RAISE EXCEPTION 'File subject does not match the assessment'; END IF;
 IF TG_OP='UPDATE' THEN
  IF to_jsonb(NEW)-'removed_at' IS DISTINCT FROM to_jsonb(OLD)-'removed_at' THEN RAISE EXCEPTION 'Assessment file contents and identity are immutable'; END IF;
  PERFORM app.assessment_file_lock_targets(OLD.id);
  IF OLD.removed_at IS NOT NULL OR NEW.removed_at IS NULL OR NOT app.assessment_file_removable(OLD.id) THEN RAISE EXCEPTION 'Submitted KPI supporting files cannot be removed'; END IF;
  RETURN NEW;
 END IF;
 IF NEW.uploaded_by_user_id IS DISTINCT FROM app.current_user_id() THEN RAISE EXCEPTION 'File author must be the current actor'; END IF;
 IF NEW.size_bytes<>octet_length(NEW.content) OR NEW.size_bytes NOT BETWEEN 1 AND 5242880 OR length(NEW.file_name)>200 OR lower(NEW.file_name) !~ '\.(pdf|png|jpg|jpeg|gif|webp|doc|docx|xls|xlsx|ppt|pptx|csv|txt)$' THEN RAISE EXCEPTION 'Choose a supported file no larger than 5 MB'; END IF;
 IF NEW.evidence_id IS NOT NULL THEN
  SELECT * INTO e FROM performance_onehr_evidence WHERE id=NEW.evidence_id AND tenant_id=NEW.tenant_id FOR UPDATE;
  IF e.id IS NULL OR e.review_id<>NEW.review_id OR e.employment_id<>NEW.employment_id OR e.author_user_id<>NEW.uploaded_by_user_id OR NOT (e.state='draft' OR e.state='shared' AND e.kind='recognition') THEN RAISE EXCEPTION 'Attach only to your draft or shared review recognition'; END IF;
  IF (SELECT count(*) FROM performance_attachment a WHERE a.evidence_id=e.id AND a.tenant_id=e.tenant_id AND a.removed_at IS NULL)>=4 THEN RAISE EXCEPTION 'An evidence entry can carry up to four files'; END IF;
 END IF;
 RETURN NEW;
END $$;
