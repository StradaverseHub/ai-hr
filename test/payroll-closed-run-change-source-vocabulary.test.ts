/**
 * 02e2e6f6 — every source core/payroll.ts can write to app.payroll_closed_run_change must satisfy the table's
 * `payroll_closed_run_change_source` check (migration 8350). The source is a recalc change category, or the
 * uncategorised fallback. Full gate 47467998886 caught `cp38` (a category with digits) refused by an
 * earlier `^[a-z_]{1,40}$` pattern; this pins the vocabulary to the constraint without a database.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CLOSED_RUN_CHANGE_UNCATEGORISED, RECALC_CHANGE_CATEGORIES } from '../core/payroll';

const sql = readFileSync(new URL('../db/migrations/8350_payroll_closed_run_change.sql', import.meta.url), 'utf8');

describe('closed-run change log source vocabulary (8350)', () => {
  it('accepts every recalc change category and the uncategorised fallback', () => {
    const match = /CONSTRAINT payroll_closed_run_change_source CHECK\(source ~ '([^']+)'\)/.exec(sql);
    expect(match, 'the 8350 source check').not.toBeNull();
    const pattern = new RegExp(match![1]);
    const sources = [...RECALC_CHANGE_CATEGORIES, CLOSED_RUN_CHANGE_UNCATEGORISED];
    expect(sources.length).toBeGreaterThan(5);
    expect(sources).toContain('cp38');
    expect(sources.filter((source) => !pattern.test(source))).toEqual([]);
  });
});
