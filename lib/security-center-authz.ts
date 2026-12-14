import {internalSelected} from './internal-auth/config';
import {redirect} from 'next/navigation';
import {getSession} from '@/lib/session';
import type {SessionContext} from '@/db/client';
import {isAdmin,isGroupAdmin,requireAdmin} from '@/lib/authz';
import {canConfigureAccess} from '@/core/access-configuration-editor';
import {firstSecurityPage,type SecurityAvailability} from '@/lib/security-center-navigation';
async function securityAccess(session:SessionContext):Promise<SecurityAvailability>{
 return {admin:isAdmin(session),configure:await canConfigureAccess(session),provision:isGroupAdmin(session),passwordPolicy:isGroupAdmin(session)&&internalSelected(),errors:isGroupAdmin(session)};
}
export async function requireSecurityCenter(){
 const session=await getSession();
 const access=await securityAccess(session);
 if(!access.admin&&!access.configure)redirect('/');
 return {session,access};
}
/** Board 7288d2cc — a non-group administrator is sent to the first Security Center page they may open (it is never
 * Create a Login Manually or Invite a User: both need group administration), not to the removed overview. */
export async function requireGroupAdministration(){
 const session=await requireAdmin();
 if(!isGroupAdmin(session))redirect(firstSecurityPage(await securityAccess(session)));
 return session;
}
