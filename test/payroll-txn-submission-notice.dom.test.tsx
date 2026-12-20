/** Board 6e7d2d2f plan point 7: the Transaction Submission outcome notices render in the reader's language through the
 * existing bell; the stored title key never shows, and the body names only the reference, the pay month and (from 19 Dec 2026) the company. */
import {afterEach,it,expect,vi} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {NextIntlClientProvider,createTranslator} from 'next-intl';
import {NotificationCenter} from '../components/notification-center';
import {submissionNoticeText} from '../lib/payroll-txn-submission-model';
import en from '../messages/en.json';import ms from '../messages/ms.json';import zh from '../messages/zh.json';import ta from '../messages/ta.json';import th from '../messages/th.json';import viMessages from '../messages/vi.json';
import {typedCatalogues} from './helpers/message-catalogues';
vi.mock('next/navigation',()=>({useRouter:()=>({refresh:vi.fn()})}));
vi.mock('../app/notification-actions',()=>({markAllNotificationsReadAction:vi.fn(),markNotificationReadAction:vi.fn()}));
const catalogues=typedCatalogues({en,ms,zh,ta,th,vi:viMessages});
afterEach(cleanup);
type Loose=(key:string,values?:Record<string,unknown>)=>string;
const outcomes=[['payroll.txn-submission.returned','returned'],['payroll.txn-submission.rejected','rejected'],['payroll.txn-submission.transferred','transferred'],['payroll.txn-submission.partly-transferred','partlyTransferred']] as const;
it.each((['en','ms','zh','ta','th','vi'] as const).flatMap(locale=>outcomes.map(([kind,key])=>[locale,kind,key] as const)))('renders the %s %s notice without exposing keys',(locale,kind,key)=>{
 const messages=catalogues[locale];
 const t=createTranslator({locale,messages,namespace:'notifications'} as unknown as Parameters<typeof createTranslator>[0]) as unknown as Loose;
 const copy=createTranslator({locale,messages,namespace:'payroll.transactionSubmission.notification'} as unknown as Parameters<typeof createTranslator>[0]) as unknown as Loose;
 const text=submissionNoticeText(kind,{reference:'TS-2026-00042',payPeriod:'2026-11'})!;
 render(<NextIntlClientProvider locale={locale} messages={messages}><NotificationCenter unread={1} items={[{id:'pts-'+key,kind,title:text.title,body:text.body,linkPath:'/payroll/transaction-submission/x',severity:'info',readAt:null,createdAt:new Date()}]}/></NextIntlClientProvider>);
 fireEvent.click(screen.getByRole('button',{name:t('ariaBell',{total:1,unread:1,tasks:0})}));
 expect(screen.getByText(copy(`${key}.title`))).toBeTruthy();
 expect(screen.getByText(copy('body',{reference:'TS-2026-00042',period:'2026-11'}))).toBeTruthy();
 expect(screen.queryByText(text.title)).toBeNull();
});
// Owner, 19 Dec 2026 (F): a notice whose event named the company shows it, under the translated company label.
it.each((['en','ms','zh','ta','th','vi'] as const).map(locale=>[locale] as const))('renders the %s submitted notice with its company',(locale)=>{
 const messages=catalogues[locale];
 const t=createTranslator({locale,messages,namespace:'notifications'} as unknown as Parameters<typeof createTranslator>[0]) as unknown as Loose;
 const copy=createTranslator({locale,messages,namespace:'payroll.transactionSubmission.notification'} as unknown as Parameters<typeof createTranslator>[0]) as unknown as Loose;
 const text=submissionNoticeText('payroll.txn-submission.submitted',{reference:'TS-2026-00043',payPeriod:'2026-11',company:'Fictional Timber Sdn Bhd'})!;
 render(<NextIntlClientProvider locale={locale} messages={messages}><NotificationCenter unread={1} items={[{id:'pts-company',kind:'payroll.txn-submission.submitted',title:text.title,body:text.body,linkPath:'/payroll/transaction-submission/x',severity:'action',readAt:null,createdAt:new Date()}]}/></NextIntlClientProvider>);
 fireEvent.click(screen.getByRole('button',{name:t('ariaBell',{total:1,unread:1,tasks:0})}));
 const shown=copy('bodyWithCompany',{reference:'TS-2026-00043',period:'2026-11',company:'Fictional Timber Sdn Bhd'});
 expect(shown).toContain('Fictional Timber Sdn Bhd');
 expect(shown).toContain('TS-2026-00043');
 expect(screen.getByText(shown)).toBeTruthy();
});
