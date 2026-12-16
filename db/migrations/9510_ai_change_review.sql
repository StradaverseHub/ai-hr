-- AI-native rebuild, slice S3a part 1: the review record of every change an agent asks for (ADR 2026-12-14 AI-native
-- rebuild, "Addendum: S3 checkpoint and the one change path", section 3). Provisional 9510, journal index 12910
-- (docs/MIGRATION-ALLOCATION.md); renumbered above whatever has landed at integration. Applies as the restricted owner.
--
-- Additive and dormant: three new tables and owner-only definers. Nothing live calls them until S3b converts a
-- contract (core/checkpoint/path.ts is the only caller). No existing table, column, policy, grant or row changes.
--
-- Shape:
--   app.ai_change_review           one row per change an agent asked for: the rule's inputs and answer as closed codes,
--                                  the digests, the outcome and the owner's receipt. No free text anywhere.
--   app.ai_change_review_pending   the contract input, sealed (core/assistant-actions/review-envelope.ts), only while
--                                  the record is prepared. Deleted in the transaction that ends the record.
--   app.ai_change_review_approver  who may decide a "send to approver" record, written from the owner's resolver.
-- Row security is enabled and forced on all three. ai_hr_app and PUBLIC have no table grant; every read and write goes
-- through the definers below, which bind the tenant and the person from the session. The owner's own policies admit the
-- definers (current_user is the owner, never ai_hr_app, and the row is the session's tenant) and the retention runner's
-- own session (expired rows only), as 2000_teras_chats does. No policy calls a function with a column of the row.
--
-- Locks. Prepare holds Access shared (the path takes it) and a per-starter admission lock. Confirm takes, in order: the
-- contract owner's own lock in the owner's mode (which must include Access), then the record row FOR UPDATE NOWAIT
-- (app.ai_change_review_lock); the AI control check (joins the Access mode held, never upgrades) comes last, just
-- before the write. A refusal is recorded afterwards in its own short
-- transaction (app.ai_change_review_close, row lock NOWAIT only). The retention tick takes prepared rows with SKIP
-- LOCKED and never waits on a row being confirmed.
--
-- Errors: 42501 not yours, not found or not admitted; 22023 malformed; 54000 admission bound; 55P03 busy (NOWAIT);
-- 0A000 an answer this function does not carry out ("do it" is a mandate run's only, through S4's acting definers in 9520).
--
-- Folded in by S4 before 9510 was applied anywhere (ADR 2026-12-14, S4 addendum, "S3 changes"): a session acting for
-- an agent under a mandate (the transaction-local app.ai_agent_acting value, 9520) is refused by every person path
-- here; this prepare records person runs only (mandate records are written by 9520's acting definers, admitted per
-- mandate); a mandate run may hold a prepared "do it" with its sealed input and reviewed digest; an agent's commit is
-- decided_as 'agent' with the mandate version it acted under; the readers refuse an acting session; and an undo of an
-- agent's change is refused once seven days have passed since it was decided.
CREATE TABLE app.ai_change_review (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
 -- The subject's company (a company-owned setting uses that company). Empty only for a refusal whose subject the starter
 -- could not resolve. Nominal: the record outlives the company row as audit.
 company_id uuid,
 contract text NOT NULL CHECK(contract ~ '^[a-z][a-z0-9_]{0,39}(\.[a-z][a-z0-9_]{0,39}){1,3}$'),
 contract_revision integer NOT NULL CHECK(contract_revision BETWEEN 1 AND 1000000),
 rule_version text NOT NULL CHECK(rule_version ~ '^checkpoint-rule:v[1-9][0-9]{0,5}$'),
 unusual_version text CHECK(unusual_version ~ '^[a-z][a-z0-9_.:-]{0,79}$'),
 run_kind text NOT NULL CHECK(run_kind IN ('person','mandate')),
 run_id uuid NOT NULL,
 run_step integer NOT NULL CHECK(run_step BETWEEN 0 AND 100000),
 mandate_id uuid,
 agent_identity_id uuid,
 -- The person who asked, or the mandate's grantor. Nominal ids only.
 starter_user_id uuid NOT NULL,
 subject_kind text CHECK(subject_kind ~ '^[a-z][a-z0-9_]{0,59}$'),
 subject_id uuid,
 subject_employment_id uuid,
 -- The rule's inputs, as it used them (core/checkpoint/rule.ts CheckpointFacts).
 undo boolean NOT NULL,
 moves_money boolean NOT NULL,
 affects text NOT NULL CHECK(affects IN ('self','others','many')),
 regulated boolean NOT NULL,
 unusual boolean,
 outside_text boolean NOT NULL,
 always_a_person text CHECK(always_a_person IN ('payroll_close_and_bank_file','statutory_submission','leaver_final_pay',
  'hiring_termination_review_outcome','access_and_roles','pay_or_tax_rules','production_release')),
 changes_controls boolean NOT NULL,
 decision boolean NOT NULL,
 dial text NOT NULL CHECK(dial IN ('suggest','ask_first','do_and_tell')),
 holds_authority boolean NOT NULL,
 other_decider boolean NOT NULL,
 run_state text NOT NULL CHECK(run_state IN ('person','mandate_covers','mandate_outside','mandate_ended')),
 answer text NOT NULL CHECK(answer IN ('do_it','ask_me','send_to_approver','refuse')),
 reason text NOT NULL CHECK(reason IN ('ai_may_not_change','mandate_ended','outside_mandate','suggest_only','low_risk',
  'dial_ask_first','always_a_person','decision','cannot_undo','moves_money','regulated','affects_many','unusual',
  'outside_text','other_decider','no_authority')),
 state text NOT NULL CHECK(state IN ('prepared','committed','declined','expired','refused')),
 closed_reason text CHECK(closed_reason IN ('stale','access_changed','mandate_ended','ai_stopped','version_changed',
  'owner_refused','answer_changed','erased')),
 intent_digest text CHECK(intent_digest ~ '^[a-f0-9]{64}$'),
 reviewed_digest text CHECK(reviewed_digest ~ '^[a-f0-9]{64}$'),
 -- SHA-256 of tenant, starter, run, step and the intent digest, computed here: a repeated tool call is the same record.
 prepare_key text CHECK(prepare_key ~ '^[a-f0-9]{64}$'),
 confirm_key uuid,
 ai_generation integer NOT NULL CHECK(ai_generation>=0),
 created_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL,
 closed_at timestamptz,
 decided_at timestamptz,
 decided_by_user_id uuid,
 decided_as text CHECK(decided_as IN ('starter','approver','agent')),
 -- The mandate version an agent's commit acted under (S4). Only an agent's decision carries one.
 mandate_version integer CHECK(mandate_version>=1),
 receipt_kind text CHECK(receipt_kind ~ '^[a-z][a-z0-9_]{0,59}$'),
 receipt_target_id uuid,
 receipt_event_id uuid,
 undoes_review_id uuid,
 erased_at timestamptz,
 UNIQUE(tenant_id,id),
 UNIQUE(tenant_id,prepare_key),
 FOREIGN KEY(tenant_id,undoes_review_id) REFERENCES app.ai_change_review(tenant_id,id),
 CHECK(expires_at>created_at),
 CHECK((run_kind='person')=(run_state='person')),
 CHECK(CASE WHEN run_kind='mandate' THEN mandate_id IS NOT NULL AND agent_identity_id IS NOT NULL
  ELSE mandate_id IS NULL AND agent_identity_id IS NULL END),
 CHECK(subject_id IS NULL OR subject_kind IS NOT NULL),
 -- Person erasure drops every digest of the person's input and nothing else.
 CHECK(CASE WHEN erased_at IS NULL THEN intent_digest IS NOT NULL AND prepare_key IS NOT NULL
  ELSE intent_digest IS NULL AND reviewed_digest IS NULL AND prepare_key IS NULL END),
 -- The rule's own invariants, a second wall behind core/checkpoint/rule.ts.
 CHECK(answer<>'send_to_approver' OR (run_state='mandate_covers' AND decision AND other_decider AND NOT holds_authority)),
 CHECK(answer NOT IN ('ask_me','do_it') OR holds_authority),
 CHECK(answer='refuse' OR (NOT changes_controls AND dial<>'suggest' AND run_state IN ('person','mandate_covers')
  AND (always_a_person IS NULL OR always_a_person NOT IN ('access_and_roles','production_release')))),
 CHECK(answer<>'do_it' OR (dial='do_and_tell' AND always_a_person IS NULL AND NOT decision AND undo AND NOT moves_money
  AND NOT regulated AND affects<>'many' AND unusual IS FALSE AND NOT outside_text)),
 CHECK((answer='do_it')=(reason='low_risk')),
 CHECK((answer='send_to_approver')=(reason='other_decider')),
 CHECK(answer<>'refuse' OR reason IN ('ai_may_not_change','mandate_ended','outside_mandate','suggest_only','no_authority')),
 CHECK(answer<>'ask_me' OR reason IN ('dial_ask_first','always_a_person','decision','cannot_undo','moves_money','regulated',
  'affects_many','unusual','outside_text')),
 -- The record's lifecycle. A refusal by the rule is closed at birth; prepared → committed, declined, expired or refused.
 CHECK(answer<>'refuse' OR state='refused'),
 CHECK(state<>'prepared' OR ((answer IN ('ask_me','send_to_approver') OR (answer='do_it' AND run_kind='mandate')) AND company_id IS NOT NULL)),
 CHECK(answer NOT IN ('ask_me','do_it') OR erased_at IS NOT NULL OR reviewed_digest IS NOT NULL),
 -- "Do it" is a mandate run's only, and only an agent decides it; an agent decides nothing else.
 CHECK(answer<>'do_it' OR run_kind='mandate'),
 CHECK(decided_as IS DISTINCT FROM 'agent' OR (answer='do_it' AND run_kind='mandate')),
 CHECK(answer<>'do_it' OR decided_as IS NULL OR decided_as='agent'),
 CHECK((decided_as IS NOT DISTINCT FROM 'agent')=(mandate_version IS NOT NULL)),
 CHECK(answer<>'send_to_approver' OR reviewed_digest IS NULL),
 CHECK((state='prepared')=(closed_at IS NULL)),
 CHECK((state IN ('committed','declined'))=(decided_at IS NOT NULL AND decided_by_user_id IS NOT NULL AND decided_as IS NOT NULL)),
 CHECK(decided_at IS NOT NULL OR (decided_by_user_id IS NULL AND decided_as IS NULL)),
 CHECK((state='committed')=(receipt_kind IS NOT NULL AND receipt_target_id IS NOT NULL AND confirm_key IS NOT NULL)),
 CHECK(state='committed' OR (receipt_kind IS NULL AND receipt_target_id IS NULL AND receipt_event_id IS NULL AND confirm_key IS NULL)),
 CHECK(CASE WHEN state='refused' AND answer='refuse' THEN closed_reason IS NULL
  WHEN state='refused' THEN closed_reason IS NOT NULL ELSE closed_reason IS NULL END),
 CHECK(company_id IS NOT NULL OR (state='refused' AND answer='refuse'))
);
--> statement-breakpoint
-- The starter's own list and the admission bound (created_at within the last ten minutes and 72 hours).
CREATE INDEX ai_change_review_starter ON app.ai_change_review(tenant_id,starter_user_id,created_at DESC,id DESC);
--> statement-breakpoint
-- A company administrator's list.
CREATE INDEX ai_change_review_company ON app.ai_change_review(tenant_id,company_id,created_at DESC,id DESC);
--> statement-breakpoint
-- A group administrator's list.
CREATE INDEX ai_change_review_tenant ON app.ai_change_review(tenant_id,created_at DESC,id DESC);
--> statement-breakpoint
CREATE UNIQUE INDEX ai_change_review_receipt ON app.ai_change_review(tenant_id,receipt_event_id) WHERE receipt_event_id IS NOT NULL;
--> statement-breakpoint
-- The retention tick.
CREATE INDEX ai_change_review_due ON app.ai_change_review(expires_at,tenant_id,id) WHERE state='prepared';
--> statement-breakpoint
-- Person erasure.
CREATE INDEX ai_change_review_subject_employment ON app.ai_change_review(tenant_id,subject_employment_id) WHERE subject_employment_id IS NOT NULL;
--> statement-breakpoint
CREATE TABLE app.ai_change_review_pending (
 tenant_id uuid NOT NULL,
 review_id uuid NOT NULL,
 -- The record's expiry, copied at prepare, so the retention runner's own session can see only expired input.
 expires_at timestamptz NOT NULL,
 kid text NOT NULL CHECK(kid ~ '^[a-f0-9]{16}$'),
 wrapped_dek text NOT NULL CHECK(length(wrapped_dek) BETWEEN 1 AND 512),
 ciphertext text NOT NULL CHECK(octet_length(ciphertext) BETWEEN 1 AND 65536),
 PRIMARY KEY(tenant_id,review_id),
 FOREIGN KEY(tenant_id,review_id) REFERENCES app.ai_change_review(tenant_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX ai_change_review_pending_due ON app.ai_change_review_pending(expires_at);
--> statement-breakpoint
CREATE TABLE app.ai_change_review_approver (
 tenant_id uuid NOT NULL,
 review_id uuid NOT NULL,
 approver_user_id uuid NOT NULL,
 source text NOT NULL CHECK(source IN ('step_approver','delegate')),
 step_id uuid NOT NULL,
 state text NOT NULL CHECK(state IN ('open','acted','stale')),
 expires_at timestamptz NOT NULL,
 -- The owner's preview digest under this approver, taken when the approver opened the card. Confirm must match it.
 opened_digest text CHECK(opened_digest ~ '^[a-f0-9]{64}$'),
 opened_at timestamptz,
 CHECK((opened_digest IS NULL)=(opened_at IS NULL)),
 PRIMARY KEY(tenant_id,review_id,approver_user_id),
 FOREIGN KEY(tenant_id,review_id) REFERENCES app.ai_change_review(tenant_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX ai_change_review_approver_open ON app.ai_change_review_approver(tenant_id,approver_user_id,review_id) WHERE state='open';
--> statement-breakpoint
CREATE INDEX ai_change_review_approver_due ON app.ai_change_review_approver(expires_at) WHERE state='open';
--> statement-breakpoint
-- A record that has left "prepared" cannot change, except by person erasure. While prepared, only the closing columns
-- change, the subject may be filled in once at commit (the owner creates it), and expiry needs the clock to agree.
CREATE FUNCTION app.ai_change_review_guard() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE closing text[]:=ARRAY['state','closed_reason','closed_at','decided_at','decided_by_user_id','decided_as','mandate_version','confirm_key',
 'receipt_kind','receipt_target_id','receipt_event_id','subject_kind','subject_id','subject_employment_id'];
 wiping text[]:=ARRAY['intent_digest','reviewed_digest','prepare_key','erased_at','state','closed_reason','closed_at'];
BEGIN
 IF OLD.erased_at IS NOT NULL THEN RAISE EXCEPTION 'AI change review is final' USING ERRCODE='42501';END IF;
 IF NEW.erased_at IS NOT NULL THEN
  IF current_setting('app.ai_change_review_erasing',true) IS DISTINCT FROM OLD.tenant_id::text
   OR to_jsonb(NEW)-wiping IS DISTINCT FROM to_jsonb(OLD)-wiping
   OR (OLD.state='prepared' AND (NEW.state<>'refused' OR NEW.closed_reason IS DISTINCT FROM 'erased' OR NEW.closed_at IS NULL))
   OR (OLD.state<>'prepared' AND (NEW.state,NEW.closed_reason,NEW.closed_at) IS DISTINCT FROM (OLD.state,OLD.closed_reason,OLD.closed_at)) THEN
   RAISE EXCEPTION 'AI change review is final' USING ERRCODE='42501';END IF;
  RETURN NEW;
 END IF;
 IF OLD.state<>'prepared' OR NEW.state NOT IN ('committed','declined','expired','refused')
  OR to_jsonb(NEW)-closing IS DISTINCT FROM to_jsonb(OLD)-closing
  OR ((OLD.subject_id IS NOT NULL OR NEW.state<>'committed')
   AND (NEW.subject_kind,NEW.subject_id,NEW.subject_employment_id) IS DISTINCT FROM (OLD.subject_kind,OLD.subject_id,OLD.subject_employment_id))
  OR NEW.closed_reason IS NOT DISTINCT FROM 'erased'
  OR (NEW.state='expired' AND clock_timestamp()<OLD.expires_at) THEN
  RAISE EXCEPTION 'AI change review is final' USING ERRCODE='42501';END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_change_review_guard() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
CREATE TRIGGER ai_change_review_guard BEFORE UPDATE ON app.ai_change_review FOR EACH ROW EXECUTE FUNCTION app.ai_change_review_guard();
--> statement-breakpoint
ALTER TABLE app.ai_change_review ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.ai_change_review FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.ai_change_review_pending ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.ai_change_review_pending FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.ai_change_review_approver ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.ai_change_review_approver FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON TABLE app.ai_change_review,app.ai_change_review_pending,app.ai_change_review_approver FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The definers: the physical owner as current user (inside a SECURITY DEFINER function), the session's tenant only.
-- No DELETE on the record itself: records are audit.
CREATE POLICY ai_change_review_definer_read ON app.ai_change_review FOR SELECT TO PUBLIC
 USING (current_user<>'ai_hr_app'
  AND current_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_change_review'::regclass))
  AND tenant_id=(SELECT app.current_tenant_id()));
--> statement-breakpoint
CREATE POLICY ai_change_review_definer_insert ON app.ai_change_review FOR INSERT TO PUBLIC
 WITH CHECK (current_user<>'ai_hr_app'
  AND current_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_change_review'::regclass))
  AND tenant_id=(SELECT app.current_tenant_id()));
--> statement-breakpoint
CREATE POLICY ai_change_review_definer_update ON app.ai_change_review FOR UPDATE TO PUBLIC
 USING (current_user<>'ai_hr_app'
  AND current_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_change_review'::regclass))
  AND tenant_id=(SELECT app.current_tenant_id()))
 WITH CHECK (tenant_id=(SELECT app.current_tenant_id()));
--> statement-breakpoint
-- Retention: the physical owner's own session (scripts/ai-retention-runner.ts) sees expired records and closes only
-- prepared ones whose time has passed.
CREATE POLICY ai_change_review_expired_owner_read ON app.ai_change_review FOR SELECT TO PUBLIC
 USING (current_user=session_user AND session_user<>'ai_hr_app'
  AND session_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_change_review'::regclass))
  AND expires_at<=now());
--> statement-breakpoint
CREATE POLICY ai_change_review_expired_owner_close ON app.ai_change_review FOR UPDATE TO PUBLIC
 USING (current_user=session_user AND session_user<>'ai_hr_app'
  AND session_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_change_review'::regclass))
  AND state='prepared' AND expires_at<=now())
 WITH CHECK (state='expired' AND expires_at<=now());
--> statement-breakpoint
CREATE POLICY ai_change_review_pending_definer ON app.ai_change_review_pending FOR ALL TO PUBLIC
 USING (current_user<>'ai_hr_app'
  AND current_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_change_review_pending'::regclass))
  AND tenant_id=(SELECT app.current_tenant_id()))
 WITH CHECK (current_user<>'ai_hr_app'
  AND current_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_change_review_pending'::regclass))
  AND tenant_id=(SELECT app.current_tenant_id()));
--> statement-breakpoint
CREATE POLICY ai_change_review_pending_expired_owner_read ON app.ai_change_review_pending FOR SELECT TO PUBLIC
 USING (current_user=session_user AND session_user<>'ai_hr_app'
  AND session_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_change_review_pending'::regclass))
  AND expires_at<=now());
--> statement-breakpoint
CREATE POLICY ai_change_review_pending_expired_owner_delete ON app.ai_change_review_pending FOR DELETE TO PUBLIC
 USING (current_user=session_user AND session_user<>'ai_hr_app'
  AND session_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_change_review_pending'::regclass))
  AND expires_at<=now());
--> statement-breakpoint
CREATE POLICY ai_change_review_approver_definer ON app.ai_change_review_approver FOR ALL TO PUBLIC
 USING (current_user<>'ai_hr_app'
  AND current_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_change_review_approver'::regclass))
  AND tenant_id=(SELECT app.current_tenant_id()))
 WITH CHECK (current_user<>'ai_hr_app'
  AND current_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_change_review_approver'::regclass))
  AND tenant_id=(SELECT app.current_tenant_id()));
--> statement-breakpoint
CREATE POLICY ai_change_review_approver_expired_owner_read ON app.ai_change_review_approver FOR SELECT TO PUBLIC
 USING (current_user=session_user AND session_user<>'ai_hr_app'
  AND session_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_change_review_approver'::regclass))
  AND expires_at<=now());
--> statement-breakpoint
CREATE POLICY ai_change_review_approver_expired_owner_close ON app.ai_change_review_approver FOR UPDATE TO PUBLIC
 USING (current_user=session_user AND session_user<>'ai_hr_app'
  AND session_user=pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='app.ai_change_review_approver'::regclass))
  AND state='open' AND expires_at<=now())
 WITH CHECK (state='stale' AND expires_at<=now());
--> statement-breakpoint
-- A person's session for the confirm-side definers: a login with a current principal snapshot, never the agent
-- principal and never a session acting for an agent (9520), read committed and read-write. Returns the login.
CREATE FUNCTION app._ai_change_review_person() RETURNS uuid
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();u uuid:=app.current_user_id();
BEGIN
 IF t IS NULL OR u IS NULL OR app.current_agent_principal() IS NOT NULL OR app.principal_snapshot_current() IS NOT TRUE
  OR nullif(current_setting('app.ai_agent_acting',true),'') IS NOT NULL
  OR current_setting('transaction_isolation')<>'read committed' OR current_setting('transaction_read_only')<>'off' THEN
  RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';END IF;
 RETURN u;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app._ai_change_review_person() FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- Records the checkpoint's answer. p_record is the path's closed object (core/checkpoint/record.ts); the starter, the
-- agent identity, the prepare key, the times and the state are derived here, never taken from the caller. A repeated
-- call with the same tenant, starter, run, step and intent digest returns the first record (replayed true).
CREATE FUNCTION app.ai_change_review_prepare(p_record jsonb,p_kid text,p_wrapped_dek text,p_ciphertext text,p_approvers jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();u uuid:=app.current_user_id();a uuid:=app.current_agent_principal();
 r app.ai_change_review%ROWTYPE;starter uuid;v_identity uuid;v_key text;at_time timestamptz;
 sealed boolean;approvers integer;
 keys text[]:=ARRAY['id','contract','contractRevision','ruleVersion','unusualVersion','runKind','runId','runStep','mandateId',
  'companyId','subjectKind','subjectId','subjectEmploymentId','undo','movesMoney','affects','regulated','unusual','outsideText',
  'alwaysAPerson','changesControls','decision','dial','holdsAuthority','otherDecider','runState','answer','reason',
  'intentDigest','reviewedDigest','aiGeneration','undoesReviewId'];
 flags text[]:=ARRAY['undo','movesMoney','regulated','outsideText','changesControls','decision','holdsAuthority','otherDecider'];
BEGIN
 IF t IS NULL OR current_setting('transaction_isolation')<>'read committed' OR current_setting('transaction_read_only')<>'off'
  OR app.access_lock_mode_held(t) IS NULL THEN
  RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';END IF;
 IF p_record IS NULL OR jsonb_typeof(p_record)<>'object'
  OR (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(p_record) k) IS DISTINCT FROM (SELECT array_agg(k ORDER BY k) FROM unnest(keys) k)
  OR EXISTS(SELECT 1 FROM unnest(flags) k WHERE jsonb_typeof(p_record->k)<>'boolean')
  OR jsonb_typeof(p_record->'unusual') NOT IN ('boolean','null')
  OR jsonb_typeof(p_record->'contractRevision')<>'number' OR jsonb_typeof(p_record->'runStep')<>'number'
  OR jsonb_typeof(p_record->'aiGeneration')<>'number'
  OR EXISTS(SELECT 1 FROM unnest(keys) k WHERE k<>ALL(flags) AND k NOT IN ('unusual','contractRevision','runStep','aiGeneration')
   AND jsonb_typeof(p_record->k) NOT IN ('string','null')) THEN
  RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='22023';END IF;
 IF p_record->>'answer'='do_it' THEN RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='0A000';END IF;
 -- Who asked: a person run is the login itself, never a session acting for an agent. Mandate runs are recorded only by
 -- 9520's acting definers (app.ai_change_review_prepare_acting), so this function refuses them.
 IF p_record->>'runKind'='person' THEN
  IF u IS NULL OR a IS NOT NULL OR app.principal_snapshot_current() IS NOT TRUE OR p_record->>'mandateId' IS NOT NULL
   OR nullif(current_setting('app.ai_agent_acting',true),'') IS NOT NULL THEN
   RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';END IF;
  starter:=u;v_identity:=NULL;
 ELSIF p_record->>'runKind'='mandate' THEN RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';
 ELSE RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='22023';END IF;
 -- No new sealed input inside a person erasure.
 IF EXISTS(SELECT 1 FROM app.assistant_review_erasure_intent i WHERE i.xact_id=pg_current_xact_id() AND i.tenant_id=t) THEN
  RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';END IF;
 IF p_record->>'intentDigest' IS NULL OR p_record->>'intentDigest' !~ '^[a-f0-9]{64}$' THEN
  RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='22023';END IF;
 v_key:=encode(sha256(convert_to(concat_ws(':',t::text,starter::text,p_record->>'runId',p_record->>'runStep',p_record->>'intentDigest'),'UTF8')),'hex');
 -- One admission at a time per starter (Access shared does not serialise prepares).
 PERFORM pg_advisory_xact_lock(hashtextextended('ai-change-review:'||t::text||':'||starter::text,0));
 SELECT * INTO r FROM app.ai_change_review WHERE tenant_id=t AND prepare_key=v_key;
 IF FOUND THEN
  IF r.contract<>p_record->>'contract' OR r.run_kind<>p_record->>'runKind' THEN
   RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';END IF;
  RETURN jsonb_build_object('record',to_jsonb(r),'replayed',true);
 END IF;
 sealed:=p_record->>'answer' IN ('ask_me','send_to_approver');
 IF sealed IS DISTINCT FROM (p_kid IS NOT NULL) OR sealed IS DISTINCT FROM (p_wrapped_dek IS NOT NULL)
  OR sealed IS DISTINCT FROM (p_ciphertext IS NOT NULL)
  OR (p_record->>'answer'='send_to_approver') IS DISTINCT FROM (p_approvers IS NOT NULL) THEN
  RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='22023';END IF;
 at_time:=clock_timestamp();
 -- Admission, per starter: at most 20 open records and 60 records in any ten minutes, of the starter's own person runs
 -- (cards of a mandate they granted are admitted per mandate, 9520). SQL owns every time.
 IF (SELECT count(*) FROM app.ai_change_review WHERE tenant_id=t AND starter_user_id=starter AND run_kind='person'
   AND created_at>at_time-interval '72 hours' AND state='prepared' AND expires_at>at_time)>=20
  OR (SELECT count(*) FROM app.ai_change_review WHERE tenant_id=t AND starter_user_id=starter AND run_kind='person'
   AND created_at>at_time-interval '10 minutes')>=60 THEN
  RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='54000';END IF;
 -- Ids the owner resolved must belong to this tenant.
 IF (p_record->>'companyId' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.company c WHERE c.id=(p_record->>'companyId')::uuid AND c.tenant_id=t))
  OR (p_record->>'subjectEmploymentId' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.employment e
   WHERE e.id=(p_record->>'subjectEmploymentId')::uuid AND e.tenant_id=t))
  -- An undo names a committed change; one an agent decided is undoable for seven days from its decision (S4, question 6).
  OR (p_record->>'undoesReviewId' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM app.ai_change_review o
   WHERE o.tenant_id=t AND o.id=(p_record->>'undoesReviewId')::uuid AND o.state='committed'
    AND (o.decided_as IS DISTINCT FROM 'agent' OR clock_timestamp()<o.decided_at+interval '7 days'))) THEN
  RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';END IF;
 INSERT INTO app.ai_change_review(id,tenant_id,company_id,contract,contract_revision,rule_version,unusual_version,run_kind,run_id,
  run_step,mandate_id,agent_identity_id,starter_user_id,subject_kind,subject_id,subject_employment_id,undo,moves_money,affects,
  regulated,unusual,outside_text,always_a_person,changes_controls,decision,dial,holds_authority,other_decider,run_state,answer,
  reason,state,intent_digest,reviewed_digest,prepare_key,ai_generation,created_at,expires_at,closed_at,undoes_review_id)
 VALUES((p_record->>'id')::uuid,t,(p_record->>'companyId')::uuid,p_record->>'contract',(p_record->>'contractRevision')::integer,
  p_record->>'ruleVersion',p_record->>'unusualVersion',p_record->>'runKind',(p_record->>'runId')::uuid,(p_record->>'runStep')::integer,
  (p_record->>'mandateId')::uuid,v_identity,starter,p_record->>'subjectKind',(p_record->>'subjectId')::uuid,
  (p_record->>'subjectEmploymentId')::uuid,(p_record->>'undo')::boolean,(p_record->>'movesMoney')::boolean,p_record->>'affects',
  (p_record->>'regulated')::boolean,(p_record->>'unusual')::boolean,(p_record->>'outsideText')::boolean,p_record->>'alwaysAPerson',
  (p_record->>'changesControls')::boolean,(p_record->>'decision')::boolean,p_record->>'dial',(p_record->>'holdsAuthority')::boolean,
  (p_record->>'otherDecider')::boolean,p_record->>'runState',p_record->>'answer',p_record->>'reason',
  CASE WHEN sealed THEN 'prepared' ELSE 'refused' END,p_record->>'intentDigest',p_record->>'reviewedDigest',v_key,
  (p_record->>'aiGeneration')::integer,at_time,
  at_time+CASE WHEN p_record->>'answer'='send_to_approver' THEN interval '72 hours' ELSE interval '10 minutes' END,
  CASE WHEN sealed THEN NULL ELSE at_time END,(p_record->>'undoesReviewId')::uuid)
 RETURNING * INTO r;
 IF sealed THEN
  INSERT INTO app.ai_change_review_pending(tenant_id,review_id,expires_at,kid,wrapped_dek,ciphertext)
  VALUES(t,r.id,r.expires_at,p_kid,p_wrapped_dek,p_ciphertext);
 END IF;
 IF p_approvers IS NOT NULL THEN
  -- From the owner's resolver only: 1 to 20 distinct logins of this tenant, never the starter.
  IF jsonb_typeof(p_approvers)<>'array' OR jsonb_array_length(p_approvers) NOT BETWEEN 1 AND 20
   OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_approvers) x WHERE jsonb_typeof(x)<>'object'
    OR (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(x) k) IS DISTINCT FROM ARRAY['source','stepId','userId']::text[]) THEN
   RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='22023';END IF;
  INSERT INTO app.ai_change_review_approver(tenant_id,review_id,approver_user_id,source,step_id,state,expires_at)
  SELECT t,r.id,(x->>'userId')::uuid,x->>'source',(x->>'stepId')::uuid,'open',r.expires_at FROM jsonb_array_elements(p_approvers) x;
  GET DIAGNOSTICS approvers=ROW_COUNT;
  IF approvers<>(SELECT count(*) FROM public.app_user v WHERE v.tenant_id=t AND v.id<>starter
   AND v.id IN (SELECT (x->>'userId')::uuid FROM jsonb_array_elements(p_approvers) x)) THEN
   RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';END IF;
 END IF;
 RETURN jsonb_build_object('record',to_jsonb(r),'replayed',false);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_change_review_prepare(jsonb,text,text,text,jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_change_review_prepare(jsonb,text,text,text,jsonb) TO ai_hr_app;
--> statement-breakpoint
-- The caller's part in a record: starter, or approver (any approver row; the open state is checked where it matters).
CREATE FUNCTION app._ai_change_review_part(r app.ai_change_review,p_user uuid) RETURNS text
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT CASE WHEN r.starter_user_id=p_user THEN 'starter'
  WHEN EXISTS(SELECT 1 FROM app.ai_change_review_approver v WHERE v.tenant_id=r.tenant_id AND v.review_id=r.id
   AND v.approver_user_id=p_user) THEN 'approver' END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app._ai_change_review_part(app.ai_change_review,uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- The caller's approver row as JSON, or null.
CREATE FUNCTION app._ai_change_review_approver_json(p_tenant uuid,p_review uuid,p_user uuid) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('state',v.state,'source',v.source,'stepId',v.step_id,'openedDigest',v.opened_digest)
 FROM app.ai_change_review_approver v WHERE v.tenant_id=p_tenant AND v.review_id=p_review AND v.approver_user_id=p_user
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app._ai_change_review_approver_json(uuid,uuid,uuid) FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- Nomination only: no lock. Returns the record, the caller's part and, while prepared, the sealed input, to the starter
-- or an approver of this tenant. SERVER-ONLY custody result: never serialise it to a client.
CREATE FUNCTION app.ai_change_review_nominate(p_id uuid) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();u uuid:=app._ai_change_review_person();r app.ai_change_review%ROWTYPE;
 part text;p app.ai_change_review_pending%ROWTYPE;
BEGIN
 SELECT * INTO r FROM app.ai_change_review WHERE tenant_id=t AND id=p_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';END IF;
 part:=app._ai_change_review_part(r,u);
 IF part IS NULL THEN RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';END IF;
 SELECT * INTO p FROM app.ai_change_review_pending WHERE tenant_id=t AND review_id=r.id AND r.state='prepared';
 RETURN jsonb_build_object('record',to_jsonb(r),'part',part,'approver',app._ai_change_review_approver_json(t,r.id,u),
  'sealed',CASE WHEN p.review_id IS NULL THEN NULL ELSE jsonb_build_object('formatVersion',1,'kid',p.kid,'wrappedDek',p.wrapped_dek,'ciphertext',p.ciphertext) END);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_change_review_nominate(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_change_review_nominate(uuid) TO ai_hr_app;
--> statement-breakpoint
-- Confirm step 2: the record row, FOR UPDATE NOWAIT, after the owner's lock (the AI control check comes last, before the
-- write). Refuses unless the transaction already holds Access (in any mode), which the owner's lock must take, so the
-- row is never locked first.
CREATE FUNCTION app.ai_change_review_lock(p_id uuid) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();u uuid:=app._ai_change_review_person();r app.ai_change_review%ROWTYPE;part text;
BEGIN
 IF app.access_lock_mode_held(t) IS NULL THEN RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM app.ai_change_review WHERE tenant_id=t AND id=p_id FOR UPDATE NOWAIT;
 IF NOT FOUND THEN RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';END IF;
 part:=app._ai_change_review_part(r,u);
 IF part IS NULL THEN RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';END IF;
 RETURN jsonb_build_object('record',to_jsonb(r),'part',part,'approver',app._ai_change_review_approver_json(t,r.id,u),
  'expired',clock_timestamp()>=r.expires_at);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_change_review_lock(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_change_review_lock(uuid) TO ai_hr_app;
--> statement-breakpoint
-- Confirm step 11: the owner has committed; record its receipt, in the same transaction. "Ask me" is confirmed by the
-- starter against the digest reviewed at prepare; "send to approver" by an open approver against the digest of the
-- preview that approver opened. The same confirm key again returns the committed record.
CREATE FUNCTION app.ai_change_review_complete(p_id uuid,p_confirm_key uuid,p_reviewed_digest text,p_receipt jsonb) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();u uuid:=app._ai_change_review_person();r app.ai_change_review%ROWTYPE;
 v app.ai_change_review_approver%ROWTYPE;who text;
BEGIN
 IF app.access_lock_mode_held(t) IS NULL OR p_confirm_key IS NULL THEN
  RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM app.ai_change_review WHERE tenant_id=t AND id=p_id FOR UPDATE NOWAIT;
 IF NOT FOUND THEN RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';END IF;
 IF r.state='committed' AND r.confirm_key=p_confirm_key AND r.decided_by_user_id=u THEN
  RETURN jsonb_build_object('record',to_jsonb(r),'replayed',true);END IF;
 IF r.state<>'prepared' OR clock_timestamp()>=r.expires_at THEN
  RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';END IF;
 IF p_receipt IS NULL OR jsonb_typeof(p_receipt)<>'object'
  OR (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(p_receipt) k) IS DISTINCT FROM
   ARRAY['eventId','kind','subjectEmploymentId','subjectId','subjectKind','targetId']::text[] THEN
  RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='22023';END IF;
 IF r.answer='ask_me' AND r.starter_user_id=u AND r.reviewed_digest=p_reviewed_digest THEN who:='starter';
 ELSIF r.answer='send_to_approver' THEN
  SELECT * INTO v FROM app.ai_change_review_approver WHERE tenant_id=t AND review_id=r.id AND approver_user_id=u AND state='open';
  IF FOUND AND v.opened_digest=p_reviewed_digest THEN who:='approver';END IF;
 END IF;
 IF who IS NULL OR (r.subject_id IS NOT NULL AND (p_receipt->>'subjectId')::uuid IS DISTINCT FROM r.subject_id)
  OR (p_receipt->>'subjectEmploymentId' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.employment e
   WHERE e.id=(p_receipt->>'subjectEmploymentId')::uuid AND e.tenant_id=t)) THEN
  RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';END IF;
 UPDATE app.ai_change_review SET state='committed',closed_at=clock_timestamp(),decided_at=clock_timestamp(),decided_by_user_id=u,
  decided_as=who,confirm_key=p_confirm_key,receipt_kind=p_receipt->>'kind',receipt_target_id=(p_receipt->>'targetId')::uuid,
  receipt_event_id=(p_receipt->>'eventId')::uuid,subject_kind=coalesce(r.subject_kind,p_receipt->>'subjectKind'),
  subject_id=coalesce(r.subject_id,(p_receipt->>'subjectId')::uuid),
  subject_employment_id=coalesce(r.subject_employment_id,(p_receipt->>'subjectEmploymentId')::uuid)
 WHERE tenant_id=t AND id=r.id RETURNING * INTO r;
 DELETE FROM app.ai_change_review_pending WHERE tenant_id=t AND review_id=r.id;
 UPDATE app.ai_change_review_approver SET state=CASE WHEN approver_user_id=u THEN 'acted' ELSE 'stale' END
  WHERE tenant_id=t AND review_id=r.id AND state='open';
 RETURN jsonb_build_object('record',to_jsonb(r),'replayed',false);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_change_review_complete(uuid,uuid,text,jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_change_review_complete(uuid,uuid,text,jsonb) TO ai_hr_app;
--> statement-breakpoint
-- Ends a prepared record without a commit, in its own short transaction: declined (Not now, or an approver's Decline),
-- expired (its time has passed) or refused (a confirm-time refusal, with its code). A record no longer prepared is
-- returned unchanged (changed false). Row lock NOWAIT only: a record being confirmed answers busy (55P03).
CREATE FUNCTION app.ai_change_review_close(p_id uuid,p_state text,p_reason text) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();u uuid:=app._ai_change_review_person();r app.ai_change_review%ROWTYPE;part text;
 open_approver boolean;
BEGIN
 IF p_state IS NULL OR p_state NOT IN ('declined','expired','refused')
  OR (p_state='refused')<>(p_reason IS NOT NULL)
  OR (p_reason IS NOT NULL AND p_reason NOT IN ('stale','access_changed','mandate_ended','ai_stopped','version_changed','owner_refused','answer_changed')) THEN
  RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='22023';END IF;
 SELECT * INTO r FROM app.ai_change_review WHERE tenant_id=t AND id=p_id FOR UPDATE NOWAIT;
 IF NOT FOUND THEN RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';END IF;
 part:=app._ai_change_review_part(r,u);
 IF part IS NULL THEN RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';END IF;
 IF r.state<>'prepared' THEN RETURN jsonb_build_object('record',to_jsonb(r),'changed',false);END IF;
 open_approver:=EXISTS(SELECT 1 FROM app.ai_change_review_approver v WHERE v.tenant_id=t AND v.review_id=r.id
  AND v.approver_user_id=u AND v.state='open');
 -- "Ask me" is the starter's; "send to approver" is an open approver's, and its starter may withdraw it.
 IF NOT (part='starter' OR (r.answer='send_to_approver' AND open_approver))
  OR (p_state='expired' AND clock_timestamp()<r.expires_at) THEN
  RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';END IF;
 UPDATE app.ai_change_review SET state=p_state,closed_reason=p_reason,closed_at=clock_timestamp(),
  decided_at=CASE WHEN p_state='declined' THEN clock_timestamp() END,
  decided_by_user_id=CASE WHEN p_state='declined' THEN u END,
  decided_as=CASE WHEN p_state='declined' THEN part END
 WHERE tenant_id=t AND id=r.id RETURNING * INTO r;
 DELETE FROM app.ai_change_review_pending WHERE tenant_id=t AND review_id=r.id;
 UPDATE app.ai_change_review_approver SET state=CASE WHEN approver_user_id=u AND p_state='declined' THEN 'acted' ELSE 'stale' END
  WHERE tenant_id=t AND review_id=r.id AND state='open';
 RETURN jsonb_build_object('record',to_jsonb(r),'changed',true);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_change_review_close(uuid,text,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_change_review_close(uuid,text,text) TO ai_hr_app;
--> statement-breakpoint
-- An open approver opened the card: the digest of the owner's preview under that approver, which confirm must match.
CREATE FUNCTION app.ai_change_review_approver_open(p_id uuid,p_reviewed_digest text) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id();u uuid:=app._ai_change_review_person();n integer;
BEGIN
 IF p_reviewed_digest IS NULL OR p_reviewed_digest !~ '^[a-f0-9]{64}$' THEN
  RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='22023';END IF;
 UPDATE app.ai_change_review_approver v SET opened_digest=p_reviewed_digest,opened_at=clock_timestamp()
 FROM app.ai_change_review r WHERE v.tenant_id=t AND v.review_id=p_id AND v.approver_user_id=u AND v.state='open'
  AND r.tenant_id=v.tenant_id AND r.id=v.review_id AND r.state='prepared' AND r.answer='send_to_approver'
  AND clock_timestamp()<r.expires_at;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>1 THEN RAISE EXCEPTION 'AI change review unavailable' USING ERRCODE='42501';END IF;
 RETURN app._ai_change_review_approver_json(t,p_id,u);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_change_review_approver_open(uuid,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_change_review_approver_open(uuid,text) TO ai_hr_app;
--> statement-breakpoint
-- The readers. Each is one set-based statement with keyset paging (created_at, id, newest first; at most 100 rows) and
-- returns the record without its digests and keys. Session facts are read once per statement.
-- The starter's own records (all, or only those still waiting).
CREATE FUNCTION app.ai_change_review_mine(p_waiting_only boolean,p_before_created timestamptz,p_before_id uuid,p_limit integer)
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(jsonb_agg(x.v ORDER BY x.created_at DESC,x.id DESC),'[]'::jsonb) FROM (
  SELECT r.created_at,r.id,to_jsonb(r)-ARRAY['intent_digest','reviewed_digest','prepare_key','confirm_key'] AS v
  FROM app.ai_change_review r
  WHERE r.tenant_id=(SELECT app.current_tenant_id()) AND r.starter_user_id=(SELECT app.current_user_id())
   AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.principal_snapshot_current()) IS TRUE
   AND (SELECT nullif(current_setting('app.ai_agent_acting',true),'')) IS NULL
   AND (p_waiting_only IS NOT TRUE OR (r.state='prepared' AND r.expires_at>now()))
   AND (p_before_created IS NULL OR (r.created_at,r.id)<(p_before_created,p_before_id))
  ORDER BY r.created_at DESC,r.id DESC LIMIT least(greatest(coalesce(p_limit,50),1),100)) x
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_change_review_mine(boolean,timestamptz,uuid,integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_change_review_mine(boolean,timestamptz,uuid,integer) TO ai_hr_app;
--> statement-breakpoint
-- Records waiting for the caller as an open approver.
CREATE FUNCTION app.ai_change_review_to_approve(p_before_created timestamptz,p_before_id uuid,p_limit integer)
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(jsonb_agg(x.v ORDER BY x.created_at DESC,x.id DESC),'[]'::jsonb) FROM (
  SELECT r.created_at,r.id,to_jsonb(r)-ARRAY['intent_digest','reviewed_digest','prepare_key','confirm_key'] AS v
  FROM app.ai_change_review_approver a JOIN app.ai_change_review r ON r.tenant_id=a.tenant_id AND r.id=a.review_id
  WHERE a.tenant_id=(SELECT app.current_tenant_id()) AND a.approver_user_id=(SELECT app.current_user_id()) AND a.state='open'
   AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.principal_snapshot_current()) IS TRUE
   AND (SELECT nullif(current_setting('app.ai_agent_acting',true),'')) IS NULL
   AND r.state='prepared' AND r.expires_at>now()
   AND (p_before_created IS NULL OR (r.created_at,r.id)<(p_before_created,p_before_id))
  ORDER BY r.created_at DESC,r.id DESC LIMIT least(greatest(coalesce(p_limit,50),1),100)) x
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_change_review_to_approve(timestamptz,uuid,integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_change_review_to_approve(timestamptz,uuid,integer) TO ai_hr_app;
--> statement-breakpoint
-- Administrators: a group administrator sees the tenant's records; a company administrator the records of the companies
-- in their workforce scope (app.access_workforce_companies, once per statement). Optionally one company.
CREATE FUNCTION app.ai_change_review_admin(p_company uuid,p_before_created timestamptz,p_before_id uuid,p_limit integer)
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(jsonb_agg(x.v ORDER BY x.created_at DESC,x.id DESC),'[]'::jsonb) FROM (
  SELECT r.created_at,r.id,to_jsonb(r)-ARRAY['intent_digest','reviewed_digest','prepare_key','confirm_key'] AS v
  FROM app.ai_change_review r
  WHERE r.tenant_id=(SELECT app.current_tenant_id()) AND (SELECT app.current_user_id()) IS NOT NULL
   AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.principal_snapshot_current()) IS TRUE
   AND (SELECT nullif(current_setting('app.ai_agent_acting',true),'')) IS NULL
   AND ((SELECT app.is_group_admin()) OR r.company_id=ANY((SELECT app.access_workforce_companies('workforce.view'))::uuid[]))
   AND (p_company IS NULL OR r.company_id=p_company)
   AND (p_before_created IS NULL OR (r.created_at,r.id)<(p_before_created,p_before_id))
  ORDER BY r.created_at DESC,r.id DESC LIMIT least(greatest(coalesce(p_limit,50),1),100)) x
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_change_review_admin(uuid,timestamptz,uuid,integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_change_review_admin(uuid,timestamptz,uuid,integer) TO ai_hr_app;
--> statement-breakpoint
-- One record for its card, to the starter, any approver of it, or an administrator as above; null otherwise. The
-- viewer's part is returned so the card offers only what that reader may do.
CREATE FUNCTION app.ai_change_review_card(p_id uuid) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT (to_jsonb(r)-ARRAY['intent_digest','reviewed_digest','prepare_key','confirm_key'])
  ||jsonb_build_object('viewer',CASE WHEN r.starter_user_id=(SELECT app.current_user_id()) THEN 'starter'
   WHEN a.approver_user_id IS NOT NULL THEN 'approver' ELSE 'administrator' END,'approverState',a.state)
 FROM app.ai_change_review r
 LEFT JOIN app.ai_change_review_approver a ON a.tenant_id=r.tenant_id AND a.review_id=r.id AND a.approver_user_id=(SELECT app.current_user_id())
 WHERE r.tenant_id=(SELECT app.current_tenant_id()) AND r.id=p_id AND (SELECT app.current_user_id()) IS NOT NULL
  AND (SELECT app.current_agent_principal()) IS NULL AND (SELECT app.principal_snapshot_current()) IS TRUE
   AND (SELECT nullif(current_setting('app.ai_agent_acting',true),'')) IS NULL
  AND (r.starter_user_id=(SELECT app.current_user_id()) OR a.approver_user_id IS NOT NULL OR (SELECT app.is_group_admin())
   OR r.company_id=ANY((SELECT app.access_workforce_companies('workforce.view'))::uuid[]))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_change_review_card(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_change_review_card(uuid) TO ai_hr_app;
--> statement-breakpoint
-- Person erasure (core/pdpa.ts, inside the admitted erasure whose intent app.assistant_own_leave_reviews_redact records):
-- every record about the person's employments or started by the person's logins drops its digests; a prepared one is
-- refused as erased and its sealed input deleted; approver preview digests go. The record's closed codes stay as audit.
CREATE FUNCTION app.ai_change_review_redact(p_employment uuid) RETURNS integer
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE i app.assistant_review_erasure_intent%ROWTYPE;n integer;
BEGIN
 SELECT * INTO i FROM app.assistant_review_erasure_intent WHERE xact_id=pg_current_xact_id() AND tenant_id=app.current_tenant_id()
  AND user_id=app.current_user_id() AND employment_id=p_employment;
 IF NOT FOUND OR app.principal_snapshot_current() IS NOT TRUE OR app.can_admin_employment(p_employment) IS NOT TRUE THEN
  RAISE EXCEPTION 'AI change review erasure unavailable' USING ERRCODE='42501';END IF;
 PERFORM set_config('app.ai_change_review_erasing',i.tenant_id::text,true);
 WITH erased AS (
  UPDATE app.ai_change_review r SET intent_digest=NULL,reviewed_digest=NULL,prepare_key=NULL,erased_at=clock_timestamp(),
   state=CASE WHEN r.state='prepared' THEN 'refused' ELSE r.state END,
   closed_reason=CASE WHEN r.state='prepared' THEN 'erased' ELSE r.closed_reason END,
   closed_at=CASE WHEN r.state='prepared' THEN clock_timestamp() ELSE r.closed_at END
  WHERE r.tenant_id=i.tenant_id AND r.erased_at IS NULL
   AND (r.subject_employment_id IN (SELECT e.id FROM public.employment e WHERE e.tenant_id=i.tenant_id AND e.person_id=i.person_id)
    OR r.starter_user_id IN (SELECT v.id FROM public.app_user v WHERE v.tenant_id=i.tenant_id AND v.person_id=i.person_id))
  RETURNING r.id),
 sealed AS (DELETE FROM app.ai_change_review_pending p USING erased WHERE p.tenant_id=i.tenant_id AND p.review_id=erased.id RETURNING 1),
 previews AS (UPDATE app.ai_change_review_approver v SET state=CASE WHEN v.state='open' THEN 'stale' ELSE v.state END,
   opened_digest=NULL,opened_at=NULL
  FROM erased WHERE v.tenant_id=i.tenant_id AND v.review_id=erased.id RETURNING 1)
 -- PostgreSQL runs every data-modifying WITH part exactly once, read or not.
 SELECT count(*)::integer INTO n FROM erased;
 PERFORM set_config('app.ai_change_review_erasing','',true);
 RETURN n;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_change_review_redact(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_change_review_redact(uuid) TO ai_hr_app;
