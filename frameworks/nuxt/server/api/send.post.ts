export default defineEventHandler(async (event) => {
  const who = String((await readFormData(event)).get("who"));
  setCookie(event, "user", who, { path: "/" });
  return { sent: `Hello from the action, ${who}` };
});
