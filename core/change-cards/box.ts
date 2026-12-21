/** AI-native rebuild — the sealed box a change card's token is made of (./token.ts, slice S3b; ./start-run.ts, P1-5).
 *
 * AES-256-GCM under a key derived from TERAS_PROPOSAL_SECRET for one domain, with the starter's tenant and login as
 * associated data: another person's session, a changed token and a token of another card's domain do not open. Pure: no
 * database, no clock. Server-only. */
import {createCipheriv,createDecipheriv,createHmac,randomBytes} from 'node:crypto';

const IV_BYTES=12,TAG_BYTES=16,MAX_TOKEN_CHARS=4_000;
export class SealedBoxRefused extends Error{constructor(){super('The sealed token could not be used.');this.name='SealedBoxRefused';}}
export type SealedBox=Readonly<{seal(tenantId:string,userId:string,text:string):string;open(tenantId:string,userId:string,token:unknown):string}>;

export function sealedBox(domain:string,prefix:string):SealedBox{
 const key=():Buffer=>{
  const value=process.env.TERAS_PROPOSAL_SECRET;
  if(typeof value!=='string'||Buffer.byteLength(value,'utf8')<32)throw new SealedBoxRefused();
  return createHmac('sha256',value).update(domain).digest();
 };
 const boundTo=(tenantId:string,userId:string)=>Buffer.from(prefix+'|'+tenantId+'|'+userId,'utf8');
 return Object.freeze({
  seal(tenantId:string,userId:string,text:string){
   const iv=randomBytes(IV_BYTES),cipher=createCipheriv('aes-256-gcm',key(),iv);cipher.setAAD(boundTo(tenantId,userId));
   const sealed=Buffer.concat([cipher.update(text,'utf8'),cipher.final()]);
   const token=[prefix,iv.toString('base64url'),sealed.toString('base64url'),cipher.getAuthTag().toString('base64url')].join('.');
   if(token.length>MAX_TOKEN_CHARS)throw new SealedBoxRefused();
   return token;
  },
  open(tenantId:string,userId:string,token:unknown){
   if(typeof token!=='string'||token.length>MAX_TOKEN_CHARS)throw new SealedBoxRefused();
   const [given,ivText,sealedText,tagText,extra]=token.split('.');
   if(given!==prefix||!ivText||!sealedText||!tagText||extra!==undefined)throw new SealedBoxRefused();
   const iv=Buffer.from(ivText,'base64url'),tag=Buffer.from(tagText,'base64url');
   if(iv.length!==IV_BYTES||tag.length!==TAG_BYTES||iv.toString('base64url')!==ivText||tag.toString('base64url')!==tagText)throw new SealedBoxRefused();
   try{
    const decipher=createDecipheriv('aes-256-gcm',key(),iv);decipher.setAAD(boundTo(tenantId,userId));decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(Buffer.from(sealedText,'base64url')),decipher.final()]).toString('utf8');
   }catch(error){if(error instanceof SealedBoxRefused)throw error;throw new SealedBoxRefused();}
  },
 });
}
