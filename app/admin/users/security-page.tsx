import {getTranslations} from 'next-intl/server';
import {PageHeader} from '@/components/ui';
/**
 * Board 7288d2cc — Security Center pages switch from the Security Center menu, as Payroll's do: a top-level page has no
 * Back link. A deeper page goes back to where it was opened: 'users' for one person's account or activation, or an
 * explicit list (merging duplicate accounts returns to its duplicate list).
 */
export async function SecurityPageHeader({title,actions,back}:{title:string;actions?:React.ReactNode;back?:'users'|{href:string;label:string}}){
 const link=back==='users'?{href:'/admin/users',label:(await getTranslations('securityCenter'))('users.title')}:back;
 return <PageHeader title={title} actions={actions} back={link}/>;
}
