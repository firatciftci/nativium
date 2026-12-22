import { defineModule } from "@nativium/core/native";

/** The user's contacts. */
export interface Contacts {
  /**
  How many contacts the address book holds.
  @requires contacts
  */
  count(): Promise<number>;
}

export default defineModule<Contacts>("Contacts", {
  ios: "ContactsModule",
  android: "ContactsModule",
  permissions: { contacts: "Find friends who already use the app" },
}, desc$());

const ContactsPermission$ = ["contacts"];
const ContactsPermissionState$ = ["granted","denied","prompt"];
function desc$() {
  return { name: "Contacts", hash: "d11855b9794c3413", isDev: true, permissions: [{"name":"contacts","purpose":"Find friends who already use the app"}], types: {"enums":{"ContactsPermission":["contacts"],"ContactsPermissionState":["granted","denied","prompt"]},"records":{},"unions":{}}, slots: [
  {"k":"f","name":"count","async":true,"params":[],"returns":{"kind":"number"},"requires":["contacts"], make: (n, id) => { const h = n.h; return () => n.async((c) => { h.nativeCall(id, c); }, null); } },
  {"k":"f","name":"permissionState","async":true,"params":[{"name":"name","type":{"kind":"enum","name":"ContactsPermission"},"optional":false}],"returns":{"kind":"enum","name":"ContactsPermissionState"},"requires":[],"checks":[0], make: (n, id) => { const h = n.h; return (a0) => n.async((c) => { try { h.nativeCall(id, c, n.index(ContactsPermission$, a0)); } catch (x) { n.fail(x, id, [a0]); } }, (v) => ContactsPermissionState$[v]); } },
  {"k":"f","name":"requestPermission","async":true,"params":[{"name":"name","type":{"kind":"enum","name":"ContactsPermission"},"optional":false}],"returns":{"kind":"enum","name":"ContactsPermissionState"},"requires":[],"checks":[0], make: (n, id) => { const h = n.h; return (a0) => n.async((c) => { try { h.nativeCall(id, c, n.index(ContactsPermission$, a0)); } catch (x) { n.fail(x, id, [a0]); } }, (v) => ContactsPermissionState$[v]); } }
] };
}
