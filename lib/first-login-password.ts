/** Board 179689a3 — First-time login temporary password: pure, client-safe rules shared by the Security Center panel and
 * its server owner (core/first-login-password.ts). The server re-checks every rule; nothing here is a secret. */
import {passwordMeetsRequirements,type PasswordRequirements} from './password-policy';

/** Lifetimes offered (hours): 24 hours, 72 hours (default) and 7 days, the same span an invitation lasts. */
export const FIRST_LOGIN_HOURS=[24,72,168] as const;
export type FirstLoginHours=typeof FIRST_LOGIN_HOURS[number];
export const FIRST_LOGIN_DEFAULT_HOURS:FirstLoginHours=72;
export const isFirstLoginHours=(value:unknown):value is FirstLoginHours=>FIRST_LOGIN_HOURS.includes(value as FirstLoginHours);

/** The sign-in username rule (lib/internal-auth/service.ts). Stored lower case. */
export const USERNAME_PATTERN=/^[a-z0-9][a-z0-9._@+-]{2,63}$/;
export const canonicalUsername=(value:string)=>value.trim().toLowerCase();
export const usernameAllowed=(value:string)=>USERNAME_PATTERN.test(value)&&!value.startsWith('service-account-');

/** The Employee ID in lower case when it is a valid username, otherwise null (the panel starts empty and says why).
 * A person with two current Employee IDs ("E1, E2") has no single default. */
export function defaultFirstLoginUsername(employeeCode:string|null|undefined):string|null{
 const value=canonicalUsername(employeeCode??'');
 return value&&usernameAllowed(value)?value:null;
}

/** The installed legacy rule (lib/internal-auth/crypto.ts validatePassword) without Node buffers. */
export function legacyPasswordAcceptable(password:string,username='',email=''){
 const normalized=password.toLowerCase();
 return Array.from(password).length>=14&&password.length<=128&&new TextEncoder().encode(password).length<=512&&!password.includes('\u0000')&&
  !(username&&normalized.includes(username.toLowerCase()))&&!(email&&normalized.includes(email.toLowerCase()));
}
/** Whether a password satisfies the saved Password Policy (or the legacy rule when none is saved). */
export function passwordAcceptable(password:string,requirements:PasswordRequirements|null|undefined,username='',email=''){
 return requirements?passwordMeetsRequirements(password,requirements,username,email):legacyPasswordAcceptable(password,username,email);
}

/** A uniformly random policy-conforming candidate. randomInt(n) returns an integer in [0,n) from a cryptographic source:
 * node:crypto on the server, crypto.getRandomValues in the browser. Null when the policy cannot be met in 8 attempts. */
export function passwordCandidate(requirements:PasswordRequirements|null|undefined,username:string,email:string,randomInt:(max:number)=>number):string|null{
 const r=requirements??undefined;
 const classes=[...(r?.uppercase?['ABCDEFGHIJKLMNOPQRSTUVWXYZ']:[]),...(r?.lowercase?['abcdefghijklmnopqrstuvwxyz']:[]),...(r?.numbers?['0123456789']:[]),...(r?.special?['!@#$%&*+-=?']:[])];
 const max=r?.maxLength??128,min=r?.minLength??14;
 if(classes.length>max)return null;
 const length=Math.max(min,classes.length,Math.min(32,max)),alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%&*+-=?';
 for(let attempt=0;attempt<8;attempt++){
  const chars=classes.map(characters=>characters[randomInt(characters.length)]);
  while(chars.length<length)chars.push(alphabet[randomInt(alphabet.length)]);
  for(let index=chars.length-1;index>0;index--){const other=randomInt(index+1);[chars[index],chars[other]]=[chars[other],chars[index]];}
  const password=chars.join('');
  if(passwordAcceptable(password,r,username,email))return password;
 }
 return null;
}
/** Browser randomInt over crypto.getRandomValues with rejection sampling (no modulo bias). */
export function browserRandomInt(max:number){
 if(!Number.isSafeInteger(max)||max<1||max>0x100000000)throw new RangeError('max');
 const limit=Math.floor(0x100000000/max)*max,buffer=new Uint32Array(1);
 for(;;){globalThis.crypto.getRandomValues(buffer);if(buffer[0]<limit)return buffer[0]%max;}
}
/** Roles a manual setup can grant (the app_manual_identity_enrollment CHECK, latest 5851). */
export const FIRST_LOGIN_ROLES=['employee','manager','hr_admin','super_admin','payroll_partner','performance_comp_partner','performance_partner','recruiting_partner'] as const;
/** Role ranks shared with the database admissions (migrations 7700 and 7900). */
export function roleRank(role:string,companyId:string|null){return role==='super_admin'?3:role==='hr_admin'?(companyId?1:2):0;}
export function grantsRank(grants:readonly {role:string;companyId:string|null}[]){return Math.max(0,...grants.map(g=>roleRank(g.role,g.companyId)));}
