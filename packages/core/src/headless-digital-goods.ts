import type {
  ItemRecord,
  PurchaseRequest,
} from "./web/digital-goods.native.ts";

export type HeadlessItem = {
  itemId: string;
  title: string;
  price: { currency: string; value: string };
  type?: "product" | "subscription";
  description?: string;
  subscriptionPeriod?: string;
  freeTrialPeriod?: string;
  introductoryPrice?: { currency: string; value: string };
  introductoryPricePeriod?: string;
  introductoryPriceCycles?: number;
  iconURLs?: Array<string>;
};

export class HeadlessDigitalGoods {
  private finish: ((outcome: Error | string) => void) | null = null;
  private tokens = 0;
  provider = "https://play.google.com/billing";
  isAvailable = true;
  failure: string | null = null;
  items: Array<HeadlessItem> = [];
  readonly owned: Array<{ itemId: string; purchaseToken: string }> = [];
  readonly history: Array<{ itemId: string; purchaseToken: string }> = [];
  request: {
    itemId: string;
    oldItemId: string | null;
    oldPurchaseToken: string | null;
    replacementMode: string | null;
    accountId: string | null;
    profileId: string | null;
  } | null = null;

  private settle(outcome: Error | string): void {
    const { finish } = this;
    if (finish == null) throw new Error("no purchase sheet is open");
    this.finish = null;
    this.request = null;
    finish(outcome);
  }

  private check(): void {
    if (this.failure != null)
      throw new DOMException(this.failure, "OperationError");
  }

  private record(item: HeadlessItem): ItemRecord {
    return {
      itemId: item.itemId,
      title: item.title,
      description: item.description ?? "",
      kind: item.type ?? "unknown",
      currency: item.price.currency,
      value: item.price.value,
      subscriptionPeriod: item.subscriptionPeriod ?? "",
      freeTrialPeriod: item.freeTrialPeriod ?? "",
      introductoryCurrency: item.introductoryPrice?.currency ?? "",
      introductoryValue: item.introductoryPrice?.value ?? "",
      introductoryPeriod: item.introductoryPricePeriod ?? "",
      introductoryCycles: item.introductoryPriceCycles ?? 0,
      iconURLs: item.iconURLs ?? [],
    };
  }

  get isOpen(): boolean {
    return this.finish != null;
  }

  approve(): string {
    const { request } = this;
    if (request == null) throw new Error("no purchase sheet is open");
    this.tokens += 1;
    const token = `purchase-token-${this.tokens}`;
    const record = { itemId: request.itemId, purchaseToken: token };
    this.owned.push(record);
    const index = this.history.findIndex(
      (entry) => entry.itemId === request.itemId,
    );
    if (index !== -1) this.history.splice(index, 1);
    this.history.push(record);
    this.settle(token);
    return token;
  }

  cancel(): void {
    this.settle(new DOMException("Request cancelled", "AbortError"));
  }

  stubs(): Record<string, (...args: Array<never>) => unknown> {
    return {
      provider: () => this.provider,
      isAvailable: async () => this.isAvailable,
      getDetails: async (ids: Array<string>) => {
        this.check();
        return this.items
          .filter((item) => ids.includes(item.itemId))
          .map((item) => this.record(item));
      },
      listPurchases: async () => {
        this.check();
        return this.owned.map((record) => ({ ...record }));
      },
      listPurchaseHistory: async () => {
        this.check();
        return this.history.map((record) => ({ ...record }));
      },
      consume: async (token: string) => {
        this.check();
        const index = this.owned.findIndex(
          (record) => record.purchaseToken === token,
        );
        if (index === -1)
          throw new DOMException("itemNotOwned", "OperationError");
        this.owned.splice(index, 1);
      },
      purchase: async (request: PurchaseRequest) => {
        if (this.failure != null)
          throw new DOMException(this.failure, "AbortError");
        if (this.items.every((item) => item.itemId !== request.itemId))
          throw new DOMException(
            "The store didn't find the item",
            "AbortError",
          );
        if (this.owned.some((record) => record.itemId === request.itemId))
          throw new DOMException("itemAlreadyOwned", "AbortError");
        if (this.finish != null)
          throw new DOMException(
            "Another purchase is in progress",
            "AbortError",
          );
        this.request = request;
        const outcome = await new Promise<Error | string>((resolve) => {
          this.finish = resolve;
        });
        if (outcome instanceof Error) throw outcome;
        return outcome;
      },
    };
  }
}
