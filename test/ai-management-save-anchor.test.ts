/** Walkthrough 28 October 2026: every save on /control-tower/agents returned the admin to the top of a very
 * long page. A successful save returns to the saved row, on its own part of AI settings, with the heading it waits
 * behind opened and a closed toast code; a refusal stays at the top of that part beside the error banner. Owners are
 * spies; no database is touched.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
const owners=vi.hoisted(()=>({feature:vi.fn(),allowance:vi.fn(),permission:vi.fn(),clear:vi.fn(),spend:vi.fn()}));
const errors=vi.hoisted(()=>({AiControlError:class extends Error{}}));
vi.mock('next/cache',()=>({revalidatePath:vi.fn()}));
vi.mock('next/navigation',()=>({redirect:vi.fn((location:string)=>{throw Object.assign(Error('fixture redirect'),{location});})}));
vi.mock('next-intl/server',()=>({getTranslations:async(namespace:string)=>((key:string)=>namespace+'.'+key)}));
vi.mock('../lib/session',()=>({getBrowserCommandSession:async()=>({tenantId:'fixture-tenant',userId:'fixture-user'})}));
vi.mock('../core/ai-spend-management',()=>({setAiSpendBudget:owners.spend}));
vi.mock('../core/ai-management',()=>({AiControlError:errors.AiControlError,setAiFeature:owners.feature,setAiAllowance:owners.allowance,setAssistantPermission:owners.permission,clearUserAllowance:owners.clear,parseAiAllowance:(value:string)=>value===''?null:Number(value)}));
import { clearUserAllowanceAction, setAiAllowanceAction, setAiFeatureAction, setAiSpendBudgetAction, setAssistantPermissionAction } from '../app/control-tower/agents/actions';

const COMPANY='11111111-1111-4111-8111-111111111111',USER='22222222-2222-4222-8222-222222222222';
function form(values:Record<string,string>){const f=new FormData();for(const [k,v] of Object.entries({q:'fictional search',enabled:'true',dailyRequests:'10',monthlyTokens:'',maxConcurrent:'',...values}))f.set(k,v);return f;}
async function target(invoke:()=>Promise<unknown>):Promise<URL>{try{await invoke();throw Error('Expected redirect');}catch(error){const location=(error as {location?:unknown}).location;if(typeof location!=='string')throw error;return new URL(location,'https://fixture.test');}}
beforeEach(()=>{for(const spy of Object.values(owners))spy.mockReset();});

describe('AI management saves return to the saved form',()=>{
  it('anchors each successful save on its own row or section and keeps the toast',async()=>{
    const cases:[()=>Promise<unknown>,string,string,string,string|null][]=[
      [()=>setAiAllowanceAction(form({kind:'company',subjectId:COMPANY})),`#ai-company-${COMPANY}`,'people','saved','company-limits'],
      [()=>setAiAllowanceAction(form({kind:'user',subjectId:USER})),`#ai-user-${USER}`,'people','saved',null],
      [()=>setAiAllowanceAction(form({kind:'user_default'})),'#ai-user-default','people','saved','person-limits'],
      [()=>setAssistantPermissionAction(form({userId:USER})),`#ai-user-${USER}`,'people','saved',null],
      [()=>clearUserAllowanceAction(form({userId:USER})),`#ai-user-${USER}`,'people','default',null],
      [()=>setAiFeatureAction(form({feature:'hr_assistant'})),'#ai-feature-hr_assistant','on','saved',null],
      [()=>setAiSpendBudgetAction(form({monthlyUsd:'5',rootUsd:''})),'#ai-spend','spending','saved',null],
    ];
    for(const [invoke,hash,part,toast,fold] of cases){
      const url=await target(invoke);
      expect(url.pathname).toBe('/control-tower/agents');expect(url.searchParams.get('show')).toBe(part);expect(url.hash).toBe(hash);
      expect(url.searchParams.get('saved')).toBe(toast);expect(url.searchParams.get('open'),hash).toBe(fold);
    }
    // The company just saved stays listed, even when the save removed its last limit.
    expect((await target(()=>setAiAllowanceAction(form({kind:'company',subjectId:COMPANY})))).searchParams.get('company')).toBe(COMPANY);
    // The user search survives a save on the users tab.
    expect((await target(()=>setAiAllowanceAction(form({kind:'user',subjectId:USER})))).searchParams.get('q')).toBe('fictional search');
  });
  it('never puts an unexpected identifier into the fragment; it falls back to the section',async()=>{
    expect((await target(()=>setAiAllowanceAction(form({kind:'company',subjectId:'"><script>'})))).hash).toBe('#company-limits');
    expect((await target(()=>setAssistantPermissionAction(form({userId:'not-an-id'})))).hash).toBe('#user-limits');
  });
  it('a refusal keeps the search and the form it came from open',async()=>{
    const refuse=()=>owners.allowance.mockRejectedValueOnce(new errors.AiControlError('Owned validation sentence'));
    refuse();const company=await target(()=>setAiAllowanceAction(form({kind:'company',subjectId:COMPANY})));
    expect(Object.fromEntries(company.searchParams)).toEqual({show:'people',q:'fictional search',open:'company-limits',company:COMPANY,refused:'Owned validation sentence'});
    refuse();const everyone=await target(()=>setAiAllowanceAction(form({kind:'user_default'})));
    expect(everyone.searchParams.get('open')).toBe('person-limits');
    refuse();const person=await target(()=>setAiAllowanceAction(form({kind:'user',subjectId:USER})));
    expect([person.searchParams.get('person'),person.searchParams.get('q'),person.hash]).toEqual([USER,'fictional search','']);
    owners.permission.mockRejectedValueOnce(new errors.AiControlError('Owned validation sentence'));
    expect((await target(()=>setAssistantPermissionAction(form({userId:USER})))).searchParams.get('q')).toBe('fictional search');
    // Only a well-formed id is carried back.
    refuse();expect((await target(()=>setAiAllowanceAction(form({kind:'user',subjectId:'"><script>'})))).searchParams.has('person')).toBe(false);
  });
  it('saving one person\'s limits leaves them open',async()=>{
    expect((await target(()=>setAiAllowanceAction(form({kind:'user',subjectId:USER})))).searchParams.get('person')).toBe(USER);
    expect((await target(()=>clearUserAllowanceAction(form({userId:USER})))).searchParams.get('person')).toBe(USER);
  });
  it('keeps refusals at the top, beside the error banner',async()=>{
    owners.allowance.mockRejectedValueOnce(new errors.AiControlError('Owned validation sentence'));
    const url=await target(()=>setAiAllowanceAction(form({kind:'company',subjectId:COMPANY})));
    expect(url.searchParams.get('refused')).toBe('Owned validation sentence');expect(url.hash).toBe('');expect([url.pathname,url.searchParams.get('show')]).toEqual(['/control-tower/agents','people']);
    owners.spend.mockRejectedValueOnce(new errors.AiControlError('Owned spend sentence'));
    const spend=await target(()=>setAiSpendBudgetAction(form({monthlyUsd:'x',rootUsd:''})));
    expect(spend.searchParams.get('refused')).toBe('Owned spend sentence');expect(spend.hash).toBe('');expect([spend.pathname,spend.searchParams.get('show')]).toEqual(['/control-tower/agents','spending']);
  });
});
