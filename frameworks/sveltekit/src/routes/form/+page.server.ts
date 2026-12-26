import type { Actions, PageServerLoad } from "./$types";

export const load: PageServerLoad = ({ cookies }) => ({
  user: cookies.get("user") ?? "nobody",
});

export const actions: Actions = {
  default: async ({ cookies, request }) => {
    const who = String((await request.formData()).get("who"));
    cookies.set("user", who, { path: "/" });
    return { sent: `Hello from the action, ${who}` };
  },
};
