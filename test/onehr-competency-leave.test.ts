import { beforeEach, expect, it, vi } from 'vitest';

const kept = vi.hoisted(() => ({ saveCompetencyAnswers: vi.fn(), saveCompetencyRemark: vi.fn(), submitCompetencySelf: vi.fn() }));
vi.mock('../lib/session', () => ({ getSession: vi.fn(async () => ({ tenantId: 't', userId: 'u' })) }));
vi.mock('../packs/performance/onehr/competency-self-service', () => kept);
import { POST } from '../app/performance/onehr/competency/[reviewId]/leave/route';

const URL_ = 'http://localhost:3000/performance/onehr/competency/r1/leave';
const leave = async (body: string, origin = 'http://localhost:3000') => (await POST(
  new Request(URL_, { method: 'POST', body, headers: { origin, host: 'localhost:3000', 'sec-fetch-site': origin.includes('localhost') ? 'same-origin' : 'cross-site' } }),
  { params: Promise.resolve({ reviewId: 'r1' }) })).status;

beforeEach(() => { vi.clearAllMocks(); kept.saveCompetencyAnswers.mockResolvedValue({ ok: true }); kept.saveCompetencyRemark.mockResolvedValue({ ok: true }); });

it('saves what was left on the card and never submits', async () => {
  expect(await leave(JSON.stringify({ answers: { a: 'yes' }, remark: 'My words' }))).toBe(204);
  expect(kept.saveCompetencyAnswers).toHaveBeenCalledWith(expect.anything(), 'r1', { a: 'yes' });
  expect(kept.saveCompetencyRemark).toHaveBeenCalledWith(expect.anything(), 'r1', 'My words');
  expect(kept.submitCompetencySelf).not.toHaveBeenCalled();
});
it('leaves alone what had not changed', async () => {
  expect(await leave(JSON.stringify({ answers: {}, remark: null }))).toBe(204);
  expect([kept.saveCompetencyAnswers.mock.calls, kept.saveCompetencyRemark.mock.calls]).toEqual([[], []]);
});
it('still keeps the answers when the remark is refused', async () => {
  kept.saveCompetencyRemark.mockResolvedValue({ ok: false, error: 'no' });
  expect(await leave(JSON.stringify({ answers: { a: 'yes' }, remark: 'x' }))).toBe(409);
  expect(kept.saveCompetencyAnswers).toHaveBeenCalled();
});
it('takes nothing from another site, nothing too big and nothing it cannot read', async () => {
  const good = JSON.stringify({ answers: { a: 'yes' } });
  expect(await leave(good, 'https://elsewhere.test')).toBe(403);
  expect(await leave(`${good}${' '.repeat(64_001)}`)).toBe(413);
  expect([await leave('not json'), await leave('null')]).toEqual([400, 400]);
  expect(kept.saveCompetencyAnswers).not.toHaveBeenCalled();
});
