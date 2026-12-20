// Board 0364a272: messages/ai-centre/en.json with the installation's default organisation names filled in.
import raw from '../../../messages/ai-centre/en.json';
import { fillOrganisationCatalog, ORGANISATION_NAME_DEFAULTS } from '../../../lib/organisation-names';
const messages: typeof raw = fillOrganisationCatalog(raw, ORGANISATION_NAME_DEFAULTS.en);
export default messages;
