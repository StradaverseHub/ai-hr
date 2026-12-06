import type {RewardRole} from './model';
/** The Rewards Access role permission catalogue (board db14e49c). Pure and client-safe.
 *
 * One owner for the grid: every row's category, kind and the per-role default level. The default is also the ceiling:
 * a saved cell can be the default or anything narrower among the options the server can enforce, never wider. The
 * same catalogue is mirrored in SQL by app.reward_role_default_level / app.reward_role_level_options /
 * app.reward_role_permission_locked (migrations 5520 and 5600) and test/rewards-role-permission-grid-db.test.ts checks parity
 * for every role and row. */
/** 5932fc04: `er_contact` is the Group ER contact, a whole-group grant (Access › Users) that holds only the IR / ER
 * cases row. It is not a review seat and never part of app.reward_current_group_roles (migration 8410). */
export const rewardAccessRoles=['bu','bg','proxy_bg','gr','ctro','ec','pbp','hr_admin','payroll','er_contact'] as const;
export type RewardAccessRole=typeof rewardAccessRoles[number];

/** Limit Controls (board fc804e8c). Switched on at the board release integration: app.reward_limit_controls_access()
 * (migration 5560) now applies app.reward_actor_page_level('limits.view'), so the row narrows the page, its commands,
 * the menu and the row security on the Limit Controls tables. */
export const REWARD_LIMIT_CONTROLS_ROW_ENABLED=true;

export const rewardPermissionCategories=['pages','annual','offcycle','data','governance'] as const;
export type RewardPermissionCategory=typeof rewardPermissionCategories[number];
/** page: a page or configuration area (Full / View only / —); step: an action at the role's approval step
 * (At their step / —); data: data rows; fixed: governance rows nobody can change. */
export type RewardPermissionKind='page'|'step'|'data'|'fixed';
const allRows=[
 {id:'review.view',category:'pages',kind:'page'},{id:'promotions.view',category:'pages',kind:'page'},{id:'analytics.view',category:'pages',kind:'page'},
 {id:'approvals.view',category:'pages',kind:'page'},{id:'rules.view',category:'pages',kind:'page'},{id:'plans.manage',category:'pages',kind:'page'},
 {id:'salary.view',category:'pages',kind:'page'},{id:'bonus.view',category:'pages',kind:'page'},{id:'pat.manage',category:'pages',kind:'page'},
 {id:'limits.view',category:'pages',kind:'page'},{id:'access.manage',category:'pages',kind:'page'},
 // Board f156ce40 (Reward Desk v42 Access, migration 8000): v42's remaining pages and the CTRO / Executive Chairman
 // override switches. Each row's default is v42's level for the role (the ceiling); its page or command reads it.
 {id:'offcycle.view',category:'pages',kind:'page'},{id:'budget.view',category:'pages',kind:'page'},{id:'activity.view',category:'pages',kind:'page'},
 {id:'readiness.manage',category:'pages',kind:'page'},{id:'eligibility.manage',category:'pages',kind:'page'},{id:'approvalmatrix.view',category:'pages',kind:'page'},
 {id:'override.annual',category:'annual',kind:'step'},{id:'override.midyear',category:'offcycle',kind:'step'},
 {id:'datacentre.view',category:'data',kind:'page'},
 // 5932fc04 (migration 8410): Data Centre › IR / ER cases. Fixed at Full for Group Rewards, HR Admin and the Group ER
 // contact and at — for everyone else (the case list never reaches the business).
 {id:'ercases.manage',category:'data',kind:'page'},
 {id:'figures.edit',category:'annual',kind:'step'},{id:'cases.decide',category:'annual',kind:'step'},{id:'notes.add',category:'annual',kind:'step'},
 {id:'review.decide',category:'annual',kind:'step'},{id:'review.batch',category:'annual',kind:'step'},{id:'senior.manage',category:'annual',kind:'data'},
 {id:'restricted.view',category:'annual',kind:'data'},
 {id:'offcycle.raise',category:'offcycle',kind:'step'},{id:'offcycle.decide',category:'offcycle',kind:'step'},
 {id:'data.check',category:'data',kind:'step'},{id:'snapshot.refresh',category:'data',kind:'step'},
 {id:'scope',category:'governance',kind:'fixed'},{id:'route',category:'governance',kind:'fixed'},{id:'own.never',category:'governance',kind:'fixed'},{id:'audit.always',category:'governance',kind:'fixed'},
] as const;
export type RewardCapability=typeof allRows[number]['id'];
type Row={readonly id:RewardCapability;readonly category:RewardPermissionCategory;readonly kind:RewardPermissionKind;readonly editable:boolean};
/** Every catalogue row, including rows that are switched off (Limit Controls before fc804e8c). */
export const rewardPermissionCatalogue:readonly Row[]=allRows.map(row=>({...row,editable:row.kind!=='fixed'}));
/** The rows the grid shows. */
export const permissionRows:readonly Row[]=rewardPermissionCatalogue.filter(row=>REWARD_LIMIT_CONTROLS_ROW_ENABLED||row.id!=='limits.view');

export type RewardLevel='full'|'step'|'view'|'none';
export const rewardLevels:readonly RewardLevel[]=['full','step','view','none'];
export type PermissionLevel=RewardLevel|'never'|'always'|'fixed';
const rank:Record<RewardLevel,number>={none:0,view:1,step:2,full:3};
export const rewardLevelRank=(level:RewardLevel)=>rank[level];
export const isRewardLevel=(value:unknown):value is RewardLevel=>typeof value==='string'&&value in rank;

/** Board 44c00a5d (migration 8070): the configuration, data and access rows Group Rewards, CTRO and HR Admin always
 * hold at Full. Their cells offer Full only and are locked ("This role always has full rights"). The server's outer
 * limit is app.reward_full_config_admin(): whole-group holders and group administrators edit every company; a
 * company-scoped HR Admin or CTRO stays bounded by its scope. Mirrors app.reward_full_config_rows(). */
export const REWARD_FULL_CONFIG_ROWS=['plans.manage','pat.manage','salary.view','bonus.view','limits.view','access.manage','readiness.manage','eligibility.manage',
 'approvalmatrix.view','rules.view','datacentre.view','data.check','snapshot.refresh','senior.manage'] as const satisfies readonly RewardCapability[];
export const REWARD_FULL_CONFIG_ROLES=['gr','ctro','hr_admin'] as const satisfies readonly RewardAccessRole[];
export function rewardAlwaysFull(role:RewardAccessRole,capability:RewardCapability){
 return (REWARD_FULL_CONFIG_ROLES as readonly string[]).includes(role)&&(REWARD_FULL_CONFIG_ROWS as readonly string[]).includes(capability);
}

/** The agreed default (and ceiling) for an editable row. Mirrors app.reward_role_default_level. */
export function rewardDefaultLevel(role:RewardAccessRole,capability:RewardCapability):RewardLevel{
 const r=role==='proxy_bg'?'bg':role;
 // 5932fc04: the Group ER contact holds the IR / ER cases row and nothing else.
 if(capability==='ercases.manage')return r==='gr'||r==='hr_admin'||r==='er_contact'?'full':'none';
 if(r==='er_contact')return'none';
 if(rewardAlwaysFull(role,capability))return'full';
 switch(capability){
  case'access.manage':case'data.check':case'snapshot.refresh':return r==='gr'?'full':'none';
  // Board 60f1fdcd (migration 5600): Group Rewards, CTRO and HR Admin edit Salary Structures, Bonus Matrices and company
  // PAT. The configuration editor predicate (app.reward_config_editor) still scopes them: a company-scoped HR Admin never
  // edits group-wide items.
  case'plans.manage':return r==='gr'||r==='ctro'||r==='hr_admin'?'full':r==='ec'?'view':'none';
  case'salary.view':case'bonus.view':case'pat.manage':return r==='gr'||r==='ctro'||r==='hr_admin'?'full':'none';
  case'senior.manage':case'limits.view':return r==='gr'?'full':r==='ctro'||r==='ec'?'view':'none';
  case'restricted.view':return r==='gr'||r==='ctro'||r==='ec'?'step':'none';
  case'promotions.view':return r==='gr'?'view':'none';
  case'review.view':case'analytics.view':case'approvals.view':case'rules.view':return r==='hr_admin'?'none':'view';
  case'cases.decide':return r==='bu'?'step':r==='gr'?'full':'none';
  case'figures.edit':case'notes.add':case'review.decide':case'review.batch':return r==='gr'?'full':r==='bu'||r==='bg'||r==='ctro'||r==='ec'?'step':'none';
  case'offcycle.raise':return r==='gr'?'full':r==='bu'||r==='bg'?'step':'none';
  case'offcycle.decide':return r==='gr'?'full':r==='bg'||r==='ctro'||r==='ec'?'step':'none';
  // Board f156ce40 (migration 8000), v42's ROLES apps: Off-Cycle Reviews is Full for Company CEO, BU CEO and Group
  // Rewards and View only for CTRO, EC and the PBP team; Budget is Full for Group Rewards, CTRO and EC and View only for
  // the PBP team; Data Centre, Cycle readiness and Eligibility & dates are Group Rewards' pages; Activity is View only
  // for Group Rewards, CTRO, EC, the PBP team and Payroll (Payroll: approvals only); the Approval Matrix is Group
  // Rewards' (View only); CTRO and EC may override any input (year-end and mid-year).
  case'offcycle.view':return r==='bu'||r==='bg'||r==='gr'?'full':r==='ctro'||r==='ec'||r==='pbp'?'view':'none';
  case'budget.view':return r==='gr'||r==='ctro'||r==='ec'?'full':r==='pbp'?'view':'none';
  case'datacentre.view':case'readiness.manage':case'eligibility.manage':return r==='gr'?'full':'none';
  case'activity.view':return r==='gr'||r==='ctro'||r==='ec'||r==='pbp'||r==='payroll'?'view':'none';
  case'approvalmatrix.view':return r==='gr'?'view':'none';
  case'override.annual':case'override.midyear':return r==='ctro'||r==='ec'?'full':'none';
  default:return'none';
 }
}

/** The levels a cell may hold: its default and the narrower levels the server can tell apart. A unit action is on or
 * off; a configuration page with a read-only mode (salary, bonus, Senior amounts, Limit Controls) also offers View
 * only. Restricted (EC) direct reports keep a visible level for roles on the approval route so a narrowed approver
 * still sees the rows at their step and the route cannot stall on hidden records. Mirrors app.reward_role_level_options. */
export function rewardLevelOptions(role:RewardAccessRole,capability:RewardCapability):RewardLevel[]{
 const d=rewardDefaultLevel(role,capability);
 if(d==='none')return['none'];
 if(capability==='ercases.manage')return[d];
 if(rewardAlwaysFull(role,capability))return['full'];
 if(capability==='restricted.view')return['step','view'];
 if(d==='full'&&(capability==='plans.manage'||capability==='salary.view'||capability==='bonus.view'||capability==='senior.manage'||capability==='limits.view'
  ||capability==='offcycle.view'||capability==='budget.view'))return['full','view','none'];
 return[d,'none'];
}

export type RewardLockReason='accessKeeper'|'ownNever'|'route'|'scope'|'audit'|'approvalOrder'|'alwaysFull'|'notApplicable'|'heldRole';
/** Why a cell cannot be changed, or null. The server refuses the same cells (shape trigger and batch command). */
export function rewardCellLock(role:RewardAccessRole,capability:RewardCapability):RewardLockReason|null{
 if(capability==='own.never')return'ownNever';
 if(capability==='audit.always')return'audit';
 if(capability==='route')return'route';
 if(capability==='scope')return'scope';
 if(capability==='access.manage'&&role==='gr')return'accessKeeper';
 if(capability==='review.decide'&&(role==='bu'||role==='bg'||role==='gr'||role==='ctro'||role==='ec'))return'approvalOrder';
 // Board 44c00a5d: Group Rewards, CTRO and HR Admin always hold Full on configuration, data and access rows.
 if(rewardAlwaysFull(role,capability))return'alwaysFull';
 if(capability==='ercases.manage'&&rewardDefaultLevel(role,capability)==='full')return'alwaysFull';
 if(rewardLevelOptions(role,capability).length<2)return'notApplicable';
 return null;
}

/** Display level for any row, including the fixed governance rows. */
export function rolePermission(role:RewardAccessRole,capability:RewardCapability):PermissionLevel{
 if(capability==='own.never')return'never';if(capability==='audit.always')return'always';if(capability==='scope'||capability==='route')return'fixed';
 return rewardDefaultLevel(role,capability);
}
/** A cell the grid lets someone change (ignoring the editor's own held roles, which the server adds). */
export function editableRewardPermission(role:RewardAccessRole,capability:RewardCapability){return rewardCellLock(role,capability)===null;}

/** The scope type a role reviews, shown in the "Units in scope" row. */
export type RewardScopeLabel='assignedCompanies'|'assignedBusinessUnits'|'wholeGroup'|'assignedCompaniesView'|'none';
export function rewardScopeLabel(role:RewardAccessRole):RewardScopeLabel{
 switch(role){case'bu':case'payroll':return'assignedCompanies';case'bg':case'proxy_bg':return'assignedBusinessUnits';case'gr':case'ctro':case'ec':case'er_contact':return'wholeGroup';case'pbp':return'assignedCompaniesView';default:return'none';}
}

/** The effective level of a saved cell: the saved level, never above the default. */
export function effectiveRewardLevel(role:RewardAccessRole,capability:RewardCapability,saved:RewardLevel|null|undefined):RewardLevel{
 const d=rewardDefaultLevel(role,capability);if(!saved)return d;return rank[saved]<=rank[d]?saved:d;
}

export type RewardPermissionCell={role:RewardAccessRole;capability:RewardCapability;level:RewardLevel};
export type RewardPermissionChange={role:RewardAccessRole;capability:RewardCapability;before:RewardLevel;after:RewardLevel};
export const rewardCellKey=(role:string,capability:string)=>`${role}:${capability}`;
/** Saved matrix: only cells that differ from their default are stored. */
export type RewardPermissionMatrix=Record<string,RewardLevel>;
export const REWARD_PERMISSION_BATCH_LIMIT=200;

export type RewardBatchProblem={role:string;capability:string;code:'unknown'|'locked'|'option'|'held'|'duplicate'};
/** Validate a batch against the catalogue. `held` are the roles the editor holds (the self rule). */
export function rewardBatchProblems(changes:readonly{role:string;capability:string;after:string}[],held:readonly string[]):RewardBatchProblem[]{
 const seen=new Set<string>(),problems:RewardBatchProblem[]=[];
 for(const c of changes){
  const row=rewardPermissionCatalogue.find(r=>r.id===c.capability),role=(rewardAccessRoles as readonly string[]).includes(c.role)?c.role as RewardAccessRole:null;
  const key=rewardCellKey(c.role,c.capability);
  if(!row||!role||!row.editable||(row.id==='limits.view'&&!REWARD_LIMIT_CONTROLS_ROW_ENABLED)){problems.push({role:c.role,capability:c.capability,code:'unknown'});continue;}
  if(seen.has(key)){problems.push({role:c.role,capability:c.capability,code:'duplicate'});continue;}seen.add(key);
  // A locked cell can only go back to its default (clearing an older saved setting that broke the lock).
  if(rewardCellLock(role,row.id)&&c.after!==rewardDefaultLevel(role,row.id)){problems.push({role,capability:row.id,code:'locked'});continue;}
  if(!isRewardLevel(c.after)||!rewardLevelOptions(role,row.id).includes(c.after)){problems.push({role,capability:row.id,code:'option'});continue;}
  if(held.includes(role)){problems.push({role,capability:row.id,code:'held'});continue;}
 }
 return problems;
}

/** Apply edits to a saved matrix; a cell set back to its default is removed. */
export function applyRewardPermissionChanges(matrix:RewardPermissionMatrix,changes:readonly{role:RewardAccessRole;capability:RewardCapability;after:RewardLevel}[]):RewardPermissionMatrix{
 const next={...matrix};
 for(const c of changes){const key=rewardCellKey(c.role,c.capability);if(c.after===rewardDefaultLevel(c.role,c.capability))delete next[key];else next[key]=c.after;}
 return next;
}
/** Cells that differ between two saved matrices (both read with their defaults). */
export function compareRewardPermissionMatrices(from:RewardPermissionMatrix,to:RewardPermissionMatrix):RewardPermissionChange[]{
 const out:RewardPermissionChange[]=[];
 for(const row of permissionRows){if(!row.editable)continue;for(const role of rewardAccessRoles){
  const key=rewardCellKey(role,row.id),before=effectiveRewardLevel(role,row.id,from[key]),after=effectiveRewardLevel(role,row.id,to[key]);
  if(before!==after)out.push({role,capability:row.id,before,after});
 }}
 return out;
}
/** Saved cells that break a lock (for example an older setting that removed an approval step). */
export function rewardLockedOverrides(matrix:RewardPermissionMatrix){
 return Object.entries(matrix).flatMap(([key,level])=>{const [role,capability]=key.split(':') as [RewardAccessRole,RewardCapability];
  const lock=rewardCellLock(role,capability);return lock&&lock!=='notApplicable'&&level!==rewardDefaultLevel(role,capability)?[{role,capability,level}]:[];});
}

export function allowedRewardCapability(roles:readonly RewardRole[],capability:RewardCapability,overrides:readonly{role:string;capability:string;allowed:boolean}[]){
 return roles.some(role=>{const native=rolePermission(role,capability);if(['none','never'].includes(native))return false;const override=overrides.find(v=>v.role===role&&v.capability===capability);return override?.allowed??true;});
}

/* Board f25224d0 (Reward Desk v42 menu). Pure; packs/rewards/access-policy.ts reads the facts in one statement. */
export type RewardPageFacts={
 review:boolean;analytics:boolean;approvals:boolean;rules:boolean;promotions:boolean;
 historyUpload:boolean;manage:boolean;plans:boolean;pat:boolean;salary:boolean;bonus:boolean;access:boolean;bootstrap:boolean;rolePermissions:boolean;
 setup:boolean;limits:boolean;readiness:boolean;
 /** Boards 3d3b46d4 + 7662ab33: a Rewards configuration editor somewhere opens Cycle readiness › Companies. */
 companies?:boolean;
 /** Stages 2-5: Organisation & route, Data Centre, Approval Matrix and Activity authority. */
 organisation:boolean;dataCentre:boolean;approvalMatrix:boolean;activity:boolean;
 /** Board ab2ec873: Off-Cycle, Budget and Eligibility & dates, each also narrowed by its own Role permissions row
  *  (packs/rewards/page-rows.ts), as Activity and Data Centre are. */
 offcycle:boolean;budget:boolean;eligibility:boolean;
 /** Boards 5932fc04 + 8144aa3b: Data Centre › IR / ER cases (app.reward_er_case_allowed: whole-group Group Rewards or
  *  HR Admin, or the Group ER contact). The Group ER contact opens Data Centre for that tab only. */
 erCases?:boolean;
 /** Board 44c00a5d: whole-group Group Rewards, CTRO or HR Admin, or a group administrator
  *  (app.reward_full_config_admin()): every Configuration line the viewer may open is in the menu. */
 fullConfig?:boolean;
 /** Board f25224d0: the v42 seats the viewer holds anywhere (constant cost, no per-unit call). */
 seatGr:boolean;seatCtro:boolean;seatEc:boolean;seatPbp:boolean;seatPayroll:boolean;seatReviewer:boolean;hrAdmin:boolean;
};
/** The pages the viewer may open. The Promotions view of Approvals also uses it as its guard. Old addresses that now
 *  redirect (Promotion nominations, PAT Inputs, Review Set-up, the library pages) stay listed: their own pages and the
 *  tests of their authority still read them. All reviews is gone (board ab2ec873): its address opens Approvals. */
export function rewardPageDestinations(pages:RewardPageFacts|null){
  if (!pages) return [];
  return [
    ...(pages.review ? ['/rewards'] : []),
    // Board ab2ec873: Budget and Off-Cycle follow their own rows (budget.view, offcycle.view).
    ...(pages.budget ? ['/rewards/budget'] : []),
    ...(pages.offcycle ? ['/rewards/offcycle'] : []),
    ...(pages.analytics ? ['/rewards/analytics'] : []),
    ...(pages.approvals ? ['/rewards/approvals'] : []),
    ...(pages.rules ? ['/rewards/rules'] : []),
    ...(pages.promotions ? ['/rewards/promotions'] : []),
    // Board db14e49c: each configuration page also follows its Role permissions row.
    ...(pages.plans ? ['/admin/rewards/review-plans'] : []),
    ...(pages.historyUpload ? ['/rewards/history-upload'] : []),
    ...(pages.salary ? ['/admin/rewards/salary-structures'] : []),
    ...(pages.bonus ? ['/admin/rewards/bonus-matrices'] : []),
    ...(pages.pat ? ['/admin/rewards/pat-inputs'] : []),
    ...(pages.limits ? ['/admin/rewards/limit-controls'] : []),
    ...(pages.setup ? ['/admin/rewards/review-setup'] : []),
    ...(pages.readiness || pages.companies ? ['/admin/rewards/cycle-readiness'] : []),
    ...(pages.organisation ? ['/admin/rewards/organisation'] : []),
    // Board ab2ec873: Eligibility & dates follows its own row (eligibility.manage), split from Organisation & route.
    ...(pages.eligibility ? ['/admin/rewards/eligibility'] : []),
    ...(pages.dataCentre || pages.erCases ? ['/admin/rewards/data-centre'] : []),
    ...(pages.bonus || pages.salary ? ['/admin/rewards/matrices'] : []),
    ...(pages.limits ? ['/admin/rewards/budgets-limits', '/admin/rewards/exemptions'] : []),
    ...(pages.approvalMatrix ? ['/admin/rewards/approval-matrix'] : []),
    ...(pages.activity ? ['/rewards/activity'] : []),
    ...(pages.manage || pages.salary || pages.bonus || pages.pat ? ['/admin/rewards/change-log'] : []),
    ...(pages.access || pages.bootstrap || pages.rolePermissions ? ['/admin/rewards/access'] : []),
  ];
}

/** Board f25224d0 (Reward Desk v42): the menu lines and Quick actions entries, cut by v42's seats from the pages the
 * viewer may open. Pure, so the per-role inventory test checks it without a database.
 *  Managing rewards: Company CEO and BU CEO see Home, Off-Cycle, Analytics; Group Rewards, CTRO and Executive Chairman
 *  add Approvals and Activity; the PBP team sees the same five (its access is already view only); Payroll sees Home,
 *  Approvals, Activity. Configuration: Group Rewards sees every line it may open; CTRO, Executive Chairman and the PBP
 *  team see Rules only. A company-scoped HR administrator (not a v42 seat) keeps the configuration pages it edits.
 *  Board 44c00a5d: the full set-up authority (whole-group Group Rewards, CTRO or HR Admin, or a group administrator)
 *  sees every Configuration line it may open.
 *  Budget (Quick actions only) is offered to Group Rewards, CTRO, Executive Chairman and the PBP team.
 *  A line never appears for a page the viewer cannot open: every entry must also be in rewardPageDestinations. */
export function rewardMenuFromFacts(pages:RewardPageFacts|null){
  if (!pages) return [];
  const can=new Set(rewardPageDestinations(pages));
  const route=pages.seatGr||pages.seatCtro||pages.seatEc;
  const reviewer=pages.seatReviewer||route||pages.seatPbp;
  // Board 44c00a5d: Configuration follows the full set-up authority (whole-group Group Rewards, CTRO or HR Admin, or a
  // group administrator); a company-scoped HR Admin keeps the configuration pages it edits (companies), as before.
  const configuration=pages.seatGr||!!pages.fullConfig||(pages.hrAdmin&&!!pages.companies);
  const lines:[string,boolean][]=[
    ['/rewards',true],
    ['/rewards/approvals',route||pages.seatPbp||pages.seatPayroll],
    ['/rewards/offcycle',reviewer],
    ['/rewards/analytics',reviewer],
    ['/rewards/activity',route||pages.seatPbp||pages.seatPayroll||!!pages.erCases],
    // Boards 3d3b46d4 + 7662ab33: CTRO and HR Admin open companies they configure from Cycle readiness › Companies.
    ['/admin/rewards/cycle-readiness',pages.seatGr||!!pages.fullConfig||(!!pages.companies&&(pages.seatCtro||pages.hrAdmin))],
    ['/admin/rewards/organisation',configuration],
    ['/admin/rewards/data-centre',configuration||!!pages.erCases],
    ['/rewards/rules',route||pages.seatPbp],
    ['/admin/rewards/matrices',configuration],
    ['/admin/rewards/budgets-limits',configuration],
    ['/admin/rewards/eligibility',configuration],
    ['/admin/rewards/exemptions',configuration],
    ['/admin/rewards/approval-matrix',configuration],
    ['/admin/rewards/access',configuration||pages.bootstrap],
    // Quick actions only. Board ab2ec873: All reviews, Promotion nominations, PAT Inputs and Review Set-up are no
    // longer offered (their addresses open Approvals › List, Approvals › Promotions, Organisation & route's PAT
    // subpage and Cycle readiness); Reward history upload stays as a shortcut into Data Centre.
    ['/rewards/budget',route||pages.seatPbp],
    ['/rewards/history-upload',configuration&&pages.dataCentre],
  ];
  return lines.filter(([href,shown])=>shown&&can.has(href)).map(([href])=>href);
}
