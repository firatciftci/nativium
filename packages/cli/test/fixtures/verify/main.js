const style = document.createElement("style");
style.textContent =
  "main { display: flex; flex-direction: column; align-items: center; }";
document.head.append(style);
document.body.innerHTML = "<main><h1>Welcome to Nativium</h1></main>";
