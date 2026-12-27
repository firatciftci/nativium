export async function load(url) {
  await import(/* @vite-ignore */ url);
}
