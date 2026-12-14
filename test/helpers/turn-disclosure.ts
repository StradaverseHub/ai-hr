/** AI-native S6b: a turn's disclosure policy for tests that call the disclosure step or a provider directly
 * (core/harness/disclosure.ts TurnDisclosure). A disclosure given no policy is closed: no type name leaves and every
 * name field is a placeholder. These build the policy a turn would read for fictional types whose marks are cleared. */
import {releasedTypeNamesFrom,type TurnDisclosure} from '../../core/harness/disclosure';

/** The named types' marks are cleared (they may be sent); no company in scope is strict. */
export function openDisclosure(...names:readonly string[]):TurnDisclosure{
 return Object.freeze({releasedTypeNames:releasedTypeNamesFrom(names.map(name=>({name,sensitive:false}))),strict:false,failed:false});
}
/** As openDisclosure, on a strict turn (its chat's company, or a strict company the caller administers): no name is sent,
 * the named types' included. */
export function strictDisclosure(...names:readonly string[]):TurnDisclosure{return Object.freeze({...openDisclosure(...names),strict:true});}
