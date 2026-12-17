import Native from "#web/app-review.native";

export class AppReview {
  get supported(): boolean {
    return Native.supported && Native.canRequestReview();
  }

  async request(): Promise<void> {
    if (this.supported) await Native.requestReview();
  }
}

export const appReview: AppReview = new AppReview();
