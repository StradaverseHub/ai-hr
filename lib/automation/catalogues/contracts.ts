/** Contract staff's catalogue. Execution and authority stay with the Contract owner. */
import type {AutomationModuleCatalogue} from '../catalogue';
import {ORGANISATION_NAME_DEFAULTS} from '../../organisation-names';

/** The top parent group's name, as the catalogue shows it until the tenant's own names fill it. */
const GROUP=ORGANISATION_NAME_DEFAULTS.en['groupRoot.one'];

export const CONTRACT_LETTER_TRIGGERS = ['letterActionNeeded', 'letterSentBack', 'letterReleased'] as const;
export const CONTRACT_DECISION_TRIGGERS = ['decisionSubmitted', 'approvalsComplete', 'approvalRejected', 'employeeDeclined', ...CONTRACT_LETTER_TRIGGERS, 'manual'] as const;
export const CONTRACT_AUTOMATION_CATALOGUE: AutomationModuleCatalogue = {
  module: 'contract_staff', label: 'Contract staff',
  triggers: [
    {id: 'caseOpened', label: 'A contract case opens'},
    {id: 'beforeContractEnd', label: 'Days before the contract end date', dated: {anchor: 'contractEnd', direction: 'before'}},
    {id: 'afterContractEnd', label: 'Days after the contract end date', dated: {anchor: 'contractEnd', direction: 'after'}},
    {id: 'decisionSubmitted', label: 'Contract decision is submitted'},
    {id: 'approvalsComplete', label: 'All approvals are completed'},
    {id: 'approvalRejected', label: 'An approval is rejected'},
    {id: 'employeeDeclined', label: 'Employee decline is recorded'},
    {id: 'letterActionNeeded', label: 'A letter needs a review, approval or signature'},
    {id: 'letterSentBack', label: 'A letter is sent back for changes'},
    {id: 'letterReleased', label: 'A letter is signed and released'},
    {id: 'manual', label: 'Started by hand'},
  ],
  skipWhen: [{id: 'never', label: 'Never skip'}, {id: 'decided', label: 'A decision has been submitted'}, {id: 'caseClosed', label: 'The case is already closed'}],
  conditionFields: [
    {id: 'decision', label: 'Decision', ops: ['is', 'isNot'], values: ['Renew', 'End', 'Convert to permanent'], triggers: CONTRACT_DECISION_TRIGGERS},
    {id: 'endReason', label: 'Reason for ending', ops: ['is', 'isNot'], triggers: CONTRACT_DECISION_TRIGGERS},
    {id: 'declineReason', label: 'Decline reason', ops: ['is', 'isNot'], triggers: ['employeeDeclined', ...CONTRACT_LETTER_TRIGGERS, 'manual']},
    {id: 'businessGroup', label: GROUP, ops: ['is', 'isNot']},
    {id: 'payChanges', label: 'Pay changes', ops: ['is', 'isNot'], values: ['Yes', 'No'], triggers: CONTRACT_DECISION_TRIGGERS},
    {id: 'termMonths', label: 'Term (months)', ops: ['is', 'isNot', 'lte', 'gte'], triggers: CONTRACT_DECISION_TRIGGERS},
    {id: 'daysToEnd', label: 'Days until the end date', ops: ['is', 'isNot', 'lte', 'gte']},
  ],
  stepTypes: [
    {id: 'requestApproval', label: 'Request approval'},
    {id: 'generateDocument', label: 'Generate a document'},
    {id: 'sendEmail', label: 'Send an email'},
    {id: 'notify', label: 'Notify someone'},
    {id: 'createPosting', label: 'Create Personnel Management posting'},
    {id: 'startOffboarding', label: 'Start offboarding case'},
  ],
  recipients: [
    {id: 'employee', label: 'The employee', kind: 'role'},
    {id: 'directSuperior', label: 'Their Direct Superior', kind: 'role'},
    {id: 'routing', label: 'Routing rule', kind: 'routing'},
    {id: 'group', label: 'Assignment group', kind: 'group'},
    {id: 'pendingStep', label: 'Whoever’s step is pending', kind: 'pending'},
    {id: 'person', label: 'Named person (exception)', kind: 'person'},
  ],
  mergeFields: [
    {key: 'employee.name', label: 'Full name', group: 'Employee'},
    {key: 'employee.id', label: 'Employee number', group: 'Employee'},
    {key: 'employee.jobTitle', label: 'Position', group: 'Employee'},
    {key: 'org.company', label: 'Company', group: 'Organisation'},
    {key: 'org.businessGroup', label: GROUP, group: 'Organisation'},
    {key: 'org.department', label: 'Department', group: 'Organisation'},
    {key: 'people.lineManager', label: 'Direct Superior', group: 'People'},
    {key: 'contract.start', label: 'Current contract start', group: 'Contract'},
    {key: 'contract.end', label: 'Current contract end', group: 'Contract'},
    {key: 'contract.number', label: 'Contract number', group: 'Contract'},
    {key: 'contract.newStart', label: 'New start date', group: 'Decision', triggers: CONTRACT_DECISION_TRIGGERS},
    {key: 'contract.newEnd', label: 'New end date', group: 'Decision', triggers: CONTRACT_DECISION_TRIGGERS},
    {key: 'contract.term', label: 'Term', group: 'Decision', triggers: CONTRACT_DECISION_TRIGGERS},
    {key: 'contract.salary', label: 'Agreed basic salary', group: 'Decision', triggers: CONTRACT_DECISION_TRIGGERS},
    {key: 'contract.reason', label: 'Decision reason', group: 'Decision', triggers: CONTRACT_DECISION_TRIGGERS},
    {key: 'letter.documentName', label: 'Document name', group: 'Letter', triggers: CONTRACT_LETTER_TRIGGERS},
    {key: 'letter.signingStep', label: 'Signing step', group: 'Letter', triggers: CONTRACT_LETTER_TRIGGERS},
    {key: 'letter.sentBackBy', label: 'Sent back by', group: 'Letter', triggers: ['letterSentBack']},
    {key: 'letter.sentBackReason', label: 'Reason sent back', group: 'Letter', triggers: ['letterSentBack']},
    {key: 'case.link', label: 'Link to case', group: 'General'},
    {key: 'today', label: 'Today', group: 'General'},
  ],
};
