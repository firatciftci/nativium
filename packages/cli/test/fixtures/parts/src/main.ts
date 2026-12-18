const heading = document.createElement("h1");
heading.textContent = "Parts";
const count = document.createElement("p");
count.className = "count";
document.body.append(heading, count);
for (const label of ["one", "two", "three"]) {
  const button = document.createElement("button");
  button.textContent = label;
  document.body.append(button);
}

Reflect.set(globalThis, "reach", {
  xpath: () => document.evaluate("//p", document),
  storage: () => indexedDB,
  canvas: () => document.createElement("canvas").getContext("2d"),
  subtle: () => crypto.subtle,
  speech: () => speechSynthesis,
  contacts: () => navigator.contacts,
});
