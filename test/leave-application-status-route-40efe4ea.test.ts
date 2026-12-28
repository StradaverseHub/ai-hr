/** Board 40efe4ea — GET /api/leave/application-status/approvers: the names the Current approver filter offers. The companies
 *  come from the session only; nothing on the address can name another; a failure says nothing about its cause. */
import { beforeEach, expect, it, vi } from 'vitest';
import { AuthRequiredError } from '../lib/auth-errors';
import { InquiryQueryError } from '../lib/leave-inquiry-query';

const mocks = vi.hoisted(() => ({ scope: vi.fn(), read: vi.fn() }));
vi.mock('../lib/scope', () => ({ scopedSession: mocks.scope }));
vi.mock('../packs/leave/service', () => ({ leaveApplicationApprovers: mocks.read }));
import * as route from '../app/api/leave/application-status/approvers/route';

const URL_ = 'https://hr.example/api/leave/application-status/approvers';
const get = (url = URL_) => route.GET(new Request(url));
const people = [{ id: '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d', name: 'Farah Contoh', code: 'FIC-1' }];
beforeEach(() => {
  vi.clearAllMocks();
  mocks.scope.mockResolvedValue({ s: { tenantId: 'trusted' }, scopeIds: ['trusted-company'] });
  mocks.read.mockResolvedValue({ people, more: false });
});

it('reads with the session\'s own companies, and is never kept by a cache', async () => {
  const response = await get();
  expect([response.status, await response.json()]).toEqual([200, { people, more: false }]);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(mocks.read).toHaveBeenCalledExactlyOnceWith({ tenantId: 'trusted' }, ['trusted-company'], expect.any(AbortSignal));
});
it('takes no parameter, a company least of all', async () => {
  for (const query of ['company=other', 'q=Farah', 'scopeIds=other']) expect((await get(`${URL_}?${query}`)).status, query).toBe(400);
  expect(mocks.scope).not.toHaveBeenCalled();
});
it('says who is refused and nothing about a failure', async () => {
  mocks.scope.mockRejectedValueOnce(new AuthRequiredError());
  expect((await get()).status).toBe(401);
  mocks.read.mockRejectedValueOnce(new InquiryQueryError('Forbidden'));
  expect((await get()).status).toBe(403);
  mocks.read.mockRejectedValueOnce(new Error('PRIVATE_SQL'));
  const failed = await get();
  expect([failed.status, await failed.text()]).toEqual([503, '{"error":"unavailable"}']);
});
it('is a read: it answers GET and nothing else', () => {
  expect(Object.keys(route)).toEqual(['GET']);
});
