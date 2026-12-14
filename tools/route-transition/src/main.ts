import "./app.css";

const TEXT =
  "Each line here stands in for an entry's summary, long enough to wrap onto a second line on a phone.";

function home(): string {
  const entries: Array<string> = [];
  for (let index = 1; index <= 120; index++)
    entries.push(
      `<a class="entry" href="/kelime/word-${index}"><h2>word ${index}</h2><p>${TEXT}</p><span class="tag">noun</span><span class="tag">old</span></a>`,
    );
  return `<header>Words</header><main>${entries.join("")}</main>`;
}

function word(name: string): string {
  const sections: Array<string> = [];
  for (let index = 1; index <= 90; index++)
    sections.push(
      `<section><span class="avatar"></span><h2>Sense ${index}</h2><p class="fade">${TEXT} ${TEXT}</p><div class="chips"><span class="tag">source</span><span class="tag">first use</span><span class="tag">related</span><span class="tag">see also</span></div></section>`,
    );
  return `<header>${name}</header><main><div class="hero"><h1>${name}</h1><span class="sheen"></span></div>${sections.join("")}</main>`;
}

function render(): void {
  const path = location.pathname;
  document.body.innerHTML = path.startsWith("/kelime/")
    ? word(decodeURIComponent(path.slice("/kelime/".length)))
    : home();
}

document.addEventListener("click", (event) => {
  const link = (event.target as Element | null)?.closest("a");
  const href = link?.getAttribute("href");
  if (!href?.startsWith("/")) return;
  event.preventDefault();
  document.startViewTransition(() => {
    history.pushState(null, "", href);
    render();
    scrollTo(0, 0);
  });
});
addEventListener("popstate", render);
render();
