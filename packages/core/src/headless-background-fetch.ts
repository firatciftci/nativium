import { nodeFetch } from "./headless-web.ts";

type Emit = (event: string, detail: unknown) => void;

type Download = {
  url: string;
  method: string;
  headers: Array<Array<string>>;
  body: ArrayBuffer | null;
};

type Outcome = {
  status: number;
  url: string;
  headers: Array<Array<string>>;
  error: string;
};

type State = {
  key: string;
  downloaded: number;
  uploaded: number;
  isFinished: boolean;
  failure: string;
  outcomes: Array<Outcome>;
};

export type HeadlessBackgroundFetchJob = {
  key: string;
  title: string;
  icon: string;
  downloadTotal: number;
  requests: Array<Download>;
};

type Running = {
  job: HeadlessBackgroundFetchJob;
  state: State;
  bodies: Array<ArrayBuffer>;
  abort: AbortController;
};

export class HeadlessBackgroundFetch {
  private readonly emit: Emit;
  private readonly running = new Map<string, Running>();

  constructor(emit: Emit) {
    this.emit = emit;
  }

  private snapshot(entry: Running): void {
    this.emit("progressed", structuredClone(entry.state));
  }

  private async run(entry: Running): Promise<void> {
    const { job, state, abort } = entry;
    for (const [index, request] of job.requests.entries()) {
      if (state.isFinished) return;
      const outcome = state.outcomes[index]!;
      try {
        const response = await nodeFetch(request.url, {
          method: request.method,
          headers: request.headers.map(
            ([name = "", value = ""]): [string, string] => [name, value],
          ),
          body: request.body,
          signal: abort.signal,
        });
        state.uploaded += request.body?.byteLength ?? 0;
        outcome.status = response.status;
        outcome.url = response.url;
        outcome.headers = [...response.headers.entries()];
        const isOk = response.ok;
        const length = Number(response.headers.get("content-length") ?? "0");
        if (
          isOk &&
          job.downloadTotal > 0 &&
          state.downloaded + length > job.downloadTotal
        ) {
          abort.abort();
          state.failure = "download-total-exceeded";
          break;
        }
        const body = await response.arrayBuffer();
        if (isOk) {
          entry.bodies[index] = body;
          state.downloaded += body.byteLength;
        }
      } catch {
        if (entry.state.isFinished) return;
        outcome.error = "fetch-error";
      }
      this.snapshot(entry);
    }
    if (state.isFinished) return;
    state.isFinished = true;
    this.snapshot(entry);
  }

  get jobs(): Array<HeadlessBackgroundFetchJob> {
    return [...this.running.values()].map((entry) => entry.job);
  }

  click(key: string): void {
    this.emit("clicked", key);
  }

  stubs(): Record<string, (...args: Array<never>) => unknown> {
    return {
      start: async (job: HeadlessBackgroundFetchJob) => {
        const entry: Running = {
          job,
          state: {
            key: job.key,
            downloaded: 0,
            uploaded: 0,
            isFinished: false,
            failure: "",
            outcomes: job.requests.map(() => ({
              status: -1,
              url: "",
              headers: [],
              error: "",
            })),
          },
          bodies: [],
          abort: new AbortController(),
        };
        this.running.set(job.key, entry);
        void this.run(entry);
      },
      abort: (key: string) => {
        const entry = this.running.get(key);
        if (entry == null || entry.state.isFinished) return;
        entry.state.isFinished = true;
        entry.state.failure = "aborted";
        entry.abort.abort();
        this.snapshot(entry);
      },
      states: async () =>
        [...this.running.values()].map((entry) => structuredClone(entry.state)),
      body: async (key: string, index: number) =>
        this.running.get(key)?.bodies[index] ?? new ArrayBuffer(0),
      update: (key: string, title: string, icon: string) => {
        const entry = this.running.get(key);
        if (entry != null) Object.assign(entry.job, { title, icon });
      },
      discard: (key: string) => {
        this.running.delete(key);
      },
    };
  }
}
