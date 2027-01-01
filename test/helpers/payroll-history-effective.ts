/** The two texts of app.payroll_history_effective_ids that migration 11190 changes, read from the migration files. */
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

const text=(file:string)=>{
 const found=readFileSync(`db/migrations/${file}.sql`,'utf8').match(/FUNCTION app\.payroll_history_effective_ids\([\s\S]*?AS \$\$([\s\S]*?)\$\$;/);
 if(!found)throw new Error(`app.payroll_history_effective_ids not found in ${file}`);
 return found[1];
};
export const BEFORE=text('10400_payroll_history_revert_returns_to_run'),AFTER=text('11190_payroll_history_effective_steady_plan');
export const md5=(value:string)=>createHash('md5').update(value).digest('hex');
/** A statement that creates (or, for the installed name, replaces) the function with `body`; same properties as installed. */
export const define=(name:string,body:string)=>`create or replace function app.${name}(p_ids uuid[]) returns setof uuid language sql stable as $body$${body}$body$`;
