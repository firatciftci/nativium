import {
  focusManager,
  onlineManager,
  QueryClient,
  QueryObserver,
} from "@tanstack/query-core";
import type { Route } from "#probe";

const route: Route = async (_root, probe) => {
  const client = new QueryClient({
    defaultOptions: { queries: { retryDelay: 1 } },
  });
  client.mount();
  let calls = 0;
  const fetchTodos = async (): Promise<Array<string>> => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 10));
    return ["write", "test"];
  };
  probe.equal(
    "query",
    await client.query({
      queryKey: ["todos"],
      queryFn: fetchTodos,
      staleTime: 60_000,
    }),
    ["write", "test"],
  );
  await client.query({
    queryKey: ["todos"],
    queryFn: fetchTodos,
    staleTime: 60_000,
  });
  probe.equal("cached", calls, 1);
  const observer = new QueryObserver(client, {
    queryKey: ["todos"],
    queryFn: fetchTodos,
  });
  const statuses: Array<string> = [];
  const unsubscribe = observer.subscribe((result) =>
    statuses.push(`${result.status}/${result.fetchStatus}`),
  );
  await client.invalidateQueries({ queryKey: ["todos"] });
  await probe.waitFor("refetched", () => calls >= 2);
  probe.ok(
    "observer saw a fetch",
    statuses.includes("success/fetching") && statuses.at(-1) === "success/idle",
    statuses,
  );
  let attempts = 0;
  const failed = await client.query({
    queryKey: ["flaky"],
    retry: 2,
    queryFn: async () => {
      attempts += 1;
      if (attempts < 3) throw new Error("flaky");
      return "ok";
    },
  });
  probe.equal("retry", [failed, attempts], ["ok", 3]);
  probe.equal("online", onlineManager.isOnline(), true);
  probe.equal(
    "focused",
    focusManager.isFocused(),
    document.visibilityState !== "hidden",
  );
  unsubscribe();
  client.unmount();
  client.clear();
};

export default route;
