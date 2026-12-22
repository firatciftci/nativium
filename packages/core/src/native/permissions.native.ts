import { defineHostModule as defineModule } from "./module.ts";

export interface PermissionsHost {
  openSettings(): Promise<void>;
}

export default defineModule<PermissionsHost>("sn.permissions", {});
