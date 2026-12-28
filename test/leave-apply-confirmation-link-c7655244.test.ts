/** c7655244 — after Apply Leave is sent, the confirmation says so and links to Leave › Approval Status, where the
 *  application now stands. The link is named, never taken from the address: `?toastLink=` picks one of the in-app pages
 *  components/ui/toast-trigger.tsx knows, and `?toastLinkLabel=` carries its words in the reader's language. No database. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { toastLinkOf } from '../components/ui/toast-trigger';
import { ACTION_FEEDBACK_PARAMS } from '../lib/action-navigation';

const q = (s: string) => new URLSearchParams(s);

describe('c7655244 · the apply confirmation links to Approval Status', () => {
  it('a named link with its words is a link to that page', () => {
    expect(toastLinkOf(q('toast=Sent&toastLink=leaveApprovalStatus&toastLinkLabel=Approval%20Status'))).toEqual({ href: '/leave/approval-status', label: 'Approval Status' });
  });

  it('anything else is no link: an unknown name, an address, a missing or blank label', () => {
    for (const s of [
      'toastLink=https%3A%2F%2Fevil.example&toastLinkLabel=x', 'toastLink=%2Fadmin&toastLinkLabel=x', 'toastLink=constructor&toastLinkLabel=x',
      'toastLink=toString&toastLinkLabel=x', 'toastLink=leaveApprovalStatus', 'toastLink=leaveApprovalStatus&toastLinkLabel=%20%20', 'toast=Sent',
    ]) expect(toastLinkOf(q(s)), s).toBeNull();
  });

  it('the label is cut to a sentence’s length', () => {
    expect(toastLinkOf(q(`toastLink=leaveApprovalStatus&toastLinkLabel=${'a'.repeat(200)}`))!.label).toHaveLength(80);
  });

  it('both parameters are action feedback: they leave the address with the message, not stay on it', () => {
    expect(ACTION_FEEDBACK_PARAMS).toEqual(expect.arrayContaining(['toastLink', 'toastLinkLabel']));
    expect(readFileSync('components/ui/toast-trigger.tsx', 'utf8')).toMatch(/delete\('toastLink'\)[\s\S]{0,80}delete\('toastLinkLabel'\)|delete\('toastLinkLabel'\)[\s\S]{0,80}delete\('toastLink'\)/);
  });

  it('Apply Leave sends it, with the screen’s own name; an application refused on someone’s behalf gets none', () => {
    const actions = readFileSync('app/leave/actions.ts', 'utf8');
    const fn = actions.slice(actions.indexOf('export async function requestLeaveAction'));
    expect(fn).toContain("&toastLink=leaveApprovalStatus&toastLinkLabel=${encodeURIComponent(tNav('leaveApprovalStatus'))}");
    expect(fn).toMatch(/refusedOnBehalf \? '' : `&toastLink=leaveApprovalStatus/);
  });
});
