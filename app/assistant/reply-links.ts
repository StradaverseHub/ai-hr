/** The destinations a conversation reply may link to, the same set the runner's link check allows (linkablePathsFor, plus
 * a turn's suggestion route and, on a routed turn, its case route), each with the registry's localised title where it
 * has one. Shared by the chat command (./launcher-actions.ts) and, AI-native P4-4, Run on a saved ask
 * (app/control-tower/teams/actions.ts), so both render a reply with the same links. No database read. */
import {getTranslations} from 'next-intl/server';
import type {SessionContext} from '@/db/client';

export async function replyLinksFor(session:SessionContext,...turnRoutes:(string|null|undefined)[]):Promise<Map<string,string|null>>{
 const [{destinationsFor,linkablePathsFor},{visibleModuleCodes},{linkKey}]=await Promise.all([import('@/lib/product-context/destinations'),import('@/lib/nav-entitlements'),import('@/components/ai-centre/reply-markdown')]);
 const nav=await getTranslations('nav'),modules=visibleModuleCodes(session)??undefined,links=new Map<string,string|null>();
 for(const path of linkablePathsFor(session,modules))links.set(linkKey(path),null);
 for(const row of destinationsFor(session,modules))links.set(linkKey(row.href),nav.has(row.labelKey)?nav(row.labelKey):null);
 for(const route of turnRoutes)if(route)links.set(linkKey(route),links.get(linkKey(route))??null);
 return links;
}
