import { defineHostModule as defineModule } from "#native/module";

export type OtpStatus = "received" | "declined" | "timeout" | "unavailable";

export interface OtpReceipt {
  status: OtpStatus;
  message: string;
}

export interface CredentialsHost {
  isAvailable(): Promise<boolean>;
  create(request: string): Promise<string>;
  get(request: string): Promise<string>;
  cancel(): void;
  googleIdToken(
    clientId: string,
    nonce: string,
    isAutoSelect: boolean,
    isAuthorizedOnly: boolean,
  ): Promise<string>;
  receiveOtp(): Promise<OtpReceipt>;
  stopOtp(): void;
}

export default defineModule<CredentialsHost>("sn.credentials", {});
