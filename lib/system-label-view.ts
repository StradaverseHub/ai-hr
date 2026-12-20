/**
 * Board c1deede9 — THE ONE OWNER OF WHAT A SYSTEM LABELS LIST SHOWS: which saved rows a grid's view keeps
 * (search text, Active / Archived or Inactive, Global / Company where the tab has it) and the order it draws
 * them in. The three grids call it to draw the screen (components/system-labels-grid.tsx,
 * profile-options-grid.tsx, grade-labels-grid.tsx), and the Excel export calls it on the server
 * (core/system-label-import.ts) with the view the Export button sends, so the file holds exactly the rows on
 * screen, in the same order. The rules below are the grids' own rules, moved here unchanged.
 *
 * Pure: no React, no database, no clock. Ties keep their input order (Array.prototype.sort is stable); the
 * screen's input is its page read's ORDER BY, and the export puts its rows in that same database order before
 * calling this, which is what makes equal sort keys come out the same way in both places.
 *
 * Text comparisons use the screen's UI language (one of the six app locales), never the browser's default, so
 * the server can repeat them exactly: the Export button sends that locale with a text sort.
 *
 * Grade Groups has no view (its editor lists every group), so its export never carries one.
 */
import {ORGANISATION_LABEL_COLUMNS,ORGANISATION_LABEL_KINDS,PROFILE_LABEL_CATEGORIES,type OrganisationLabelKind} from './system-label-definition';
import {defaultLocale,isLocale} from '../i18n/config';

/** The longest search the export accepts; the grids' search boxes stop at the same length. */
export const LABEL_VIEW_SEARCH_MAX=200;

export type LabelViewFamily='organisation'|'profile'|'grade';
export type LabelView={search?:string;status?:string;scope?:string;sort?:string|null;dir?:'asc'|'desc';locale?:string};
/** A view the export has checked: every field present, every value on its allow-list. */
export type CheckedLabelView={search:string;status:string;scope:string;sort:string|null;dir:'asc'|'desc';locale:string};

/** The plain sentence for a view the export refuses. The Export button never sends one; a hand-written address can. */
export class LabelViewError extends Error {}

const STATUSES:Record<LabelViewFamily,readonly string[]>={organisation:['all','active','archived'],profile:['all','active','inactive'],grade:['all','active','archived']};
const SCOPES=['all','global','company'];
const PROFILE_SORTS=['value','label','description','sortOrder','isActive'];
const GRADE_SORTS=['code','name','rank','archived'];
/** Sorts the Profile Options and Job Grades grids compare as numbers. */
const NUMERIC_SORTS=new Set(['sortOrder','isActive','rank','archived']);
/** The query parameters a view travels in; anything else on the export address is not part of the view. */
export const LABEL_VIEW_PARAMS=['search','status','scope','sort','dir','locale'] as const;

export function labelViewFamily(kind:string):LabelViewFamily|null{
  if((ORGANISATION_LABEL_KINDS as readonly string[]).includes(kind))return 'organisation';
  if((PROFILE_LABEL_CATEGORIES as readonly string[]).includes(kind))return 'profile';
  return kind==='grades'?'grade':null;
}

/** The columns a grid lets you sort by (its clickable headers), which is the export's allow-list. */
export function labelViewSortFields(kind:string):readonly string[]{
  const family=labelViewFamily(kind);
  if(family==='organisation')return [...ORGANISATION_LABEL_COLUMNS[kind as OrganisationLabelKind].map(column=>column.field),'archived'];
  return family==='profile'?PROFILE_SORTS:family==='grade'?GRADE_SORTS:[];
}

/** True when the sort compares text, so its order depends on the UI language. Organisation Status sorts as
 *  the text "false"/"true", exactly as that grid always has; the other two grids sort status as a number. */
export function labelViewSortIsText(kind:string,field:string):boolean{
  if(!labelViewSortFields(kind).includes(field))return false;
  return labelViewFamily(kind)==='organisation'||!NUMERIC_SORTS.has(field);
}

const collator=(locale:string|undefined)=>new Intl.Collator(isLocale(locale)?locale:defaultLocale);
const text=(row:object,field:string)=>String((row as Record<string,unknown>)[field]??'').toLowerCase();

export type OrganisationViewRecord={code:string;name:string;title:string;jobFamily:string;label:string;description:string;isGlobal:boolean;archived:boolean};
/** Departments, Positions, Cost Centres and Business Units. */
export function applyOrganisationLabelView<T extends OrganisationViewRecord>(rows:readonly T[],view:LabelView):T[]{
  const search=view.search??'';
  let out=rows.filter(r=>{
    if(view.status==='active'&&r.archived)return false;
    if(view.status==='archived'&&!r.archived)return false;
    if(view.scope==='global'&&!r.isGlobal)return false;
    if(view.scope==='company'&&r.isGlobal)return false;
    if(search){
      const hay=`${r.code} ${r.name} ${r.title} ${r.jobFamily} ${r.label} ${r.description}`.toLowerCase();
      if(!hay.includes(search.toLowerCase()))return false;
    }
    return true;
  });
  const field=view.sort;
  if(field){
    const compare=collator(view.locale).compare;
    out=[...out].sort((a,b)=>{
      const av=text(a,field),bv=text(b,field);
      return view.dir==='desc'?compare(bv,av):compare(av,bv);
    });
  }
  return out;
}

export type ProfileViewRecord={value:string;label:string;description:string|null;sortOrder:number;isActive:boolean};
/** Profile Options and the organisation option lists (Division, Branch, …): one category's options. */
export function applyProfileOptionView<T extends ProfileViewRecord>(rows:readonly T[],view:LabelView):T[]{
  const search=view.search??'';
  let out=rows.filter(r=>{
    if(view.status==='active'&&!r.isActive)return false;
    if(view.status==='inactive'&&r.isActive)return false;
    if(search){
      const hay=`${r.value} ${r.label} ${r.description??''}`.toLowerCase();
      if(!hay.includes(search.toLowerCase()))return false;
    }
    return true;
  });
  const field=view.sort,asc=view.dir!=='desc';
  if(field){
    const compare=collator(view.locale).compare;
    out=[...out].sort((a,b)=>{
      if(field==='sortOrder')return asc?a.sortOrder-b.sortOrder:b.sortOrder-a.sortOrder;
      if(field==='isActive')return asc?Number(a.isActive)-Number(b.isActive):Number(b.isActive)-Number(a.isActive);
      const av=text(a,field),bv=text(b,field);
      return asc?compare(av,bv):compare(bv,av);
    });
  }
  return out;
}

export type GradeViewRecord={code:string;name:string;rank:string|number;archived:boolean};
/** Job Grades. Search covers Code and Label (stored as name); Rank sorts as a number, 2 before 10. */
export function applyGradeLabelView<T extends GradeViewRecord>(rows:readonly T[],view:LabelView):T[]{
  const search=view.search??'';
  let out=rows.filter(r=>{
    if(view.status==='active'&&r.archived)return false;
    if(view.status==='archived'&&!r.archived)return false;
    if(search){
      const hay=`${r.code} ${r.name}`.toLowerCase();
      if(!hay.includes(search.toLowerCase()))return false;
    }
    return true;
  });
  const field=view.sort,asc=view.dir!=='desc';
  if(field){
    const compare=collator(view.locale).compare;
    out=[...out].sort((a,b)=>{
      if(field==='rank'){
        const an=Number(a.rank),bn=Number(b.rank);
        const av=Number.isFinite(an)?an:Number.POSITIVE_INFINITY,bv=Number.isFinite(bn)?bn:Number.POSITIVE_INFINITY;
        return asc?av-bv:bv-av;
      }
      if(field==='archived')return asc?Number(a.archived)-Number(b.archived):Number(b.archived)-Number(a.archived);
      const av=text(a,field),bv=text(b,field);
      return asc?compare(av,bv):compare(bv,av);
    });
  }
  return out;
}

/** Checks a view against the allow-list for the one list it belongs to, and fills in its defaults. */
export function checkLabelView(kinds:readonly string[],view:LabelView):CheckedLabelView{
  if(kinds.length!==1)throw new LabelViewError('A filtered export covers exactly one list.');
  const kind=kinds[0],family=labelViewFamily(kind);
  if(!family)throw new LabelViewError('This list cannot be exported with filters.');
  const search=view.search??'',status=view.status??'all',scope=view.scope??'all',sort=view.sort??null,dir=view.dir??'asc',locale=view.locale??defaultLocale;
  if(typeof search!=='string'||search.length>LABEL_VIEW_SEARCH_MAX)throw new LabelViewError(`Search text is limited to ${LABEL_VIEW_SEARCH_MAX} characters.`);
  if(!STATUSES[family].includes(status))throw new LabelViewError('Choose a supported status filter.');
  if(!SCOPES.includes(scope)||(family!=='organisation'&&scope!=='all'))throw new LabelViewError('Choose a supported Global or Company filter.');
  if(sort!==null&&!labelViewSortFields(kind).includes(sort))throw new LabelViewError('Choose a supported sort column.');
  if(dir!=='asc'&&dir!=='desc')throw new LabelViewError('Choose a supported sort direction.');
  if(!isLocale(locale))throw new LabelViewError('Choose a supported language.');
  return {search,status,scope,sort,dir,locale};
}

/** The export route's reading of its address: null when no view parameter is present (today's export, exactly). */
export function labelViewFromSearchParams(kinds:readonly string[],params:URLSearchParams):CheckedLabelView|null{
  const present=LABEL_VIEW_PARAMS.filter(name=>params.has(name));
  if(!present.length)return null;
  if(present.some(name=>params.getAll(name).length>1))throw new LabelViewError('Each filter may be given once.');
  if(params.has('dir')&&!params.has('sort'))throw new LabelViewError('A sort direction needs a sort column.');
  const view:LabelView={};
  for(const name of present){const value=params.get(name)!;if(name==='dir')view.dir=value as 'asc'|'desc';else view[name]=value;}
  return checkLabelView(kinds,view);
}

/**
 * The Export button's address. With no view, or a view that neither narrows nor orders the list, it is
 * exactly the address the button always used (kind plus inactive=1, so the Status column stays). Otherwise
 * each setting that changes the file is added: search, a status other than All, a Global / Company choice,
 * and the sort column with its direction (plus the UI language when the sort compares text).
 */
export function systemLabelExportPath(kind:string,view?:LabelView):string{
  const path=`/admin/settings/system-labels/current-data?kind=${encodeURIComponent(kind)}&inactive=1`;
  const family=labelViewFamily(kind);
  if(!view||!family)return path;
  const extra=new URLSearchParams();
  if(view.search)extra.set('search',view.search);
  if(view.status&&view.status!=='all')extra.set('status',view.status);
  if(family==='organisation'&&view.scope&&view.scope!=='all')extra.set('scope',view.scope);
  if(view.sort){
    extra.set('sort',view.sort);extra.set('dir',view.dir==='desc'?'desc':'asc');
    if(labelViewSortIsText(kind,view.sort)&&isLocale(view.locale))extra.set('locale',view.locale);
  }
  const tail=extra.toString();
  return tail?`${path}&${tail}`:path;
}
