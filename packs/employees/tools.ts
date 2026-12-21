/**
 * The Employees pack's tool contracts (AI-native rebuild, phase 2 slice P2-1 — docs/adr/2026-12-14-ai-native-rebuild.md).
 *
 * One read: the documents kept on one employee's record, as Personnel › an employee › Documents lists them. Titles and
 * categories can point at health or family, so each goes through the harness's sensitive-label screen; what a person
 * typed as a description, the file name and the file itself are never offered. Opening a file is a person's: it is
 * audited as a download (PDPA) and stays on the Documents tab.
 *
 * Row security would answer "no documents" for an employee the caller cannot see, so the contract first reads the
 * employment as the caller and refuses when it is not there.
 *
 * Every change (upload, rename, replace, delete) stays on the pending list until the chat prepares it as a card and an
 * agent is declared for it: the Employee service team's slice does both.
 *
 * Server-only, like `./service`; packs/register-tools.ts is the one importer.
 */
import {eq} from 'drizzle-orm';
import {z} from 'zod';
import {withTenant,type SessionContext} from '../../db/client';
import {employment} from '../../db/schema';
import {defineTool,registerPackTools,type ToolContract,type ToolField,type ToolInternalRule} from '../../core/tool-contract';
import type {DisclosureClass,FieldType} from '../../core/semantic-model/types';
import {listEmployeeDocuments} from './service';

const f=(name:string,type:FieldType,disclosure:DisclosureClass,meaning:string,extra:Partial<Pick<ToolField,'values'|'of'|'screen'>>={}):ToolField=>
 ({name,type,disclosure,meaning,...extra});

/** The caller cannot see the employment: the read would otherwise answer "no documents". */
export class EmployeeNotVisible extends Error{constructor(){super('Employee not found (or not visible).');this.name='EmployeeNotVisible';}}
async function visibleEmployment(ctx:SessionContext,employmentId:string):Promise<string>{
 const id=employmentId.toLowerCase();
 const [row]=await withTenant(ctx,tx=>tx.select({id:employment.id}).from(employment).where(eq(employment.id,id)).limit(1));
 if(!row)throw new EmployeeNotVisible();
 return row.id;
}

const documents=defineTool({
 name:'employees.documents',pack:'employees',effect:'read',
 purpose:'The documents kept on one employee\'s record, newest first: each one\'s title, category, type, size and who added or last changed it. No file contents.',
 owner:'packs/employees/service.ts#listEmployeeDocuments',ownerFunction:listEmployeeDocuments,
 input:z.strictObject({employmentId:z.guid()}),
 call:async(owner,ctx,input)=>owner(ctx,await visibleEmployment(ctx,input.employmentId)),
 output:{shape:'list',audience:'visible_scope',fields:[
  f('id','id','never','Record id of the document.'),f('employmentId','id','never','Record id of the employment.'),
  f('title','label','minimum','The document\'s title.',{screen:'sensitive_label'}),
  f('category','label','minimum','The category an administrator gave it.',{screen:'sensitive_label'}),
  f('description','text','never','Free text an administrator typed.'),f('fileName','text','never','The uploaded file\'s name.'),
  f('mimeType','code','full','The file type.'),f('sizeBytes','integer','full','The file size in bytes.'),
  f('uploadedBy','name','minimum','Who added it.'),f('uploadedAt','datetime','minimum','When it was added.'),
  f('updatedBy','name','minimum','Who last changed it.'),f('updatedAt','datetime','minimum','When it was last changed.')]},
 refusals:[{code:'subject_not_authorised',when:error=>error instanceof EmployeeNotVisible}],
});

export const EMPLOYEES_TOOLS:readonly ToolContract[]=Object.freeze([documents]);

/** Facade functions that are not tools, by name with the reason (see LEAVE_TOOL_INTERNAL): there is no pattern form. */
export const EMPLOYEES_TOOL_INTERNAL:readonly ToolInternalRule[]=Object.freeze([
 {reason:'A composition variant: it runs only inside a transaction its caller already holds, so no tool call can run it on its own.',names:[
  'employeeDocumentMetadataSubjectTx','fileAcceptedContractDocumentTx','fileLetterArtifactTx','prepareEmployeeDocumentMetadataTx']},
 {reason:'A pure check or clean-up the document forms share; it reads and changes no record.',names:['normalizeEmployeeDocumentMetadata','resolveDocumentUpload']},
 {reason:'Opens a document\'s file: a person opens it on the Documents tab, where the download is audited. No file is given to a model.',names:['getEmployeeDocument']},
]);

registerPackTools({pack:'employees',contracts:EMPLOYEES_TOOLS,internal:EMPLOYEES_TOOL_INTERNAL});
