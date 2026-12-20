import {redirect} from 'next/navigation';

/** Board df0567ea: "Manage setup permissions" is removed. Group Rewards, HR Admin and CTRO are granted, edited and revoked
 * in Reward Desk › Access › Users (one grant store, reward_group_role_grant). Old links and bookmarks open that tab. */
export default function SetupAccessRedirect(){
 redirect('/admin/rewards/access?tab=users');
}
