/** Data Centre addresses: the page state lives in the URL (tab, cycle, business unit, company, filter, search, page,
 *  the open panel and the decision being recorded), so every link and save returns to the same view. */
export type DataCentreSearch={tab?:string;cycle?:string;bu?:string;company?:string;filter?:string;q?:string;page?:string;panel?:string;scope?:string;decide?:string;confirm?:string;toast?:string;error?:string;
 /** 182c7136 What changed: by company or person, outcome, one run, the keyset page after a row key, the review being corrected. */
 by?:string;outcome?:string;run?:string;after?:string;unit?:string};
const KEYS=['tab','cycle','bu','company','filter','q','page','panel','scope','decide','confirm','by','outcome','run','after','unit'] as const;
export function dataCentreHref(sp:DataCentreSearch,patch:Partial<Record<(typeof KEYS)[number],string|null>>={},hash=''){
 const q=new URLSearchParams();
 for(const key of KEYS){const value=key in patch?patch[key]:sp[key];if(value)q.set(key,value);}
 if(q.get('page')==='0')q.delete('page');
 if(q.get('filter')==='all')q.delete('filter');
 if(q.get('outcome')==='all')q.delete('outcome');
 if(q.get('by')==='company')q.delete('by');
 const text=q.toString();
 return `/admin/rewards/data-centre${text?`?${text}`:''}${hash}`;
}
