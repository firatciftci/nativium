import { defineModule } from "#native/module";

export interface CredentialsHost {
  isAvailable(): Promise<boolean>;
  create(request: string): Promise<string>;
  get(request: string): Promise<string>;
  cancel(): void;
}

export default defineModule<CredentialsHost>("sn.credentials", {});
