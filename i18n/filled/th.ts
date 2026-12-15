// Board 0364a272: messages/th.json with the installation's default organisation names filled in. Code that reads a
// catalog outside next-intl imports this, never the JSON (test/organisation-names-catalogs.test.ts).
import raw from '../../messages/th.json';
import { fillOrganisationCatalog, ORGANISATION_NAME_DEFAULTS } from '../../lib/organisation-names';
const messages: typeof raw = fillOrganisationCatalog(raw, ORGANISATION_NAME_DEFAULTS.th);
export default messages;
