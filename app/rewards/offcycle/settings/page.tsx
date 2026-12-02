import {redirect} from 'next/navigation';

/** Board c0085e6b: off-cycle set-up is in Configuration › Eligibility & dates (its Off-cycle section); old links open it. */
export default function OffcycleSettingsPage(){
 redirect('/admin/rewards/eligibility#offcycle');
}
