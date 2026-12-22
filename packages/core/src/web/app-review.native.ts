import { defineHostModule as defineModule } from "#native/module";

export interface AppReviewHost {
  canRequestReview(): boolean;
  requestReview(): Promise<void>;
}

export default defineModule<AppReviewHost>("sn.appReview", {});
