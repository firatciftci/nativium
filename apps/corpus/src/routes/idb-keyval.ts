import {
  clear,
  createStore,
  del,
  entries,
  get,
  getMany,
  keys,
  set,
  setMany,
  update,
} from "idb-keyval";
import type { Route } from "#probe";

const route: Route = async (_root, probe) => {
  const store = createStore("corpus-keyval", "items");
  await clear(store);
  await set("hello", { world: [1, 2] }, store);
  probe.equal("get", await get("hello", store), { world: [1, 2] });
  await setMany(
    [
      ["a", 1],
      ["b", new Date(0)],
      [3, new Blob(["blob"])],
    ],
    store,
  );
  const [a, b] = await getMany<unknown>(["a", "b"], store);
  probe.equal("getMany", [a, b instanceof Date], [1, true]);
  const blob = await get<Blob>(3, store);
  probe.equal("blob", await blob?.text(), "blob");
  await update<number>("a", (value = 0) => value + 1, store);
  probe.equal("update", await get("a", store), 2);
  await del("hello", store);
  const stored = await keys(store);
  probe.equal("keys", stored.map(String).toSorted(), ["3", "a", "b"]);
  const all = await entries(store);
  probe.equal("entries", all.length, 3);
  await set("default", "store");
  probe.equal("default store", await get("default"), "store");
  await clear(store);
};

export default route;
