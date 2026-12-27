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
await note("entry", async () => import(/* @vite-ignore */ `${other}/plain.js`));
await note("chunk", async () => {
  const { load } = await import("./plain-chunk.js");
  await load(`${other}/plain-chunk.js`);
});
document.body.dataset.plain = notes.join(", ");
