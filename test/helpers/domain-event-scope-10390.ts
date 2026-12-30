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
/** The digest after 12130 added the restrictive 360 card-event rule: the anchors' current pin, read from that migration. */
export const MIGRATION_12130=readFileSync('db/migrations/12130_onehr_feedback_event_privacy.sql','utf8');
export const DIGEST_12130=MIGRATION_12130.match(/WHEN 'a9a31099c0ebaa4927fac31764687c22' THEN '([0-9a-f]{32})'/)?.[1]??null;
