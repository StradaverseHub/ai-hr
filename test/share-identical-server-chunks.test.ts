/** Post-build sharing of byte-identical server chunks (scripts/share-identical-server-chunks.mjs). Real files only.
 * The staging measurement that motivated it (16 Dec 2026: start-up preload heap 483 MB before, 215 MB after on the
 * staging build) is recorded in the script's header and the pull request; these cases pin its behaviour. */
import {existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach,describe,expect,it} from 'vitest';
import {dedupeServerSourceMaps} from '../scripts/dedupe-server-source-maps.mjs';
import {isPlainChunk,sharedChunkStub,shareIdenticalServerChunks} from '../scripts/share-identical-server-chunks.mjs';

const roots:string[]=[];
afterEach(()=>{for(const root of roots.splice(0))rmSync(root,{recursive:true,force:true});});
function build(){
 const root=mkdtempSync(join(realpathSync(tmpdir()),'aihr-server-chunks-'));roots.push(root);
 mkdirSync(join(root,'server/chunks/ssr'),{recursive:true});mkdirSync(join(root,'static/chunks'),{recursive:true});
 // As in a real build: the server tree is CommonJS.
 writeFileSync(join(root,'package.json'),'{"type": "commonjs"}');
 return root;
}
const put=(root:string,path:string,code:string)=>writeFileSync(join(root,path),code);
const read=(root:string,path:string)=>readFileSync(join(root,path),'utf8');
const relative=(root:string,paths:readonly string[])=>paths.map(path=>path.slice(root.length+1)).sort();
/** Turbopack's flat chunk format: module ids followed by their factory; strict factories nested first. */
const PLAIN='module.exports=[[11,e=>{e.v("strict")}],12,"12b",e=>{e.v(globalThis.__chunkMarker)},13,function(e){e.v(13)}];\n\n//# sourceMappingURL=first._.js.map';
const STRICT='(()=>{"use strict";module.exports=[21,e=>{e.v(21)}]})();\n\n//# sourceMappingURL=strict._.js.map';

describe('isPlainChunk',()=>{
 it('accepts only the two chunk forms whose evaluation creates the module list and nothing else',()=>{
  expect(isPlainChunk(PLAIN)).toBe(true);
  expect(isPlainChunk(STRICT)).toBe(true);
  expect(isPlainChunk('module.exports=[];')).toBe(true);
  for(const code of [
   'module.exports=[1,e=>{}];register();',            // a second statement
   'register();module.exports=[1,e=>{}];',
   'module.exports=[1,register()];',                   // a call while building the list
   'module.exports=[1,`id${register()}`];',            // a template
   'module.exports=[1,...more];',                      // a spread
   'module.exports=[1,(e=>{})];',                      // anything but a bare function element
   'module.exports=[1,-1];',
   'module.exports=load();',
   'exports.list=[1,e=>{}];',
   'module.exports+=[1];',
   'module.exports=[1,e=>{}',                          // a syntax error
   '(()=>{"use strict";register();module.exports=[1]})();',
   '(()=>{module.exports=[1]})();',                    // the wrapper without its directive
   '(async()=>{"use strict";module.exports=[1]})();',
   '((a)=>{"use strict";module.exports=[1]})(1);',
   '(()=>{"use strict";module.exports=[1]})(register());',
   'module.exports=require("./other._.js");',          // a shared copy is never shared again
  ])expect(isPlainChunk(code),code).toBe(false);
 });
});

describe('shareIdenticalServerChunks',()=>{
 it('keeps the first copy and makes every other copy return the very same module list',()=>{
  const root=build();
  for(const name of ['_c._.js','_a._.js','_b._.js'])put(root,'server/chunks/'+name,PLAIN);
  put(root,'server/chunks/strict_2._.js',STRICT);put(root,'server/chunks/strict_1._.js',STRICT);
  const result=shareIdenticalServerChunks(root);
  expect(relative(root,result.shared)).toEqual(['server/chunks/_b._.js','server/chunks/_c._.js','server/chunks/strict_2._.js']);
  expect(result.bytes).toBe(2*Buffer.byteLength(PLAIN)+Buffer.byteLength(STRICT));expect(result.left).toBe(0);
  // The first copy by name keeps its code byte-for-byte, and with it the map its comment names.
  expect(read(root,'server/chunks/_a._.js')).toBe(PLAIN);expect(read(root,'server/chunks/strict_1._.js')).toBe(STRICT);
  expect(read(root,'server/chunks/_b._.js')).toBe('module.exports=require("./_a._.js");\n');
  expect(read(root,'server/chunks/strict_2._.js')).toBe(sharedChunkStub(join(root,'server/chunks/strict_1._.js')));
  // A copy loaded before its first copy still gets the first copy's list, once: one array, one set of factories.
  const load=createRequire(join(root,'server/chunks/index.js'));
  const fromCopy=load('./_c._.js'),fromFirst=load('./_a._.js'),fromOther=load('./_b._.js');
  expect(fromCopy).toBe(fromFirst);expect(fromOther).toBe(fromFirst);
  const shape=(part:unknown):unknown=>Array.isArray(part)?part.map(shape):typeof part==='function'?'factory':part;
  expect(shape(fromFirst)).toEqual([[11,'factory'],12,'12b','factory',13,'factory']);
  expect(load('./strict_2._.js')).toBe(load('./strict_1._.js'));
 });

 it('installs exactly the factories it installed before, the way the Turbopack runtime installs them',()=>{
  // Each module id gets the factory of the first chunk that names it; later copies are ignored. Before sharing
  // that was the first copy loaded; after sharing it is the first copy's own function. Both run the same code.
  const factories=(root:string,order:readonly string[])=>{
   const load=createRequire(join(root,'server/chunks/index.js')),installed=new Map<unknown,()=>void>();
   const install=(list:readonly unknown[])=>{let ids:unknown[]=[];for(const part of list){
    if(Array.isArray(part))install(part);else if(typeof part==='function'){for(const id of ids)if(!installed.has(id))installed.set(id,part as ()=>void);ids=[];}else ids.push(part);}};
   for(const name of order)install(load('./'+name));
   return [...installed].map(([id,factory])=>[id,String(factory)]);
  };
  const before=build(),after=build();
  for(const root of [before,after])for(const name of ['_a._.js','_b._.js'])put(root,'server/chunks/'+name,PLAIN);
  shareIdenticalServerChunks(after);
  expect(factories(after,['_b._.js','_a._.js'])).toEqual(factories(before,['_b._.js','_a._.js']));
 });

 it('leaves chunks that differ, copies in other directories and identical files that are not plain module lists',()=>{
  const root=build(),effect='globalThis.__loads=(globalThis.__loads??0)+1;module.exports=[1,e=>{}];';
  put(root,'server/chunks/_a._.js',PLAIN);put(root,'server/chunks/ssr/_a._.js',PLAIN);
  put(root,'server/chunks/_other._.js',PLAIN.replace('"12b"','"12c"'));
  put(root,'server/chunks/_effect_1._.js',effect);put(root,'server/chunks/_effect_2._.js',effect);
  put(root,'server/chunks/entry_1.js','module.exports=R.m(1).exports\n');put(root,'server/chunks/entry_2.js','module.exports=R.m(1).exports\n');
  const result=shareIdenticalServerChunks(root);
  expect(result.shared).toEqual([]);expect(result.bytes).toBe(0);expect(result.left).toBe(4);
  expect(read(root,'server/chunks/_effect_2._.js')).toBe(effect);expect(read(root,'server/chunks/entry_2.js')).toBe('module.exports=R.m(1).exports\n');
  expect(read(root,'server/chunks/ssr/_a._.js')).toBe(PLAIN);expect(read(root,'server/chunks/_other._.js')).toBe(PLAIN.replace('"12b"','"12c"'));
 });

 it('changes nothing on a second run',()=>{
  const root=build();
  for(const name of ['_a._.js','_b._.js','_c._.js'])put(root,'server/chunks/'+name,PLAIN);
  expect(shareIdenticalServerChunks(root).shared).toHaveLength(2);
  const files=['_a._.js','_b._.js','_c._.js'].map(name=>read(root,'server/chunks/'+name));
  const again=shareIdenticalServerChunks(root);
  expect(again.shared).toEqual([]);
  expect(['_a._.js','_b._.js','_c._.js'].map(name=>read(root,'server/chunks/'+name))).toEqual(files);
 });

 it('shares the copies the source-map step has just made identical, so the kept chunk still names the kept map',()=>{
  const root=build(),map=JSON.stringify({version:3,sources:['../../../core/payroll.ts'],names:[],mappings:'AAAA'});
  // Turbopack writes each copy with its own map name; the map step points them all at the first map.
  for(const name of ['_b._.js','_a._.js']){
   writeFileSync(join(root,'server/chunks',name),'module.exports=[1,e=>{e.v(1)}];\n\n//# sourceMappingURL='+name+'.map');
   writeFileSync(join(root,'server/chunks',name+'.map'),map);
  }
  expect(shareIdenticalServerChunks(root).shared).toEqual([]);
  dedupeServerSourceMaps(root);
  expect(relative(root,shareIdenticalServerChunks(root).shared)).toEqual(['server/chunks/_b._.js']);
  expect(read(root,'server/chunks/_a._.js')).toBe('module.exports=[1,e=>{e.v(1)}];\n\n//# sourceMappingURL=_a._.js.map');
  expect(existsSync(join(root,'server/chunks/_a._.js.map'))).toBe(true);
  expect(read(root,'server/chunks/_b._.js')).toBe('module.exports=require("./_a._.js");\n');
 });

 it('touches nothing outside the server build, refuses symbolic links and stops if a copy changes while being read',()=>{
  const root=build();
  put(root,'static/chunks/x.js',PLAIN);put(root,'static/chunks/y.js',PLAIN);
  expect(shareIdenticalServerChunks(root).shared).toEqual([]);expect(read(root,'static/chunks/y.js')).toBe(PLAIN);
  put(root,'server/chunks/_a._.js',PLAIN);put(root,'server/chunks/_b._.js',PLAIN);
  expect(()=>shareIdenticalServerChunks(root,{isPlain:code=>{put(root,'server/chunks/_b._.js',PLAIN+' ');return isPlainChunk(code);}}))
   .toThrow(/changed while sharing/);
  symlinkSync(join(root,'static/chunks/x.js'),join(root,'server/chunks/link.js'));
  expect(()=>shareIdenticalServerChunks(root)).toThrow(/symbolic link/);
 });
});
