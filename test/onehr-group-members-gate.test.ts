import { beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ grants: [] as { role: string; companyId: string | null }[] }));
const list = vi.hoisted(() => vi.fn(async () => [{ id: 'm1', employmentId: 'e1', name: 'Invented Member', employeeCode: 'INV-001' }]));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: (to: string) => { throw new Error(`redirect:${to}`); } }));
vi.mock('@/lib/session', () => ({ getSession: async () => session }));
vi.mock('@/packs/performance/service', () => ({ listCalibrationGroupMembers: list }));

import { calibrationGroupMembersAction } from '../app/performance/leaders/actions';

describe('the group member list is for performance admins', () => {
  beforeEach(() => { list.mockClear(); session.grants = []; });

  it('turns away anyone else before anything is read', async () => {
    await expect(calibrationGroupMembersAction('g1')).rejects.toThrow('redirect:/');
    expect(list).not.toHaveBeenCalled();
  });

  it('answers an admin', async () => {
    session.grants = [{ role: 'performance_partner', companyId: null }];
    await expect(calibrationGroupMembersAction('g1')).resolves.toMatchObject({ ok: true, data: [{ id: 'm1' }] });
  });
});
