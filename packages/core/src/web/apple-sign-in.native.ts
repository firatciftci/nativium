import { defineHostModule as defineModule } from "#native/module";

export interface AppleSignInRequest {
  scopes: Array<string>;
  state: string;
  nonce: string;
}

export interface AppleSignInRecord {
  code: string;
  idToken: string;
  state: string;
  email: string;
  givenName: string;
  familyName: string;
}

export interface AppleSignInHost {
  signInWithApple(request: AppleSignInRequest): Promise<AppleSignInRecord>;
  cancel(): void;
}

export default defineModule<AppleSignInHost>("sn.appleSignIn", {});
