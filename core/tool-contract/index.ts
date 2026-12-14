/** AI-native rebuild, slice S1 — the tool contract kernel (docs/adr/2026-12-14-ai-native-rebuild.md).
 *
 *  - ./types.ts     the vocabulary of a contract;
 *  - ./contract.ts  defineTool, and invokeRead for `read` contracts (a `change` cannot be invoked in this slice). It
 *                   confirms the calling login before the owner, the check every AI read path runs;
 *  - ./output.ts    applying a contract's output classes, fail closed;
 *  - ./registry.ts  the contracts each pack registered;
 *  - ./coverage.ts  the check that every function a converted pack exports is accounted for.
 *
 * Additive: nothing at run time imports this yet. */
export * from './types';
export {ToolCheckpointRequiredError,ToolContractError,ToolFailedError,ToolNotInvocableError,defineTool,invokeRead,isToolContract,toolOwnerIs,
 type ToolDefinition,type ToolFailureCategory,type ToolNotInvocableReason,type ToolOwner} from './contract';
export {HeldValue,applyOutputClasses,revealHeld,revealInProduct,type HeldReason} from './output';
export {ToolRegistryError,listTools,packTools,registerPackTools,toolByName,toolPacks,type PackTools} from './registry';
export {facadeFunctions,toolCoverage,toolCoverageReport,type ToolCoverage} from './coverage';
