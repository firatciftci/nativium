import "core-js/modules/es.array.from-async.js";
import "core-js/modules/es.array.to-sorted.js";
import "core-js/modules/es.typed-array.to-reversed.js";
import "core-js/modules/es.typed-array.to-sorted.js";
import "core-js/modules/es.typed-array.with.js";
import { host } from "#host";
import { installIntl, scriptPayload } from "#intl";
import { REALM_HANDOFF } from "./runtime-path.ts";
import { installTransfer } from "./transfer.ts";

const handoff = Reflect.get(globalThis, REALM_HANDOFF) as {
  intl: boolean;
  detached: WeakSet<ArrayBuffer>;
};
Reflect.deleteProperty(globalThis, REALM_HANDOFF);
installTransfer(handoff.detached);
if (handoff.intl) {
  const payload = scriptPayload(host().baseURL ?? "")();
  installIntl(() => payload);
}
