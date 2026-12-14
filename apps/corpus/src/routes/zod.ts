import { z } from "zod";
import type { Route } from "#probe";

const route: Route = async (_root, probe) => {
  const User = z.object({
    name: z.string().min(2),
    email: z.email(),
    age: z.number().int().positive().optional(),
    tags: z.array(z.string()).default([]),
    joined: z.coerce.date(),
  });
  const user = User.parse({
    name: "Ada",
    email: "ada@example.com",
    joined: "2024-01-31T00:00:00.000Z",
  });
  probe.equal("parsed tags", user.tags, []);
  probe.equal(
    "coerced date",
    user.joined.toISOString(),
    "2024-01-31T00:00:00.000Z",
  );
  const failed = User.safeParse({
    name: "A",
    email: "nope",
    age: -1,
    joined: "x",
  });
  probe.equal("safeParse success", failed.success, false);
  const issues = failed.error?.issues.map(
    (issue) => `${issue.path.join(".")}:${issue.code}`,
  );
  probe.observe("issues", issues);
  probe.equal("issue paths", issues, [
    "name:too_small",
    "email:invalid_format",
    "age:too_small",
    "joined:invalid_type",
  ]);
  probe.observe(
    "pretty",
    failed.error == null ? null : z.prettifyError(failed.error),
  );
  const Slug = z
    .string()
    .transform((value) => value.trim().toLowerCase().replaceAll(/\s+/g, "-"));
  probe.equal("transform", Slug.parse("  Hello World "), "hello-world");
  const Unique = z.string().refine(async (value) => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    return value !== "taken";
  }, "taken");
  const refined = await Unique.safeParseAsync("taken");
  probe.equal("async refine", refined.success, false);
  probe.equal(
    "json schema",
    z.toJSONSchema(z.object({ id: z.number() })).type,
    "object",
  );
};

export default route;
