/** The public budget snapshot and the payroll basis of a governance state, computed by the engine (projectGovernanceTx's
 * calculation, without its writes). Shared by review creation (service.ts completePlannedRewardUnitTx) and the 31 Dec
 * data update of a review at an approver's step (data-update.ts, boards 182c7136): the engine stays the only owner of
 * these figures; SQL only stores them. Entries are in id order, as projectGovernanceTx reads them. Pure. */
import {calculateRewards} from './engine';
import {confirmedSeniorAwards,effectiveRewardPolicy,governanceBasis,poolStatus,type RewardGovernance,type RewardPublicGovernance} from './governance-model';
import type {RewardEntry,RewardPolicy} from './model';

export function governanceProjection(unitPolicy:RewardPolicy,unsorted:readonly RewardEntry[],state:RewardGovernance){
 const entries=[...unsorted].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
 const policy=effectiveRewardPolicy(unitPolicy,state),result=calculateRewards(entries,policy,{poolStatus:poolStatus(state),seniorAwards:confirmedSeniorAwards(state,entries)});
 const snapshot:RewardPublicGovernance={status:poolStatus(state),pools:{standard:result.budgets.standard.bonusPoolCents,h:result.budgets.h.bonusPoolCents},targetMonthsBp:policy.targetMonthsBp,multiplierBp:policy.bonusStructure==='branch'?10000:policy.multiplierBp,branchRatings:policy.branchRatings,selectionConfirmed:!!state.selection?.confirmedBy,previousPools:state.previousPools,basis:governanceBasis(unitPolicy,entries)};
 return {snapshot,standardPayrollCents:result.budgets.standard.bonusPayrollCents,hPayrollCents:result.budgets.h.bonusPayrollCents};
}
