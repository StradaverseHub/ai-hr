import { getSession } from '@/lib/session';
import { inlineDisposition } from '@/lib/attachment-response';
import { getPerformanceAttachment } from '@/core/performance';

const office = 'application/vnd.openxmlformats-officedocument.';
const TYPES: Record<string, string> = {
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  doc: 'application/msword', docx: `${office}wordprocessingml.document`,
  xls: 'application/vnd.ms-excel', xlsx: `${office}spreadsheetml.sheet`,
  ppt: 'application/vnd.ms-powerpoint', pptx: `${office}presentationml.presentation`,
  csv: 'text/csv; charset=utf-8', txt: 'text/plain; charset=utf-8',
};

/** Stream a performance attachment. getPerformanceAttachment runs under RLS (subject + manager + admin). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const s = await getSession();
  const att = await getPerformanceAttachment(s, id);
  if (!att) return new Response('Not found', { status: 404 });

  const safe = (name: string) => name.replace(/[^a-zA-Z0-9._ -]/g, '_').slice(0, 120) || 'attachment';
  // The type comes from the file's name, never from what the uploader's browser declared.
  const type = TYPES[att.fileName.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';
  const disposition = inlineDisposition(req, type);
  const bytes = new Uint8Array(att.content);
  return new Response(bytes, {
    headers: {
      'Content-Type': type,
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': `${disposition}; filename="${safe(att.fileName)}"`,
      'Content-Length': String(bytes.byteLength),
    },
  });
}
