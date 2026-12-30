'use server';
/**
 * "Report a problem" from Help: production's checks, then a ticket in the support desk with the person's own account as
 * the reporter. packs/support-tickets/service checks the module, the company and the file; no email is sent from here.
 */
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getBrowserCommandSession } from '@/lib/session';
import { ModuleNotEnabledError } from '@/core/entitlements';
import { parseKeysetPageQuery } from '@/lib/pagination';
import {
  SupportTicketError, listMySupportTickets, stageSupportTicketUpload, submitSupportTicket,
} from '@/packs/support-tickets/service';
import { aboutFor, browserName, cleanDetail, detailRefusal, rateRefusal, shotRefusal, type HelpRefusal } from '@/packs/performance/onehr/help-report-model';

const text = (data: FormData, name: string) => {
  const v = data.get(name);
  return typeof v === 'string' ? v : '';
};

export async function reportProblemAction(data: FormData): Promise<{ error: string }> {
  const words = await getTranslations('onehr.help');
  const refuse = (r: HelpRefusal) => ({ error: words(`refusal.${r.key}`, r.values) });
  const about = aboutFor(text(data, 'about'));
  if (!about) return { error: words('refusal.about') };
  const detail = cleanDetail(text(data, 'detail'));
  const badDetail = detailRefusal(detail);
  if (badDetail) return refuse(badDetail);
  const file = data.get('shot');
  const shot = file instanceof File && file.size > 0 ? file : null;
  const badShot = shot ? shotRefusal(shot.name, shot.size) : null;
  if (badShot) return refuse(badShot);

  let ticket: { id: string; ticketNo: string };
  try {
    const ctx = await getBrowserCommandSession();
    const hourAgo = Date.now() - 60 * 60 * 1000;
    const mine = await listMySupportTickets(ctx, {
      filters: { moduleCode: 'performance', sort: 'submitted' },
      page: parseKeysetPageQuery({ size: '25' }),
    });
    const tooMany = rateRefusal(mine.rows.filter((r) => r.submittedAt && Date.parse(r.submittedAt) >= hourAgo).length);
    if (tooMany) return refuse(tooMany);

    const uploadIds: string[] = [];
    if (shot) {
      const staged = await stageSupportTicketUpload(ctx, { name: shot.name, bytes: new Uint8Array(await shot.arrayBuffer()) });
      uploadIds.push(staged.id);
    }
    const browser = text(data, 'addBrowser') === '1' ? browserName((await headers()).get('user-agent') ?? '') : null;
    ticket = await submitSupportTicket(ctx, {
      onehr: true,
      companyId: text(data, 'companyId'),
      category: about.category,
      priority: 'normal',
      moduleCode: 'performance',
      subject: about.label,
      description: browser ? `${detail}\n\nBrowser: ${browser}` : detail,
      uploadIds,
    });
  } catch (error) {
    const t = await getTranslations('supportTickets.errors');
    if (error instanceof SupportTicketError) return { error: t(error.code) };
    if (error instanceof ModuleNotEnabledError) return { error: t('module') };
    throw error;
  }
  const toast = words('thanks', { reference: ticket.ticketNo });
  redirect(`/support/tickets/${ticket.id}?toast=${encodeURIComponent(toast)}`);
}
