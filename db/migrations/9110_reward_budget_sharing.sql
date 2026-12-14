-- Board 189d139a (plan revision 1): Rewards budget sharing within a Business Unit. docs/adr/2026-12-14-reward-budget-sharing.md.
-- A Business Unit (a group of companies; the business_unit row the companies' year-end reviews share) with a recorded
-- special approval may move surplus salary-increase or bonus budget from one of its companies to another, one approved
-- transfer at a time, within the same budget, plan and salary pool. It is not a combined pool. Every Business Unit
-- without an active exemption keeps today's rule (POOL-03): nothing here changes its calculation.
--
-- Additive: five new tables, nine new functions, and two restated function bodies (app.reward_budget_exemption_page from
-- 7980 gains a `sharing` section; app.reward_activity_page from 8850 gains a `transfer` branch), each otherwise byte-for-
-- byte its latest definition. No existing table, column, row, policy or grant changes; no backfill; no lock beyond the
-- catalogue locks of CREATE TABLE / CREATE OR REPLACE. Applies as the restricted owner.
--
-- Money: the deterministic engine (packs/rewards/engine.ts) owns every amount. A transfer's surplus check runs in
-- packs/rewards/budget-sharing.ts inside the command transaction, after app.reward_budget_transfer_lock has serialised
-- the Business Unit's transfers and share-locked both reviews; the definers below enforce authority, eligibility, the
-- state machine and the timing rule, and store what the service decided. company_id and business_unit_id carry no
-- foreign key of their own (as 7980: core/company-refs.ts stays unchanged); the definers admit only companies and
-- Business Units that have a live year-end review in the cycle.

-- 1. The exemption: one row per Business Unit and year-end cycle. Removing keeps the row (active=false).
CREATE TABLE public.reward_budget_sharing(
 id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 cycle_id uuid NOT NULL,
 business_unit_id uuid NOT NULL,
 salary boolean NOT NULL,
 bonus boolean NOT NULL,
 approved_by text NOT NULL CHECK(char_length(btrim(approved_by)) BETWEEN 2 AND 200),
 approval_date date NOT NULL,
 approval_reference text NOT NULL CHECK(char_length(btrim(approval_reference)) BETWEEN 1 AND 200),
 reason text NOT NULL CHECK(char_length(btrim(reason)) BETWEEN 10 AND 2000),
 active boolean NOT NULL,
 revision integer NOT NULL CHECK(revision>=1),
 changed_by uuid NOT NULL REFERENCES public.app_user(id),
 changed_by_person_id uuid REFERENCES public.person(id),
 changed_at timestamp with time zone NOT NULL DEFAULT now(),
 CONSTRAINT reward_budget_sharing_budgets CHECK(salary OR bonus),
 CONSTRAINT reward_budget_sharing_one UNIQUE(tenant_id,cycle_id,business_unit_id),
 CONSTRAINT reward_budget_sharing_tenant_id UNIQUE(tenant_id,id),
 FOREIGN KEY(tenant_id,cycle_id) REFERENCES public.reward_cycle(tenant_id,id),
 FOREIGN KEY(business_unit_id,tenant_id) REFERENCES public.business_unit(id,tenant_id)
);
--> statement-breakpoint
-- The companies the exemption includes (all of the Business Unit's companies by default; any can be left out).
CREATE TABLE public.reward_budget_sharing_company(
 tenant_id uuid NOT NULL,
 sharing_id uuid NOT NULL,
 company_id uuid NOT NULL,
 PRIMARY KEY(tenant_id,sharing_id,company_id),
 FOREIGN KEY(tenant_id,sharing_id) REFERENCES public.reward_budget_sharing(tenant_id,id) ON DELETE CASCADE,
 FOREIGN KEY(company_id,tenant_id) REFERENCES public.company(id,tenant_id)
);
--> statement-breakpoint
-- The approval's optional attachments (the reward_senior_evidence pattern: PDF, PNG or JPEG, base64, at most five).
CREATE TABLE public.reward_budget_sharing_evidence(
 id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
 tenant_id uuid NOT NULL,
 sharing_id uuid NOT NULL,
 name text NOT NULL CHECK(char_length(btrim(name)) BETWEEN 1 AND 240),
 mime text NOT NULL CHECK(mime IN('application/pdf','image/png','image/jpeg')),
 content text NOT NULL CHECK(length(content) BETWEEN 1 AND 14000000),
 uploaded_by uuid NOT NULL REFERENCES public.app_user(id),
 created_at timestamp with time zone NOT NULL DEFAULT now(),
 FOREIGN KEY(tenant_id,sharing_id) REFERENCES public.reward_budget_sharing(tenant_id,id)
);
--> statement-breakpoint
CREATE INDEX reward_budget_sharing_evidence_sharing ON public.reward_budget_sharing_evidence(tenant_id,sharing_id);
--> statement-breakpoint
-- 2. The transfers. A requested transfer holds the amount back from the giving company's surplus; only an approved one
--    moves money (the giving review's pool goes down by the amount, the receiving review's pool goes up by it). Returned
--    and reversed transfers stay as history. Amounts are positive whole ringgit, in cents.
CREATE TABLE public.reward_budget_transfer(
 id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
 tenant_id uuid NOT NULL REFERENCES public.tenant(id),
 cycle_id uuid NOT NULL,
 business_unit_id uuid NOT NULL,
 sharing_id uuid NOT NULL,
 from_unit_id uuid NOT NULL,
 to_unit_id uuid NOT NULL,
 budget text NOT NULL CHECK(budget IN('salary','bonus')),
 plan text NOT NULL CHECK(plan IN('standard','h')),
 pool text CHECK(pool IN('merit','promotion','special')),
 amount_cents bigint NOT NULL CHECK(amount_cents>0 AND amount_cents%100=0 AND amount_cents<=100000000000000),
 reason text NOT NULL CHECK(char_length(btrim(reason)) BETWEEN 10 AND 2000),
 status text NOT NULL CHECK(status IN('requested','approved','returned','reversed')),
 revision integer NOT NULL CHECK(revision>=1),
 raised_by uuid NOT NULL REFERENCES public.app_user(id),
 raised_seat text NOT NULL CHECK(raised_seat IN('bg','gr','ctro')),
 raised_at timestamp with time zone NOT NULL,
 decided_by uuid REFERENCES public.app_user(id),
 decided_at timestamp with time zone,
 decision_reason text,
 reversed_by uuid REFERENCES public.app_user(id),
 reversed_at timestamp with time zone,
 reversal_reason text,
 CONSTRAINT reward_budget_transfer_pool CHECK(budget='salary' AND pool IS NOT NULL OR budget='bonus' AND pool IS NULL),
 CONSTRAINT reward_budget_transfer_pair CHECK(from_unit_id<>to_unit_id),
 CONSTRAINT reward_budget_transfer_tenant_id UNIQUE(tenant_id,id),
 FOREIGN KEY(tenant_id,cycle_id) REFERENCES public.reward_cycle(tenant_id,id),
 FOREIGN KEY(business_unit_id,tenant_id) REFERENCES public.business_unit(id,tenant_id),
 FOREIGN KEY(tenant_id,sharing_id) REFERENCES public.reward_budget_sharing(tenant_id,id),
 FOREIGN KEY(tenant_id,from_unit_id) REFERENCES public.reward_unit(tenant_id,id),
 FOREIGN KEY(tenant_id,to_unit_id) REFERENCES public.reward_unit(tenant_id,id)
);
--> statement-breakpoint
CREATE INDEX reward_budget_transfer_from ON public.reward_budget_transfer(tenant_id,from_unit_id);
--> statement-breakpoint
CREATE INDEX reward_budget_transfer_to ON public.reward_budget_transfer(tenant_id,to_unit_id);
--> statement-breakpoint
CREATE INDEX reward_budget_transfer_unit ON public.reward_budget_transfer(tenant_id,cycle_id,business_unit_id);
--> statement-breakpoint
-- 3. The append-only history of every transfer step: who, when, the reason and both companies' balances before and after
--    (worked out by the engine in the command and stored as given). Activity reads it (section 9).
CREATE TABLE public.reward_budget_transfer_event(
 id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
 tenant_id uuid NOT NULL,
 transfer_id uuid NOT NULL,
 action text NOT NULL CHECK(action IN('raised','approved','returned','reversed')),
 actor_id uuid NOT NULL REFERENCES public.app_user(id),
 actor_person_id uuid REFERENCES public.person(id),
 at timestamp with time zone NOT NULL,
 reason text NOT NULL,
 balances jsonb NOT NULL,
 FOREIGN KEY(tenant_id,transfer_id) REFERENCES public.reward_budget_transfer(tenant_id,id)
);
--> statement-breakpoint
CREATE INDEX reward_budget_transfer_event_transfer ON public.reward_budget_transfer_event(tenant_id,transfer_id,at);
--> statement-breakpoint
CREATE INDEX reward_budget_transfer_event_at ON public.reward_budget_transfer_event(tenant_id,at DESC,id DESC);
--> statement-breakpoint
-- Row security on, no application policy and no application privilege (the 7980 pattern): ai_hr_app reaches these
-- tables only through the definers below, each of which proves the tenant and the authority.
ALTER TABLE public.reward_budget_sharing ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.reward_budget_sharing_company ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.reward_budget_sharing_evidence ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.reward_budget_transfer ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.reward_budget_transfer_event ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.reward_budget_sharing,public.reward_budget_sharing_company,public.reward_budget_sharing_evidence,
 public.reward_budget_transfer,public.reward_budget_transfer_event FROM PUBLIC,ai_hr_app;
--> statement-breakpoint
-- 4. The Exemptions page's sharing section (owner only: called by app.reward_budget_exemption_page, section 8). The
--    cycle's Business Units that have year-end reviews of at least two companies, with those companies, and every
--    sharing row of the cycle with its companies and attachment names. No pay figure.
CREATE FUNCTION app.reward_budget_sharing_section(p_tenant uuid,p_cycle uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH u AS (
  SELECT u.company_id,u.business_unit_id,u.status,
   (u.status<>'draft' OR NOT coalesce(u.preparation_required,false) OR g.state->'preparation'->>'state'='released') AS released,
   array_position(ARRAY['draft','bg','gr','ctro','ec','approved','posted'],u.status) AS step
  FROM public.reward_unit u LEFT JOIN public.reward_governance g ON g.unit_id=u.id AND g.tenant_id=u.tenant_id
  WHERE u.tenant_id=p_tenant AND u.cycle_id=p_cycle AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected')),
 first AS (SELECT DISTINCT ON (u.business_unit_id,u.company_id) u.business_unit_id,u.company_id,u.status,u.released FROM u
  ORDER BY u.business_unit_id,u.company_id,u.released,u.step NULLS LAST),
 bu AS (SELECT f.business_unit_id FROM first f GROUP BY f.business_unit_id HAVING count(*)>=2),
 sh AS (SELECT s.*,p.full_name AS changed_by_name FROM public.reward_budget_sharing s LEFT JOIN public.person p ON p.id=s.changed_by_person_id AND p.tenant_id=s.tenant_id
  WHERE s.tenant_id=p_tenant AND s.cycle_id=p_cycle)
 SELECT jsonb_build_object(
  'businessUnits',coalesce((SELECT jsonb_agg(jsonb_build_object('id',b.id,'name',coalesce(nullif(btrim(b.label),''),b.code),'code',b.code,
    'companies',(SELECT jsonb_agg(jsonb_build_object('id',f.company_id,'name',c.legal_name,'status',f.status,'released',f.released) ORDER BY c.legal_name,f.company_id)
     FROM first f JOIN public.company c ON c.id=f.company_id AND c.tenant_id=p_tenant WHERE f.business_unit_id=b.id))
    ORDER BY coalesce(nullif(btrim(b.label),''),b.code),b.id)
   FROM public.business_unit b WHERE b.tenant_id=p_tenant AND (b.id IN(SELECT business_unit_id FROM bu) OR b.id IN(SELECT business_unit_id FROM sh))),'[]'::jsonb),
  'rows',coalesce((SELECT jsonb_agg(jsonb_build_object('id',s.id,'businessUnitId',s.business_unit_id,'salary',s.salary,'bonus',s.bonus,
    'companies',coalesce((SELECT jsonb_agg(x.company_id ORDER BY x.company_id) FROM public.reward_budget_sharing_company x WHERE x.tenant_id=s.tenant_id AND x.sharing_id=s.id),'[]'::jsonb),
    'approvedBy',s.approved_by,'approvalDate',s.approval_date,'approvalReference',s.approval_reference,'reason',s.reason,'active',s.active,
    'revision',s.revision,'changedAt',s.changed_at,'changedBy',s.changed_by_name,
    'evidence',coalesce((SELECT jsonb_agg(jsonb_build_object('id',e.id,'name',e.name,'mime',e.mime,'size',(length(e.content)*3)/4) ORDER BY e.created_at,e.id)
     FROM public.reward_budget_sharing_evidence e WHERE e.tenant_id=s.tenant_id AND e.sharing_id=s.id),'[]'::jsonb)) ORDER BY s.business_unit_id) FROM sh s),'[]'::jsonb));
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_budget_sharing_section(uuid,uuid) FROM PUBLIC;
--> statement-breakpoint
-- 5. Add, change or remove a Business Unit's budget-sharing exemption. Limit Controls edit authority only (Group
--    Rewards, CTRO and HR Admin (Rewards) with the whole-group full set-up authority; never while viewing as someone).
--    Active: at least two companies, each with a live year-end review in the cycle and Business Unit; at least one
--    budget; approved by, approval date and reference; a reason of 10 to 2,000 characters. Removing needs a reason and
--    keeps the row and its companies. Optimistic revision (0 = no row yet), serialised per Business Unit and cycle.
CREATE FUNCTION app.reward_save_budget_sharing(p_cycle uuid,p_business_unit uuid,p_active boolean,p_salary boolean,p_bonus boolean,p_companies uuid[],
 p_approved_by text,p_approval_date date,p_reference text,p_reason text,p_expected integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); actor_person uuid; why text:=btrim(coalesce(p_reason,''));
 old record; next integer; saved uuid; wanted uuid[];
BEGIN
 IF t IS NULL OR actor IS NULL OR app.reward_limit_controls_access() IS DISTINCT FROM 'edit' THEN
  RAISE EXCEPTION 'Group Rewards Limit Controls authority required' USING ERRCODE='42501';
 END IF;
 IF p_cycle IS NULL OR p_business_unit IS NULL OR p_active IS NULL OR p_expected IS NULL OR p_expected<0 THEN RAISE EXCEPTION 'Choose a Business Unit' USING ERRCODE='22023'; END IF;
 IF char_length(why) NOT BETWEEN 10 AND 2000 THEN RAISE EXCEPTION 'Give a reason of at least 10 characters.' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(t::text||':budget-sharing:'||p_cycle::text||':'||p_business_unit::text,9110));
 SELECT s.id,s.active,s.revision,s.salary,s.bonus,s.approved_by,s.approval_date,s.approval_reference,s.reason INTO old
  FROM public.reward_budget_sharing s WHERE s.tenant_id=t AND s.cycle_id=p_cycle AND s.business_unit_id=p_business_unit;
 IF coalesce(old.revision,0)<>p_expected THEN RAISE EXCEPTION 'The exemptions changed. Reload before saving.' USING ERRCODE='40001'; END IF;
 SELECT person_id INTO actor_person FROM public.app_user WHERE id=actor AND tenant_id=t AND archived_at IS NULL;
 next:=p_expected+1;
 IF NOT p_active THEN
  IF NOT coalesce(old.active,false) THEN RAISE EXCEPTION 'This Business Unit has no budget-sharing exemption.' USING ERRCODE='22023'; END IF;
  UPDATE public.reward_budget_sharing SET active=false,reason=why,revision=next,changed_by=actor,changed_by_person_id=actor_person,changed_at=transaction_timestamp()
   WHERE id=old.id AND tenant_id=t;
  RETURN jsonb_build_object('id',old.id,'revision',next,'active',false);
 END IF;
 IF NOT coalesce(p_salary,false) AND NOT coalesce(p_bonus,false) THEN RAISE EXCEPTION 'Choose the budgets the exemption covers.' USING ERRCODE='22023'; END IF;
 IF char_length(btrim(coalesce(p_approved_by,''))) NOT BETWEEN 2 AND 200 OR p_approval_date IS NULL OR char_length(btrim(coalesce(p_reference,''))) NOT BETWEEN 1 AND 200 THEN
  RAISE EXCEPTION 'Record who approved the exemption, when, and the approval reference.' USING ERRCODE='22023';
 END IF;
 wanted:=ARRAY(SELECT DISTINCT c FROM unnest(coalesce(p_companies,'{}'::uuid[])) c WHERE c IS NOT NULL ORDER BY 1);
 IF cardinality(wanted)<2 THEN RAISE EXCEPTION 'Include at least two companies.' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(wanted) c WHERE NOT EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=p_cycle
   AND u.business_unit_id=p_business_unit AND u.company_id=c AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected'))) THEN
  RAISE EXCEPTION 'Every company must have a year-end review in this Business Unit and cycle.' USING ERRCODE='22023';
 END IF;
 IF coalesce(old.active,false) AND old.salary=p_salary AND old.bonus=p_bonus AND old.approved_by=btrim(p_approved_by) AND old.approval_date=p_approval_date
   AND old.approval_reference=btrim(p_reference) AND old.reason=why
   AND ARRAY(SELECT x.company_id FROM public.reward_budget_sharing_company x WHERE x.tenant_id=t AND x.sharing_id=old.id ORDER BY 1)=wanted THEN
  RAISE EXCEPTION 'Nothing changed.' USING ERRCODE='22023';
 END IF;
 INSERT INTO public.reward_budget_sharing(tenant_id,cycle_id,business_unit_id,salary,bonus,approved_by,approval_date,approval_reference,reason,active,revision,changed_by,changed_by_person_id,changed_at)
  VALUES(t,p_cycle,p_business_unit,p_salary,p_bonus,btrim(p_approved_by),p_approval_date,btrim(p_reference),why,true,next,actor,actor_person,transaction_timestamp())
  ON CONFLICT(tenant_id,cycle_id,business_unit_id) DO UPDATE SET salary=excluded.salary,bonus=excluded.bonus,approved_by=excluded.approved_by,approval_date=excluded.approval_date,
   approval_reference=excluded.approval_reference,reason=excluded.reason,active=true,revision=excluded.revision,changed_by=excluded.changed_by,
   changed_by_person_id=excluded.changed_by_person_id,changed_at=excluded.changed_at
  RETURNING id INTO saved;
 DELETE FROM public.reward_budget_sharing_company WHERE tenant_id=t AND sharing_id=saved AND company_id<>ALL(wanted);
 INSERT INTO public.reward_budget_sharing_company(tenant_id,sharing_id,company_id) SELECT t,saved,c FROM unnest(wanted) c ON CONFLICT DO NOTHING;
 RETURN jsonb_build_object('id',saved,'revision',next,'active',true);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_save_budget_sharing(uuid,uuid,boolean,boolean,boolean,uuid[],text,date,text,text,integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_save_budget_sharing(uuid,uuid,boolean,boolean,boolean,uuid[],text,date,text,text,integer) TO ai_hr_app;
--> statement-breakpoint
-- 6. The approval's attachments: add (Limit Controls edit authority; at most five per exemption) and read (Limit
--    Controls view or edit authority). Content is base64; the served route sets the type and never renders it inline.
CREATE FUNCTION app.reward_budget_sharing_evidence_add(p_sharing uuid,p_name text,p_mime text,p_content text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); saved uuid;
BEGIN
 IF t IS NULL OR actor IS NULL OR app.reward_limit_controls_access() IS DISTINCT FROM 'edit' THEN
  RAISE EXCEPTION 'Group Rewards Limit Controls authority required' USING ERRCODE='42501';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.reward_budget_sharing s WHERE s.tenant_id=t AND s.id=p_sharing) THEN RAISE EXCEPTION 'Budget-sharing exemption not found' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(t::text||':budget-sharing-evidence:'||p_sharing::text,9110));
 IF (SELECT count(*) FROM public.reward_budget_sharing_evidence e WHERE e.tenant_id=t AND e.sharing_id=p_sharing)>=5 THEN RAISE EXCEPTION 'Attach at most five files.' USING ERRCODE='22023'; END IF;
 INSERT INTO public.reward_budget_sharing_evidence(tenant_id,sharing_id,name,mime,content,uploaded_by) VALUES(t,p_sharing,btrim(p_name),p_mime,p_content,actor) RETURNING id INTO saved;
 RETURN saved;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_budget_sharing_evidence_add(uuid,text,text,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_budget_sharing_evidence_add(uuid,text,text,text) TO ai_hr_app;
--> statement-breakpoint
CREATE FUNCTION app.reward_budget_sharing_evidence_read(p_evidence uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('name',e.name,'mime',e.mime,'content',e.content) FROM public.reward_budget_sharing_evidence e
 WHERE e.id=p_evidence AND e.tenant_id=app.current_tenant_id() AND app.current_user_id() IS NOT NULL AND app.reward_limit_controls_access() IS NOT NULL;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_budget_sharing_evidence_read(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_budget_sharing_evidence_read(uuid) TO ai_hr_app;
--> statement-breakpoint
-- 7. The transfers a year-end review calculates with, and its Team Review context. Authorised as
--    app.reward_unit_budget_exemption (7980): anyone who can read the review. NULL (the cheap answer for every review
--    outside an exempt Business Unit) when the review's Business Unit has no sharing row for its cycle. Returns:
--     sharing   the exemption (active, budgets covered, whether this review's company is included);
--     transfers every transfer into or out of this review whose other review is live (requested, approved, returned,
--               reversed; at most 200, oldest first). The engine moves money for approved ones only; requested ones
--               out of the review are held back from its surplus;
--     seat      what this reader may do from this review: raise / reverse (BU CEO, Group Rewards or CTRO on the review)
--               and approve / return (Group Rewards on the review); never while viewing as someone;
--     units     for a reader who may raise or decide: the Business Unit's live year-end reviews of the cycle (company,
--               stage, included, uploaded), the choices of the Transfer budget form. Reasons only for those readers.
CREATE FUNCTION app.reward_unit_budget_transfers(wanted_unit uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); r record; s record; roles text[]; acting boolean; may_raise boolean; may_decide boolean; included boolean;
BEGIN
 IF t IS NULL OR app.current_user_id() IS NULL OR wanted_unit IS NULL THEN RETURN NULL; END IF;
 SELECT u.id,u.cycle_id,u.business_unit_id,u.company_id INTO r FROM public.reward_unit u
  WHERE u.id=wanted_unit AND u.tenant_id=t AND u.deleted_at IS NULL AND u.kind='annual';
 IF r.id IS NULL THEN RETURN NULL; END IF;
 SELECT x.id,x.active,x.salary,x.bonus INTO s FROM public.reward_budget_sharing x WHERE x.tenant_id=t AND x.cycle_id=r.cycle_id AND x.business_unit_id=r.business_unit_id;
 -- Every transfer references its Business Unit's sharing row, so a review without one has nothing to read.
 IF s.id IS NULL THEN RETURN NULL; END IF;
 roles:=ARRAY(SELECT app.reward_roles(r.id));
 IF cardinality(roles)=0 AND NOT app.reward_admin(r.company_id) AND NOT app.reward_setup_allowed(r.company_id,'library_view') THEN RETURN NULL; END IF;
 acting:=coalesce(app.reward_not_viewing_as(),false);
 included:=EXISTS(SELECT 1 FROM public.reward_budget_sharing_company c WHERE c.tenant_id=t AND c.sharing_id=s.id AND c.company_id=r.company_id);
 may_raise:=acting AND roles&&ARRAY['bg','gr','ctro'];
 may_decide:=acting AND 'gr'=ANY(roles);
 RETURN jsonb_build_object(
  'sharing',jsonb_build_object('id',s.id,'active',s.active,'salary',s.salary,'bonus',s.bonus,'included',included),
  'seat',jsonb_build_object('raise',may_raise AND s.active AND included,'reverse',may_raise,'decide',may_decide),
  'transfers',coalesce((SELECT jsonb_agg(z.v ORDER BY z.at,z.id) FROM (
    SELECT x.raised_at AS at,x.id,jsonb_build_object('id',x.id,'direction',CASE WHEN x.from_unit_id=r.id THEN 'out' ELSE 'in' END,
     'budget',x.budget,'plan',x.plan,'pool',x.pool,'amountCents',x.amount_cents,'status',x.status,'revision',x.revision,
     'otherUnitId',o.id,'otherCompany',c.legal_name,'otherStatus',o.status,'raisedAt',x.raised_at,'raisedSeat',x.raised_seat,
     'decidedAt',x.decided_at,'reversedAt',x.reversed_at,
     'reason',CASE WHEN may_raise OR may_decide THEN x.reason END,
     'decisionReason',CASE WHEN may_raise OR may_decide THEN x.decision_reason END) AS v
    FROM public.reward_budget_transfer x
    JOIN public.reward_unit o ON o.tenant_id=t AND o.id=CASE WHEN x.from_unit_id=r.id THEN x.to_unit_id ELSE x.from_unit_id END
    LEFT JOIN public.company c ON c.id=o.company_id AND c.tenant_id=t
    WHERE x.tenant_id=t AND (x.from_unit_id=r.id OR x.to_unit_id=r.id)
     AND o.deleted_at IS NULL AND o.kind='annual' AND o.status NOT IN('withdrawn','rejected')
    ORDER BY x.raised_at,x.id LIMIT 200) z),'[]'::jsonb),
  'units',CASE WHEN may_raise OR may_decide THEN coalesce((SELECT jsonb_agg(jsonb_build_object('unitId',u.id,'companyId',u.company_id,'company',c.legal_name,'status',u.status,
    'included',EXISTS(SELECT 1 FROM public.reward_budget_sharing_company k WHERE k.tenant_id=t AND k.sharing_id=s.id AND k.company_id=u.company_id),
    'uploaded',EXISTS(SELECT 1 FROM public.reward_uploaded_review q WHERE q.unit_id=u.id AND q.tenant_id=t)) ORDER BY c.legal_name,u.id)
   FROM public.reward_unit u JOIN public.company c ON c.id=u.company_id AND c.tenant_id=t
   WHERE u.tenant_id=t AND u.cycle_id=r.cycle_id AND u.business_unit_id=r.business_unit_id AND u.kind='annual' AND u.deleted_at IS NULL
    AND u.status NOT IN('withdrawn','rejected')),'[]'::jsonb) ELSE '[]'::jsonb END);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_unit_budget_transfers(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_unit_budget_transfers(uuid) TO ai_hr_app;
--> statement-breakpoint
-- 8. Transfer commands. Shared checks (owner only): the two reviews are live year-end reviews of the same cycle and
--    Business Unit; the reader acts (not viewing as) and holds one of `seats` on both. Serialises every transfer of the
--    Business Unit and cycle (advisory lock) and share-locks both reviews, so a review's stage cannot move while a
--    transfer that depends on it is checked, and two transfers cannot spend the same surplus. Returns the pair's facts.
CREATE FUNCTION app.reward_budget_transfer_pair(p_from uuid,p_to uuid,p_seats text[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); f record; d record; s record; seat text;
BEGIN
 IF t IS NULL OR app.current_user_id() IS NULL OR NOT coalesce(app.reward_not_viewing_as(),false) THEN
  RAISE EXCEPTION 'Budget transfer authority required' USING ERRCODE='42501';
 END IF;
 IF p_from IS NULL OR p_to IS NULL OR p_from=p_to THEN RAISE EXCEPTION 'Choose two different companies.' USING ERRCODE='22023'; END IF;
 SELECT u.id,u.cycle_id,u.business_unit_id,u.company_id,u.status INTO f FROM public.reward_unit u
  WHERE u.id=p_from AND u.tenant_id=t AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected');
 SELECT u.id,u.cycle_id,u.business_unit_id,u.company_id,u.status INTO d FROM public.reward_unit u
  WHERE u.id=p_to AND u.tenant_id=t AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected');
 IF f.id IS NULL OR d.id IS NULL THEN RAISE EXCEPTION 'Both companies need a year-end review in this cycle.' USING ERRCODE='22023'; END IF;
 IF f.cycle_id<>d.cycle_id OR f.business_unit_id<>d.business_unit_id THEN RAISE EXCEPTION 'Budget can move only between companies of the same Business Unit and cycle.' USING ERRCODE='22023'; END IF;
 seat:=(SELECT x FROM unnest(p_seats) WITH ORDINALITY AS z(x,n)
  WHERE x IN(SELECT app.reward_roles(f.id)) AND x IN(SELECT app.reward_roles(d.id)) ORDER BY n LIMIT 1);
 IF seat IS NULL THEN RAISE EXCEPTION 'Budget transfer authority required' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(t::text||':budget-transfer:'||f.cycle_id::text||':'||f.business_unit_id::text,9110));
 PERFORM 1 FROM public.reward_unit u WHERE u.tenant_id=t AND u.id IN(f.id,d.id) ORDER BY u.id FOR SHARE;
 -- Read again under the row locks: the stage the checks below use is the committed one.
 SELECT u.status INTO f.status FROM public.reward_unit u WHERE u.id=f.id AND u.tenant_id=t;
 SELECT u.status INTO d.status FROM public.reward_unit u WHERE u.id=d.id AND u.tenant_id=t;
 SELECT x.id,x.active,x.salary,x.bonus,
   EXISTS(SELECT 1 FROM public.reward_budget_sharing_company c WHERE c.tenant_id=t AND c.sharing_id=x.id AND c.company_id=f.company_id) AS from_included,
   EXISTS(SELECT 1 FROM public.reward_budget_sharing_company c WHERE c.tenant_id=t AND c.sharing_id=x.id AND c.company_id=d.company_id) AS to_included
  INTO s FROM public.reward_budget_sharing x WHERE x.tenant_id=t AND x.cycle_id=f.cycle_id AND x.business_unit_id=f.business_unit_id;
 RETURN jsonb_build_object('tenant',t,'cycleId',f.cycle_id,'businessUnitId',f.business_unit_id,'seat',seat,
  'from',jsonb_build_object('unitId',f.id,'companyId',f.company_id,'status',f.status,'uploaded',EXISTS(SELECT 1 FROM public.reward_uploaded_review q WHERE q.unit_id=f.id AND q.tenant_id=t)),
  'to',jsonb_build_object('unitId',d.id,'companyId',d.company_id,'status',d.status,'uploaded',EXISTS(SELECT 1 FROM public.reward_uploaded_review q WHERE q.unit_id=d.id AND q.tenant_id=t)),
  'sharing',CASE WHEN s.id IS NULL THEN NULL ELSE jsonb_build_object('id',s.id,'active',s.active,'salary',s.salary,'bonus',s.bonus,'fromIncluded',s.from_included,'toIncluded',s.to_included) END);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_budget_transfer_pair(uuid,uuid,text[]) FROM PUBLIC;
--> statement-breakpoint
-- Take the locks before the service works out the surplus: raise and reverse (BU CEO, Group Rewards, CTRO) or decide
-- (Group Rewards). The command definers below take them again (re-entrant within the transaction) and recheck.
CREATE FUNCTION app.reward_budget_transfer_lock(p_from uuid,p_to uuid,p_purpose text) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT app.reward_budget_transfer_pair(p_from,p_to,CASE p_purpose WHEN 'decide' THEN ARRAY['gr'] WHEN 'raise' THEN ARRAY['bg','gr','ctro'] ELSE NULL END);
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_budget_transfer_lock(uuid,uuid,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_budget_transfer_lock(uuid,uuid,text) TO ai_hr_app;
--> statement-breakpoint
-- Raise: the BU CEO, Group Rewards or CTRO on both reviews. Both reviews before Group Rewards (Draft or with the BU
-- CEO), neither uploaded; an active exemption covering the budget and both companies; same budget, plan and pool by
-- construction (one row carries one of each); a whole-ringgit amount; a reason. The surplus was checked by the service
-- under the lock; `p_balances` are its before/after figures for the history.
CREATE FUNCTION app.reward_budget_transfer_raise(p_from uuid,p_to uuid,p_budget text,p_plan text,p_pool text,p_amount bigint,p_reason text,p_balances jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); actor_person uuid; why text:=btrim(coalesce(p_reason,'')); pair jsonb; saved uuid;
BEGIN
 pair:=app.reward_budget_transfer_pair(p_from,p_to,ARRAY['bg','gr','ctro']);
 IF p_budget NOT IN('salary','bonus') OR p_plan NOT IN('standard','h') OR (p_budget='salary')<>(p_pool IS NOT NULL) OR p_pool IS NOT NULL AND p_pool NOT IN('merit','promotion','special') THEN
  RAISE EXCEPTION 'Choose the budget, plan and pool.' USING ERRCODE='22023';
 END IF;
 IF p_amount IS NULL OR p_amount<=0 OR p_amount%100<>0 OR p_amount>100000000000000 THEN RAISE EXCEPTION 'Enter a whole ringgit amount above zero.' USING ERRCODE='22023'; END IF;
 IF char_length(why) NOT BETWEEN 10 AND 2000 THEN RAISE EXCEPTION 'Give a reason of at least 10 characters.' USING ERRCODE='22023'; END IF;
 IF pair->'sharing' IS NULL OR jsonb_typeof(pair->'sharing')<>'object' OR NOT (pair->'sharing'->>'active')::boolean THEN
  RAISE EXCEPTION 'This Business Unit has no active budget-sharing exemption.' USING ERRCODE='22023';
 END IF;
 IF NOT (pair->'sharing'->>p_budget)::boolean THEN RAISE EXCEPTION 'The exemption does not cover this budget.' USING ERRCODE='22023'; END IF;
 IF NOT (pair->'sharing'->>'fromIncluded')::boolean OR NOT (pair->'sharing'->>'toIncluded')::boolean THEN RAISE EXCEPTION 'Both companies must be included in the exemption.' USING ERRCODE='22023'; END IF;
 IF pair->'from'->>'status' NOT IN('draft','bg') OR pair->'to'->>'status' NOT IN('draft','bg') THEN
  RAISE EXCEPTION 'A transfer can be raised only before either review reaches Group Rewards.' USING ERRCODE='22023';
 END IF;
 IF (pair->'from'->>'uploaded')::boolean OR (pair->'to'->>'uploaded')::boolean THEN RAISE EXCEPTION 'Uploaded reviews cannot share budget.' USING ERRCODE='22023'; END IF;
 SELECT person_id INTO actor_person FROM public.app_user WHERE id=actor AND tenant_id=t AND archived_at IS NULL;
 INSERT INTO public.reward_budget_transfer(tenant_id,cycle_id,business_unit_id,sharing_id,from_unit_id,to_unit_id,budget,plan,pool,amount_cents,reason,status,revision,raised_by,raised_seat,raised_at)
  VALUES(t,(pair->>'cycleId')::uuid,(pair->>'businessUnitId')::uuid,(pair->'sharing'->>'id')::uuid,p_from,p_to,p_budget,p_plan,p_pool,p_amount,why,'requested',1,actor,pair->>'seat',transaction_timestamp())
  RETURNING id INTO saved;
 INSERT INTO public.reward_budget_transfer_event(tenant_id,transfer_id,action,actor_id,actor_person_id,at,reason,balances)
  VALUES(t,saved,'raised',actor,actor_person,transaction_timestamp(),why,coalesce(p_balances,'{}'::jsonb));
 RETURN jsonb_build_object('id',saved,'revision',1,'status','requested','seat',pair->>'seat');
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_budget_transfer_raise(uuid,uuid,text,text,text,bigint,text,jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_budget_transfer_raise(uuid,uuid,text,text,text,bigint,text,jsonb) TO ai_hr_app;
--> statement-breakpoint
-- The transfer's own facts (owner only).
CREATE FUNCTION app.reward_budget_transfer_row(p_transfer uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('id',x.id,'fromUnitId',x.from_unit_id,'toUnitId',x.to_unit_id,'budget',x.budget,'plan',x.plan,'pool',x.pool,
  'amountCents',x.amount_cents,'status',x.status,'revision',x.revision,'reason',x.reason)
 FROM public.reward_budget_transfer x WHERE x.id=p_transfer AND x.tenant_id=app.current_tenant_id();
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_budget_transfer_row(uuid) FROM PUBLIC;
--> statement-breakpoint
-- A transfer as the commands below see it, after the pair's locks: the facts for a reader who may act on it.
CREATE FUNCTION app.reward_budget_transfer_locked(p_transfer uuid,p_purpose text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE x jsonb:=app.reward_budget_transfer_row(p_transfer); pair jsonb;
BEGIN
 IF x IS NULL THEN RAISE EXCEPTION 'Budget transfer not found' USING ERRCODE='22023'; END IF;
 pair:=app.reward_budget_transfer_lock((x->>'fromUnitId')::uuid,(x->>'toUnitId')::uuid,p_purpose);
 -- The row again, now that no other transfer command of the Business Unit can run.
 RETURN jsonb_build_object('transfer',app.reward_budget_transfer_row(p_transfer),'pair',pair);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_budget_transfer_locked(uuid,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_budget_transfer_locked(uuid,text) TO ai_hr_app;
--> statement-breakpoint
-- Approve or return a requested transfer: Group Rewards on both reviews. Before either review passes Group Rewards
-- (Draft, with the BU CEO or with Group Rewards). Approving needs the exemption still active and covering both
-- companies and the budget (removing it stops transfers that have not taken effect); returning needs a reason.
CREATE FUNCTION app.reward_budget_transfer_decide(p_transfer uuid,p_action text,p_reason text,p_expected integer,p_balances jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); actor_person uuid; why text:=btrim(coalesce(p_reason,'')); state jsonb; x jsonb; pair jsonb; next integer;
BEGIN
 IF p_action NOT IN('approve','return') THEN RAISE EXCEPTION 'Choose approve or return.' USING ERRCODE='22023'; END IF;
 state:=app.reward_budget_transfer_locked(p_transfer,'decide');x:=state->'transfer';pair:=state->'pair';
 IF x->>'status'<>'requested' OR (x->>'revision')::integer<>p_expected THEN RAISE EXCEPTION 'This transfer changed. Reload before deciding.' USING ERRCODE='40001'; END IF;
 IF pair->'from'->>'status' NOT IN('draft','bg','gr') OR pair->'to'->>'status' NOT IN('draft','bg','gr') THEN
  RAISE EXCEPTION 'A review has passed Group Rewards. Return it first.' USING ERRCODE='22023';
 END IF;
 IF p_action='return' AND char_length(why) NOT BETWEEN 10 AND 2000 THEN RAISE EXCEPTION 'Give a reason of at least 10 characters.' USING ERRCODE='22023'; END IF;
 IF p_action='approve' THEN
  IF pair->'sharing' IS NULL OR jsonb_typeof(pair->'sharing')<>'object' OR NOT (pair->'sharing'->>'active')::boolean OR NOT (pair->'sharing'->>(x->>'budget'))::boolean
    OR NOT (pair->'sharing'->>'fromIncluded')::boolean OR NOT (pair->'sharing'->>'toIncluded')::boolean THEN
   RAISE EXCEPTION 'The budget-sharing exemption no longer covers this transfer. Return it instead.' USING ERRCODE='22023';
  END IF;
  IF char_length(why)>2000 THEN RAISE EXCEPTION 'Keep the note under 2,000 characters.' USING ERRCODE='22023'; END IF;
 END IF;
 SELECT person_id INTO actor_person FROM public.app_user WHERE id=actor AND tenant_id=t AND archived_at IS NULL;
 next:=p_expected+1;
 UPDATE public.reward_budget_transfer SET status=CASE p_action WHEN 'approve' THEN 'approved' ELSE 'returned' END,revision=next,decided_by=actor,
  decided_at=transaction_timestamp(),decision_reason=nullif(why,'') WHERE id=p_transfer AND tenant_id=t;
 INSERT INTO public.reward_budget_transfer_event(tenant_id,transfer_id,action,actor_id,actor_person_id,at,reason,balances)
  VALUES(t,p_transfer,CASE p_action WHEN 'approve' THEN 'approved' ELSE 'returned' END,actor,actor_person,transaction_timestamp(),why,coalesce(p_balances,'{}'::jsonb));
 RETURN jsonb_build_object('id',p_transfer,'revision',next,'status',CASE p_action WHEN 'approve' THEN 'approved' ELSE 'returned' END);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_budget_transfer_decide(uuid,text,text,integer,jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_budget_transfer_decide(uuid,text,text,integer,jsonb) TO ai_hr_app;
--> statement-breakpoint
-- Reverse a requested or approved transfer: the BU CEO, Group Rewards or CTRO on both reviews, while neither review has
-- reached Group Rewards, with a reason. Works after the exemption is removed (approved transfers stay until reversed).
CREATE FUNCTION app.reward_budget_transfer_reverse(p_transfer uuid,p_reason text,p_expected integer,p_balances jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); actor uuid:=app.current_user_id(); actor_person uuid; why text:=btrim(coalesce(p_reason,'')); state jsonb; x jsonb; pair jsonb; next integer;
BEGIN
 state:=app.reward_budget_transfer_locked(p_transfer,'raise');x:=state->'transfer';pair:=state->'pair';
 IF x->>'status' NOT IN('requested','approved') OR (x->>'revision')::integer<>p_expected THEN RAISE EXCEPTION 'This transfer changed. Reload before deciding.' USING ERRCODE='40001'; END IF;
 IF pair->'from'->>'status' NOT IN('draft','bg') OR pair->'to'->>'status' NOT IN('draft','bg') THEN
  RAISE EXCEPTION 'A transfer can be reversed only before either review reaches Group Rewards.' USING ERRCODE='22023';
 END IF;
 IF char_length(why) NOT BETWEEN 10 AND 2000 THEN RAISE EXCEPTION 'Give a reason of at least 10 characters.' USING ERRCODE='22023'; END IF;
 SELECT person_id INTO actor_person FROM public.app_user WHERE id=actor AND tenant_id=t AND archived_at IS NULL;
 next:=p_expected+1;
 UPDATE public.reward_budget_transfer SET status='reversed',revision=next,reversed_by=actor,reversed_at=transaction_timestamp(),reversal_reason=why WHERE id=p_transfer AND tenant_id=t;
 INSERT INTO public.reward_budget_transfer_event(tenant_id,transfer_id,action,actor_id,actor_person_id,at,reason,balances)
  VALUES(t,p_transfer,'reversed',actor,actor_person,transaction_timestamp(),why,coalesce(p_balances,'{}'::jsonb));
 RETURN jsonb_build_object('id',p_transfer,'revision',next,'status','reversed');
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_budget_transfer_reverse(uuid,text,integer,jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_budget_transfer_reverse(uuid,text,integer,jsonb) TO ai_hr_app;
--> statement-breakpoint
-- 9. Restated: app.reward_budget_exemption_page (7980) with one more key, `sharing` (section 4), so the Exemptions page
--    stays one statement. Everything else is its 7980 body unchanged.
CREATE OR REPLACE FUNCTION app.reward_budget_exemption_page(p_cycle uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t uuid:=app.current_tenant_id(); access text; chosen uuid; cycles jsonb; result jsonb;
BEGIN
 IF t IS NULL OR app.current_user_id() IS NULL THEN RETURN NULL; END IF;
 access:=app.reward_limit_controls_access();
 IF access IS NULL THEN RETURN NULL; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'name',x.name,'year',x.year) ORDER BY x.year DESC,x.created_at DESC,x.id),'[]'::jsonb) INTO cycles
 FROM (SELECT c.id,c.name,c.year,c.created_at FROM public.reward_cycle c WHERE c.tenant_id=t
  AND EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=c.id AND u.kind='annual' AND u.deleted_at IS NULL)
  ORDER BY c.year DESC,c.created_at DESC,c.id LIMIT 50) x;
 IF p_cycle IS NOT NULL AND EXISTS(SELECT 1 FROM public.reward_unit u WHERE u.tenant_id=t AND u.cycle_id=p_cycle AND u.kind='annual' AND u.deleted_at IS NULL) THEN chosen:=p_cycle;
 ELSE chosen:=(cycles->0->>'id')::uuid; END IF;
 IF chosen IS NULL THEN RETURN jsonb_build_object('access',access,'cycles',cycles,'cycle',NULL,'limits',NULL,'companies','[]'::jsonb,'exemptions','[]'::jsonb,'legacy','[]'::jsonb); END IF;
 WITH u AS (
  SELECT u.id,u.company_id,u.business_unit_id,u.status,
   (u.status<>'draft' OR NOT coalesce(u.preparation_required,false) OR g.state->'preparation'->>'state'='released') AS released,
   (u.status='draft' AND (SELECT d.action FROM public.reward_decision d WHERE d.unit_id=u.id AND d.tenant_id=u.tenant_id ORDER BY d.created_at DESC,d.id DESC LIMIT 1)='return') AS returned,
   array_position(ARRAY['draft','bg','gr','ctro','ec','approved','posted'],u.status) AS step,
   g.state->'exemption' AS legacy
  FROM public.reward_unit u LEFT JOIN public.reward_governance g ON g.unit_id=u.id AND g.tenant_id=u.tenant_id
  WHERE u.tenant_id=t AND u.cycle_id=chosen AND u.kind='annual' AND u.deleted_at IS NULL AND u.status NOT IN('withdrawn','rejected')),
 first AS (SELECT DISTINCT ON (u.company_id) u.company_id,u.status,u.released,coalesce(u.returned,false) AS returned FROM u
  ORDER BY u.company_id,u.released,u.step NULLS LAST,u.id),
 co AS (SELECT u.company_id,c.legal_name AS name,
   string_agg(DISTINCT coalesce(nullif(btrim(b.label),''),b.code),' · ') AS business_units
  FROM u JOIN public.company c ON c.id=u.company_id AND c.tenant_id=t JOIN public.business_unit b ON b.id=u.business_unit_id AND b.tenant_id=t
  GROUP BY u.company_id,c.legal_name),
 ex AS (SELECT e.company_id,e.active,e.reason,e.revision,e.changed_at,p.full_name AS changed_by
  FROM public.reward_budget_exemption e LEFT JOIN public.person p ON p.id=e.changed_by_person_id AND p.tenant_id=e.tenant_id
  WHERE e.tenant_id=t AND e.cycle_id=chosen),
 legacy AS (SELECT DISTINCT ON (u.company_id) u.company_id,u.legacy->>'reason' AS reason,u.legacy->>'confirmedAt' AS confirmed_at FROM u
  WHERE jsonb_typeof(u.legacy)='object' AND coalesce(u.legacy->>'confirmedBy','')<>'' AND NOT EXISTS(SELECT 1 FROM ex WHERE ex.company_id=u.company_id)
  ORDER BY u.company_id,u.id)
 SELECT jsonb_build_object('access',access,'cycles',cycles,
  'cycle',(SELECT jsonb_build_object('id',c.id,'name',c.name,'year',c.year) FROM public.reward_cycle c WHERE c.id=chosen AND c.tenant_id=t),
  -- The per-person limits the page's note names (the cycle year's current Limit Controls version; NULL = the baseline).
  'limits',(SELECT jsonb_build_object('withoutPromotion',v.limit_values->'increase.withoutPromotion'->'value','withPromotion',v.limit_values->'increase.withPromotion'->'value')
   FROM public.reward_limit_version v JOIN public.reward_cycle c ON c.id=chosen AND c.tenant_id=t WHERE v.tenant_id=t AND v.year=c.year ORDER BY v.revision DESC LIMIT 1),
  'companies',coalesce((SELECT jsonb_agg(jsonb_build_object('id',co.company_id,'name',co.name,'businessUnits',co.business_units,'status',f.status,'released',f.released,'returned',f.returned) ORDER BY co.name,co.company_id)
   FROM co JOIN first f ON f.company_id=co.company_id),'[]'::jsonb),
  'exemptions',coalesce((SELECT jsonb_agg(jsonb_build_object('companyId',ex.company_id,'active',ex.active,'reason',ex.reason,'revision',ex.revision,'changedAt',ex.changed_at,'changedBy',ex.changed_by) ORDER BY ex.company_id) FROM ex),'[]'::jsonb),
  'legacy',coalesce((SELECT jsonb_agg(jsonb_build_object('companyId',l.company_id,'reason',l.reason,'confirmedAt',l.confirmed_at) ORDER BY l.company_id) FROM legacy l),'[]'::jsonb),
  -- 189d139a (9110): the Business Units' budget-sharing exemptions of the cycle.
  'sharing',app.reward_budget_sharing_section(t,chosen))
 INTO result;
 RETURN result;
END $$;
--> statement-breakpoint
-- 10. Restated: app.reward_activity_page (8850) with one more branch, `transfers` (kind 'transfer'). Its other branches,
--     visibility and paging are its 8850 body unchanged. Signature, owner and grants are unchanged.
CREATE OR REPLACE FUNCTION app.reward_activity_page(p_kind text,p_company uuid,p_business_unit uuid,p_subject text,p_actor text,
 p_from date,p_to date,p_before_at timestamp with time zone,p_before_id uuid,p_limit integer)
RETURNS TABLE(id uuid,kind text,at timestamp with time zone,actor_name text,from_stage text,to_stage text,action text,
 unit_id uuid,company text,business_unit text,subject_name text,reason text,detail jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH principal AS MATERIALIZED(
  SELECT a.id,a.person_id FROM public.app_user a WHERE a.id=app.current_user_id() AND a.tenant_id=app.current_tenant_id()
   AND a.archived_at IS NULL AND NOT app.login_blocked(a.id) AND app.principal_snapshot_current()
 ),lim AS MATERIALIZED(SELECT least(greatest(coalesce(p_limit,51),1),1001) AS n,
  CASE WHEN p_from IS NULL THEN NULL ELSE (p_from::timestamp AT TIME ZONE 'Asia/Kuala_Lumpur') END AS lo,
  CASE WHEN p_to IS NULL THEN NULL ELSE ((p_to+1)::timestamp AT TIME ZONE 'Asia/Kuala_Lumpur') END AS hi,
  replace(replace(replace(nullif(btrim(coalesce(p_subject,'')),''),'\','\\'),'%','\%'),'_','\_') AS subject,replace(replace(replace(nullif(btrim(coalesce(p_actor,'')),''),'\','\\'),'%','\%'),'_','\_') AS actor),
 -- The actor filter matches only names the reader may see (the same rule as the actor column below).
 actors AS MATERIALIZED(
  SELECT au.id FROM lim JOIN public.person ap ON ap.tenant_id=app.current_tenant_id() AND ap.full_name ILIKE '%'||lim.actor||'%'
   AND app.access_workforce_person(ap.id,'workforce.view')
  JOIN public.app_user au ON au.person_id=ap.id AND au.tenant_id=ap.tenant_id
  WHERE lim.actor IS NOT NULL LIMIT 500
 ),
 units AS MATERIALIZED(
  SELECT u.id,u.tenant_id,u.status,c.legal_name AS company,coalesce(nullif(btrim(b.label),''),b.code) AS business_unit,r.roles,
   r.roles&&ARRAY['gr','ctro','ec','pbp'] AS full_view,r.roles&&ARRAY['gr','ctro','ec'] AS group_view,
   array(SELECT app.reward_group_ec_direct_reports(u.id)) AS ec_reports
  FROM public.reward_unit u CROSS JOIN principal
  JOIN public.company c ON c.id=u.company_id AND c.tenant_id=u.tenant_id
  JOIN public.business_unit b ON b.id=u.business_unit_id AND b.tenant_id=u.tenant_id
  CROSS JOIN LATERAL(SELECT array(SELECT app.reward_roles(u.id))::text[] AS roles) r
  WHERE u.tenant_id=app.current_tenant_id() AND u.deleted_at IS NULL
   AND(p_company IS NULL OR u.company_id=p_company) AND(p_business_unit IS NULL OR u.business_unit_id=p_business_unit)
   AND r.roles&&ARRAY['gr','ctro','ec','pbp','payroll'] AND app.reward_capability(u.id,'review.view')
 ),decisions AS(
  SELECT d.id,CASE d.action WHEN 'submit' THEN 'submission' WHEN 'approve' THEN 'approval' WHEN 'override' THEN 'override'
    WHEN 'return' THEN 'return' WHEN 'reject' THEN 'return' WHEN 'withdraw' THEN 'return' ELSE 'decision' END AS kind,
   d.created_at AS at,d.actor_id,d.from_stage,d.to_stage,d.action,u.id AS unit_id,u.company,u.business_unit,
   CASE WHEN o.entry_id IS NOT NULL THEN left(e.source->>'name',250) END AS subject_name,left(d.reason,2000) AS reason,
   CASE WHEN o.entry_id IS NOT NULL THEN o.changes END AS detail
  FROM units u JOIN public.reward_decision d ON d.tenant_id=u.tenant_id AND d.unit_id=u.id
  LEFT JOIN public.reward_decision_override o ON o.decision_id=d.id AND o.tenant_id=d.tenant_id
  LEFT JOIN public.reward_entry e ON e.id=o.entry_id AND e.tenant_id=o.tenant_id
  CROSS JOIN principal p CROSS JOIN lim
  WHERE(u.full_view OR(d.action='approve' AND u.status IN('approved','posted')))
   AND(o.entry_id IS NULL OR(p.person_id::text IS DISTINCT FROM e.source->>'personId'
    AND((e.facts->>'confidentiality'<>'ec' AND e.employment_id<>ALL(u.ec_reports)) OR u.group_view)
    AND(e.facts->>'confidentiality'<>'bg' OR u.roles&&ARRAY['bg','gr','ctro','ec','payroll'])))
   AND(lim.subject IS NULL OR e.source->>'name' ILIKE '%'||lim.subject||'%')
   AND(lim.lo IS NULL OR d.created_at>=lim.lo) AND(lim.hi IS NULL OR d.created_at<lim.hi)
   AND(lim.actor IS NULL OR d.actor_id IN(SELECT a.id FROM actors a))
   AND(p_before_at IS NULL OR(d.created_at,d.id)<(p_before_at,p_before_id))
  ORDER BY d.created_at DESC,d.id DESC LIMIT(SELECT n FROM lim)
 ),figures AS(
  SELECT ev.id,'figures'::text AS kind,ev.occurred_at AS at,ev.actor_id,ev.payload->>'stage' AS from_stage,ev.payload->>'stage' AS to_stage,
   'edit'::text AS action,u.id AS unit_id,u.company,u.business_unit,left(e.source->>'name',250) AS subject_name,NULL::text AS reason,
   (SELECT coalesce(jsonb_agg(jsonb_build_object('field',c->>'field',
      'before',CASE WHEN c->>'field' IN('meritBp','promotionBp','specialBp','multiplierBp','bonusCents','lumpCents','promotionGrade','erDecision','pipDecision') THEN c->'before' END,
      'after',CASE WHEN c->>'field' IN('meritBp','promotionBp','specialBp','multiplierBp','bonusCents','lumpCents','promotionGrade','erDecision','pipDecision') THEN c->'after' END)),'[]'::jsonb)
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(ev.payload->'changes')='array' THEN ev.payload->'changes' ELSE '[]'::jsonb END) c
    WHERE c->>'field' IN('meritBp','promotionBp','specialBp','multiplierBp','bonusCents','lumpCents','promotionGrade','successorEmploymentId','erDecision','pipDecision','withhold','reason','note'))
   -- 045cfc16 rev 2: a nomination, change or removal also shows the person's current grade (the stamp's currentGrade).
   ||CASE WHEN jsonb_typeof(ev.payload->'currentGrade')='string' THEN jsonb_build_array(jsonb_build_object('field','currentGrade','before',NULL,'after',to_jsonb(left(ev.payload->>'currentGrade',30)))) ELSE '[]'::jsonb END AS detail
  FROM units u JOIN public.domain_event ev ON ev.tenant_id=u.tenant_id AND ev.aggregate_type='reward-unit' AND ev.aggregate_id=u.id
   AND ev.event_type='reward-unit.recommendation-updated'
  JOIN public.reward_entry e ON e.tenant_id=u.tenant_id AND e.unit_id=u.id AND e.id::text=ev.payload->>'entryId'
  CROSS JOIN principal p CROSS JOIN lim
  WHERE u.full_view AND p.person_id::text IS DISTINCT FROM e.source->>'personId'
   AND((e.facts->>'confidentiality'<>'ec' AND e.employment_id<>ALL(u.ec_reports)) OR u.group_view)
   AND(e.facts->>'confidentiality'<>'bg' OR u.roles&&ARRAY['bg','gr','ctro','ec','payroll'])
   -- A CTRO override is listed once, as its decision.
   AND NOT EXISTS(SELECT 1 FROM public.reward_decision o WHERE o.tenant_id=u.tenant_id AND o.unit_id=u.id AND o.action='override'
    AND o.actor_id=ev.actor_id AND o.created_at=ev.occurred_at)
   AND(lim.subject IS NULL OR e.source->>'name' ILIKE '%'||lim.subject||'%')
   AND(lim.lo IS NULL OR ev.occurred_at>=lim.lo) AND(lim.hi IS NULL OR ev.occurred_at<lim.hi)
   AND(lim.actor IS NULL OR ev.actor_id IN(SELECT a.id FROM actors a))
   AND(p_before_at IS NULL OR(ev.occurred_at,ev.id)<(p_before_at,p_before_id))
  ORDER BY ev.occurred_at DESC,ev.id DESC LIMIT(SELECT n FROM lim)
 ),config AS(
  SELECT x.id,CASE WHEN x.area IN('access','group_role','role_permission') THEN 'access' ELSE 'configuration' END AS kind,
   x.at,x.actor_id,NULL::text AS from_stage,NULL::text AS to_stage,x.action,NULL::uuid AS unit_id,
   coalesce((SELECT string_agg(co.legal_name,', ' ORDER BY co.legal_name) FROM public.company co WHERE co.tenant_id=x.tenant_id AND co.id=ANY(x.company_ids)),'') AS company,
   NULL::text AS business_unit,left(x.item_label,300) AS subject_name,left(x.reason,2000) AS reason,
   jsonb_build_object('area',x.area,'actorKind',x.actor_kind,'changed',x.changed_count,
    'lines',CASE WHEN jsonb_typeof(x.summary->'lines')='array' THEN (SELECT jsonb_agg(l) FROM(SELECT l FROM jsonb_array_elements(x.summary->'lines') l LIMIT 10) s) END) AS detail
  FROM public.reward_config_change x CROSS JOIN principal CROSS JOIN lim
  WHERE x.tenant_id=app.current_tenant_id() AND p_business_unit IS NULL AND(p_company IS NULL OR p_company=ANY(x.company_ids))
   AND app.reward_config_change_visible(x.area,x.company_ids)
   AND(x.subject_unit_id IS NULL OR NOT EXISTS(SELECT 1 FROM unnest(x.subject_entry_ids) se WHERE NOT app.reward_private_entry_visible(x.subject_unit_id,se)))
   AND lim.subject IS NULL
   AND(lim.lo IS NULL OR x.at>=lim.lo) AND(lim.hi IS NULL OR x.at<lim.hi)
   AND(lim.actor IS NULL OR x.actor_id IN(SELECT a.id FROM actors a))
   AND(p_before_at IS NULL OR(x.at,x.id)<(p_before_at,p_before_id))
  ORDER BY x.at DESC,x.id DESC LIMIT(SELECT n FROM lim)
 ),transfers AS(
  -- 189d139a (9110): every budget transfer step (raised, approved, returned, reversed) between two companies of a
  -- Business Unit, for a reader with the full view of either review: amount, budget, plan, pool, both companies and
  -- both companies' balances before and after. Never filtered by a person (a transfer has none).
  SELECT ev.id,'transfer'::text AS kind,ev.at,ev.actor_id,NULL::text AS from_stage,NULL::text AS to_stage,ev.action,x.to_unit_id AS unit_id,
   fc.legal_name||' → '||tc.legal_name AS company,coalesce(nullif(btrim(b.label),''),b.code) AS business_unit,NULL::text AS subject_name,left(ev.reason,2000) AS reason,
   jsonb_build_object('budget',x.budget,'plan',x.plan,'pool',x.pool,'amountCents',x.amount_cents,'fromCompany',fc.legal_name,'toCompany',tc.legal_name,
    'balances',CASE WHEN jsonb_typeof(ev.balances)='object' THEN ev.balances END) AS detail
  FROM public.reward_budget_transfer_event ev
  JOIN public.reward_budget_transfer x ON x.tenant_id=ev.tenant_id AND x.id=ev.transfer_id
  JOIN public.reward_unit fu ON fu.tenant_id=x.tenant_id AND fu.id=x.from_unit_id
  JOIN public.reward_unit tu ON tu.tenant_id=x.tenant_id AND tu.id=x.to_unit_id
  JOIN public.company fc ON fc.id=fu.company_id AND fc.tenant_id=x.tenant_id
  JOIN public.company tc ON tc.id=tu.company_id AND tc.tenant_id=x.tenant_id
  JOIN public.business_unit b ON b.id=x.business_unit_id AND b.tenant_id=x.tenant_id
  CROSS JOIN lim
  WHERE ev.tenant_id=app.current_tenant_id()
   AND EXISTS(SELECT 1 FROM units u WHERE u.id IN(x.from_unit_id,x.to_unit_id) AND u.full_view)
   AND lim.subject IS NULL
   AND(lim.lo IS NULL OR ev.at>=lim.lo) AND(lim.hi IS NULL OR ev.at<lim.hi)
   AND(lim.actor IS NULL OR ev.actor_id IN(SELECT a.id FROM actors a))
   AND(p_before_at IS NULL OR(ev.at,ev.id)<(p_before_at,p_before_id))
  ORDER BY ev.at DESC,ev.id DESC LIMIT(SELECT n FROM lim)
 ),merged AS(
  SELECT * FROM decisions WHERE p_kind IS NULL OR kind=p_kind
  UNION ALL SELECT * FROM figures WHERE p_kind IS NULL OR p_kind='figures'
  UNION ALL SELECT * FROM config WHERE p_kind IS NULL OR kind=p_kind
  UNION ALL SELECT * FROM transfers WHERE p_kind IS NULL OR p_kind='transfer'
 )
 SELECT m.id,m.kind,m.at,actor.full_name,m.from_stage,m.to_stage,m.action,m.unit_id,m.company,m.business_unit,m.subject_name,m.reason,m.detail
 FROM merged m
 LEFT JOIN public.app_user au ON au.id=m.actor_id AND au.tenant_id=app.current_tenant_id()
 LEFT JOIN public.person actor ON actor.id=au.person_id AND actor.tenant_id=au.tenant_id AND app.access_workforce_person(actor.id,'workforce.view')
 ORDER BY m.at DESC,m.id DESC LIMIT(SELECT n FROM lim)
$$;
--> statement-breakpoint
-- Company delete (core/company-refs.ts): a company named in a budget-sharing exemption, or whose Business Unit holds an
-- exemption or a transfer, keeps that reward history and refuses deletion. One tenant-scoped boolean; no row is exposed.
CREATE FUNCTION app.reward_budget_sharing_company_in_use(wanted_company uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.reward_budget_sharing_company x WHERE x.tenant_id=app.current_tenant_id() AND x.company_id=wanted_company)
  OR EXISTS(SELECT 1 FROM public.reward_budget_sharing s JOIN public.business_unit b ON b.id=s.business_unit_id AND b.tenant_id=s.tenant_id
   WHERE s.tenant_id=app.current_tenant_id() AND b.company_id=wanted_company)
  OR EXISTS(SELECT 1 FROM public.reward_budget_transfer x JOIN public.business_unit b ON b.id=x.business_unit_id AND b.tenant_id=x.tenant_id
   WHERE x.tenant_id=app.current_tenant_id() AND b.company_id=wanted_company)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_budget_sharing_company_in_use(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_budget_sharing_company_in_use(uuid) TO ai_hr_app;
--> statement-breakpoint
-- Reward Desk Home (packs/rewards/home.ts): whether a year-end review's company is included in its Business Unit's
-- active budget-sharing exemption, so Home reads the Business Unit line only when there is one (no extra transaction
-- otherwise). One tenant-scoped boolean; no row is exposed. Home asks only for reviews where the viewer is BU CEO.
CREATE FUNCTION app.reward_unit_shares_budget(wanted_unit uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.reward_unit u
  JOIN public.reward_budget_sharing s ON s.tenant_id=u.tenant_id AND s.cycle_id=u.cycle_id AND s.business_unit_id=u.business_unit_id AND s.active
  JOIN public.reward_budget_sharing_company c ON c.tenant_id=s.tenant_id AND c.sharing_id=s.id AND c.company_id=u.company_id
  WHERE u.tenant_id=app.current_tenant_id() AND u.id=wanted_unit AND u.deleted_at IS NULL AND u.kind='annual')
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.reward_unit_shares_budget(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.reward_unit_shares_budget(uuid) TO ai_hr_app;
