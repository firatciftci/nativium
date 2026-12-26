import type { RouteConfig } from "@react-router/dev/routes";
import { index, route } from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),
  route("about", "routes/about.tsx"),
  route("form", "routes/form.tsx"),
  route("moved", "routes/moved.tsx"),
  route("broken", "routes/broken.tsx"),
  route("sign-in", "routes/sign-in.ts"),
] satisfies RouteConfig;
