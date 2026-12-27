import { updates } from "@nativium/core/native";

const KEY =
  "BIM1ULRnRrCmVN3fpxs1YX73c7pO-UmC1VMTj_dea7FfK49wDCR_UVuxxd4Q8x2nic4gNIKzGEnymQbNajvxWRE";
const RP = "nativium.dev";

type Status = {
  permission: NotificationPermission;
  subscription: PushSubscriptionJSON | null;
  subscribeError?: string;
  notifications: Array<{ title: string; tag: string; hasImage: boolean }>;
  events: Array<unknown>;
  active?: string;
  update?: string;
  passkey: {
    created?: string;
    signedIn?: boolean;
    autofilled?: boolean;
    error?: string;
  };
};

const host = Reflect.get(globalThis, "__nativium") as
  | { cache?: { set: (key: string, value: string | null) => void } }
  | undefined;
const saved = localStorage.getItem("status");
const status: Status =
  saved == null
    ? {
        permission: Notification.permission,
        subscription: null,
        notifications: [],
        events: [],
        passkey: {},
      }
    : (JSON.parse(saved) as Status);
Reflect.set(globalThis, "__status", status);

function render(): void {
  const text = JSON.stringify(status, null, 2);
  localStorage.setItem("status", text);
  host?.cache?.set("pushcheck:status", text);
  const out = document.querySelector("#status");
  if (out != null) out.textContent = text;
  const passkey = document.querySelector("#passkey");
  if (passkey != null)
    passkey.textContent = `passkey ${JSON.stringify(status.passkey)}`;
}

function failed(error: unknown): string {
  return error instanceof Error
    ? `${error.name}: ${error.message}`
    : String(error);
}

const ready = (async () => {
  await navigator.serviceWorker.register("/sw.js");
  return navigator.serviceWorker.ready;
})();

navigator.serviceWorker.addEventListener("message", (event) => {
  status.events.push(event.data);
  render();
});
navigator.serviceWorker.startMessages();

async function refresh(): Promise<void> {
  if (updates.active != null) status.active = updates.active.id;
  const registration = await ready;
  status.permission = Notification.permission;
  const subscription = await registration.pushManager.getSubscription();
  status.subscription = subscription?.toJSON() ?? null;
  const shown = await registration.getNotifications();
  status.notifications = shown.map((item) => ({
    title: item.title,
    tag: item.tag,
    hasImage: Reflect.get(item, "image") !== "",
  }));
  render();
}

async function allow(): Promise<void> {
  try {
    status.permission = await Notification.requestPermission();
    if (status.permission === "granted") {
      const registration = await ready;
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: KEY,
      });
      status.subscription = subscription.toJSON();
      delete status.subscribeError;
    }
  } catch (error) {
    status.subscribeError = failed(error);
  }
  render();
}

async function unregister(): Promise<void> {
  const registration = await ready;
  await registration.unregister();
  const again = await navigator.serviceWorker.register("/sw.js");
  const subscription = await again.pushManager.getSubscription();
  status.subscription = subscription?.toJSON() ?? null;
  status.events.push(["unregistered"]);
  render();
}

async function startSync(): Promise<void> {
  const registration = await ready;
  const sync = Reflect.get(registration, "sync") as {
    register: (tag: string) => Promise<void>;
  };
  await sync.register("check");
  status.events.push(["registered", "check"]);
  render();
}

async function update(): Promise<void> {
  const found = await updates.update();
  if (found != null) status.update = found.id;
  render();
}

async function create(): Promise<void> {
  try {
    const credential = (await navigator.credentials.create({
      publicKey: {
        rp: { id: RP, name: "Nativium" },
        user: {
          id: new TextEncoder().encode("push-check"),
          name: "push-check",
          displayName: "Push Check",
        },
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        pubKeyCredParams: [
          { type: "public-key", alg: -7 },
          { type: "public-key", alg: -257 },
        ],
        authenticatorSelection: {
          residentKey: "required",
          userVerification: "required",
        },
      },
    })) as PublicKeyCredential;
    status.passkey = { created: credential.id };
  } catch (error) {
    status.passkey = { error: failed(error) };
  }
  render();
}

async function signIn(): Promise<void> {
  try {
    const credential = (await navigator.credentials.get({
      publicKey: {
        rpId: RP,
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        userVerification: "required",
      },
    })) as PublicKeyCredential;
    status.passkey = {
      ...status.passkey,
      signedIn: credential.id === status.passkey.created,
    };
  } catch (error) {
    status.passkey = { ...status.passkey, error: failed(error) };
  }
  render();
  void autofill();
}

async function autofill(): Promise<void> {
  if (!(await PublicKeyCredential.isConditionalMediationAvailable())) return;
  try {
    const credential = (await navigator.credentials.get({
      mediation: "conditional",
      publicKey: {
        rpId: RP,
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        userVerification: "required",
      },
    })) as PublicKeyCredential;
    status.passkey = {
      ...status.passkey,
      autofilled: credential.id === status.passkey.created,
    };
    render();
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return;
    status.passkey = { ...status.passkey, error: failed(error) };
    render();
  }
}

const actions: Record<string, () => Promise<void>> = {
  allow,
  sync: startSync,
  update,
  create,
  get: signIn,
};
for (const [id, action] of Object.entries(actions))
  document.querySelector(`#${id}`)?.addEventListener("click", () => {
    void (async () => {
      try {
        await action();
      } catch (error) {
        status.events.push(["error", id, failed(error)]);
        render();
      }
    })();
  });
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void refresh();
});
Object.assign(globalThis, {
  __allow: allow,
  __unregister: unregister,
  __startSync: startSync,
  __create: create,
  __signIn: signIn,
  __refresh: refresh,
});
void refresh();
void autofill();
