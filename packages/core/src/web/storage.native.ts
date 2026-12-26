import { defineHostModule as defineModule } from "#native/module";

export interface StoreEstimate {
  usage: number;
  quota: number;
}

export interface StorageHost {
  session(origin: string): Record<string, string>;
  setSession(origin: string, key: string, value: string | null): void;
  clearSession(origin: string): void;
  sessionVersion(origin: string): number;
  read(
    origin: string,
    ranges: ArrayBuffer,
    limit: number | null,
    isReverse: boolean,
  ): Promise<ArrayBuffer>;
  readNow(
    origin: string,
    ranges: ArrayBuffer,
    limit: number | null,
    isReverse: boolean,
  ): ArrayBuffer;
  write(origin: string, ops: ArrayBuffer, isStrict: boolean): number;
  written(id: number): Promise<void>;
  writtenNow(id: number): void;
  estimate(origin: string): StoreEstimate;
}

export default defineModule<StorageHost>("sn.storage", {});
