import { registerDomParts } from "./parts.ts";
import * as contacts from "./parts/contacts.ts";
import * as credentials from "./parts/credentials.ts";
import * as digitalgoods from "./parts/digitalgoods.ts";
import * as geolocation from "./parts/geolocation.ts";
import * as speech from "./parts/speech.ts";

registerDomParts({ contacts, credentials, digitalgoods, geolocation, speech });
