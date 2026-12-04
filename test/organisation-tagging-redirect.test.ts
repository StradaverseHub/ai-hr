/**
 * Board bdaae643 — the removed "Group structure and organisation tags" page sends old links and bookmarks (including an
 * old review link's runId) to the Organization page with Unmapped only switched on. Nothing of the old run is read.
 */
import {expect,it,vi} from 'vitest';

const navigation=vi.hoisted(()=>({permanentRedirect:vi.fn((url:string)=>{throw Object.assign(new Error('NEXT_REDIRECT'),{url});})}));
vi.mock('next/navigation',()=>({permanentRedirect:navigation.permanentRedirect}));

it('permanently redirects to the Organization page with Unmapped only on',async()=>{
 const {default:OrganisationTaggingRemovedPage}=await import('../app/admin/organization/organisation-tagging/page');
 expect(()=>OrganisationTaggingRemovedPage()).toThrow('NEXT_REDIRECT');
 expect(navigation.permanentRedirect).toHaveBeenCalledTimes(1);
 expect(navigation.permanentRedirect).toHaveBeenCalledWith('/admin/organization?unmapped=1');
});
