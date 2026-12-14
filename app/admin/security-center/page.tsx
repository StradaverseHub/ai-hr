import {redirect} from 'next/navigation';
import {requireSecurityCenter} from '@/lib/security-center-authz';
import {firstSecurityPage} from '@/lib/security-center-navigation';
/**
 * Board 7288d2cc — Security Center has no overview page of its own: like Payroll, People, Attendance and Leave, the
 * menu opens each page directly. The old address (bookmarks, emails, older links) keeps its guard and opens the first
 * Security Center page this viewer may use, in menu order.
 */
export default async function SecurityCenterPage(){
 const {access}=await requireSecurityCenter();
 redirect(firstSecurityPage(access));
}
