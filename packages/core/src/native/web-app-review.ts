export class AppReview {
  get supported(): boolean {
    return false;
  }

  async request(): Promise<void> {}
}

export const appReview: AppReview = new AppReview();
