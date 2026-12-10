/**
 * Board bea4564d — "Attendance Irregularity" is renamed "Exception Request", everywhere a person reads it, in all six
 * languages. A rename only: the request type keeps its internal code ('irregularity'), its route and its message keys,
 * so saved workflows, requests and history are untouched. The Approvals "Attendance corrections" section, the payslip
 * contact note and the other strings the approved plan names are deliberately NOT renamed.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ATTENDANCE_APPLICATION_TYPES } from '../lib/attendance-workflow';

const LOCALES = ['en', 'ms', 'zh', 'vi', 'ta', 'th'] as const;
type Locale = (typeof LOCALES)[number];
type Tree = { [key: string]: string | Tree };
const catalogue = (loc: Locale) => JSON.parse(readFileSync(`messages/${loc}.json`, 'utf8')) as Tree;
const at = (tree: Tree, path: string) => path.split('.').reduce<string | Tree>((node, part) => (node as Tree)[part], tree) as string;

/** The ten keys that named the screen (approved plan, build notes). */
const RENAMED = [
  'nav.attendanceRequest',
  'me.attendanceRequest',
  'attendance.daySecIrregular',
  'attendance.dayEdit.noApplications',
  'attendanceWorkflow.subtitle',
  'attendanceWorkflow.types.irregularity',
  'attendanceHistory.subtitle',
  'attendanceHistory.types.irregularity',
  'attendanceOnBehalf.requestHelp',
  'attendanceOnBehalf.irregularity',
] as const;

/** What each language called the screen before bea4564d. */
const OLD_TERMS: Record<Locale, RegExp> = {
  en: /irregularit/i,
  ms: /Ketidak(teratur|atur)an/i,
  zh: /异常/,
  vi: /Bất thường/i,
  ta: /முரண்பாடு|முறைகேடு/,
  th: /ความผิดปกติ/,
};

describe('bea4564d — Exception Request in every language', () => {
  it('the English wording is the reporter’s', () => {
    const en = catalogue('en');
    for (const key of ['nav.attendanceRequest', 'me.attendanceRequest', 'attendance.daySecIrregular', 'attendanceWorkflow.types.irregularity', 'attendanceHistory.types.irregularity', 'attendanceOnBehalf.irregularity'])
      expect(at(en, key), key).toBe('Exception Request');
    expect(at(en, 'attendance.dayEdit.noApplications')).toBe('No exception requests for this employee and date.');
    expect(at(en, 'attendanceWorkflow.subtitle')).toBe('Configure independent approval templates for Exception Request and Self Overtime.');
    expect(at(en, 'attendanceHistory.subtitle')).toBe('Review Exception Request and Self Overtime applications within your access.');
    expect(at(en, 'attendanceOnBehalf.requestHelp')).toContain('file an Exception Request or Self Overtime');
  });

  it('no language keeps its old name in any of the ten places, and the menu matches the screen title', () => {
    for (const loc of LOCALES) {
      const c = catalogue(loc);
      for (const key of RENAMED) {
        const value = at(c, key);
        expect(value.trim().length, `${loc}: ${key}`).toBeGreaterThan(0);
        expect(value, `${loc}: ${key} still uses the old name`).not.toMatch(OLD_TERMS[loc]);
      }
      expect(at(c, 'nav.attendanceRequest'), loc).toBe(at(c, 'me.attendanceRequest'));
      expect(at(c, 'attendanceWorkflow.types.irregularity'), loc).toBe(at(c, 'nav.attendanceRequest'));
    }
  });

  it('what the plan keeps is kept: other wording, the internal code and the route', () => {
    const en = catalogue('en');
    expect(at(en, 'me.payslip.hrContactNote')).toContain('irregularity in your salaries payment');
    expect(at(en, 'approvals.attendanceCorrections')).not.toMatch(/exception/i);
    expect(ATTENDANCE_APPLICATION_TYPES).toContain('irregularity');
    expect(readFileSync('app/attendance/requests/page.tsx', 'utf8')).toContain("t('attendanceRequest')");
  });

  it('no code string or help link still shows "Attendance Irregularity" (comments may keep the history)', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(ts|tsx)$/.test(name)) files.push(path);
      }
    };
    for (const dir of ['app', 'lib', 'core', 'components']) walk(dir);
    expect(files.length).toBeGreaterThan(500);
    const quoted = /(['"`])(?:(?!\1).)*Attendance Irregularity(?:(?!\1).)*\1/;
    const offenders = files.filter((file) => readFileSync(file, 'utf8').split('\n').some((line) => !/^\s*(\/\/|\*|\/\*)/.test(line) && quoted.test(line)));
    expect(offenders).toEqual([]);
    expect(readFileSync('lib/attendance-workflow.ts', 'utf8')).toContain("'Select Exception Request or Self Overtime.'");
    for (const guide of ['content/guides/employee-attendance.md', 'content/guides/employee-overview.md']) {
      const text = readFileSync(guide, 'utf8');
      expect(text, guide).toContain('[Exception Request](/attendance/requests)');
      expect(text, guide).not.toContain('[Attendance requests]');
    }
  });
});
