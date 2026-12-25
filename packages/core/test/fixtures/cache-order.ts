export async function cacheOrder(
  base: string,
): Promise<Record<string, unknown>> {
  const url = `${base}/item`;
  const text = async (
    found: Promise<Response | undefined>,
  ): Promise<string | null> => {
    const response = await found;
    return response == null ? null : response.text();
  };
  const slow = (value: string, delay: number): Response =>
    new Response(
      new ReadableStream<Uint8Array<ArrayBuffer>>({
        async start(controller) {
          await new Promise((resolve) => {
            setTimeout(resolve, delay);
          });
          controller.enqueue(new TextEncoder().encode(value));
          controller.close();
        },
      }),
    );
  const relaunch =
    (Reflect.get(globalThis, "relaunch") as (() => void) | undefined) ??
    (() => {});
  const out: Record<string, unknown> = {};
  const run = async (
    name: string,
    body: (cache: Cache) => Promise<unknown>,
  ): Promise<void> => {
    await caches.delete("order");
    const cache = await caches.open("order");
    const result = await body(cache);
    relaunch();
    const again = await caches.open("order");
    const keys = await again.keys();
    out[name] = [result, await text(again.match(url)), keys.length];
  };
  await run("put put", async (cache) =>
    Promise.all([
      cache.put(url, new Response("older")),
      cache.put(url, new Response("newer")),
    ]),
  );
  await run("slow put, quick put", async (cache) =>
    Promise.all([
      cache.put(url, slow("older", 100)),
      cache.put(url, new Response("newer")),
    ]),
  );
  await run("delete put", async (cache) => {
    await cache.put(url, new Response("older"));
    return Promise.all([
      cache.delete(url),
      cache.put(url, new Response("newer")),
    ]);
  });
  await run("match put", async (cache) => {
    await cache.put(url, new Response("older"));
    return Promise.all([
      text(cache.match(url)),
      cache.put(url, new Response("newer")),
    ]);
  });
  await run("match delete", async (cache) => {
    await cache.put(url, new Response("older"));
    return Promise.all([text(cache.match(url)), cache.delete(url)]);
  });
  await run("delete match", async (cache) => {
    await cache.put(url, new Response("older"));
    return Promise.all([cache.delete(url), text(cache.match(url))]);
  });
  await run("delete delete", async (cache) => {
    await cache.put(url, new Response("older"));
    return Promise.all([cache.delete(url), cache.delete(url)]);
  });
  await run("delete cache, put", async (cache) => {
    await cache.put(url, new Response("older"));
    const [isDeleted] = await Promise.all([
      caches.delete("order"),
      cache.put(url, new Response("newer")),
    ]);
    return isDeleted;
  });
  await run("put, delete cache", async (cache) => {
    const [, isDeleted] = await Promise.all([
      cache.put(url, new Response("older")),
      caches.delete("order"),
    ]);
    return isDeleted;
  });
  await run("delete cache, open", async (cache) => {
    await cache.put(url, new Response("older"));
    const [isDeleted, opened] = await Promise.all([
      caches.delete("order"),
      caches.open("order"),
    ]);
    await opened.put(url, new Response("newer"));
    return isDeleted;
  });
  await run("match in every cache, delete cache", async (cache) => {
    await cache.put(url, new Response("older"));
    return Promise.all([text(caches.match(url)), caches.delete("order")]);
  });
  await run("match in every cache, put", async (cache) => {
    await cache.put(url, new Response("older"));
    return Promise.all([
      text(caches.match(url)),
      cache.put(url, new Response("newer")),
    ]);
  });
  await run("match in every cache, delete", async (cache) => {
    await cache.put(url, new Response("older"));
    return Promise.all([text(caches.match(url)), cache.delete(url)]);
  });
  await run(
    "after a launch, match in every cache, delete cache",
    async (cache) => {
      await cache.put(url, new Response("older"));
      relaunch();
      return Promise.all([
        text(caches.match(url)),
        caches.delete("order"),
        caches.has("order"),
        text(caches.match(url)),
      ]);
    },
  );
  await run("after a launch, delete a searched cache, open", async (cache) => {
    await cache.put(url, new Response("older"));
    relaunch();
    const reopen = async (): Promise<void> => {
      const reopened = await caches.open("order");
      await reopened.put(url, new Response("newer"));
    };
    return Promise.all([
      text(caches.match(url)),
      caches.delete("order"),
      reopen(),
    ]);
  });
  for (const kind of ["delete", "put"])
    await run(
      `after a launch, match in every cache, ${kind}`,
      async (cache) => {
        await cache.put(url, new Response("older"));
        const other = await caches.open("other");
        await other.put(`${url}/other`, new Response("other"));
        relaunch();
        const opened = await caches.open("other");
        const found = await Promise.all([
          text(caches.match(url)),
          text(caches.match(`${url}/other`)),
          kind === "delete"
            ? opened.delete(`${url}/other`)
            : opened.put(`${url}/other`, new Response("newer")),
        ]);
        return [found, await caches.delete("other")];
      },
    );
  await run("put, keys, delete, keys", async (cache) => {
    await cache.put(url, new Response("older"));
    const [first, isDeleted, second] = await Promise.all([
      cache.keys(),
      cache.delete(url),
      cache.keys(),
    ]);
    return [first.length, isDeleted, second.length];
  });
  await run("a deleted cache's handle", async (cache) => {
    await cache.put(url, new Response("older"));
    await caches.delete("order");
    await cache.put(url, new Response("newer"));
    const names = await caches.keys();
    const reopened = await caches.open("order");
    await reopened.put(url, new Response("newest"));
    return [names.includes("order"), await cache.delete(url)];
  });
  await run("open, delete cache", async () => {
    const [opened, isDeleted, hasOther] = await Promise.all([
      caches.open("other"),
      caches.delete("other"),
      caches.has("other"),
    ]);
    await opened.put(url, new Response("newer"));
    const names = await caches.keys();
    return [isDeleted, hasOther, names];
  });
  return out;
}
