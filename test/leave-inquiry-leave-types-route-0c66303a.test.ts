/** Board 0c66303a — GET /api/leave/inquiry/leave-types: the leave types Export Balances can be narrowed by, read when its box is opened.
 *  For HR administrators, in the language of the screen; nothing on the address is listened to; a failure says nothing about its cause.
 *  What it costs the database is test/leave-management-read-budget-73772a36.test.ts. */
import { beforeEach, expect, it, vi } from 'vitest';
import { AuthRequiredError } from '../lib/auth-errors';

const mocks = vi.hoisted(() => ({ session: vi.fn(), read: vi.fn() }));
vi.mock('../lib/session', () => ({ getSession: mocks.session }));
vi.mock('../core/read', () => ({ listLeaveTypes: mocks.read }));
vi.mock('next-intl/server', () => ({ getLocale: async () => 'ms' }));
import * as route from '../app/api/leave/inquiry/leave-types/route';

const ADDRESS = 'https://hr.example/api/leave/inquiry/leave-types';
const get = (url = ADDRESS) => route.GET(new Request(url));
const hr = { tenantId: 'trusted', roles: ['hr_admin'] };
beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue(hr);
  mocks.read.mockResolvedValue([{ id: 'a', name: 'Cuti Tahunan', code: 'ANNUAL', eligibility: { gender: ['female'] } }, { id: 'b', name: 'Cuti Sakit', code: 'SICK' }]);
});

it('gives the id and the name of the active leave types and nothing else of them, and is never kept by a cache', async () => {
  const response = await get();
  expect([response.status, await response.json()]).toEqual([200, { leaveTypes: [{ id: 'a', name: 'Cuti Tahunan' }, { id: 'b', name: 'Cuti Sakit' }] }]);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  // Retired ones are only listed when they are asked for (`includeArchived`), and here they are not.
  expect(mocks.read).toHaveBeenCalledExactlyOnceWith(hr, { locale: 'ms' });
});
it('takes no parameter', async () => {
  for (const query of ['company=other', 'includeArchived=1']) expect((await get(`${ADDRESS}?${query}`)).status, query).toBe(400);
  expect(mocks.session).not.toHaveBeenCalled();
});
it('reads nothing for somebody who is not an HR administrator', async () => {
  for (const roles of [['employee'], ['manager'], [], undefined]) {
    mocks.session.mockResolvedValueOnce({ tenantId: 'trusted', roles });
    expect((await get()).status, String(roles)).toBe(403);
  }
  mocks.session.mockRejectedValueOnce(new AuthRequiredError());
  expect((await get()).status).toBe(401);
  expect(mocks.read).not.toHaveBeenCalled();
});
it('says nothing about a failure', async () => {
  mocks.read.mockRejectedValueOnce(new Error('PRIVATE_SQL'));
  const failed = await get();
  expect([failed.status, await failed.text()]).toEqual([503, '{"error":"unavailable"}']);
});
it('is a read: it answers GET and nothing else', () => {
  expect(Object.keys(route)).toEqual(['GET']);
});
