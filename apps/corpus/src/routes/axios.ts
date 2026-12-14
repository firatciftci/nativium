import axios, { AxiosError } from "axios";
import type { Route } from "#probe";

const route: Route = async (_root, probe) => {
  const client = axios.create({ baseURL: "/", timeout: 5000 });
  const seen: Array<string> = [];
  client.interceptors.request.use((config) => {
    seen.push(`request ${config.url ?? ""}`);
    config.headers.set("x-corpus", "1");
    return config;
  });
  client.interceptors.response.use((response) => {
    seen.push(`response ${response.status}`);
    return response;
  });
  let progress = 0;
  const data = await client.get<{ name: string; items: Array<number> }>(
    "fixtures/data.json",
    {
      onDownloadProgress: (event) => {
        progress = event.loaded;
      },
    },
  );
  probe.equal("json", data.data, { name: "corpus", items: [1, 2, 3] });
  probe.equal("status", data.status, 200);
  probe.ok(
    "content type",
    String(data.headers["content-type"]).includes("json"),
    data.headers["content-type"],
  );
  probe.ok("download progress", progress > 0, progress);
  const text = await client.get<string>("fixtures/data.json", {
    responseType: "text",
  });
  probe.equal("text", typeof text.data, "string");
  const buffer = await client.get<ArrayBuffer>("fixtures/data.json", {
    responseType: "arraybuffer",
  });
  probe.equal("arraybuffer", buffer.data instanceof ArrayBuffer, true);
  try {
    await client.get("fixtures/missing.json", {
      headers: { Accept: "application/json" },
    });
    probe.ok("404 rejects", false);
  } catch (error) {
    probe.equal(
      "404",
      error instanceof AxiosError ? error.response?.status : String(error),
      404,
    );
  }
  const viaFetch = await axios.get<{ name: string }>("/fixtures/data.json", {
    adapter: "fetch",
  });
  probe.equal("fetch adapter", viaFetch.data.name, "corpus");
  const controller = new AbortController();
  const aborted = client.get("fixtures/data.json", {
    signal: controller.signal,
  });
  controller.abort();
  try {
    await aborted;
    probe.ok("abort rejects", false);
  } catch (error) {
    probe.equal("canceled", axios.isCancel(error), true);
  }
  probe.equal("interceptors", seen.slice(0, 2), [
    "request fixtures/data.json",
    "response 200",
  ]);
};

export default route;
