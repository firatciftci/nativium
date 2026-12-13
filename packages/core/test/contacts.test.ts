import { render } from "@nativium/svelte/headless";
import { expect, it } from "vitest";
import Counter from "./fixtures/Counter.svelte";

type Manager = {
  select: (...args: Array<unknown>) => Promise<Array<Record<string, unknown>>>;
  getProperties: () => Promise<Array<string>>;
};

function contacts(): Manager {
  return Reflect.get(navigator, "contacts") as Manager;
}

async function outcome(promise: Promise<unknown>): Promise<unknown> {
  try {
    return ["resolved", await promise];
  } catch (error) {
    return [(error as Error).name, (error as Error).message];
  }
}

it("asks for a user gesture and opens the picker with the requested properties", async () => {
  const app = render(Counter);
  expect(await contacts().getProperties()).toEqual([
    "email",
    "name",
    "tel",
    "address",
    "icon",
  ]);
  expect(await outcome(contacts().select(["name"]))).toEqual([
    "SecurityError",
    "Failed to execute 'select' on 'ContactsManager': A user gesture is required to call this method",
  ]);
  app.tap(app.byText("Count: 0"));
  const picking = contacts().select(["tel", "name", "address"], {
    multiple: true,
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(app.contacts.request).toEqual({
    isMultiple: true,
    hasNames: true,
    hasEmails: false,
    hasNumbers: true,
    hasAddresses: true,
    hasIcons: false,
  });
  expect(await outcome(contacts().select(["email"]))).toEqual([
    "InvalidStateError",
    "Failed to execute 'select' on 'ContactsManager': Contacts Picker is already in use.",
  ]);
  app.contacts.choose([
    {
      name: "Kate Bell",
      tel: ["(555) 564-8583"],
      email: ["kate-bell@mac.com"],
      address: [{ city: "Hillsborough", addressLine: ["165 Davis Street"] }],
    },
    { name: "Daniel Higgins" },
  ]);
  const chosen = await picking;
  expect(chosen.map((contact) => Object.keys(contact))).toEqual([
    ["name", "tel", "address"],
    ["name", "tel", "address"],
  ]);
  const [kate] = chosen;
  const [address] = kate?.address as Array<Record<string, unknown>>;
  expect(Object.prototype.toString.call(address)).toBe(
    "[object ContactAddress]",
  );
  expect(address).toBeInstanceOf(PaymentAddress);
  expect(address?.addressLine).toBe(address?.addressLine);
  expect(Object.isFrozen(address?.addressLine)).toBe(true);
  expect(JSON.stringify(kate)).toBe(
    JSON.stringify({
      name: ["Kate Bell"],
      tel: ["(555) 564-8583"],
      address: [
        {
          country: "",
          addressLine: ["165 Davis Street"],
          region: "",
          city: "Hillsborough",
          dependentLocality: "",
          postalCode: "",
          sortingCode: "",
          organization: "",
          recipient: "",
          phone: "",
        },
      ],
    }),
  );
  await app.destroy();
});

it("resolves an empty list on cancel and rejects when the picker can't open", async () => {
  const app = render(Counter);
  app.tap(app.byText("Count: 0"));
  const canceled = contacts().select(["email"]);
  await new Promise((resolve) => setTimeout(resolve, 0));
  app.contacts.cancel();
  expect(await canceled).toEqual([]);
  const failed = contacts().select(["email"]);
  await new Promise((resolve) => setTimeout(resolve, 0));
  app.contacts.fail();
  expect(await outcome(failed)).toEqual([
    "TypeError",
    "Unable to open a contact selector",
  ]);
  expect(app.contacts.isOpen).toBe(false);
  await app.destroy();
});
