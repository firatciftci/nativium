export function fail(name) {
  const isEmpty = name === "";
  if (isEmpty) throw new Error("thrown in a chunk");
  return name;
}
