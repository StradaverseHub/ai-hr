/** 10390 (board 0bf0b3f9, owner "Narrow them (b)", 22 Dec 2026): domain_event_read's administrator arm scoped to the group
 * administrator, or any HR administrator for events with no subject employment. Source texts read from the migration
 * itself, so the tests pin what ships. Not a test file. */
import {readFileSync} from 'node:fs';

export const MIGRATION_10390=readFileSync('db/migrations/10390_domain_event_admin_scope.sql','utf8');
/** The USING text 10390 replaces (0515) and the one it installs, as written in the migration. */
export const OLD_USING_10390=(()=>{
 const m=MIGRATION_10390.match(/CREATE POLICY domain_event_scope_10390_guard ON public\.domain_event FOR SELECT USING \((.*)\);\n/);
 if(!m)throw new Error('10390 guard text not found');return m[1];
})();
export const NEW_USING_10390=(()=>{
 const m=MIGRATION_10390.match(/ALTER POLICY domain_event_read ON public\.domain_event\n USING (\(.*\));\n/);
 if(!m)throw new Error('10390 policy text not found');return m[1];
})();
/** The reviewed 8040 digest of every domain_event SELECT/ALL policy, and the digest after 10390 (the anchors' new pin). */
export const DIGEST_8040='b71bd17d67c97fa0bd69623a4ecb01c2';
export const DIGEST_10390=MIGRATION_10390.match(/IF found IS DISTINCT FROM '([0-9a-f]{32})'/)?.[1]??null;
/** The digest after 12130 added the restrictive 360 card-event rule, read from that migration. */
export const MIGRATION_12130=readFileSync('db/migrations/12130_onehr_feedback_event_privacy.sql','utf8');
export const DIGEST_12130=MIGRATION_12130.match(/WHEN 'a9a31099c0ebaa4927fac31764687c22' THEN '([0-9a-f]{32})'/)?.[1]??null;
/** 12300 adds the plan event rule beside 10390's and 12130's policies and moves the pin on; 10390's own file and policy stay as reviewed. */
export const MIGRATION_12300=readFileSync('db/migrations/12300_onehr_plan_event_privacy.sql','utf8');
export const DIGEST_12300=MIGRATION_12300.match(new RegExp(`WHEN '${DIGEST_12130}' THEN '([0-9a-f]{32})'`))?.[1]??null;
/** 12330 adds edited evidence notes to the 12300 rule's kinds and moves the pin on again. */
export const MIGRATION_12330=readFileSync('db/migrations/12330_onehr_evidence_event_read.sql','utf8');
export const DIGEST_12330=MIGRATION_12330.match(new RegExp(`WHEN '${DIGEST_12300}' THEN '([0-9a-f]{32})'`))?.[1]??null;
/** 12350 takes the chain-check setting out of the read rules and moves the pin on again. */
export const MIGRATION_12350=readFileSync('db/migrations/12350_audit_chain_reader.sql','utf8');
export const DIGEST_12350=MIGRATION_12350.match(new RegExp(`WHEN '${DIGEST_12330}' THEN '([0-9a-f]{32})'`))?.[1]??null;
/** 12370 adds seven review event kinds to the 12300 rule and moves the pin on again. */
export const MIGRATION_12370=readFileSync('db/migrations/12370_onehr_review_event_read.sql','utf8');
export const DIGEST_12370=MIGRATION_12370.match(new RegExp(`WHEN '${DIGEST_12350}' THEN '([0-9a-f]{32})'`))?.[1]??null;
/** The same rule stated once more after the plan stream (12280 to 12350). */
export const MIGRATION_12360=readFileSync('db/migrations/12360_onehr_feedback_event_rule.sql','utf8');
