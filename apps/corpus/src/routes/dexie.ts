import type { EntityTable } from "dexie";
import { Dexie, liveQuery } from "dexie";
import type { Route } from "#probe";

type Friend = { id: number; name: string; age: number; tags: Array<string> };

const route: Route = async (_root, probe) => {
  await Dexie.delete("corpus-friends");
  const db = new Dexie("corpus-friends") as Dexie & {
    friends: EntityTable<Friend, "id">;
  };
  db.version(1).stores({ friends: "++id, name, age, *tags" });
  const seen: Array<number> = [];
  const subscription = liveQuery(async () =>
    db.friends.where("age").above(30).count(),
  ).subscribe({ next: (count) => seen.push(count) });
  await db.friends.bulkAdd([
    { name: "Ada", age: 36, tags: ["math"] },
    { name: "Alan", age: 41, tags: ["math", "code"] },
    { name: "Grace", age: 29, tags: ["code"] },
  ]);
  probe.equal("count", await db.friends.count(), 3);
  const ranged = await db.friends.where("age").between(30, 50).sortBy("age");
  probe.equal(
    "index range",
    ranged.map((friend: Friend) => friend.name),
    ["Ada", "Alan"],
  );
  const tagged = await db.friends.where("tags").equals("code").toArray();
  probe.equal(
    "multi-entry",
    tagged.map((friend: Friend) => friend.name).toSorted(),
    ["Alan", "Grace"],
  );
  probe.equal(
    "startsWith",
    await db.friends.where("name").startsWithIgnoreCase("a").count(),
    2,
  );
  await db.transaction("rw", db.friends, async () => {
    await db.friends.where("name").equals("Grace").modify({ age: 31 });
  });
  await probe.waitFor("liveQuery saw the change", () => seen.at(-1) === 3);
  try {
    await db.transaction("rw", db.friends, async () => {
      await db.friends.add({ name: "Temp", age: 1, tags: [] });
      throw new Error("rollback");
    });
  } catch {}
  probe.equal("rolled back", await db.friends.count(), 3);
  subscription.unsubscribe();
  db.close();
  await Dexie.delete("corpus-friends");
};

export default route;
