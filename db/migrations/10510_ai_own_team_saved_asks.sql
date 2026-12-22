-- 10510 — AI Centre: saved asks on a customer's own team (ADR 2026-12-14 AI-native rebuild, phase 4, P4-4).
--
--   ai_own_team.asks   the team's saved asks, at most 10: [{"id": uuid, "instruction": text, "tools": [read tool names]}].
--
-- A saved ask is a short written instruction (1 to 500 characters, one line) and 1 to 10 of the tool catalogue's read
-- tools, by name. The service (core/teams/own-teams.ts, rules in core/teams/saved-ask-rules.ts) admits only names that are
-- read tools in code, so a later read tool needs no migration; this check holds the shape. Running one is an Ask turn as
-- the person who presses Run, whose tool session holds only the chosen tools that person's own menu offers: the column
-- grants nothing and holds no record id.
--
-- Written as ai_own_team already is: by a current group administrator as themselves, never by an agent, through the
-- service that holds the Access configuration lock, rechecks the authority and appends the audit event in the same
-- transaction. Read under the table's own row security (a group administrator, or a member of the team). No grant, policy,
-- trigger, index or function changes; no data script. The writers reviewed before the check: createOwnTeam and editOwnTeam
-- never write the column (its default holds), and the saved-ask writes write it whole.
--
-- Locks: the column is added with a constant default (catalog only, no rewrite) and its CHECK is added NOT VALID, then
-- validated with VALIDATE CONSTRAINT (SHARE UPDATE EXCLUSIVE), as 10300_leave_half_day_edge does. The ADD COLUMN's ACCESS
-- EXCLUSIVE lock is held until the migration batch commits, so the window is the validation scan of a table of at most a
-- few rows per tenant, every one '[]'; lock_timeout keeps a busy table from queueing behind it. Applies as the restricted
-- owner. Carries no deployment authority.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
ALTER TABLE public.ai_own_team ADD COLUMN asks jsonb NOT NULL DEFAULT '[]'::jsonb;
--> statement-breakpoint
ALTER TABLE public.ai_own_team ADD CONSTRAINT ai_own_team_asks_check CHECK (jsonb_typeof(asks) = 'array' AND jsonb_array_length(asks) <= 10
  AND NOT jsonb_path_exists(asks, '$[*] ? (!(@.type() == "object")
    || !(@.id.type() == "string") || !(@.id like_regex "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
    || !(@.instruction.type() == "string") || !(@.instruction like_regex "^[^[:space:]](.{0,249}.{0,249}[^[:space:]])?$")
    || @.instruction like_regex "[[:cntrl:]]"
    || !(@.tools.type() == "array") || !(@.tools.size() >= 1 && @.tools.size() <= 10)
    || exists(@.tools[*] ? (!(@.type() == "string") || !(@ like_regex "^[a-z][a-z0-9_]*[.][a-z][a-z0-9_]*$"))))')) NOT VALID;
--> statement-breakpoint
ALTER TABLE public.ai_own_team VALIDATE CONSTRAINT ai_own_team_asks_check;
