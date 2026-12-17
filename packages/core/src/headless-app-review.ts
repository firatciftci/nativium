export class HeadlessAppReview {
  available = true;
  requests = 0;

  stubs(): Record<string, (...args: Array<never>) => unknown> {
    return {
      canRequestReview: () => this.available,
      requestReview: async () => {
        this.requests += 1;
      },
    };
  }
}
