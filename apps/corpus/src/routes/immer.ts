import type { Patch } from "immer";
import {
  enableMapSet,
  enablePatches,
  produce,
  produceWithPatches,
} from "immer";
import type { Route } from "#probe";

enableMapSet();
enablePatches();

const route: Route = async (_root, probe) => {
  const base = {
    todos: [
      { id: 1, done: false },
      { id: 2, done: false },
    ],
    tags: new Map([["a", 1]]),
  };
  const next = produce(base, (draft) => {
    const first = draft.todos[0];
    if (first != null) first.done = true;
    draft.todos.push({ id: 3, done: false });
    draft.tags.set("b", 2);
  });
  probe.equal("base untouched", base.todos[0]?.done, false);
  probe.equal("updated", next.todos[0]?.done, true);
  probe.ok("structural sharing", next.todos[1] === base.todos[1]);
  probe.equal("frozen", Object.isFrozen(next.todos), true);
  probe.equal(
    "map draft",
    [...next.tags],
    [
      ["a", 1],
      ["b", 2],
    ],
  );
  const [, patches] = produceWithPatches(base, (draft) => {
    draft.todos.shift();
  });
  probe.observe(
    "patches",
    patches.map((patch: Patch) => `${patch.op}:${patch.path.join("/")}`),
  );
  probe.ok("patch count", patches.length > 0);
};

export default route;
