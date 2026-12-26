export default defineEventHandler(async (event) => {
  const { who } = await readBody<{ who: string }>(event);
  setCookie(event, "user", who, { path: "/" });
  return sendRedirect(event, "/form", 303);
});
