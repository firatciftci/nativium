export default defineEventHandler(async (event) => {
  setCookie(event, "user", "Ada", { path: "/" });
  return sendRedirect(event, "/form");
});
