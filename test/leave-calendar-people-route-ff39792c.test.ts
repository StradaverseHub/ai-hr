/** Board ff39792c — the employee search of Leave > Leave Calendar over HTTP: who it is for comes from the session and the companies
 * chosen in the header, never from what is sent; what is typed is in no address; and a failure says nothing about itself. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthRequiredError } from '../lib/auth-errors';

const mocks = vi.hoisted(() => ({ scope: vi.fn(), context: vi.fn(), read: vi.fn() }));
vi.mock('../lib/scope', () => ({ scopedSession: mocks.scope, companyContextForPage: mocks.context }));
vi.mock('../packs/leave/service', () => ({ leaveCalendarPeople: mocks.read }));
import { POST } from '../app/api/leave/calendar/people/route';

const URL_ = 'https://hr.example/api/leave/calendar/people';
const ask = (body: unknown, { origin = 'https://hr.example', type = 'application/json', url = URL_ } = {}) =>
  POST(new Request(url, { method: 'POST', headers: { Origin: origin, 'Content-Type': type }, body: typeof body === 'string' ? body : JSON.stringify(body) }));
const FOUND = { people: [{ id: 'e', name: 'Aina Contoh', employeeCode: 'FIC-1', position: 'Storekeeper' }], more: false };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.scope.mockResolvedValue({ s: { tenantId: 'trusted' }, scopeIds: ['chosen'] });
  mocks.context.mockResolvedValue({ allowed: [{ id: 'chosen', name: 'A' }, { id: 'not-chosen', name: 'B' }] });
  mocks.read.mockResolvedValue(FOUND);
});

describe('the employee search', () => {
  it('asks for the signed-in person and the companies of their header, and is not kept by any cache', async () => {
    const response = await ask({ search: 'PRIVATE' });
    expect([response.status, response.headers.get('cache-control'), await response.json()]).toEqual([200, 'private, no-store', FOUND]);
    expect(mocks.read).toHaveBeenCalledExactlyOnceWith({ tenantId: 'trusted' }, { allowedIds: ['chosen', 'not-chosen'], scopeIds: ['chosen'] }, 'PRIVATE');
    expect((await ask({ search: '' })).status, 'nothing typed is the first people').toBe(200);
  });

  it('refuses everything but one text: no scope, company or person can be sent', async () => {
    for (const body of [{}, [], 'x', { search: 1 }, { search: null }, { search: 'a', companyIds: ['x'] }, { search: 'a', scopeIds: [] }, { search: 'x'.repeat(5000) }]) {
      const response = await ask(body);
      expect([response.status, await response.json()], JSON.stringify(body).slice(0, 60)).toEqual([400, { error: 'invalid' }]);
    }
    expect((await ask({ search: 'a' }, { url: `${URL_}?q=PRIVATE` })).status).toBe(400);
    expect((await ask({ search: 'a' }, { type: 'text/plain' })).status).toBe(400);
    expect(mocks.read).not.toHaveBeenCalled();
  });

  it('refuses another site, a signed-out browser, and says nothing about a failure', async () => {
    expect((await ask({ search: 'a' }, { origin: 'https://foreign.example' })).status).toBe(403);
    expect(mocks.scope).not.toHaveBeenCalled();
    mocks.scope.mockRejectedValueOnce(new AuthRequiredError());
    expect((await ask({ search: 'a' })).status).toBe(401);
    mocks.read.mockRejectedValueOnce(Error('PRIVATE_SQL'));
    const failure = await ask({ search: 'a' });
    expect([failure.status, await failure.text()]).toEqual([503, '{"error":"unavailable"}']);
  });
});
