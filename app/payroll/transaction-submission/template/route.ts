// Board 6e7d2d2f — Payroll › Transaction Submission's Excel template: Individual Transaction's monthly import layout
// without its Pay Cycle, which HR chooses (lib/payroll-txn-submission-model.ts SUBMISSION_TEMPLATE_HEADERS), with a second sheet listing the Pay Items the caller
// may key under one configuration for one of its companies. No personal data. Only a Master Employee of that configuration for
// that company gets it (the Pay Item list is empty otherwise); every row is validated again by the server when the file is imported.
import { requireModule } from '@/lib/authz';
import { buildXlsx } from '@/lib/spreadsheet';
import { submitterPayItems } from '@/packs/payroll/service';
import { SUBMISSION_TEMPLATE_HEADERS, SUBMISSION_TEMPLATE_SHEET } from '@/lib/payroll-txn-submission-model';

export const runtime = 'nodejs';
const HARDENING = { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' } as const;

export async function GET(req: Request) {
  const s = await requireModule('payroll');
  const asked = new URL(req.url).searchParams;
  const items = await submitterPayItems(s, { configId: asked.get('config') ?? '', companyId: asked.get('company') ?? '' });
  if (!items.length) return new Response('Not found', { status: 404, headers: HARDENING });
  const entry = (i: (typeof items)[number]) => (i.entry.mode === 'amount' ? 'Amount' : i.entry.mode === 'quantity' ? i.entry.unit === 'hours' ? 'Hours' : 'Days' : 'Priced by the Pay Item');
  const bytes = await buildXlsx([...SUBMISSION_TEMPLATE_HEADERS], [], {
    sheetName: SUBMISSION_TEMPLATE_SHEET, textColumns: [0, 2, 3],
    extraSheets: [{ name: 'Pay Items', rows: [['Pay Item', 'Name', 'Key'], ...items.map((i) => [i.code, i.name, entry(i)])] }],
  });
  return new Response(new Uint8Array(bytes), { headers: { ...HARDENING, 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Content-Disposition': 'attachment; filename="transaction-submission-template.xlsx"' } });
}
