/** The invented people (scripts/fixtures/onehr-people-link/people.json) as a small OneHR-shaped SQLite, holding only
 *  the columns the people link reads. All names are invented. */
import { createRequire } from 'node:module';
import type { PeopleFixture } from '../../scripts/fixtures/onehr-people-link/aihr';
import type { LinkSqlite } from '../../packs/performance/onehr/people-link-source';

export type OnehrDb = LinkSqlite & { exec(sql: string): void };

export function onehrPeopleDb(f: PeopleFixture, path = ':memory:'): OnehrDb {
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: new (p: string) => OnehrDb };
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY, employee_id TEXT UNIQUE, role TEXT, manager_id INTEGER, hod_id INTEGER, bgceo_bg TEXT, user_role_id INTEGER, is_demo INTEGER, left_at TEXT);
    CREATE TABLE buceo_seats(business_group TEXT, company TEXT, user_id INTEGER);
    CREATE TABLE pm_calibration_groups(id INTEGER PRIMARY KEY, name TEXT UNIQUE, calibrator_id INTEGER);
    CREATE TABLE pm_calibration_group_members(id INTEGER PRIMARY KEY, group_id INTEGER, subject_id INTEGER, segment TEXT);
    CREATE TABLE calib_bu_groups(id INTEGER PRIMARY KEY, calibrator_id INTEGER, active INTEGER);`);
  const id = new Map(f.people.map((p, i) => [p.code, i + 1]));
  const ref = (code: string | null) => (code === null ? 'NULL' : String(id.get(code)!));
  const text = (v: string) => `'${v.replace(/'/g, "''")}'`;
  const bg = new Map(f.bgCeos.map((s) => [s.code, s.group]));
  for (const p of f.people) {
    db.exec(`INSERT INTO users VALUES (${id.get(p.code)}, ${text(p.code)}, 'user', ${ref(p.manager)}, ${ref(p.hod)}, ${bg.has(p.code) ? text(bg.get(p.code)!) : 'NULL'}, NULL, 0, NULL)`);
  }
  db.exec(`INSERT INTO users VALUES (900, NULL, 'admin', NULL, NULL, NULL, NULL, 0, NULL)`);
  for (const s of f.buCeos) {
    const group = f.businessGroups.find((g) => g.units.includes(s.unit))!.name;
    db.exec(`INSERT INTO buceo_seats VALUES (${text(group)}, ${text(s.unit)}, ${ref(s.code)})`);
  }
  f.calibrationGroups.forEach((g, i) => {
    db.exec(`INSERT INTO pm_calibration_groups VALUES (${i + 1}, ${text(g.name)}, ${ref(g.chief)})`);
    for (const m of g.members) db.exec(`INSERT INTO pm_calibration_group_members(group_id, subject_id, segment) VALUES (${i + 1}, ${ref(m)}, 'Leaders')`);
  });
  for (const c of f.buCalibrators) db.exec(`INSERT INTO calib_bu_groups(calibrator_id, active) VALUES (${ref(c.code)}, 1)`);
  return db;
}
