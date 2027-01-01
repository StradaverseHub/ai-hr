import { describe, expect, it, vi } from 'vitest';
const { set, revalidatePath, redirect } = vi.hoisted(() => ({ set: vi.fn(), revalidatePath: vi.fn(), redirect: vi.fn() }));
vi.mock('next/headers', () => ({ cookies: async () => ({ set }) }));
vi.mock('next/cache', () => ({ revalidatePath }));
vi.mock('next/navigation', () => ({ redirect }));
import { setCompanyScope } from '../app/scope-actions';
describe('23e87eef: the company switch stays on the page', () => {
  // 0c66303a: the two inquiry screens, which were opened again without their employee and page after a switch, are gone. Nothing
  // names a place to go to any more, so a posted one is never followed.
  it('keeps the companies chosen, draws the page again and follows no posted destination', async () => {
    for (const path of [undefined, 'https://evil.test', '//evil.test', '/leave/employee-balances', '/leave/employee-records', '/personnel']) {
      vi.clearAllMocks(); const form = new FormData(); form.append('companyId', 'company-a'); if (path) form.append('returnPath', path);
      await setCompanyScope(form);
      expect(set).toHaveBeenCalledWith('company_scope', 'company-a', { sameSite: 'lax', path: '/' });
      expect(revalidatePath).toHaveBeenCalledWith('/', 'layout'); expect(redirect).not.toHaveBeenCalled();
    }
  });
});
