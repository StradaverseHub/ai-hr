// The sign-in page's help request (OneHR `signin_help`): what may be asked, and how what was typed is read. No database.
export const SIGNIN_HELP_ISSUES = ['password', 'locked', 'first', 'id', 'email', 'code', 'other'] as const;
export type SigninHelpIssue = (typeof SIGNIN_HELP_ISSUES)[number];
export const SIGNIN_HELP_MAX_TEXT = 500;
export const signinHelpRef = (n: number | string) => `OH-${String(n).padStart(4, '0')}`;

export interface SigninHelpRequest { issue: SigninHelpIssue; name: string; employeeId: string; email: string; detail: string }
export type SigninHelpProblem = 'name' | 'employeeId' | 'email' | 'detail';

const EMAIL = /^[^\s@<>,;"']+@[^\s@<>,;"']+\.[^\s@<>,;"']+$/;
const line = (value: string, max: number) => value.replace(/[\p{C}]/gu, ' ').split(/\s+/).filter(Boolean).join(' ').slice(0, max);

/** The Employee ID keeps the case it was typed in. Over-long words are refused, never trimmed. */
export function readSigninHelp(form: (key: string) => string): SigninHelpRequest | { problem: SigninHelpProblem } {
  const issue = SIGNIN_HELP_ISSUES.find((i) => i === form('issue')) ?? 'other';
  const name = line(form('name'), 120), employeeId = line(form('employeeId'), 40);
  const email = line(form('email'), 200).toLowerCase();
  const detail = form('detail').replace(/\r/g, '').split('\n').map((l) => line(l, 2000)).join('\n').trim();
  if (!name) return { problem: 'name' };
  if (!employeeId) return { problem: 'employeeId' };
  if (!EMAIL.test(email)) return { problem: 'email' };
  if (detail.length > SIGNIN_HELP_MAX_TEXT) return { problem: 'detail' };
  return { issue, name, employeeId, email, detail };
}
