import { hasFamily, useFamily } from "#native/linked";
import type { ItemRecord, PurchaseRecord } from "./digital-goods.native.ts";
import type { Event } from "./events.ts";
import Native from "./digital-goods.native.ts";
import {
  consumeActivation,
  DOMException,
  EventTarget,
  missingArguments,
  withEventHandlers,
} from "./events.ts";
import { idl, slotted } from "./idl.ts";

const INTERNAL = Symbol("digital-goods");
const FAMILY = "digital-goods";
const STANDARD_METHOD = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const AMOUNT = /^-?\d+(?:\.\d+)?$/;
const CURRENCY = /^[a-z]{3}$/i;
const COMPLETIONS = new Set(["fail", "success", "unknown"]);

type CurrencyAmount = { currency: string; value: string };

type ItemDetails = {
  itemId: string;
  title: string;
  price: CurrencyAmount;
  type?: "product" | "subscription";
  description?: string;
  iconURLs: Array<string>;
  subscriptionPeriod?: string;
  freeTrialPeriod?: string;
  introductoryPrice?: CurrencyAmount;
  introductoryPricePeriod?: string;
  introductoryPriceCycles?: number;
};

function illegal(name: string): TypeError {
  return new TypeError(`Failed to construct '${name}': Illegal constructor`);
}

function constructError(message: string, ErrorType = TypeError): Error {
  return new ErrorType(`Failed to construct 'PaymentRequest': ${message}`);
}

function executeError(
  method: string,
  owner: string,
  message: string,
  name: string,
): DOMException {
  return new DOMException(
    `Failed to execute '${method}' on '${owner}': ${message}`,
    name,
  );
}

function sequence(value: unknown, method: string): Array<string> {
  if (
    value == null ||
    typeof (value as { [Symbol.iterator]?: unknown })[Symbol.iterator] !==
      "function"
  )
    throw new TypeError(
      `Failed to execute '${method}' on 'DigitalGoodsService': The provided value cannot be converted to a sequence.`,
    );
  return Array.from(value as Iterable<unknown>, String);
}

function itemDetails(record: ItemRecord): ItemDetails {
  const details: ItemDetails = {
    itemId: record.itemId,
    title: record.title,
    price: { currency: record.currency, value: record.value },
    iconURLs: [...record.iconURLs],
  };
  if (record.kind !== "unknown") details.type = record.kind;
  if (record.description !== "") details.description = record.description;
  if (record.subscriptionPeriod !== "")
    details.subscriptionPeriod = record.subscriptionPeriod;
  if (record.freeTrialPeriod !== "")
    details.freeTrialPeriod = record.freeTrialPeriod;
  if (record.introductoryPeriod !== "") {
    details.introductoryPrice = {
      currency: record.introductoryCurrency,
      value: record.introductoryValue,
    };
    details.introductoryPricePeriod = record.introductoryPeriod;
  }
  if (record.introductoryCycles > 0)
    details.introductoryPriceCycles = record.introductoryCycles;
  return details;
}

function purchaseDetails(
  records: Array<PurchaseRecord>,
): Array<{ itemId: string; purchaseToken: string }> {
  return records.map(({ itemId, purchaseToken }) => ({
    itemId,
    purchaseToken,
  }));
}

const services = slotted<{ provider: string }>();

export class DigitalGoodsService {
  constructor(...args: Array<unknown>) {
    if (args[0] !== INTERNAL) throw illegal("DigitalGoodsService");
    services.slots.set(this, { provider: String(args[1]) });
  }

  async getDetails(...args: Array<unknown>): Promise<Array<ItemDetails>> {
    services.slot(this);
    if (args.length === 0)
      throw missingArguments("DigitalGoodsService", 1, 0, "getDetails");
    const ids = sequence(args[0], "getDetails");
    if (ids.length === 0)
      throw new TypeError("Must specify at least one item ID.");
    const records = await Native.getDetails(ids);
    return records.map((record) => itemDetails(record));
  }

  async listPurchases(): Promise<
    Array<{ itemId: string; purchaseToken: string }>
  > {
    services.slot(this);
    return purchaseDetails(await Native.listPurchases());
  }

  async listPurchaseHistory(): Promise<
    Array<{ itemId: string; purchaseToken: string }>
  > {
    services.slot(this);
    return purchaseDetails(await Native.listPurchaseHistory());
  }

  async consume(...args: Array<unknown>): Promise<void> {
    services.slot(this);
    if (args.length === 0)
      throw missingArguments("DigitalGoodsService", 1, 0, "consume");
    const token = String(args[0]);
    if (token === "") throw new TypeError("Must specify purchase token.");
    await Native.consume(token);
  }
}

idl(DigitalGoodsService);

for (const name of ["getDetails", "consume"])
  Object.defineProperty(
    Reflect.get(DigitalGoodsService.prototype, name),
    "length",
    { value: 1 },
  );

async function getDigitalGoodsService(
  ...args: Array<unknown>
): Promise<DigitalGoodsService> {
  useFamily(FAMILY);
  if (args.length === 0)
    throw missingArguments("Window", 1, 0, "getDigitalGoodsService");
  const requested = String(args[0]);
  if (requested === "") throw new TypeError("Empty payment method.");
  if (requested !== Native.provider())
    throw new DOMException("unsupported payment method", "OperationError");
  return new DigitalGoodsService(INTERNAL, requested);
}

Object.defineProperty(getDigitalGoodsService, "length", { value: 1 });

type MethodSlot = { method: string; data: string | null };

type RequestSlot = {
  id: string;
  methods: Array<MethodSlot>;
  state: "created" | "interactive" | "closed";
  isQueried: boolean;
};

const requests = slotted<RequestSlot>();

function isUrlMethod(method: string): boolean {
  if (!URL.canParse(method)) return false;
  const url = new URL(method);
  return (
    url.protocol === "https:" && url.username === "" && url.password === ""
  );
}

function serialized(data: unknown): string {
  let text: string | undefined;
  try {
    text = JSON.stringify(data);
  } catch {
    text = undefined;
  }
  if (text === undefined)
    throw constructError(
      "PaymentRequest objects should be JSON-serializable objects",
    );
  return text;
}

function methodSlot(entry: unknown): MethodSlot {
  const read = (key: string, message: string): unknown => {
    if (entry == null || typeof entry !== "object")
      throw constructError(
        `Failed to read the '${key}' property from 'PaymentMethodData': ${message}`,
      );
    return Reflect.get(entry, key);
  };
  const supported = read("supportedMethods", "Required member is undefined.");
  if (supported === undefined)
    throw constructError(
      "Failed to read the 'supportedMethods' property from 'PaymentMethodData': Required member is undefined.",
    );
  const data = read("data", "Failed to convert value to 'object'.");
  if (data != null && typeof data !== "object" && typeof data !== "function")
    throw constructError(
      "Failed to read the 'data' property from 'PaymentMethodData': Failed to convert value to 'object'.",
    );
  return { method: String(supported), data: data as string | null };
}

function amountOf(item: object): CurrencyAmount {
  const amount: unknown = Reflect.get(item, "amount");
  const prefix = `Failed to read the 'total' property from 'PaymentDetailsInit': Failed to read the 'amount' property from 'PaymentItem'`;
  if (amount == null || typeof amount !== "object")
    throw constructError(`${prefix}: Required member is undefined.`);
  const currency: unknown = Reflect.get(amount, "currency");
  if (currency === undefined)
    throw constructError(
      `${prefix}: Failed to read the 'currency' property from 'PaymentCurrencyAmount': Required member is undefined.`,
    );
  const value: unknown = Reflect.get(amount, "value");
  if (value === undefined)
    throw constructError(
      `${prefix}: Failed to read the 'value' property from 'PaymentCurrencyAmount': Required member is undefined.`,
    );
  return { currency: String(currency), value: String(value) };
}

function validateTotal(details: unknown): void {
  const total: unknown =
    details != null && typeof details === "object"
      ? Reflect.get(details, "total")
      : undefined;
  if (total == null || typeof total !== "object")
    throw constructError("required member details is undefined.");
  if (Reflect.get(total, "label") === undefined)
    throw constructError(
      "Failed to read the 'total' property from 'PaymentDetailsInit': Failed to read the 'label' property from 'PaymentItem': Required member is undefined.",
    );
  const { currency, value } = amountOf(total);
  if (!CURRENCY.test(currency))
    throw constructError(
      `'${currency}' is not a valid ISO 4217 currency code, should be well-formed 3-letter alphabetic code.`,
      RangeError,
    );
  if (!AMOUNT.test(value))
    throw constructError(`'${value}' is not a valid amount format for total`);
  if (value.startsWith("-"))
    throw constructError("Total amount value should be non-negative");
}

function storeItem(data: string | null): Record<string, unknown> {
  const parsed: unknown = data == null ? {} : JSON.parse(data);
  return parsed != null && typeof parsed === "object"
    ? (parsed as Record<string, unknown>)
    : {};
}

function optionalString(
  record: Record<string, unknown>,
  key: string,
): string | null {
  const value = record[key];
  return value == null || value === "" ? null : String(value);
}

export class PaymentRequest extends EventTarget {
  declare onpaymentmethodchange: ((event: Event) => void) | null;
  declare onshippingaddresschange: ((event: Event) => void) | null;
  declare onshippingoptionchange: ((event: Event) => void) | null;

  constructor(...args: Array<unknown>) {
    super();
    if (args.length === 0) throw missingArguments("PaymentRequest", 1, 0);
    const [methodData, details] = args;
    if (
      methodData == null ||
      typeof (methodData as { [Symbol.iterator]?: unknown })[
        Symbol.iterator
      ] !== "function"
    )
      throw constructError(
        "The provided value cannot be converted to a sequence.",
      );
    const methods = Array.from(methodData as Iterable<unknown>, methodSlot);
    if (methods.length === 0)
      throw constructError("At least one payment method is required");
    validateTotal(details);
    for (const entry of methods) {
      if (!STANDARD_METHOD.test(entry.method) && !isUrlMethod(entry.method))
        throw constructError(
          "Invalid payment method identifier format",
          RangeError,
        );
      if (entry.data != null) entry.data = serialized(entry.data);
    }
    const id: unknown =
      details != null && typeof details === "object"
        ? Reflect.get(details, "id")
        : undefined;
    requests.slots.set(this, {
      id: id === undefined ? crypto.randomUUID() : String(id),
      methods,
      state: "created",
      isQueried: false,
    });
  }

  get id(): string {
    return requests.slot(this).id;
  }

  get shippingAddress(): null {
    requests.slot(this);
    return null;
  }

  get shippingOption(): null {
    requests.slot(this);
    return null;
  }

  get shippingType(): null {
    requests.slot(this);
    return null;
  }

  async show(): Promise<PaymentResponse> {
    const slot = requests.slot(this);
    if (slot.state !== "created")
      throw executeError(
        "show",
        "PaymentRequest",
        "Already called show() once",
        "InvalidStateError",
      );
    slot.state = "interactive";
    consumeActivation();
    const store = Native.provider();
    const chosen = slot.methods.find((entry) => entry.method === store);
    if (chosen == null) {
      slot.state = "closed";
      throw new DOMException(
        `The payment method "${slot.methods[0]?.method ?? ""}" is not supported.`,
        "NotSupportedError",
      );
    }
    useFamily(FAMILY);
    const item = storeItem(chosen.data);
    const itemId =
      optionalString(item, "itemId") ?? optionalString(item, "sku");
    try {
      if (itemId == null)
        throw new DOMException("Could not parse product ID.", "AbortError");
      const token = await Native.purchase({
        itemId,
        oldItemId: optionalString(item, "oldSku"),
        oldPurchaseToken: optionalString(item, "purchaseToken"),
        replacementMode:
          optionalString(item, "replacementMode") ??
          optionalString(item, "prorationMode"),
        accountId: optionalString(item, "obfuscatedAccountId"),
        profileId: optionalString(item, "obfuscatedProfileId"),
      });
      return new PaymentResponse(INTERNAL, {
        requestId: slot.id,
        methodName: store,
        details: { token, purchaseToken: token },
      });
    } finally {
      slot.state = "closed";
    }
  }

  async abort(): Promise<void> {
    const slot = requests.slot(this);
    if (slot.state !== "interactive")
      throw executeError(
        "abort",
        "PaymentRequest",
        "No show() or retry() in progress, so nothing to abort",
        "InvalidStateError",
      );
    throw executeError(
      "abort",
      "PaymentRequest",
      "Unable to abort the payment",
      "InvalidStateError",
    );
  }

  async canMakePayment(): Promise<boolean> {
    return canPay(requests.slot(this), "canMakePayment");
  }

  async hasEnrolledInstrument(): Promise<boolean> {
    return canPay(requests.slot(this), "hasEnrolledInstrument");
  }
}

async function canPay(slot: RequestSlot, method: string): Promise<boolean> {
  if (slot.state !== "created" || slot.isQueried)
    throw executeError(
      method,
      "PaymentRequest",
      "Cannot query payment request",
      "InvalidStateError",
    );
  slot.isQueried = true;
  const store = Native.provider();
  if (slot.methods.every((entry) => entry.method !== store)) return false;
  return Native.isAvailable();
}

Object.defineProperty(PaymentRequest, "length", { value: 1 });
withEventHandlers(PaymentRequest, [
  "paymentmethodchange",
  "shippingaddresschange",
  "shippingoptionchange",
]);
idl(PaymentRequest);

type ResponseSlot = {
  requestId: string;
  methodName: string;
  details: Record<string, unknown>;
  isComplete: boolean;
};

const responses = slotted<ResponseSlot>();

export class PaymentResponse extends EventTarget {
  declare onpayerdetailchange: ((event: Event) => void) | null;

  constructor(...args: Array<unknown>) {
    super();
    if (args[0] !== INTERNAL) throw illegal("PaymentResponse");
    responses.slots.set(this, {
      ...(args[1] as Omit<ResponseSlot, "isComplete">),
      isComplete: false,
    });
  }

  get requestId(): string {
    return responses.slot(this).requestId;
  }

  get methodName(): string {
    return responses.slot(this).methodName;
  }

  get details(): Record<string, unknown> {
    return responses.slot(this).details;
  }

  get shippingAddress(): null {
    responses.slot(this);
    return null;
  }

  get shippingOption(): null {
    responses.slot(this);
    return null;
  }

  get payerName(): null {
    responses.slot(this);
    return null;
  }

  get payerEmail(): null {
    responses.slot(this);
    return null;
  }

  get payerPhone(): null {
    responses.slot(this);
    return null;
  }

  async complete(result: unknown = "unknown"): Promise<void> {
    const slot = responses.slot(this);
    const value = String(result);
    if (!COMPLETIONS.has(value))
      throw new TypeError(
        `Failed to execute 'complete' on 'PaymentResponse': The provided value '${value}' is not a valid enum value of type PaymentComplete.`,
      );
    if (slot.isComplete)
      throw executeError(
        "complete",
        "PaymentResponse",
        "Already called complete() once",
        "InvalidStateError",
      );
    slot.isComplete = true;
  }

  async retry(): Promise<void> {
    const slot = responses.slot(this);
    throw executeError(
      "retry",
      "PaymentResponse",
      slot.isComplete
        ? "Cannot call retry() because already called complete()"
        : "The payment app doesn't support retry()",
      slot.isComplete ? "InvalidStateError" : "NotSupportedError",
    );
  }

  toJSON(): Record<string, unknown> {
    const slot = responses.slot(this);
    return {
      requestId: slot.requestId,
      methodName: slot.methodName,
      details: slot.details,
      shippingAddress: null,
      shippingOption: null,
      payerName: null,
      payerEmail: null,
      payerPhone: null,
    };
  }
}

withEventHandlers(PaymentResponse, ["payerdetailchange"]);
idl(PaymentResponse);

function isLinked(): boolean {
  return hasFamily(FAMILY) && Native.supported;
}

export function installDigitalGoods(): Record<string, unknown> {
  if (!isLinked()) return {};
  return {
    getDigitalGoodsService,
    DigitalGoodsService,
    PaymentRequest,
    PaymentResponse,
  };
}
