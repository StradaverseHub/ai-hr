/** AI-native rebuild, slice S4 — the subject declarations the runner checks by (core/agent-run/subjects.ts; ADR
 * 2026-12-14, S4 addendum, section 7, and the runner review of 15 December 2026, blocker 1). No database.
 *
 * The build fails when a contract an agent skill may use:
 *  - has no subject declaration (it is then never offered: skillUse and the grant skip it, checked here too);
 *  - has an input or output field, at any depth, that is a record id or is named for a subject (…Id, …Ids) and that its
 *    declaration does not classify (a subject of a kind, or not a subject, with the reason);
 *  - has a declaration naming a field the contract no longer has;
 *  - ties the rows it returns by its output through a field the runner cannot read (disclosed `never`), or by its input
 *    with no input subject.
 * And the runner's readers: a subject held by its output classes is read (the blocker), a declared "not a subject" is
 * not, and a subject field holding anything but a record id is named as nobody's record. */
import {describe,expect,it} from 'vitest';
import {z} from 'zod';
import {AGENTS,AGENT_SUBJECTS,inputSubjects,outputSubjectsOf,skillUse,subjectDeclaration,type SubjectDeclaration} from '../core/agent-run';
import {kindByName,namedSubjects,plainStrings} from '../core/agent-run/subjects';
import type {SemanticField} from '../core/semantic-model/types';
import {applyOutputClasses,toolByName,type ToolContract} from '../core/tool-contract';
import '../packs/register-tools';

const ID_NAME=/(?:^id|Id|Ids)$/;
const contract=(name:string):ToolContract=>{const found=toolByName(name);if(!found)throw Error('no contract named '+name);return found;};
type Leaf=Readonly<{path:string;id:boolean}>;
/** Every leaf of an input's JSON Schema with its dotted path (array items walked through), and whether it is a record id. */
function inputLeaves(input:z.ZodType):Leaf[]{
 const root=JSON.parse(JSON.stringify(z.toJSONSchema(input,{target:'draft-07',io:'input',unrepresentable:'throw',cycles:'throw',reused:'inline'})));
 const out:Leaf[]=[];
 const visit=(node:Record<string,unknown>,path:string)=>{
  for(const key of ['anyOf','oneOf','allOf'])if(Array.isArray(node[key]))for(const branch of node[key] as Record<string,unknown>[])visit(branch,path);
  if(node.type==='object'&&node.properties&&typeof node.properties==='object'){
   for(const [key,child] of Object.entries(node.properties as Record<string,Record<string,unknown>>))visit(child,path?path+'.'+key:key);
   return;
  }
  if(node.type==='array'&&node.items&&typeof node.items==='object'){visit(node.items as Record<string,unknown>,path);return;}
  const format=typeof node.format==='string'?node.format:'';
  if(path)out.push({path,id:format==='uuid'||format==='guid'||ID_NAME.test(path.split('.').at(-1)??'')});
 };
 visit(root,'');
 return out;
}
/** Every output field with its dotted path, its type and its disclosure class (nested `of` walked through). */
function outputFields(fields:readonly SemanticField[],prefix=''):Readonly<{path:string;field:SemanticField}>[]{
 return fields.flatMap(field=>{
  const path=prefix?prefix+'.'+field.name:field.name;
  return [{path,field},...(field.of?outputFields(field.of,path):[])];
 });
}
/** What is wrong with one contract's declaration (empty: nothing). */
function problems(found:ToolContract,declaration:SubjectDeclaration|undefined):string[]{
 if(!declaration)return ['no subject declaration'];
 const wrong:string[]=[];
 const inputs=inputLeaves(found.input),outputs=outputFields(found.output.fields);
 for(const leaf of inputs)if((leaf.id||kindByName(leaf.path.split('.').at(-1)??''))&&!declaration.input[leaf.path])wrong.push('input '+leaf.path+' undeclared');
 for(const path of Object.keys(declaration.input))if(!inputs.some(leaf=>leaf.path===path))wrong.push('input '+path+' declared but not in the contract');
 for(const {path,field} of outputs)
  if((field.type==='id'||kindByName(field.name))&&!declaration.output[path])wrong.push('output '+path+' undeclared');
 for(const path of Object.keys(declaration.output))if(!outputs.some(entry=>entry.path===path))wrong.push('output '+path+' declared but not in the contract');
 const inputSubject=Object.values(declaration.input).some(field=>'subject' in field);
 const outputSubject=Object.entries(declaration.output).filter(([,field])=>'subject' in field);
 if(declaration.rows.by==='input'&&!inputSubject)wrong.push('rows tied by an input with no input subject');
 if(declaration.rows.by==='output'){
  if(!outputSubject.length)wrong.push('rows tied by an output with no output subject');
  for(const [path] of outputSubject)
   if(outputs.find(entry=>entry.path===path)?.field.disclosure==='never')wrong.push('rows tied by output '+path+', which the runner cannot read');
 }
 if(!declaration.rows.why.trim())wrong.push('rows tie gives no reason');
 for(const [path,field] of [...Object.entries(declaration.input),...Object.entries(declaration.output)])
  if('not' in field&&!field.not.trim())wrong.push(path+' is declared not a subject with no reason');
 return wrong;
}

describe('subject declarations of every contract an agent skill may use',()=>{
 const used=AGENTS.flatMap(agent=>agent.skills.flatMap(skill=>[...skill.reads,...skill.previews,...skill.changes].map(name=>({skill,name}))));
 it('names every contract a skill declares, and each is declared (or never offered)',()=>{
  expect(used.length).toBeGreaterThan(0);
  for(const {skill,name} of used){
   const found=contract(name);
   const wrong=problems(found,subjectDeclaration(name));
   expect(wrong,name).toEqual([]);
   expect(skillUse(skill,name),name).not.toBeNull();
  }
  // No declaration outlives its contract or names one no skill uses.
  for(const name of Object.keys(AGENT_SUBJECTS))expect(used.some(entry=>entry.name===name),name).toBe(true);
 });
 it('fails a contract shaped like leave.own_credit_history: rows for every employment, no field ties them to a company',()=>{
  const history=contract('leave.own_credit_history');
  expect(problems(history,undefined)).toEqual(['no subject declaration']);
  // Declared as tied by its input: it has no input subject. Declared as tied by its output: the only record ids it
  // returns are `never`, which the runner cannot read, and none is named for a subject.
  expect(problems(history,{input:{},output:{},rows:{by:'input',why:'fictional'}})).toContain('rows tied by an input with no input subject');
  const byOutput=problems(history,{input:{},output:{},rows:{by:'output',why:'fictional'}});
  expect(byOutput).toContain('rows tied by an output with no output subject');
  expect(byOutput).toEqual(expect.arrayContaining(['output lineId undeclared','output requestId undeclared','output credit.usage.leaveRequestId undeclared']));
  for(const skill of AGENTS.flatMap(agent=>agent.skills))expect(skillUse(skill,'leave.own_credit_history')).toBeNull();
 });
 it('reads a subject its output classes hold, skips a declared non-subject, and names a malformed subject as nobody\'s',()=>{
  const employmentId='1b4e28ba-2fa1-4d3b-a3f5-ef19b5a7633b',requestId='6f1c2a7e-9b3d-4c8a-8e2f-0d5b7a9c1e34';
  const declared:readonly SemanticField[]=[
   {name:'employmentId',type:'id',disclosure:'full',meaning:'Record id of the employment.'},
   {name:'leaveTypeId',type:'id',disclosure:'full',meaning:'Record id of the leave type.'},
   {name:'rows',type:'list',disclosure:'full',meaning:'Rows.',of:[{name:'leaveRequestId',type:'id',disclosure:'full',meaning:'Record id.'}]},
  ];
  const classified=applyOutputClasses({shape:'object',audience:'self',fields:declared},
   {employmentId,leaveTypeId:'2c9d4e6f-8a1b-4c3d-9e5f-7a6b8c0d1e2f',rows:[{leaveRequestId:requestId}]});
  // An id disclosed `full` is held (its value is not what `full` declares for an id): the runner reads it anyway.
  expect(classified.held).toEqual(expect.arrayContaining(['employmentId']));
  const found=outputSubjectsOf('fictional.undeclared',classified.value);
  expect(found).toEqual(expect.arrayContaining([{kind:'employment',id:employmentId},{kind:'leave_request',id:requestId}]));
  expect(found).toHaveLength(2);
  // A declared "not a subject" is not read, and a subject field holding no record id is named as nobody's record.
  expect(namedSubjects({leaveTypeId:{not:'a leave type'}},plainStrings({leaveTypeId:employmentId}))).toEqual([]);
  expect(inputSubjects('leave.balance',{employmentId:'me'})).toEqual([{kind:'employment',id:'00000000-0000-0000-0000-000000000000'}]);
  expect(inputSubjects('leave.request_cancellation',{leaveRequestId:requestId.toUpperCase(),cancelDates:['2027-01-04']}))
   .toEqual([{kind:'leave_request',id:requestId}]);
  expect(inputSubjects('leave.apply',{employmentId,leaveTypeId:requestId,startDate:'2027-01-04',endDate:'2027-01-04'}))
   .toEqual([{kind:'employment',id:employmentId}]);
 });
});
