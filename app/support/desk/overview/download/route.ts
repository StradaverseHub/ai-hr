import { requireModule } from '@/lib/authz';
import { scopedSession } from '@/lib/scope';
import { exportOnehrTickets, onehrTicketRoleDesk } from '@/packs/support-tickets/service';

export async function GET(request: Request) {
  await requireModule('support_tickets');
  const { s } = await scopedSession();
  if (!await onehrTicketRoleDesk(s)) return new Response('Not found', { status: 404 });
  const file = await exportOnehrTickets(s, new URL(request.url).searchParams.get('bg') ?? '');
  return new Response(new Uint8Array(file.bytes), {
    headers: {
      'content-type': file.contentType,
      'content-disposition': 'attachment; filename="onehr-tickets.xlsx"',
      'cache-control': 'no-store',
    },
  });
}
