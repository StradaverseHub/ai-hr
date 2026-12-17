import { beforeEach, describe, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({
  scopedAdmin: vi.fn(), permission: true, country: 'MY',
  options: vi.fn(), preview: vi.fn(), download: vi.fn(),
}));
vi.mock('@/core/entitlements', () => ({ assertModuleEnabled: vi.fn() }));
vi.mock('@/lib/scope', () => ({ scopedAdmin: m.scopedAdmin }));
vi.mock('@/db/client', () => ({ withTenant: async (_s: unknown, fn: (tx: unknown) => unknown) => fn({
  execute: async () => [{ ok: m.permission }],
  select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ country: m.country }] }) }) }),
}) }));
// AI v2 P2-2b: a generated bank file is recorded in the payroll access log before it is handed over.
const access = vi.hoisted(() => ({ recordPayrollExport: vi.fn(async () => ({ recorded: true, eventId: 'fictional-event' })) }));
vi.mock('@/core/payroll-audit/access-log', () => access);
vi.mock('@/localization/registry', () => ({ packFor: (country: string) => country === 'MY' ? { bankPaymentFiles: { submissionOptions: m.options, preview: m.preview, download: m.download } } : undefined }));
vi.mock('../app/payroll/payment-submission/registry', () => ({ submissionFormat: (id: string) => ({
  'my.ocbc.salary': { available: true, transport: 'bank-post', periodKind: 'month-cycle', testIndicator: false },
  'my.ocbc.kwsp': { available: true, transport: 'bank-post', periodKind: 'month', testIndicator: true },
  'my.ocbc.socso': { available: true, transport: 'bank-post', periodKind: 'month', testIndicator: true },
  'my.ocbc.lhdn': { available: true, transport: 'bank-post', periodKind: 'month', testIndicator: false },
  'my.ocbc.zakat': { available: true, transport: 'bank-post', periodKind: 'month', testIndicator: false },
  // 6b7f4edf — two Alliance Excel formats, as the real registry lists them.
  'my.alliance.kwsp_excel': { available: true, transport: 'bank-post', periodKind: 'month', testIndicator: false },
  'my.alliance.salary_bp_excel': { available: true, transport: 'bank-post', periodKind: 'month-cycle', testIndicator: false },
} as Record<string, unknown>)[id] }));
import { GET, POST } from '../app/payroll/payment-submission/bank-file/route';
import { GET as governmentDownload } from '../app/payroll/payment-submission/download/route';
import { BankPaymentFileError } from '../localization/country-pack';
const companyId = '11111111-2222-3333-4444-555555555555';
const bankProfileId = '22222222-2222-3333-4444-555555555555';
const request = { companyId, bankProfileId, formatId: 'my.ocbc.salary', periodKey: '2026-10', paymentDate: '2026-10-30', runSeq: 1, testFile: false, reference: 'OCT PAY' };
const generated = { ...request, expectedDigest: 'a'.repeat(64), requestKey: '33333333-2222-3333-4444-555555555555' };
const url = 'https://app.example/payroll/payment-submission/bank-file';
const get = (p: object) => GET(new Request(url + '?' + new URLSearchParams(Object.entries(p).map(([k, v]) => [k, String(v)]))));
const post = (p: object, origin = 'https://app.example') => POST(new Request(url, { method: 'POST', headers: { origin, 'Content-Type': 'application/json' }, body: JSON.stringify(p) }));
beforeEach(() => {
  vi.clearAllMocks(); m.permission = true; m.country = 'MY';
  m.scopedAdmin.mockResolvedValue({ s: { tenantId: companyId, userId: companyId }, scopeIds: [companyId] });
  m.options.mockResolvedValue({
    accounts: [
      { id: bankProfileId, bankName: 'OCBC Bank', label: 'Operations', accountNumber: '123456789012', formatId: 'my.ocbc.salary' },
      { id: 'other', bankName: 'Other Bank', label: '', accountNumber: 'full-secret', formatId: 'unregistered' },
    ],
    configuredAccountId: bankProfileId, usesStatutoryAccount: false, accountIssue: null,
    periods: [{ periodKey: '2026-10', runs: [{ runSeq: 1, runType: 'regular', cycleName: null }] }],
  });
  m.preview.mockResolvedValue({ digest: 'a'.repeat(64), companyName: 'Acme', recordCount: 2, totalCents: 300000, periodKey: request.periodKey, paymentDate: request.paymentDate });
  m.download.mockResolvedValue({ filename: 'OCBC.txt', content: 'BANK\r\n' });
});
describe('OCBC bank file route', () => {
  it('returns the authorised account number and only closed native payroll runs', async () => {
    const response = await get({ operation: 'options', companyId, category: 'salary' });
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await response.json()).toEqual({
      accounts: [{ id: bankProfileId, bankName: 'OCBC Bank', label: 'Operations', accountNumber: '123456789012', formatId: 'my.ocbc.salary' }],
      configuredAccountId: bankProfileId, usesStatutoryAccount: false, accountIssue: null,
      periods: [{ periodKey: '2026-10', runs: [{ runSeq: 1, runType: 'regular', cycleName: null }] }],
    });
    expect(m.options).toHaveBeenCalledWith(expect.anything(), { companyId, category: 'salary' });
    expect(m.preview).not.toHaveBeenCalled(); expect(m.download).not.toHaveBeenCalled();
  });
  it.each(['scope', 'database', 'country'])('denies %s before reading sensitive options', async (gate) => {
    if (gate === 'scope') m.scopedAdmin.mockResolvedValue({ s: {}, scopeIds: [] });
    if (gate === 'database') m.permission = false;
    if (gate === 'country') m.country = 'XX';
    expect((await get({ operation: 'options', companyId, category: 'salary' })).status).toBe(404);
    expect(m.options).not.toHaveBeenCalled();
  });
  it('rejects unrecognised categories before reading any options', async () => {
    expect((await get({ operation: 'options', companyId, category: 'wire-transfer' })).status).toBe(400);
    expect(m.options).not.toHaveBeenCalled();
  });
  it('cannot generate a bank file through the government GET download', async () => {
    expect((await governmentDownload(new Request(url + '?format=my.ocbc.salary&companyId=' + companyId))).status).toBe(404);
    expect(m.preview).not.toHaveBeenCalled(); expect(m.download).not.toHaveBeenCalled();
  });
  it('previews exactly one salary run without generating', async () => {
    expect((await get({ operation: 'preview', ...request })).status).toBe(200);
    expect(m.preview).toHaveBeenCalledWith(expect.anything(), { ...request, closedPayrollOnly: true }); expect(m.download).not.toHaveBeenCalled();
  });
  it.each([
    { ...request, runSeq: undefined }, { ...request, runSeq: '1,2' }, { ...request, runSeqs: '1,2' },
    { ...request, paymentDate: '2026-02-30' }, { ...request, paymentDate: '0000-01-01' },
    { ...request, testFile: '0' }, { ...request, testFile: true },
    { ...request, reference: 'a'.repeat(17) }, { ...request, reference: '非ASCII' },
    { ...request, formatId: 'my.ocbc.kwsp' }, { ...request, runSeq: '01' },
  ])('rejects invalid selections %#', async (p) => {
    expect((await get({ operation: 'preview', ...p })).status).toBeGreaterThanOrEqual(400);
    expect(m.preview).not.toHaveBeenCalled();
  });
  it('refuses salary with an omitted run rather than paying the whole month', async () => {
    const { runSeq: _run, ...p } = request;
    expect((await get({ operation: 'preview', ...p })).status).toBe(422);
    expect(m.preview).not.toHaveBeenCalled();
  });
  it('accepts whole-month statutory test files without a run', async () => {
    const { runSeq: _run, ...p } = request;
    expect((await get({ operation: 'preview', ...p, formatId: 'my.ocbc.socso', testFile: true })).status).toBe(200);
    expect(m.preview.mock.calls[0][1]).not.toHaveProperty('runSeq');
  });
  it.each(['my.ocbc.lhdn', 'my.ocbc.zakat'])('accepts owner-approved basic %s layout and rejects duplicate fields', async (formatId) => {
    const {runSeq: _run, ...wholeMonth} = request;
    expect((await get({ operation: 'preview', ...wholeMonth, formatId, testFile: false })).status).toBe(200);
    expect((await GET(new Request(url + '?operation=options&companyId=a&companyId=b'))).status).toBe(400);
  });
  it('requires same-origin POST, bounded strict body and preview digest', async () => {
    expect((await post(generated, 'https://evil.example')).status).toBe(403);
    expect((await post({ ...generated, expectedDigest: 'bad' })).status).toBe(400);
    expect((await post({ ...generated, hashTotal: '1234' })).status).toBe(400);
    expect((await post({ ...generated, reference: 'a'.repeat(5000) })).status).toBe(400);
    expect(m.download).not.toHaveBeenCalled();
  });
  it('returns immutable generation bytes and forwards the exact idempotency key on retry', async () => {
    for (let i = 0; i < 2; i++) { const response = await post(generated); expect(response.status).toBe(200); expect(await response.text()).toBe('BANK\r\n'); }
    expect(m.download).toHaveBeenNthCalledWith(1, expect.anything(), { ...generated, closedPayrollOnly: true });
    expect(m.download).toHaveBeenNthCalledWith(2, expect.anything(), { ...generated, closedPayrollOnly: true });
    // AI v2 P2-2b: each hand-over is recorded with the company, month, format and the bytes themselves.
    expect(access.recordPayrollExport).toHaveBeenCalledTimes(2);
    expect(access.recordPayrollExport).toHaveBeenCalledWith(expect.anything(), { surface: 'bank_file', companyId, payPeriod: '2026-10', format: 'txt', detail: 'my.ocbc.salary' }, 'BANK\r\n');
  });
  it('serves an Excel bank file as its stored bytes and media type, recorded as that kind of file (6b7f4edf)', async () => {
    const bytes = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0x00, 0xff, 0x0d, 0x0a]);
    m.download.mockResolvedValueOnce({ filename: 'KWSP_20261031001.xls', content: bytes, contentType: 'application/vnd.ms-excel' });
    const {runSeq: _run, ...wholeMonth} = generated;
    const response = await post({ ...wholeMonth, formatId: 'my.alliance.kwsp_excel' });
    expect(response.status).toBe(200);
    expect([response.headers.get('Content-Type'), response.headers.get('Content-Disposition'), response.headers.get('X-Content-Type-Options')])
      .toEqual(['application/vnd.ms-excel', 'attachment; filename="KWSP_20261031001.xls"', 'nosniff']);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
    expect(access.recordPayrollExport).toHaveBeenCalledWith(expect.anything(), { surface: 'bank_file', companyId, payPeriod: '2026-10', format: 'xls', detail: 'my.alliance.kwsp_excel' }, bytes);
    m.download.mockResolvedValueOnce({ filename: 'BP_20261031001.xlsx', content: bytes, contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    expect((await post({ ...generated, formatId: 'my.alliance.salary_bp_excel' })).headers.get('Content-Type')).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(access.recordPayrollExport).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ format: 'xlsx' }), bytes);
    // Bytes of any other type never leave.
    m.download.mockResolvedValueOnce({ filename: 'BP_20261031001.html', content: bytes, contentType: 'text/html' });
    const refused = await post(generated);
    expect(refused.status).toBe(500);
    expect(access.recordPayrollExport).toHaveBeenCalledTimes(2);
  });
  it('reports stale preview conflicts and hides unknown internal errors', async () => {
    m.download.mockRejectedValueOnce(new BankPaymentFileError('Payroll changed. Preview again.', 409));
    expect((await post(generated)).status).toBe(409);
    m.download.mockRejectedValueOnce(new Error('SQL secret account number'));
    const response = await post(generated); expect(response.status).toBe(500); expect(await response.text()).not.toContain('SQL secret');
  });
});
