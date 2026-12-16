/** Post-build: load each byte-identical server chunk ONCE.
 *
 * Turbopack writes the same server chunk under several names, one per chunk group that needs it
 * (dedupe-server-source-maps.mjs already shares their maps, after which the copies are byte-identical).
 * Node caches modules by path, so every copy that is loaded is compiled and kept for the life of the
 * process. Next 16 preloads every route at start-up (experimental.preloadEntriesOnStart, on by default),
 * so the copies are loaded before the first request.
 *
 * Measured on the staging build of 16 Dec 2026 (71xFncFPJdBKRuiNCtnjw):
 *  - one 2,800,602-byte chunk had 51 copies, and route entries referenced 43 of them;
 *  - V8 keeps each copy as 5.6 MB of two-byte text, because the chunk has characters outside Latin-1;
 *  - the web process held 43 blocks of exactly that size, about 235 MB of its 768 MB heap, and ran out of
 *    memory twice;
 *  - copies beyond the first were 259 MB of the 316 MB of source text the start-up preload keeps.
 *
 * The copies are never used. The Turbopack runtime `require`s a chunk and installs a module factory only
 * for an ID that has none yet, so the factories of a second copy are ignored. This keeps the first copy
 * (by path) and rewrites every other copy as `module.exports=require("./<first>");`, so `require` returns
 * the very same array and the runtime does exactly what it did before.
 *
 * A set is shared only when its code is `module.exports=[...]`, alone or inside Turbopack's strict wrapper
 * `(()=>{"use strict";module.exports=[...]})()`, and the array holds only numbers, strings, function
 * expressions or nested arrays of the same. Evaluating that has no effect except creating the array, so
 * evaluating it once instead of once per copy changes nothing. Any other identical set is left exactly as
 * it is. Only files in the same directory with the same bytes are shared. Nothing outside
 * `.next/server` is touched. A symbolic link, or a copy that changes while being read, stops the build.
 *
 * Usage: run by dedupe-server-source-maps.mjs after it shares the maps (the `build` script).
 */
import {createHash} from 'node:crypto';
import {lstatSync,readdirSync,readFileSync,writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {basename,dirname,join,resolve} from 'node:path';

const require=createRequire(import.meta.url);

function* serverChunks(directory){
 for(const entry of readdirSync(directory,{withFileTypes:true}).sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)){
  const path=join(directory,entry.name);
  if(entry.isSymbolicLink())throw new Error('Unexpected symbolic link in the server build: '+path);
  if(entry.isDirectory())yield* serverChunks(path);
  else if(entry.isFile()&&entry.name.endsWith('.js'))yield path;
 }
}

/** True only when `code` is one of Turbopack's two server chunk forms and nothing else:
 *   module.exports=[...]
 *   (()=>{"use strict";module.exports=[...]})()      (strict-mode chunks)
 * where every array element is a number, a string, a function expression or a nested array of the same.
 * Evaluating either creates that array and nothing else. Comments (the trailing sourceMappingURL) are
 * allowed; a syntax error, a second statement, any other call, a template, a spread or any other element
 * is not. Parsed with the TypeScript compiler the build already needs. */
export function isPlainChunk(code,ts=require('typescript')){
 const file=ts.createSourceFile('chunk.js',code,ts.ScriptTarget.Latest,false,ts.ScriptKind.JS);
 if(!Array.isArray(file.parseDiagnostics)||file.parseDiagnostics.length>0)return false;
 if(file.statements.length!==1||!ts.isExpressionStatement(file.statements[0]))return false;
 const plain=node=>ts.isArrayLiteralExpression(node)&&node.elements.every(element=>
  ts.isNumericLiteral(element)||ts.isStringLiteral(element)||ts.isArrowFunction(element)||ts.isFunctionExpression(element)||plain(element));
 const exportsList=statement=>{
  if(!ts.isExpressionStatement(statement))return false;
  const assignment=statement.expression;
  if(!ts.isBinaryExpression(assignment)||assignment.operatorToken.kind!==ts.SyntaxKind.EqualsToken)return false;
  const target=assignment.left;
  return ts.isPropertyAccessExpression(target)&&ts.isIdentifier(target.expression)&&target.expression.text==='module'
   &&ts.isIdentifier(target.name)&&target.name.text==='exports'&&plain(assignment.right);
 };
 const [statement]=file.statements;
 if(exportsList(statement))return true;
 // The strict form: an immediately called arrow function with no parameters and no arguments whose body is
 // the "use strict" directive followed by the same single assignment.
 const call=statement.expression;
 if(!ts.isCallExpression(call)||call.arguments.length!==0||!ts.isParenthesizedExpression(call.expression))return false;
 const wrapper=call.expression.expression;
 if(!ts.isArrowFunction(wrapper)||wrapper.parameters.length!==0||wrapper.modifiers?.length||!ts.isBlock(wrapper.body))return false;
 const body=wrapper.body.statements;
 return body.length===2&&ts.isExpressionStatement(body[0])&&ts.isStringLiteral(body[0].expression)
  &&body[0].expression.text==='use strict'&&exportsList(body[1]);
}

/** The whole content of a shared copy: the first copy's exports, by its name in the same directory. */
export function sharedChunkStub(firstPath){
 return 'module.exports=require('+JSON.stringify('./'+basename(firstPath))+');\n';
}

/** Share byte-identical plain chunks under <nextDirectory>/server; returns what changed. */
export function shareIdenticalServerChunks(nextDirectory,{isPlain=isPlainChunk}={}){
 const server=join(resolve(nextDirectory),'server');
 if(!lstatSync(server).isDirectory())throw new Error('Next server build directory required: '+server);
 // Same directory and size first, so only files that could be copies are read and hashed.
 const sized=new Map();
 for(const path of serverChunks(server)){
  const key=dirname(path)+'\0'+lstatSync(path).size;
  const paths=sized.get(key);
  if(paths)paths.push(path);else sized.set(key,[path]);
 }
 const groups=new Map();
 for(const paths of sized.values()){
  if(paths.length<2)continue;
  for(const path of paths){
   const bytes=readFileSync(path);
   const key=dirname(path)+'\0'+bytes.length+'\0'+createHash('sha256').update(bytes).digest('hex');
   const group=groups.get(key);
   if(group)group.push(path);else groups.set(key,[path]);
  }
 }
 const shared=[];let bytes=0,left=0;
 for(const [first,...copies] of groups.values()){
  if(!copies.length)continue;
  const kept=readFileSync(first);
  if(!isPlain(kept.toString('utf8'))){left+=1+copies.length;continue;}
  const stub=sharedChunkStub(first);
  for(const copy of copies){
   const current=readFileSync(copy);
   if(!current.equals(kept))throw new Error('Server chunk changed while sharing identical copies: '+copy);
   writeFileSync(copy,stub);
   shared.push(copy);bytes+=current.length;
  }
 }
 return {shared,bytes,left};
}
