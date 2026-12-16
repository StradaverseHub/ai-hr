/** AI-native rebuild, slice S4 — whose records each agent-offered contract names (docs/adr/2026-12-14-ai-native-rebuild.md,
 * S4 addendum, "Declared subjects", and the runner review of 15 December 2026, blocker 1).
 *
 * Visibility that is not a grant (the grantor's own records, line-manager reach) can cross companies, so the runner
 * checks subjects on the way in and on the way out, by these declarations:
 *  - input: every input field, at any depth, that is a record id or names a subject. A subject field's value must be
 *    one of the grantor's own records in the run's company (an employment, a leave request or a leave cancellation,
 *    each resolved to its employment in one statement) before anything runs;
 *  - output: the same for output fields;
 *  - rows: how the rows a read or a preview returns are tied to the run's company. 'input': the owner answers only
 *    about the subjects its input names, which the runner has already checked. 'output': every row names its subjects
 *    in declared output fields the runner can read (held is read, `never` is not), checked before the planner sees it.
 *
 * Fail closed: a contract with no declaration here is not offered to agent runs (skillUse, ./agents.ts), and
 * test/agent-run-subjects.test.ts fails the build for an undeclared id or subject-named field at any depth, a
 * declaration naming a field the contract no longer has, a read tied by its output through a field the runner cannot
 * read, or one tied by its input with no input subject. This lives here, not in the semantic model, so the
 * provider-data closure is unchanged. */
export type SubjectKind='employment'|'leave_request'|'leave_cancellation';
export const SUBJECT_KINDS:readonly SubjectKind[]=Object.freeze(['employment','leave_request','leave_cancellation']);
/** A declared field: a subject of a kind, or not a subject, with the reason. */
export type SubjectField=Readonly<{subject:SubjectKind}>|Readonly<{not:string}>;
export type SubjectDeclaration=Readonly<{
 /** Dotted paths (list items are walked through) of input fields. */
 input:Readonly<Record<string,SubjectField>>;
 /** Dotted paths of output fields. */
 output:Readonly<Record<string,SubjectField>>;
 rows:Readonly<{by:'input'|'output';why:string}>;
}>;

const LEAVE_TYPE:SubjectField=Object.freeze({not:'a leave type: the company\'s configuration, not a person\'s record'});
const employment:SubjectField=Object.freeze({subject:'employment'});
const leaveRequest:SubjectField=Object.freeze({subject:'leave_request'});
const CHANGE_RESULT='a change\'s own result: never sent to the planner, which reads codes only';

export const AGENT_SUBJECTS:Readonly<Record<string,SubjectDeclaration>>=Object.freeze({
 'leave.balance':Object.freeze({input:Object.freeze({employmentId:employment}),output:Object.freeze({leaveTypeId:LEAVE_TYPE}),
  rows:Object.freeze({by:'input',why:'myCurrentLeaveCards answers for the one employment its input names'})}),
 'leave.preview_application':Object.freeze({input:Object.freeze({employmentId:employment,leaveTypeId:LEAVE_TYPE}),output:Object.freeze({}),
  rows:Object.freeze({by:'input',why:'previewLeaveDeduction measures an application for the one employment its input names'})}),
 'leave.apply':Object.freeze({input:Object.freeze({employmentId:employment,leaveTypeId:LEAVE_TYPE}),
  output:Object.freeze({leaveRequestId:leaveRequest,submittedEventId:Object.freeze({not:'the event the change itself wrote'}),
   parentGroupId:Object.freeze({not:'groups the requests this change made, which are the employment\'s own'}),'children.id':leaveRequest}),
  rows:Object.freeze({by:'input',why:CHANGE_RESULT})}),
 'leave.cancel_own_request':Object.freeze({input:Object.freeze({leaveRequestId:leaveRequest}),output:Object.freeze({}),
  rows:Object.freeze({by:'input',why:CHANGE_RESULT})}),
 'leave.edit_own_request':Object.freeze({input:Object.freeze({leaveRequestId:leaveRequest}),output:Object.freeze({leaveRequestId:leaveRequest}),
  rows:Object.freeze({by:'input',why:CHANGE_RESULT})}),
 'leave.request_cancellation':Object.freeze({input:Object.freeze({leaveRequestId:leaveRequest}),
  output:Object.freeze({cancellationRequestId:Object.freeze({subject:'leave_cancellation'})}),rows:Object.freeze({by:'input',why:CHANGE_RESULT})}),
});

export function subjectDeclaration(contract:string):SubjectDeclaration|undefined{
 return Object.prototype.hasOwnProperty.call(AGENT_SUBJECTS,contract)?AGENT_SUBJECTS[contract]:undefined;
}

export type NamedSubject=Readonly<{kind:SubjectKind;id:string}>;
const GUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A field name that names a subject whatever its declaration says (defence in depth on the way out). */
const SUBJECT_NAME=/(?:employmentIds?|RequestIds?)$/i;
export function kindByName(key:string):SubjectKind|null{
 if(/employmentIds?$/i.test(key))return 'employment';
 if(/cancellationRequestIds?$/i.test(key))return 'leave_cancellation';
 if(SUBJECT_NAME.test(key))return 'leave_request';
 return null;
}

/** Every string a plain value holds, with its dotted path (list items walked through; at most 32 levels). */
export function plainStrings(value:unknown):readonly Readonly<{path:string;value:string}>[]{
 const out:{path:string;value:string}[]=[];
 const visit=(node:unknown,path:string,depth:number)=>{
  if(depth>32)return;
  if(Array.isArray(node)){for(const item of node)visit(item,path,depth+1);return;}
  if(typeof node==='string'){if(path)out.push({path,value:node});return;}
  if(typeof node==='object'&&node!==null&&Object.getPrototypeOf(node)===Object.prototype)
   for(const [key,child] of Object.entries(node))visit(child,path?path+'.'+key:key,depth+1);
 };
 visit(value,'',0);
 return out;
}

/** The subjects at (path, value) pairs of an input or an output: a declared subject field by its kind, and any field
 * whose name names a subject and that is not declared "not a subject", by the kind its name gives. Each once. */
export function namedSubjects(fields:Readonly<Record<string,SubjectField>>,values:readonly Readonly<{path:string;value:string}>[]):NamedSubject[]{
 const out=new Map<string,NamedSubject>();
 for(const {path,value} of values){
  const field=fields[path];
  const kind=field?('subject' in field?field.subject:null):kindByName(path.split('.').at(-1)??'');
  if(!kind)continue;
  // A subject field must hold a record id: anything else could not be checked, so it is named as a value that is
  // nobody's record and fails the check.
  const id=GUID.test(value)?value.toLowerCase():'00000000-0000-0000-0000-000000000000';
  out.set(kind+':'+id,{kind,id});
 }
 return [...out.values()];
}
/** Whether an output path is one the runner reads for subjects. */
export function readsForSubjects(fields:Readonly<Record<string,SubjectField>>,path:string):boolean{
 const field=fields[path];
 return field?'subject' in field:SUBJECT_NAME.test(path.split('.').at(-1)??'');
}
