import type { DeclaredPolicy } from "./web/csp.ts";

export type Recorded = {
  status: number;
  headers: Array<[string, string]>;
  body: string;
};
export type PagePolicies = {
  first: string;
  pages: Array<{ names: Array<string>; policies: Array<DeclaredPolicy> }>;
  data: { policies: Array<DeclaredPolicy>; isSameAsPage: boolean } | null;
};
export type Routes = {
  id: string;
  responses: Record<string, Recorded>;
  policies?: PagePolicies;
};

export const ROUTES = "__nativium_routes";
export const PAGE_DATA = "__nativium_page_data";
export const PAGE_POLICIES = "__nativium_page_policies";

export function bundledRoutes(): Routes | null {
  return (Reflect.get(globalThis, ROUTES) as Routes | undefined) ?? null;
}
