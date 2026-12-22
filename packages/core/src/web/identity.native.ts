import { defineHostModule as defineModule } from "#native/module";

export interface IdentityHost {
  choose(request: string): Promise<number>;
  signIn(url: string): Promise<string>;
  cancel(): void;
}

export default defineModule<IdentityHost>("sn.identity", {});
