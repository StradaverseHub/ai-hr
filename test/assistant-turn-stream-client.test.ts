/** AI-native S5 (S5 design §4) — the browser side of a streamed turn (components/assistant/use-turn-stream.ts), read
 * from a fake fetch whose body arrives in arbitrary byte chunks: the event reader, the view the person is shown (the
 * latest progress key, the provisional text, and whether shown text was withdrawn), and each outcome — done (the signed
 * card), unavailable (the old action answers instead), a closed error code, or dropped. Fictional values only. */
import {describe,expect,it} from 'vitest';
import {readTurnEvents,streamTurn,TURN_STREAM_PATH,type TurnStreamView} from '../components/assistant/use-turn-stream';

const sse=(name:string,data:unknown)=>`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
const PAD=':'+' '.repeat(1024)+'\n\n';
/** A response whose body is `text` cut into `size`-byte chunks (so a character may be split across two). */
function streamed(text:string,{size=7,status=200,type='text/event-stream; charset=utf-8'}:{size?:number;status?:number;type?:string}={}):Response{
 const bytes=new TextEncoder().encode(text);let at=0;
 const body=new ReadableStream<Uint8Array>({pull(controller){if(at>=bytes.length){controller.close();return;}controller.enqueue(bytes.slice(at,at+size));at+=size;}});
 return new Response(body,{status,headers:{'Content-Type':type}});
}
async function run(text:string,options?:Parameters<typeof streamed>[1]){
 const views:TurnStreamView[]=[],requests:{url:string;init:RequestInit}[]=[];
 const outcome=await streamTurn({question:'Who is away this week?',previousConversationToken:'fictional-continuation-1'},view=>{views.push(view);},
  async(url,init)=>{requests.push({url:String(url),init:init!});return streamed(text,options);});
 return{outcome,views,requests};
}

describe('the event reader',()=>{
 it('splits complete events from the unfinished rest, and drops comments and data that is not JSON',()=>{
  const {events,rest}=readTurnEvents(PAD+sse('progress',{key:'reading'})+': keep-alive\n\n'+'event: text\ndata: not json\n\n'+'event: text\r\ndata: {"text":"Hel"}\r\n\r\n'+'event: text\ndata: {"te');
  expect(events).toEqual([{name:'progress',data:{key:'reading'}},{name:'text',data:{text:'Hel'}}]);
  expect(rest).toBe('event: text\ndata: {"te');
  expect(readTurnEvents('data: {"a":\ndata: 1}\n\n').events).toEqual([{name:'message',data:{a:1}}]);
 });
});

describe('a streamed turn in the browser',()=>{
 const body=PAD+sse('progress',{key:'reading'})+sse('progress',{key:'looking_up'})+sse('progress',{key:'writing'})
  +sse('text',{text:'Fictional Colleague Mei '})+sse('text',{text:'是 on leave.'})
  +sse('done',{card:'tk1.fictional.card',continuation:'fictional-continuation-2',exchangeId:'teras-00000000-0000-4000-8000-0000000000f1',chatId:'00000000-0000-4000-8000-0000000000f3'});
 it('POSTs the question to the route, shows each step and the text as it arrives, and ends with the card',async()=>{
  for(const size of [1,3,7,64,100_000]){
   const {outcome,views,requests}=await run(body,{size});
   expect(requests).toHaveLength(1);expect(requests[0].url).toBe(TURN_STREAM_PATH);
   expect(requests[0].init).toMatchObject({method:'POST',credentials:'same-origin'});
   expect(JSON.parse(String(requests[0].init.body))).toEqual({question:'Who is away this week?',previousConversationToken:'fictional-continuation-1'});
   expect(views.map(view=>view.progress)).toEqual(['reading','looking_up','writing','writing','writing']);
   // A character split across two chunks arrives whole.
   expect(views.map(view=>view.text)).toEqual(['','','','Fictional Colleague Mei ','Fictional Colleague Mei 是 on leave.']);
   expect(outcome).toEqual({kind:'done',card:'tk1.fictional.card',continuation:'fictional-continuation-2',exchangeId:'teras-00000000-0000-4000-8000-0000000000f1',chatId:'00000000-0000-4000-8000-0000000000f3'});
  }
 });
 it('clears withdrawn text and says so, until the retry\'s text arrives',async()=>{
  const {views,outcome}=await run(sse('text',{text:'Your leave is on the Leave page. '})+sse('retract',{attempt:1})+sse('progress',{key:'writing'})+sse('text',{text:'Open Leave.'})
   +sse('done',{card:'tk1.c.s',continuation:'k',exchangeId:'teras-x'}));
  expect(views).toEqual([{progress:null,text:'Your leave is on the Leave page. ',retracted:false},{progress:null,text:'',retracted:true},
   {progress:'writing',text:'',retracted:true},{progress:'writing',text:'Open Leave.',retracted:false}]);
  expect(outcome).toEqual({kind:'done',card:'tk1.c.s',continuation:'k',exchangeId:'teras-x'});
 });
 it('ignores a progress key that is not one of the closed keys\' shape',async()=>{
  const {views}=await run(sse('progress',{key:'Reading <b>records</b>'})+sse('progress',{key:42})+sse('done',{card:'c',continuation:'k',exchangeId:'e'}));
  expect(views).toEqual([]);
 });
 it('is unavailable when the route refuses before streaming or cannot be reached, so the chat action answers instead',async()=>{
  for(const status of [400,401,403,409,500])expect((await run('',{status})).outcome).toEqual({kind:'unavailable'});
  expect((await run(sse('done',{card:'c',continuation:'k',exchangeId:'e'}),{type:'text/html'})).outcome).toEqual({kind:'unavailable'});
  expect(await streamTurn({question:'Hi'},()=>undefined,async()=>{throw new TypeError('Failed to fetch');})).toEqual({kind:'unavailable'});
  expect(await streamTurn({question:'Hi'},()=>undefined,async()=>new Response(null,{status:200,headers:{'Content-Type':'text/event-stream'}}))).toEqual({kind:'unavailable'});
 });
 it('ends with the turn\'s closed error code, and never another string',async()=>{
  expect((await run(sse('text',{text:'Partial.'})+sse('retract',{attempt:0})+sse('error',{code:'ai_control'}))).outcome).toEqual({kind:'error',code:'ai_control'});
  expect((await run(sse('error',{code:'Something <script>'}))).outcome).toEqual({kind:'error',code:'provider_error'});
  expect((await run(sse('error',{}))).outcome).toEqual({kind:'error',code:'provider_error'});
 });
 it('is dropped when the stream ends without its end, or the end is malformed',async()=>{
  expect((await run(PAD+sse('text',{text:'Half an answer'}))).outcome).toEqual({kind:'dropped'});
  expect((await run(sse('done',{card:42,continuation:'k',exchangeId:'e'}))).outcome).toEqual({kind:'dropped'});
  const broken=new ReadableStream<Uint8Array>({start(controller){controller.enqueue(new TextEncoder().encode(sse('text',{text:'Part'})));controller.error(new Error('reset'));}});
  const views:TurnStreamView[]=[];
  expect(await streamTurn({question:'Hi'},view=>{views.push(view);},async()=>new Response(broken,{status:200,headers:{'Content-Type':'text/event-stream'}}))).toEqual({kind:'dropped'});
 });
});
