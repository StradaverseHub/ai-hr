/**
 * Tool-contract wiring (AI-native rebuild, slice S1): each converted pack's tools file registers its contracts with
 * core/tool-contract when it loads. This module is the list of those files, and it is server-only by what it loads:
 * a tools file imports its pack's service facade.
 *
 * It is separate from packs/register-all.ts on purpose. That file loads pack declarations only (client-safe, pinned
 * by test/module-pack-registration.test.ts); contracts wrap server functions and must not ride along with it.
 *
 * Additive: nothing at run time imports this module yet. The catalogue (slice S2) will be its first reader.
 * test/tool-contract-pack-drift.test.ts pins both that nothing else imports it and that every pack listed here is
 * covered.
 */
import './attendance/tools';
import './claims/tools';
import './employees/tools';
import './leave/tools';
import './lifecycle/tools';
import './payroll/tools';
import './performance/tools';
import './recruitment/tools';
import './rewards/tools';
