import {describe,expect,it} from 'vitest';
import {declaredApplicationNavigationCatalogue,declaredNavigationCatalogue} from '../lib/navigation/catalogue';
import {MODULE_SUBMENU_REGISTRIES} from '../lib/navigation/module-submenus';
import {CENTRE_TABS,CENTRE_SECTIONS} from '../lib/ai-centre/centre-nav';
import {SECURITY_PAGES} from '../lib/security-center-navigation';
import {PERFORMANCE_AREA_TABS} from '../packs/performance/onehr/tab-model';
describe('composed application navigation declarations, not permission or execution proof',()=>{
 it('preserves every existing shell identity and composes published owner references',()=>{
  const app=declaredApplicationNavigationCatalogue(),shell=declaredNavigationCatalogue();
  // The combined inventory contains 232 durable identities (board 0364a272 adds Organisation names; board a9cfdca9 adds Role / User Groups as a shell row and a submenu;
  // board 6c833a14 adds Payroll Exclusion; board 8fa0a31d retired the duplicate Security Center overview row; board f25224d0's
  // Reward Desk v42 menu has 15 Rewards lines, as there were before), including Contract and Offboarding postings, Recruitment and employee referrals.
  // Board a8305c22 adds Search Error ID as a shell row and a submenu (+2); board 0364a272 adds Organisation names (+1).
  // Board 773bab8f adds Support Tickets' three rows: My Tickets, Submit a Ticket and the Support Desk (+3).
  // Board 67ecc50f retires the Leave Data Import rail row (-1); board 60c7dca0 adds Leave › HR Request on Behalf and Approve on Behalf (+2).
  // Board 73772a36 (revision 3) adds Leave Management as a Leave > HR rail row (+1): it left the Settings cards.
  // Board 6e7d2d2f adds Payroll › Transaction Submission as a shell row (+1): 237.
  // Board a7d320fa adds the Overtime tab of Statutory Configuration as a submenu (+1): 238.
  // AI-native rebuild P1-4 adds AI Centre > Operations > Teams as a submenu (+1): 239.
  // Board 6e7d2d2f revision 2 adds Payroll › My Payroll Transaction Submission as a shell row (+1): 240.
  // Board c507f512 retires Leave Request Status and Replacement Credit Details: their lists are on Leave Request and
  // Replacement Credit Request (-2): 238.
  // Board 4972accf adds System Settings › API Builder as a shell row (+1): 239.
  // Owner, 27 December 2026: Loops and Payroll cycle are part of Teams, so the two sections and Payroll cycle's own four
  // pages leave the menu (-6): 233.
  // Owner, 27 December 2026: AI settings is one page, so Workers, Setup, Spend and Build list leave the menu (-4): 229.
  // Same day: Record readiness is a row of People and Policies a tab of the Knowledge Base (+3); Policies, How it works and
  // Record readiness leave the AI Centre (-3): 229.
  // Board c7655244 adds Leave › Approval Status as a shell row (+1): 230.
  // Board 40efe4ea adds Leave › HR › Application Status as a shell row (+1): 231.
  // Board 07c1e459, 28 December 2026: My private cases leaves the menu for everyone (-1): 230.
  // Board ff39792c adds Leave › Leave Calendar as a shell row (+1): 231.
  // Board 77cc26d7 adds Attendance › Attendance Payroll Results as a shell row (+1): 232.
  // Board 0c66303a removes Leave › HR › Employee Leave Inquiry: its shell row and its two tabs (-3): 229.
  expect(app.issues).toEqual([]);expect(app.declarations).toHaveLength(229);
  expect(app.declarations.slice(0,shell.declarations.length)).toEqual(shell.declarations);
  // Board 8fa0a31d: the overview row's binding is retired; the moved Security Center rows keep their identities, in the
  // revision-2 menu order.
  expect(app.declarations.some(row=>row.id==='shell.securityCenter')).toBe(false);
  expect(app.declarations.some(row=>row.id==='shell.leaveDataImport')).toBe(false);
  for(const id of ['shell.leaveHistory','shell.leaveCreditDetails','shell.employeeLeaveInquiry','submenu.leaveInquiry.balances','submenu.leaveInquiry.records'])expect(app.declarations.some(row=>row.id===id),id).toBe(false);
  expect(app.declarations.find(row=>row.id==='shell.leaveManagement')).toMatchObject({sourceOwner:'packs/leave/index.ts',sourceKey:'shell-slot:leaveManagement',declaredHref:'/admin/leave-config/leave-management'});
  expect(app.declarations.filter(row=>row.sourceOwner==='lib/security-center-navigation.ts'&&row.id.startsWith('shell.')).map(row=>row.id)).toEqual([
   'shell.securityPermissions','shell.rolesUserGroups','shell.passwordPolicy','shell.users','shell.functionAccess','shell.createLogin','shell.inviteUser','shell.searchErrorId',
  ]);
  expect(app.declarations.find(row=>row.id==='shell.contractPersonnelPostings')).toMatchObject({sourceOwner:'lib/navigation/shell-inventory.ts',sourceKey:'shell-slot:contractPersonnelPostings',declaredHref:'/lifecycle/contracts/postings'});
  expect(app.declarations.find(row=>row.id==='shell.offboardingPostings')).toMatchObject({sourceOwner:'lib/navigation/shell-inventory.ts',sourceKey:'shell-slot:offboardingPostings',declaredHref:'/lifecycle/offboarding/postings'});
  expect(app.declarations.find(row=>row.id==='shell.recruitment')).toMatchObject({sourceOwner:'packs/recruitment/index.ts',sourceKey:'shell-slot:recruitment',declaredHref:'/recruitment'});
  expect(app.declarations.find(row=>row.id==='shell.myReferrals')).toMatchObject({sourceOwner:'lib/navigation/shell-inventory.ts',sourceKey:'shell-slot:myReferrals',declaredHref:'/me/referrals'});
  const sources:object[]=[...CENTRE_TABS,...Object.values(CENTRE_SECTIONS).flat(),...SECURITY_PAGES,...PERFORMANCE_AREA_TABS];
  for(const registry of MODULE_SUBMENU_REGISTRIES)sources.push(...registry.items);
  expect(app.declarations.find(row=>row.id==='shell.myPayrollTransactionSubmission')).toMatchObject({declaredHref:'/payroll/my-transaction-submission'});
  expect(app.declarations.find(row=>row.id==='shell.payrollTransactionSubmission')).toMatchObject({declaredHref:'/payroll/transaction-submission'});
  expect(app.declarations.find(row=>row.id==='shell.recordReadiness')).toMatchObject({sourceKey:'shell-slot:recordReadiness',declaredHref:'/control-tower/readiness'});
  expect(app.declarations.filter(row=>row.id.startsWith('submenu.knowledgeBase.')).map(row=>row.declaredHref)).toEqual(['/knowledge-base','/policies']);
  expect(app.declarations.filter(row=>row.id.startsWith('submenu.aiCentre.')).map(row=>row.id)).toEqual(['submenu.aiCentre.ask','submenu.aiCentre.operations','submenu.aiCentre.insights','submenu.aiCentre.administration','submenu.aiCentre.teams','submenu.aiCentre.exceptions']);
  expect(sources).toHaveLength(50);
  for(const descriptor of sources)expect(app.declarations.filter(row=>row.descriptor===descriptor)).toHaveLength(1);
  expect(new Set(app.declarations.map(row=>row.id)).size).toBe(229);
  expect(new Set(app.declarations.map(row=>row.sourceKey)).size).toBe(229);
  // Board f25224d0 (Reward Desk v42): the menu's own lines; earlier rows became owned subpaths and Quick actions entries.
  expect(app.declarations.find(row=>row.id==='shell.rewardDeskHome')).toMatchObject({
   sourceOwner:'packs/rewards/index.ts',sourceKey:'shell-slot:rewardDeskHome',declaredHref:'/rewards',
  });
  expect(app.declarations.find(row=>row.id==='shell.rewardDeskCycleReadiness')).toMatchObject({sourceKey:'shell-slot:rewardDeskCycleReadiness',declaredHref:'/admin/rewards/cycle-readiness'});
  expect(app.declarations.find(row=>row.id==='shell.rewardDeskOrganisation')).toMatchObject({sourceKey:'shell-slot:rewardDeskOrganisation',declaredHref:'/admin/rewards/organisation'});
  expect(app.declarations.find(row=>row.id==='shell.rewardDeskDataCentre')).toMatchObject({sourceKey:'shell-slot:rewardDeskDataCentre',declaredHref:'/admin/rewards/data-centre'});
  expect(app.declarations.some(row=>row.id==='shell.rewardsAllReviews'||row.id==='shell.rewardsPromotions'||row.id==='shell.rewardsHistoryUpload')).toBe(false);
  expect(app.declarations.some(row=>row.id==='shell.rewardsReviewCycles'||row.id.startsWith('submenu.rewards.'))).toBe(false);
 });
 it('names the actual static-tab renderers while retaining their native policy owners',()=>{
  const app=declaredApplicationNavigationCatalogue();
  for(const registry of MODULE_SUBMENU_REGISTRIES)for(const descriptor of registry.items){
   const row=app.declarations.find(row=>row.id===descriptor.id)!;
   expect(row.descriptor).toBe(descriptor);expect(row.navigationHref).toBe(descriptor.href);
   expect(row.sourceOwner).toBe('lib/navigation/module-submenus.ts');expect(row.rendererOwner).toBe(registry.rendererOwner);
  }
  expect(app.declarations.find(row=>row.id==='submenu.holidays.groups')?.placement).toBeDefined();
 });
 it('refuses a new published key without an explicit reviewed durable identity',()=>{
  const tabs=CENTRE_TABS as unknown as {key:string;href:string}[];
  tabs.push({key:'unreviewed-automatic-id',href:'/ai-centre/unreviewed'});
  try{expect(declaredApplicationNavigationCatalogue().issues).toContainEqual({code:'unmapped-submenu-declaration',detail:'ai/tab/unreviewed-automatic-id'});}
  finally{tabs.pop();}
 });
 it('does not call the Performance visibility gates while inventorying declarations',()=>{
  const tab=PERFORMANCE_AREA_TABS[0],original=tab.gate;
  Object.assign(tab,{gate:()=>{throw Error('A metadata inventory cannot resolve permission');}});
  try{expect(declaredApplicationNavigationCatalogue().issues).toEqual([]);}finally{Object.assign(tab,{gate:original});}
 });
});
