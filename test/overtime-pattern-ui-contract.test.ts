import {readFileSync,existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {describe,expect,it} from 'vitest';
import {SCREENS} from '../lib/permissions';
import {ATTENDANCE_SETTINGS_CARDS} from '../app/admin/attendance/settings/cards';
import {OVERTIME_SELECTION_FIELDS,OVERTIME_NUMERIC_FIELDS,OVERTIME_ASSIGNMENT_SELECTION_FIELDS} from '../lib/overtime-pattern-model';

const root=resolve(__dirname,'..');
const read=(file:string)=>readFileSync(resolve(root,file),'utf8');
const PAGE='/admin/attendance/settings/overtime-patterns';
const action=read(`app${PAGE}/actions.ts`);
const page=read(`app${PAGE}/page.tsx`);
const workspace=read('components/overtime-patterns/workspace.tsx');

describe('Overtime Patterns uses the existing Attendance access and storage owners',()=>{
 it('has one discoverable guarded workspace under the existing permission identity',()=>{
  expect(ATTENDANCE_SETTINGS_CARDS.filter(card=>card.href===PAGE)).toEqual([{key:'overtimePatterns',href:PAGE}]);
  const owners=SCREENS.filter(screen=>screen.routes.includes(PAGE));
  expect(owners).toHaveLength(1);expect(owners[0].screenKey).toBe('attendancePolicyConfig');expect(owners[0].guard).toBe('requireAdmin');
  expect(page).toContain('await scopedAdmin()');expect(existsSync(resolve(root,`app${PAGE}/loading.tsx`))).toBe(true);
  expect(read('app/admin/attendance/layout.tsx')).toContain("moduleLayout('attendance')");
 });
 it('leaves existing Schedule Group settings and bookmarks in place and links to the new OT owner',()=>{
  const source=read('app/admin/attendance/schedule/group-sections.tsx');
  // 2f803985 — the group's Overtime tab links to its own legacy pattern (or the workspace), and the band
  // editor itself now sits in that pattern's 1. General Settings, saving through the same Schedule Group writer.
  expect(source).toContain(`${PAGE}?pattern=${'$'}{legacyPatternId}`);expect(source).toContain(`'${PAGE}'`);
  expect(source).not.toContain('saveScheduleGroupOvertimeAction');expect(source).toContain('saveScheduleGroupAttendanceAction');
  const bands=read(`app${PAGE}/legacy-bands.tsx`);
  expect(bands).toContain('submitAction={saveScheduleGroupOvertimeAction}');expect(bands).toContain('name="returnPattern"');
  expect(page).toContain('<LegacyOvertimeBands');
  expect(existsSync(resolve(root,'app/admin/attendance/schedule/[ruleId]/edit/page.tsx'))).toBe(true);
 });
 it('uses fresh server context for every public operation and never accepts a computed amount for transfer',()=>{
  const names=[...action.matchAll(/export async function (\w+)/g)].map(match=>match[1]);
  // 4197534a: no starter initializer and no free-form assignment writer; activation, edit (new draft), delete and the
  // Eligibility cancel are explicit, each deriving authority from the server session.
  expect(names).toEqual(['saveOvertimeDraftAction','previewOvertimeEligibilityAction','activateOvertimePatternAction','editOvertimePatternAction','deleteOvertimePatternAction','cancelOvertimeAssignmentAction','closeOvertimeAssignmentAction','overtimeChoicesAction','previewOvertimeEmployeeAction','previewOvertimeSampleAction','readOvertimeTransferAction','calculateOvertimeDayAction','transferOvertimePayrollAction','overtimePositionChoicesAction']);
  // New saves keep the app frame: they return the next address instead of revalidating (lib/action-navigation.ts).
  for(const name of ['saveOvertimeDraftAction','activateOvertimePatternAction','editOvertimePatternAction','deleteOvertimePatternAction']){const start=action.indexOf(`export async function ${name}`);const next=action.indexOf('\nexport async function',start+1);expect(action.slice(start,next),name).toContain('navigate:');}
  for(const name of names){const start=action.indexOf(`export async function ${name}`);const next=action.indexOf('\nexport async function',start+1);const body=action.slice(start,next<0?action.length:next);expect(body.length).toBeGreaterThan(100);expect(body,`${name} derives server authority`).toContain('await scopedAdmin()');}
  const transferStart=action.indexOf('export async function transferOvertimePayrollAction');
  const transferEnd=action.indexOf('\nfunction makeSampleInput',transferStart);
  expect(transferStart).toBeGreaterThanOrEqual(0);expect(transferEnd).toBeGreaterThan(transferStart);
  expect(action.slice(transferStart,transferEnd)).toContain('Parameters<typeof transferOvertimePatternToPayroll>[1]');
  expect(action).not.toMatch(/return[^\n]*error\.message/);
  expect(action).not.toMatch(/from ['"][^'"]*(?:db\/client|core\/payroll|packs\/attendance\/overtime-patterns)/);
 });
 it('keeps sample previews nontransferable and derives sample clock placement explicitly',()=>{
  expect(action).toContain("mode:'preview'");expect(action).toContain("owner:'sample'");
  expect(action).toContain('+08:00');expect(action).toContain('while(instant<end)');
  expect(action).not.toContain('new Date(row.from)');
  expect(read('components/overtime-patterns/preview-panel.tsx')).toContain("mode==='employee'&&!disabled&&reviewMatches");
  expect(read('components/overtime-patterns/preview-panel.tsx')).toContain('expectedCalculationId:calculation.id');
  expect(read('components/overtime-patterns/preview-panel.tsx')).toContain('expectedSourceRevision:calculation.sourceRevision');
 });
 it('uses the shared field catalogues instead of a private list or programming editor',()=>{
  const controls=read('components/overtime-patterns/rule-controls.tsx');
  expect(controls).toContain('OVERTIME_SELECTION_FIELDS');expect(controls).toContain('OVERTIME_ASSIGNMENT_SELECTION_FIELDS');expect(controls).toContain('OVERTIME_ASSIGNMENT_CONDITION_TYPES');
  expect(controls).not.toContain('<textarea');expect(controls).not.toMatch(/\beval\s*\(|new Function/);
  expect(workspace).toContain('savedRevision={savedRevision}');
 });
 it('keeps incomplete drafts non-executable while the steps stay freely navigable (4197534a; 24f1f0c9 adds Calculation Rules)',()=>{
  expect(workspace).toContain('validateOvertimePatternDraft(props.version.definition)');
  expect(workspace).toContain("OVERTIME_WORKSPACE_SECTIONS=['basic','eligibility','calculation','preview']");
  // Free navigation: no step gate before moving between tabs.
  expect(workspace).toContain('function moveTab(next:Section) {setSection(next);}');expect(workspace).not.toContain('checkStep(');
  // 67038202: `definition` is the pattern as it is posted, with its Overtime Minute Deduction.
  expect(workspace).toContain('validateOvertimePatternDraft(definition)');
  // Saved values the table cannot express are never rewritten; the lifecycle runs through explicit, audited actions.
  expect(workspace).toContain('definitionToOvertimeSettings(initialDefinition,');expect(workspace).toContain('payItems={setup.payItems} companyIds={companyIds}');
  for(const removed of ['OvertimeRatesSection','OvertimeFormulaSection','OvertimeMappingSection',"t('creationCompany')","t('currency')","t('minorScale')","t('eligibilityBasis')","t('durationAllocation')",'stopOvertimeAction','archiveOvertimeAction','validateOvertimeAction','setCreationCompanyId','saveOvertimeAssignmentAction'])expect(workspace,removed).not.toContain(removed);
  expect(workspace).toContain('const draft:OvertimeEditorDraft={code,name,description,definition,companyIds');
  expect(existsSync(resolve(root,'lib/overtime-pattern-ui-shape.ts'))).toBe(false);
  expect(existsSync(resolve(root,'components/overtime-patterns/starter-initializer.tsx'))).toBe(false);
  expect(page).not.toContain('OvertimeStarterInitializer');
  const controls=read('components/overtime-patterns/rule-controls.tsx');expect(controls).toContain("t('recordedWorkStart')");expect(controls).toContain("t('recordedWorkEnd')");
 });
 it.each(['en','ms','ta','th','vi','zh'])('has every selectable field and section label in %s',locale=>{
  const catalogue=JSON.parse(read(`messages/${locale}.json`));const words=catalogue.overtimePatterns;
  for(const field of [...OVERTIME_SELECTION_FIELDS,...Object.keys(OVERTIME_NUMERIC_FIELDS)])expect(words.fields[field],`${locale} ${field}`).toBeTruthy();
  for(const field of OVERTIME_ASSIGNMENT_SELECTION_FIELDS)expect(words.fields[field]).toBeTruthy();
  for(const step of ['general','eligibility','preview'])expect(words.guided[step]).toBeTruthy();
  expect(words.guided.rates,`${locale} read-only saved rates heading`).toBeTruthy();
  expect(words.guided.draftOnlyNote).toBeTruthy();expect(words.chooseOneCompany).toBeTruthy();
  // 4197534a: every new message exists in every locale with the same ICU placeholders as English.
  const english=JSON.parse(read('messages/en.json')).overtimePatterns;
  const leaves=(value:unknown,prefix=''):[string,string][]=>value&&typeof value==='object'?Object.entries(value as Record<string,unknown>).flatMap(([key,item])=>leaves(item,prefix?prefix+'.'+key:key)):[[prefix,String(value)]];
  const placeholders=(text:string)=>[...new Set([...text.matchAll(/(?<!\b(?:zero|one|two|few|many|other|yes|no|=\d+)\s*)\{(\w+)\s*[,}]/g)].map(match=>match[1]))].sort();
  for(const group of ['settingsTable','eligibilityStep','previewStep','editor','refusal','listing']){
   const mine=new Map(leaves(words[group]));
   for(const [key,text] of leaves(english[group])){expect(mine.get(key),`${locale} ${group}.${key}`).toBeTruthy();expect(placeholders(mine.get(key)??''),`${locale} ${group}.${key} placeholders`).toEqual(placeholders(text));}
  }
  expect(words.status.scheduled).toBeTruthy();expect(english.guided.patternLabel).toBe('Overtime Pattern Code *');
  for(const section of Object.values(words.sections))expect(typeof section==='string'&&section.length>0).toBe(true);
  expect(catalogue.attendanceSettingsHub.overtimePatterns.title).toBe(words.title);
 });
});
