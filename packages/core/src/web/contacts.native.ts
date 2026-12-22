import { defineHostModule as defineModule } from "#native/module";

export interface ContactsRequest {
  isMultiple: boolean;
  hasNames: boolean;
  hasEmails: boolean;
  hasNumbers: boolean;
  hasAddresses: boolean;
  hasIcons: boolean;
}

export interface ContactAddressRecord {
  city: string;
  country: string;
  dependentLocality: string;
  organization: string;
  phone: string;
  postalCode: string;
  recipient: string;
  region: string;
  sortingCode: string;
  addressLine: Array<string>;
}

export interface ContactRecord {
  name: Array<string>;
  email: Array<string>;
  tel: Array<string>;
  address: Array<ContactAddressRecord>;
  icon: Array<Blob>;
}

export interface ContactsHost {
  select(request: ContactsRequest): Promise<Array<ContactRecord> | null>;
  complete(contacts: Array<ContactRecord> | null): boolean;
}

export default defineModule<ContactsHost>("sn.contacts", {});
