import { customAlphabet, nanoid } from "nanoid";
import type { Route } from "#probe";

const route: Route = async (_root, probe) => {
  const id = nanoid();
  probe.equal("length", id.length, 21);
  probe.ok("url-safe alphabet", /^[\w-]+$/.test(id), id);
  const ids = new Set(Array.from({ length: 2000 }, () => nanoid()));
  probe.equal("unique", ids.size, 2000);
  const digits = customAlphabet("0123456789", 8);
  probe.ok("custom alphabet", /^\d{8}$/.test(digits()));
  probe.equal("custom size", nanoid(10).length, 10);
};

export default route;
