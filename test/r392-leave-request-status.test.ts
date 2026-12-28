/**
 * c507f512 — "Leave Request Status" (r392 · e6712304) is not a screen of its own any more: the list went to Leave ›
 * Mine › Leave Request under the heading Leave Application History, its menu row is gone, and the phone keeps its own
 * screen and name for the list. c7655244 — the list has its own row again, under a new name, Approval Status
 * (/leave/approval-status); the Leave Request Status name and its menu key stay gone.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { leavePack } from '@/packs/leave';

const LOCALES = ['en', 'ms', 'ta', 'th', 'vi', 'zh'] as const;
const cat = (l: string) => JSON.parse(fs.readFileSync(path.join(process.cwd(), 'messages', `${l}.json`), 'utf8'));
const HEADING: Record<string, string> = {
  en: 'Leave Application History', ms: 'Sejarah Permohonan Cuti', ta: 'விடுப்பு விண்ணப்ப வரலாறு',
  th: 'ประวัติคำขอลา', vi: 'Lịch sử đơn xin nghỉ phép', zh: '休假申请记录',
};
const PHONE: Record<string, string> = {
  en: 'Leave Request Status', ms: 'Status Permohonan Cuti', ta: 'விடுப்பு கோரிக்கை நிலை',
  th: 'สถานะคำขอลา', vi: 'Trạng thái đơn xin nghỉ phép', zh: '休假申请状态',
};

describe('c507f512 · the application list on Leave Request', () => {
  it('has its own heading in six locales; the menu row and its name are gone; the phone preview keeps its name', () => {
    for (const l of LOCALES) {
      const m = cat(l);
      expect(m.leave.historyHeading, l).toBe(HEADING[l]);
      expect(m.nav.leaveHistory, `${l} menu label`).toBeUndefined();
      expect(m.nav.leaveCreditDetails, `${l} menu label`).toBeUndefined();
      expect(m.mobilePreview.leave.history, `${l} phone`).toBe(PHONE[l]);
    }
  });

  it('the menu has one row for leave requests and one for their approval status, and the import screen keeps its name', () => {
    const self = leavePack.navNodes!.find((n) => n.group === 'main')!;
    expect(self.children.map((c) => c.href)).toEqual(['/leave', '/leave/approval-status', '/leave/credit', '/leave/details', '/leave/calendar']);
    const en = cat('en');
    expect(en.nav.leaveOverview).toBe('Leave Request');
    // c7655244 (D3) — the name My Attendance gives its own approval status row, in every locale.
    for (const l of LOCALES) expect(cat(l).nav.leaveApprovalStatus, l).toBe(cat(l).nav.myAttendanceRequestStatus);
    expect(en.nav.leaveCreditHistory).toBe('Replacement Credit Request');
    // 91a2a986 — the admin import screen is "Import Leave History"; it stays distinct from the employee's list.
    expect(en.nav.leaveHistoryImport).toBe('Import Leave History');
    expect(en.admin.leaveDataImport.history).toBe('Import Leave History');
  });
});
