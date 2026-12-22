import { defineHostModule as defineModule } from "#native/module";

export type ItemKind = "product" | "subscription" | "unknown";

export interface ItemRecord {
  itemId: string;
  title: string;
  description: string;
  kind: ItemKind;
  currency: string;
  value: string;
  subscriptionPeriod: string;
  freeTrialPeriod: string;
  introductoryCurrency: string;
  introductoryValue: string;
  introductoryPeriod: string;
  introductoryCycles: number;
  iconURLs: Array<string>;
}

export interface PurchaseRecord {
  itemId: string;
  purchaseToken: string;
}

export interface PurchaseRequest {
  itemId: string;
  oldItemId: string | null;
  oldPurchaseToken: string | null;
  replacementMode: string | null;
  accountId: string | null;
  profileId: string | null;
}

export interface DigitalGoodsHost {
  provider(): string;
  isAvailable(): Promise<boolean>;
  getDetails(itemIds: Array<string>): Promise<Array<ItemRecord>>;
  listPurchases(): Promise<Array<PurchaseRecord>>;
  listPurchaseHistory(): Promise<Array<PurchaseRecord>>;
  consume(purchaseToken: string): Promise<void>;
  purchase(request: PurchaseRequest): Promise<string>;
}

export default defineModule<DigitalGoodsHost>("sn.digitalGoods", {});
