import { defineHostModule as defineModule } from "#native/module";

export interface BundleVersion {
  id: string;
  created: string;
}

export interface UpdatesHost {
  active(): BundleVersion | null;
  waiting(): BundleVersion | null;
  check(): Promise<BundleVersion | null>;
  ready(): void;
}

export default defineModule<UpdatesHost>("sn.updates", {});
