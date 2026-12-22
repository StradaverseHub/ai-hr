/** AI-native rebuild, slice S2 — the tool catalogue and the five fixed tools (docs/adr/2026-12-14-ai-native-rebuild.md).
 *
 *  - ./catalogue.ts    the catalogue generated from the registered contracts;
 *  - ./menu.ts         the menu area each tool belongs to, and the menu's role rule for each area;
 *  - ./caller.ts       the session: the catalogue one caller may see this turn, at most one query;
 *  - ./fixed-tools.ts  find, describe, read, preview and run, and their provider-facing definitions. run reaches the
 *                      checkpoint's prepare step (core/checkpoint/contract-path.ts), the one importer of core/checkpoint;
 *  - ./disclose.ts     slice S4: a read or preview reply disclosed for a planner, by the chat's rules and S6b's policy;
 *                      and, for the runner's subject check only, the record ids an output holds.
 *
 * This entry point loads the converted packs' contracts (the tools wiring below), so whoever opens a session sees
 * every registered pack. It is server-only for that reason: a tools file loads its pack's service facade. The
 * modules above import no pack themselves.
 *
 * The runner of slice S4 is its first caller. AI-native P2-7: the floating chat is its second, through one module of the
 * Teras wiring loaded only for a company switched on for Ask on every page (test/tool-contract-pack-drift.test.ts pins
 * both). */
import '../../packs/register-tools';

export {ToolCatalogueError,catalogueEntry,inputJsonSchema,toolCatalogue,type CatalogueCheckpoint,type CatalogueEntry,type CatalogueField,type CatalogueInputSchema} from './catalogue';
export {MENU_AREA_RULES,TOOL_MENU_AREAS,TOOL_MENU_ENTRIES,TOOL_MODULES,menuOffer,menuOffers,toolModule,type MenuArea,type MenuOffer} from './menu';
export {ToolSessionError,callerToolCandidates,openToolSession,packInMenu,type ToolSession,type ToolSessionRun,type ToolSessionScope} from './caller';
export {FIND_LIMIT,FIXED_TOOLS,FIXED_TOOL_NAMES,callFixedTool,describeTool,findTool,previewTool,readTool,runTool,searchCatalogue,sessionTool,type FindMatch,type FixedIssue,
 type FixedRefusal,type FixedToolDefinition,type FixedToolName,type FixedToolReply} from './fixed-tools';
export {discloseFixedReply,outputStringsAt,readReplyDisclosure,replyDiscloser,type DisclosedReply,type HandleIssuer,type ReplyDiscloser,type ReplyDisclosure} from './disclose';
