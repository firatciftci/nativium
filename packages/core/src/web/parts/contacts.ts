import type { ContactAddressRecord, ContactRecord } from "#web/contacts.native";
import { hasFamily, useFamily } from "#native/linked";
import Native from "#web/contacts.native";
import { DOMException, missingArguments, userActivation } from "#web/events";
import { idl, slotted } from "#web/idl";

const INTERNAL = Symbol("contacts");
const PROPERTIES = ["email", "name", "tel", "address", "icon"] as const;

type Property = (typeof PROPERTIES)[number];

function illegal(name: string): TypeError {
  return new TypeError(`Failed to construct '${name}': Illegal constructor`);
}

const addresses = slotted<ContactAddressRecord & { lines: Array<string> }>();

export class PaymentAddress {
  constructor(...args: Array<unknown>) {
    const [token, record] = args;
    if (token !== INTERNAL) throw illegal(new.target.name);
    const data = record as ContactAddressRecord;
    addresses.slots.set(this, {
      ...data,
      lines: Object.freeze([...data.addressLine]) as Array<string>,
    });
  }

  get city(): string {
    return addresses.slot(this).city;
  }

  get country(): string {
    return addresses.slot(this).country;
  }

  get dependentLocality(): string {
    return addresses.slot(this).dependentLocality;
  }

  get organization(): string {
    return addresses.slot(this).organization;
  }

  get phone(): string {
    return addresses.slot(this).phone;
  }

  get postalCode(): string {
    return addresses.slot(this).postalCode;
  }

  get recipient(): string {
    return addresses.slot(this).recipient;
  }

  get region(): string {
    return addresses.slot(this).region;
  }

  get sortingCode(): string {
    return addresses.slot(this).sortingCode;
  }

  get addressLine(): Array<string> {
    return addresses.slot(this).lines;
  }

  toJSON(): Record<string, unknown> {
    const data = addresses.slot(this);
    return {
      country: data.country,
      addressLine: [...data.lines],
      region: data.region,
      city: data.city,
      dependentLocality: data.dependentLocality,
      postalCode: data.postalCode,
      sortingCode: data.sortingCode,
      organization: data.organization,
      recipient: data.recipient,
      phone: data.phone,
    };
  }
}

idl(PaymentAddress);

export class ContactAddress extends PaymentAddress {}

idl(ContactAddress);

function fail(message: string): string {
  return `Failed to execute 'select' on 'ContactsManager': ${message}`;
}

function readProperties(value: unknown): Array<Property> {
  const iterator =
    typeof value === "function" || (typeof value === "object" && value != null)
      ? (Reflect.get(value, Symbol.iterator) as unknown)
      : undefined;
  if (typeof iterator !== "function")
    throw new TypeError(
      fail("The provided value cannot be converted to a sequence."),
    );
  const properties: Array<Property> = [];
  for (const item of value as Iterable<unknown>) {
    const text = String(item);
    if (!PROPERTIES.includes(text as Property))
      throw new TypeError(
        fail(
          `The provided value '${text}' is not a valid enum value of type ContactProperty.`,
        ),
      );
    properties.push(text as Property);
  }
  return properties;
}

function isMultipleOption(value: unknown): boolean {
  if (value == null) return false;
  if (typeof value !== "object" && typeof value !== "function")
    throw new TypeError(
      fail("The provided value is not of type 'ContactsSelectOptions'."),
    );
  return Boolean(Reflect.get(value, "multiple"));
}

function contactOf(
  record: ContactRecord,
  wanted: ReadonlySet<Property>,
): Record<string, unknown> {
  const info: Record<string, unknown> = {};
  if (wanted.has("name")) info.name = [...record.name];
  if (wanted.has("email")) info.email = [...record.email];
  if (wanted.has("tel")) info.tel = [...record.tel];
  if (wanted.has("address"))
    info.address = record.address.map(
      (address) => new ContactAddress(INTERNAL, address),
    );
  if (wanted.has("icon")) info.icon = [...record.icon];
  return info;
}

const managers = new WeakMap<object, { isPicking: boolean }>();

function managerOf(self: object, method: string): { isPicking: boolean } {
  const state = managers.get(self);
  if (state == null)
    throw new TypeError(
      `Failed to execute '${method}' on 'ContactsManager': Illegal invocation`,
    );
  return state;
}

function assertArguments(count: number): void {
  if (count === 0) throw missingArguments("ContactsManager", 1, 0, "select");
}

function assertSelectable(
  state: { isPicking: boolean },
  properties: Array<Property>,
): void {
  if (!userActivation.isActive)
    throw new DOMException(
      fail("A user gesture is required to call this method"),
      "SecurityError",
    );
  if (properties.length === 0)
    throw new TypeError(fail("At least one property must be provided"));
  if (state.isPicking)
    throw new DOMException(
      fail("Contacts Picker is already in use."),
      "InvalidStateError",
    );
}

export class ContactsManager {
  constructor(...args: Array<unknown>) {
    if (args[0] !== INTERNAL) throw illegal("ContactsManager");
    managers.set(this, { isPicking: false });
  }

  async getProperties(): Promise<Array<Property>> {
    managerOf(this, "getProperties");
    return [...PROPERTIES];
  }

  async select(...args: Array<unknown>): Promise<Array<object>> {
    const state = managerOf(this, "select");
    assertArguments(args.length);
    const properties = readProperties(args[0]);
    const isMultiple = isMultipleOption(args[1]);
    assertSelectable(state, properties);
    const wanted = new Set(properties);
    state.isPicking = true;
    let records: Array<ContactRecord> | null = null;
    try {
      if (document.visibilityState !== "hidden")
        records = await Native.select({
          isMultiple,
          hasNames: wanted.has("name"),
          hasEmails: wanted.has("email"),
          hasNumbers: wanted.has("tel"),
          hasAddresses: wanted.has("address"),
          hasIcons: wanted.has("icon"),
        });
    } finally {
      state.isPicking = false;
    }
    if (records == null)
      throw new TypeError("Unable to open a contact selector");
    return records.map((record) => contactOf(record, wanted));
  }
}

idl(ContactsManager);

Object.defineProperty(
  Reflect.get(ContactsManager.prototype, "select"),
  "length",
  { value: 1 },
);

function isLinked(): boolean {
  return hasFamily("contacts") && Native.supported;
}

export function installContacts(): Record<string, unknown> {
  if (!isLinked()) return {};
  const contacts = new ContactsManager(INTERNAL);
  return {
    get contacts() {
      useFamily("contacts");
      return contacts;
    },
  };
}

export function contactsInterfaces(): Record<string, unknown> {
  if (!isLinked()) return {};
  return { ContactAddress, ContactsManager, PaymentAddress };
}

export function hasCompletedContacts(value: string): boolean {
  if (!Native.supported || !value.startsWith("[")) return false;
  const chosen = JSON.parse(value) as Array<{
    name?: string;
    email?: Array<string>;
    tel?: Array<string>;
  }>;
  return Native.complete(
    chosen.map((contact) => ({
      name: contact.name == null ? [] : [contact.name],
      email: contact.email ?? [],
      tel: contact.tel ?? [],
      address: [],
      icon: [],
    })),
  );
}
