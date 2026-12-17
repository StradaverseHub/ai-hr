import {beforeEach,describe,expect,it,vi} from 'vitest';
/**
 * Board c1deede9 — the System Labels Excel export route reads the grid's view from its address, checks it against
 * the allow-list before any read, and passes it on. An address without a view is handled exactly as before.
 */
const mocks=vi.hoisted(()=>({scope:vi.fn(),companies:vi.fn(),download:vi.fn()}));
vi.mock('../lib/scope',()=>({scopedAdmin:mocks.scope}));
vi.mock('../core/system-labels',()=>({labelMaintenanceCompanies:mocks.companies}));
vi.mock('../core/system-label-import',()=>({downloadSystemLabelsWithData:mocks.download}));
vi.mock('../lib/public-error',()=>({publicErrorMessage:(e:unknown)=>(e as Error).message}));
import {GET} from '../app/admin/settings/system-labels/current-data/route';

const get=(query:string)=>GET(new Request(`http://hr.test/admin/settings/system-labels/current-data?${query}`));
beforeEach(()=>{
  vi.clearAllMocks();
  mocks.scope.mockResolvedValue({s:{tenantId:'tenant'}});
  mocks.companies.mockResolvedValue([{id:'c1',name:'Acme',archivedAt:null},{id:'c2',name:'Old Co',archivedAt:new Date()}]);
  mocks.download.mockResolvedValue(Buffer.from('xlsx bytes'));
});

describe('System Labels current-data export route',()=>{
  it('passes today\'s selection unchanged when the address carries no view',async()=>{
    const response=await get('kind=religion&inactive=1');
    expect(response.status).toBe(200);
    expect(mocks.download).toHaveBeenCalledWith({tenantId:'tenant'},{companyIds:['c1'],kinds:['religion'],includeInactive:true});
    expect(Object.keys(mocks.download.mock.calls[0][1])).toEqual(['companyIds','kinds','includeInactive']);
    expect(response.headers.get('Content-Disposition')).toBe('attachment; filename="system-labels-religion.xlsx"');
  });
  it('passes the checked view the Export button sent',async()=>{
    await get('kind=department&inactive=1&search=ops+%26+co&status=active&scope=company&sort=label&dir=desc&locale=ms');
    expect(mocks.download).toHaveBeenCalledWith({tenantId:'tenant'},{companyIds:['c1'],kinds:['department'],includeInactive:true,
      view:{search:'ops & co',status:'active',scope:'company',sort:'label',dir:'desc',locale:'ms'}});
    await get('kind=religion&inactive=1&status=inactive&sort=sortOrder&dir=asc');
    expect(mocks.download).toHaveBeenLastCalledWith({tenantId:'tenant'},{companyIds:['c1'],kinds:['religion'],includeInactive:true,
      view:{search:'',status:'inactive',scope:'all',sort:'sortOrder',dir:'asc',locale:'en'}});
  });
  it.each([
    ['kind=department&kind=position&inactive=1&status=active','exactly one list'],
    ['kind=grade_groups&inactive=1&search=x','cannot be exported with filters'],
    ['kind=religion&inactive=1&status=archived','status filter'],
    ['kind=religion&inactive=1&scope=global','Global or Company'],
    ['kind=department&inactive=1&sort=lastUpdatedBy','sort column'],
    ['kind=department&inactive=1&sort=label&dir=sideways','sort direction'],
    ['kind=department&inactive=1&dir=desc','needs a sort column'],
    ['kind=department&inactive=1&sort=label&locale=de','language'],
    ['kind=department&inactive=1&status=active&status=archived','given once'],
    [`kind=department&inactive=1&search=${'x'.repeat(201)}`,'200 characters'],
  ])('refuses %s before reading anything',async(query,reason)=>{
    const response=await get(query);
    expect(response.status).toBe(400);
    expect(((await response.json()) as {error:string}).error).toContain(reason);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(mocks.companies).not.toHaveBeenCalled();
    expect(mocks.download).not.toHaveBeenCalled();
  });
  it('still refuses an unauthorized reader before looking at the view',async()=>{
    mocks.scope.mockRejectedValueOnce(new Error('Access refused'));
    await expect(get('kind=department&inactive=1&status=active')).rejects.toThrow('Access refused');
    expect(mocks.download).not.toHaveBeenCalled();
  });
});
