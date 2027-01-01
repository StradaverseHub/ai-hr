import { z } from 'zod';
import { getSession } from '@/lib/session';
import { exportGradehGapList, isGradehGapKind } from '@/packs/performance/onehr/gradeh-gap-export-service';
import { ImportRefusal } from '@/packs/performance/onehr/imports-model';
import { importSpec } from '@/packs/performance/onehr/imports-registry';
import { importXlsx } from '@/packs/performance/onehr/imports-file';
import { importSheet, requireImportSuper } from '@/packs/performance/onehr/imports-service';

const WHAT = z.enum(['template', 'issues', 'changes', 'final', 'missing']);

export async function GET(request: Request, { params }: { params: Promise<{ kind: string }> }) {
  const session = await getSession(), { kind } = await params, url = new URL(request.url);
  const spec = importSpec(kind), what = WHAT.safeParse(url.searchParams.get('what'));
  if (!spec || !what.success) return new Response('Not found', { status: 404 });
  try {
    if (what.data === 'missing') {
      if (!isGradehGapKind(spec.kind)) return new Response('Not found', { status: 404 });
      const file = await exportGradehGapList(session, spec.kind);
      return new Response(new Uint8Array(file.bytes), {
        headers: {
          'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'content-disposition': `attachment; filename="${file.filename}"`,
          'cache-control': 'no-store',
        },
      });
    }
    let sheet;
    if (what.data === 'template') {
      await requireImportSuper(session);
      sheet = { name: `${spec.kind}-template`, header: spec.columns.map((c) => c.label), rows: [] };
    } else sheet = await importSheet(session, spec.kind, url.searchParams.get('run') ?? '', what.data);
    return new Response(new Uint8Array(importXlsx(sheet)), {
      headers: {
        'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'content-disposition': `attachment; filename="${spec.kind}-${what.data}.xlsx"`,
        'cache-control': 'no-store',
      },
    });
  } catch (error) {
    if (error instanceof ImportRefusal) return new Response(error.message, { status: 403 });
    throw error;
  }
}
