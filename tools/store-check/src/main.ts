import { appleSignIn } from "@nativium/core/native";

type Purchase = { itemId: string; purchaseToken: string };
type Store = {
  getDetails: (ids: Array<string>) => Promise<Array<unknown>>;
  listPurchases: () => Promise<Array<Purchase>>;
  listPurchaseHistory: () => Promise<Array<Purchase>>;
  consume: (token: string) => Promise<void>;
};

declare global {
  function getDigitalGoodsService(provider: string): Promise<Store>;
}

const PROVIDERS = [
  "https://apps.apple.com/billing",
  "https://play.google.com/billing",
];
const COINS = "dev.nativium.check.coins";
const PRO = "dev.nativium.check.pro";
const MONTHLY = "dev.nativium.check.monthly";
const APPLE_CLIENT = "dev.nativium.check.web";
const APPLE_RETURN = "https://check.nativium.dev/apple/callback";
const TOTAL = { label: "Total", amount: { currency: "USD", value: "0" } };
const lines: Array<string> = [];
const output = document.querySelector("#log");

function log(line: string): void {
  lines.push(line);
  if (output != null) output.textContent = lines.join("\n");
}

async function step<T>(
  label: string,
  run: () => Promise<T>,
  show: (value: T) => string,
): Promise<T | null> {
  try {
    const value = await run();
    log(`ok ${label}: ${show(value)}`);
    return value;
  } catch (error) {
    const { name, message } = error as Error;
    log(`no ${label}: ${name}: ${message}`);
    return null;
  }
}

function items(list: Array<Purchase>): string {
  return list.map((purchase) => purchase.itemId).join(", ");
}

async function buy(provider: string, sku: string): Promise<string | null> {
  const request = new PaymentRequest(
    [{ supportedMethods: provider, data: { sku } }],
    { total: TOTAL },
  );
  const response = await step(
    `buy ${sku}`,
    async () => request.show(),
    (result) => result.methodName,
  );
  if (response == null) return null;
  await response.complete("success");
  return (response.details as Purchase).purchaseToken;
}

async function check(): Promise<string> {
  lines.length = 0;
  let found: { provider: string; store: Store } | null = null;
  for (const provider of PROVIDERS) {
    const store = await step(
      `service ${provider}`,
      async () => globalThis.getDigitalGoodsService(provider),
      () => "connected",
    );
    if (store != null) {
      found = { provider, store };
      break;
    }
  }
  if (found == null) return lines.join("\n");
  const { provider, store } = found;
  await step(
    "canMakePayment",
    async () =>
      new PaymentRequest([{ supportedMethods: provider }], {
        total: TOTAL,
      }).canMakePayment(),
    String,
  );
  await step(
    "details",
    async () => store.getDetails([COINS, PRO, MONTHLY]),
    (list) => JSON.stringify(list),
  );
  await step("purchases", async () => store.listPurchases(), items);
  const coins = await buy(provider, COINS);
  await step("purchases after coins", async () => store.listPurchases(), items);
  if (coins != null) {
    await step(
      "consume coins",
      async () => store.consume(coins),
      () => "",
    );
    await step(
      "consume coins again",
      async () => store.consume(coins),
      () => "",
    );
  }
  await step(
    "purchases after consume",
    async () => store.listPurchases(),
    items,
  );
  await buy(provider, PRO);
  await buy(provider, MONTHLY);
  await step("purchases at the end", async () => store.listPurchases(), items);
  await step("history", async () => store.listPurchaseHistory(), items);
  return lines.join("\n");
}

function claims(token: string): Record<string, unknown> {
  const [, payload = ""] = token.split(".", 2);
  const base64 = payload.replaceAll("-", "+").replaceAll("_", "/");
  return JSON.parse(
    atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "=")),
  ) as Record<string, unknown>;
}

async function apple(): Promise<string> {
  lines.length = 0;
  const nonce = crypto.randomUUID();
  const response = await step(
    "sign in",
    async () =>
      appleSignIn.signIn({
        clientId: APPLE_CLIENT,
        redirectURI: APPLE_RETURN,
        scope: "name email",
        nonce,
      }),
    ({ authorization, user }) =>
      `code of ${authorization.code.length} characters, state ${authorization.state == null ? "absent" : "present"}, user ${user == null ? "absent" : `with ${Object.keys(user).join(" and ")}`}`,
  );
  if (response != null) {
    const token = claims(response.authorization.id_token);
    log(
      `ok id_token: iss ${String(token.iss)}, aud ${String(token.aud)}, nonce ${token.nonce === nonce ? "matches" : "differs"}`,
    );
  }
  return lines.join("\n");
}

document.querySelector("#run")?.addEventListener("click", () => {
  void check();
});
document.querySelector("#apple")?.addEventListener("click", () => {
  void apple();
});
Object.assign(globalThis, { apple, check });
