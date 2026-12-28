/** AI-native P2-7, Ask on every page (web), owner decision D4 (22 December 2026): the one thing the floating chat may say
 * about the page a person has open is its MENU AREA, one of the closed keys of core/tool-catalogue/menu.ts MenuArea: the
 * person's own pages, My Team, Approvals, the administration menus or (P3-4) a module's staff row such as Recruitment or
 * (P3-5) On/Off Boarding's registers. Never the path itself, a record id or anything on the screen. The area only
 * reorders the chat's `find` (core/teras-wiring/fixed-tools.ts): it grants, hides and sends nothing else, and the model
 * never reads it.
 *
 * PAGE_MENU_AREAS is the menu row of every tool (core/tool-catalogue/menu.ts TOOL_MENU_ENTRIES, the row's href) with the
 * area that tool is placed in (TOOL_MENU_AREAS). menu.ts stays the owner: test/ask-page.test.ts fails unless this table is
 * exactly the rows and areas menu.ts gives. It is written out here because the browser reads it, and the catalogue is
 * server-only. A page's area is the area of the longest menu row its path starts with, segment by segment; a page under
 * no row has none. Pure; no imports, so the browser may load it. */
export const PAGE_MENU_AREA_KEYS=Object.freeze(['own_record','team','approvals','admin','module_staff'] as const);
export type PageMenuArea=(typeof PAGE_MENU_AREA_KEYS)[number];
export const isPageMenuArea=(value:unknown):value is PageMenuArea=>typeof value==='string'&&(PAGE_MENU_AREA_KEYS as readonly string[]).includes(value);

/** Each tool's menu row and its area. Kept equal to core/tool-catalogue/menu.ts by test/ask-page.test.ts. */
export const PAGE_MENU_AREAS:Readonly<Record<string,PageMenuArea>>=Object.freeze({
 '/admin/leave-config/settings':'admin',
 '/admin/personnel':'admin',
 '/approvals':'approvals',
 '/attendance':'admin',
 '/attendance/application-history':'admin',
 '/attendance/request-status':'own_record',
 '/attendance/requests':'own_record',
 '/claims':'own_record',
 '/leave':'own_record',
 '/leave/approval-status':'own_record',
 '/leave/credit':'own_record',
 '/lifecycle/v9':'module_staff',
 '/manage/my-team':'team',
 '/me':'own_record',
 '/me/lifecycle':'own_record',
 '/me/payslip':'own_record',
 '/me/referrals':'own_record',
 '/payroll':'admin',
 '/payroll/transaction-view':'admin',
 '/performance/home':'own_record',
 '/recruitment':'module_staff',
});

/** The menu area of the page at `path`, or null: not a plain in-app path, or under no tool's menu row. */
export function pageMenuArea(path:unknown):PageMenuArea|null{
 if(typeof path!=='string'||path.length>512||!path.startsWith('/')||path.startsWith('//')||/[\s\\?#]/.test(path))return null;
 const segments=path.split('/').filter(Boolean);
 for(let length=segments.length;length>0;length--){
  const row='/'+segments.slice(0,length).join('/');
  if(Object.prototype.hasOwnProperty.call(PAGE_MENU_AREAS,row))return PAGE_MENU_AREAS[row];
 }
 return null;
}
