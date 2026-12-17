import {describe,expect,it} from 'vitest';
import {applyGradeLabelView,applyOrganisationLabelView,applyProfileOptionView,checkLabelView,labelViewFromSearchParams,labelViewSortFields,
  LABEL_VIEW_SEARCH_MAX,LabelViewError,systemLabelExportPath,type LabelView} from '../lib/system-label-view';
import {LABEL_IMPORT_DEFINITIONS} from '../lib/system-label-definition';

/**
 * Board c1deede9 — the System Labels grids and the Excel export share one view function. These cases pin its
 * rules, its export address (unfiltered is exactly today's) and the export route's allow-list.
 */
type Org={id:string;code:string;name:string;title:string;jobFamily:string;label:string;description:string;isGlobal:boolean;archived:boolean};
const org=(id:string,p:Partial<Org>):Org=>({id,code:'',name:'',title:'',jobFamily:'',label:'',description:'',isGlobal:false,archived:false,...p});
const ids=(rows:{id:string}[])=>rows.map(r=>r.id);

/** The grids' rules exactly as they were inline before this change (git 653801f03b), with the text comparison
 *  pinned to English: the oracle the shared function must reproduce. */
function oldOrganisationView(source:Org[],search:string,status:string,scope:string,sortField:keyof Org|null,sortDir:'asc'|'desc'){
  let v=source.filter(r=>{
    if(status==='active'&&r.archived)return false;
    if(status==='archived'&&!r.archived)return false;
    if(scope==='global'&&!r.isGlobal)return false;
    if(scope==='company'&&r.isGlobal)return false;
    if(search){const hay=`${r.code} ${r.name} ${r.title} ${r.jobFamily} ${r.label} ${r.description}`.toLowerCase();if(!hay.includes(search.toLowerCase()))return false;}
    return true;
  });
  if(sortField)v=[...v].sort((a,b)=>{const av=String(a[sortField]??'').toLowerCase(),bv=String(b[sortField]??'').toLowerCase();return sortDir==='asc'?av.localeCompare(bv,'en'):bv.localeCompare(av,'en');});
  return v;
}
type Option={id:string;value:string;label:string;description:string;sortOrder:number;isActive:boolean};
function oldProfileView(source:Option[],search:string,status:string,sortField:'value'|'label'|'description'|'sortOrder'|'isActive'|null,sortDir:'asc'|'desc'){
  let v=source.filter(r=>{
    if(status==='active'&&!r.isActive)return false;
    if(status==='inactive'&&r.isActive)return false;
    if(search){const hay=`${r.value} ${r.label} ${r.description}`.toLowerCase();if(!hay.includes(search.toLowerCase()))return false;}
    return true;
  });
  if(sortField)v=[...v].sort((a,b)=>{
    if(sortField==='sortOrder')return sortDir==='asc'?a.sortOrder-b.sortOrder:b.sortOrder-a.sortOrder;
    if(sortField==='isActive')return sortDir==='asc'?Number(a.isActive)-Number(b.isActive):Number(b.isActive)-Number(a.isActive);
    const av=String(a[sortField]??'').toLowerCase(),bv=String(b[sortField]??'').toLowerCase();
    return sortDir==='asc'?av.localeCompare(bv,'en'):bv.localeCompare(av,'en');
  });
  return v;
}
type Grade={id:string;code:string;name:string;rank:string;archived:boolean};
function oldGradeView(source:Grade[],search:string,status:string,sortField:'code'|'name'|'rank'|'archived'|null,sortDir:'asc'|'desc'){
  let v=source.filter(r=>{
    if(status==='active'&&r.archived)return false;
    if(status==='archived'&&!r.archived)return false;
    if(search){const hay=`${r.code} ${r.name}`.toLowerCase();if(!hay.includes(search.toLowerCase()))return false;}
    return true;
  });
  if(sortField)v=[...v].sort((a,b)=>{
    if(sortField==='rank'){const an=Number(a.rank),bn=Number(b.rank);const av=Number.isFinite(an)?an:Number.POSITIVE_INFINITY,bv=Number.isFinite(bn)?bn:Number.POSITIVE_INFINITY;return sortDir==='asc'?av-bv:bv-av;}
    if(sortField==='archived')return sortDir==='asc'?Number(a.archived)-Number(b.archived):Number(b.archived)-Number(a.archived);
    const av=String(a[sortField]??'').toLowerCase(),bv=String(b[sortField]??'').toLowerCase();
    return sortDir==='asc'?av.localeCompare(bv,'en'):bv.localeCompare(av,'en');
  });
  return v;
}

/** Deterministic pseudo-random rows with many equal keys, mixed case and empty cells, so ties and case matter. */
function rng(seed:number){return ()=>{seed=(seed*1103515245+12345)%2147483648;return seed/2147483648;};}
const words=['Ops','ops','Finance','HR','','Sales','sales team','Zeta','alpha','Ismail','Buddhism','10','2'];
function sample(){
  const next=rng(42),pick=()=>words[Math.floor(next()*words.length)];
  const orgs=Array.from({length:60},(_,i)=>org(`o${i}`,{code:pick(),name:pick(),title:pick(),jobFamily:pick(),label:pick(),description:pick(),isGlobal:next()<0.3,archived:next()<0.3}));
  const options=Array.from({length:60},(_,i)=>({id:`p${i}`,value:`${pick()}${i}`,label:pick(),description:pick(),sortOrder:Math.floor(next()*4),isActive:next()<0.7}));
  const grades=Array.from({length:40},(_,i)=>({id:`g${i}`,code:`${pick()}${i}`,name:pick(),rank:next()<0.1?'':String(Math.floor(next()*12)),archived:next()<0.3}));
  return {orgs,options,grades};
}

describe('System Labels view rules (one function for screen and export)',()=>{
  it('reproduces every former grid rule for every status, scope, search and sort combination',()=>{
    const {orgs,options,grades}=sample();
    let compared=0;
    for(const search of ['','ops','S','  ','zzz'])for(const dir of ['asc','desc'] as const){
      for(const status of ['all','active','archived'])for(const scope of ['all','global','company'])for(const sort of [null,'name','title','code','label','description','archived'] as const){
        const expected=oldOrganisationView(orgs,search,status,scope,sort,dir);
        expect(ids(applyOrganisationLabelView(orgs,{search,status,scope,sort,dir,locale:'en'}))).toEqual(ids(expected));compared++;
      }
      for(const status of ['all','active','inactive'])for(const sort of [null,'value','label','description','sortOrder','isActive'] as const){
        expect(ids(applyProfileOptionView(options,{search,status,sort,dir,locale:'en'}))).toEqual(ids(oldProfileView(options,search,status,sort,dir)));compared++;
      }
      for(const status of ['all','active','archived'])for(const sort of [null,'code','name','rank','archived'] as const){
        expect(ids(applyGradeLabelView(grades,{search,status,sort,dir,locale:'en'}))).toEqual(ids(oldGradeView(grades,search,status,sort,dir)));compared++;
      }
    }
    expect(compared).toBe(5*2*(3*3*7+3*6+3*5));
  });

  it('narrows by search across every shown field, status and Global / Company scope, and keeps input order without a sort',()=>{
    const rows=[org('a',{name:'Finance',label:'FIN',isGlobal:true}),org('b',{name:'Operations',description:'Night ops desk'}),
      org('c',{name:'Ops Archive',archived:true}),org('d',{title:'Driver',jobFamily:'Ops'}),org('e',{code:'CC-9',label:'Cost'})];
    expect(ids(applyOrganisationLabelView(rows,{}))).toEqual(['a','b','c','d','e']);
    expect(ids(applyOrganisationLabelView(rows,{search:'OPS'}))).toEqual(['b','c','d']);
    expect(ids(applyOrganisationLabelView(rows,{search:'ops',status:'active'}))).toEqual(['b','d']);
    expect(ids(applyOrganisationLabelView(rows,{status:'archived'}))).toEqual(['c']);
    expect(ids(applyOrganisationLabelView(rows,{scope:'global'}))).toEqual(['a']);
    expect(ids(applyOrganisationLabelView(rows,{scope:'company',status:'active'}))).toEqual(['b','d','e']);
    expect(ids(applyOrganisationLabelView(rows,{sort:'name',dir:'desc',locale:'en'}))).toEqual(['c','b','a','d','e']);
  });

  it('sorts Profile Option sort order and Job Grade rank as numbers, and keeps equal keys in input order',()=>{
    const options=[{id:'x',value:'X',label:'',description:null,sortOrder:10,isActive:true},{id:'y',value:'Y',label:'',description:'Ism note',sortOrder:2,isActive:false},
      {id:'z',value:'Z',label:'',description:null,sortOrder:2,isActive:true}];
    expect(ids(applyProfileOptionView(options,{sort:'sortOrder'}))).toEqual(['y','z','x']);
    expect(ids(applyProfileOptionView(options,{sort:'sortOrder',dir:'desc'}))).toEqual(['x','y','z']);
    expect(ids(applyProfileOptionView(options,{search:'ism'}))).toEqual(['y']);
    expect(ids(applyProfileOptionView(options,{search:'null'}))).toEqual([]);
    expect(ids(applyProfileOptionView(options,{status:'inactive'}))).toEqual(['y']);
    const grades=[{id:'g1',code:'G10',name:'Ten',rank:10,archived:false},{id:'g2',code:'G2',name:'Two',rank:2,archived:true},{id:'g3',code:'GX',name:'None',rank:'n/a',archived:false}];
    // 2 before 10, and a rank that is not a number goes last.
    expect(ids(applyGradeLabelView(grades,{sort:'rank'}))).toEqual(['g2','g1','g3']);
    expect(ids(applyGradeLabelView(grades,{sort:'rank',status:'active'}))).toEqual(['g1','g3']);
    expect(ids(applyGradeLabelView(grades,{search:'two'}))).toEqual(['g2']);
  });

  it('compares text in the UI language it is given, never the runtime default',()=>{
    // Chinese orders Han characters by pinyin (li before zhang); English keeps the root order (张 U+5F20 before 李 U+674E).
    const rows=[org('zhang',{name:'张'}),org('li',{name:'李'})];
    expect(ids(applyOrganisationLabelView(rows,{sort:'name',locale:'zh'}))).toEqual(['li','zhang']);
    expect(ids(applyOrganisationLabelView(rows,{sort:'name',locale:'en'}))).toEqual(['zhang','li']);
    // No language, or one the app does not ship, means English on screen and on the server alike.
    expect(ids(applyOrganisationLabelView(rows,{sort:'name'}))).toEqual(['zhang','li']);
    expect(ids(applyOrganisationLabelView(rows,{sort:'name',locale:'sv'}))).toEqual(['zhang','li']);
  });
});

describe('Export address and its allow-list',()=>{
  const today=(kind:string)=>`/admin/settings/system-labels/current-data?kind=${kind}&inactive=1`;
  it('is exactly today\'s address with no view, or a view that neither narrows nor orders, for every list',()=>{
    for(const {kind} of LABEL_IMPORT_DEFINITIONS){
      expect(systemLabelExportPath(kind)).toBe(today(kind));
      expect(systemLabelExportPath(kind,{search:'',status:'all',scope:'all',sort:null,dir:'asc',locale:'zh'})).toBe(today(kind));
    }
    // Grade Groups has no view on screen, so nothing is ever added for it.
    expect(systemLabelExportPath('grade_groups',{search:'x',status:'active',sort:'name'})).toBe(today('grade_groups'));
  });
  it('carries search, status, scope, sort and direction, and the UI language only for a text sort',()=>{
    expect(systemLabelExportPath('department',{search:'ops & co',status:'active',scope:'company',sort:'label',dir:'desc',locale:'ms'}))
      .toBe(`${today('department')}&search=ops+%26+co&status=active&scope=company&sort=label&dir=desc&locale=ms`);
    expect(systemLabelExportPath('department',{status:'active',scope:'all',sort:null,dir:'asc',locale:'en'})).toBe(`${today('department')}&status=active`);
    expect(systemLabelExportPath('religion',{search:'ism',status:'active',scope:'global',sort:'sortOrder',dir:'asc',locale:'th'}))
      .toBe(`${today('religion')}&search=ism&status=active&sort=sortOrder&dir=asc`);
    expect(systemLabelExportPath('grades',{status:'archived',sort:'name',dir:'asc',locale:'vi'})).toBe(`${today('grades')}&status=archived&sort=name&dir=asc&locale=vi`);
  });
  it('reads back exactly the view the button sent',()=>{
    const views:[string,LabelView][]=[['department',{search:'ops & co',status:'active',scope:'company',sort:'label',dir:'desc',locale:'ms'}],
      ['religion',{search:'ism',status:'inactive',sort:'sortOrder',dir:'asc'}],['grades',{status:'archived',sort:'rank',dir:'desc'}],['position',{sort:'title',dir:'asc',locale:'zh'}]];
    for(const [kind,view] of views){
      const params=new URL(systemLabelExportPath(kind,view),'http://x').searchParams;
      expect(labelViewFromSearchParams(params.getAll('kind'),params)).toEqual(checkLabelView([kind],view));
    }
    const plain=new URL(systemLabelExportPath('department'),'http://x').searchParams;
    expect(labelViewFromSearchParams(['department'],plain)).toBeNull();
  });
  it('refuses anything outside the grids\' own values',()=>{
    const refuse=(kinds:string[],query:string)=>expect(()=>labelViewFromSearchParams(kinds,new URLSearchParams(query))).toThrow(LabelViewError);
    refuse(['department','position'],'status=active');
    refuse(['grade_groups'],'search=x');
    refuse(['unknown'],'search=x');
    refuse(['department'],'status=inactive');
    refuse(['religion'],'status=archived');
    refuse(['department'],'status=deleted');
    refuse(['religion'],'scope=global');
    refuse(['department'],'scope=everywhere');
    refuse(['department'],'sort=lastUpdatedBy');
    refuse(['department'],'sort=code');
    refuse(['position'],'sort=name');
    refuse(['grades'],'sort=description');
    refuse(['department'],'sort=label&dir=up');
    refuse(['department'],'dir=desc');
    refuse(['department'],'sort=label&locale=fr');
    refuse(['department'],'search=a&search=b');
    refuse(['department'],`search=${'x'.repeat(LABEL_VIEW_SEARCH_MAX+1)}`);
    expect(labelViewFromSearchParams(['department'],new URLSearchParams(`search=${'x'.repeat(LABEL_VIEW_SEARCH_MAX)}`))?.search).toHaveLength(LABEL_VIEW_SEARCH_MAX);
    expect(labelViewSortFields('department')).toEqual(['name','label','description','archived']);
    expect(labelViewSortFields('cost_center')).toEqual(['code','label','name','archived']);
  });
});
