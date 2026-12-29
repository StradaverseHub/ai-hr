import type { Mutant } from './yearend-4c-mutant-list';

// Year-End 4e list C: twins of the RULES in packs/performance/onehr/yearend-unlock-reads.ts (the group member read, the pot scope population, the closed-both read). Python's sweep has no row for them, so the first four tags are not case guards; the others name the 3b case that lands the kill. The sweep asserts a kill, not a tagged landing (checked by hand in the 3b re-check).
const RD = 'packs/performance/onehr/yearend-unlock-reads.ts';
const m = (tag: string | string[], from: string, to: string): Mutant => ({ tags: ([] as string[]).concat(tag), edits: { [RD]: [[from, to]] } });

export const MUTANTS_C: Mutant[] = [
  m('reads-pop-member', "buGroupMember(idx, g, u) && inPop(u)", "inPop(u)"),
  m('reads-units-names', "return g ? { business_group: g.business_group, units: [...g.units] } : null;", "return g ? { business_group: g.business_group, units: [] } : null;"),
  m('reads-closed-lock', "let hit = !!company && reads.buLock(pid, bg, company);", "let hit = false;"),
  m('reads-closed-every', "msgs.length && msgs.every((m) => m)", "msgs.length && msgs.some((m) => m)"),
  m(['reads-member-calibrator','pop-calibrator-self'], "if (g.calibrator_id === u.id && !g.selfIn) return false;", "if (false) return false;"),
  m(['reads-member-calibrator-kept','pop-calibrator-kept'], "if (g.calibrator_id === u.id && !g.selfIn) return false;", "if (g.calibrator_id === u.id) return false;"),
  m(['reads-member-named-self','pop-named-self'], "(x.calibrator_id !== u.id || x.selfIn)", "true"),
  m(['reads-member-named-any','pop-dept-named-elsewhere','pop-left-named','pop-named-self-kept'], "const named = [...idx.all.values()].some(namedBy);", "const named = false;"),
  m(['reads-member-people','pop-named'], "if (g.people.has(u.id)) return true;", "if (false) return true;"),
  m(['reads-member-dept','pop-out'], "if (g.depts.has(unitKey(co, dept(u))) && !g.out.has(u.id) && !named) return true;", "if (g.depts.has(unitKey(co, dept(u))) && !named) return true;"),
  m(['reads-member-dept-named','pop-dept-named-elsewhere','pop-named-self-kept'], "if (g.depts.has(unitKey(co, dept(u))) && !g.out.has(u.id) && !named) return true;", "if (g.depts.has(unitKey(co, dept(u))) && !g.out.has(u.id)) return true;"),
  m(['reads-member-left','pop-left-tier'], "return g.left.has(co) && !named && !held;", "return false;"),
  m(['reads-member-left-named','pop-left-named'], "return g.left.has(co) && !named && !held;", "return g.left.has(co) && !held;"),
  m(['reads-member-left-held','pop-left-held'], "return g.left.has(co) && !named && !held;", "return g.left.has(co) && !named;"),
  m(['reads-member-held-bg','pop-left-held-bg'], "x.business_group === bg && x.depts.has", "x.depts.has"),
  m(['reads-pop-admin','pop-admin'], "u.role != null && u.role !== 'admin' && ", "u.role != null && "),
  m(['reads-pop-filter','pop-participant'], "buGroupMember(idx, g, u) && inPop(u)", "buGroupMember(idx, g, u)"),
  m(['reads-closed-round','higher-round2-open'], "hit = hit || !!company && roundUnitOpen(ports, pid, bg, company);", "hit = hit || false;"),
  m(['reads-closed-pm','higher-bg-session-pm'], "(['pm', 'pot'] as const)", "(['pot'] as const)"),
  m(['reads-closed-pot','higher-bg-session-pot'], "(['pm', 'pot'] as const)", "(['pm'] as const)"),
  m(['reads-member-bg','pop-bg'], "if (g.business_group !== bg) return false;", "void 0;"),
  m(['reads-pop-bg','pop-bg'], "u.business_group === bg && u.role != null", "u.role != null"),
];

/** Rows no reachable input kills: the reason is the proof. The sweep asserts every one still survives all cases. */
export const EQUIVALENT_C: (Mutant & { why: string })[] = [
  { ...m('reads-pop-missing-group', "if (!g) return [];\n  return users", "if (!g) return users.map((u) => ({ id: u.id, full_name: null, company: null }));\n  return users"), why: `'_unlock_scope' hands the loaded group's id: the group always exists here (a missing one is '_unlock_scope''s own 'not found' refusal, before any read)` },
  { ...m('reads-pop-null-role', "u.role != null && u.role !== 'admin'", "u.role !== 'admin'"), why: `'users.role' is NOT NULL in the live DDL: a NULL role cannot be stored, so 'role != null' and 'role !== 'admin'' agree on every reachable row` },
  { ...m('reads-pop-sorted', ".sort((a, b) => a.id - b.id);\n}", ".sort((a, b) => b.id - a.id);\n}"), why: 'Python orders by full_name, the TS by id: the Unlock reads the people as a set of ids and the record call sorts them; a future consumer that SHOWS the population must order by full_name' },
  { ...m('reads-pop-company', "company: u.company ?? null }))", "company: null }))"), why: `the Unlock reads only the ids; 'company' is carried for the lock service's own use and no oracle call reads it` },
  { ...m('reads-closed-empty', "msgs.length && msgs.every((m) => m)", "msgs.every((m) => m)"), why: `a group's 'units' always holds at least its own company (buildBuGroups: department units, named people's units, left units, else the company): '[]' never occurs, so 'msgs.length &&' is a guard on an impossible state` },
  { ...m('reads-closed-nobg', "if (!pid || !bg) return null;", "if (!pid) return null;"), why: `the key's business group is the '<bg>' of the unlock URL, never empty, and '_bg_closed' returns nothing on an empty one (the key may differ from the group's own, but is never null)` },
  { ...m('reads-closed-label', "company ? buLabel(ports, bg, company) || ports.displayBg(bg) : ports.displayBg(bg)", "ports.displayBg(bg)"), why: `a group's units are non-empty company names, so the 'company ? ... : displayBg' fallback's else side is never taken` },
];
