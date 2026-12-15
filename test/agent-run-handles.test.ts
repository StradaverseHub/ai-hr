/** AI-native rebuild, slice S7 — per-run opaque handles (core/agent-run/handles.ts; ADR 2026-12-14, S7 addendum, section
 * 2, and section 14, revision 9). No database.
 *
 *  - the tag is four Crockford base32 characters of sha256(runId + ':' + stepsDone), computed here independently;
 *  - a table issues H1, H2 ... in order, the same record (kind and id, any letter case) the same handle, at most 64;
 *  - resolving: an issued handle of the field's kind is its record; another kind is wrong_handle; this run's earlier
 *    unit's tag is stale_handle; anything else (another run's handle, this tag never issued, a plain string, a number,
 *    nothing) is unknown_handle;
 *  - a decision: a uuid anywhere (dashed or 32 hex, in a value, a key, a name, at any depth) is raw_id before anything
 *    else; then a placeholder anywhere in the input; then each declared input path; undeclared values pass as given;
 *  - the declared input paths are exactly the id fields core/agent-run/subjects.ts declares for each contract. */
import {createHash} from 'node:crypto';
import {describe,expect,it} from 'vitest';
import {AGENT_SUBJECTS} from '../core/agent-run/subjects';
import {AGENT_HANDLE_INPUTS,AgentHandleLimitError,HandleTable,handleInputsOf,handleTag,holdsPlaceholder,holdsRawId,resolveDecision} from '../core/agent-run/handles';
import {HANDLE_MAX_PER_UNIT,HANDLE_PATTERN,RAW_ID_PATTERN} from '../core/agent-run/planner-contract';

const RUN='5b0c3c1e-7a51-4c3f-9d0e-2f1a4b6c8d90',OTHER_RUN='0f9e8d7c-6b5a-4493-8271-605f4e3d2c1b';
const EMPLOYMENT='aaaaaaaa-1111-4111-8111-111111111111',TYPE='bbbbbbbb-2222-4222-8222-222222222222',REQUEST='cccccccc-3333-4333-8333-333333333333';
const CROCKFORD='0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** The tag as the ADR defines it, written out bit by bit (not by the module's own arithmetic). */
function expectedTag(runId:string,stepsDone:number):string{
 const hex=createHash('sha256').update(runId+':'+stepsDone).digest('hex');
 const bits=parseInt(hex.slice(0,8),16).toString(2).padStart(32,'0').slice(0,20);
 return [0,5,10,15].map(at=>CROCKFORD[parseInt(bits.slice(at,at+5),2)]).join('');
}

describe('the tag',()=>{
 it('is four Crockford base32 characters of sha256(runId:stepsDone)',()=>{
  const tags=[0,1,2,3,17].map(done=>handleTag(RUN,done));
  expect(tags).toEqual([0,1,2,3,17].map(done=>expectedTag(RUN,done)));
  for(const tag of tags)expect(tag).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}$/);
  expect(new Set(tags).size).toBe(tags.length);
  expect(handleTag(RUN.toUpperCase(),3)).toBe(handleTag(RUN,3));
  expect(handleTag(OTHER_RUN,0)).toBe(expectedTag(OTHER_RUN,0));
  expect(new HandleTable(RUN,3).tag).toBe(expectedTag(RUN,3));
 });
});

describe('a unit\'s table',()=>{
 it('issues H1, H2 ... in order; the same record the same handle, whatever its letter case',()=>{
  const table=new HandleTable(RUN,2),tag=expectedTag(RUN,2);
  expect(table.issue('employment',EMPLOYMENT)).toBe('H1-'+tag);
  expect(table.issue('leave_type',TYPE)).toBe('H2-'+tag);
  expect(table.issue('leave_type',TYPE.toUpperCase())).toBe('H2-'+tag);
  // The same id as another kind is another record.
  expect(table.issue('leave_request',TYPE)).toBe('H3-'+tag);
  expect(table.size).toBe(3);
  for(const handle of ['H1-'+tag,'H2-'+tag,'H3-'+tag]){expect(handle).toMatch(HANDLE_PATTERN);expect(handle).not.toMatch(RAW_ID_PATTERN);}
  expect(()=>table.issue('employment','not-a-record-id')).toThrow();
  expect(()=>table.issue('person' as never,EMPLOYMENT)).toThrow();
  expect(()=>new HandleTable('not-a-run',0)).toThrow();
  expect(()=>new HandleTable(RUN,-1)).toThrow();
 });
 it('holds at most 64 handles: the 65th record is refused, a known one still answers',()=>{
  const table=new HandleTable(RUN,0);
  const ids=Array.from({length:HANDLE_MAX_PER_UNIT},(_,n)=>'00000000-0000-4000-8000-'+String(n+1).padStart(12,'0'));
  const handles=ids.map(id=>table.issue('leave_type',id));
  expect(handles.at(-1)).toBe('H64-'+table.tag);
  expect(handles.every(handle=>HANDLE_PATTERN.test(handle))).toBe(true);
  expect(()=>table.issue('leave_type',EMPLOYMENT)).toThrow(AgentHandleLimitError);
  expect(table.issue('leave_type',ids[9])).toBe('H10-'+table.tag);
  expect(table.fits([{kind:'leave_type',id:ids[0]}])).toBe(true);
  expect(table.fits([{kind:'leave_type',id:EMPLOYMENT}])).toBe(false);
  // A value that is not a record id is never issued, so it needs no room.
  expect(table.fits([{kind:'leave_type',id:'{{T1}}'}])).toBe(true);
  const roomy=new HandleTable(RUN,0);
  expect(roomy.fits(ids.map(id=>({kind:'leave_type' as const,id})))).toBe(true);
  expect(roomy.fits([...ids,EMPLOYMENT].map(id=>({kind:'leave_type' as const,id})))).toBe(false);
 });
 it('resolves an issued handle of the field\'s kind, and refuses every other value by its code',()=>{
  const earlier=new HandleTable(RUN,0),other=new HandleTable(OTHER_RUN,4);
  const staleHandle=earlier.issue('employment',EMPLOYMENT),foreign=other.issue('employment',EMPLOYMENT);
  const table=new HandleTable(RUN,4);
  const employment=table.issue('employment',EMPLOYMENT),type=table.issue('leave_type',TYPE);
  expect(table.resolve('employment',employment)).toEqual({ok:true,id:EMPLOYMENT});
  expect(table.resolve('leave_type',type)).toEqual({ok:true,id:TYPE});
  expect(table.resolve('employment',type)).toEqual({ok:false,code:'wrong_handle'});
  expect(table.resolve('leave_request',employment)).toEqual({ok:false,code:'wrong_handle'});
  expect(staleHandle).toBe('H1-'+expectedTag(RUN,0));
  expect(table.resolve('employment',staleHandle)).toEqual({ok:false,code:'stale_handle'});
  for(const value of [foreign,'H9-'+table.tag,'H1-ZZZZ','H65-'+table.tag,'h1-'+table.tag.toLowerCase(),'H01-'+table.tag,'H1-'+table.tag+' ','',
   'employment',EMPLOYMENT,7,null,undefined,{handle:employment},[employment]])
   expect(table.resolve('employment',value),JSON.stringify(value)).toEqual({ok:false,code:'unknown_handle'});
 });
});

describe('a decision',()=>{
 const table=new HandleTable(RUN,1);
 const employment=table.issue('employment',EMPLOYMENT),type=table.issue('leave_type',TYPE),request=table.issue('leave_request',REQUEST);
 const resolve=(name:string,input:Record<string,unknown>,decision:unknown={tool:'preview',name,input})=>resolveDecision(table,decision,name,input);
 it('resolves the declared paths to record ids and passes everything else as given',()=>{
  const input={employmentId:employment,leaveTypeId:type,startDate:'2027-01-04',endDate:'2027-01-05',durationType:'half_day_am'};
  expect(resolve('leave.preview_application',input)).toEqual({ok:true,input:{employmentId:EMPLOYMENT,leaveTypeId:TYPE,startDate:'2027-01-04',
   endDate:'2027-01-05',durationType:'half_day_am'}});
  expect(resolve('leave.cancel_own_request',{leaveRequestId:request})).toEqual({ok:true,input:{leaveRequestId:REQUEST}});
  expect(resolve('leave.balance',{employmentId:employment})).toEqual({ok:true,input:{employmentId:EMPLOYMENT}});
  // A contract with no declared paths passes its input as given (the skill check refuses it before this, in the runner).
  expect(resolve('leave.team_away',{employmentId:employment})).toEqual({ok:true,input:{employmentId:employment}});
 });
 it('refuses by the first code that applies: a uuid anywhere, then a placeholder, then each declared path',()=>{
  const cases:[string,string,Record<string,unknown>,unknown,string][]=[
   ['a dashed uuid at a declared path','leave.balance',{employmentId:EMPLOYMENT},undefined,'raw_id'],
   ['a uuid in capitals','leave.balance',{employmentId:EMPLOYMENT.toUpperCase()},undefined,'raw_id'],
   ['a uuid without dashes','leave.balance',{employmentId:EMPLOYMENT.replace(/-/g,'')},undefined,'raw_id'],
   ['a uuid inside a longer string','leave.preview_application',{employmentId:employment,leaveTypeId:type,startDate:'2027-01-04',endDate:'2027-01-04',
    note:'see '+TYPE+' please'},undefined,'raw_id'],
   ['a uuid deep in an undeclared field','leave.preview_application',{employmentId:employment,leaveTypeId:type,extra:{deep:[{deeper:[REQUEST]}]}},undefined,'raw_id'],
   ['a uuid as a key','leave.balance',{employmentId:employment,[EMPLOYMENT]:true},undefined,'raw_id'],
   ['a uuid in the decision outside the input','leave.balance',{employmentId:employment},{tool:'read',name:'leave.balance',input:{employmentId:employment},
    why:EMPLOYMENT},'raw_id'],
   ['a uuid beside a placeholder','leave.preview_application',{employmentId:EMPLOYMENT,leaveTypeId:'{{T1}}'},undefined,'raw_id'],
   ['a type name placeholder as the type','leave.preview_application',{employmentId:employment,leaveTypeId:'{{T1}}',startDate:'2027-01-04',endDate:'2027-01-04'},
    undefined,'placeholder'],
   ['a figure placeholder anywhere in the input','leave.preview_application',{employmentId:employment,leaveTypeId:type,startDate:'{{F3}}',endDate:'2027-01-04'},
    undefined,'placeholder'],
   ['a placeholder before a wrong handle','leave.preview_application',{employmentId:type,leaveTypeId:'{{T2}}'},undefined,'placeholder'],
   ['a type handle as the employment','leave.balance',{employmentId:type},undefined,'wrong_handle'],
   ['an employment handle as the request','leave.cancel_own_request',{leaveRequestId:employment},undefined,'wrong_handle'],
   ['another run\'s handle','leave.balance',{employmentId:'H1-'+handleTagOtherThan(table.tag)},undefined,'unknown_handle'],
   ['an earlier unit\'s handle','leave.balance',{employmentId:'H1-'+expectedTag(RUN,0)},undefined,'stale_handle'],
   ['a plain value at a declared path','leave.balance',{employmentId:'my own'},undefined,'unknown_handle'],
   ['a list at a declared path, one item not a handle','leave.balance',{employmentId:[employment,'x']},undefined,'unknown_handle'],
  ];
  for(const [label,name,input,decision,code] of cases)
   expect(resolve(name,input,decision??{tool:'preview',name,input}),label).toEqual({ok:false,code});
 });
 it('finds a uuid or a placeholder at any depth, and fails closed past it',()=>{
  expect(holdsRawId({a:[{b:{c:'x'+EMPLOYMENT.replace(/-/g,'')}}]})).toBe(true);
  expect(holdsRawId({a:[{b:{c:'2027-01-04'}}],H1:'H2-'+table.tag})).toBe(false);
  expect(holdsPlaceholder(['{{T12}}'])).toBe(true);
  expect(holdsPlaceholder({text:'{{T}}',figure:'{F1}'})).toBe(false);
  let deep:unknown='x';
  for(let n=0;n<40;n++)deep={deeper:deep};
  expect(holdsRawId(deep)).toBe(true);
  expect(holdsPlaceholder(deep)).toBe(true);
 });
});

/** A tag other than `tag`: another run's, as a foreign handle carries. */
function handleTagOtherThan(tag:string):string{
 for(let done=0;;done++){const other=handleTag(OTHER_RUN,done);if(other!==tag)return other;}
}

describe('the declared input paths',()=>{
 it('are exactly the id fields core/agent-run/subjects.ts declares for each contract that has any',()=>{
  const fromSubjects=Object.fromEntries(Object.entries(AGENT_SUBJECTS).flatMap(([contract,declaration]):[string,Record<string,string>][]=>{
   const ids=Object.entries(declaration.input).flatMap(([path,field]):[string,string][]=>
    'subject' in field?[[path,field.subject]]:path==='leaveTypeId'?[[path,'leave_type']]:[]);
   return ids.length?[[contract,Object.fromEntries(ids)]]:[];
  }));
  expect(Object.keys(fromSubjects).length).toBeGreaterThan(0);
  expect(JSON.parse(JSON.stringify(AGENT_HANDLE_INPUTS))).toEqual(fromSubjects);
  expect(handleInputsOf('leave.apply')).toEqual({employmentId:'employment',leaveTypeId:'leave_type'});
  expect(handleInputsOf('leave.team_away')).toBeNull();
  expect(handleInputsOf('toString')).toBeNull();
 });
});
