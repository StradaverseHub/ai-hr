/** Board 6ea6a6fc: the cancelled-review notice ("[Company] [year] review cancelled by Group Rewards") translates only for
 * the exact recipe kind/key pair; the company and year stay the stored values, the role is its own label. */
import {afterEach,it,expect,vi} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {NextIntlClientProvider,createTranslator} from 'next-intl';
import {NotificationCenter} from '../components/notification-center';
import en from '../messages/en.json';import ms from '../messages/ms.json';import zh from '../messages/zh.json';import ta from '../messages/ta.json';import th from '../messages/th.json';import viMessages from '../messages/vi.json';
import {typedCatalogues} from './helpers/message-catalogues';
vi.mock('next/navigation',()=>({useRouter:()=>({refresh:vi.fn()})}));
vi.mock('../app/notification-actions',()=>({markAllNotificationsReadAction:vi.fn(),markNotificationReadAction:vi.fn()}));
const catalogues=typedCatalogues({en,ms,zh,ta,th,vi:viMessages});
afterEach(cleanup);
const notice=(body:string,over:Record<string,unknown>={})=>({id:'cancelled-'+body.length,kind:'rewards.review-cancelled',title:'rewardsConfig.actions.cancelNotificationTitle',body,
 linkPath:'/rewards/fictional-review',severity:'info' as const,readAt:null,createdAt:new Date(),...over});

it.each(['en','ms','zh','ta','th','vi'] as const)('renders the cancelled-review notice in %s with the stored company and year',locale=>{
 const messages=catalogues[locale],t=createTranslator({locale,messages,namespace:'notifications'});
 render(<NextIntlClientProvider locale={locale} messages={messages}><NotificationCenter unread={2} items={[
  notice('Fictional Bina Sdn Bhd · 2025 · gr'),notice('Fictional Kota Holdings · 2026 · ctro',{id:'second'}),
 ]}/></NextIntlClientProvider>);
 fireEvent.click(screen.getByRole('button',{name:t('ariaBell',{total:2,unread:2,tasks:0})}));
 const actions=messages.rewardsConfig.actions;
 const expected=(company:string,year:string,by:string)=>actions.cancelNotificationTitle.replace('{company}',company).replace('{year}',year).replace('{by}',by);
 expect(screen.getByText(expected('Fictional Bina Sdn Bhd','2025',actions.cancelledByRole.gr))).toBeTruthy();
 expect(screen.getByText(expected('Fictional Kota Holdings','2026',actions.cancelledByRole.ctro))).toBeTruthy();
 expect(screen.getAllByText(actions.cancelNotificationBody)).toHaveLength(2);
 expect(screen.queryByText('rewardsConfig.actions.cancelNotificationTitle')).toBeNull();
});
it('names Group Rewards in English as the plan asks',()=>{
 render(<NextIntlClientProvider locale="en" messages={en}><NotificationCenter unread={1} items={[notice('Fictional Bina Sdn Bhd · 2025 · gr')]}/></NextIntlClientProvider>);
 fireEvent.click(screen.getByRole('button',{name:'Notifications, 1 waiting: 1 unread and 0 open tasks'}));
 expect(screen.getByText('Fictional Bina Sdn Bhd 2025 review cancelled by Group Rewards')).toBeTruthy();
});
it.each([
 {kind:'unrelated.notice',title:'rewardsConfig.actions.cancelNotificationTitle',body:'Fictional Bina Sdn Bhd · 2025 · gr'},
 {kind:'rewards.review-cancelled',title:'Custom legacy title',body:'Fictional Bina Sdn Bhd · 2025 · gr'},
 {kind:'rewards.review-cancelled',title:'rewardsConfig.actions.cancelNotificationTitle',body:'Fictional Bina Sdn Bhd · 2025 · someone'},
])('preserves stored text outside the exact recipe contract ($kind, $body)',item=>{
 render(<NextIntlClientProvider locale="en" messages={en}><NotificationCenter unread={1} items={[{...item,id:'legacy',linkPath:null,severity:'info',readAt:null,createdAt:new Date()}]}/></NextIntlClientProvider>);
 fireEvent.click(screen.getByRole('button',{name:'Notifications, 1 waiting: 1 unread and 0 open tasks'}));expect(screen.getByText(item.title)).toBeTruthy();expect(screen.getByText(item.body)).toBeTruthy();
});
