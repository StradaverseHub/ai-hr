/**
 * The Employees pack's service facade (AI-native rebuild, phase 2 slice P2-1). The ONLY module outside the pack surface
 * that may import the employee document store (core/employee-documents); test/employees-pack-drift.test.ts holds the
 * boundary, with the files that imported it before the pack existed on a list that only shrinks.
 *
 * P2-2 adds the profile functions its tools describe (core/profile, which stays the spine's: the person and employment
 * records belong to no pack). Only those are re-exported here.
 *
 * P2-4 adds the Compliance team's read of one company's deadlines (./compliance.ts).
 *
 * Server-only. Every function exported here is a tool contract, marked internal or on the pending list in
 * packs/employees/tools.ts (test/tool-contract-pack-drift.test.ts).
 */
export {
  ALLOWED_EMPLOYEE_DOCUMENT_MIME, EMPLOYEE_DOCUMENT_ACCEPT, EMPLOYEE_DOCUMENT_MAX_BYTES, EmployeeDocumentError,
  addEmployeeDocument, deleteEmployeeDocument, deleteEmployeeDocumentTx, employeeDocumentMetadataSubjectTx, fileAcceptedContractDocumentTx, fileLetterArtifactTx,
  getEmployeeDocument, listEmployeeDocuments, normalizeEmployeeDocumentMetadata, prepareEmployeeDocumentMetadataTx,
  replaceEmployeeDocumentContent, resolveDocumentUpload, updateEmployeeDocumentMeta,
  type EmployeeDocumentMeta, type EmployeeDocumentMetadataInput,
} from '../../core/employee-documents';
export { complianceDeadlines } from './compliance';
export {
  decideProfileChange, myProfile, myProfileChangeRequests, pendingProfileTaskMetadata, requestProfileChange,
} from '../../core/profile';
