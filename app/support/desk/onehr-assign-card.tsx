import { getTranslations } from 'next-intl/server';
import { Card, inputCls } from '@/components/ui';
import type { OnehrTicketAssignee, SupportTicketDetail } from '@/packs/support-tickets/service';
import { onehrAssignTicketAction } from './actions';
import { OnehrAssignForm } from './onehr-assign-form';

/** The super administrator gives an open OneHR ticket to a BG or BU admin of the writer's business group, or takes it back
 *  (20008). */
export async function OnehrTicketAssignCard({ ticket, choices }: { ticket: SupportTicketDetail; choices: OnehrTicketAssignee[] }) {
  const t = await getTranslations('supportTickets.onehrAssign');
  const ticketNo = ticket.ticketNo ?? '';
  const current = choices.find((c) => c.current)?.userId ?? 'none';
  return (
    <Card className="p-5">
      <OnehrAssignForm action={onehrAssignTicketAction} ticketId={ticket.id} updatedAt={ticket.updatedAt} current={current} className={inputCls}
        options={[{ value: 'none', label: t('none'), uncounted: true },
          ...choices.map((c) => ({ value: c.userId, label: `${c.name} · ${c.admin === 'bg' ? t('bgAdmin') : t('buAdmin', { units: c.units ?? '' })}${c.refused ? ` (${t(c.refused)})` : ''}`, disabled: c.refused !== null }))]}
        words={{ title: t('title'), label: t('label'), button: t('button'), confirmTitle: t('confirmTitle', { ticketNo }),
          give: String(t.raw('give')).replace('{ticketNo}', ticketNo), take: t('take', { ticketNo }) }} />
    </Card>
  );
}
