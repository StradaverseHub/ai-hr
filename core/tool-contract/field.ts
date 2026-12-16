/** AI-native rebuild, slice S7 — one declared output field of a tool contract (docs/adr/2026-12-14-ai-native-rebuild.md,
 * S7 addendum, section 14, revision 1).
 *
 * The semantic model's field, with one marker of the tool contract's own. It lives here, not in
 * core/semantic-model/types.ts, so the provider-data closure is unchanged.
 *
 * `handle`: the kind of per-run opaque handle (core/agent-run/handles.ts) a record id may leave as. Only an `id` field
 * classed `never` may carry it (./contract.ts refuses it anywhere else). The class stays `never`: the id is held as
 * `record_id` (./output.ts) instead of dropped, it serialises only as `{held:'record_id'}`, and only the agent runner's
 * handle issuer (core/tool-catalogue/disclose.ts) turns it into a handle, at a path core/agent-run/handles.ts declares.
 * test/tool-contract-handle-marker.test.ts checks every marker against that declaration, both ways. */
import type {HandleKind} from '../agent-run/planner-contract';
import type {SemanticField} from '../semantic-model/types';

export type ToolField=Readonly<Omit<SemanticField,'of'>&{of?:readonly ToolField[];handle?:HandleKind}>;
