import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = () => ({ message: "From the server" });
