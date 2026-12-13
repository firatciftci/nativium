import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = () => ({ items: ["Item 1", "Item 2"] });
