export type Recorded = {
  status: number;
  headers: Array<[string, string]>;
  body: string;
};
export type Routes = { id: string; responses: Record<string, Recorded> };

export const ROUTES = "__nativium_routes";
export const PAGE_DATA = "__nativium_page_data";
