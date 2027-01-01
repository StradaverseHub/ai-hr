/** The people link without a database: what is read from OneHR, what is planned or held, and what the read side
 *  answers for each seat. All names are invented. */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { linkCounts, planPeopleLink, type LinkFacts, type OnehrPeople } from '../packs/performance/onehr/people-link-plan';
import { openOnehrCopy, readOnehrPeople } from '../packs/performance/onehr/people-link-source';
import { createPeopleLink } from '../packs/performance/onehr/people-link';
import type { IntakeSnapshot } from '../packs/performance/onehr/core-intake';
import { PEOPLE_FIXTURE as F } from '../scripts/fixtures/onehr-people-link/aihr';
import { onehrPeopleDb } from './helpers/people-link-onehr';

const TODAY = '2026-12-29';
const source = (): OnehrPeople => readOnehrPeople(onehrPeopleDb(F));
const companyNames = F.businessGroups.flatMap((g) => [{ id: g.name, name: g.name, parentId: null }, ...g.units.map((u) => ({ id: u, name: u, parentId: g.name }))]);
/** ai-hr before any link: the HR master only. Ids are the Employee ID with a prefix, so a test can read them. */
const facts = (): LinkFacts => ({
  employments: F.people.map((p) => ({ id: `e:${p.code}`, personId: `p:${p.code}`, code: p.code, companyId: p.unit })),
  companies: companyNames,
  managers: F.people.filter((p) => p.manager).map((p) => ({ employmentId: `e:${p.code}`, managerId: `e:${p.manager}` })),
  hod: [], seats: [], groups: [], members: [],
});
const plan = (s = source(), f = facts(), extra: Partial<Parameters<typeof planPeopleLink>[2]> = {}) => planPeopleLink(s, f, { today: TODAY, ...extra });
const employment = (f: LinkFacts, code: string) => f.employments.find((e) => e.code === code)!;
/** ai-hr as it stands after a first load. */
const linked = (): LinkFacts => {
  const f = facts();
  f.hod = F.people.filter((p) => p.hod).map((p) => ({ subjectId: `e:${p.code}`, hodId: `e:${p.hod}`, source: 'import', validFrom: TODAY }));
  f.groups = [{ id: 'g1', name: 'Fictional Leaders Panel' }];
  f.seats = [
    ...F.buCeos.map((s) => ({ seatType: 'bu_ceo', companyId: s.unit, groupId: null, holderId: `e:${s.code}`, source: 'import', validFrom: TODAY })),
    ...F.bgCeos.map((s) => ({ seatType: 'bg_ceo', companyId: s.group, groupId: null, holderId: `e:${s.code}`, source: 'import', validFrom: TODAY })),
    { seatType: 'group_chief', companyId: null, groupId: 'g1', holderId: 'e:FX006', source: 'import', validFrom: TODAY },
  ];
  f.members = ['FX004', '100203'].map((c, i) => ({ id: `m${i}`, groupId: 'g1', employmentId: `e:${c}`, source: 'import', validFrom: TODAY }));
  return f;
};
const changes = (p: ReturnType<typeof plan>) => [p.hodRows, p.seatRows, p.groupsToCreate, p.membersToAdd, p.membersToEnd].map((r) => r.length);

describe('reading OneHR', () => {
  it('takes IDs, unit and group names only, and counts what has no home', () => {
    const s = source();
    expect(s.people.map((p) => p.code)).toEqual(F.people.map((p) => p.code));
    expect(s.people[0]).toEqual({ code: 'FX001', managerCode: 'FX002', hodCode: 'FX003' });
    expect(s.notLoaded).toEqual({ adminAccounts: 1, buCalibrators: 1, userRoles: 0, demoAccounts: 0, withoutId: 0 });
    expect(JSON.stringify(s)).not.toContain('Sample');
  });
  it('loads no head-of-department link naming a BU calibrator, who holds no HOD role in OneHR', () => {
    const db = onehrPeopleDb(F);
    db.exec(`UPDATE users SET hod_id=(SELECT id FROM users WHERE employee_id='fx007') WHERE employee_id='100201'`);
    expect(readOnehrPeople(db).people.find((p) => p.code === '100201')!.hodCode).toBeNull();
    // A retired calibration group takes nothing away.
    db.exec('UPDATE calib_bu_groups SET active=0');
    expect(readOnehrPeople(db).people.find((p) => p.code === '100201')!.hodCode).toBe('fx007');
  });
  it('refuses the live file by name', () => expect(() => openOnehrCopy('/anywhere/leadership360.db')).toThrow('Refusing'));
});

describe('planning the load', () => {
  it('writes every HOD, seat, group and member into an empty ai-hr, and no line manager', () => {
    const p = plan();
    expect(p.held).toEqual([]);
    expect(p.matched).toBe(F.people.length);
    expect(p.hodRows).toHaveLength(F.people.filter((x) => x.hod).length);
    expect(p.seatRows).toHaveLength(4);
    expect(p.groupsToCreate).toEqual(['Fictional Leaders Panel']);
    expect(p.membersToAdd).toHaveLength(2);
    expect(p.managerDifferences).toEqual([]);
  });
  it('plans nothing on a second run', () => expect(changes(plan(source(), linked()))).toEqual([0, 0, 0, 0, 0]));
  it('counts without naming anybody', () => {
    const f = facts(); f.employments = f.employments.filter((e) => e.code !== 'FX001');
    const text = linkCounts(plan(source(), f));
    expect(text).toContain('Held: person/not_in_ai_hr 1');
    expect(text).not.toMatch(/FX0|1002|Fictional/);
  });
  it('lists a manager difference and writes no manager', () => {
    const f = facts(); f.managers = f.managers.filter((m) => m.employmentId !== 'e:FX001');
    const p = plan(source(), f);
    expect(p.managerDifferences).toEqual(['FX001']);
  });
  it.each([
    ['an ID ai-hr holds only in another case', (f: LinkFacts) => { employment(f, 'fx007').code = 'FX007'; }, 'case_differs'],
    ['two ai-hr IDs that differ only by case', (f: LinkFacts) => { f.employments.push({ id: 'x', personId: 'x', code: 'FX007', companyId: 'Fictional Unit A Sdn Bhd' }); }, 'case_ambiguous'],
    ['an ID on two employments', (f: LinkFacts) => { f.employments.push({ id: 'x', personId: 'x', code: 'fx007', companyId: 'Fictional Unit A Sdn Bhd' }); }, 'on_two_employments'],
    ['an ID ai-hr does not hold, however like another', (f: LinkFacts) => { employment(f, 'fx007').code = 'fx0070'; }, 'not_in_ai_hr'],
  ])('holds %s and writes nothing for that person', (_name, change, reason) => {
    const f = facts(); change(f);
    const p = plan(source(), f);
    expect(p.held).toContainEqual({ item: 'person', ref: 'fx007', reason });
    expect(p.hodRows.map((r) => r.employeeCode)).not.toContain('fx007');
  });
  it('leaves what ai-hr already has for a held person', () => {
    const f = linked(); f.employments.push({ id: 'x', personId: 'x', code: 'FX001', companyId: 'Fictional Unit A Sdn Bhd' });
    expect(changes(plan(source(), f))).toEqual([0, 0, 0, 0, 0]);
  });
  it('holds a head of department in another business group', () => {
    const s = source(); s.people.find((x) => x.code === 'FX001')!.hodCode = '100202';
    const p = plan(s);
    expect(p.held).toContainEqual({ item: 'head_of_department', ref: 'FX001', reason: 'head_in_another_business_group' });
    expect(p.hodRows.map((r) => r.employeeCode)).not.toContain('FX001');
  });
  it('holds a locked change', () => {
    const p = plan(source(), facts(), { locked: new Set(['FX001']) });
    expect(p.held).toContainEqual({ item: 'head_of_department', ref: 'FX001', reason: 'locked_calibration_work' });
  });
  it('holds a seat whose unit does not match by exact name, and takes the mapping', () => {
    const s = source(); s.seats[0].unit = 'Unit A';
    expect(plan(s).held).toContainEqual({ item: 'bu_ceo', ref: 'Unit A', reason: 'unit_not_matched' });
    expect(plan(s, linked()).seatRows).toEqual([]);
    expect(plan(s, facts(), { units: { 'Unit A': 'Fictional Unit A Sdn Bhd' } }).held).toEqual([]);
  });
  it('replaces and ends only what the load made', () => {
    const s = source(); s.people.find((x) => x.code === 'FX001')!.hodCode = 'FX002'; s.seats = s.seats.filter((x) => x.seatType !== 'bg_ceo'); s.groups[0].members.pop();
    const made = plan(s, linked());
    expect(made.hodRows).toEqual([{ employeeCode: 'FX001', hod: 'FX002' }]);
    expect(made.seatRows).toEqual([{ seatType: 'bg_ceo', anchor: 'Fictional North Group', holder: 'NONE' }]);
    expect(made.membersToEnd).toEqual([{ id: 'm1', code: '100203' }]);
    const admin = linked();
    for (const r of [...admin.hod, ...admin.seats, ...admin.members]) r.source = r === admin.members[0] ? 'person' : 'admin';
    const kept = plan(s, admin);
    expect(changes(kept)).toEqual([0, 0, 0, 0, 0]);
    expect(kept.keptFromAiHr).toEqual([{ item: 'head_of_department', ref: 'FX001' }]);
  });
  it('changes a seat the load made, and keeps one an administrator made', () => {
    const s = source(); s.seats[0].holderCode = 'FX003';
    expect(plan(s, linked()).seatRows).toEqual([{ seatType: 'bu_ceo', anchor: 'Fictional Unit A Sdn Bhd', holder: 'FX003' }]);
    const admin = linked(); admin.seats[0].source = 'admin';
    const p = plan(s, admin);
    expect(p.seatRows).toEqual([]);
    expect(p.keptFromAiHr).toEqual([{ item: 'bu_ceo', ref: 'Fictional Unit A Sdn Bhd' }]);
  });
  it('ends what the load made for someone OneHR no longer holds', () => {
    const s = source(); s.people = s.people.filter((x) => x.code !== 'FX001');
    expect(plan(s, linked()).hodRows).toContainEqual({ employeeCode: 'FX001', hod: 'NONE' });
  });
  it('plans nothing from an empty roster', () => expect(() => plan({ ...source(), people: [] }, linked())).toThrow('no people'));
});

describe('what each seat reads', () => {
  const T = 't';
  const snapshot = (): IntakeSnapshot => {
    const f = linked();
    return {
      tenantId: T,
      companies: f.companies.map((c) => ({ tenantId: T, ...c })),
      employments: f.employments.map((e) => ({ tenantId: T, id: e.id, personId: e.personId, employeeCode: e.code, name: e.code!, companyId: e.companyId, departmentId: null, departmentName: null, terminated: false })),
      lmLines: f.managers.map((m) => ({ tenantId: T, subordinateId: m.employmentId, managerId: m.managerId })),
      hodLinks: f.hod.map((h) => ({ tenantId: T, subjectId: h.subjectId, hodId: h.hodId })),
      seats: f.seats.map((s) => ({ tenantId: T, seatType: s.seatType as 'bu_ceo', companyId: s.companyId, calibrationGroupId: s.groupId, holderId: s.holderId })),
      groupMembers: f.members.map((m) => ({ tenantId: T, groupId: m.groupId, employmentId: m.employmentId })),
    };
  };
  const grants = (code: string) => F.admins.filter((a) => a.code === code).map((a) => ({ role: a.scope === 'tenant' ? 'super_admin' : 'hr_admin', companyId: a.unit }));
  const as = (code: string, g = grants(code)) => createPeopleLink(snapshot(), [`e:${code}`], g);
  /** Every person the viewer has a relation to, by ID. */
  const sees = (code: string, g = grants(code)) => Object.fromEntries(F.people.map((p) => [p.code, as(code, g).relationTo(`e:${p.code}`)]).filter(([, r]) => r !== null));

  it('an employee: themself and nobody else', () => expect(sees('FX001')).toEqual({ FX001: 'self' }));
  it('a line manager without the admin grant: their reports only', () => expect(sees('FX002', [])).toEqual({ FX001: 'lm', FX002: 'self' }));
  it('a head of department: their people, never a peer or another group', () => expect(sees('FX003')).toEqual({ FX001: 'hod', FX002: 'hod', FX003: 'self' }));
  it('a BU CEO: their unit only', () => expect(sees('100203')).toEqual({ '100201': 'buceo', '100202': 'buceo', '100203': 'self' }));
  it('a BG CEO: their business group only', () => {
    const seen = sees('FX005');
    expect(Object.keys(seen).filter((c) => c.startsWith('1'))).toEqual([]);
    expect(seen.FX001).toBe('bgceo');
  });
  it('a Group Chief without the admin grant: the group members only', () => expect(sees('FX006', [])).toEqual({ FX004: 'group', FX006: 'self', FX005: 'lm', '100203': 'group' }));
  it('a unit admin: that unit, not the other group', () => {
    const seen = sees('FX002');
    expect(seen.FX003).toBe('admin');
    expect(seen['100201']).toBeUndefined();
  });
  it('matches an Employee ID exactly', () => {
    const me = as('FX001');
    expect(me.byEmployeeId('fx007')?.employmentId).toBe('e:fx007');
    for (const wrong of ['FX007', 'FX00', ' fx007']) expect(me.byEmployeeId(wrong)).toBeNull();
  });
  it('answers manager, HOD and reports, and no HOD for a head who holds no HOD role', () => {
    const me = as('FX001');
    expect(me.managerOf('e:FX001')?.employeeNo).toBe('FX002');
    expect(me.hodOf('e:FX001')?.employeeNo).toBe('FX003');
    expect(me.hodOf('e:fx007')).toBeNull(); // the head is a BU CEO
    expect(as('FX002', []).reports().map((p) => p.employeeNo)).toEqual(['FX001']);
  });
  it('answers nothing to a session with no employment', () => {
    const none = createPeopleLink(snapshot(), [], []);
    expect([none.me, none.roles, none.reports(), none.relationTo('e:FX001')]).toEqual([null, [], [], null]);
  });

  describe('someone with two employments', () => {
    /** FX003, head of FX001 and FX002, also employed in the other group as `e:FX003-2`. */
    const twice = (change: (s: IntakeSnapshot) => IntakeSnapshot = (s) => s) => {
      const s = snapshot(), first = s.employments.find((e) => e.id === 'e:FX003')!, unitB = s.employments.find((e) => e.id === 'e:100201')!.companyId;
      return change({ ...s, employments: [...s.employments, { ...first, id: 'e:FX003-2', employeeCode: 'FX003-2', companyId: unitB }] });
    };
    const mine = ['e:FX003', 'e:FX003-2'];
    const covered = (link: ReturnType<typeof createPeopleLink>) => Object.fromEntries(F.people.map((p) => [p.code, link.relationTo(`e:${p.code}`)]).filter(([, rel]) => rel !== null && rel !== 'self'));
    const seated = (s: IntakeSnapshot): IntakeSnapshot => ({ ...s, seats: s.seats.map((x) => (x.holderId === 'e:100203' ? { ...x, holderId: 'e:FX003-2' } : x)) });

    it('is themself under both, and keeps the HOD role while neither holds a seat', () => {
      const link = createPeopleLink(twice(), mine, []);
      expect([link.relationTo('e:FX003'), link.relationTo('e:FX003-2')]).toEqual(['self', 'self']);
      expect(covered(link)).toEqual({ FX001: 'hod', FX002: 'hod' });
      expect(link.roles).toContain('hod');
    });
    it('reads a seat held on the second employment: people, role and relation agree', () => {
      const link = createPeopleLink(twice(seated), mine, []);
      expect(covered(link)).toEqual({ FX002: 'lm', '100201': 'buceo', '100202': 'buceo', '100203': 'buceo' }); // still FX002's line manager
      expect(link.roles).toContain('bu_ceo');
    });
    it('holds no HOD role under one employment while a seat is held under the other', () => {
      const link = createPeopleLink(twice(seated), mine, []);
      expect(link.roles).not.toContain('hod');
      expect(link.reports().map((p) => p.employeeNo).filter((c) => c.startsWith('FX'))).toEqual(['FX002']); // as line manager
      expect(link.hodOf('e:FX001')).toBeNull();
      // And the same head, read by somebody else.
      expect(createPeopleLink(twice(seated), ['e:FX001'], []).hodOf('e:FX001')).toBeNull();
      expect(createPeopleLink(twice(), ['e:FX001'], []).hodOf('e:FX001')?.employeeNo).toBe('FX003');
    });
  });
});

describe('screens and access', () => {
  /** A file that looks a person up through the link must also ask what the viewer is to them. */
  const looksUpOnly = (text: string) => /people-link'/.test(text) && /\.(person|byEmployeeId)\(/.test(text) && !/\.(relationTo|reports)\(/.test(text);
  const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? sources(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []);

  it('never looks a person up without asking relationTo() or reports()', () => {
    expect(looksUpOnly("import x from './people-link'; link.person(id)")).toBe(true);
    expect(looksUpOnly("import x from './people-link'; link.relationTo(id); link.person(id)")).toBe(false);
    const files = ['app', 'packs', 'core', 'lib'].flatMap(sources);
    expect(files.length).toBeGreaterThan(100);
    expect(files.filter((f) => looksUpOnly(readFileSync(f, 'utf8')))).toEqual([]);
  });
});
