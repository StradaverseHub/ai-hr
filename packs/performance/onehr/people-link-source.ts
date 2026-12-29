/**
 * OneHR's side of the people link, read from a COPY of its SQLite file: Employee IDs, unit names and group names
 * only. No name, email, rating or remark column is ever selected.
 */
import { basename } from 'node:path';
import { createRequire } from 'node:module';
import type { OnehrPeople } from './people-link-plan';

export interface LinkSqlite { prepare(sql: string): { all(): unknown[] }; close(): void }

/** OneHR's live file name, refused: run on a copy (a .backup). */
const LIVE_FILE_NAME = 'leadership360.db';

export function openOnehrCopy(path: string): LinkSqlite {
  if (basename(path) === LIVE_FILE_NAME) throw Error(`Refusing ${LIVE_FILE_NAME}: run on a copy (a .backup).`);
  // node:sqlite is loaded at run time: the repo's @types/node has no declarations for it (scripts/onehr-core-extract.ts).
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: new (p: string, o: { readOnly: boolean }) => LinkSqlite };
  return new DatabaseSync(path, { readOnly: true });
}

type Person = { id: number; code: string | null; manager_id: number | null; hod_id: number | null; bgceo_bg: string | null; user_role_id: number | null; demo: number };

export function readOnehrPeople(db: LinkSqlite): OnehrPeople {
  const all = <T>(sql: string) => db.prepare(sql).all() as T[];
  const users = all<Person>(`SELECT id, employee_id AS code, manager_id, hod_id, bgceo_bg, user_role_id, COALESCE(is_demo,0) AS demo
    FROM users WHERE role='user' AND COALESCE(left_at,'')=''`);
  const staff = users.filter((u) => !u.demo && u.code);
  // A manager, HOD or seat holder who has left still has an ID: the plan holds them as not on the roster.
  const codeOfId = new Map(all<{ id: number; code: string | null }>('SELECT id, employee_id AS code FROM users').map((u) => [u.id, u.code]));
  const codeOf = (id: number | null) => (id === null ? null : codeOfId.get(id) || `user ${id} (no Employee ID)`);

  const seats: OnehrPeople['seats'] = [
    ...all<{ unit: string; user_id: number }>('SELECT company AS unit, user_id FROM buceo_seats ORDER BY business_group, company')
      .map((s) => ({ seatType: 'bu_ceo' as const, unit: s.unit, holderCode: codeOf(s.user_id)! })),
    ...staff.filter((u) => u.bgceo_bg).map((u) => ({ seatType: 'bg_ceo' as const, unit: u.bgceo_bg!, holderCode: u.code! })),
  ];
  const members = all<{ group_id: number; subject_id: number; segment: string | null }>('SELECT group_id, subject_id, segment FROM pm_calibration_group_members ORDER BY id');
  const groups = all<{ id: number; name: string; calibrator_id: number | null }>('SELECT id, name, calibrator_id FROM pm_calibration_groups ORDER BY id')
    .map((g) => ({
      name: g.name, chiefCode: codeOf(g.calibrator_id),
      members: members.filter((m) => m.group_id === g.id).map((m) => ({ code: codeOf(m.subject_id)!, segment: m.segment || null })),
    }));
  const calibrators = new Set<number | null>(all<{ id: number }>(
    'SELECT DISTINCT calibrator_id AS id FROM calib_bu_groups WHERE active=1 AND calibrator_id IS NOT NULL').map((r) => r.id));
  const count = (sql: string) => (all<{ n: number }>(sql)[0]?.n ?? 0);
  return {
    // OneHR `hod_has_role`: a BU calibrator holds no head-of-department role. ai-hr has no home for BU calibrators,
    // so the strict side is to load no head-of-department link naming one (their Employee ID gets nothing from it).
    people: staff.map((u) => ({ code: u.code!, managerCode: codeOf(u.manager_id), hodCode: calibrators.has(u.hod_id) ? null : codeOf(u.hod_id) })),
    seats, groups,
    notLoaded: {
      adminAccounts: count("SELECT COUNT(*) AS n FROM users WHERE role='admin'"),
      buCalibrators: calibrators.size,
      userRoles: staff.filter((u) => u.user_role_id !== null).length,
      demoAccounts: users.filter((u) => u.demo).length,
      withoutId: users.filter((u) => !u.demo && !u.code).length,
    },
  };
}
