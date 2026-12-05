/** Data Centre addresses: the page state lives in the URL (tab, cycle, business unit, company, filter, search, page,
 *  the open panel and the decision being recorded), so every link and save returns to the same view. */
/** 5932fc04: `year` and `status` filter the IR / ER cases tab; `panel` there is add, upload, edit:<id> or close:<id>. */
/** 36a2e10b + a40dcebd: the YER Branch section's own filters (yc company, yb YER Branch, ys segment, ym missing only,
 *  yq search), its keyset page (ya: the last row's key) and the row being edited (yedit). */
export type DataCentreSearch={tab?:string;cycle?:string;bu?:string;company?:string;filter?:string;q?:string;page?:string;panel?:string;scope?:string;decide?:string;confirm?:string;year?:string;status?:string;toast?:string;error?:string;
 /** 182c7136 What changed: by company or person, outcome, one run, the keyset page after a row key, the review being corrected. */
 by?:string;outcome?:string;run?:string;after?:string;unit?:string;
 yc?:string;yb?:string;ys?:string;ym?:string;yq?:string;ya?:string;yedit?:string};
const KEYS=['tab','cycle','bu','company','filter','q','page','panel','scope','decide','confirm','year','status','by','outcome','run','after','unit','yc','yb','ys','ym','yq','ya','yedit'] as const;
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
