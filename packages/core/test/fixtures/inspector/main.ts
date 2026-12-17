const style = document.createElement("style");
style.textContent =
  ".card { padding: 8px; color: rgb(0, 0, 255); }\n#title.card { margin: 4px; }\np { font-size: 12px; }";
document.head.append(style);
document.body.innerHTML = `<main class="card" id="title"><h1>Inspector</h1><p class="note" style="color: red">note</p></main><section style="display: flex"><span style="width: 20px; height: 10px"></span><span style="width: 30px; height: 10px"></span></section>`;
console.warn("ready", { count: 1 });
