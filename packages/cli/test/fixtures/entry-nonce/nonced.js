const other = import.meta.env.VITE_OTHER_SITE;
const notes = [];
async function note(name, load) {
  try {
    await load();
    notes.push(`${name} ran`);
  } catch (error) {
    notes.push(`${name} ${error.name}`);
  }
}
await note(
  "entry",
  async () => import(/* @vite-ignore */ `${other}/nonced.js`),
);
await note("chunk", async () => {
  const { load } = await import("./nonced-chunk.js");
  await load(`${other}/nonced-chunk.js`);
});
document.body.dataset.nonced = notes.join(", ");
